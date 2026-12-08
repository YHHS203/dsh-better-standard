/**
 * 「更好的标准模式」· Host 半部
 *
 * 职责：
 *  1. 维护「哪些指令开着」的开关状态（落在 $DSH_HOME/better-standard/commands.json）。
 *  2. 只给使用 `better-standard` 预置的 Agent 注册斜杠命令（agent 作用域，别的模式看不到）。
 *  3. 给侧栏面板提供读写接口：GET /state、POST /toggle、POST /reset、GET /diagnostics。
 *  4. 收文件：每个工作区一个 `<工作区>/better-standard-lib`，输入放外层，产出放 output/。
 *
 * 命令必须由挂在 `agent.ctx` 下、自己声明 `inject: ['commands']` 的子插件注册：
 * 从外部直接取 `agent.ctx.commands` 会被 inject 策略拒绝。
 *
 * 设计约束：本包不依赖 dsh 的其它包（profile 里的本地包没有 node_modules），
 * 因此只 import node 内置模块，通过 ctx 访问服务。
 */

import { execFileSync, spawn } from 'node:child_process'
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
import { fileURLToPath } from 'node:url'
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from 'node:path'

import { catalog, defaults, findCommand, glossary, packNotes, packTitles, PRESET_ID, PRESET_NAME } from './catalog.js'

export const name = 'better-standard'
export const inject = ['agents', 'systemPrompt']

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

/** 一个工作区一个资料库：`<工作区>/better-standard-lib`，输入放外层，产出放 output/。 */
const LIB_DIR_NAME = 'better-standard-lib'
const OUTPUT_DIR_NAME = 'output'
/** 全局资源管理器图标：USB 图标给盘符，硬盘图标给主目录。 */
const FS_ICON_URL = new URL('./assets/2usbdevice.ico', import.meta.url)
const FS_DRIVE_ICON_URL = new URL('./assets/2drive.ico', import.meta.url)
const SHELL_OPEN_ASSET = fileURLToPath(new URL('./assets/ShellOpen.cs', import.meta.url))

/**
 * 资料库规矩的正文：不写死在预设人格里，由 Host 在组装系统提示时按会话的工作区注入；
 * 只有加进白名单（`libraryWhitelist`）的工作区才会出现这一段。
 * 用中文写：这段会跟着每一轮提示进模型，英文版容易把回复语言也带成英文。
 */
const FILE_LIBRARY_TEXT = [
  `资料库：每个工作区里都有一个 \`${LIB_DIR_NAME}\` 目录，只用来放独立的交付物。`,
  '源码、配置、测试、图标、项目要用的截图，以及任何属于某个项目或插件的文件，都在它本来该在的目录里就地新建、就地修改——绝不把工程文件复制或搬进资料库。',
  `只有当你要交给用户一个在项目里没有归属的独立成品时——Markdown 或 HTML 报告、导出的文档、生成的数据文件、图表、示意图，或者你为用户做的截图——才写进 \`${LIB_DIR_NAME}/${OUTPUT_DIR_NAME}/\`，并且用户没有要求放到别处。`,
  '拿不准就把它留在原位，并说明你用了哪个路径。',
  `\`${LIB_DIR_NAME}\` 和 \`${OUTPUT_DIR_NAME}\` 只在真的有文件要放时才建，不要建空目录。`,
].join(' ')

/** 系统提示里放这段的位置：贴在人设后缀（10200）前面。 */
const FILE_LIBRARY_ORDER = 10_150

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
/* 设置：显示开关 + 资料库白名单                                        */
/* ------------------------------------------------------------------ */

function settingsFile() {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  return join(home, 'better-standard', 'settings.json')
}

/** 路径比较用：Windows 不区分大小写，统一成小写绝对路径。 */
function pathKey(path) {
  try {
    return resolve(String(path)).toLowerCase()
  } catch {
    return String(path).toLowerCase()
  }
}

/**
 * 面板设置：内置指令 / 技能的显示开关、deepseek-stack 技能包的真开关，加上资料库白名单。
 * 存放位置按工作区推导；旧版 settings.json 里的 storageDir 会被忽略。
 */
function emptySettings() {
  return { builtins: {}, skills: {}, packSkills: {}, libraryWhitelist: [], libraryKnown: [] }
}

function loadSettings() {
  let parsed = null
  try {
    parsed = JSON.parse(readFileSync(settingsFile(), 'utf8'))
  } catch {
    return emptySettings()
  }
  if (!parsed || typeof parsed !== 'object') return { builtins: {}, skills: {}, libraryWhitelist: [], libraryKnown: [] }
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
    builtins: readMap(parsed.builtins),
    skills: readMap(parsed.skills),
    /** deepseek-stack 技能包：true 才真进模型技能目录，没设置过算关。 */
    packSkills: readMap(parsed.packSkills),
    /** 白名单里的工作区才收资料库那段提示；存绝对路径。 */
    libraryWhitelist: Array.isArray(parsed.libraryWhitelist)
      ? parsed.libraryWhitelist.filter(entry => typeof entry === 'string' && entry.trim() !== '')
      : [],
    /**
     * 见过的工作区：会话关掉之后面板里还留一行，白名单不用重新找；
     * 只由 Host 自己记（面板每读一次状态就补一次），不是用户填的路径表。
     */
    libraryKnown: Array.isArray(parsed.libraryKnown)
      ? parsed.libraryKnown.filter(entry => typeof entry === 'string' && entry.trim() !== '')
      : [],
  }
}

/** 内置指令 / 技能的显示开关：没设置过的一律算「显示」。 */function displayMap(rows, saved) {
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

/** 这个工作区在不在白名单里：按小写绝对路径比。 */
function isWhitelisted(cwd, settings = loadSettings()) {
  const key = pathKey(cwd)
  return (settings.libraryWhitelist || []).some(entry => pathKey(entry) === key)
}

/** 加 / 减白名单，返回改好的设置（落盘由调用方做）。 */
function withWhitelist(settings, cwd, enabled) {
  const key = pathKey(cwd)
  const rest = (settings.libraryWhitelist || []).filter(entry => pathKey(entry) !== key)
  return { ...settings, libraryWhitelist: enabled ? [...rest, resolve(cwd)] : rest }
}

function saveSettings(settings) {
  const file = settingsFile()
  mkdirSync(dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  writeFileSync(temp, `${JSON.stringify({ version: SETTINGS_VERSION, ...settings }, null, 2)}\n`, 'utf8')
  renameSync(temp, file)
}

/* ------------------------------------------------------------------ */
/* deepseek-stack 技能包：读 SKILL.md，按开关做成技能 provider          */
/* ------------------------------------------------------------------ */

/** 技能名与目录名一一对应；这个包只提供技能，不碰 DSH 的其它服务。 */
const PACK_PROVIDER = 'better-standard-pack'
/** 一个包里的技能，同层没有重名，rank 只影响与别的 custom 源撞名时的先后。 */
const PACK_RANK = 300
/** 读盘缓存：面板一次 /state 和 provider 一次 list() 不该各读 29 个文件。 */
const PACK_CACHE_MS = 800

/**
 * 技能包根目录：`dev/deepseek-stack/skills`。
 *
 * index.js 在 `dev/better-standard/` 下，隔壁就是它，所以按自身位置推，别写死盘符。
 * `BETTER_STANDARD_PACK` 可以整体换一个目录（技能包挪位置时不用改代码）。
 */
function packRoot() {
  const override = process.env.BETTER_STANDARD_PACK
  if (typeof override === 'string' && override.trim() !== '') return resolve(override.trim())
  return join(dirname(fileURLToPath(import.meta.url)), '..', 'deepseek-stack', 'skills')
}

/** 只认 SKILL.md 开头那段 `---` 里的 `name` / `description`，别的字段本包不用。 */
function readFrontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n?/.exec(text)
  if (match === null) return { fields: {}, body: text }
  const fields = {}
  for (const line of match[1].split(/\r?\n/)) {
    const pair = /^([A-Za-z][A-Za-z0-9_-]*):[ \t]*(.*)$/.exec(line)
    if (pair === null) continue
    let value = pair[2].trim()
    if (value.length >= 2) {
      const first = value[0]
      const last = value[value.length - 1]
      if ((first === '"' && last === '"') || (first === "'" && last === "'")) value = value.slice(1, -1)
    }
    fields[pair[1]] = value
  }
  return { fields, body: text.slice(match[0].length) }
}

/**
 * 扫一遍技能包。只认 `<根>/<名字>/SKILL.md` 这一层——和 DSH 本地技能目录的规则一致。
 * 缺 name 或 description 的条目直接跳过（坏一条不该让整页空掉）。
 */
function readPack() {
  const root = packRoot()
  const result = { root, ok: false, error: null, items: [] }
  let entries
  try {
    entries = readdirSync(root, { withFileTypes: true })
  } catch (error) {
    result.error = `读不到技能包目录：${describe(error)}`
    return result
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const dir = join(root, entry.name)
    const file = join(dir, 'SKILL.md')
    let text
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      continue
    }
    const { fields, body } = readFrontmatter(text)
    const name = typeof fields.name === 'string' ? fields.name.trim() : ''
    const description = typeof fields.description === 'string' ? fields.description.trim() : ''
    if (name === '' || description === '') continue
    result.items.push({ name, description, body: body.trimStart(), dir, file })
  }
  result.items.sort((a, b) => a.name.localeCompare(b.name))
  result.ok = result.items.length > 0
  if (!result.ok && result.error === null) result.error = '这个目录里没有带 SKILL.md 的技能'
  return result
}

let packCache = null

/** 短时缓存：同一轮里 provider 与面板读的是同一份结果。 */
function packSnapshot() {
  const now = Date.now()
  if (packCache !== null && now - packCache.at < PACK_CACHE_MS) return packCache.value
  const value = readPack()
  packCache = { at: now, value }
  return value
}

function packItem(name) {
  return packSnapshot().items.find(item => item.name === name)
}

/**
 * 技能 provider：开着的才出现在目录里，关掉的下一次读就消失。
 *
 * 注册在 agent 作用域（`childCtx`），所以只有本模式的会话看得到这些技能；
 * 开关一变就 invalidate，DSH 会在下一个 step 补一条替换目录。
 */
function createPackProvider(entry) {
  return (control) => {
    entry.invalidateSkills = () => {
      try {
        control.invalidate()
      } catch {
        /* 注册已经结束：没什么可失效的 */
      }
    }
    return {
      name: PACK_PROVIDER,
      list: async () => {
        const enabled = loadSettings().packSkills
        const rows = []
        for (const item of packSnapshot().items) {
          if (enabled[item.name] !== true) continue
          rows.push({
            name: item.name,
            description: item.description,
            invocation: { modelInvocable: true, userInvocable: true },
            source: 'custom',
            provider: PACK_PROVIDER,
            rank: PACK_RANK,
            path: item.file,
            resourceBase: { kind: 'directory', path: item.dir },
            locator: item.name,
          })
        }
        return rows
      },
      get: async (candidate) => {
        const name = typeof candidate.locator === 'string' ? candidate.locator : candidate.name
        // 目录里还可能挂着刚关掉的那条：这时候按「不在了」回答，别让模型以为还能用。
        if (loadSettings().packSkills[name] !== true) return undefined
        const item = packItem(name)
        if (item === undefined) return undefined
        return {
          name: item.name,
          description: item.description,
          invocation: { modelInvocable: true, userInvocable: true },
          source: 'custom',
          provider: PACK_PROVIDER,
          path: item.file,
          resourceBase: { kind: 'directory', path: item.dir },
          content: item.body,
        }
      },
    }
  }
}

/** 面板那一格需要的状态：根目录、读没读到、每个技能开没开。 */
function packPayload(settings) {
  const pack = packSnapshot()
  const enabled = settings.packSkills || {}
  const items = pack.items.map(item => ({
    name: item.name,
    title: packTitles[item.name] || item.name,
    // 面板显示中文小字；表里没有的（包自己新增了技能）退回英文原文，不至于空着。
    text: packNotes[item.name] || item.description,
    enabled: enabled[item.name] === true,
  }))
  return {
    root: pack.root,
    ok: pack.ok,
    error: pack.error,
    items,
    enabledCount: items.filter(item => item.enabled).length,
    total: items.length,
  }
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

/** 整台电脑的入口：盘符 + 主目录。只读，不建任何东西。 */
function globalDriveEntries() {
  const drives = []
  for (let code = 65; code <= 90; code += 1) {
    const letter = String.fromCharCode(code)
    const root = `${letter}:\\`
    if (existsSync(root)) drives.push({ name: `${letter}:`, path: root, kind: 'drive' })
  }
  drives.push({ name: '主目录', path: homedir(), kind: 'home' })
  return drives
}

/** 列任意绝对路径；只读，目录不存在/被拒时把原因交回面板。 */
function listGlobalDirectory(requested) {
  const target = resolve(String(requested || ''))
  if (!isAbsolute(String(requested || ''))) {
    const error = new Error('路径必须是绝对路径')
    error.status = 400
    throw error
  }
  let stat
  try {
    stat = statSync(target)
  } catch (error) {
    const denied = new Error(`打不开这个目录：${describe(error)}`)
    denied.status = 403
    throw denied
  }
  if (!stat.isDirectory()) {
    const error = new Error('这不是一个目录')
    error.status = 400
    throw error
  }
  let raw = []
  try {
    raw = readdirSync(target, { withFileTypes: true })
  } catch (error) {
    const denied = new Error(`读不了这个目录：${describe(error)}`)
    denied.status = 403
    throw denied
  }
  const entries = []
  for (const entry of raw.slice(0, 1000)) {
    const full = join(target, entry.name)
    let info = null
    try {
      info = statSync(full)
    } catch {
      info = null
    }
    const type = entry.isDirectory() ? 'directory' : entry.isFile() ? 'file' : 'other'
    entries.push({
      name: entry.name,
      path: full,
      type,
      size: info && info.isFile() ? info.size : 0,
      mtime: info ? info.mtimeMs : 0,
    })
  }
  entries.sort((left, right) => {
    if (left.type !== right.type) return left.type === 'directory' ? -1 : 1
    return left.name.localeCompare(right.name, undefined, { numeric: true, sensitivity: 'base' })
  })
  const parent = dirname(target)
  return {
    path: target,
    parent: parent === target ? null : parent,
    entries,
  }
}

const RAW_EXT_MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.bmp': 'image/bmp', '.ico': 'image/x-icon',
  '.pdf': 'application/pdf', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.mp4': 'video/mp4',
  '.webm': 'video/webm', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.js': 'text/plain; charset=utf-8',
  '.ts': 'text/plain; charset=utf-8', '.css': 'text/plain; charset=utf-8',
  '.html': 'text/plain; charset=utf-8', '.htm': 'text/plain; charset=utf-8',
}

function mimeForPreview(file) {
  return RAW_EXT_MIME[extname(file).toLowerCase()] || mimeForFile(file)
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

  /* ---------- 每个工作区一个资料库目录 ---------- */

  /**
   * 会话的工作区：以会话头里的 cwd 为准（这是用户在界面上选的那个工作区），
   * 没有就退回 workingDirectory 的投影。只读，不走 ensure —— ensure 会往会话日志里补事件。
   */
  function cwdOf(agent) {
    try {
      const cwd = agent?.session?.header?.cwd
      if (typeof cwd === 'string' && cwd !== '') return cwd
    } catch {
      /* 会话未就绪 */
    }
    try {
      const workingDirectory = ctx.get('workingDirectory')
      if (workingDirectory !== undefined && typeof workingDirectory.get === 'function') {
        const cwd = workingDirectory.get(agent.session)
        if (typeof cwd === 'string' && cwd !== '') return cwd
      }
    } catch {
      /* 没有目录服务 */
    }
    return null
  }

  /** 工作区 → 资料库根目录与产出目录。目录不在这里创建，第一次真正收文件时才建。 */
  function libraryOf(cwd) {
    return {
      cwd,
      dir: join(cwd, LIB_DIR_NAME),
      outputDir: join(cwd, LIB_DIR_NAME, OUTPUT_DIR_NAME),
    }
  }

  /** 面板按钮传来的是工作区路径；只认当前活着的、本模式的工作区，别的路径一律不碰。 */
  function workspaceRowOf(cwd) {
    if (typeof cwd !== 'string' || cwd === '') return null
    const wanted = pathKey(cwd)
    return workspaceRows().find(row => pathKey(row.cwd) === wanted) ?? null
  }

  /** 在系统文件管理器里打开一个已存在的资料库目录。 */
  function openFolder(dir) {
    const command = process.platform === 'win32'
      ? 'explorer.exe'
      : process.platform === 'darwin' ? 'open' : 'xdg-open'
    const child = spawn(command, [dir], { detached: true, stdio: 'ignore' })
    child.on('error', (error) => warn(`打开资料库目录失败：${describe(error)}`))
    child.unref()
  }

  /** 按会话 id 找 live agent：DSH 里 agent id 与 session id 是同一个。 */
  function agentOf(sessionId) {
    if (typeof sessionId !== 'string' || sessionId === '') return undefined
    try {
      const registry = ctx.get('agents')
      if (registry !== undefined && typeof registry.get === 'function') {
        const agent = registry.get(sessionId)
        if (agent !== undefined) return agent
      }
    } catch {
      /* 老版本没有 get，退回扫清单 */
    }
    try {
      const agents = ctx.agents?.list?.()
      if (!Array.isArray(agents)) return undefined
      return agents.find(agent => String(agent?.id) === sessionId
        || String(agent?.session?.id) === sessionId)
    } catch {
      return undefined
    }
  }

  /** 一次请求对应的资料库：会话 → 工作区 → better-standard-lib。 */
  function libraryForSession(sessionId) {
    const agent = agentOf(sessionId)
    if (agent === undefined) return null
    const cwd = cwdOf(agent)
    return cwd === null ? null : libraryOf(cwd)
  }

  /**
   * 目录里的文件：总数 + 最近十几个（按修改时间）。
   * 面板要的是「里面有没有东西」，不是完整清单，所以不扫子目录。
   */
  function fileSummaryOf(dir) {
    const all = listStorage(dir, 500)
    return {
      count: all.length,
      files: all.slice(0, 12).map(file => ({ name: file.name, size: file.size, mtime: file.mtime })),
    }
  }

  /**
   * 一个工作区一行。
   * 目录状态每次都现读——「以前建过」不等于「现在还在」，外面删掉要立刻反映出来。
   */
  function workspaceRowFor(cwd, settings, live) {
    const dir = join(cwd, LIB_DIR_NAME)
    const outputDir = join(dir, OUTPUT_DIR_NAME)
    return {
      ...libraryOf(cwd),
      exists: existsSync(dir),
      outputExists: existsSync(outputDir),
      // 只有白名单里的工作区才收资料库那段提示。
      whitelisted: isWhitelisted(cwd, settings),
      live: live === true,
      inputs: fileSummaryOf(dir),
      outputs: fileSummaryOf(outputDir),
    }
  }

  /**
   * 把这次见到的工作区记进设置：会话关掉之后面板里还留一行，
   * 白名单不用为了改一下就把会话重新开起来。只在多出新路径时才写盘。
   */
  function rememberWorkspaces(settings, cwds) {
    const known = Array.isArray(settings.libraryKnown) ? settings.libraryKnown : []
    const seen = new Set(known.map(entry => pathKey(entry)))
    const added = []
    for (const cwd of cwds) {
      const key = pathKey(cwd)
      if (seen.has(key)) continue
      seen.add(key)
      added.push(resolve(cwd))
    }
    if (added.length === 0) return { known, settings }
    const next = [...known, ...added]
    const nextSettings = { ...settings, libraryKnown: next }
    try {
      saveSettings(nextSettings)
    } catch (error) {
      warn('记不住见过的工作区', error)
    }
    return { known: next, settings: nextSettings }
  }

  /** 面板列的工作区：活着的会话 + 以前见过的，按工作区去重（同一目录开两个会话只算一个）。 */
  function workspaceRows() {
    const settings = loadSettings()
    let agents = []
    try {
      agents = ctx.agents?.list?.() ?? []
    } catch {
      agents = []
    }
    const rows = []
    const seen = new Set()
    for (const agent of agents) {
      try {
        if (!isBetterStandard(agent)) continue
        const cwd = cwdOf(agent)
        if (cwd === null) continue
        const key = pathKey(cwd)
        if (seen.has(key)) continue
        seen.add(key)
        rows.push(workspaceRowFor(cwd, settings, true))
      } catch {
        /* 单个会话读不到就跳过，不影响面板 */
      }
    }
    const remembered = rememberWorkspaces(settings, rows.map(row => row.cwd))
    for (const cwd of remembered.known) {
      const key = pathKey(cwd)
      if (seen.has(key)) continue
      seen.add(key)
      rows.push(workspaceRowFor(cwd, remembered.settings, false))
    }
    // 活着的排前面，其余按路径；关掉的会话那一行别把常用的挤下去。
    rows.sort((a, b) => {
      if (a.live !== b.live) return a.live ? -1 : 1
      return a.cwd.localeCompare(b.cwd)
    })
    return rows
  }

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

  /** DSH 第一方命令的 definitionId：用来把「DSH 内置」和「本机插件」分成两组。 */
  const DSH_COMMAND_DEFINITIONS = new Set([
    '@deepseek-ai/dsh-command-goal',
    '@deepseek-ai/dsh-plan-mode',
    '@deepseek-ai/dsh-command-feedback',
    '@deepseek-ai/dsh-command-compact',
    '@deepseek-ai/dsh-permission-presets',
    '@deepseek-ai/dsh-session-log-export',
  ])

  /** 拿不到描述符（纯静态回退）时，按名字认这几条属于 DSH。 */
  const DSH_COMMAND_NAMES = new Set(['goal', 'plan', 'feedback', 'compact', 'permission', 'export'])

  /** 一条命令是 DSH 自带的（dsh）还是本机插件注册的（plugin）。 */
  function commandOrigin(descriptor, name) {
    if (descriptor && typeof descriptor.definitionId === 'string') {
      return DSH_COMMAND_DEFINITIONS.has(descriptor.definitionId) ? 'dsh' : 'plugin'
    }
    return DSH_COMMAND_NAMES.has(name) ? 'dsh' : 'plugin'
  }

  /** 把静态中文对照表与运行时清单合起来：认识的名字保留中文，不认识的补在后面。 */
  function liveBuiltinRows() {
    const descriptors = liveCommandDescriptors()
    if (descriptors === null) {
      return {
        rows: glossary.builtins.map(row => ({ ...row, origin: commandOrigin(undefined, row.name) })),
        live: false,
      }
    }
    const byName = new Map(descriptors.map(descriptor => [descriptor.name, descriptor]))
    const own = new Set(catalog.map(entry => entry.name))
    const rows = []
    const seen = new Set()
    for (const row of glossary.builtins) {
      if (own.has(row.name)) continue
      const descriptor = byName.get(row.name)
      if (descriptor === undefined) continue
      rows.push({ ...row, origin: commandOrigin(descriptor, row.name) })
      seen.add(row.name)
    }
    for (const descriptor of descriptors) {
      if (seen.has(descriptor.name) || own.has(descriptor.name)) continue
      rows.push({
        name: descriptor.name,
        title: descriptor.name,
        text: descriptor.description || '由 DSH 或其他插件提供。',
        origin: commandOrigin(descriptor, descriptor.name),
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
      // 技能包里的技能在「技能」页另有真开关，这里不再重复列一遍。
      const packNames = new Set(packSnapshot().items.map(item => item.name))
      const rows = list
        .filter(skill => skill && typeof skill.name === 'string' && skill.invocation?.userInvocable !== false)
        .filter(skill => !packNames.has(skill.name))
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
      // skills 一起注入：技能包要注册到本 agent 的作用域，别的预置才看不到。
      inject: ['commands', 'skills'],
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
        // 技能包：注册在 agent 作用域，开关一变就 invalidate；DSH 下一 step 补替换目录。
        try {
          entry.disposeSkills = childCtx.skills.registerProvider(createPackProvider(entry))
        } catch (error) {
          entry.disposeSkills = null
          entry.invalidateSkills = null
          warn('注册 deepseek-stack 技能包失败', error)
        }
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
    const entry = {
      names: [],
      reload: null,
      fiber: null,
      error: null,
      agent,
      visible: null,
      descriptors: null,
      invalidateSkills: null,
      disposeSkills: null,
    }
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
      entry.disposeSkills?.()
    } catch (error) {
      warn('卸载技能包失败', error)
    }
    entry.disposeSkills = null
    entry.invalidateSkills = null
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

  /** 技能包开关变了：让每个本模式会话的技能目录失效，下一个 step 重算。 */
  function invalidatePackSkills() {
    for (const entry of mounted.values()) {
      try {
        entry.invalidateSkills?.()
      } catch (error) {
        warn('刷新技能包目录失败', error)
      }
    }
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

  /* ---------- 系统提示：资料库规矩按工作区注入 ---------- */

  /**
   * 每次组装提示时算一次：只对本模式的会话给这段；工作区不在白名单里就返回空串。
   * DSH 会把空文本的 section 整段丢掉，所以「不给」是真的一个字都不出现。
   */
  function fileLibraryText(context) {
    const agent = context === null || context === undefined ? undefined : context.agent
    if (agent === undefined || agent === null) return ''
    let ours = false
    try {
      ours = mounted.has(agent) || presetIdOf(agent) === PRESET_ID
    } catch {
      ours = false
    }
    if (!ours) return ''
    const cwd = cwdOf(agent)
    if (cwd === null || !isWhitelisted(cwd)) return ''
    return FILE_LIBRARY_TEXT
  }

  ctx.effect(() => ctx.systemPrompt.section({
    name: 'better-standard:file-library',
    order: FILE_LIBRARY_ORDER,
    interpolate: false,
    text: fileLibraryText,
  }), 'better-standard: file library prompt')

  /* ---------- 面板接口 ---------- */

  async function payload() {
    const settings = loadSettings()
    // 目录以运行时为准：装 / 卸技能、别的插件加指令，面板不用改代码就能跟上。
    const [builtinSet, skillSet] = await Promise.all([liveBuiltinRows(), liveSkillRows()])
    const builtins = builtinSet.rows
    const pack = packPayload(settings)
    // 开着的技能包条目也进这张表：添加面板能直接插入 /ds-xxx；
    // 技能页自己按 `pack` 标记把它们排除，避免同一批技能出现两次。
    const skills = [
      ...skillSet.rows,
      ...pack.items.filter(item => item.enabled).map(item => ({
        name: item.name,
        title: item.title,
        text: item.text,
        pack: true,
      })),
    ]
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
      storage: await storagePayload(),
      builtins: builtinDisplay(settings, builtins),
      skills: skillDisplay(settings, skills),
      pack,
    }
  }

  /**
   * 存放位置：不再是一个全局目录，而是「一个工作区一个位置」。
   * 面板只读展示推导结果，不给手填；改位置就是换工作区。
   * ruleText 是白名单会放行的那段原文，面板上可以直接翻出来看效果。
   */
  function storagePayload() {
    return {
      mode: 'per-workspace',
      dirName: LIB_DIR_NAME,
      outputName: OUTPUT_DIR_NAME,
      ruleText: FILE_LIBRARY_TEXT,
      workspaces: workspaceRows(),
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
      pack: (() => {
        const pack = packSnapshot()
        const settings = loadSettings()
        return {
          root: pack.root,
          ok: pack.ok,
          error: pack.error,
          total: pack.items.length,
          enabledCount: pack.items.filter(item => settings.packSkills[item.name] === true).length,
        }
      })(),
      sessions: [...mounted.entries()].map(([agent, entry]) => ({
        id: String(agent.id),
        preset: presetIdOf(agent) ?? null,
        commands: [...entry.names],
        skills: entry.invalidateSkills !== null,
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

    /* ---------- 存放位置（按工作区推导，只读） ---------- */

    if (req.method === 'GET' && sub === '/settings') {
      sendJson(res, 200, { ok: true, storage: await storagePayload() })
      return
    }

    if (req.method === 'POST' && sub === '/settings') {
      if (!requireJson(req, res)) return
      const body = await readJson(req)
      const settings = loadSettings()
      const next = { ...settings }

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

      // deepseek-stack 技能包：单个翻，或者整包开 / 关。
      let packChanged = false
      if (body.packSkills && typeof body.packSkills === 'object') {
        const merged = { ...settings.packSkills }
        for (const [name, value] of Object.entries(body.packSkills)) {
          if (typeof value !== 'boolean') continue
          merged[name] = value
          packChanged = true
        }
        next.packSkills = merged
      }
      if (typeof body.packAll === 'boolean') {
        const merged = {}
        for (const item of packSnapshot().items) merged[item.name] = body.packAll
        next.packSkills = merged
        packChanged = true
      }

      try {
        saveSettings(next)
      } catch (error) {
        sendJson(res, 400, { ok: false, error: `存不下来：${describe(error)}` })
        return
      }
      if (packChanged) invalidatePackSkills()
      sendJson(res, 200, await payload())
      return
    }

    /* ---------- 资料库：刷新 / 手动建立 / 打开 / 收文件 / 白名单 ---------- */

    // 只读刷新：面板在窗口回到前台时用它核对目录还在不在，比整页 /state 轻。
    if (req.method === 'GET' && sub === '/library') {
      sendJson(res, 200, { ok: true, storage: storagePayload() })
      return
    }

    if (req.method === 'POST' && sub === '/library/build') {
      if (!requireJson(req, res)) return
      const body = await readJson(req)
      const row = workspaceRowOf(body.cwd)
      if (row === null) {
        sendJson(res, 400, { ok: false, error: '找不到这个工作区' })
        return
      }
      // 手动建立是「我真的要用它了」：一次把输入层和产出层都建好，
      // 省得建完一个还差一个。平时仍然只在真收文件 / 真产出时才建。
      try {
        mkdirSync(row.dir, { recursive: true })
        mkdirSync(row.outputDir, { recursive: true })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: `建不了资料库目录：${describe(error)}` })
        return
      }
      sendJson(res, 200, {
        ok: true,
        dir: row.dir,
        outputDir: row.outputDir,
        storage: storagePayload(),
      })
      return
    }

    if (req.method === 'POST' && sub === '/library/open') {
      if (!requireJson(req, res)) return
      const body = await readJson(req)
      const row = workspaceRowOf(body.cwd)
      if (row === null) {
        sendJson(res, 400, { ok: false, error: '找不到这个工作区' })
        return
      }
      const part = body.part === 'output' ? 'output' : 'root'
      const dir = part === 'output' ? row.outputDir : row.dir
      // 目录可能在别处被删掉了：这里现查，缺了就带 code 回去，
      // 面板据此把按钮退回「手动建立」，而不是让一个打不开的按钮一直挂着。
      if (!existsSync(dir)) {
        sendJson(res, 400, {
          ok: false,
          code: 'missing',
          part,
          error: part === 'output'
            ? '产出目录还没建（也可能刚在外面被删了），先点「手动建立」'
            : '资料库目录还没建（也可能刚在外面被删了），先点「手动建立」',
        })
        return
      }
      openFolder(dir)
      sendJson(res, 200, { ok: true, dir })
      return
    }

    if (req.method === 'POST' && sub === '/library/upload') {
      if (!requireJson(req, res)) return
      const body = await readJson(req, UPLOAD_BODY_BYTES)
      const row = workspaceRowOf(body.cwd)
      if (row === null) {
        sendJson(res, 400, { ok: false, error: '找不到这个工作区' })
        return
      }
      const items = Array.isArray(body.items) ? body.items.slice(0, MAX_UPLOAD_ITEMS) : []
      if (items.length === 0) {
        sendJson(res, 400, { ok: false, error: '没有收到要收的文件' })
        return
      }
      try {
        mkdirSync(row.dir, { recursive: true })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: `建不了资料库目录：${describe(error)}` })
        return
      }
      const saved = []
      const failed = []
      for (const item of items) {
        try {
          saved.push(await importItem(row.dir, item))
        } catch (error) {
          failed.push({ name: item && item.name ? String(item.name) : '', error: describe(error) })
        }
      }
      if (saved.length === 0) {
        sendJson(res, 400, { ok: false, error: `一个都没收下来：${failed.map(entry => entry.error).join('；')}` })
        return
      }
      sendJson(res, 200, {
        ok: true,
        dir: row.dir,
        saved,
        failed,
        storage: storagePayload(),
      })
      return
    }

    if (req.method === 'POST' && sub === '/whitelist') {
      if (!requireJson(req, res)) return
      const body = await readJson(req)
      const row = workspaceRowOf(body.cwd)
      if (row === null) {
        sendJson(res, 400, { ok: false, error: '找不到这个工作区' })
        return
      }
      try {
        saveSettings(withWhitelist(loadSettings(), row.cwd, body.enabled === true))
      } catch (error) {
        sendJson(res, 500, { ok: false, error: `存不下来：${describe(error)}` })
        return
      }
      sendJson(res, 200, { ok: true, storage: storagePayload() })
      return
    }

    // 忘记一行：只针对已经没有活会话的工作区，顺手把它的白名单也摘掉，
    // 免得面板里堆一串早就搬走 / 删掉的路径。
    if (req.method === 'POST' && sub === '/library/forget') {
      if (!requireJson(req, res)) return
      const body = await readJson(req)
      const row = workspaceRowOf(body.cwd)
      if (row === null) {
        sendJson(res, 400, { ok: false, error: '找不到这个工作区' })
        return
      }
      if (row.live === true) {
        sendJson(res, 400, { ok: false, error: '这个工作区还有活着的会话，先别忘掉它' })
        return
      }
      const settings = loadSettings()
      const key = pathKey(row.cwd)
      const next = {
        ...settings,
        libraryKnown: (settings.libraryKnown || []).filter(entry => pathKey(entry) !== key),
        libraryWhitelist: (settings.libraryWhitelist || []).filter(entry => pathKey(entry) !== key),
      }
      try {
        saveSettings(next)
      } catch (error) {
        sendJson(res, 500, { ok: false, error: `存不下来：${describe(error)}` })
        return
      }
      sendJson(res, 200, { ok: true, storage: storagePayload() })
      return
    }

    /* ---------- 全局资源管理器：盘符 / 任意目录 / 标签图标 ---------- */

    if (req.method === 'POST' && sub === '/fs/open') {
      if (!requireJson(req, res)) return
      const body = await readJson(req)
      const path = typeof body.path === 'string' ? body.path : ''
      if (!isAbsolute(path)) {
        sendJson(res, 400, { ok: false, error: '路径必须是绝对路径' })
        return
      }
      const target = resolve(path)
      try {
        statSync(target)
      } catch (error) {
        sendJson(res, 404, { ok: false, error: describe(error) })
        return
      }
      try {
        // 和 dsh-workspace-explorer 一样走 ShellExecuteEx：能识别 Windows 11 的
        // UserChoiceLatest（学芽），也能把“没有关联程序”如实返回，不再假成功。
        const script = [
          "$ErrorActionPreference = 'Stop'",
          `Add-Type -Path '${SHELL_OPEN_ASSET.replace(/'/g, "''")}'`,
          `[ShellOpen]::Open('${target.replace(/'/g, "''")}')`,
        ].join('; ')
        const stdout = execFileSync('powershell.exe', [
          '-NoProfile',
          '-NonInteractive',
          '-STA',
          '-Command',
          script,
        ], { timeout: 15000, windowsHide: true, encoding: 'utf8' })
        const match = /(-?\d+)\s*$/u.exec(String(stdout))
        const code = match ? Number(match[1]) : -1
        if (code === 0) {
          sendJson(res, 200, { ok: true })
        } else {
          sendJson(res, 409, { ok: false, error: `本机程序没有打开这个文件（Windows ${code}）` })
        }
      } catch (error) {
        sendJson(res, 500, { ok: false, error: describe(error) })
      }
      return
    }

    if (req.method === 'GET' && sub === '/fs/raw') {
      const requested = url.searchParams.get('path') || ''
      if (!isAbsolute(requested)) {
        sendJson(res, 400, { ok: false, error: '路径必须是绝对路径' })
        return
      }
      const target = resolve(requested)
      let stat
      try {
        stat = statSync(target)
      } catch (error) {
        sendJson(res, 404, { ok: false, error: describe(error) })
        return
      }
      if (!stat.isFile()) {
        sendJson(res, 400, { ok: false, error: '这不是普通文件' })
        return
      }
      try {
        res.writeHead(200, {
          'content-type': mimeForPreview(target),
          'content-length': stat.size,
          'cache-control': 'no-store',
        })
        createReadStream(target).pipe(res)
      } catch (error) {
        sendJson(res, 500, { ok: false, error: describe(error) })
      }
      return
    }

    if (req.method === 'GET' && sub === '/fs/icon') {
      try {
        const iconUrl = url.searchParams.get('kind') === 'drive' ? FS_DRIVE_ICON_URL : FS_ICON_URL
        const icon = readFileSync(iconUrl)
        res.writeHead(200, {
          'content-type': 'image/x-icon',
          'content-length': icon.length,
          'cache-control': 'public, max-age=86400',
        })
        res.end(icon)
      } catch {
        sendJson(res, 404, { ok: false, error: '图标没找到' })
      }
      return
    }

    if (req.method === 'GET' && sub === '/fs/drives') {
      sendJson(res, 200, { ok: true, drives: globalDriveEntries() })
      return
    }

    if (req.method === 'GET' && sub === '/fs/list') {
      const requested = url.searchParams.get('path') || ''
      try {
        sendJson(res, 200, { ok: true, ...listGlobalDirectory(requested) })
      } catch (error) {
        sendJson(res, error.status || 500, { ok: false, error: describe(error) })
      }
      return
    }

    /* ---------- 文件：列表 + 收进来 ---------- */

    if (req.method === 'GET' && sub === '/files/raw') {
      const requested = url.searchParams.get('path') || ''
      const library = await libraryForSession(url.searchParams.get('sessionId') || '')
      let ok = false
      try {
        ok = library !== null && requested !== '' && isInside(library.dir, requested)
          && existsSync(requested) && statSync(requested).isFile()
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
      const library = await libraryForSession(url.searchParams.get('sessionId') || '')
      if (library === null) {
        sendJson(res, 400, { ok: false, error: '找不到这个会话的工作区' })
        return
      }
      // 只读：目录还不存在时这里是空列表，不会为看一眼就建目录。
      sendJson(res, 200, {
        ok: true,
        dir: library.dir,
        outputDir: library.outputDir,
        files: listStorage(library.dir),
      })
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
      const library = await libraryForSession(typeof body.sessionId === 'string' ? body.sessionId : '')
      if (library === null) {
        sendJson(res, 400, { ok: false, error: '找不到这个会话的工作区' })
        return
      }
      const dir = library.dir
      // 第一次真正收文件时才建目录；只是打开面板、看一眼，不留下空文件夹。
      try {
        mkdirSync(dir, { recursive: true })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: `建不了资料库目录：${describe(error)}` })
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
