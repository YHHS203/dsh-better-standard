/**
 * 「更好的标准模式」· Host 半部
 *
 * 职责：
 *  1. 维护「哪些指令开着」的开关状态（落在 $DSH_HOME/better-standard/commands.json）。
 *  2. 只给使用 `better-standard` 预置的 Agent 注册斜杠命令（agent 作用域，别的模式看不到）。
 *  3. 给侧栏面板提供读写接口：GET /state、POST /toggle、POST /reset、GET /diagnostics。
 *
 * 命令必须由挂在 `agent.ctx` 下、自己声明 `inject: ['commands']` 的子插件注册：
 * 从外部直接取 `agent.ctx.commands` 会被 inject 策略拒绝。
 *
 * 设计约束：本包不依赖 dsh 的其它包（profile 里的本地包没有 node_modules），
 * 因此只 import node 内置模块，通过 ctx 访问服务。
 */

import { createHash, randomUUID } from 'node:crypto'
import {
  copyFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'

import { catalog, defaults, findCommand, glossary, PRESET_ID, PRESET_NAME } from './catalog.js'

export const name = 'better-standard'
export const inject = ['agents']

const PREFIX = '/api/better-standard'
const STATE_VERSION = 1
const SETTINGS_VERSION = 1
const MAX_BODY_BYTES = 64 * 1024
/** 传文件内容时才放宽：一张截图几百 KB，留足余量。 */
const UPLOAD_BODY_BYTES = 48 * 1024 * 1024
const MAX_UPLOAD_ITEMS = 40
/** 从链接收文件时的下载上限；不给单个网址无限挂住请求的机会。 */
const FETCH_TIMEOUT_MS = 30_000
/** 去重时最多读多大的文件；再大就直接复制，避免为查重把内存吃满。 */
const DEDUPE_MAX_BYTES = 64 * 1024 * 1024

/* ------------------------------------------------------------------ */
/* 状态持久化                                                          */
/* ------------------------------------------------------------------ */

function stateFile() {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  return join(home, 'better-standard', 'commands.json')
}

function loadEnabled() {
  const enabled = { ...defaults }
  try {
    const parsed = JSON.parse(readFileSync(stateFile(), 'utf8'))
    const saved = parsed && typeof parsed === 'object' ? parsed.enabled : undefined
    if (saved && typeof saved === 'object') {
      for (const entry of catalog) {
        if (typeof saved[entry.id] === 'boolean') enabled[entry.id] = saved[entry.id]
      }
    }
  } catch {
    // 首次运行或文件损坏：用默认值，不阻止插件激活。
  }
  return enabled
}

function saveEnabled(enabled) {
  const file = stateFile()
  mkdirSync(dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  writeFileSync(temp, `${JSON.stringify({ version: STATE_VERSION, preset: PRESET_ID, enabled }, null, 2)}\n`, 'utf8')
  renameSync(temp, file)
}

/* ------------------------------------------------------------------ */
/* 设置：文件 / 截图存到哪儿                                            */
/* ------------------------------------------------------------------ */

function settingsFile() {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  return join(home, 'better-standard', 'settings.json')
}

/** 没设过就落到「图片\DSH 截图」：截图类的东西放图片库最顺手。 */
function defaultStorageDir() {
  return join(homedir(), 'Pictures', 'DSH 截图')
}

function loadSettings() {
  let parsed = null
  try {
    parsed = JSON.parse(readFileSync(settingsFile(), 'utf8'))
  } catch {
    return { storageDir: '', builtins: {}, skills: {} }
  }
  if (!parsed || typeof parsed !== 'object') return { storageDir: '', builtins: {}, skills: {} }
  const readMap = (value) => {
    const map = {}
    if (value && typeof value === 'object') {
      for (const [name, flag] of Object.entries(value)) {
        if (typeof flag === 'boolean') map[name] = flag
      }
    }
    return map
  }
  return {
    storageDir: typeof parsed.storageDir === 'string' ? parsed.storageDir : '',
    builtins: readMap(parsed.builtins),
    skills: readMap(parsed.skills),
  }
}

/** 内置指令 / 技能的显示开关：没设置过的一律算「显示」。 */
function displayMap(rows, saved) {
  const map = {}
  for (const row of rows) {
    map[row.name] = saved[row.name] !== false
  }
  return map
}

function builtinDisplay(settings, rows = glossary.builtins) {
  return displayMap(rows, settings.builtins)
}

/** 技能的显示开关：同上，没设置过算「显示」。 */
function skillDisplay(settings, rows = glossary.skills) {
  return displayMap(rows, settings.skills)
}

function saveSettings(settings) {
  const file = settingsFile()
  mkdirSync(dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  writeFileSync(temp, `${JSON.stringify({ version: SETTINGS_VERSION, ...settings }, null, 2)}\n`, 'utf8')
  renameSync(temp, file)
}

/** 实际生效的目录：设置过就用设置，没设置过用默认。 */
function storageDirOf(settings) {
  const configured = typeof settings.storageDir === 'string' ? settings.storageDir.trim() : ''
  return configured === '' ? defaultStorageDir() : configured
}

/* ------------------------------------------------------------------ */
/* 文件落盘                                                            */
/* ------------------------------------------------------------------ */

const pad = value => String(value).padStart(2, '0')

function timeStamp(date = new Date()) {
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

const MIME_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/bmp': '.bmp',
  'image/svg+xml': '.svg',
  'application/pdf': '.pdf',
  'text/plain': '.txt',
  'text/markdown': '.md',
  'application/json': '.json',
  'application/zip': '.zip',
}

const EXT_MIME = Object.fromEntries(
  Object.entries(MIME_EXT).map(([mime, ext]) => [ext, mime]),
)

const mimeForFile = path => EXT_MIME[extname(path).toLowerCase()] || 'application/octet-stream'

/** 文件名去掉路径分隔符等非法字符；没后缀时按 MIME 补一个。 */
function safeName(name, mime) {
  const raw = typeof name === 'string' && name.trim() !== '' ? name.trim() : `文件-${timeStamp()}`
  const cleaned = raw
    .replace(/[\\/:*?"<>|]/g, '_')
    .trim()
    .slice(0, 160)
    .replace(/[. ]+$/g, '') || `文件-${timeStamp()}`
  const ext = extname(cleaned)
  if (ext !== '' && ext !== '.') return cleaned
  const guessed = MIME_EXT[mime] ?? ''
  return `${cleaned}${guessed}`
}

/** 同名就加 (2)(3)…，不覆盖已有文件。 */
function uniqueTarget(dir, name) {
  const ext = extname(name)
  const base = ext === '' ? name : name.slice(0, -ext.length)
  let candidate = join(dir, name)
  let index = 2
  while (existsSync(candidate)) {
    candidate = join(dir, `${base} (${index})${ext}`)
    index += 1
  }
  return candidate
}

function isInside(dir, target) {
  const root = resolve(dir)
  const path = resolve(target)
  return path === root || path.startsWith(root + sep)
}

/** 目录里最近的文件，面板只给它看个大概，不扫全盘。 */
function listStorage(dir, limit = 40) {
  let entries = []
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
  return entries
    .filter(entry => entry.isFile())
    .map((entry) => {
      const full = join(dir, entry.name)
      let size = 0
      let mtime = 0
      try {
        const stat = statSync(full)
        size = stat.size
        mtime = stat.mtimeMs
      } catch {
        /* 读不到就当 0 */
      }
      return { name: entry.name, path: full, size, mtime }
    })
    .sort((a, b) => b.mtime - a.mtime)
    .slice(0, limit)
}

const hashOf = buffer => createHash('sha256').update(buffer).digest('hex')

/**
 * 同内容去重：目录里已有同样字节的文件就复用它的路径。
 * 只比同尺寸的候选，超过 DEDUPE_MAX_BYTES 的不查；查不到返回 null。
 */
function findDuplicate(dir, buffer) {
  if (buffer.length > DEDUPE_MAX_BYTES) return null
  const wanted = hashOf(buffer)
  let entries = []
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return null
  }
  for (const entry of entries) {
    if (!entry.isFile()) continue
    const full = join(dir, entry.name)
    try {
      if (statSync(full).size !== buffer.length) continue
      if (hashOf(readFileSync(full)) === wanted) return full
    } catch {
      /* 读不到就跳过 */
    }
  }
  return null
}

async function importItem(dir, item) {
  const kind = item && typeof item === 'object' ? item.kind : ''

  if (kind === 'path') {
    const source = typeof item.path === 'string' ? item.path : ''
    if (source === '' || !existsSync(source)) throw new Error(`文件不存在：${source || '(空)'}`)
    const stat = statSync(source)
    if (stat.isDirectory()) throw new Error('先只收单个文件，整个文件夹以后再说')
    const inside = isInside(dir, source)
    if (inside) {
      return { name: basename(source), path: source, size: stat.size, copied: false, deduped: true }
    }
    let buffer = null
    if (stat.size <= DEDUPE_MAX_BYTES) {
      try {
        buffer = readFileSync(source)
      } catch {
        buffer = null
      }
    }
    if (buffer !== null) {
      const duplicate = findDuplicate(dir, buffer)
      if (duplicate !== null) {
        return { name: basename(duplicate), path: duplicate, size: stat.size, copied: false, deduped: true }
      }
    }
    const target = uniqueTarget(dir, safeName(basename(source)))
    copyFileSync(source, target)
    return { name: basename(target), path: target, size: stat.size, copied: true, deduped: false }
  }

  if (kind === 'blob') {
    const data = typeof item.data === 'string' ? item.data : ''
    if (data === '') throw new Error('上传内容为空')
    const buffer = Buffer.from(data, 'base64')
    const duplicate = findDuplicate(dir, buffer)
    if (duplicate !== null) {
      return { name: basename(duplicate), path: duplicate, size: buffer.length, copied: false, deduped: true }
    }
    const target = uniqueTarget(dir, safeName(item.name, item.mime))
    writeFileSync(target, buffer)
    return { name: basename(target), path: target, size: buffer.length, copied: true, deduped: false }
  }

  if (kind === 'url') {
    const url = typeof item.url === 'string' ? item.url : ''
    if (!/^https?:\/\//i.test(url)) throw new Error(`只接受 http(s) 地址：${url || '(空)'}`)
    const timeout = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }
      : undefined
    const response = await fetch(url, timeout)
    if (!response.ok) throw new Error(`下载失败（HTTP ${response.status}）`)
    const declared = Number(response.headers.get('content-length') || 0)
    if (Number.isFinite(declared) && declared > UPLOAD_BODY_BYTES) {
      throw new Error(`下载的东西太大了（${Math.round(declared / 1024 / 1024)}MB，上限 ${Math.round(UPLOAD_BODY_BYTES / 1024 / 1024)}MB）`)
    }
    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.length > UPLOAD_BODY_BYTES) throw new Error('下载的东西太大了')
    const duplicate = findDuplicate(dir, buffer)
    if (duplicate !== null) {
      return { name: basename(duplicate), path: duplicate, size: buffer.length, copied: false, deduped: true }
    }
    let fromUrl = ''
    try {
      fromUrl = basename(new URL(url).pathname)
    } catch {
      fromUrl = ''
    }
    const target = uniqueTarget(dir, safeName(fromUrl || item.name, item.mime))
    writeFileSync(target, buffer)
    return { name: basename(target), path: target, size: buffer.length, copied: true, deduped: false }
  }

  throw new Error(`不认识的来源：${String(kind) || '(空)'}`)
}

/* ------------------------------------------------------------------ */
/* 消息构造                                                            */
/* ------------------------------------------------------------------ */

/** 与 createUserMessage 等价的最小用户消息（不引入 @deepseek-ai/dsh-llm）。 */
function userMessage(text) {
  return Object.freeze({
    id: randomUUID(),
    role: 'user',
    content: Object.freeze([Object.freeze({ type: 'text', text })]),
    source: Object.freeze({ kind: 'user' }),
  })
}

const describe = error => (error instanceof Error ? error.message : String(error))

/* ------------------------------------------------------------------ */
/* 插件                                                                */
/* ------------------------------------------------------------------ */

export function apply(ctx) {
  const enabled = loadEnabled()

  /** agent -> { names, reload, fiber, error } */
  const mounted = new Map()

  const warn = (message, error) => {
    try {
      ctx.logger?.warn?.(`better-standard: ${message}`, error)
    } catch {
      /* 日志失败不影响主流程 */
    }
  }

  /* ---------- 判定某个 Agent 是否跑在「更好的标准模式」上 ---------- */

  function presetIdOf(agent) {
    try {
      const presets = ctx.get('agentPresets')
      if (presets) {
        if (typeof presets.composedPreset === 'function') {
          const id = presets.composedPreset(agent.ctx)
          if (typeof id === 'string' && id !== '') return id
        }
        if (typeof presets.presetForSession === 'function') {
          const id = presets.presetForSession(agent.session)
          if (typeof id === 'string' && id !== '') return id
        }
      }
    } catch {
      /* 老版本或没有预置注册表：退回读会话头 */
    }
    try {
      const id = agent.session?.header?.agentPreset
      if (typeof id === 'string' && id !== '') return id
    } catch {
      /* 会话未就绪 */
    }
    return undefined
  }

  const isBetterStandard = agent => presetIdOf(agent) === PRESET_ID

  /* ---------- 面板目录：运行时为准，静态表做中文兜底 ---------- */

  /** 取一个本模式会话当样本；面板的「可见指令 / 可用技能」都以它为准。 */
  function sampleAgent() {
    for (const agent of mounted.keys()) return agent
    try {
      const agents = ctx.agents?.list?.()
      if (!Array.isArray(agents)) return undefined
      return agents.find(agent => isBetterStandard(agent))
    } catch {
      return undefined
    }
  }

  /** 本模式会话里实际可见的指令（含 DSH 内置与其他插件注册的）。 */
  function liveCommandDescriptors() {
    for (const entry of mounted.values()) {
      try {
        if (typeof entry.descriptors !== 'function') continue
        const rows = entry.descriptors()
        if (Array.isArray(rows) && rows.length > 0) return rows
      } catch {
        /* 换下一个会话或退回 commands 服务 */
      }
    }
    const agent = sampleAgent()
    if (agent === undefined) return null
    try {
      const commands = ctx.get('commands')
      if (commands && typeof commands.list === 'function') {
        const rows = commands.list(agent)
        if (Array.isArray(rows)) return rows
      }
    } catch {
      /* 没有 commands 服务 */
    }
    return null
  }

  /** 把静态中文对照表与运行时清单合起来：认识的名字保留中文，不认识的补在后面。 */
  function liveBuiltinRows() {
    const descriptors = liveCommandDescriptors()
    if (descriptors === null) {
      return { rows: glossary.builtins.map(row => ({ ...row })), live: false }
    }
    const own = new Set(catalog.map(entry => entry.name))
    const rows = []
    const seen = new Set()
    for (const row of glossary.builtins) {
      if (own.has(row.name)) continue
      if (!descriptors.some(descriptor => descriptor.name === row.name)) continue
      rows.push({ ...row })
      seen.add(row.name)
    }
    for (const descriptor of descriptors) {
      if (seen.has(descriptor.name) || own.has(descriptor.name)) continue
      rows.push({
        name: descriptor.name,
        title: descriptor.name,
        text: descriptor.description || '由 DSH 或其他插件提供。',
      })
    }
    return { rows, live: true }
  }

  async function liveSkillRows() {
    const fallback = () => ({ rows: glossary.skills.map(row => ({ ...row })), live: false })
    const agent = sampleAgent()
    if (agent === undefined) return fallback()
    try {
      const skills = ctx.get('skills')
      if (!skills || typeof skills.list !== 'function') return fallback()
      let cwd
      try {
        const workingDirectory = ctx.get('workingDirectory')
        if (workingDirectory && typeof workingDirectory.ensure === 'function') {
          cwd = await workingDirectory.ensure(agent)
        }
      } catch {
        /* 没有目录服务就按全局技能列 */
      }
      const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(5000)
        : undefined
      const list = await skills.list({ scope: agent, cwd, signal })
      if (!Array.isArray(list)) return fallback()
      const known = new Map(glossary.skills.map(row => [row.name, row]))
      const rows = list
        .filter(skill => skill && typeof skill.name === 'string' && skill.invocation?.userInvocable !== false)
        .map((skill) => {
          const row = known.get(skill.name)
          return row === undefined
            ? { name: skill.name, title: skill.name, text: skill.description || '' }
            : { ...row }
        })
      return { rows, live: true }
    } catch {
      return fallback()
    }
  }

  /* ---------- 命令执行 ---------- */

  function runCommand(definition, agent, rawInput) {
    const input = typeof rawInput === 'string' ? rawInput.trim() : ''
    let text
    try {
      text = definition.prompt(input)
    } catch (error) {
      return { kind: 'error', text: `/${definition.name} 生成指令失败：${describe(error)}` }
    }
    try {
      agent.followup(userMessage(text))
    } catch (error) {
      return { kind: 'error', text: `/${definition.name} 发送失败：${describe(error)}` }
    }
    return { kind: 'success', text: `已发送 /${definition.name}` }
  }

  /* ---------- 每个 Agent 一个命令子插件 ---------- */

  /**
   * 子插件挂在 agent.ctx 下，自己 inject commands，因此：
   *  - 注册落在该 agent 的作用域上（commands.list(agent) 才看得到）；
   *  - 生命周期跟着 agent，agent 销毁时自动注销。
   */
  function createCommandChild(entry) {
    return {
      name: 'better-standard-commands',
      inject: ['commands'],
      apply(childCtx) {
        const disposers = []
        const reload = () => {
          for (const dispose of disposers.splice(0)) {
            try {
              dispose()
            } catch (error) {
              warn('清理旧指令失败', error)
            }
          }
          entry.names = []
          for (const definition of catalog) {
            if (enabled[definition.id] !== true) continue
            try {
              // 空 hint 会被命令注册表拒绝，所以没有输入提示的指令干脆不声明 input。
              const input = definition.hint === '' ? undefined : { hint: definition.hint }
              disposers.push(childCtx.commands.register({
                name: definition.name,
                description: definition.title,
                ...(input === undefined ? {} : { input }),
                handler: ({ agent: target, rawInput }) => runCommand(definition, target, rawInput),
              }))
              entry.names.push(definition.name)
            } catch (error) {
              entry.error = describe(error)
              warn(`注册 /${definition.name} 失败`, error)
            }
          }
        }
        entry.reload = reload
        entry.error = null
        reload()
        // 注册表视角：这个 agent 的 / 菜单实际能看到哪些命令（含内置命令）。
        try {
          const agent = entry.agent
          entry.visible = () => childCtx.commands.list(agent).map(descriptor => descriptor.name)
          entry.descriptors = () => childCtx.commands.list(agent)
        } catch {
          entry.visible = null
          entry.descriptors = null
        }
      },
    }
  }

  function resync(agent) {
    const entry = mounted.get(agent)
    if (!entry || typeof entry.reload !== 'function') return
    try {
      entry.reload()
    } catch (error) {
      entry.error = describe(error)
      warn('刷新指令失败', error)
    }
  }

  function mount(agent) {
    if (mounted.has(agent)) {
      resync(agent)
      return
    }
    const entry = { names: [], reload: null, fiber: null, error: null, agent, visible: null, descriptors: null }
    mounted.set(agent, entry)
    try {
      entry.fiber = agent.ctx.plugin(createCommandChild(entry))
    } catch (error) {
      entry.error = describe(error)
      warn('挂载指令插件失败', error)
    }
  }

  function unmount(agent) {
    const entry = mounted.get(agent)
    if (!entry) return
    mounted.delete(agent)
    try {
      entry.fiber?.dispose?.()
    } catch (error) {
      warn('卸载指令插件失败', error)
    }
    entry.reload = null
  }

  function syncAll() {
    for (const agent of [...mounted.keys()]) resync(agent)
  }

  /* ---------- 生命周期 ---------- */

  ctx.effect(() => () => {
    for (const agent of [...mounted.keys()]) unmount(agent)
  }, 'better-standard: dispose agent commands')

  ctx.on('agent/created', ({ agent }) => {
    if (isBetterStandard(agent)) mount(agent)
  })

  ctx.on('agent/disposed', ({ agent }) => {
    // agent 自己的作用域会注销注册，这里只丢引用，避免重复 dispose。
    mounted.delete(agent)
  })

  // 插件被热替换时，已经活着的会话也要补上命令。
  try {
    for (const agent of ctx.agents.list()) {
      if (isBetterStandard(agent)) mount(agent)
    }
  } catch (error) {
    warn('初始化已有会话失败', error)
  }

  /* ---------- 面板接口 ---------- */

  async function payload() {
    const settings = loadSettings()
    // 目录以运行时为准：装 / 卸技能、别的插件加指令，面板不用改代码就能跟上。
    const [builtinSet, skillSet] = await Promise.all([liveBuiltinRows(), liveSkillRows()])
    const builtins = builtinSet.rows
    const skills = skillSet.rows
    const commands = catalog.map(entry => ({
      id: entry.id,
      name: entry.name,
      title: entry.title,
      description: entry.description,
      hint: entry.hint,
      defaultOn: entry.defaultOn,
      enabled: enabled[entry.id] === true,
    }))
    return {
      ok: true,
      preset: { id: PRESET_ID, name: PRESET_NAME },
      sessions: mounted.size,
      enabledCount: commands.filter(command => command.enabled).length,
      total: commands.length,
      commands,
      glossary: { note: glossary.note, builtins, skills },
      catalogSource: {
        builtins: builtinSet.live ? 'runtime' : 'static',
        skills: skillSet.live ? 'runtime' : 'static',
      },
      storage: storagePayload(settings),
      builtins: builtinDisplay(settings, builtins),
      skills: skillDisplay(settings, skills),
    }
  }

  /** 存储位置：给面板显示用，configured 是用户填的，resolved 是真正生效的。 */
  function storagePayload(settings = loadSettings()) {
    const resolved = storageDirOf(settings)
    return {
      configured: settings.storageDir,
      resolved,
      isDefault: settings.storageDir.trim() === '',
      defaultDir: defaultStorageDir(),
    }
  }

  /** 只读诊断：预置有没有加载成功、哪些会话装上了哪些指令。 */
  async function diagnostics() {
    let presets = null
    try {
      const registry = ctx.get('agentPresets')
      if (registry && typeof registry.list === 'function') {
        const roster = await registry.list()
        presets = (Array.isArray(roster) ? roster : []).map(preset => ({
          id: preset.id,
          name: preset.name ?? null,
          broken: preset.broken ?? null,
        }))
      }
    } catch (error) {
      presets = null
    }

    return {
      ok: true,
      preset: { id: PRESET_ID, name: PRESET_NAME },
      enabled,
      presets,
      sessions: [...mounted.entries()].map(([agent, entry]) => ({
        id: String(agent.id),
        preset: presetIdOf(agent) ?? null,
        commands: [...entry.names],
        visible: (() => {
          try {
            return typeof entry.visible === 'function' ? entry.visible() : null
          } catch (error) {
            return `error: ${describe(error)}`
          }
        })(),
        error: entry.error,
      })),
    }
  }

  function sendJson(res, status, body) {
    const text = JSON.stringify(body)
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'content-length': Buffer.byteLength(text),
    })
    res.end(text)
  }

  /** 状态码跟着错误走：请求体过大回 413，其余仍按 500。 */
  const statusOf = error => (error && Number.isInteger(error.status) ? error.status : 500)

  /** 只接同源请求；没有 Origin 的（curl、同源 GET）放行。 */
  function sameOrigin(req) {
    const origin = req.headers.origin
    if (typeof origin !== 'string' || origin === '') return true
    // file:// 或沙箱 iframe 会给 null；真正的写保护靠 application/json 预检，
    // 这里放行 null，避免把桌面端某种加载方式误伤。
    if (origin === 'null') return true
    try {
      const host = req.headers.host
      return typeof host === 'string' && host !== '' && new URL(origin).host === host
    } catch {
      return false
    }
  }

  /**
   * 问宿主要一次准入：Host/Origin 栅栏 + 浏览器/API 凭据。
   * 面板自己是同源 fetch，凭据由浏览器自动带上，正常使用不受影响；
   * DNS rebinding、跨站页面（包括 Origin: null 的沙箱 iframe）、
   * 直接连本机端口的其他进程，都在这里被挡掉。
   * 返回 true 表示已经写好拒绝响应，调用方直接返回即可。
   */
  function rejectedByHost(connection, req, res) {
    if (connection === undefined || typeof connection.requestRejection !== 'function') return false
    const rejection = connection.requestRejection(req)
    if (rejection === undefined) return false
    sendJson(res, rejection, { ok: false, error: rejection === 401 ? '没有通过宿主认证' : '请求来源不被宿主信任' })
    return true
  }

  /**
   * 只接 application/json。
   * 浏览器对跨站 text/plain 不做预检，如果不看 content-type，
   * 任意网页都能往本机接口塞一段 JSON；这里把那条路堵掉。
   */
  function requireJson(req, res) {
    const type = String(req.headers['content-type'] || '')
    if (/^application\/json\b/i.test(type)) return true
    sendJson(res, 415, { ok: false, error: '请求体必须是 application/json' })
    return false
  }

  function readJson(req, limit = MAX_BODY_BYTES) {
    return new Promise((resolve, reject) => {
      const chunks = []
      let size = 0
      req.on('data', (chunk) => {
        size += chunk.length
        if (size > limit) {
          const error = new Error('请求体过大')
          error.status = 413
          reject(error)
          // 不立刻 destroy：先把剩下的数据丢掉，413 才发得出去。
          req.removeAllListeners('data')
          req.resume()
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => {
        if (chunks.length === 0) {
          resolve({})
          return
        }
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
        } catch (error) {
          const malformed = new Error(`请求体不是合法 JSON：${describe(error)}`)
          malformed.status = 400
          reject(malformed)
        }
      })
      req.on('error', reject)
    })
  }

  async function handle(req, res) {
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (!url.pathname.startsWith(PREFIX)) {
      sendJson(res, 404, { ok: false, error: 'not found' })
      return
    }
    if (!sameOrigin(req)) {
      sendJson(res, 403, { ok: false, error: '只接受同源请求' })
      return
    }
    const sub = url.pathname.slice(PREFIX.length) || '/'

    if (req.method === 'GET' && sub === '/state') {
      sendJson(res, 200, await payload())
      return
    }

    if (req.method === 'GET' && sub === '/diagnostics') {
      sendJson(res, 200, await diagnostics())
      return
    }

    if (req.method === 'POST' && sub === '/toggle') {
      if (!requireJson(req, res)) return
      const body = await readJson(req)
      const id = typeof body.id === 'string' ? body.id : ''
      if (findCommand(id) === undefined) {
        sendJson(res, 400, { ok: false, error: `未知指令：${id || '(空)'}` })
        return
      }
      enabled[id] = body.enabled === true
      try {
        saveEnabled(enabled)
      } catch (error) {
        sendJson(res, 500, { ok: false, error: `保存失败：${describe(error)}` })
        return
      }
      syncAll()
      sendJson(res, 200, await payload())
      return
    }

    if (req.method === 'POST' && sub === '/reset') {
      if (!requireJson(req, res)) return
      await readJson(req)
      for (const entry of catalog) enabled[entry.id] = entry.defaultOn
      try {
        saveEnabled(enabled)
      } catch (error) {
        sendJson(res, 500, { ok: false, error: `保存失败：${describe(error)}` })
        return
      }
      syncAll()
      sendJson(res, 200, await payload())
      return
    }

    /* ---------- 存储位置 ---------- */

    if (req.method === 'GET' && sub === '/settings') {
      sendJson(res, 200, { ok: true, storage: storagePayload() })
      return
    }

    if (req.method === 'POST' && sub === '/settings') {
      if (!requireJson(req, res)) return
      const body = await readJson(req)
      const settings = loadSettings()
      const next = { ...settings }

      if (Object.prototype.hasOwnProperty.call(body, 'storageDir')) {
        next.storageDir = typeof body.storageDir === 'string' ? body.storageDir.trim() : ''
      }
      if (body.builtins && typeof body.builtins === 'object') {
        const merged = { ...settings.builtins }
        for (const [name, value] of Object.entries(body.builtins)) {
          if (typeof value === 'boolean') merged[name] = value
        }
        next.builtins = merged
      }
      if (body.skills && typeof body.skills === 'object') {
        const merged = { ...settings.skills }
        for (const [name, value] of Object.entries(body.skills)) {
          if (typeof value === 'boolean') merged[name] = value
        }
        next.skills = merged
      }

      try {
        if (typeof body.storageDir === 'string' && next.storageDir !== '') {
          mkdirSync(next.storageDir, { recursive: true })
        }
        saveSettings(next)
      } catch (error) {
        sendJson(res, 400, { ok: false, error: `存不下来：${describe(error)}` })
        return
      }
      sendJson(res, 200, await payload())
      return
    }

    /* ---------- 文件：列表 + 收进来 ---------- */

    if (req.method === 'GET' && sub === '/files/raw') {
      const requested = url.searchParams.get('path') || ''
      const dir = storageDirOf(loadSettings())
      let ok = false
      try {
        ok = requested !== '' && isInside(dir, requested) && existsSync(requested) && statSync(requested).isFile()
      } catch {
        ok = false
      }
      if (!ok) {
        sendJson(res, 404, { ok: false, error: '没有这个文件' })
        return
      }
      const stat = statSync(requested)
      res.writeHead(200, {
        'content-type': mimeForFile(requested),
        'content-length': stat.size,
        'cache-control': 'no-store',
      })
      createReadStream(requested).pipe(res)
      return
    }

    if (req.method === 'GET' && sub === '/files') {
      const dir = storageDirOf(loadSettings())
      sendJson(res, 200, { ok: true, dir, files: listStorage(dir) })
      return
    }

    if (req.method === 'POST' && sub === '/files') {
      if (!requireJson(req, res)) return
      const body = await readJson(req, UPLOAD_BODY_BYTES)
      const items = Array.isArray(body.items) ? body.items.slice(0, MAX_UPLOAD_ITEMS) : []
      if (items.length === 0) {
        sendJson(res, 400, { ok: false, error: '没有收到要收的文件' })
        return
      }
      const dir = storageDirOf(loadSettings())
      try {
        mkdirSync(dir, { recursive: true })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: `建不了存储目录：${describe(error)}` })
        return
      }

      const saved = []
      const failed = []
      for (const item of items) {
        try {
          saved.push(await importItem(dir, item))
        } catch (error) {
          failed.push({ name: item && item.name ? String(item.name) : '', error: describe(error) })
        }
      }

      if (saved.length === 0) {
        sendJson(res, 400, { ok: false, error: `一个都没收下来：${failed.map(entry => entry.error).join('；')}` })
        return
      }
      sendJson(res, 200, { ok: true, dir, saved, failed })
      return
    }

    sendJson(res, 404, { ok: false, error: `未知接口：${sub}` })
  }

  ctx.inject(['webServer', 'connection'], (scope) => {
    scope.effect(() => scope.webServer.register({
      kind: 'prefix',
      path: PREFIX,
      handler: (req, res) => {
        if (rejectedByHost(scope.connection, req, res)) return
        handle(req, res).catch((error) => {
          try {
            sendJson(res, statusOf(error), { ok: false, error: describe(error) })
          } catch {
            /* 响应已经结束 */
          }
        })
      },
    }), 'better-standard: panel api')
  })
}
