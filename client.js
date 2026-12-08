/**
 * 「更好的标准模式」· Client 半部
 *
 * 侧栏一个钻石图标 + 一张主面板页：把「更好的标准模式」的指令逐个开 / 关。
 * 视觉按《品牌界面规范 · 简约版 v2》：白面、大圆角、柔光带绿影、无边框、
 * 绿只给开关与强调标签，悬停只变阴影或底色，不位移。
 */

window.__ModuleLoader__.load({
  id: 'better-standard',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState } = React

    const API = '/api/better-standard'
    const COMPUTER_TAB_ID = '@better-standard/computer'
    const COMPUTER_KIND = 'computer'
    const COMPUTER_USB_ICON = `${API}/fs/icon`
    const COMPUTER_DRIVE_ICON = `${API}/fs/icon?kind=drive`
    const LOCAL_FILE_TAB_ID = '@better-standard/local-file'
    const LOCAL_FILE_KIND = 'local-file'
    const LOCAL_FILE_PREFIX = 'dsh-resource://better-standard-file/'
    /** 打开文件会让标签页重新挂载；路径/历史放在模块里，回来还停在原目录。 */
    const computerPathBySession = new Map()
    const computerHistoryBySession = new Map()

    /** 与 catalog.js 的 PRESET_ID 同一个值：client 不能用 ESM 引 host 的目录，只能照抄。 */
    const PRESET_ID = 'better-standard'

    /** 「+」面板插入指令/技能时，需要会话的 input shell。 */
    const composerBridge = { sessions: null, conversation: null }
    let remoteBridge = null
    let sidebarBridge = null

    /* ------------------------------------------------------------------ */
    /* 主题                                                               */
    /* ------------------------------------------------------------------ */

    const themeStore = {
      scheme: 'light',
      listeners: new Set(),
      subscribe(listener) {
        themeStore.listeners.add(listener)
        return () => themeStore.listeners.delete(listener)
      },
      get() {
        return themeStore.scheme
      },
      set(value) {
        const next = value === 'dark' ? 'dark' : 'light'
        if (next === themeStore.scheme) return
        themeStore.scheme = next
        for (const listener of themeStore.listeners) listener()
      },
    }

    function useScheme() {
      return React.useSyncExternalStore(themeStore.subscribe, themeStore.get, () => 'light')
    }

    /* ------------------------------------------------------------------ */
    /* 「+」面板（空壳子）                                                 */
    /* ------------------------------------------------------------------ */

    /**
     * 只记「哪个会话的添加面板开着」：位置完全交给 CSS（贴住输入卡片的上沿），
     * 不在 JS 里测量、不跟随输入框高度重算，避免菜单乱跳。
     * 按会话分开也顺手解决另一个问题：两个输入卡片同时挂载时，只有被点的那个弹。
     */
    const addPanelStore = {
      state: { openFor: null },
      listeners: new Set(),
      subscribe(listener) {
        addPanelStore.listeners.add(listener)
        return () => addPanelStore.listeners.delete(listener)
      },
      get() {
        return addPanelStore.state
      },
      set(next) {
        addPanelStore.state = next
        for (const listener of addPanelStore.listeners) listener()
      },
      toggle(sessionId) {
        if (typeof sessionId !== 'string' || sessionId === '') return
        addPanelStore.set({
          openFor: addPanelStore.state.openFor === sessionId ? null : sessionId,
        })
      },
      closeFor(sessionId) {
        if (addPanelStore.state.openFor === sessionId) addPanelStore.set({ openFor: null })
      },
    }

    /* ------------------------------------------------------------------ */
    /* 发送键：Enter / Ctrl+Enter 切换                                      */
    /* ------------------------------------------------------------------ */

    const SEND_KEY_STORAGE = 'better-standard.send-key'

    function readSendKeyMode() {
      try {
        const saved = window.localStorage.getItem(SEND_KEY_STORAGE)
        if (saved === 'ctrl-enter') return 'ctrl-enter'
      } catch {
        /* 隐私模式 / 禁用本地存储：用默认值 */
      }
      return 'enter'
    }

    const sendKeyStore = {
      mode: readSendKeyMode(),
      listeners: new Set(),
      subscribe(listener) {
        sendKeyStore.listeners.add(listener)
        return () => sendKeyStore.listeners.delete(listener)
      },
      get() {
        return sendKeyStore.mode
      },
      set(mode) {
        const next = mode === 'ctrl-enter' ? 'ctrl-enter' : 'enter'
        if (next === sendKeyStore.mode) return
        sendKeyStore.mode = next
        try {
          window.localStorage.setItem(SEND_KEY_STORAGE, next)
        } catch {
          /* 存不了就只在本次会话生效 */
        }
        for (const listener of sendKeyStore.listeners) listener()
      },
    }

    /** 哪张输入卡片的「发送选项」浮窗开着；只记会话，位置每次按按钮现算。 */
    const sendMenuStore = {
      state: { openFor: null },
      listeners: new Set(),
      subscribe(listener) {
        sendMenuStore.listeners.add(listener)
        return () => sendMenuStore.listeners.delete(listener)
      },
      get() {
        return sendMenuStore.state
      },
      set(next) {
        sendMenuStore.state = next
        for (const listener of sendMenuStore.listeners) listener()
      },
      toggle(sessionId) {
        if (typeof sessionId !== 'string' || sessionId === '') return
        sendMenuStore.set({
          openFor: sendMenuStore.state.openFor === sessionId ? null : sessionId,
        })
      },
      closeFor(sessionId) {
        if (sendMenuStore.state.openFor === sessionId) sendMenuStore.set({ openFor: null })
      },
    }

    /** 左栏分区；先给空壳，内容后续往里接。 */
    const ADD_SECTIONS = [
      { key: 'file', label: '文件', hint: '本地文件、图片与附件' },
      { key: 'commands', label: '指令', hint: '斜杠命令' },
      { key: 'skills', label: '技能', hint: '技能说明' },
      { key: 'modes', label: '模式', hint: 'Agent 预设' },
    ]

    /** 哪些命令是 DSH 自己的；Host 带了 origin 就以 Host 为准，没带才按名字兜底。 */
    const DSH_BUILTIN_NAMES = new Set(['goal', 'plan', 'feedback', 'compact', 'permission', 'export'])
    const commandGroupOf = row => (row.origin === 'dsh' || row.origin === 'plugin'
      ? row.origin
      : (DSH_BUILTIN_NAMES.has(row.name) ? 'dsh' : 'plugin'))

    /**
     * 往输入框里塞一段文字。
     * 先试会话自带的 composer 服务（actions.insertText / appendDraft），拿不到再退到 DOM：
     * 聚焦这张卡片里的 contenteditable，用 execCommand 插进去。
     * 服务是 apply() 时从 ctx 取的，取不到就只剩 DOM 这条路。
     */

    /** `@path` 语法：有空白就加引号；控制字符和双引号没法安全表示。 */
    function formatPathMention(path) {
      const text = String(path || '')
      if (text === '' || /[\u0000-\u001f\u007f-\u009f"]/u.test(text)) return null
      if (!/\s/u.test(text)) return `@${text}`
      return `@"${text}"`
    }

    function baseNameOf(path) {
      const trimmed = String(path || '').replace(/[/\\]+$/u, '')
      const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
      return cut < 0 ? trimmed : trimmed.slice(cut + 1)
    }

    /** 聊天记录里把 @绝对路径 渲染成文件胶囊；只改显示，不改模型收到的文本。 */
    const SENT_PATH_RULE_ID = 'better-standard-path'
    const ABSOLUTE_PATH_RE = /^(?:[A-Za-z]:[\\/]|\\\\)/u

    const sentFilePathRule = {
      id: SENT_PATH_RULE_ID,
      order: 20,
      match(text, from) {
        const source = String(text || '')
        const at = source.indexOf('@', from)
        if (at < 0) return undefined
        const rest = source.slice(at)
        const quoted = /^@"([^"\n]+)"/u.exec(rest)
        if (quoted !== null) {
          if (!ABSOLUTE_PATH_RE.test(quoted[1])) return undefined
          return {
            id: SENT_PATH_RULE_ID,
            start: at,
            end: at + quoted[0].length,
            data: { path: quoted[1], label: baseNameOf(quoted[1]), folder: /[\\/]$/u.test(quoted[1]) },
          }
        }
        const bare = /^@([^\s"`'）】]+)/u.exec(rest)
        if (bare === null || !ABSOLUTE_PATH_RE.test(bare[1])) return undefined
        return {
          id: SENT_PATH_RULE_ID,
          start: at,
          end: at + bare[0].length,
          data: { path: bare[1], label: baseNameOf(bare[1]), folder: /[\\/]$/u.test(bare[1]) },
        }
      },
    }

    function SentFilePathChip(props) {
      const data = props && props.node && props.node.data ? props.node.data : {}
      const path = typeof data.path === 'string' ? data.path : String((props && props.raw) || '')
      const label = typeof data.label === 'string' && data.label !== '' ? data.label : baseNameOf(path)
      const icon = data.folder === true ? '📂' : (isExecutableFileName(path) ? '💻' : '📃')
      return h('span', {
        className: 'bs-sent-file-chip',
        'aria-label': path,
        'data-bs-sent-path': path,
        'data-bs-sent-folder': data.folder === true ? 'true' : 'false',
        onClick: event => {
          event.preventDefault()
          event.stopPropagation()
          openPathPreferred(chatSessionIdOf(event.currentTarget), path, data.folder === true)
        },
      }, `${icon}〖-${label}-〗`)
    }

    /** 聊天记录里的图片胶囊文字 `〖-xxx.png-〗` 也画成胶囊（只改显示）。 */
    const SENT_IMAGE_RULE_ID = 'better-standard-image'
    const SENT_IMAGE_LABEL_RE = /^〖-([^〖〗\n]+\.(?:png|jpe?g|gif|webp)(?:#\d+)?)-〗/iu

    const sentImageRule = {
      id: SENT_IMAGE_RULE_ID,
      order: 15,
      match(text, from) {
        const source = String(text || '')
        const at = source.indexOf('〖-', from)
        if (at < 0) return undefined
        const match = SENT_IMAGE_LABEL_RE.exec(source.slice(at))
        if (match === null) return undefined
        return {
          id: SENT_IMAGE_RULE_ID,
          start: at,
          end: at + match[0].length,
          data: { label: match[1] },
        }
      },
    }

    function SentImageChip(props) {
      const data = props && props.node && props.node.data ? props.node.data : {}
      const label = typeof data.label === 'string' ? data.label : ''
      return h('span', { className: 'bs-sent-image-chip', 'data-bs-sent-label': label }, `📜〖-${label}-〗`)
    }

    /**
     * 把已保存到本地的文件作为内联引用插进输入框。
     * `ref` 指向真实路径（点击预览用），`label` / `clipboardText` 给用户看和发给模型，
     * 例如 label='【图1】' 时，界面是胶囊、模型收到的是【图1】。
     */

    /** 往上找这张输入卡片（`[data-composer-card]`），找不到就是 null。 */
    function composerCardOf(node) {
      try {
        return node && typeof node.closest === 'function' ? node.closest('[data-composer-card]') : null
      } catch {
        return null
      }
    }

    /**
     * 从浮层锚点找它对应的输入卡片：锚点可能和卡片同一层，也可能是卡片的兄弟，
     * 所以先看祖先，再往上几层找后代里的卡片。
     */
    function composerCardNear(node) {
      const direct = composerCardOf(node)
      if (direct !== null) return direct
      try {
        let host = node && node.parentElement
        for (let depth = 0; depth < 5 && host; depth += 1) {
          const card = host.querySelector('[data-composer-card]')
          if (card !== null) return card
          host = host.parentElement
        }
      } catch {
        /* 定位不到就算了 */
      }
      return null
    }

    /** 找当前输入卡片里的原生附件 file input；找不到返回 null。 */
    function nativeFileInputOf(root) {
      try {
        const scope = root && typeof root.querySelectorAll === 'function' ? root : document
        for (const candidate of scope.querySelectorAll('input[type="file"]')) {
          if (candidate.disabled) continue
          if (candidate.closest('.bs-add-panel')) continue
          if (composerCardOf(candidate) === null) continue
          return candidate
        }
      } catch {
        /* 找不到就交给 DSH 原生 */
      }
      return null
    }

    /** 把已经选好的图片文件塞回 DSH 原生的附件 file input，让原生附件栏自己挂图。 */
    function forwardFilesToNativeInput(files, root) {
      if (!Array.isArray(files) || files.length === 0) return false
      const input = nativeFileInputOf(root)
      if (!input) return false
      try {
        const transfer = new DataTransfer()
        for (const file of files) transfer.items.add(file)
        input.files = transfer.files
        input.dispatchEvent(new Event('change', { bubbles: true }))
        return true
      } catch {
        return false
      }
    }

    /** 当前会话的输入 shell；拿不到返回 null。 */
    function composerShellOf(sessionId) {
      try {
        const sessions = composerBridge.sessions
        const conversation = composerBridge.conversation
        if (!sessions || !conversation || !conversation.input || typeof conversation.input.for !== 'function') return null
        const actx = typeof sessions.scope === 'function' ? sessions.scope(sessionId) : null
        return actx ? conversation.input.for(actx) : null
      } catch {
        return null
      }
    }

    /** 会话 -> 胶囊文字 <-> 原生附件 id；删胶囊时靠它找回要删的图。 */
    const imageLinks = new Map()
    // 输入框里自己插的文件/文件夹胶囊：label -> 绝对路径。Lexical 反查偶尔拿不到 ref 时兜底。
    const composerFilePathByLabel = new Map()
    /** 会话 -> 取消订阅函数；每个会话只挂一份输入快照监听。 */
    const imageWatchers = new Map()

    function imageLinksOf(sessionId) {
      let links = imageLinks.get(sessionId)
      if (links === undefined) {
        links = { byLabel: new Map(), byId: new Map() }
        imageLinks.set(sessionId, links)
      }
      return links
    }

    /** 是不是我们插的图片胶囊：`〖-文件名-〗`。 */
    function isImageLabel(text) {
      return /^〖-[\s\S]+-〗$/u.test(String(text || ''))
    }

    /** 快照里所有图片胶囊文字。 */
    function imageLabelsOf(snapshot) {
      const labels = new Set()
      const occurrences = snapshot && Array.isArray(snapshot.occurrences) ? snapshot.occurrences : []
      for (const occurrence of occurrences) {
        const raw = String((occurrence && (occurrence.label || occurrence.clipboardText || occurrence.ref)) || '')
        if (isImageLabel(raw)) labels.add(raw)
      }
      return labels
    }

    /**
     * 监听这个会话的输入快照：图片胶囊被删掉时，把它对应的原生附件一起删掉。
     * 只处理「先删胶囊」这个方向；在附件栏里点 X 删图不会反向删胶囊。
     */
    function ensureImageWatcher(sessionId) {
      if (imageWatchers.has(sessionId)) return
      const shell = composerShellOf(sessionId)
      const store = shell && shell.state
      if (!shell || !store || typeof store.subscribe !== 'function' || typeof store.getSnapshot !== 'function') return
      let previous = imageLabelsOf(store.getSnapshot())
      const off = store.subscribe(() => {
        try {
          const snapshot = store.getSnapshot()
          const current = imageLabelsOf(snapshot)
          const gone = []
          for (const label of previous) if (!current.has(label)) gone.push(label)
          previous = current
          if (gone.length === 0) return
          const links = imageLinks.get(sessionId)
          if (links === undefined) return
          for (const label of gone) {
            const id = links.byLabel.get(label)
            if (id === undefined) continue
            links.byLabel.delete(label)
            links.byId.delete(id)
            // 提交/发送途中草稿会被清空，那不是用户删胶囊，不要动附件。
            if (snapshot.phase !== 'plain' && snapshot.phase !== 'claimed') continue
            // 图已经不在草稿附件里了（刚发送完/别处删了），只清绑定。
            const attached = Array.isArray(snapshot.attachmentIds) ? snapshot.attachmentIds : []
            if (!attached.includes(id)) continue
            try {
              shell.removeAttachment(id)
            } catch {
              /* 附件可能已经不在了 */
            }
            try {
              const conversation = composerBridge.conversation
              if (conversation && typeof conversation.releaseDraftAttachment === 'function') {
                conversation.releaseDraftAttachment(id)
              }
            } catch {
              /* 释放失败不影响删卡片 */
            }
          }
        } catch {
          /* 监听里出错不要影响输入 */
        }
      })
      imageWatchers.set(sessionId, off)
    }

    /**
     * 把图片作为原生草稿附件挂上，返回 attachment id 列表（用于和胶囊绑定）。
     * 走 DSH 自己的 intake：`createDrafts` + `shell.addFiles`，和拖拽进输入框是同一条路。
     */
    function attachImageFiles(sessionId, files) {
      const conversation = composerBridge.conversation
      const shell = composerShellOf(sessionId)
      if (!conversation || !shell || typeof conversation.createDrafts !== 'function'
        || typeof shell.addFiles !== 'function') return null
      let ordinary = true
      try {
        const sessions = composerBridge.sessions
        const binding = sessions && typeof sessions.binding === 'function' ? sessions.binding(sessionId) : null
        const snapshot = binding && binding.session && typeof binding.session.getSnapshot === 'function'
          ? binding.session.getSnapshot()
          : null
        if (snapshot !== null && snapshot !== undefined) ordinary = snapshot.subagent === null
      } catch {
        ordinary = true
      }
      let drafts
      try {
        drafts = conversation.createDrafts(sessionId, files, ordinary)
      } catch {
        return null
      }
      const ids = (Array.isArray(drafts) ? drafts : []).map(draft => draft && draft.id).filter(Boolean)
      if (ids.length === 0) return null
      try {
        if (shell.addFiles([], ids) === false) {
          if (typeof conversation.releaseDraftAttachments === 'function') conversation.releaseDraftAttachments(drafts)
          return null
        }
      } catch {
        return null
      }
      return ids
    }

    /** 插入纯文本；普通文件的 `@path` 用它，不建 reference chip。 */
    function insertPlainPlaceholder(inputActions, label) {
      if (!inputActions || typeof inputActions.captureInsertion !== 'function'
        || typeof inputActions.insertText !== 'function') return false
      let span
      try {
        span = inputActions.captureInsertion()
      } catch {
        return false
      }
      try {
        if (inputActions.insertText(label, span) === false) return false
        inputActions.insertText(' ', inputActions.captureInsertion())
        return true
      } catch {
        return false
      }
    }

    /** 当前会话输入框的 shell 快照（里面带 occurrences），拿不到返回 null。 */
    function composerSnapshotOf(sessionId) {
      try {
        const sessions = composerBridge.sessions
        const conversation = composerBridge.conversation
        if (sessions && conversation && conversation.input && typeof conversation.input.for === 'function') {
          const actx = sessions.scope(sessionId)
          const shell = actx ? conversation.input.for(actx) : null
          if (shell) return typeof shell.getSnapshot === 'function' ? shell.getSnapshot() : shell.snapshot
        }
      } catch {
        /* 服务没接上 */
      }
      return null
    }

    /**
     * 草稿正文，只用来兜底找胶囊。
     * 优先读输入框 DOM（chip 的文字在里面），读不到再退回快照的 draft。
     */
    function draftTextOf(sessionId) {
      try {
        const editor = document.querySelector('[data-composer-card] [contenteditable="true"]')
        if (editor) return editor.textContent || ''
      } catch {
        /* 读不到 DOM 就退回快照 */
      }
      const snapshot = composerSnapshotOf(sessionId)
      return snapshot && typeof snapshot.draft === 'string' ? snapshot.draft : ''
    }

    /** 草稿里已经用掉的图片胶囊文字。 */
    function usedImageLabels(sessionId) {
      const used = imageLabelsOf(composerSnapshotOf(sessionId))
      if (used.size > 0) return used
      // 快照没有 occurrences 时退回正文：chip 的文字也在 DOM 里。
      const re = /〖-[^〖〗\r\n]+-〗/gu
      const text = draftTextOf(sessionId)
      let match
      while ((match = re.exec(text)) !== null) used.add(match[0])
      return used
    }

    /** 文件名兜底：空名字也要有一个能读的标签。 */
    function imageDisplayName(file) {
      const name = baseNameOf(file && file.name ? file.name : '') || '图片'
      const cleaned = name.replace(/[【】〖〗\u0000-\u001f\u007f]/gu, '').trim()
      return cleaned === '' ? '图片' : cleaned
    }

    /** 按文件名为一批新图生成胶囊文字；重名加 #2、#3。 */
    function takeImageLabels(sessionId, files) {
      const used = usedImageLabels(sessionId)
      return files.map(file => {
        const name = imageDisplayName(file)
        let label = `〖-${name}-〗`
        let copy = 2
        while (used.has(label)) {
          label = `〖-${name}#${copy}-〗`
          copy += 1
        }
        used.add(label)
        return label
      })
    }

    /** 通过原生 reference 事件插一个 chip；返回事件有没有发出去。 */
    function emitReferenceChip(sessionId, inputActions, reference) {
      try {
        const sessions = composerBridge.sessions
        const actx = sessions && typeof sessions.scope === 'function' ? sessions.scope(sessionId) : null
        if (!actx || typeof actx.emit !== 'function' || !inputActions
          || typeof inputActions.captureInsertion !== 'function') return false
        const span = inputActions.captureInsertion()
        actx.emit('slash/input-insert-reference', { reference, span })
        return true
      } catch {
        return false
      }
    }

    /** 图片胶囊：文字=`〖-文件名-〗`，模型收到的也是这段。 */
    function insertImageChip(sessionId, inputActions, label) {
      return emitReferenceChip(sessionId, inputActions, {
        source: 'reference',
        ref: label,
        label,
        clipboardText: label,
      })
    }

    /** 宿主路径：Desktop 的 preload 桥优先，退回旧 Electron 的 file.path。 */
    function hostPathOf(file) {
      try {
        const bridge = globalThis.__DSH_HOST_PATHS__
        if (bridge && typeof bridge.pathFor === 'function') {
          const value = bridge.pathFor(file)
          if (typeof value === 'string' && value !== '') return value
        }
      } catch {
        /* 没有桥就走 file.path */
      }
      return file && typeof file.path === 'string' ? file.path : ''
    }

    /** 文件名清洗：去路径、去方括号和控制字符；空名字兜底。 */
    function cleanFileName(name, fallback) {
      const base = baseNameOf(String(name || '')) || ''
      const cleaned = base.replace(/[【】〖〗\u0000-\u001f\u007f]/gu, '').trim()
      return cleaned === '' ? fallback : cleaned
    }

    /** 文件卡片能不能插：原生 reference 事件得接得上。 */
    function referenceEventReady(sessionId) {
      try {
        const sessions = composerBridge.sessions
        const actx = sessions && typeof sessions.scope === 'function' ? sessions.scope(sessionId) : null
        return actx !== null && actx !== undefined && typeof actx.emit === 'function'
      } catch {
        return false
      }
    }

    /**
     * 文件/文件夹卡片：只插一条原生引用 chip——label 是 `📃〖-名-〗` / `📂〖-名-〗`，ref 是 @path。
     * 卡片自己就带着路径，删掉卡片等于删掉路径，不用再同步第二条 chip。
     */
    function insertFileCard(sessionId, inputActions, name, path, isDirectory) {
      const folder = isDirectory === true
      const clean = cleanFileName(name, folder ? '文件夹' : '文件')
      const raw = String(path || '')
      const target = folder ? `${raw.replace(/[\\/]+$/u, '')}/` : raw
      const mention = formatPathMention(target) || target
      const glyph = folder ? '📂' : (isExecutableFileName(clean) ? '💻' : '📃')
      const label = `${glyph}〖-${clean}-〗`
      const inserted = emitReferenceChip(sessionId, inputActions, {
        source: 'reference',
        ref: mention,
        label,
        clipboardText: mention,
      })
      if (inserted) composerFilePathByLabel.set(`${sessionId}\u0000${label}`, target)
      return inserted
    }

    const libraryDirBySession = new Map()

    async function libraryDirOf(sessionId) {
      if (libraryDirBySession.has(sessionId)) return libraryDirBySession.get(sessionId)
      try {
        const result = await call(`/files?sessionId=${encodeURIComponent(sessionId)}`)
        const dir = result && typeof result.dir === 'string' ? result.dir : ''
        libraryDirBySession.set(sessionId, dir)
        return dir
      } catch {
        return ''
      }
    }

    function normalizeFsPath(value) {
      return String(value || '').replace(/\\/g, '/').replace(/\/+$/u, '').toLowerCase()
    }

    async function copyPathToLibrary(sessionId, path, name) {
      const dir = await libraryDirOf(sessionId)
      const target = normalizeFsPath(path)
      const root = normalizeFsPath(dir)
      if (root !== '' && (target === root || target.startsWith(`${root}/`))) {
        return { path, name, already: true }
      }
      const result = await call('/files', {
        sessionId,
        items: [{ kind: 'path', path, name }],
      })
      const saved = result && Array.isArray(result.saved) ? result.saved[0] : null
      if (!saved || typeof saved.path !== 'string' || saved.path === '') return null
      return saved
    }

    /**
     * 粘贴/拖进来的普通文件先复制到 better-standard-lib，再插引用卡片。
     * 这样所有卡片都指向工作区内的副本，右侧栏能稳定打开；原文件不动。
     * 文件夹先尝试同一个 /files 接口，失败就退回原路径卡片，不阻断输入。
     */
    async function insertCopiedFileCards(sessionId, inputActions, files, paths, directories) {
      let failed = 0
      for (let index = 0; index < files.length; index += 1) {
        const file = files[index]
        const source = paths[index]
        if (!file || typeof source !== 'string' || source === '') continue
        let saved = null
        try {
          saved = await copyPathToLibrary(sessionId, source, file.name)
        } catch {
          saved = null
        }
        const isDirectory = directories !== undefined && directories !== null && directories.has(file)
        if (saved === null) {
          failed += 1
          insertFileCard(sessionId, inputActions, file.name, source, isDirectory)
          continue
        }
        insertFileCard(sessionId, inputActions, saved.name || file.name, saved.path, isDirectory)
      }
      if (failed > 0) {
        showPathToast(`${failed} 个文件没复制进资料库，已按原路径插入`, 'error')
      }
    }

    /**
     * 兜底核对：以编辑区里真实存在的胶囊为准，删掉已经没有胶囊的图片附件。
     * 只处理「胶囊先没了」这个方向，不碰正文。
     */
    function reconcileImageAttachments(sessionId, card) {
      const shell = composerShellOf(sessionId)
      const snapshot = shell && shell.snapshot
      if (!shell || !snapshot || !card) return
      if (snapshot.phase !== 'plain' && snapshot.phase !== 'claimed') return
      const links = imageLinks.get(sessionId)
      if (!links || links.byLabel.size === 0) return
      const present = new Set()
      for (const chip of card.querySelectorAll('[data-composer-chip="reference"]')) {
        const label = chipLabelOf(chip)
        if (label !== '') present.add(label)
      }
      const attached = Array.isArray(snapshot.attachmentIds) ? snapshot.attachmentIds : []
      for (const [label, id] of Array.from(links.byLabel.entries())) {
        if (present.has(label)) continue
        links.byLabel.delete(label)
        links.byId.delete(id)
        if (!attached.includes(id)) continue
        try {
          shell.removeAttachment(id)
        } catch {
          /* 附件可能已经不在了 */
        }
        try {
          const conversation = composerBridge.conversation
          if (conversation && typeof conversation.releaseDraftAttachment === 'function') {
            conversation.releaseDraftAttachment(id)
          }
        } catch {
          /* 释放失败不影响删卡片 */
        }
      }
    }

    let activeDeletePopconfirm = null

    function closeDeletePopconfirm() {
      if (activeDeletePopconfirm === null) return
      const current = activeDeletePopconfirm
      activeDeletePopconfirm = null
      current.cleanup()
      if (current.el.parentNode) current.el.parentNode.removeChild(current.el)
    }

    /** 缩略图删除确认：白面、无边框、柔影，删除用危险红。 */
    function openDeletePopconfirm(anchor, onConfirm) {
      closeDeletePopconfirm()
      const el = document.createElement('div')
      el.className = 'bs-popconfirm'
      const title = document.createElement('div')
      title.className = 'bs-popconfirm__title'
      title.textContent = '删除这张图片？'
      const desc = document.createElement('div')
      desc.className = 'bs-popconfirm__desc'
      desc.textContent = '正文里的卡片和草稿箱里的图片会一起删除。'
      const actions = document.createElement('div')
      actions.className = 'bs-popconfirm__actions'
      const cancel = document.createElement('button')
      cancel.type = 'button'
      cancel.className = 'bs-popconfirm__btn bs-popconfirm__btn--plain'
      cancel.textContent = '取消'
      const confirm = document.createElement('button')
      confirm.type = 'button'
      confirm.className = 'bs-popconfirm__btn bs-popconfirm__btn--danger'
      confirm.textContent = '删除'
      actions.appendChild(cancel)
      actions.appendChild(confirm)
      el.appendChild(title)
      el.appendChild(desc)
      el.appendChild(actions)
      document.body.appendChild(el)
      const rect = anchor.getBoundingClientRect()
      const width = el.offsetWidth || 248
      const height = el.offsetHeight || 118
      let left = rect.right - width
      let top = rect.bottom + 8
      if (left + width > window.innerWidth - 8) left = window.innerWidth - width - 8
      if (left < 8) left = 8
      if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - 8)
      el.style.left = `${Math.round(left)}px`
      el.style.top = `${Math.round(top)}px`
      const onOutside = (event) => {
        if (el.contains(event.target) || event.target === anchor) return
        closeDeletePopconfirm()
      }
      const onKey = (event) => {
        if (event.key === 'Escape') closeDeletePopconfirm()
      }
      const cleanup = () => {
        document.removeEventListener('mousedown', onOutside, true)
        document.removeEventListener('keydown', onKey, true)
      }
      cancel.addEventListener('click', closeDeletePopconfirm)
      confirm.addEventListener('click', () => {
        closeDeletePopconfirm()
        onConfirm()
      })
      document.addEventListener('mousedown', onOutside, true)
      document.addEventListener('keydown', onKey, true)
      activeDeletePopconfirm = { el, cleanup }
    }

    /** 按缩略图按钮在附件栏里的顺序，删掉对应附件和正文胶囊。 */
    function deleteAttachmentByThumb(sessionId, button) {
      const shell = composerShellOf(sessionId)
      const snapshot = shell && shell.snapshot
      if (!shell || !snapshot) return
      const rail = button.closest('[class*="_rail"]')
      const item = button.closest('[class*="_item"]')
      const items = rail ? Array.from(rail.querySelectorAll('[class*="_item"]')) : []
      const index = item === null ? -1 : items.indexOf(item)
      const ids = Array.isArray(snapshot.attachmentIds) ? snapshot.attachmentIds : []
      const id = index >= 0 ? ids[index] : undefined
      if (id === undefined) return
      const links = imageLinks.get(sessionId)
      const label = links ? links.byId.get(id) : undefined
      if (label !== undefined) {
        removeChipByLabel(sessionId, label)
        links.byLabel.delete(label)
        links.byId.delete(id)
      }
      try {
        shell.removeAttachment(id)
      } catch {
        /* 附件可能已经不在了 */
      }
      try {
        const conversation = composerBridge.conversation
        if (conversation && typeof conversation.releaseDraftAttachment === 'function') {
          conversation.releaseDraftAttachment(id)
        }
      } catch {
        /* 释放失败不影响删除 */
      }
      const card = ownComposerCard()
      window.setTimeout(() => {
        try {
          if (card !== null) reconcileImageAttachments(sessionId, card)
        } catch {
          /* 核对失败不影响删除 */
        }
      }, 60)
    }

    /* ---------- 图片胶囊的悬浮预览 ---------- */

    let chipPreviewEl = null
    let chipPreviewTimer = 0

    function closeChipPreview() {
      if (chipPreviewTimer !== 0) {
        window.clearTimeout(chipPreviewTimer)
        chipPreviewTimer = 0
      }
      if (chipPreviewEl !== null) {
        chipPreviewEl.remove()
        chipPreviewEl = null
      }
    }

    /** 把胶囊的 title 挪到 data-bs-chip-label：title 会触发浏览器自带的文件名气泡，和预览重复。 */
    function stampLabelSpan(span) {
      if (!span) return
      const label = span.getAttribute('title') || ''
      if (label === '') return
      span.setAttribute('data-bs-chip-label', label)
      span.removeAttribute('title')
    }

    function stampChip(chip) {
      if (!chip || typeof chip.querySelector !== 'function') return
      if (typeof chip.matches === 'function'
        && chip.matches('span[title^="〖-"], span[title^="📃〖-"], span[title^="📂〖-"], span[title^="💻〖-"]')) {
        stampLabelSpan(chip)
      }
      stampLabelSpan(chip.querySelector('span[title^="〖-"], span[title^="📃〖-"], span[title^="📂〖-"], span[title^="💻〖-"]'))
    }

    function stampChips(root) {
      if (!root || typeof root.querySelectorAll !== 'function') return
      for (const chip of root.querySelectorAll('[data-composer-chip="reference"]')) stampChip(chip)
    }

    /** 胶囊标签：优先读我们自己搬过去的 data 属性，没有再退回原生 title。 */
    function chipLabelOf(chip) {
      if (!chip || typeof chip.querySelector !== 'function') return ''
      const inner = chip.querySelector('[data-bs-chip-label]') || chip.querySelector('[title]')
      if (!inner) return ''
      return inner.getAttribute('data-bs-chip-label') || inner.getAttribute('title') || ''
    }

    /** 只认图片胶囊：标签形如 `〖-文件名-〗`；文件和文件夹胶囊前缀不同，不接预览。 */
    function imageChipInfoOf(node) {
      if (!node || typeof node.closest !== 'function') return null
      const chip = node.closest('[data-composer-chip="reference"]')
      if (!chip) return null
      const label = chipLabelOf(chip)
      if (!/^〖-.*-〗$/u.test(label)) return null
      return { chip, label }
    }

    function chipFileName(label) {
      const matched = /^〖-(.*)-〗$/u.exec(label)
      return matched ? matched[1] : label
    }

    /**
     * 胶囊 label -> 草稿附件 id -> 预览地址。
     * 重载后 imageLinks 的绑定会丢，这时按「第几个图片胶囊」对 attachmentIds 兜底，
     * 再不行就从原生缩略图的 <img> 里取同一个地址。
     */
    function imagePreviewOf(sessionId, chip, label) {
      const shell = composerShellOf(sessionId)
      const snapshot = shell && shell.snapshot
      const ids = snapshot && Array.isArray(snapshot.attachmentIds) ? snapshot.attachmentIds : []
      const links = imageLinks.get(sessionId)
      let id = links === undefined ? undefined : links.byLabel.get(label)
      let index = id === undefined ? -1 : ids.indexOf(id)

      const conversation = composerBridge.conversation
      const drafts = conversation && conversation.draftAttachments
      if (id !== undefined && drafts && typeof drafts.get === 'function') {
        const attachment = drafts.get(id)
        if (attachment && typeof attachment.previewUrl === 'string' && attachment.previewUrl !== '') {
          const name = attachment.file && typeof attachment.file.name === 'string'
            ? attachment.file.name
            : chipFileName(label)
          return { url: attachment.previewUrl, name }
        }
      }

      const card = ownComposerCard()
      if (index < 0 && card !== null && ids.length > 0) {
        const chips = Array.from(card.querySelectorAll('[data-composer-chip="reference"]')).filter(node => {
          return /^〖-.*-〗$/u.test(chipLabelOf(node))
        })
        index = chips.indexOf(chip)
      }

      if (card !== null && index >= 0 && index < ids.length) {
        const rail = card.querySelector('[class*="_rail"]:not(.bs-add-panel__rail)')
        const items = rail === null ? [] : Array.from(rail.querySelectorAll('[class*="_item"]:not(.bs-add-panel__item)'))
        const item = items[index]
        const img = item ? item.querySelector('img') : null
        const url = img ? (img.currentSrc || img.src) : ''
        if (url !== '') return { url, name: chipFileName(label) }
      }
      return null
    }

    function positionChipPreview(chip) {
      const box = chipPreviewEl
      if (box === null) return
      if (!chip.isConnected) {
        closeChipPreview()
        return
      }
      const rect = chip.getBoundingClientRect()
      const width = box.offsetWidth
      const height = box.offsetHeight
      const gap = 10
      let left = rect.left + rect.width / 2 - width / 2
      left = Math.max(8, Math.min(left, window.innerWidth - width - 8))
      let top = rect.top - height - gap
      if (top < 8) top = rect.bottom + gap
      if (top + height > window.innerHeight - 8) top = Math.max(8, window.innerHeight - height - 8)
      box.style.left = `${Math.round(left)}px`
      box.style.top = `${Math.round(top)}px`
    }

    function showChipPreview(chip, source) {
      if (source === null) return
      closeChipPreview()

      const box = document.createElement('div')
      box.className = 'bs-chip-preview'
      box.setAttribute('role', 'tooltip')

      const image = document.createElement('img')
      image.className = 'bs-chip-preview__image'
      image.alt = ''
      image.decoding = 'async'
      image.src = source.url
      image.addEventListener('load', () => positionChipPreview(chip))
      image.addEventListener('error', () => closeChipPreview())
      box.appendChild(image)

      const name = document.createElement('div')
      name.className = 'bs-chip-preview__name'
      name.textContent = source.name
      box.appendChild(name)

      document.body.appendChild(box)
      chipPreviewEl = box
      positionChipPreview(chip)
    }

    /** 文件/文件夹卡片悬浮：不预览内容，只显示实际位置的路径面包屑。 */
    function showFileChipPreview(chip, path, folder) {
      const text = String(path || '').trim()
      if (text === '') return
      closeChipPreview()

      const box = document.createElement('div')
      box.className = 'bs-chip-preview bs-chip-preview--path'
      box.setAttribute('role', 'tooltip')

      const head = document.createElement('div')
      head.className = 'bs-chip-preview__path-head'
      const icon = document.createElement('span')
      icon.className = 'bs-chip-preview__path-icon'
      icon.setAttribute('aria-hidden', 'true')
      icon.textContent = folder === true ? '📂' : (isExecutableFileName(text) ? '💻' : '📃')
      head.appendChild(icon)

      const normalized = text.replace(/\\/g, '/')
      const parts = normalized.split('/').filter(part => part !== '')
      const name = document.createElement('span')
      name.className = 'bs-chip-preview__path-name'
      name.textContent = parts.length > 0 ? parts[parts.length - 1] : text
      head.appendChild(name)
      box.appendChild(head)

      const crumbs = document.createElement('div')
      crumbs.className = 'bs-chip-preview__crumbs'
      if (normalized.startsWith('//') && parts.length > 0) {
        const unc = document.createElement('span')
        unc.className = 'bs-chip-preview__crumb'
        unc.textContent = '//'
        crumbs.appendChild(unc)
      }
      parts.forEach((part, index) => {
        if (index > 0) {
          const sep = document.createElement('span')
          sep.className = 'bs-chip-preview__crumb-sep'
          sep.textContent = '›'
          sep.setAttribute('aria-hidden', 'true')
          crumbs.appendChild(sep)
        }
        const crumb = document.createElement('span')
        crumb.className = index === parts.length - 1
          ? 'bs-chip-preview__crumb bs-chip-preview__crumb--current'
          : 'bs-chip-preview__crumb'
        crumb.textContent = part
        crumbs.appendChild(crumb)
      })
      box.appendChild(crumbs)

      document.body.appendChild(box)
      chipPreviewEl = box
      positionChipPreview(chip)
    }

    /** 聊天记录里的图片胶囊：从同一条消息的附件行里找已经加载好的 <img>。 */
    function sentImagePreviewOf(chip, label) {
      let box = chip.parentElement
      for (let depth = 0; box && depth < 10; depth += 1) {
        const row = Array.from(box.children || []).find(child => {
          return child && typeof child.matches === 'function' && child.matches('[data-message-attachments]')
        })
        if (row) {
          const images = Array.from(row.querySelectorAll('img'))
          if (images.length === 0) return null
          const named = images.find(img => {
            const alt = img.getAttribute('alt') || ''
            const name = img.getAttribute('name') || ''
            return alt === label || name === label
          })
          let chosen = named
          if (!chosen) {
            const chips = Array.from(box.querySelectorAll('.bs-sent-image-chip'))
            const index = chips.indexOf(chip)
            chosen = images[index >= 0 && index < images.length ? index : 0]
          }
          const url = chosen ? (chosen.currentSrc || chosen.src) : ''
          return url === '' ? null : { url, name: label }
        }
        box = box.parentElement
      }
      return null
    }

    function openChipPreview(sessionId, chip, label) {
      showChipPreview(chip, imagePreviewOf(sessionId, chip, label))
    }

    function openSentChipPreview(chip, label) {
      showChipPreview(chip, sentImagePreviewOf(chip, label))
    }

    /** 点击聊天里的图片胶囊：复用 mermaid 的 DiagramZoom 外壳和缩放交互。 */
    const CHIP_ZOOM_OWNER = 'bs-zoom-' + Math.random().toString(36).slice(2)
    let chipLightboxRoot = null
    let chipLightboxMount = null
    let chipLightboxLegacy = false

    /**
     * 看图层复用一个固定 root：关闭时 render(null)，而不是在它自己的点击事件里
     * root.unmount() 再 remove 容器。后者会留下半截 portal（深色模式下点一次关闭
     * 会变成全白，再点一次才消失）。
     */
    function ensureChipLightboxRoot() {
      if (chipLightboxRoot !== null || chipLightboxLegacy) return true
      if (!ReactDOM) return false
      const mount = document.createElement('div')
      document.body.appendChild(mount)
      chipLightboxMount = mount

      let factory = null
      try {
        factory = require('react-dom/client')
      } catch {
        factory = null
      }
      const createRoot = (factory && factory.createRoot) || ReactDOM.createRoot
      if (typeof createRoot === 'function') {
        chipLightboxRoot = createRoot(mount)
        return true
      }
      if (typeof ReactDOM.render === 'function') {
        chipLightboxLegacy = true
        return true
      }
      mount.remove()
      chipLightboxMount = null
      return false
    }

    function closeChipLightbox() {
      if (chipLightboxRoot !== null) {
        try {
          chipLightboxRoot.render(null)
        } catch {
          /* 已经卸载 */
        }
        return
      }
      if (chipLightboxLegacy && chipLightboxMount !== null && ReactDOM) {
        try {
          ReactDOM.render(null, chipLightboxMount)
        } catch {
          /* 已经卸载 */
        }
      }
    }

    function destroyChipLightbox() {
      closeChipLightbox()
      if (chipLightboxRoot !== null) {
        const root = chipLightboxRoot
        chipLightboxRoot = null
        try {
          root.unmount()
        } catch {
          /* 已经卸载 */
        }
      } else if (chipLightboxLegacy && chipLightboxMount !== null && ReactDOM) {
        try {
          ReactDOM.unmountComponentAtNode(chipLightboxMount)
        } catch {
          /* 已经卸载 */
        }
      }
      chipLightboxLegacy = false
      if (chipLightboxMount !== null) {
        chipLightboxMount.remove()
        chipLightboxMount = null
      }
    }

    function openChipLightbox(source) {
      if (!source || typeof source.url !== 'string' || source.url === '') return
      if (!ensureChipLightboxRoot()) return
      // 热重载/旧插件实例可能留下另一个看图层；只保留当前实例的，避免关一层还剩一层。
      for (const stale of document.querySelectorAll('.bs-zoom[data-bs-zoom-image]')) {
        if (stale.getAttribute('data-bs-zoom-owner') !== CHIP_ZOOM_OWNER) stale.remove()
      }
      const view = h(DiagramZoom, {
        image: source.url,
        alt: source.name || '',
        dark: themeStore.get() === 'dark',
        owner: CHIP_ZOOM_OWNER,
        onClose: closeChipLightbox,
      })
      if (chipLightboxRoot !== null) {
        chipLightboxRoot.render(view)
        return
      }
      if (chipLightboxLegacy && chipLightboxMount !== null) {
        ReactDOM.render(view, chipLightboxMount)
      }
    }

    /** 原生 reference chip 的 ref 是 `@path` / `@"path with spaces"`；去掉 @ 和引号就是路径。 */
    function pathFromReference(reference) {
      let value = String(reference || '').trim()
      if (value.startsWith('@')) value = value.slice(1)
      if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1)
      return value.trim()
    }

    /** 从编辑区 DOM 反查这条 reference chip 的 Lexical 节点，拿 ref（路径）和 appearance。 */
    function composerChipInfo(chip, sessionId) {
      const shell = composerShellOf(sessionId)
      const editor = shell && shell.editor
      if (!editor || typeof editor.getEditorState !== 'function') return { ref: '', appearance: '' }
      let found = ''
      let foundAppearance = ''
      let byLabel = ''
      let byLabelAppearance = ''
      const wanted = chipLabelOf(chip)
      const chipText = String(chip.textContent || '').replace(/\s+/gu, ' ').trim()
      try {
        editor.getEditorState().read(() => {
          const state = editor._editorState
          const map = state && state._nodeMap
          if (!map) return
          for (const node of map.values()) {
            if (!node || typeof node.getType !== 'function') continue
            const type = node.getType()
            if (type !== 'reference-chip' && type !== 'file' && type !== 'folder') continue
            let ref = ''
            if (typeof node.getReference === 'function') ref = node.getReference()
            else if (typeof node.getPath === 'function') ref = node.getPath()
            else if (node.data && typeof node.data.path === 'string') ref = node.data.path
            if (ref === '' && node.__data && typeof node.__data.path === 'string') ref = node.__data.path
            if (ref === '') continue
            let appearance = typeof node.getAppearance === 'function'
              ? (node.getAppearance() || '')
              : (node.__appearance || '')
            // 原生 file / folder 节点本身没有 appearance 字段，类型就是外观。
            if (appearance === '' && (type === 'file' || type === 'folder')) appearance = type
            const nodeLabel = typeof node.getLabel === 'function'
              ? node.getLabel()
              : (node.data && typeof node.data.label === 'string' ? node.data.label : '')
            if (byLabel === '' && wanted !== '' && nodeLabel === wanted) {
              byLabel = ref
              byLabelAppearance = appearance
            }
            if (byLabel === '' && chipText !== '' && nodeLabel !== ''
              && (chipText.includes(nodeLabel) || nodeLabel.includes(chipText))) {
              byLabel = ref
              byLabelAppearance = appearance
            }
            let element = null
            try {
              element = editor.getElementByKey(node.getKey())
            } catch {
              element = null
            }
            if (element === chip || (element && typeof element.contains === 'function' && element.contains(chip))) {
              found = ref
              foundAppearance = appearance
              break
            }
          }
        })
      } catch {
        /* 查不到就退回 label，不挡点击 */
      }
      if (found !== '') return { ref: found, appearance: foundAppearance }
      return { ref: byLabel, appearance: byLabelAppearance }
    }

    let pathToastEl = null
    let pathToastTimer = 0

    function showPathToast(text, tone) {
      if (pathToastTimer !== 0) window.clearTimeout(pathToastTimer)
      if (pathToastEl !== null) pathToastEl.remove()
      const el = document.createElement('div')
      el.className = 'bs-path-toast'
      el.dataset.tone = tone || 'ok'
      el.textContent = text
      document.body.appendChild(el)
      pathToastEl = el
      pathToastTimer = window.setTimeout(() => {
        pathToastTimer = 0
        el.remove()
        if (pathToastEl === el) pathToastEl = null
      }, 1800)
    }

    function encodeResourceSegment(segment) {
      return encodeURIComponent(segment).replace(/%3A/gi, ':')
    }

    function encodeResourcePath(path) {
      return path.split('/').map(encodeResourceSegment).join('/')
    }

    function sessionCwdOf(sessionId) {
      const sessions = composerBridge.sessions
      const byId = sessions && sessions.list && typeof sessions.list.getSnapshot === 'function'
        ? sessions.list.getSnapshot().byId
        : null
      return byId && byId[sessionId] && typeof byId[sessionId].cwd === 'string' ? byId[sessionId].cwd : ''
    }

    /** 把 `..` 相对路径按会话 cwd 折成绝对路径（Windows 盘符也按 `/` 拆）。 */
    function resolveAgainstCwd(cwd, path) {
      const value = String(path || '').replace(/\\/g, '/')
      if (value.startsWith('/') || /^[A-Za-z]:\//u.test(value) || value.startsWith('//')) return value
      const base = String(cwd || '').replace(/\\/g, '/').replace(/\/+$/u, '')
      if (base === '') return value
      const parts = base.split('/')
      for (const segment of value.split('/')) {
        if (segment === '' || segment === '.') continue
        if (segment === '..') {
          if (parts.length > 1) parts.pop()
          continue
        }
        parts.push(segment)
      }
      return parts.join('/')
    }

    /** 文件地址：工作区内的走 session 地址，工作区外的走 absolute 地址。 */
    function fileAddressFor(sessionId, path, cwd) {
      // 拖动进来的原生引用 ref 可能是 `../日用数据台/...`；先按 cwd 折成绝对路径，
      // 否则 session 地址带着 `..` 交给资源解析器会静默失败。
      const normalized = resolveAgainstCwd(cwd, String(path || '').replace(/\\/g, '/'))
      const root = String(cwd || '').replace(/\\/g, '/').replace(/\/+$/u, '')
      if (root !== '' && normalized === root) {
        return `dsh-resource://file/session/${encodeResourceSegment(sessionId)}/`
      }
      if (root !== '' && normalized.startsWith(`${root}/`)) {
        return `dsh-resource://file/session/${encodeResourceSegment(sessionId)}/${encodeResourcePath(normalized.slice(root.length + 1))}`
      }
      // 实测工作区外的绝对路径用 absolute 地址能打开（发送后的卡片已验证）；
      // session 地址留给工作区内相对路径。
      return `dsh-resource://file/absolute/${encodeResourcePath(normalized)}`
    }

    /** 右侧栏打开（内置文档/文件查看），返回 false 时再退回外部默认软件。 */
    function openInSidebar(sessionId, path, folder) {
      if (!sidebarBridge || typeof sidebarBridge.openResourceIn !== 'function') return false
      if (typeof sessionId !== 'string' || sessionId === '') return false
      try {
        const cwd = sessionCwdOf(sessionId)
        const address = fileAddressFor(sessionId, path, cwd)
        // 文件夹必须显式落到 files 页；不指定 kind 时资源解析器会把它当文档，
        // 右侧栏就会出现“该路径不是普通文件，没有可显示的内容”。
        sidebarBridge.openResourceIn(sessionId, address, folder === true
          ? { kind: 'files', destination: 'sidebar' }
          : { destination: 'sidebar' })
        return true
      } catch {
        return false
      }
    }

    function chatSessionIdOf(node) {
      const root = node && typeof node.closest === 'function'
        ? (node.closest('[data-bs-chat]') || node.closest('[data-conversation-session]'))
        : null
      return root ? (root.getAttribute('data-bs-chat') || root.getAttribute('data-conversation-session') || '') : ''
    }

    /** 输入卡片所在的会话：优先读 SendSplit 打的标记，再退回页面上的会话标记/主视图。 */
    function activeSessionId() {
      const direct = document.querySelector('[data-bs-chat]')
      if (direct) {
        const id = direct.getAttribute('data-bs-chat')
        if (id) return id
      }
      const marker = document.querySelector('[data-conversation-session]')
      if (marker) {
        const id = marker.getAttribute('data-conversation-session')
        if (id) return id
      }
      const sessions = composerBridge.sessions
      const byId = sessions && sessions.list && typeof sessions.list.getSnapshot === 'function'
        ? sessions.list.getSnapshot().byId
        : null
      if (byId) {
        for (const [id, row] of Object.entries(byId)) {
          if (row && row.retainedBy && (row.retainedBy.mainView ?? 0) > 0) return id
        }
      }
      return ''
    }

    /** 先右侧栏预览；右侧栏接不上再交给系统默认软件。 */
    function openPathPreferred(sessionId, path, folder) {
      if (openInSidebar(sessionId, path, folder)) {
        showPathToast('已在右侧栏打开', 'ok')
        return
      }
      openLocalPath(path, sessionId, folder)
    }

    /** 用宿主默认程序打开本地文件；文件夹会落到资源管理器。 */
    async function openLocalPath(path, sessionId, folder) {
      let target = String(path || '').trim()
      if (target === '') return
      const remote = remoteBridge
      if (!ABSOLUTE_PATH_RE.test(target) && sessionId && remote && remote.workspaceFiles
        && typeof remote.workspaceFiles.stat === 'function') {
        try {
          const stat = await remote.workspaceFiles.stat(sessionId, target)
          if (stat && stat.ok && stat.value && typeof stat.value.absolutePath === 'string') {
            target = stat.value.absolutePath
          }
        } catch {
          /* 相对路径解析失败就按原样交给宿主 */
        }
      }

      let opened = false
      // 先走 DSH 自己的 openWorkspacePath：action 只有 reveal 和“省略”，
      // 省略时才是默认程序；这正是 dsh-workspace-explorer 的 openLocal 用法。
      if (remote && remote.session && typeof remote.session.openWorkspacePath === 'function') {
        try {
          const request = folder === true
            ? { path: target, action: 'reveal' }
            : { path: target }
          const result = await remote.session.openWorkspacePath(request)
          opened = Boolean(result && result.ok !== false)
        } catch {
          opened = false
        }
      }
      // 宿主不可用时，再退回 Host 的 ShellExecuteEx 兜底。
      if (!opened) {
        try {
          const result = await call('/fs/open', { path: target })
          opened = !(result && result.ok === false)
        } catch (error) {
          const reason = error && error.message ? error.message : String(error)
          showPathToast(`本地打开失败：${reason}`, 'error')
          return
        }
      }
      if (!opened) {
        showPathToast('本地打开失败：系统和宿主都拒绝了', 'error')
        return
      }
      showPathToast(folder === true ? '已在资源管理器打开' : '已交给系统打开', 'ok')
    }

    const ASSISTANT_FILE_EXT = new Set([
      'md', 'markdown', 'txt', 'text', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'json', 'css', 'scss', 'less',
      'html', 'htm', 'py', 'rs', 'go', 'java', 'c', 'cpp', 'h', 'hpp', 'cs', 'php', 'rb', 'sh', 'ps1',
      'yml', 'yaml', 'toml', 'xml', 'sql', 'svg', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'pdf',
      'xlsx', 'xls', 'csv', 'docx', 'doc', 'pptx', 'ppt', 'mp3', 'mp4', 'wav',
      'bat', 'cmd', 'exe', 'msi',
    ])
    const assistantFileCache = new Map()

    function isAssistantFilePath(value) {
      const text = String(value || '').trim()
      if (text === '' || text.length > 500 || /[\n\r]/u.test(text)) return false
      if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//u.test(text)) return false
      if (/[<>"|?*\u0000-\u001f]/u.test(text)) return false
      if (/^(?:[A-Za-z]:[\\/]|\\\\)/u.test(text)) return true
      const folder = /[\\/]$/u.test(text)
      const extMatch = /\.([A-Za-z0-9]{1,10})$/u.exec(text)
      const ext = extMatch ? extMatch[1].toLowerCase() : ''
      const base = text.slice(Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\')) + 1)
      // `.md` / `.js` / `.csv` 只是扩展名，不是文件名；否则会被搜索误连到任意同名文件。
      if (base.startsWith('.')) return false
      if (folder) return /[\\/]$/u.test(text) && !/[\s]+$/u.test(text.replace(/[\\/]+$/u, ''))
      if (/[\\/]/u.test(text)) return ASSISTANT_FILE_EXT.has(ext)
      // 裸文件名（`catalog.js`、`package.json`）不是路径。
      // 以前这里对「扩展名在白名单里且不带分隔符」的文本也放行，于是助手里每个
      // 带扩展名的行内代码都被套成可点卡片，点下去还按文件名去工作区搜，搜不到
      // 就弹「找不到文件」——判定太松是这一整类误报的根。只有分隔符相对路径和
      // 盘符 / UNC 绝对路径才算文件。
      return false
    }

    function isAssistantFolder(value) {
      const text = String(value || '').trim()
      return /[\\/]$/u.test(text)
    }

    function assistantFileKind(value) {
      if (isAssistantFolder(value)) return 'folder'
      return isExecutableFileName(value) ? 'executable' : 'file'
    }

    async function resolveAssistantFilePath(value, sessionId) {
      const text = String(value || '').trim()
      if (text === '') return ''
      if (/^(?:[A-Za-z]:[\\/]|\\\\)/u.test(text)) return text
      const cwd = sessionCwdOf(sessionId)
      if (/[\\/]/u.test(text)) return resolveAgainstCwd(cwd, text)
      const key = `${sessionId}\u0000${text}`
      if (assistantFileCache.has(key)) return assistantFileCache.get(key)
      const remote = remoteBridge
      if (!remote || !remote.workspaceFiles || typeof remote.workspaceFiles.search !== 'function') return ''
      try {
        const result = await remote.workspaceFiles.search(sessionId, {
          query: text,
          excludedPaths: [],
          includeHidden: false,
          respectGitignore: true,
        })
        const matches = result && result.ok && result.value && Array.isArray(result.value.matches)
          ? result.value.matches
          : []
        const folder = isAssistantFolder(text)
        const exact = matches.filter(match => match && match.type === (folder ? 'directory' : 'file')
          && baseNameOf(match.path) === text)
        const pool = exact.length > 0 ? exact : matches.filter(match => match && match.type === (folder ? 'directory' : 'file'))
        // 助手聊到本插件自己的文件时，优先 better-standard 目录，避免 client.js 命中别的插件。
        const preferred = pool.filter(match => /better-standard/iu.test(String(match.path || '')))
        const chosen = (preferred.length > 0 ? preferred : pool)
          .slice()
          .sort((left, right) => String(left.path).length - String(right.path).length)[0]
        const path = chosen && typeof chosen.path === 'string' ? resolveAgainstCwd(cwd, chosen.path) : ''
        assistantFileCache.set(key, path)
        return path
      } catch {
        return ''
      }
    }

    function assistantPathFromHref(href) {
      const value = String(href || '')
      if (value.startsWith('dsh-resource://file/')) {
        const raw = value.slice('dsh-resource://file/'.length)
        const end = raw.search(/[?#]/u)
        const clean = end === -1 ? raw : raw.slice(0, end)
        const [scope, ...segments] = clean.split('/')
        if (scope === 'absolute') return decodeURIComponent(segments.join('/'))
        if (scope === 'session') {
          const [, ...rest] = segments
          return rest.map(part => decodeURIComponent(part)).join('/')
        }
        return ''
      }
      if (/^file:\/\//iu.test(value)) {
        try {
          const url = new URL(value)
          let path = decodeURIComponent(url.pathname)
          if (/^\/[A-Za-z]:/u.test(path)) path = path.slice(1)
          return path
        } catch {
          return ''
        }
      }
      return ''
    }

    function bindAssistantChipHover(element) {
      if (element.dataset.bsAiHoverBound === '2') return
      const stop = event => event.stopPropagation()
      element.addEventListener('mouseover', stop, false)
      element.addEventListener('mouseout', stop, false)
      element.addEventListener('mouseenter', stop, false)
      element.addEventListener('mouseleave', stop, false)
      element.addEventListener('pointerover', stop, false)
      element.addEventListener('pointerout', stop, false)
      element.dataset.bsAiHoverBound = '2'
    }

    function decorateAssistantFileCode() {
      if (typeof document === 'undefined' || document.body === null) return
      // 助手消息里的文件链接也一起接管：图一那种蓝色下划线 DETAIL.md。
      const links = document.querySelectorAll('[data-chat-flow-kind="assistant-step"] a')
      for (const link of links) {
        const already = link.dataset.bsAiFile !== undefined
        if (already && link.dataset.bsAiClean === '2'
          && !link.hasAttribute('href') && !link.hasAttribute('title')
          && link.querySelector('[title], [data-tooltip], [data-title]') === null) continue
        const href = link.getAttribute('href') || ''
        if (/^https?:/iu.test(href)) continue
        const text = String(link.textContent || '').replace(/\u00a0/gu, ' ').trim()
        const scope = link.closest('[data-chat-flow-kind="assistant-step"]')
        const nodes = [link, ...link.querySelectorAll('*')]
        let ancestor = link.parentElement
        while (ancestor && ancestor !== scope && ancestor !== document.body) {
          nodes.push(ancestor)
          ancestor = ancestor.parentElement
        }
        const candidates = []
        for (const node of nodes) {
          for (const attr of Array.from(node.attributes || [])) {
            if (attr.name === 'class' || attr.name === 'style') continue
            const raw = String(attr.value || '').trim()
            if (raw === '' || raw.length > 1000) continue
            const fromAttribute = assistantPathFromHref(raw)
            const candidate = fromAttribute !== ''
              ? fromAttribute
              : (isAssistantFilePath(raw) && (ABSOLUTE_PATH_RE.test(raw) || /[\\/]/u.test(raw)) ? raw : '')
            if (candidate !== '') candidates.push({ path: candidate, length: candidate.length })
          }
        }
        // 链接的 href 本身也可能是相对/资源地址；它是链接真正指向。
        const fromHref = assistantPathFromHref(href)
        if (fromHref !== '') candidates.push({ path: fromHref, length: fromHref.length })
        // 同一份文件可能有 publish / 源目录两个位置，取最长的那个，通常才是链接真正指向的源文件。
        candidates.sort((left, right) => right.length - left.length)
        const knownPath = candidates.length > 0 ? candidates[0].path : ''
        const display = isAssistantFilePath(text) ? text : (knownPath !== '' ? baseNameOf(knownPath) : '')
        if (display === '') continue
        // 去掉原生链接和所有可能触发 tooltip 的属性，避免出现第二条全路径提示。
        for (const node of nodes) {
          node.removeAttribute('title')
          node.removeAttribute('data-tooltip')
          node.removeAttribute('data-title')
        }
        link.removeAttribute('href')
        link.removeAttribute('target')
        link.removeAttribute('rel')
        let path = knownPath
        if (path !== '' && !ABSOLUTE_PATH_RE.test(path)) {
          path = resolveAgainstCwd(sessionCwdOf(chatSessionIdOf(link) || activeSessionId()), path)
        }
        link.classList.add('bs-ai-file-chip')
        link.dataset.bsAiFile = display
        const linkKind = assistantFileKind(path !== '' ? path : display)
        link.dataset.bsAiKind = linkKind
        if (linkKind === 'executable') link.textContent = baseNameOf(path !== '' ? path : display)
        if (path !== '') link.dataset.bsAiPath = path
        link.setAttribute('role', 'button')
        link.setAttribute('tabindex', '0')
        link.setAttribute('aria-label', `点击在右侧栏打开：${path !== '' ? path : display}`)
        link.dataset.bsAiClean = '2'
        bindAssistantChipHover(link)
      }

      const codes = document.querySelectorAll('[data-chat-flow-kind="assistant-step"] code')
      for (const code of codes) {
        const text = String(code.textContent || '').replace(/\u00a0/gu, ' ').trim()
        // 旧版本把 `.md` 这种纯扩展名也当文件卡片了，这里把误挂的卡片摘掉。
        if (code.classList.contains('bs-ai-file-chip') && !isAssistantFilePath(text)) {
          code.classList.remove('bs-ai-file-chip')
          delete code.dataset.bsAiFile
          delete code.dataset.bsAiKind
          delete code.dataset.bsAiPath
          delete code.dataset.bsAiClean
          code.removeAttribute('role')
          code.removeAttribute('tabindex')
          code.removeAttribute('aria-label')
          continue
        }
        if (code.dataset.bsAiClean === '2' && code.dataset.bsAiFile !== undefined) continue
        if (code.closest('pre')) continue
        if (code.closest('a.bs-ai-file-chip')) continue
        if (!isAssistantFilePath(text)) continue
        code.classList.add('bs-ai-file-chip')
        code.dataset.bsAiFile = text
        const codeKind = assistantFileKind(text)
        code.dataset.bsAiKind = codeKind
        if (codeKind === 'executable') code.textContent = baseNameOf(text)
        code.setAttribute('role', 'button')
        code.setAttribute('tabindex', '0')
        code.setAttribute('aria-label', `点击在右侧栏打开：${text}`)
        code.dataset.bsAiClean = '2'
        bindAssistantChipHover(code)
      }
    }

    /** 助手文件卡片：先右栏原生预览；接不上就右栏本地文件页，不自动弹外部软件。 */
    function openAssistantPath(sessionId, path, folder) {
      if (folder === true) {
        if (openInSidebar(sessionId, path, true)) {
          showPathToast('已在右侧栏打开', 'ok')
        } else {
          openLocalFileTab(sessionId, path)
        }
        return
      }
      if (computerPreviewKind(baseNameOf(path)) !== 'other' && openInSidebar(sessionId, path, false)) {
        showPathToast('已在右侧栏打开', 'ok')
        return
      }
      openLocalFileTab(sessionId, path)
    }

    function installAssistantFileChips() {
      let raf = 0
      let observer = null
      const schedule = () => {
        if (raf !== 0) return
        raf = requestAnimationFrame(() => {
          raf = 0
          decorateAssistantFileCode()
        })
      }
      if (typeof MutationObserver === 'function' && document.body !== null) {
        observer = new MutationObserver(schedule)
        observer.observe(document.body, { childList: true, characterData: true, subtree: true })
      }
      decorateAssistantFileCode()

      const openCode = code => {
        const text = code.dataset.bsAiFile
        const sessionId = chatSessionIdOf(code) || activeSessionId()
        if (!text || sessionId === '') return
        const folder = code.dataset.bsAiKind === 'folder'
        const cached = code.dataset.bsAiPath
        if (cached) {
          openAssistantPath(sessionId, cached, folder)
          return
        }
        void resolveAssistantFilePath(text, sessionId).then(path => {
          if (path === '') {
            showPathToast(`找不到文件：${text}`, 'error')
            return
          }
          code.dataset.bsAiPath = path
          openAssistantPath(sessionId, path, folder)
        })
      }

      const onClick = event => {
        const target = event.target
        if (!target || typeof target.closest !== 'function') return
        const code = target.closest('code.bs-ai-file-chip, a.bs-ai-file-chip')
        if (!code) return
        event.preventDefault()
        event.stopPropagation()
        event.stopImmediatePropagation()
        openCode(code)
      }
      const onKeyDown = event => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        const target = event.target
        if (!target || typeof target.closest !== 'function') return
        const code = target.closest('code.bs-ai-file-chip, a.bs-ai-file-chip')
        if (!code) return
        event.preventDefault()
        event.stopPropagation()
        openCode(code)
      }
      window.addEventListener('click', onClick, true)
      window.addEventListener('keydown', onKeyDown, true)
      return () => {
        if (observer) observer.disconnect()
        if (raf !== 0) cancelAnimationFrame(raf)
        window.removeEventListener('click', onClick, true)
        window.removeEventListener('keydown', onKeyDown, true)
      }
    }

    /** 文件/文件夹卡片悬浮：统一显示实际位置面包屑，不预览内容。 */
    function installFileChipPreview() {
      let token = 0
      const findChip = node => {
        if (!node || typeof node.closest !== 'function') return null
        const sent = node.closest('.bs-sent-file-chip')
        if (sent) return { kind: 'sent', chip: sent }
        const ai = node.closest('code.bs-ai-file-chip, a.bs-ai-file-chip')
        if (ai) return { kind: 'ai', chip: ai }
        const composer = node.closest('[data-composer-chip="reference"]')
        if (composer) {
          const label = chipLabelOf(composer)
          if (/^〖-.*-〗$/u.test(label)) return null
          return { kind: 'composer', chip: composer }
        }
        return null
      }

      const filePathOf = async item => {
        const chip = item.chip
        if (item.kind === 'sent') {
          const path = chip.getAttribute('data-bs-sent-path') || chip.getAttribute('title') || ''
          if (path === '') return null
          return { path, folder: chip.getAttribute('data-bs-sent-folder') === 'true' }
        }
        if (item.kind === 'ai') {
          const text = chip.dataset.bsAiFile || ''
          if (text === '') return null
          const sessionId = chatSessionIdOf(chip) || activeSessionId()
          if (sessionId === '') return null
          let path = chip.dataset.bsAiPath || ''
          if (path === '') path = await resolveAssistantFilePath(text, sessionId)
          if (path === '') return null
          return { path, folder: chip.dataset.bsAiKind === 'folder' }
        }
        const card = chip.closest('[data-composer-card]') || ownComposerCard()
        if (card === null) return null
        const sessionId = card.dataset.bsSend || activeSessionId()
        if (sessionId === '') return null
        const label = chipLabelOf(chip)
        const info = composerChipInfo(chip, sessionId)
        const folder = /^📂/u.test(label) || info.appearance === 'folder'
        let path = composerFilePathByLabel.get(`${sessionId}\u0000${label}`) || ''
        if (path === '') path = pathFromReference(info.ref)
        if (path === '') return null
        if (!ABSOLUTE_PATH_RE.test(path)) path = resolveAgainstCwd(sessionCwdOf(sessionId), path)
        return { path, folder }
      }

      const onOver = event => {
        const item = findChip(event.target)
        if (item === null) return
        if (event.relatedTarget && item.chip.contains(event.relatedTarget)) return
        const current = ++token
        const chip = item.chip
        scheduleChipPreview(() => {
          void filePathOf(item).then(info => {
            if (current !== token || info === null || !chip.isConnected) return
            showFileChipPreview(chip, info.path, info.folder)
          }).catch(() => {})
        })
      }
      const onOut = event => {
        const item = findChip(event.target)
        if (item === null) return
        if (event.relatedTarget && item.chip.contains(event.relatedTarget)) return
        token += 1
        closeChipPreview()
      }
      const dismiss = () => {
        token += 1
        closeChipPreview()
      }

      document.addEventListener('mouseover', onOver, true)
      document.addEventListener('mouseout', onOut, true)
      document.addEventListener('scroll', dismiss, true)
      document.addEventListener('keydown', dismiss, true)
      document.addEventListener('mousedown', dismiss, true)
      return () => {
        document.removeEventListener('mouseover', onOver, true)
        document.removeEventListener('mouseout', onOut, true)
        document.removeEventListener('scroll', dismiss, true)
        document.removeEventListener('keydown', dismiss, true)
        document.removeEventListener('mousedown', dismiss, true)
        closeChipPreview()
      }
    }

    /**
     * 图片胶囊点击装在 window capture，跟着插件 apply 走而不是跟输入卡片 effect 走：
     * 热重载后旧 effect 不会重跑，但 apply 会；同时先摘掉上一实例的监听，避免一次点击开两层。
     */
    function installChipImageViewers() {
      try {
        const previous = window.__bsBetterStandardChipViewers
        if (Array.isArray(previous)) {
          for (const entry of previous) {
            if (!Array.isArray(entry)) continue
            const [type, handler] = entry
            if (typeof type === 'string' && typeof handler === 'function') {
              window.removeEventListener(type, handler, true)
            }
          }
        }
      } catch {
        /* 旧实例的残留不影响重新装 */
      }

      const onSent = event => {
        const target = event.target
        if (!target || typeof target.closest !== 'function') return
        const fileChip = target.closest('.bs-sent-file-chip')
        if (fileChip) {
          const path = fileChip.getAttribute('data-bs-sent-path') || fileChip.getAttribute('title') || ''
          if (path === '') {
            showPathToast('打开失败：卡片没有路径', 'error')
            return
          }
          event.preventDefault()
          event.stopPropagation()
          event.stopImmediatePropagation()
          openPathPreferred(chatSessionIdOf(fileChip), path, fileChip.getAttribute('data-bs-sent-folder') === 'true')
          return
        }
        const chip = target.closest('.bs-sent-image-chip')
        if (!chip) return
        const label = chip.getAttribute('data-bs-sent-label') || ''
        if (label === '') return
        event.preventDefault()
        event.stopPropagation()
        event.stopImmediatePropagation()
        closeChipPreview()
        const source = sentImagePreviewOf(chip, label)
        if (source) window.setTimeout(() => openChipLightbox(source), 0)
      }

      const onComposer = event => {
        const target = event.target
        if (!target || typeof target.closest !== 'function') return
        const chip = target.closest('[data-composer-chip="reference"]')
        if (!chip) return
        const card = chip.closest('[data-composer-card]') || ownComposerCard()
        if (card === null || !card.contains(chip)) return
        const label = chipLabelOf(chip)
        const sessionId = card.dataset.bsSend || activeSessionId()
        if (sessionId === '') return
        const info = /^〖-.*-〗$/u.test(label)
          ? { ref: '', appearance: '' }
          : composerChipInfo(chip, sessionId)
        const appearance = info.appearance || ''
        const isImage = /^〖-.*-〗$/u.test(label)
        const isFile = /^(?:📃|💻)〖-.*-〗$/u.test(label) || appearance === 'file'
        const isFolder = /^📂〖-.*-〗$/u.test(label) || appearance === 'folder'
        if (!isImage && !isFile && !isFolder) return
        const rect = chip.getBoundingClientRect()
        if (event.clientX <= rect.left + 30) return
        // 关键：输入框胶囊上不 preventDefault / stopPropagation。
        // 原生删除（左侧 30px）和图片查看都靠这一下 click；拦掉就会出现“不能删、图也打不开”。
        if (isImage) {
          const source = imagePreviewOf(sessionId, chip, label)
          if (!source) return
          window.setTimeout(() => {
            closeChipPreview()
            openChipLightbox(source)
          }, 0)
          return
        }
        let path = composerFilePathByLabel.get(`${sessionId}\u0000${label}`) || ''
        if (path === '') path = pathFromReference(info.ref)
        if (path === '') {
          showPathToast('找不到卡片路径，请删掉后重新插入这张文件卡片', 'error')
          return
        }
        window.setTimeout(() => {
          closeChipPreview()
          openPathPreferred(sessionId, path, isFolder)
        }, 0)
      }

      window.addEventListener('click', onSent, true)
      window.addEventListener('click', onComposer, true)
      const handlers = [['click', onSent], ['click', onComposer]]
      window.__bsBetterStandardChipViewers = handlers
      return () => {
        window.removeEventListener('click', onSent, true)
        window.removeEventListener('click', onComposer, true)
        if (window.__bsBetterStandardChipViewers === handlers) delete window.__bsBetterStandardChipViewers
      }
    }

    function scheduleChipPreview(open) {
      if (chipPreviewTimer !== 0) window.clearTimeout(chipPreviewTimer)
      chipPreviewTimer = window.setTimeout(() => {
        chipPreviewTimer = 0
        open()
      }, 150)
    }

    /** 按 label 删胶囊（Lexical 节点 remove）；删完由 reconcile 收附件。 */
    function removeChipByLabel(sessionId, label) {
      const shell = composerShellOf(sessionId)
      const editor = shell && shell.editor
      if (!editor || typeof editor.update !== 'function') return false
      let removed = false
      try {
        editor.update(() => {
          const state = (typeof editor.getEditorState === 'function' ? editor.getEditorState() : null) || editor._editorState
          const map = state && state._nodeMap
          if (!map) return
          for (const node of Array.from(map.values())) {
            if (!node || typeof node.getType !== 'function' || node.getType() !== 'reference-chip') continue
            if (typeof node.getLabel !== 'function' || node.getLabel() !== label) continue
            node.remove()
            removed = true
          }
        }, { discrete: true })
      } catch {
        return false
      }
      return removed
    }

    /** 拖进来的东西里哪些是文件夹（和 DSH 一样按 dataTransfer.items 的顺序对 files）。 */
    function droppedDirectoriesOf(transfer, files) {
      const directories = new Set()
      try {
        const items = transfer && transfer.items ? Array.from(transfer.items) : []
        let index = 0
        for (const item of items) {
          if (item.kind !== 'file') continue
          const file = files[index]
          index += 1
          if (!file) continue
          let entry = null
          try {
            entry = typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null
          } catch {
            entry = null
          }
          if (entry && entry.isDirectory === true) directories.add(file)
        }
      } catch {
        /* 拿不到目录信息就按普通文件处理 */
      }
      return directories
    }

    /**
     * 把一批图片挂成原生附件，并在正文补上对应胶囊。
     * 附件 id 能拿到时顺手绑到胶囊上，之后删胶囊就会一起删图。
     */
    function addImageFilesToComposer(sessionId, inputActions, files, anchor) {
      if (!Array.isArray(files) || files.length === 0) return false
      const ids = attachImageFiles(sessionId, files)
      if (ids === null && !forwardFilesToNativeInput(files, composerCardOf(anchor))) return false
      const labels = takeImageLabels(sessionId, files)
      const links = ids === null ? null : imageLinksOf(sessionId)
      for (let index = 0; index < labels.length; index += 1) {
        const label = labels[index]
        insertImageChip(sessionId, inputActions, label)
        const id = ids === null ? undefined : ids[index]
        if (links !== null && id !== undefined) {
          links.byLabel.set(label, id)
          links.byId.set(id, label)
        }
      }
      if (ids !== null) ensureImageWatcher(sessionId)
      return true
    }

    /** 从剪贴板里只挑图片文件；文字、表格、路径一概不碰。 */
    function imageFilesFromClipboard(clipboard) {
      const files = []
      if (!clipboard) return files
      try {
        for (const item of clipboard.items || []) {
          if (item.kind !== 'file' || !/^image\//i.test(item.type)) continue
          const file = item.getAsFile()
          if (file) files.push(file)
        }
      } catch {
        /* 拿不到 items 就看 files */
      }
      if (files.length === 0) {
        for (const file of clipboard.files || []) {
          if (/^image\//i.test(file.type)) files.push(file)
        }
      }
      return files
    }

    const IMAGE_NAME_RE = /\.(png|jpe?g|gif|webp)$/i
    const EXECUTABLE_FILE_RE = /\.(bat|cmd|exe|msi|ps1)$/i
    const isImageName = name => IMAGE_NAME_RE.test(String(name || ''))
    const isExecutableFileName = name => EXECUTABLE_FILE_RE.test(String(name || ''))

    function insertIntoComposer(sessionId, anchor, text) {      try {
        const sessions = composerBridge.sessions
        const conversation = composerBridge.conversation
        if (sessions && conversation && conversation.input && typeof conversation.input.for === 'function') {
          const actx = sessions.scope(sessionId)
          const shell = actx ? conversation.input.for(actx) : null
          if (shell) {
            // 新 API：在光标处插入，保留用户已经打了一半的字。
            const actions = shell.actions
            if (actions && typeof actions.insertText === 'function' && typeof actions.captureInsertion === 'function') {
              const span = actions.captureInsertion()
              if (actions.insertText(text, span)) {
                if (typeof shell.focus === 'function') shell.focus()
                return true
              }
            }
            for (const target of [shell, shell.input, shell.draft]) {
              if (!target) continue
              if (typeof target.appendDraft === 'function') {
                target.appendDraft(text)
                if (typeof target.focus === 'function') target.focus()
                return true
              }
            }
            // 老 API 只有 setDraft（整体替换）：只在草稿为空时用它，
            // 别把用户已经写好的话覆盖掉。
            const snapshot = typeof shell.getSnapshot === 'function' ? shell.getSnapshot() : shell.snapshot
            if (snapshot && snapshot.draft === '') {
              for (const target of [shell, shell.input, shell.draft]) {
                if (target && typeof target.setDraft === 'function') {
                  target.setDraft(text)
                  if (typeof target.focus === 'function') target.focus()
                  return true
                }
              }
            }
          }
        }
      } catch {
        /* 服务没接上就往下走 DOM */
      }

      try {
        const card = anchor && anchor.parentElement
        const editor = card ? card.querySelector('[contenteditable="true"]') : null
        if (!editor) return false
        editor.focus()
        return document.execCommand('insertText', false, text)
      } catch {
        return false
      }
    }

    /**
     * 这段 CSS 必须挂在全局 head 上：按钮和浮层渲染在输入区，不在 .bs-root 里，
     * 跟着面板组件的 <style> 走会拿不到样式。
     */
    const ADD_CSS = `
.bs-add-panel{
  position:absolute;
  bottom:calc(100% + 10px);
  left:0;
  z-index:120;
  width:560px;height:376px;
  max-width:calc(100vw - 24px);max-height:calc(100vh - 150px);
  display:flex;overflow:hidden;
  border-radius:14px;background:#fff;
  box-shadow:0 1px 2px rgba(15,23,42,.06),0 24px 48px -20px rgba(15,23,42,.35);
  border:1px solid rgba(15,23,42,.06);
  color:#374151;
  font:13px/1.55 -apple-system,"PingFang SC","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif;
}
.bs-add-panel,.bs-add-panel *{box-sizing:border-box;}
.bs-add-panel[data-scheme=dark]{
  background:#242424;border-color:rgba(255,255,255,.08);color:#d2d2d2;
  box-shadow:0 1px 2px rgba(0,0,0,.4),0 24px 48px -20px rgba(0,0,0,.7);
}

.bs-add-panel__rail{
  width:158px;flex:none;padding:10px 8px;
  background:#fafafa;border-right:1px solid rgba(15,23,42,.06);
  display:flex;flex-direction:column;gap:2px;
}
.bs-add-panel[data-scheme=dark] .bs-add-panel__rail{background:#2a2a2a;border-right-color:rgba(255,255,255,.06);}

.bs-add-panel__railhead{
  padding:6px 10px 10px;font-size:12px;font-weight:600;
  color:#9ca3af;letter-spacing:0;
}
.bs-add-panel[data-scheme=dark] .bs-add-panel__railhead{color:#6d6d6d;}

.bs-add-panel__item{
  display:flex;align-items:center;width:100%;flex:none;
  padding:8px 10px;border:0;border-radius:8px;background:transparent;
  color:inherit;font:inherit;text-align:left;cursor:pointer;
}
.bs-add-panel__item:hover{background:#f3f4f6;}
.bs-add-panel__item[data-on=true]{background:#eef2f0;color:#111827;font-weight:600;}
.bs-add-panel[data-scheme=dark] .bs-add-panel__item:hover{background:#343434;}
.bs-add-panel[data-scheme=dark] .bs-add-panel__item[data-on=true]{background:#333;color:#ececec;}

.bs-add-panel__label{flex:1 1 auto;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}

.bs-add-panel__body{flex:1;min-width:0;display:flex;flex-direction:column;padding:16px 18px;}

.bs-add-panel__head{display:flex;align-items:baseline;gap:10px;margin-bottom:10px;}
.bs-add-panel__title{font-size:14px;font-weight:600;color:#111827;}
.bs-add-panel[data-scheme=dark] .bs-add-panel__title{color:#ececec;}
.bs-add-panel__hint{font-size:12px;color:#9ca3af;}
.bs-add-panel__close{
  align-self:center;margin-left:auto;flex:none;width:24px;height:24px;
  display:inline-flex;align-items:center;justify-content:center;
  border:0;border-radius:7px;background:transparent;color:#9ca3af;
  font:inherit;font-size:15px;line-height:1;cursor:pointer;
}
.bs-add-panel__close:hover{background:#f3f4f6;color:#374151;}
.bs-add-panel[data-scheme=dark] .bs-add-panel__close:hover{background:#343434;color:#d2d2d2;}

.bs-add-panel__section{flex:1;min-height:0;display:flex;flex-direction:column;gap:8px;}
/* 输入框统一风格：静息是一条几乎看不见的内嵌灰线 + 淡底，聚焦换成 1px 半透明绿线、底色转白。 */
.bs-add-panel__search{
  flex:none;width:100%;height:32px;padding:0 10px;border-radius:9px;
  border:0;background:#f8fafc;color:#111827;
  box-shadow:inset 0 0 0 1px #f3f4f6;
  outline:0;transition:background .14s ease,box-shadow .14s ease;
  font:12.5px/1 -apple-system,"PingFang SC","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif;
}
.bs-add-panel__search::placeholder{color:#9ca3af;}
.bs-add-panel__search:focus{
  background:#fff;
  box-shadow:inset 0 0 0 1px rgba(16,185,129,.40);
}
.bs-add-panel[data-scheme=dark] .bs-add-panel__search{
  background:#242424;color:#ececec;
  box-shadow:inset 0 0 0 1px #343434;
}
.bs-add-panel[data-scheme=dark] .bs-add-panel__search:focus{
  background:#242424;
  box-shadow:inset 0 0 0 1px rgba(16,185,129,.5);
}

.bs-add-panel__empty{
  flex:1;display:flex;align-items:center;justify-content:center;
  border-radius:10px;border:1px dashed rgba(15,23,42,.12);
  color:#9ca3af;font-size:12px;padding:0 18px;text-align:center;line-height:1.7;
}
.bs-add-panel[data-scheme=dark] .bs-add-panel__empty{border-color:rgba(255,255,255,.1);color:#6d6d6d;}

/* 分区内容：只读清单，超出就在块内滚动，别把浮层撑高 */
.bs-add-panel__scroll{flex:1;min-height:0;overflow-y:auto;margin:0 -6px;padding:0 6px;}
.bs-add-panel__scroll::-webkit-scrollbar{width:8px;}
.bs-add-panel__scroll::-webkit-scrollbar-thumb{background:rgba(15,23,42,.14);border-radius:999px;}
.bs-add-panel[data-scheme=dark] .bs-add-panel__scroll::-webkit-scrollbar-thumb{background:rgba(255,255,255,.16);}

.bs-add-panel__row{display:flex;align-items:baseline;gap:9px;padding:7px 8px;border-radius:8px;}
.bs-add-panel__row:hover{background:#f6f7f6;}
.bs-add-panel[data-scheme=dark] .bs-add-panel__row:hover{background:#2f2f2f;}

.bs-add-panel__name{
  flex:none;font:600 12px/1.6 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  color:#047857;background:#ecfdf5;border-radius:999px;padding:1px 8px;
}
.bs-add-panel__row[data-off=true] .bs-add-panel__name{color:#9ca3af;background:#f3f4f6;}
.bs-add-panel[data-scheme=dark] .bs-add-panel__name{color:#6ee7b7;background:#17392b;}
.bs-add-panel[data-scheme=dark] .bs-add-panel__row[data-off=true] .bs-add-panel__name{color:#6d6d6d;background:#2f2f2f;}

.bs-add-panel__rowmain{flex:1;min-width:0;}
.bs-add-panel__rowtitle{display:block;font-size:13px;color:#374151;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.bs-add-panel[data-scheme=dark] .bs-add-panel__rowtitle{color:#d2d2d2;}
.bs-add-panel__rowtext{display:block;font-size:11.5px;line-height:1.55;color:#9ca3af;
  overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;}
.bs-add-panel[data-scheme=dark] .bs-add-panel__rowtext{color:#6d6d6d;}

.bs-add-panel__state{flex:none;font-size:11px;color:#9ca3af;white-space:nowrap;}

/* 指令区：只剩代码名 + 名字，整行可点，点一下塞进输入框 */
.bs-add-panel__pick{
  display:flex;align-items:center;gap:9px;width:100%;
  padding:8px 8px;border:0;border-radius:8px;background:transparent;
  color:inherit;font:inherit;text-align:left;cursor:pointer;
}
.bs-add-panel__pick:hover{background:#f6f7f6;}
.bs-add-panel[data-scheme=dark] .bs-add-panel__pick:hover{background:#2f2f2f;}
.bs-add-panel__picktitle{flex:1;min-width:0;font-size:13px;color:#374151;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.bs-add-panel[data-scheme=dark] .bs-add-panel__picktitle{color:#d2d2d2;}

/* 两组指令的分组标题；内置指令的代码名用蓝色，和总面板里保持一致 */
.bs-add-panel__group{
  padding:10px 8px 4px;font-size:11.5px;font-weight:600;color:#9ca3af;
}
.bs-add-panel[data-scheme=dark] .bs-add-panel__group{color:#6d6d6d;}
.bs-add-panel__name--builtin{color:#1d4ed8;background:#dbeafe;}
.bs-add-panel[data-scheme=dark] .bs-add-panel__name--builtin{color:#93c5fd;background:#1e3358;}
.bs-add-panel[data-scheme=dark] .bs-add-panel__state{color:#6d6d6d;}
.bs-add-panel__state[data-mark=on]{color:#059669;font-weight:600;}
.bs-add-panel[data-scheme=dark] .bs-add-panel__state[data-mark=on]{color:#34d399;}

.bs-add-panel__count{
  flex:none;margin-left:auto;font-size:11px;font-weight:500;color:#9ca3af;
  font-variant-numeric:tabular-nums;
}
.bs-add-panel[data-scheme=dark] .bs-add-panel__count{color:#6d6d6d;}

/* ---------- 「文件」区：拖进来 / 点开系统选择 / Ctrl+V 粘截图 ---------- */

.bs-file{flex:1;min-height:0;display:flex;flex-direction:column;gap:10px;}

.bs-drop{
  flex:none;display:flex;flex-direction:column;align-items:center;justify-content:center;
  gap:10px;padding:18px 14px;border-radius:12px;
  border:2px dashed #e5e7eb;background:#f9fafb;
  color:#6b7280;text-align:center;cursor:pointer;
  transition:border-color .12s ease,background .12s ease,color .12s ease;
}
.bs-drop:hover{border-color:#34d399;background:rgba(236,253,245,.6);}
.bs-drop[data-drag=dragover]{border-color:#10b981;background:#ecfdf5;color:#047857;}
.bs-drop[data-busy=true]{opacity:.65;cursor:progress;pointer-events:none;}
.bs-drop__icon{color:#9ca3af;}
.bs-drop[data-drag=dragover] .bs-drop__icon{color:#059669;}
.bs-drop__text{font-size:12.5px;line-height:1.6;}
.bs-drop__sep{color:#d1d5db;margin:0 6px;}
.bs-drop[data-scheme=dark]{border-color:rgba(255,255,255,.12);background:#2a2a2a;color:#b4b4b4;}
.bs-drop[data-scheme=dark]:hover{border-color:#10b981;background:#1f3b2d;}
.bs-drop[data-scheme=dark][data-drag=dragover]{border-color:#10b981;background:#17392b;color:#6ee7b7;}
.bs-drop__note{font-size:11.5px;line-height:1.65;color:#9ca3af;padding:0 4px;}
.bs-add-panel[data-scheme=dark] .bs-drop__note{color:#6d6d6d;}

.bs-files{flex:1;min-height:0;overflow-y:auto;}
.bs-file-row{display:flex;align-items:baseline;gap:8px;padding:5px 8px;border-radius:8px;font-size:12.5px;color:#374151;cursor:pointer;outline:none;}
.bs-file-row:focus-visible{box-shadow:0 0 0 2px rgba(37,99,235,.35);}
.bs-file-row:hover{background:#f6f7f6;}
.bs-add-panel[data-scheme=dark] .bs-file-row{color:#d2d2d2;}
.bs-add-panel[data-scheme=dark] .bs-file-row:hover{background:#2f2f2f;}
.bs-file-row__name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.bs-file-row__meta{flex:none;font-size:11px;color:#9ca3af;font-variant-numeric:tabular-nums;}
.bs-file-row__insert{
  flex:none;align-self:center;
  width:22px;height:22px;display:grid;place-items:center;
  border:0;border-radius:7px;
  background:#f3f4f6;color:#7b8494;cursor:pointer;
  padding:0;
  transition:background .12s ease,color .12s ease;
}
.bs-file-row__insert svg{transform:rotate(-45deg);transform-origin:center;}
.bs-file-row__insert:hover{background:#e5e7eb;color:#5f6978;}
.bs-file-row__insert:focus-visible{outline:2px solid rgba(17,24,39,.28);outline-offset:1px;}
.bs-add-panel[data-scheme=dark] .bs-file-row__insert{background:#333;color:#cbd5e1;}
.bs-add-panel[data-scheme=dark] .bs-file-row__insert:hover{background:#444;color:#e5e7eb;}

/* ---------- 右侧栏：这台电脑 ---------- */
.bs-computer{
  display:flex;flex-direction:column;height:100%;min-height:0;
  color:var(--dsw-alias-label-primary,#111827);
  font:12.5px/1.5 -apple-system,"PingFang SC","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif;
}
.bs-computer__top{
  flex:none;display:flex;align-items:center;gap:8px;
  min-height:36px;padding:8px 10px 6px;
}
.bs-computer__crumbs{
  flex:1;min-width:0;display:flex;align-items:center;gap:2px;
  overflow-x:auto;scrollbar-width:none;white-space:nowrap;
}
.bs-computer__crumbs::-webkit-scrollbar{display:none;}
.bs-computer__crumb-wrap{display:inline-flex;align-items:center;gap:2px;min-width:0;flex:none;}
.bs-computer__crumb{
  max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  border:0;background:transparent;color:var(--dsw-alias-label-secondary,#4b5563);
  border-radius:5px;padding:2px 4px;font:inherit;line-height:1.4;cursor:pointer;
}
.bs-computer__crumb:hover{background:var(--dsw-alias-interactive-bg-hover,#f3f4f6);color:var(--dsw-alias-label-primary,#111827);}
.bs-computer__crumb-sep{color:var(--dsw-alias-label-tertiary,#9ca3af);font-size:11px;padding:0 1px;}
.bs-computer__top-actions{flex:none;display:flex;align-items:center;gap:2px;}
.bs-computer__icon-button{
  width:26px;height:26px;display:grid;place-items:center;
  border:0;background:transparent;color:var(--dsw-alias-label-secondary,#4b5563);
  border-radius:6px;padding:0;cursor:pointer;
}
.bs-computer__icon-button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,#f3f4f6);color:var(--dsw-alias-label-primary,#111827);}
.bs-computer__icon-button:disabled{opacity:.35;cursor:default;}
.bs-computer__menu{
  position:fixed;z-index:1200;min-width:178px;padding:4px;
  display:flex;flex-direction:column;gap:2px;
  border:1px solid var(--dsw-alias-border-l2,#e5e7eb);
  border-radius:9px;background:var(--dsw-alias-bg-layer-1,#fff);
  box-shadow:0 8px 28px rgba(15,23,42,.16);
}
.bs-computer__menu-item{
  border:0;background:transparent;border-radius:6px;padding:6px 9px;
  text-align:left;font:inherit;color:var(--dsw-alias-label-primary,#111827);
  white-space:nowrap;cursor:pointer;
}
.bs-computer__menu-item:hover{background:var(--dsw-alias-interactive-bg-hover,#f3f4f6);}
.bs-computer__button{
  border:1px solid var(--dsw-alias-border-l2,#e5e7eb);
  background:var(--dsw-alias-bg-layer-1,#fff);
  color:var(--dsw-alias-label-secondary,#4b5563);
  border-radius:7px;padding:3px 9px;font:inherit;cursor:pointer;
}
.bs-computer__button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,#f3f4f6);color:var(--dsw-alias-label-primary,#111827);}
.bs-computer__button:disabled{opacity:.42;cursor:default;}
.bs-computer__path{
  flex:none;padding:0 12px 8px;
  font:11.5px/1.4 ui-monospace,SFMono-Regular,Consolas,monospace;
  color:var(--dsw-alias-label-tertiary,#6b7280);
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
}
.bs-computer__list{flex:1;min-height:0;overflow:auto;padding:0 6px 10px;}
.bs-computer__row{
  display:flex;align-items:center;gap:8px;
  min-width:0;padding:5px 8px;border-radius:8px;
  cursor:pointer;outline:none;
}
.bs-computer__row:hover{background:var(--dsw-alias-interactive-bg-hover,#f3f4f6);}
.bs-computer__row:focus-visible{box-shadow:0 0 0 2px rgba(37,99,235,.35);}
.bs-computer__icon{flex:none;width:18px;display:grid;place-items:center;font-size:14px;line-height:1;}
.bs-computer__row-icon{display:block;width:16px;height:16px;object-fit:contain;}
.bs-computer__glyph{display:block;line-height:1;text-align:center;}
.bs-computer__name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.bs-computer__meta{
  flex:none;max-width:46%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  color:var(--dsw-alias-label-tertiary,#9ca3af);font-size:11px;
}
.bs-computer__empty,.bs-computer__error{
  padding:12px;color:var(--dsw-alias-label-tertiary,#6b7280);font-size:12px;line-height:1.6;
}
.bs-computer__error{color:var(--dsw-alias-state-error-primary,#dc2626);}
.bs-computer-tab-title{display:inline-flex;align-items:center;gap:6px;min-width:0;overflow:hidden;}
.bs-computer-tab-title img{flex:none;object-fit:contain;}
.bs-local-file{
  display:flex;flex-direction:column;height:100%;min-height:0;padding:16px;
  color:var(--dsw-alias-label-primary,#111827);
  font:12.5px/1.5 -apple-system,"PingFang SC","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif;
}
.bs-local-file__top{flex:none;display:flex;align-items:center;gap:8px;padding:0 2px 8px;}
.bs-local-file__path{
  flex:none;padding:0 2px 8px;
  font:11.5px/1.4 ui-monospace,SFMono-Regular,Consolas,monospace;
  color:var(--dsw-alias-label-tertiary,#6b7280);
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
}
.bs-local-file__top .bs-local-file__path{flex:1;min-width:0;padding:0;}
.bs-local-file__top-actions{flex:none;display:flex;align-items:center;gap:4px;}
.bs-local-file__icon-button{
  width:28px;height:28px;display:grid;place-items:center;
  border:1px solid var(--dsw-alias-border-l2,#e5e7eb);
  background:var(--dsw-alias-bg-layer-1,#fff);
  color:var(--dsw-alias-label-secondary,#4b5563);
  border-radius:7px;padding:0;font-size:14px;line-height:1;cursor:pointer;
}
.bs-local-file__icon-button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,#f3f4f6);color:var(--dsw-alias-label-primary,#111827);}
.bs-local-file__icon-button:disabled{opacity:.42;cursor:default;}
.bs-local-file__center{
  flex:1;min-height:0;display:flex;flex-direction:column;
  align-items:center;justify-content:center;gap:10px;text-align:center;
}
.bs-local-file__preview{
  flex:1;min-height:0;display:flex;align-items:center;justify-content:center;
  overflow:auto;padding:4px 0;
}
.bs-local-file__preview-image{display:block;max-width:100%;max-height:100%;object-fit:contain;border-radius:8px;}
.bs-local-file__preview-frame{width:100%;height:100%;border:0;border-radius:8px;background:#fff;}
.bs-local-file__preview-media{max-width:100%;max-height:100%;}
.bs-local-file__icon{font-size:34px;line-height:1;opacity:.55;display:grid;place-items:center;}
.bs-local-file__message{color:var(--dsw-alias-label-secondary,#4b5563);font-size:13px;}
.bs-local-file__actions{display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap;margin-top:2px;}
.bs-local-file__button{
  display:inline-flex;align-items:center;gap:6px;
  border:1px solid var(--dsw-alias-border-l2,#e5e7eb);
  background:var(--dsw-alias-bg-layer-1,#fff);
  color:var(--dsw-alias-label-primary,#111827);
  border-radius:8px;padding:6px 16px;font:inherit;cursor:pointer;
}
.bs-local-file__button-icon{font-size:14px;line-height:1;}
.bs-local-file__button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,#f3f4f6);}
.bs-local-file__button:disabled{opacity:.45;cursor:default;}
.bs-local-file-title{display:inline-flex;align-items:center;gap:6px;min-width:0;overflow:hidden;}
.bs-local-file-title span:last-child{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
body[data-ds-dark-theme] .bs-local-file__preview-frame{background:#111827;}
body[data-ds-dark-theme] .bs-local-file__icon-button{background:rgba(255,255,255,.04);border-color:rgba(255,255,255,.12);color:#cbd5e1;}
body[data-ds-dark-theme] .bs-local-file__icon-button:hover:not(:disabled){background:rgba(255,255,255,.09);color:#f3f4f6;}
body[data-ds-dark-theme] .bs-local-file__button{background:rgba(255,255,255,.04);border-color:rgba(255,255,255,.12);color:#e5e7eb;}
body[data-ds-dark-theme] .bs-local-file__button:hover:not(:disabled){background:rgba(255,255,255,.09);}
body[data-ds-dark-theme] .bs-computer__button{
  background:rgba(255,255,255,.04);border-color:rgba(255,255,255,.12);color:#d1d5db;
}
body[data-ds-dark-theme] .bs-computer__button:hover:not(:disabled){background:rgba(255,255,255,.09);color:#f3f4f6;}
body[data-ds-dark-theme] .bs-computer__row:hover{background:rgba(255,255,255,.06);}
body[data-ds-dark-theme] .bs-computer__crumb{color:#cbd5e1;}
body[data-ds-dark-theme] .bs-computer__crumb:hover,
body[data-ds-dark-theme] .bs-computer__icon-button:hover:not(:disabled){background:rgba(255,255,255,.08);color:#f3f4f6;}
body[data-ds-dark-theme] .bs-computer__icon-button{color:#cbd5e1;}
body[data-ds-dark-theme] .bs-computer__menu{background:#1f2937;border-color:rgba(255,255,255,.12);}
body[data-ds-dark-theme] .bs-computer__menu-item{color:#e5e7eb;}
body[data-ds-dark-theme] .bs-computer__menu-item:hover{background:rgba(255,255,255,.08);}
.bs-add-panel__error{font-size:12px;line-height:1.6;color:#b91c1c;padding:0 2px 2px;}
.bs-add-panel[data-scheme=dark] .bs-add-panel__error{color:#fca5a5;}

/* ---------- 主面板：存储位置 ---------- */
.bs-set{display:flex;align-items:center;gap:10px;margin-top:12px;}
.bs-input{
  flex:1;min-width:0;height:34px;padding:0 12px;border-radius:10px;
  border:0;background:#f8fafc;color:var(--bs-text-1);
  box-shadow:inset 0 0 0 1px #f3f4f6;
  outline:0;transition:background .14s ease,box-shadow .14s ease;
  font:12.5px/1 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
}
.bs-input:focus{background:#fff;box-shadow:inset 0 0 0 1px rgba(16,185,129,.40);}
.bs-input:disabled{opacity:.6;}
.bs-root[data-scheme="dark"] .bs-input{background:#242424;box-shadow:inset 0 0 0 1px #343434;}
.bs-root[data-scheme="dark"] .bs-input:focus{background:#242424;box-shadow:inset 0 0 0 1px rgba(16,185,129,.5);}
.bs-path{margin-top:8px;font:11.5px/1.7 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  color:var(--bs-text-4);word-break:break-all;}

/* ---------- 草稿附件：图片卡片 / Att. 行 ---------- */

.bs-imgcards{
  display:flex;align-items:center;gap:8px;padding:8px 12px 0;
  overflow-x:auto;scrollbar-width:none;
}
.bs-imgcards::-webkit-scrollbar{display:none;}
.bs-imgcard{
  position:relative;flex:none;width:52px;height:52px;border-radius:12px;
  background:var(--dsw-alias-bg-layer-1,#f3f4f6);border:1px solid var(--dsw-alias-border-l2,#e5e7eb);
  overflow:hidden;
}
.bs-imgcard[data-failed=true]{border-color:var(--dsw-alias-state-error,#dc2626);}
.bs-imgcard__main{
  display:block;width:100%;height:100%;padding:0;border:0;border-radius:inherit;
  background:transparent;cursor:pointer;overflow:hidden;
}
.bs-imgcard__img{display:block;width:100%;height:100%;object-fit:cover;}
.bs-imgcard__state{
  position:absolute;left:4px;right:4px;bottom:4px;padding:1px 3px;border-radius:6px;
  background:rgba(17,24,39,.68);color:#fff;font-size:10px;line-height:1.4;text-align:center;
}
.bs-imgcard__state--error{background:rgba(220,38,38,.82);}
.bs-imgcard__remove,
.bs-imgcard__retry{
  position:absolute;top:3px;right:3px;width:18px;height:18px;display:inline-flex;align-items:center;justify-content:center;
  border:0;border-radius:50%;background:rgba(17,24,39,.68);color:#fff;font:inherit;font-size:12px;line-height:1;
  cursor:pointer;opacity:0;transition:opacity .12s ease;
}
.bs-imgcard__retry{top:23px;}
.bs-imgcard:hover .bs-imgcard__remove,
.bs-imgcard:hover .bs-imgcard__retry{opacity:1;}
.bs-imgcard__remove:focus-visible,
.bs-imgcard__retry:focus-visible{opacity:1;}

.bs-attline{
  display:flex;align-items:center;gap:8px;flex-wrap:wrap;
  padding:2px 16px 6px;font-size:12px;color:var(--dsw-alias-label-secondary,#6b7280);
}
.bs-attline__label{flex:none;font-weight:600;color:var(--dsw-alias-label-secondary,#6b7280);}
.bs-attline__item{
  display:inline-flex;align-items:center;gap:3px;padding:0;border:0;background:transparent;
  color:#2563eb;font:inherit;font-size:12px;line-height:1.5;cursor:pointer;
}
.bs-attline__item:hover{text-decoration:underline;}
.bs-attline__num{color:var(--dsw-alias-label-tertiary,#9ca3af);}
.bs-attline__icon{display:inline-flex;color:#2563eb;}
.bs-attline__name{max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}

/* ---------- 旧版附件栏（未注册，保留样式） ---------- */

.bs-attach-rail{
  display:flex;align-items:center;gap:6px;flex-wrap:nowrap;
  overflow-x:auto;overflow-y:hidden;padding:0 12px;min-height:28px;
  scrollbar-width:none;
}
.bs-attach-rail::-webkit-scrollbar{display:none;}
.bs-attach-rail[data-drag=true]{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.03));border-radius:10px;}

.bs-attach-chip{
  display:inline-flex;align-items:center;flex:none;max-width:260px;height:28px;
  border-radius:999px;background:var(--dsw-alias-bg-layer-1,#f3f4f6);
  border:1px solid var(--dsw-alias-border-l2,#e5e7eb);color:var(--dsw-alias-label-primary,#111827);
}
.bs-attach-chip[data-failed=true]{border-color:var(--dsw-alias-state-error,#dc2626);}
.bs-attach-chip__main{
  display:inline-flex;align-items:center;gap:6px;min-width:0;height:100%;
  padding:0 2px 0 3px;border:0;border-radius:999px;background:transparent;
  color:inherit;font:inherit;cursor:pointer;
}
.bs-attach-chip__main:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#10b981);outline-offset:1px;}
.bs-attach-chip__thumb{
  width:22px;height:22px;border-radius:50%;object-fit:cover;flex:none;
  background:var(--dsw-alias-bg-layer-2,#e5e7eb);
}
.bs-attach-chip__icon{
  width:22px;height:22px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;
  background:var(--dsw-alias-bg-layer-2,#e5e7eb);flex:none;
}
.bs-attach-chip__name{
  max-width:170px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  font-size:12px;line-height:1;
}
.bs-attach-chip__state{font-size:10.5px;color:var(--dsw-alias-label-tertiary,#6b7280);white-space:nowrap;}
.bs-attach-chip__state--error{color:var(--dsw-alias-state-error,#dc2626);}
.bs-attach-chip__remove,
.bs-attach-chip__retry{
  flex:none;width:20px;height:20px;display:inline-flex;align-items:center;justify-content:center;
  border:0;border-radius:50%;background:transparent;color:var(--dsw-alias-label-tertiary,#6b7280);
  font:inherit;font-size:14px;line-height:1;cursor:pointer;
}
.bs-attach-chip__remove:hover,
.bs-attach-chip__retry:hover{
  background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06));
  color:var(--dsw-alias-label-primary,#111827);
}

.bs-attach-add{
  flex:none;display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 10px;
  border:1px dashed var(--dsw-alias-border-l3,#d1d5db);border-radius:999px;background:transparent;
  color:var(--dsw-alias-label-secondary,#6b7280);font:inherit;font-size:12px;line-height:1;cursor:pointer;
}
.bs-attach-add:hover{color:var(--dsw-alias-label-primary,#111827);border-color:var(--dsw-alias-brand-primary,#10b981);}
.bs-attach-add:disabled{opacity:.45;cursor:not-allowed;}
.bs-attach-add__plus{font-size:14px;line-height:1;}

.bs-attach-wrap{position:relative;}
.bs-attach-preview{
  position:absolute;z-index:2;width:280px;padding:8px;border-radius:12px;
  background:var(--dsw-alias-hovercard-bg,#fff);border:1px solid var(--dsw-alias-border-l2,#e5e7eb);
  box-shadow:0 14px 36px -16px rgba(15,23,42,.45);pointer-events:none;
  color:var(--dsw-alias-hovercard-label-primary,#111827);
}
.bs-attach-preview__image{
  display:block;width:100%;max-height:180px;object-fit:contain;border-radius:8px;
  background:var(--dsw-alias-bg-layer-1,#f3f4f6);
}
.bs-attach-preview__file{display:flex;align-items:center;gap:8px;padding:10px 6px;}
.bs-attach-preview__icon{
  flex:none;width:30px;height:30px;border-radius:8px;display:inline-flex;align-items:center;justify-content:center;
  background:var(--dsw-alias-bg-layer-2,#e5e7eb);
}
.bs-attach-preview__filetext{min-width:0;display:flex;flex-direction:column;gap:2px;font-size:12px;}
.bs-attach-preview__filetext strong{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.bs-attach-preview__filetext span{color:var(--dsw-alias-hovercard-label-secondary,#6b7280);}
.bs-attach-preview__hint{margin-top:6px;font-size:11px;color:var(--dsw-alias-hovercard-label-tertiary,#9ca3af);text-align:center;}

.bs-preview{
  display:flex;flex-direction:column;height:100%;min-height:0;
  background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#111827);
  font:13px/1.5 -apple-system,"PingFang SC","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif;
}
.bs-preview__head{
  display:flex;align-items:center;gap:8px;padding:10px 12px;flex:none;
  border-bottom:1px solid var(--dsw-alias-border-l2,#e5e7eb);
}
.bs-preview__name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;font-size:13px;}
.bs-preview__actions{display:flex;align-items:center;gap:6px;flex:none;}
.bs-preview__action{
  display:inline-flex;align-items:center;height:26px;padding:0 9px;border:0;border-radius:7px;
  background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05));
  color:var(--dsw-alias-label-secondary,#6b7280);font:inherit;font-size:12px;text-decoration:none;cursor:pointer;
}
.bs-preview__action:hover{
  background:var(--dsw-alias-interactive-bg-active,rgba(0,0,0,.09));
  color:var(--dsw-alias-label-primary,#111827);
}
.bs-preview__body{
  flex:1;min-height:0;display:flex;align-items:center;justify-content:center;padding:18px;overflow:auto;
  background-color:var(--dsw-alias-bg-document-preview,#f7f7f8);
  background-image:
    linear-gradient(45deg,var(--dsw-alias-bg-layer-1,#f3f4f6) 25%,transparent 25%),
    linear-gradient(-45deg,var(--dsw-alias-bg-layer-1,#f3f4f6) 25%,transparent 25%),
    linear-gradient(45deg,transparent 75%,var(--dsw-alias-bg-layer-1,#f3f4f6) 75%),
    linear-gradient(-45deg,transparent 75%,var(--dsw-alias-bg-layer-1,#f3f4f6) 75%);
  background-size:20px 20px;
  background-position:0 0,0 10px,10px -10px,-10px 0;
}
.bs-preview__image{
  max-width:100%;max-height:100%;object-fit:contain;border-radius:8px;
  box-shadow:0 10px 30px -18px rgba(15,23,42,.45);
}
.bs-preview__file{
  display:flex;flex-direction:column;align-items:center;gap:8px;text-align:center;
  padding:24px;border-radius:14px;background:var(--dsw-alias-bg-layer-1,#f9fafb);
  border:1px solid var(--dsw-alias-border-l2,#e5e7eb);max-width:320px;
}
.bs-preview__fileicon{
  width:54px;height:54px;border-radius:14px;display:flex;align-items:center;justify-content:center;
  background:var(--dsw-alias-bg-layer-2,#eef0f2);color:var(--dsw-alias-label-secondary,#6b7280);
}
.bs-preview__filename{font-weight:600;font-size:14px;word-break:break-all;}
.bs-preview__meta{font-size:12px;color:var(--dsw-alias-label-secondary,#6b7280);}
.bs-preview__note{font-size:12px;color:var(--dsw-alias-label-tertiary,#9ca3af);}

@media (max-width: 640px){
  .bs-add-panel{width:calc(100vw - 16px);height:min(376px, calc(100vh - 150px));}
  .bs-add-panel__rail{width:112px;}
  .bs-add-panel__body{padding:14px 12px;}
  .bs-add-panel__hint{display:none;}
}

/* ---------- 输入卡片上方原生附件缩略图：40px 正方形，排满一行再换行 ---------- */
/* 一定要排除添加面板：它的类名也带 _rail / _item 字样，会被下面的 40px 规则误伤。 */
[data-composer-card] [class*="_imageItem"],
[data-composer-card] [class*="_rail"]:not(.bs-add-panel__rail) [class*="_item"]:not(.bs-add-panel__item){
  width:40px;height:40px;
}
[data-composer-card] [class*="_thumbnail"]{
  width:40px !important;height:40px !important;
  border-radius:9px !important;
}
[data-composer-card] [class*="_thumbnail"] img{
  width:100% !important;height:100% !important;object-fit:cover;
}
[data-composer-card] [class*="_rail"]:not(.bs-add-panel__rail){
  flex-wrap:wrap;gap:8px;
  justify-content:center;
  max-width:100%;
  overflow-x:hidden;overflow-y:auto;
}
/* 原生缩略图的 × 缩小一半，降低误触。 */
[data-composer-card] [class*="_rail"]:not(.bs-add-panel__rail) [class*="_remove"]{
  width:10px !important;height:10px !important;
  min-width:10px;min-height:10px;padding:0;
}
[data-composer-card] [class*="_rail"]:not(.bs-add-panel__rail) [class*="_remove"] svg{
  width:8px;height:8px;
}

/* ---------- 缩略图删除确认 popconfirm ---------- */
.bs-popconfirm{
  position:fixed;z-index:50;width:248px;padding:14px 14px 12px;
  background:#fff;border-radius:12px;letter-spacing:0;
  box-shadow:0 4px 12px -8px rgba(17,24,39,.12),0 12px 32px -16px rgba(6,78,59,.28);
  font-family:-apple-system,"PingFang SC","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif;
  animation:bs-popconfirm-in .16s cubic-bezier(.2,.8,.3,1);
}
.bs-popconfirm__title{font-size:13px;font-weight:600;line-height:1.45;color:#111827;letter-spacing:0;}
.bs-popconfirm__desc{margin-top:4px;font-size:12px;line-height:1.6;color:#6b7280;}
.bs-popconfirm__actions{display:flex;justify-content:flex-end;gap:8px;margin-top:12px;}
.bs-popconfirm__btn{
  height:28px;padding:0 12px;border:0;border-radius:8px;
  font:600 12px/1 -apple-system,"PingFang SC","Microsoft YaHei",system-ui,sans-serif;
  cursor:pointer;transition:background .14s ease;
}
.bs-popconfirm__btn--plain{background:#f3f4f6;color:#374151;}
.bs-popconfirm__btn--plain:hover{background:#eceeed;}
.bs-popconfirm__btn--danger{background:#dc2626;color:#fff;}
.bs-popconfirm__btn--danger:hover{background:#b91c1c;}
.bs-popconfirm__btn:focus-visible{outline:2px solid #059669;outline-offset:2px;}
@keyframes bs-popconfirm-in{from{opacity:0;transform:translateY(6px) scale(.985);}to{opacity:1;transform:none;}}
@media (prefers-reduced-motion: reduce){.bs-popconfirm{animation:none;}}

/* ---------- 正文里的胶囊：图片〖-文件名-〗📜 / 文件 📃〖-文件名-〗 / 文件夹 📂〖-文件名-〗 ---------- */
/* source 必须用 DSH 自带的 reference，否则发送时没有 serializer。
   标签同时认 title 和 data-bs-chip-label：后者是运行时把 title 挪过去的结果，
   避免 title 触发浏览器自带的文件名气泡（和悬浮预览重复）。 */
[data-composer-card] span[data-bs-chip-label],
[data-composer-card] span[title^="〖-"][title$="-〗"],
[data-composer-card] span[title^="📃〖-"][title$="-〗"],
[data-composer-card] span[title^="📂〖-"][title$="-〗"],
[data-composer-card] span[title^="💻〖-"][title$="-〗"]{
  position:relative;
  display:inline-flex;align-items:center;vertical-align:baseline;
  margin:0 1px;padding:0 8px;border-radius:999px;
  background:#fff;color:#111827;
  box-shadow:0 1px 2px rgba(15,23,42,.10);
  transition:background .12s ease,box-shadow .14s ease;
}
[data-composer-card] span[data-bs-chip-label^="〖-"],
[data-composer-card] span[title^="〖-"][title$="-〗"]{cursor:pointer;}
[data-composer-card] span[data-bs-chip-label^="〖-"]::before,
[data-composer-card] span[title^="〖-"][title$="-〗"]::before{
  content:"📜";flex:none;
  font-size:inherit;line-height:1;margin-right:-3px;
  font-family:"Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif;
}
[data-composer-card] span[data-bs-chip-label]:hover,
[data-composer-card] span[title^="〖-"][title$="-〗"]:hover,
[data-composer-card] span[title^="📃〖-"][title$="-〗"]:hover,
[data-composer-card] span[title^="📂〖-"][title$="-〗"]:hover,
[data-composer-card] span[title^="💻〖-"][title$="-〗"]:hover{
  background:#eef4ff;box-shadow:0 4px 14px -4px rgba(15,23,42,.28);
}
/* 悬停时用 × 盖住左侧图标，不占额外宽度；点击落在最左 30px 由 JS 接管。 */
[data-composer-card] span[data-bs-chip-label]:hover::after,
[data-composer-card] span[title^="〖-"][title$="-〗"]:hover::after,
[data-composer-card] span[title^="📃〖-"][title$="-〗"]:hover::after,
[data-composer-card] span[title^="📂〖-"][title$="-〗"]:hover::after,
[data-composer-card] span[title^="💻〖-"][title$="-〗"]:hover::after{
  content:"×";position:absolute;left:2px;top:50%;transform:translateY(-50%);
  width:22px;height:20px;display:flex;align-items:center;justify-content:center;
  border-radius:999px;background:#eef4ff;color:#2563eb;font-size:14px;font-weight:600;line-height:1;
  font-family:system-ui,-apple-system,sans-serif;pointer-events:none;
}
[data-composer-card] span[data-bs-chip-label] > [aria-hidden="true"],
[data-composer-card] span[title^="〖-"][title$="-〗"] > [aria-hidden="true"],
[data-composer-card] span[title^="📃〖-"][title$="-〗"] > [aria-hidden="true"],
[data-composer-card] span[title^="📂〖-"][title$="-〗"] > [aria-hidden="true"],
[data-composer-card] span[title^="💻〖-"][title$="-〗"] > [aria-hidden="true"]{
  display:none;
}

/* ---------- 图片胶囊的悬浮预览：幽灵浮窗显示原图，不挡点击 ---------- */
.bs-chip-preview{
  position:fixed;z-index:1200;pointer-events:none;
  padding:6px;border-radius:12px;
  background:var(--dsw-alias-bg-layer-1,#fff);
  border:1px solid var(--dsw-alias-border-l2,rgba(15,23,42,.08));
  box-shadow:0 1px 2px rgba(15,23,42,.06),0 16px 40px -16px rgba(15,23,42,.35);
  animation:bs-chip-preview-in .14s cubic-bezier(.2,.8,.3,1);
}
.bs-chip-preview__image{
  display:block;max-width:260px;max-height:260px;
  border-radius:8px;object-fit:contain;
  background:var(--dsw-alias-bg-layer-2,#f3f4f6);
}
.bs-chip-preview__name{
  max-width:260px;margin-top:6px;padding:0 2px;
  font:11px/1.4 -apple-system,"PingFang SC","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif;
  color:var(--dsw-alias-label-secondary,#6b7280);
  text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
}
.bs-chip-preview--path{
  max-width:min(440px,calc(100vw - 16px));
  padding:10px 12px;
}
.bs-chip-preview__path-head{
  display:flex;align-items:center;gap:6px;
  font:600 12px/1.4 -apple-system,"PingFang SC","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif;
  color:var(--dsw-alias-label-primary,#111827);
}
.bs-chip-preview__path-icon{flex:none;font-size:12px;line-height:1;}
.bs-chip-preview__path-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.bs-chip-preview__crumbs{
  display:flex;flex-wrap:wrap;align-items:center;gap:2px 4px;
  margin-top:7px;
  font:11px/1.5 -apple-system,"PingFang SC","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif;
  color:var(--dsw-alias-label-tertiary,#6b7280);
  word-break:break-all;
}
.bs-chip-preview__crumb{min-width:0;overflow-wrap:anywhere;}
.bs-chip-preview__crumb--current{color:var(--dsw-alias-label-secondary,#374151);font-weight:500;}
.bs-chip-preview__crumb-sep{flex:none;color:var(--dsw-alias-label-caption,#9ca3af);opacity:.8;}
@keyframes bs-chip-preview-in{
  from{opacity:0;transform:translateY(4px) scale(.98);}
  to{opacity:1;transform:none;}
}
@media (prefers-reduced-motion: reduce){.bs-chip-preview{animation:none;}}

/* 聊天文件/文件夹/图片胶囊可点击 */
.bs-sent-file-chip,
.bs-sent-image-chip{cursor:pointer;}
[data-composer-card] [data-composer-chip="reference"]{cursor:pointer;}

/* 打开本地文件/文件夹的结果提示 */
.bs-path-toast{
  position:fixed;left:50%;bottom:28px;transform:translateX(-50%);
  z-index:2147483001;max-width:min(520px,90vw);
  padding:8px 14px;border-radius:999px;
  background:rgba(17,24,39,.92);color:#f9fafb;
  font:12.5px/1.4 -apple-system,"PingFang SC","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif;
  box-shadow:0 10px 30px -12px rgba(0,0,0,.5);
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
  pointer-events:none;animation:bs-path-toast-in .14s ease-out;
}
.bs-path-toast[data-tone="error"]{background:rgba(153,27,27,.94);}
@keyframes bs-path-toast-in{from{opacity:0;transform:translate(-50%,4px);}to{opacity:1;transform:translateX(-50%);}}
@media (prefers-reduced-motion: reduce){.bs-path-toast{animation:none;}}

/* 输入区的文本光标改成品牌蓝：系统白色 I-beam 落在白色浮层/白底上会像“消失”。 */
[data-composer-card] [contenteditable="true"]{
  cursor:url("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAYCAYAAADzoH0MAAAAO0lEQVR4nGNgGPKAEZugb/a//+him6cyYVWLF2AzCB0wEVIwagBhwESEmlEDCAAmQgpGDRjoAoVhSAAAUZoK1vxXVUsAAAAASUVORK5CYII=") 7 12,text;
}

/* ---------- 聊天记录里的 @绝对路径 / 图片胶囊：显示成胶囊（只改显示） ---------- */
.bs-sent-file-chip,
.bs-sent-image-chip{
  display:inline-flex;align-items:center;vertical-align:baseline;
  max-width:100%;padding:0 7px;border-radius:999px;
  background:rgba(255,255,255,.78);color:#111827;
  box-shadow:0 1px 2px rgba(15,23,42,.08);
  font-size:inherit;line-height:1.5;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
  transition:background .12s ease,box-shadow .14s ease;
}
.bs-sent-file-chip:hover,
.bs-sent-image-chip:hover{
  background:#eef4ff;
  box-shadow:0 4px 14px -4px rgba(15,23,42,.18);
}

/* ---------- 输入卡片：圆角跟发送键统一 ---------- */
[data-composer-card][data-bs-send]{
  border-radius:8px !important;
}
/* 右侧模型和发送键之间原生留得比左侧宽，收紧到和「+ / 权限」一致。 */
[data-composer-card][data-bs-send] [class*="_trailing"]{
  gap:4px !important;
}

/* ---------- 聊天区助手消息：QQ 皮肤那种白底气泡，只在本模式生效 ---------- */
/* 聊天画布垫一层浅灰，白气泡才有边界；qq-skin 的观感就是这么来的。 */
[data-bs-chat] [data-conversation-scroll],
[data-bs-chat-scroll]{
  background:#f7f9fb;
}
body[data-ds-dark-theme] [data-bs-chat] [data-conversation-scroll],
body[data-ds-dark-theme] [data-bs-chat-scroll]{
  /* 深色下不要给聊天画布垫不透明底色：桌面版配合壁纸引擎时它会变成一块默认深蓝。 */
  background:transparent;
}
[data-bs-chat] [data-chat-flow-kind="assistant-step"] > [data-slot] > [class$="_root"]{
  box-sizing:border-box;
  max-width:100%;
  padding:12px 20px 12px 16px;
  border-radius:16px 16px 16px 6px;
  background:var(--dsw-alias-bg-layer-1,#fff);
  border:1px solid rgba(15,23,42,.14);
  box-shadow:0 2px 8px -6px rgba(15,23,42,.35);
}
body[data-ds-dark-theme] [data-bs-chat] [data-chat-flow-kind="assistant-step"] > [data-slot] > [class$="_root"]{
  border-color:rgba(255,255,255,.14);
}
/* Markdown 表格不换行、不撑破气泡：表格自己横向滚动，滑条在表格下方。 */
[data-bs-chat] [data-chat-flow-kind="assistant-step"] > [data-slot] > [class$="_root"]{
  overflow-x:clip;
}
/* DSH 原生就有 _tableScroll_ 横向滚动容器；覆盖它的 full-bleed 负边距，
   让表格回到气泡内容区，右侧留白由气泡 padding 统一负责。 */
[data-bs-chat] [data-chat-flow-kind="assistant-step"] [class*="_tableScroll_"]{
  box-sizing:border-box !important;
  width:100% !important;
  max-width:100% !important;
  margin-left:0 !important;
  margin-right:0 !important;
  padding-left:0 !important;
  padding-right:0 !important;
  padding-bottom:6px !important;
  overflow-x:auto !important;
}
[data-bs-chat] [data-chat-flow-kind="assistant-step"] [class*="_tableScroll_"]:hover{
  padding-bottom:6px !important;
}
[data-bs-chat] [data-chat-flow-kind="assistant-step"] [class*="_tableScroll_"] > table{
  box-sizing:border-box;
  display:table !important;
  width:max-content !important;
  min-width:100%;
  max-width:none !important;
  margin:0 !important;
  table-layout:auto !important;
  border-collapse:collapse;
}
[data-bs-chat] [data-chat-flow-kind="assistant-step"] [class*="_tableScroll_"] th,
[data-bs-chat] [data-chat-flow-kind="assistant-step"] [class*="_tableScroll_"] td{
  white-space:nowrap !important;
  word-break:normal !important;
  overflow-wrap:normal !important;
}
/* 带行内代码的单元格（例子、路径）允许换行，否则会横向压到下一列。 */
[data-bs-chat] [data-chat-flow-kind="assistant-step"] [class*="_tableScroll_"] th:has(code),
[data-bs-chat] [data-chat-flow-kind="assistant-step"] [class*="_tableScroll_"] td:has(code){
  white-space:normal !important;
  word-break:break-word !important;
  overflow-wrap:anywhere !important;
}
[data-bs-chat] [data-chat-flow-kind="assistant-step"] [class*="_tableScroll_"] th:has(code) code,
[data-bs-chat] [data-chat-flow-kind="assistant-step"] [class*="_tableScroll_"] td:has(code) code{
  white-space:normal !important;
  word-break:break-word !important;
  overflow-wrap:anywhere !important;
}
[data-bs-chat] [data-chat-flow-kind="assistant-step"] [class*="_tableScroll_"]::-webkit-scrollbar{
  height:8px;
}
[data-bs-chat] [data-chat-flow-kind="assistant-step"] [class*="_tableScroll_"]::-webkit-scrollbar-thumb{
  background:rgba(100,116,139,.35);
  border-radius:999px;
}
body[data-ds-dark-theme] [data-bs-chat] [data-chat-flow-kind="assistant-step"] [class*="_tableScroll_"]::-webkit-scrollbar-thumb{
  background:rgba(148,163,184,.4);
}
/* 行内代码底色调深一点：原生 #fafafa 在白卡上几乎看不见，对齐 qq-skin 的 #eef1f5。 */
[data-bs-chat] [data-chat-flow-kind="assistant-step"]{
  --dsw-alias-markdown-inline-code:#eef1f5;
}
[data-bs-chat] [data-chat-flow-kind="assistant-step"] :not(pre) > code{
  background:#eef1f5;
}
body[data-ds-dark-theme] [data-bs-chat] [data-chat-flow-kind="assistant-step"]{
  --dsw-alias-markdown-inline-code:#2a2f38;
}
body[data-ds-dark-theme] [data-bs-chat] [data-chat-flow-kind="assistant-step"] :not(pre) > code{
  background:#2a2f38;
}
/* 助手行内代码里的文件名：套成可点的文件卡片，点开右侧栏。 */
[data-bs-chat] [data-chat-flow-kind="assistant-step"] :is(code, a).bs-ai-file-chip{
  display:inline-flex;align-items:center;gap:3px;
  max-width:100%;padding:0 7px;border-radius:999px;
  background:#eef1f5;color:#0f172a !important;cursor:pointer;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
  vertical-align:baseline;outline:none;
  text-decoration:none !important;border-bottom:0 !important;
}
[data-bs-chat] [data-chat-flow-kind="assistant-step"] :is(code, a).bs-ai-file-chip *,
[data-bs-chat] [data-chat-flow-kind="assistant-step"] :is(code, a).bs-ai-file-chip:hover *{
  text-decoration:none !important;border-bottom:0 !important;color:inherit !important;
}
[data-bs-chat] [data-chat-flow-kind="assistant-step"] :is(code, a).bs-ai-file-chip::before{
  content:"📃";flex:none;font-size:11px;line-height:1;
}
[data-bs-chat] [data-chat-flow-kind="assistant-step"] :is(code, a).bs-ai-file-chip[data-bs-ai-kind="folder"]::before{
  content:"📂";
}
[data-bs-chat] [data-chat-flow-kind="assistant-step"] :is(code, a).bs-ai-file-chip[data-bs-ai-kind="executable"]::before{
  content:"💻";
}
[data-bs-chat] [data-chat-flow-kind="assistant-step"] :is(code, a).bs-ai-file-chip:hover{
  background:#e3e8ef;
}
[data-bs-chat] [data-chat-flow-kind="assistant-step"] :is(code, a).bs-ai-file-chip:hover,
[data-bs-chat] [data-chat-flow-kind="assistant-step"] :is(code, a).bs-ai-file-chip:hover *{
  color:#2563eb !important;
}
[data-bs-chat] [data-chat-flow-kind="assistant-step"] :is(code, a).bs-ai-file-chip:focus-visible{
  box-shadow:0 0 0 2px rgba(37,99,235,.35);
}
body[data-ds-dark-theme] [data-bs-chat] [data-chat-flow-kind="assistant-step"] :is(code, a).bs-ai-file-chip{
  background:#2a2f38;color:#e5e7eb !important;
}
body[data-ds-dark-theme] [data-bs-chat] [data-chat-flow-kind="assistant-step"] :is(code, a).bs-ai-file-chip:hover{
  background:#333a45;
}
body[data-ds-dark-theme] [data-bs-chat] [data-chat-flow-kind="assistant-step"] :is(code, a).bs-ai-file-chip:hover,
body[data-ds-dark-theme] [data-bs-chat] [data-chat-flow-kind="assistant-step"] :is(code, a).bs-ai-file-chip:hover *{
  color:#93c5fd !important;
}
/* 助手卡片里的图片：静息 1px 细边，悬停再出投影和浅底，白底截图也能看出边界。 */
[data-bs-chat] [data-chat-flow-kind="assistant-step"] > [data-slot] > [class$="_root"] img{
  box-sizing:border-box;
  max-width:100%;
  height:auto;
  padding:3px;
  border-radius:10px;
  background:#f7f9fb;
  transition:box-shadow .15s ease,background .15s ease;
}
[data-bs-chat] [data-chat-flow-kind="assistant-step"] > [data-slot] > [class$="_root"] img:hover{
  background:#eef1f5;
  box-shadow:0 8px 22px -14px rgba(15,23,42,.45);
}
body[data-ds-dark-theme] [data-bs-chat] [data-chat-flow-kind="assistant-step"] > [data-slot] > [class$="_root"] img{
  background:#242830;
}
body[data-ds-dark-theme] [data-bs-chat] [data-chat-flow-kind="assistant-step"] > [data-slot] > [class$="_root"] img:hover{
  background:#2c313a;
  box-shadow:0 8px 22px -14px rgba(0,0,0,.7);
}
/* 发出的图片：不管一张还是多张，统一 64px 方块，和 3px 灰边距/悬停投影一致。 */
[data-bs-chat] [data-message-attachments] [data-variant]{
  box-sizing:border-box;
  width:64px !important;
  min-width:64px !important;
  height:64px !important;
  min-height:64px !important;
  padding:3px;
  border:0;
  border-radius:10px;
  background:#f7f9fb;
  box-shadow:none;
  overflow:hidden;
  cursor:pointer !important;
  transition:background .15s ease,box-shadow .15s ease;
}
[data-bs-chat] [data-message-attachments] [data-variant]:hover{
  background:#eef1f5;
  box-shadow:0 8px 22px -14px rgba(15,23,42,.45);
}
[data-bs-chat] [data-message-attachments] [data-variant] img{
  display:block;
  width:100%;
  height:100%;
  object-fit:cover;
  border-radius:7px;
  cursor:pointer !important;
}
body[data-ds-dark-theme] [data-bs-chat] [data-message-attachments] [data-variant]{
  background:#242830;
}
body[data-ds-dark-theme] [data-bs-chat] [data-message-attachments] [data-variant]:hover{
  background:#2c313a;
  box-shadow:0 8px 22px -14px rgba(0,0,0,.7);
}

/* ---------- 发送键：和整排同高的小胶囊 + 右侧选项箭头 ---------- */
[data-composer-card][data-bs-send] button[class*="_primary"][data-bs-send-main],
[data-composer-card][data-bs-send] button[class*="_primary"][data-bs-send-partner]{
  box-sizing:border-box;
  width:auto;height:28px;
  transform:none;
  border-radius:8px;
  padding:0 12px;
  display:inline-flex;align-items:center;justify-content:center;
  flex:none;
  font:500 13px/1 -apple-system,"PingFang SC","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif;
  letter-spacing:0;white-space:nowrap;
}
[data-composer-card][data-bs-send] button[class*="_primary"][data-bs-send-main]{
  position:relative;
  min-width:76px;
  padding:0;
  display:grid;
  grid-template-columns:minmax(0,1fr) 28px;
  align-items:center;
}
[data-composer-card][data-bs-send] button[class*="_primary"][data-bs-send-partner]{
  min-width:0;
  padding:0 12px;
}
[data-composer-card][data-bs-send] button[class*="_primary"][data-bs-send-main] > svg,
[data-composer-card][data-bs-send] button[class*="_primary"][data-bs-send-partner] > svg{
  display:none;
}
[data-composer-card][data-bs-send] button[class*="_primary"][data-bs-send-main]::before,
[data-composer-card][data-bs-send] button[class*="_primary"][data-bs-send-partner]::before{
  content:attr(data-bs-send-label);
  display:block;line-height:1;
}
[data-composer-card][data-bs-send] button[class*="_primary"][data-bs-send-main]::before{
  grid-column:1;
  justify-self:center;
}
/* 发送中：不转圈，换成会呼吸的「稍等」。 */
[data-composer-card][data-bs-send] button[class*="_primary"][data-bs-send-main][data-bs-send-kind="sending"]::before{
  animation:bs-send-wait 1.7s ease-in-out infinite;
}
@keyframes bs-send-wait{
  0%,100%{opacity:1;}
  50%{opacity:.4;}
}
[data-composer-card][data-bs-send] button[class*="_primary"][data-bs-send-main]::after{
  content:"";
  position:absolute;top:7px;right:0;
  width:28px;height:14px;
  border-left:1px solid rgba(255,255,255,.38);
  background:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12' fill='none'%3E%3Cpath d='M3 4.5L6 7.5L9 4.5' stroke='%23ffffff' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") center/12px 12px no-repeat;
  opacity:.92;pointer-events:none;
}
[data-composer-card][data-bs-send] button[class*="_primary"][data-bs-send-main][data-bs-send-open="true"]::after{
  background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12' fill='none'%3E%3Cpath d='M3 7.5L6 4.5L9 7.5' stroke='%23ffffff' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
}
/* 透明热区盖住箭头那 28px，原生按钮自己的 :hover 就照不到这里了，补一个同色 hover。 */
[data-composer-card][data-bs-send] button[class*="_primary"][data-bs-send-main][data-bs-send-hover="true"]:not(:disabled){
  background:var(--dsw-alias-button-info-hover,#4d8dff);
}
[data-composer-card][data-bs-send] button[class*="_primary"][data-bs-send-dup="true"]{
  display:none !important;
}

.bs-send-chevron-hit{
  position:fixed;z-index:1050;margin:0;padding:0;border:0;
  background:transparent;cursor:pointer;pointer-events:auto;
  -webkit-appearance:none;appearance:none;
}
.bs-send-chevron-hit:focus,
.bs-send-chevron-hit:focus-visible{outline:none;}

/* ---------- Enter / Ctrl+Enter 选项浮窗 ---------- */
.bs-send-menu{
  box-sizing:border-box;
  position:fixed;z-index:1400;
  min-width:228px;max-width:calc(100vw - 16px);
  padding:6px;
  border-radius:12px;
  background:var(--dsw-alias-bg-layer-1,#fff);
  border:1px solid var(--dsw-alias-border-l2,rgba(15,23,42,.08));
  box-shadow:0 2px 6px rgba(15,23,42,.06),0 16px 36px -18px rgba(15,23,42,.3);
  color:var(--dsw-alias-label-primary,#111827);
  font:13px/1.4 -apple-system,"PingFang SC","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif;
  animation:bs-send-menu-in .13s cubic-bezier(.2,.8,.3,1);
  transform-origin:bottom right;
}
.bs-send-menu[data-side="bottom"]{transform-origin:top right;}
.bs-send-menu[data-scheme="dark"]{
  background:#2a2a2a;border-color:rgba(255,255,255,.08);color:#e5e7eb;
  box-shadow:0 2px 6px rgba(0,0,0,.45),0 16px 36px -18px rgba(0,0,0,.7);
}
.bs-send-menu,.bs-send-menu *{box-sizing:border-box;}
.bs-send-menu__item{
  display:flex;align-items:center;gap:8px;
  width:100%;height:34px;padding:0 10px;
  border:0;border-radius:8px;background:transparent;
  color:inherit;font:inherit;text-align:left;cursor:pointer;
  white-space:nowrap;
  transition:background .12s ease;
}
.bs-send-menu__item:hover{background:#eef4ff;}
.bs-send-menu[data-scheme="dark"] .bs-send-menu__item:hover{background:rgba(59,130,246,.16);}
.bs-send-menu__item:focus-visible{outline:2px solid #3b82f6;outline-offset:-2px;}
.bs-send-menu__check{
  flex:none;width:16px;height:16px;
  display:inline-flex;align-items:center;justify-content:center;
  color:inherit;
}
.bs-send-menu[data-scheme="dark"] .bs-send-menu__check{color:#e5e7eb;}
.bs-send-menu__text{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;}
@keyframes bs-send-menu-in{
  from{opacity:0;transform:translateY(4px) scale(.985);}
  to{opacity:1;transform:none;}
}
@media (prefers-reduced-motion: reduce){
  .bs-send-menu{animation:none;}
  [data-composer-card][data-bs-send] button[class*="_primary"][data-bs-send-main][data-bs-send-kind="sending"]::before{
    animation:none;opacity:1;
  }
}
`

    /* ------------------------------------------------------------------ */
    /* 接口                                                               */
    /* ------------------------------------------------------------------ */

    async function call(path, body) {
      const options = body === undefined
        ? { headers: { accept: 'application/json' } }
        : {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify(body),
          }

      let response
      try {
        response = await fetch(API + path, options)
      } catch (error) {
        throw new Error(`连不上 Host 面板接口（${error && error.message ? error.message : error}）`)
      }

      let data = null
      try {
        data = await response.json()
      } catch {
        data = null
      }

      if (!response.ok || !data || data.ok === false) {
        const message = (data && data.error) || `请求失败（HTTP ${response.status}）`
        const error = new Error(message)
        // 'missing' 这类 code 要留到调用方：面板据此把按钮退回正确的状态。
        if (data && typeof data.code === 'string') error.code = data.code
        throw error
      }
      return data
    }

    /* ------------------------------------------------------------------ */
    /* 「文件」区的小工具                                                  */
    /* ------------------------------------------------------------------ */

    /** 拖链接进来时只按后缀判断要不要收，免得把整页存成附件。 */
    const URL_EXT = /\.(png|jpe?g|gif|webp|svg|bmp|pdf|zip|mp4|mov|docx?|xlsx?|pptx?|txt|md|csv|json)$/i
    const pad2 = value => String(value).padStart(2, '0')

    /** 剪贴板里的图都叫 image.png / blob，重命名成「截图-日期-时间.png」。 */

    /** 浏览器直读/直传的硬上限；base64 会膨胀约 1/3，留出 Host 48MB 请求体的余量。 */
    const MAX_INLINE_READ_BYTES = 32 * 1024 * 1024
    const MAX_FILES_PER_BATCH = 10

    function readAsBase64(file) {
      if (file && typeof file.size === 'number' && file.size > MAX_INLINE_READ_BYTES) {
        return Promise.reject(new Error(`文件太大（${fileSize(file.size)}），不能用浏览器直读；请用系统文件选择或拖入，让它走磁盘路径。`))
      }
      return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => {
          const result = typeof reader.result === 'string' ? reader.result : ''
          const comma = result.indexOf(',')
          resolve(comma === -1 ? '' : result.slice(comma + 1))
        }
        reader.onerror = () => reject(new Error('读不了这个文件'))
        reader.readAsDataURL(file)
      })
    }

    /** 从拖放里挑「该收的」地址：img 一律收，a 与纯文本要过后缀白名单。 */
    function urlsFromTransfer(transfer) {
      const urls = []
      const push = (value) => {
        if (value && urls.indexOf(value) === -1) urls.push(value)
      }
      try {
        const html = transfer.getData('text/html')
        if (html !== '') {
          const doc = new DOMParser().parseFromString(html, 'text/html')
          for (const image of doc.querySelectorAll('img[src]')) {
            const src = image.getAttribute('src') || ''
            if (/^https?:/i.test(src)) push(src)
          }
          for (const link of doc.querySelectorAll('a[href]')) {
            const href = link.getAttribute('href') || ''
            if (/^https?:/i.test(href) && URL_EXT.test(href)) push(href)
          }
        }
      } catch {
        /* 拿不到就换下一条路 */
      }
      try {
        for (const line of (transfer.getData('text/uri-list') || '').split(/\r?\n/)) {
          const value = line.trim()
          if (/^https?:/i.test(value) && URL_EXT.test(value)) push(value)
        }
      } catch {
        /* 同上 */
      }
      try {
        const plain = (transfer.getData('text/plain') || '').trim()
        if (/^https?:\/\/\S+$/i.test(plain) && URL_EXT.test(plain)) push(plain)
      } catch {
        /* 同上 */
      }
      return urls
    }

    function humanSize(bytes) {
      const value = Number(bytes) || 0
      if (value < 1024) return `${value} B`
      if (value < 1024 * 1024) return `${(value / 1024).toFixed(0)} KB`
      return `${(value / 1024 / 1024).toFixed(1)} MB`
    }

    function computerFileIcon(name) {
      const ext = String(name || '').split('.').pop().toLowerCase()
      if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico'].includes(ext)) return '📜'
      if (['mp3', 'wav', 'flac', 'm4a', 'ogg', 'aac'].includes(ext)) return '🎵'
      if (['mp4', 'mkv', 'avi', 'mov', 'webm', 'wmv'].includes(ext)) return '🎬'
      if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return '📦'
      if (['js', 'ts', 'tsx', 'jsx', 'json', 'css', 'html', 'py', 'ps1', 'sh', 'md', 'txt'].includes(ext)) return '📃'
      if (['exe', 'msi', 'bat', 'cmd', 'ps1'].includes(ext)) return '💻'
      return '📄'
    }

    function computerPreviewKind(name) {
      const ext = String(name || '').split('.').pop().toLowerCase()
      if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico'].includes(ext)) return 'image'
      if (ext === 'pdf') return 'pdf'
      if (['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx'].includes(ext)) return 'office'
      if (['mp3', 'wav', 'flac', 'm4a', 'ogg', 'aac'].includes(ext)) return 'audio'
      if (['mp4', 'webm', 'mov', 'mkv', 'avi', 'wmv'].includes(ext)) return 'video'
      if (['txt', 'md', 'markdown', 'json', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'css', 'scss',
        'html', 'htm', 'py', 'rs', 'go', 'java', 'c', 'cpp', 'h', 'hpp', 'cs', 'php', 'rb',
        'sh', 'ps1', 'yml', 'yaml', 'toml', 'xml', 'sql', 'csv', 'log', 'ini', 'conf'].includes(ext)) return 'text'
      return 'other'
    }

    function computerRawUrl(path) {
      return `${API}/fs/raw?path=${encodeURIComponent(path)}`
    }

    /** 路径拆成「此电脑 > D: > 目录 > 子目录」；每段都带可跳转的绝对路径。 */
    function computerCrumbs(path) {
      const text = String(path || '')
      const crumbs = [{ label: '此电脑', path: '' }]
      if (text === '') return crumbs
      const normalized = text.replace(/\//g, '\\')
      const drive = /^([A-Za-z]:)(\\)?/.exec(normalized)
      if (drive) {
        let current = `${drive[1]}\\`
        crumbs.push({ label: drive[1], path: current })
        const rest = normalized.slice(drive[0].length)
        for (const part of rest.split('\\').filter(Boolean)) {
          current = current.endsWith('\\') ? `${current}${part}` : `${current}\\${part}`
          crumbs.push({ label: part, path: current })
        }
        return crumbs
      }
      const parts = normalized.split('\\').filter(Boolean)
      let current = ''
      for (const part of parts) {
        current = current === '' ? part : `${current}\\${part}`
        crumbs.push({ label: part, path: current })
      }
      return crumbs
    }

    function pathInsideCwd(cwd, path) {
      const root = normalizeFsPath(cwd)
      const target = normalizeFsPath(path)
      return root !== '' && (target === root || target.startsWith(`${root}/`))
    }

    function openLocalFileTab(sessionId, path) {
      if (!sidebarBridge || typeof sidebarBridge.openResourceIn !== 'function') {
        showPathToast('右侧栏还没准备好', 'error')
        return false
      }
      try {
        sidebarBridge.openResourceIn(
          sessionId,
          `${LOCAL_FILE_PREFIX}${encodeURIComponent(path)}`,
          { destination: 'sidebar' },
        )
        return true
      } catch {
        showPathToast('打不开这个本地文件页', 'error')
        return false
      }
    }

    function localFilePathOf(address) {
      const text = String(address || '')
      if (!text.startsWith(LOCAL_FILE_PREFIX)) return ''
      try {
        return decodeURIComponent(text.slice(LOCAL_FILE_PREFIX.length))
      } catch {
        return ''
      }
    }

    function localFileFolderOf(path) {
      const text = String(path || '')
      const cut = Math.max(text.lastIndexOf('\\'), text.lastIndexOf('/'))
      if (cut < 0) return ''
      if (cut === 2 && /^[A-Za-z]:/.test(text)) return text.slice(0, 3)
      return text.slice(0, cut)
    }

    function LocalFilePage({ useTabInfo }) {
      const info = typeof useTabInfo === 'function' ? useTabInfo() : null
      const address = info && info.tab
        ? (info.tab.navigation && info.tab.navigation.address) || info.tab.contentId || ''
        : ''
      const path = localFilePathOf(address)
      const sessionId = activeSessionId()
      const inside = pathInsideCwd(sessionCwdOf(sessionId), path)
      const [busy, setBusy] = useState('')
      const kind = computerPreviewKind(baseNameOf(path))
      const raw = path === '' ? '' : computerRawUrl(path)
      const folder = localFileFolderOf(path)
      const run = async action => {
        if (path === '' || busy !== '') return
        setBusy(action)
        try {
          await openLocalPath(action === 'folder' ? folder : path, sessionId, action === 'folder')
        } finally {
          setBusy('')
        }
      }
      return h('div', { className: 'bs-local-file' },
        h('div', { className: 'bs-local-file__top' },
          h('div', { className: 'bs-local-file__path', title: path }, path || '本地文件'),
          h('div', { className: 'bs-local-file__top-actions' },
            h('button', {
              type: 'button',
              className: 'bs-local-file__icon-button',
              title: '本地打开',
              'aria-label': '本地打开',
              disabled: path === '' || busy !== '',
              onClick: () => { void run('open') },
            },
              h('span', { 'aria-hidden': true }, path === '' ? '🗂️' : computerFileIcon(baseNameOf(path))),
            ),
            h('button', {
              type: 'button',
              className: 'bs-local-file__icon-button',
              title: '打开所在文件夹',
              'aria-label': '打开所在文件夹',
              disabled: folder === '' || busy !== '',
              onClick: () => { void run('folder') },
            },
              h('span', { 'aria-hidden': true }, '📂'),
            ),
          ),
        ),
        kind === 'image' && raw !== ''
          ? h('div', { className: 'bs-local-file__preview' },
              h('img', { className: 'bs-local-file__preview-image', src: raw, alt: '' }))
          : (kind === 'pdf' || kind === 'text') && raw !== ''
            ? h('div', { className: 'bs-local-file__preview' },
                h('iframe', { className: 'bs-local-file__preview-frame', src: raw, title: baseNameOf(path) }))
            : kind === 'audio' && raw !== ''
              ? h('div', { className: 'bs-local-file__preview' },
                  h('audio', { className: 'bs-local-file__preview-media', src: raw, controls: true }))
              : kind === 'video' && raw !== ''
                ? h('div', { className: 'bs-local-file__preview' },
                    h('video', { className: 'bs-local-file__preview-media', src: raw, controls: true }))
                : h('div', { className: 'bs-local-file__center' },
                    h('div', { className: 'bs-local-file__icon' },
                      path === '' ? '🗂' : computerFileIcon(baseNameOf(path))),
                    h('div', { className: 'bs-local-file__message' },
                      inside ? '该格式文件暂时无法预览' : '非工作区文件暂无法内部打开'),
                    h('div', { className: 'bs-local-file__actions' },
                      h('button', {
                        type: 'button',
                        className: 'bs-local-file__button',
                        disabled: path === '' || busy !== '',
                        onClick: () => { void run('open') },
                      },
                        h('span', { className: 'bs-local-file__button-icon', 'aria-hidden': true },
                          path === '' ? '🗂️' : computerFileIcon(baseNameOf(path))),
                        busy === 'open' ? '正在打开…' : '本地打开',
                      ),
                      h('button', {
                        type: 'button',
                        className: 'bs-local-file__button',
                        disabled: folder === '' || busy !== '',
                        onClick: () => { void run('folder') },
                      },
                        h('span', { className: 'bs-local-file__button-icon', 'aria-hidden': true }, '📂'),
                        busy === 'folder' ? '正在打开…' : '打开所在文件夹',
                      ),
                    ),
                  ),
      )
    }

    function LocalFileTitle({ useTabInfo }) {
      const info = typeof useTabInfo === 'function' ? useTabInfo() : null
      const address = info && info.tab
        ? (info.tab.navigation && info.tab.navigation.address) || info.tab.contentId || ''
        : ''
      const path = localFilePathOf(address)
      return h('span', { className: 'bs-local-file-title' },
        h('span', { 'aria-hidden': true }, path === '' ? '🗂' : computerFileIcon(baseNameOf(path))),
        h('span', null, path === '' ? '本地文件' : baseNameOf(path)))
    }

    const localFileTabDefinition = {
      id: LOCAL_FILE_TAB_ID,
      kind: LOCAL_FILE_KIND,
      patterns: [`${LOCAL_FILE_PREFIX}**`],
      priority: 'extension',
      canOpen: address => String(address || '').startsWith(LOCAL_FILE_PREFIX),
      title: address => {
        const path = localFilePathOf(address)
        return path === '' ? '本地文件' : baseNameOf(path)
      },
    }

    /** 侧栏没有 inputActions，从 conversation.input 拿当前输入框的 actions。 */
    function composerActionsFor(sessionId) {
      try {
        const sessions = composerBridge.sessions
        const conversation = composerBridge.conversation
        if (!sessions || !conversation || !conversation.input || typeof conversation.input.for !== 'function') {
          return null
        }
        const actx = sessions.scope(sessionId)
        const shell = actx ? conversation.input.for(actx) : null
        const actions = shell && shell.actions
        if (actions && typeof actions.captureInsertion === 'function') return actions
      } catch {
        /* 输入框还没挂上 */
      }
      return null
    }

    async function addEntryToComposer(entry) {
      const sessionId = activeSessionId()
      if (sessionId === '') {
        showPathToast('找不到会话，没法加入对话框', 'error')
        return
      }
      const actions = composerActionsFor(sessionId)
      if (actions === null) {
        showPathToast('输入框还没准备好，先点一下输入框再试', 'error')
        return
      }
      const isFolder = entry.type === 'directory'
      let path = entry.path
      let name = entry.name
      if (!isFolder && !pathInsideCwd(sessionCwdOf(sessionId), entry.path)) {
        try {
          const saved = await copyPathToLibrary(sessionId, entry.path, entry.name)
          if (saved) {
            path = saved.path
            name = saved.name || name
          }
        } catch {
          /* 复制失败就按原路径插入 */
        }
      }
      const inserted = insertFileCard(sessionId, actions, name, path, isFolder)
      showPathToast(inserted ? '已加入对话框' : '没插进去，先点一下输入框再试', inserted ? 'ok' : 'error')
    }

    function ComputerGuideIcon() {
      return h('img', {
        src: COMPUTER_DRIVE_ICON,
        alt: '',
        width: 18,
        height: 18,
        draggable: false,
        style: { display: 'block', width: 18, height: 18, objectFit: 'contain' },
      })
    }

    function ComputerTitle() {
      return h('span', { className: 'bs-computer-tab-title' },
        h('img', { src: COMPUTER_DRIVE_ICON, alt: '', width: 16, height: 16, draggable: false }),
        h('span', null, '这台电脑'))
    }

    function ComputerExplorer() {
      const sessionId = activeSessionId()
      const initialPath = computerPathBySession.get(sessionId) || ''
      const initialPathRef = useRef(initialPath)
      const [path, setPath] = useState(initialPath)
      const [drives, setDrives] = useState([])
      const [entries, setEntries] = useState([])
      const [parent, setParent] = useState(null)
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState('')
      const [preview, setPreview] = useState(null)
      const [previewText, setPreviewText] = useState('')
      const [previewLoading, setPreviewLoading] = useState(false)
      const [previewError, setPreviewError] = useState('')
      const [history, setHistory] = useState(() => computerHistoryBySession.get(sessionId) || [])
      const [menu, setMenu] = useState(null)

      const load = useCallback(async next => {
        setPreview(null)
        setPreviewText('')
        setPreviewError('')
        setLoading(true)
        setError('')
        try {
          if (!next) {
            const result = await call('/fs/drives')
            setDrives(Array.isArray(result.drives) ? result.drives : [])
            setEntries([])
            setPath('')
            setParent(null)
            computerPathBySession.set(sessionId, '')
            return
          }
          const result = await call(`/fs/list?path=${encodeURIComponent(next)}`)
          const resolved = typeof result.path === 'string' ? result.path : next
          setEntries(Array.isArray(result.entries) ? result.entries : [])
          setPath(resolved)
          setParent(typeof result.parent === 'string' ? result.parent : null)
          computerPathBySession.set(sessionId, resolved)
        } catch (err) {
          setError(err && err.message ? err.message : String(err))
          setEntries([])
        } finally {
          setLoading(false)
        }
      }, [sessionId])

      useEffect(() => {
        void load(initialPathRef.current)
      }, [load])

      useEffect(() => {
        computerHistoryBySession.set(sessionId, history)
      }, [history, sessionId])

      useEffect(() => {
        if (menu === null) return undefined
        const close = () => setMenu(null)
        window.addEventListener('mousedown', close)
        window.addEventListener('keydown', close)
        return () => {
          window.removeEventListener('mousedown', close)
          window.removeEventListener('keydown', close)
        }
      }, [menu])

      const go = useCallback((next, remember = true) => {
        if (remember && next !== path) setHistory(entries => [...entries, path])
        void load(next)
      }, [path, load])

      const goBack = useCallback(() => {
        if (history.length === 0) return
        const previous = history[history.length - 1]
        setHistory(entries => entries.slice(0, -1))
        void load(previous)
      }, [history, load])

      const openFile = entry => {
        const sid = sessionId || activeSessionId()
        if (sid === '') {
          showPathToast('找不到会话，没法打开', 'error')
          return
        }
        // 能预览的类型统一交给原生文档页（工作区外也可以）；
        // 只有原生预览不了的格式才走自己的「本地文件」小节。
        if (computerPreviewKind(entry.name) !== 'other') {
          const opened = openInSidebar(sid, entry.path, false)
          if (opened) {
            showPathToast('已在右侧栏打开', 'ok')
          } else {
            // 原生预览接不上时也留在侧栏里，绝不偷偷交给系统外部软件。
            openLocalFileTab(sid, entry.path)
          }
          return
        }
        openLocalFileTab(sid, entry.path)
      }

      const row = (item, kind) => {
        const directory = kind === 'directory'
        const drive = kind === 'drive' || kind === 'home'
        const icon = drive
          ? h('img', {
              className: 'bs-computer__row-icon',
              src: kind === 'home' ? COMPUTER_DRIVE_ICON : COMPUTER_USB_ICON,
              alt: '',
              draggable: false,
            })
          : h('span', { className: 'bs-computer__glyph' }, directory ? '📁' : computerFileIcon(item.name))
        const meta = drive ? (item.path || '') : directory ? '文件夹' : humanSize(item.size)
        return h('div', {
          key: `${kind}:${item.path}`,
          className: 'bs-computer__row',
          title: item.path,
          role: 'button',
          tabIndex: 0,
          onContextMenu: event => {
            event.preventDefault()
            event.stopPropagation()
            if (drive) return
            setMenu({
              x: Math.min(event.clientX, window.innerWidth - 190),
              y: Math.min(event.clientY, window.innerHeight - 150),
              item,
              kind,
            })
          },
          onClick: () => {
            if (drive || directory) {
              go(item.path)
            } else {
              openFile(item)
            }
          },
          onKeyDown: event => {
            if (event.key !== 'Enter' && event.key !== ' ') return
            event.preventDefault()
            if (drive || directory) {
              go(item.path)
            } else {
              openFile(item)
            }
          },
        },
          h('span', { className: 'bs-computer__icon' }, icon),
          h('span', { className: 'bs-computer__name' }, item.name),
          h('span', { className: 'bs-computer__meta' }, meta),
        )
      }

      const atRoot = path === ''
      const crumbs = computerCrumbs(path)

      return h('div', { className: 'bs-computer' },
        h('div', { className: 'bs-computer__top' },
          h('div', { className: 'bs-computer__crumbs' },
            crumbs.map((crumb, index) => h('span', { className: 'bs-computer__crumb-wrap', key: `${crumb.path}:${index}` },
              index > 0
                ? h('span', { className: 'bs-computer__crumb-sep', 'aria-hidden': true }, '›')
                : null,
              h('button', {
                type: 'button',
                className: 'bs-computer__crumb',
                title: crumb.path || '此电脑',
                onClick: () => go(crumb.path),
              }, crumb.label),
            )),
          ),
          h('div', { className: 'bs-computer__top-actions' },
            h('button', {
              type: 'button',
              className: 'bs-computer__icon-button',
              title: '刷新',
              'aria-label': '刷新',
              onClick: () => void load(path),
            },
              h('svg', {
                width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none',
                stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
              },
                h('path', { d: 'M20 11a8 8 0 1 0-2.3 5.7' }),
                h('path', { d: 'M20 4v7h-7' }),
              ),
            ),
            h('button', {
              type: 'button',
              className: 'bs-computer__icon-button',
              title: '上一步',
              'aria-label': '上一步',
              disabled: history.length === 0,
              onClick: goBack,
            },
              h('svg', {
                width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none',
                stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
              },
                h('path', { d: 'M15 18l-6-6 6-6' }),
              ),
            ),
          ),
        ),
        error !== ''
          ? h('div', { className: 'bs-computer__error' }, error)
          : loading
            ? h('div', { className: 'bs-computer__empty' }, '读取中…')
            : h('div', { className: 'bs-computer__list' },
              atRoot
                ? drives.length === 0
                  ? h('div', { className: 'bs-computer__empty' }, '没有找到磁盘。')
                  : drives.map(drive => row(drive, drive.kind))
                : entries.length === 0
                  ? h('div', { className: 'bs-computer__empty' }, '这个目录是空的。')
                  : entries.map(entry => row(entry, entry.type === 'directory' ? 'directory' : 'file')),
            ),
        menu === null ? null : h('div', {
          className: 'bs-computer__menu',
          style: { left: `${menu.x}px`, top: `${menu.y}px` },
          onMouseDown: event => event.stopPropagation(),
          onContextMenu: event => event.preventDefault(),
        },
          h('button', {
            type: 'button',
            className: 'bs-computer__menu-item',
            onClick: () => {
              const entry = menu.item
              setMenu(null)
              void addEntryToComposer(entry)
            },
          }, '加入对话框'),
          h('button', {
            type: 'button',
            className: 'bs-computer__menu-item',
            onClick: () => {
              const entry = menu.item
              const directory = menu.kind === 'directory'
              const sessionId = activeSessionId()
              setMenu(null)
              if (sessionId === '') {
                showPathToast('找不到会话', 'error')
                return
              }
              void openLocalPath(entry.path, sessionId, directory)
            },
          }, menu.kind === 'directory' ? '在资源管理器中打开' : '本地打开'),
          menu.kind === 'directory' ? null : h('button', {
            type: 'button',
            className: 'bs-computer__menu-item',
            onClick: () => {
              const entry = menu.item
              const sessionId = activeSessionId()
              const folder = localFileFolderOf(entry.path)
              setMenu(null)
              if (sessionId === '' || folder === '') {
                showPathToast('找不到文件所在文件夹', 'error')
                return
              }
              void openLocalPath(folder, sessionId, true)
            },
          }, '打开所在文件夹'),
        ),
      )
    }

    const computerTabDefinition = {
      id: COMPUTER_TAB_ID,
      kind: COMPUTER_KIND,
      priority: 'extension',
      title: () => '这台电脑',
      guide: [{
        id: 'computer',
        order: 20,
        title: () => '这台电脑',
        description: () => '浏览整台电脑的文件',
        icon: ComputerGuideIcon,
      }],
    }

    function FolderDownIcon() {
      return h('svg', {
        width: 26,
        height: 26,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        style: { display: 'block' },
      },
        h('path', { d: 'M3 8.6A2.6 2.6 0 0 1 5.6 6h3.1l2 2.2h7.7A2.6 2.6 0 0 1 21 10.8v6.6A2.6 2.6 0 0 1 18.4 20H5.6A2.6 2.6 0 0 1 3 17.4z' }),
        h('path', { d: 'M12 11.6v4.4M10 14l2 2 2-2' }),
      )
    }

    /* ------------------------------------------------------------------ */
    /* 侧栏图标：切工钻石（平顶 + 腰线 + 尖底）                            */
    /* ------------------------------------------------------------------ */

    function PanelIcon(props) {
      const size = (props && props.size) || 16
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        style: { display: 'block' },
      },
        h('path', { d: 'M8.8 4.6h6.4l5.2 4.8L12 20.8 3.6 9.4Z' }),
        h('path', { d: 'M3.6 9.4h16.8' }),
        h('path', { d: 'M7.2 9.4 12 20.8l4.8-11.4' }),
      )
    }

    /* ------------------------------------------------------------------ */
    /* 页面                                                               */
    /* ------------------------------------------------------------------ */

    function Skeleton() {
      return h('div', null, [0, 1, 2].map(index => h('div', { key: index, className: 'bs-skel' })))
    }

    /* ------------------------------------------------------------------ */
    /* 草稿附件：胶囊 + 悬停预览 + 右侧预览                                */
    /* ------------------------------------------------------------------ */

    function fileSize(bytes) {
      const value = Number(bytes) || 0
      if (value < 1024) return `${value} B`
      if (value < 1024 * 1024) return `${(value / 1024).toFixed(0)} KB`
      return `${(value / 1024 / 1024).toFixed(1)} MB`
    }

    /**
     * 把文件规整成「真正上传」的附件。
     *
     * Desktop 的 `onAddFiles` 会优先把带宿主路径的文件变成输入框里的 @path 引用胶囊；
     * 这里用同一份字节新建一个 File（没有那个 path 身份），并在 type 为空时按后缀补
     * 图片 MIME，宿主就只能走附件上传。目录保持原对象，仍然按原生的目录引用处理。
     */



    /**
     * 拖进来的成员里哪些是文件夹。
     * 目录拖放产出的 File 和空文件长得一样，只有 entry API 能分出来。
     */


    /**
     * 草稿附件栏：接管 `conversation.input.attachments`。
     * 胶囊显示在输入卡片上沿；悬停出小预览，点击在右侧栏开一个预览页。
     * 文件选择走宿主给的 `onAddFiles`，因此附件仍然是真正的会话附件。
     */
    /**
     * 输入框上沿的图片卡片：只显示本模式草稿里的图片，缩略图、不带文件名。
     * 文件不放这里，放到 composer 下面的 Att. 行。
     */

    /** composer 下面的 Att. 行：只列文件附件，名字用原始文件名。 */

    /**
     * 旧版附件栏（悬停小卡 + 右侧预览 + 添加按钮）。
     * 当前不注册，保留代码只是为了不再改动历史；实际显示用 ImageCardRail + FileAttDock。
     */

    /**
     * 右侧栏的预览页：从 tab 的 navigation params 读 `{ kind, url, name, bytes }`。
     * 图片直接铺在棋盘底上；其他文件给一张信息卡。
     */

    function Panel() {
      const scheme = useScheme()
      const [state, setState] = useState(null)
      const [presets, setPresets] = useState(null)
      const [section, setSection] = useState('files')
      const [filter, setFilter] = useState('')
      const [collapsed, setCollapsed] = useState(() => {
        try {
          const saved = window.localStorage.getItem('bs.drawer')
          if (saved === 'compact' || saved === 'wide') return saved === 'compact'
          return window.innerWidth < 1000
        } catch {
          return false
        }
      })
      const [error, setError] = useState('')
      const [loading, setLoading] = useState(true)
      const [busy, setBusy] = useState('')
      const [note, setNote] = useState(null)
      const noteTimer = useRef(null)

      // 换页时清掉过滤词，免得上页的关键词把下页清空。
      useEffect(() => {
        setFilter('')
      }, [section])

      const toggleDrawer = useCallback(() => {
        setCollapsed((previous) => {
          const next = !previous
          try {
            window.localStorage.setItem('bs.drawer', next ? 'compact' : 'wide')
          } catch {
            /* 隐私模式里写不了，保持本次会话的状态 */
          }
          return next
        })
      }, [])

      const notify = useCallback((text, kind) => {
        if (noteTimer.current) clearTimeout(noteTimer.current)
        setNote({ text, kind: kind === 'error' ? 'error' : 'ok', at: Date.now() })
        noteTimer.current = setTimeout(() => setNote(null), 3200)
      }, [])

      useEffect(() => () => {
        if (noteTimer.current) clearTimeout(noteTimer.current)
      }, [])

      const load = useCallback(async () => {
        setLoading(true)
        try {
          const [panelState, diagnostics] = await Promise.all([
            call('/state'),
            call('/diagnostics').catch(() => null),
          ])
          setState(panelState)
          setPresets(diagnostics && Array.isArray(diagnostics.presets) ? diagnostics.presets : [])
          setError('')
        } catch (err) {
          setError(err && err.message ? err.message : String(err))
        } finally {
          setLoading(false)
        }
      }, [])

      useEffect(() => {
        load()
      }, [load])

      /** 只重读「资料库」那一段：目录在资源管理器里随时会被删掉 / 建出来。 */
      const applyStorage = useCallback((storage) => {
        if (!storage) return
        setState(previous => (previous === null ? previous : { ...previous, storage }))
      }, [])

      const refreshStorage = useCallback(async () => {
        try {
          const data = await call('/library')
          applyStorage(data.storage)
        } catch {
          /* 后台核对失败不打扰：真动手的时候会再报一次 */
        }
      }, [applyStorage])

      // 从别的格子切回「本地资料库」时重读一次：新开的工作区、刚建出来的目录都能跟上。
      const librariesSeen = useRef(false)
      useEffect(() => {
        if (section !== 'files') return
        if (!librariesSeen.current) {
          librariesSeen.current = true
          return
        }
        load()
      }, [section, load])

      /**
       * 目录是外面随时会动的东西：在资源管理器里删掉 / 建出来，面板不刷新就一直是旧样子。
       * 所以停在这一格时——窗口重新拿到焦点、页面重新可见、以及每 20 秒——都轻轻核对一次。
       */
      useEffect(() => {
        if (section !== 'files') return undefined
        let timer = null
        const schedule = () => {
          if (timer !== null) return
          timer = window.setTimeout(() => {
            timer = null
            refreshStorage()
          }, 250)
        }
        const onVisible = () => {
          if (document.visibilityState === 'visible') schedule()
        }
        window.addEventListener('focus', schedule)
        document.addEventListener('visibilitychange', onVisible)
        const ticker = window.setInterval(() => {
          if (document.visibilityState === 'visible') refreshStorage()
        }, 20000)
        return () => {
          if (timer !== null) window.clearTimeout(timer)
          window.clearInterval(ticker)
          window.removeEventListener('focus', schedule)
          document.removeEventListener('visibilitychange', onVisible)
        }
      }, [section, refreshStorage])

      /* ---------- 存放位置：按工作区推导，只读 ---------- */

      const toggle = useCallback(async (command, next) => {
        if (busy !== '') return
        setBusy(command.id)
        setState((previous) => {
          if (!previous) return previous
          const commands = previous.commands.map(item => (
            item.id === command.id ? { ...item, enabled: next } : item
          ))
          return { ...previous, commands, enabledCount: commands.filter(item => item.enabled).length }
        })
        try {
          const data = await call('/toggle', { id: command.id, enabled: next })
          setState(data)
          notify(next ? `已启用 /${command.name}` : `已关闭 /${command.name}`)
        } catch (err) {
          notify(err && err.message ? err.message : String(err), 'error')
          load()
        } finally {
          setBusy('')
        }
      }, [busy, load, notify])

      const reset = useCallback(async () => {
        if (busy !== '') return
        setBusy('__reset__')
        try {
          const data = await call('/reset', {})
          setState(data)
          notify('已恢复默认开关')
        } catch (err) {
          notify(err && err.message ? err.message : String(err), 'error')
        } finally {
          setBusy('')
        }
      }, [busy, notify])

      const title = state && state.preset && state.preset.name ? state.preset.name : '更好的标准模式'
      const needle = filter.trim().toLowerCase()
      const hit = (...parts) => needle === ''
        || parts.some(part => typeof part === 'string' && part.toLowerCase().includes(needle))

      /** 总面板左边抽屉的四格。 */
      const SECTIONS = [
        { key: 'files', label: '本地资料库', hint: '一个工作区一个 better-standard-lib：输入的文件放外层，Agent 的产出放 output/ 下。' },
        { key: 'commands', label: '本地指令', hint: '本模式自己注册的 8 条，加上 DSH 与本机插件提供的命令。' },
        { key: 'skills', label: '技能', hint: 'deepseek-stack 技能包（真开关：开了才进模型目录），加上 DSH 自带技能的对照表。' },
        { key: 'modes', label: '模式', hint: 'Agent 预置清单，本模式就是其中一个。' },
      ]
      const meta = SECTIONS.find(item => item.key === section) || SECTIONS[0]

      const navIcon = (kind) => {
        const common = {
          width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
          strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round',
          'aria-hidden': true, style: { display: 'block' },
        }
        if (kind === 'files') {
          return h('svg', common, h('path', { d: 'M3 8.6A2.6 2.6 0 0 1 5.6 6h3.1l2 2.2h7.7A2.6 2.6 0 0 1 21 10.8v6.6A2.6 2.6 0 0 1 18.4 20H5.6A2.6 2.6 0 0 1 3 17.4z' }))
        }
        if (kind === 'commands') {
          return h('svg', common, h('path', { d: 'M15.5 4 8.5 20' }))
        }
        if (kind === 'skills') {
          return h('svg', common, h('path', { d: 'M12 3.4 13.9 8.6 19 10.5l-5.1 1.9L12 17.6l-1.9-5.2L5 10.5l5.1-1.9Z' }))
        }
        return h('svg', common, h('path', { d: 'M12 4 3 8.6l9 4.6 9-4.6Z' }), h('path', { d: 'M3 13.4 12 18l9-4.6' }))
      }

      const builtinTotal = state === null || state.glossary === null || state.glossary === undefined
        || !Array.isArray(state.glossary.builtins)
        ? 0
        : state.glossary.builtins.length
      const counts = {
        // 本地资料库不再列文件：计数改成「有几个工作区在用这个模式」。
        files: state === null || state.storage === null || state.storage === undefined
          || !Array.isArray(state.storage.workspaces)
          ? null
          : state.storage.workspaces.length,
        commands: state === null ? null : state.total + builtinTotal,
        skills: state === null || state.glossary === null || state.glossary === undefined ? null : state.glossary.skills.length,
        modes: presets === null ? null : presets.length,
      }

      const banner = note === null ? null : h('div', {
        className: note.kind === 'error' ? 'bs-note bs-note--error' : 'bs-note',
        role: 'status',
      }, note.text)

      const errorCard = error === '' ? null : h('section', { className: 'bs-card bs-error' },
        h('h3', { className: 'bs-h3' }, '面板接口连不上'),
        h('p', { className: 'bs-p' }, error),
        h('div', { className: 'bs-row' },
          h('button', { type: 'button', className: 'bs-btn bs-btn--plain', onClick: load }, '重试'),
        ),
      )

      /* ---------- 本地资料库 ---------- */

      const [rowBusy, setRowBusy] = useState('')
      const [menuFor, setMenuFor] = useState('')
      const [openFiles, setOpenFiles] = useState('')
      const [ruleOpen, setRuleOpen] = useState(false)

      /**
       * 手动建立：一次把输入层和 output/ 都建好。
       * 建完用 Host 返回的 storage 覆盖，两个「尚未创建」一起消失。
       */
      const buildLibrary = useCallback(async (row) => {
        if (rowBusy !== '') return false
        setRowBusy(row.cwd)
        try {
          const data = await call('/library/build', { cwd: row.cwd })
          // Host 换代还没重启时可能没有 storage：退回一次轻量重读，别让按钮停在旧状态。
          if (data.storage) applyStorage(data.storage)
          else await refreshStorage()
          notify('资料库目录已建立')
          return true
        } catch (err) {
          notify(err && err.message ? err.message : String(err), 'error')
          refreshStorage()
          return false
        } finally {
          setRowBusy('')
        }
      }, [rowBusy, notify, applyStorage, refreshStorage])

      /**
       * 打开文件夹：root = 输入层，output = 产出层。
       * Host 现查目录，缺了会回 code=missing；这里立刻重读，
       * 让按钮退回「手动建立」，而不是挂着一个点了只会报错的「打开文件夹」。
       */
      const openLibrary = useCallback(async (row, part) => {
        try {
          await call('/library/open', { cwd: row.cwd, part: part === 'output' ? 'output' : 'root' })
        } catch (err) {
          notify(err && err.message ? err.message : String(err), 'error')
          refreshStorage()
        }
      }, [notify, refreshStorage])

      /** 手动核对一次：按钮上要的是「核对过了」还是「没核对上」，所以这里自己报错。 */
      const checkLibraries = useCallback(async () => {
        try {
          const data = await call('/library')
          applyStorage(data.storage)
          notify('已核对目录状态')
        } catch (err) {
          notify(err && err.message ? err.message : String(err), 'error')
        }
      }, [applyStorage, notify])

      /** 白名单：加上 / 取消，都以 Host 返回的 storage 为准。 */
      const toggleWhitelist = useCallback(async (row, enabled) => {
        try {
          const data = await call('/whitelist', { cwd: row.cwd, enabled })
          applyStorage(data.storage)
          setMenuFor('')
          notify(enabled ? '已加入白名单（模型会收到这段规矩）' : '已取消白名单')
        } catch (err) {
          notify(err && err.message ? err.message : String(err), 'error')
        }
      }, [applyStorage, notify])

      /** 已经没有活会话的工作区：从面板上忘掉（白名单一起摘）。 */
      const forgetWorkspace = useCallback(async (row) => {
        try {
          const data = await call('/library/forget', { cwd: row.cwd })
          applyStorage(data.storage)
          notify('已把这一行从面板上移掉')
        } catch (err) {
          notify(err && err.message ? err.message : String(err), 'error')
        }
      }, [applyStorage, notify])

      /**
       * 一个工作区一个 `<工作区>/better-standard-lib`。
       * 每行右侧：手动建立 / 打开文件夹、文件数、白名单；
       * 文件数点开是最近的文件（只读，真正的操作交给系统文件夹）。
       */
      const workspaceRows = state === null || state.storage === null || state.storage === undefined
        ? null
        : (Array.isArray(state.storage.workspaces) ? state.storage.workspaces : []).filter(row => hit(row.cwd, row.dir))

      const summaryOf = (row, key) => {
        const value = row ? row[key] : null
        return value && typeof value === 'object' ? value : { count: 0, files: [] }
      }

      const workspaceList = (row) => {
        const built = row.exists === true
        const outputReady = row.outputExists === true
        const busy = rowBusy === row.cwd
        const inputs = summaryOf(row, 'inputs')
        const outputs = summaryOf(row, 'outputs')
        const total = inputs.count + outputs.count
        const open = openFiles === row.cwd
        const files = [
          ...(Array.isArray(inputs.files) ? inputs.files : []).map(file => ({ ...file, tone: '输入' })),
          ...(Array.isArray(outputs.files) ? outputs.files : []).map(file => ({ ...file, tone: '产出' })),
        ]
        return h('div', { key: row.cwd, className: 'bs-wsitem' },
          h('div', { className: 'bs-wsrow', title: row.cwd },
            h('div', { className: 'bs-wsrow__paths' },
              h('span', { className: 'bs-wsrow__line' }, `输入：${row.dir}${built ? '' : '（尚未创建）'}`),
              h('span', { className: 'bs-wsrow__line bs-wsrow__line--sub' }, `产出：${row.outputDir}${outputReady ? '' : '（尚未创建）'}`),
            ),
            h('div', { className: 'bs-wsrow__actions' },
              h('button', {
                type: 'button',
                className: 'bs-btn bs-btn--ghost bs-wsrow__btn',
                disabled: busy,
                onClick: () => (built ? openLibrary(row, 'root') : buildLibrary(row)),
              }, busy ? '处理中…' : built ? '打开文件夹' : '手动建立'),
              total > 0
                ? h('button', {
                    type: 'button',
                    className: 'bs-btn bs-btn--plain bs-wsrow__btn',
                    'aria-expanded': open ? 'true' : 'false',
                    title: '资料库里最近的文件',
                    onClick: () => setOpenFiles(open ? '' : row.cwd),
                  }, open ? '收起' : `文件 ${total}`)
                : null,
              row.whitelisted === true
                ? h('button', {
                    type: 'button',
                    className: 'bs-wlchip',
                    title: '已在白名单：这个工作区的本模式会话会收到资料库规矩；点一下取消',
                    onClick: () => toggleWhitelist(row, false),
                  },
                    h('span', { className: 'bs-wlchip__label' }, '白名单'),
                    h('span', { className: 'bs-wlchip__ghost' }, '取消'),
                  )
                : h('div', { className: 'bs-wlmenu' },
                    h('button', {
                      type: 'button',
                      className: 'bs-wlmenu__toggle',
                      title: '白名单：让模型收到资料库规矩',
                      'aria-expanded': menuFor === row.cwd ? 'true' : 'false',
                      onClick: () => setMenuFor(menuFor === row.cwd ? '' : row.cwd),
                    }, '▾'),
                    menuFor === row.cwd
                      ? h('div', { className: 'bs-wlmenu__body' },
                          h('button', {
                            type: 'button',
                            className: 'bs-wlmenu__item',
                            onClick: () => toggleWhitelist(row, true),
                          }, '成为白名单'),
                        )
                      : null,
                  ),
              row.live === false
                ? h('button', {
                    type: 'button',
                    className: 'bs-wsrow__forget',
                    title: '这个工作区没有活着的会话了：把这一行从面板上忘掉（白名单一起摘，磁盘上的目录不动）',
                    onClick: () => forgetWorkspace(row),
                  }, '移除')
                : null,
            ),
          ),
          open
            ? h('div', { className: 'bs-filelist bs-wsitem__files' },
                files.map(file => h('div', {
                  key: `${file.tone}:${file.name}`,
                  className: 'bs-filerow',
                  title: file.name,
                },
                  h('span', { className: 'bs-filerow__name' }, file.name),
                  h('span', { className: 'bs-filerow__meta' }, `${file.tone} · ${fileSize(file.size)}`),
                )),
                total > files.length
                  ? h('p', { className: 'bs-wsitem__more' }, `还有 ${total - files.length} 个，打开文件夹看全部`)
                  : null,
              )
            : null,
        )
      }

      const librariesPanel = state === null || state.storage === null || state.storage === undefined
        ? null
        : h('section', { className: 'bs-card' },
          h('div', { className: 'bs-filehead' },
            h('h2', { className: 'bs-h2' }, '存放位置'),
            h('button', {
              type: 'button',
              className: 'bs-btn bs-btn--plain',
              title: '重新核对目录还在不在',
              onClick: checkLibraries,
            }, '刷新'),
          ),
          h('p', { className: 'bs-p' },
            `一个工作区一个 ${state.storage.dirName}：你要给模型的输入文件放在这一层，Agent 的产出放在 ${state.storage.outputName}/ 下。`),
          h('p', { className: 'bs-p' },
            '点「手动建立」会一次建好输入层和 output/；平时只在真收文件、真产出时才建目录。'
            + '白名单只管「模型会不会收到那段规矩」，不影响目录能不能用。'),
          workspaceRows === null || workspaceRows.length === 0
            ? h('div', { className: 'bs-empty' }, '还没有本模式的工作区。开一个本模式会话，这里就会出现它的资料库。')
            : h('div', { className: 'bs-wslist' }, workspaceRows.map(workspaceList)),
          h('p', { className: 'bs-foot', style: { marginTop: '10px' } },
            '工作区目录本身不是资料库的一部分；换工作区就是换一个资料库。'),
          h('div', { className: 'bs-rule' },
            h('button', {
              type: 'button',
              className: 'bs-btn bs-btn--plain',
              'aria-expanded': ruleOpen ? 'true' : 'false',
              onClick: () => setRuleOpen(!ruleOpen),
            }, ruleOpen ? '收起规矩原文' : '看模型收到的规矩原文'),
            ruleOpen
              ? h('pre', { className: 'bs-rule__text' }, state.storage.ruleText || '（Host 没有返回这段文字）')
              : null,
          ),
        )

      const filesPanel = librariesPanel

      /* ---------- 本地指令 ---------- */

      /** 内置指令的开关只改显示，不碰 DSH 本身；状态存在设置里。 */
      const toggleBuiltin = useCallback(async (name, next) => {
        const current = state && state.builtins ? state.builtins : {}
        const merged = { ...current, [name]: next }
        setState(previous => (previous === null ? previous : { ...previous, builtins: merged }))
        try {
          const data = await call('/settings', { builtins: { [name]: next } })
          setState(previous => (previous === null ? previous : {
            ...previous,
            builtins: data.builtins || merged,
          }))
        } catch (err) {
          notify(err && err.message ? err.message : String(err), 'error')
          load()
        }
      }, [state, notify, load])

      /** 技能的显示开关：同样只改显示，状态存设置里，添加面板也跟着看它。 */
      const toggleSkill = useCallback(async (name, next) => {
        const current = state && state.skills ? state.skills : {}
        const merged = { ...current, [name]: next }
        setState(previous => (previous === null ? previous : { ...previous, skills: merged }))
        try {
          const data = await call('/settings', { skills: { [name]: next } })
          setState(previous => (previous === null ? previous : {
            ...previous,
            skills: data.skills || merged,
          }))
        } catch (err) {
          notify(err && err.message ? err.message : String(err), 'error')
          load()
        }
      }, [state, notify, load])

      const commandsShown = state === null
        ? null
        : state.commands.filter(command => hit(command.name, command.title, command.description))
      const builtinRowsAll = state === null || state.glossary === null || state.glossary === undefined
        || !Array.isArray(state.glossary.builtins)
        ? null
        : state.glossary.builtins
      const builtinsShown = builtinRowsAll === null
        ? null
        : builtinRowsAll.filter(row => hit(row.name, row.title, row.text))
      const dshBuiltinsShown = builtinsShown === null ? null : builtinsShown.filter(row => commandGroupOf(row) === 'dsh')
      const pluginBuiltinsShown = builtinsShown === null ? null : builtinsShown.filter(row => commandGroupOf(row) === 'plugin')

      /** 一组只读命令（蓝卡）：DSH 内置和本机插件样式一致，但各成一节、中间隔一条线。 */
      const builtinGroup = (key, heading, note, rows) => rows === null || rows.length === 0
        ? null
        : h(React.Fragment, { key },
            h('section', { className: 'bs-card bs-readonly' },
              h('h2', { className: 'bs-h2' }, heading),
              h('p', { className: 'bs-p' }, note),
            ),
            h('section', { className: 'bs-list' }, rows.map(row => {
              const shown = state.builtins === undefined || state.builtins === null
                ? true
                : state.builtins[row.name] !== false
              return h('label', {
                key: row.name,
                className: 'bs-cmd bs-cmd--builtin',
                'data-on': shown ? 'true' : 'false',
              },
                h('input', {
                  type: 'checkbox',
                  className: 'bs-cmd__input',
                  checked: shown,
                  onChange: event => toggleBuiltin(row.name, event.target.checked),
                }),
                h('span', { className: 'bs-cmd__top' },
                  h('code', { className: 'bs-cmd__name' }, `/${row.name}`),
                  h('span', { className: 'bs-cmd__title' }, row.title),
                  h('span', { className: 'bs-switch', 'aria-hidden': 'true' }, h('i', null)),
                ),
                h('span', { className: 'bs-cmd__desc' }, row.text),
              )
            })),
          )

      const commandsPanel = state === null
        ? null
        : h(React.Fragment, null,
          h('section', { className: 'bs-card bs-summary' },
            h('div', { className: 'bs-summary__text' },
              h('h2', { className: 'bs-h2' }, '本模式的指令'),
              h('p', { className: 'bs-p' }, '打开后出现在「更好的标准模式」会话的 / 菜单里；关闭立刻消失。'),
            ),
            h('div', { className: 'bs-summary__side' },
              h('span', { className: 'bs-tag bs-tag--accent' }, `已启用 ${state.enabledCount} / ${state.total}`),
              h('button', {
                type: 'button',
                className: 'bs-btn bs-btn--ghost',
                disabled: busy !== '',
                onClick: reset,
              }, '恢复默认'),
            ),
          ),
          commandsShown.length === 0
            ? (builtinsShown === null || builtinsShown.length === 0
                ? h('section', { className: 'bs-card' },
                    h('div', { className: 'bs-empty' }, '没有匹配的本模式指令。'))
                : null)
            : h('section', { className: 'bs-list' },
                commandsShown.map(command => h('label', {
                  key: command.id,
                  className: 'bs-cmd',
                  'data-on': command.enabled ? 'true' : 'false',
                },
                  h('input', {
                    type: 'checkbox',
                    className: 'bs-cmd__input',
                    checked: command.enabled,
                    disabled: busy !== '',
                    onChange: event => toggle(command, event.target.checked),
                  }),
                  h('span', { className: 'bs-cmd__top' },
                    h('code', { className: 'bs-cmd__name' }, `/${command.name}`),
                    h('span', { className: 'bs-cmd__title' }, command.title),
                    h('span', { className: 'bs-switch', 'aria-hidden': 'true' }, h('i', null)),
                  ),
                  h('span', { className: 'bs-cmd__desc' }, command.description),
                  command.hint
                    ? h('code', { className: 'bs-cmd__hint' }, `/${command.name} ${command.hint}`)
                    : null,
                )),
              ),
          builtinsShown === null
            ? null
            : h(React.Fragment, null,
              builtinGroup('dsh', 'DSH 内置指令', '这些由 DSH 自己提供。开关只影响这里的显示，不会让指令失效。', dshBuiltinsShown),
              dshBuiltinsShown !== null && dshBuiltinsShown.length > 0
                && pluginBuiltinsShown !== null && pluginBuiltinsShown.length > 0
                ? h('div', { key: 'plugin-divider', className: 'bs-groupdivider' })
                : null,
              builtinGroup('plugin', '本机插件', '这些是这台机器上装的插件注册的命令（/clear、/find-plugin），同样是蓝卡，开关也只影响显示。', pluginBuiltinsShown),
            ),
        )

      /* ---------- 技能 ---------- */

      /** 技能包的真开关：改完 Host 会重新出目录，模型下一个 step 就能看到（或看不到）。 */
      const togglePack = useCallback(async (name, next) => {
        if (busy !== '') return
        setBusy(`pack:${name}`)
        try {
          const data = await call('/settings', { packSkills: { [name]: next } })
          setState(data)
          notify(next ? `已开启 /${name}` : `已关闭 /${name}`)
        } catch (err) {
          notify(err && err.message ? err.message : String(err), 'error')
          load()
        } finally {
          setBusy('')
        }
      }, [busy, load, notify])

      const togglePackAll = useCallback(async (next) => {
        if (busy !== '') return
        setBusy('pack:__all__')
        try {
          const data = await call('/settings', { packAll: next })
          setState(data)
          notify(next ? 'deepseek-stack 技能已全部开启' : 'deepseek-stack 技能已全部关闭')
        } catch (err) {
          notify(err && err.message ? err.message : String(err), 'error')
          load()
        } finally {
          setBusy('')
        }
      }, [busy, load, notify])

      /** 技能包：29 个 deepseek-stack 技能，每个一行真开关。 */
      const pack = state && state.pack ? state.pack : null
      const packItems = pack !== null && Array.isArray(pack.items) ? pack.items : null
      const packShown = packItems === null ? null : packItems.filter(item => hit(item.name, item.title, item.text))
      const packPanel = pack === null ? null : h(React.Fragment, null,
        h('section', { className: 'bs-card bs-summary' },
          h('div', { className: 'bs-summary__text' },
            h('h2', { className: 'bs-h2' }, 'deepseek-stack 技能包'),
            h('p', { className: 'bs-p' }, pack.ok !== true
              ? `没有读到技能包：${pack.error || '目录不存在'}`
              : `共 ${pack.total} 个，已开启 ${pack.enabledCount} 个。开着的会进模型的技能目录（也能直接 /ds-xxx 点名），关掉的连目录都不占。`),
            pack.ok === true
              ? h('p', { className: 'bs-foot', style: { wordBreak: 'break-all' } }, pack.root)
              : null,
          ),
          pack.ok !== true
            ? null
            : h('div', { className: 'bs-summary__side' },
                h('button', {
                  type: 'button',
                  className: 'bs-btn bs-btn--ghost',
                  disabled: busy !== '' || pack.enabledCount === pack.total,
                  onClick: () => togglePackAll(true),
                }, '全部开启'),
                h('button', {
                  type: 'button',
                  className: 'bs-btn bs-btn--ghost',
                  disabled: busy !== '' || pack.enabledCount === 0,
                  onClick: () => togglePackAll(false),
                }, '全部关闭'),
              ),
        ),
        packShown === null || pack.ok !== true
          ? null
          : packShown.length === 0
            ? h('section', { className: 'bs-card' }, h('div', { className: 'bs-empty' }, '没有匹配的技能包条目。'))
            : h('section', { className: 'bs-list' }, packShown.map(item => h('label', {
                key: item.name,
                className: 'bs-cmd',
                'data-on': item.enabled ? 'true' : 'false',
              },
                h('input', {
                  type: 'checkbox',
                  className: 'bs-cmd__input',
                  checked: item.enabled,
                  disabled: busy !== '',
                  onChange: event => togglePack(item.name, event.target.checked),
                }),
                h('span', { className: 'bs-cmd__top' },
                  h('code', { className: 'bs-cmd__name' }, `/${item.name}`),
                  h('span', { className: 'bs-cmd__title' }, item.title),
                  h('span', { className: 'bs-switch', 'aria-hidden': 'true' }, h('i', null)),
                ),
                h('span', { className: 'bs-cmd__desc' }, item.text),
              ))),
      )

      // 技能页只列「别的来源」的技能；技能包条目在上面的真开关段里，别列两遍。
      const skills = state && state.glossary && Array.isArray(state.glossary.skills)
        ? state.glossary.skills.filter(skill => skill.pack !== true)
        : null
      const skillsShown = skills === null ? null : skills.filter(skill => hit(skill.name, skill.title, skill.text))
      const skillsPanel = h(React.Fragment, null,
        packPanel,
        h('section', { className: 'bs-card' },
          h('h2', { className: 'bs-h2' }, 'DSH 自带与其它插件提供的技能'),
          h('p', { className: 'bs-p' }, '这些来自 DSH 和装在本机的插件（dsh-doc、office 等），本来就一直在。这一栏的开关只影响这里的显示，不改变模型能不能用。'),
        ),
        skills === null
          ? h('section', { className: 'bs-card' }, h('p', { className: 'bs-p' }, '读取中…'))
          : skillsShown.length === 0
            ? h('section', { className: 'bs-card' }, h('div', { className: 'bs-empty' }, '没有匹配的技能。'))
            : h('section', { className: 'bs-list' }, skillsShown.map(skill => {
                const shown = state.skills === undefined || state.skills === null
                  ? true
                  : state.skills[skill.name] !== false
                return h('label', {
                  key: skill.name,
                  className: 'bs-cmd bs-cmd--builtin',
                  'data-on': shown ? 'true' : 'false',
                },
                  h('input', {
                    type: 'checkbox',
                    className: 'bs-cmd__input',
                    checked: shown,
                    onChange: event => toggleSkill(skill.name, event.target.checked),
                  }),
                  h('span', { className: 'bs-cmd__top' },
                    h('code', { className: 'bs-cmd__name' }, `/${skill.name}`),
                    h('span', { className: 'bs-cmd__title' }, skill.title),
                    h('span', { className: 'bs-switch', 'aria-hidden': 'true' }, h('i', null)),
                  ),
                  h('span', { className: 'bs-cmd__desc' }, skill.text),
                )
              })),
      )

      /* ---------- 模式 ---------- */

      const presetsShown = presets === null
        ? null
        : presets.filter(preset => hit(preset.id, preset.name || '', preset.broken ? '加载失败' : ''))
      const modesPanel = h('section', { className: 'bs-card' },
        presets === null
          ? h('p', { className: 'bs-p' }, '读取中…')
          : presets.length === 0
            ? h('div', { className: 'bs-empty' }, '没有读到预置清单。')
            : presetsShown.length === 0
              ? h('div', { className: 'bs-empty' }, '没有匹配的预置。')
              : h('ul', { className: 'bs-items' }, presetsShown.map(preset => h('li', { key: preset.id, className: 'bs-item' },
                h('span', { className: 'bs-item__head' },
                  h('span', { className: 'bs-item__title' }, preset.name || preset.id),
                  preset.id === (state && state.preset ? state.preset.id : '')
                    ? h('span', { className: 'bs-tag bs-tag--accent' }, '当前')
                    : null,
                ),
                h('span', { className: 'bs-item__text' }, preset.broken ? `加载失败：${preset.broken}` : preset.id),
              ))),
      )

      const content = section === 'files'
        ? filesPanel
        : section === 'commands'
          ? commandsPanel
          : section === 'skills'
            ? skillsPanel
            : modesPanel

      const footerText = state === null
        ? '侧栏入口 · 总面板'
        : `${state.sessions > 0
            ? `当前有 ${state.sessions} 个会话在用「更好的标准模式」。`
            : '还没有会话在用「更好的标准模式」：新建会话时选它。'} 下面的内置命令由 DSH 或本机插件提供，不受这里的开关影响。`

      const searchRow = h('div', { className: 'bs-search' },
        h('input', {
          className: 'bs-search__input',
          value: filter,
          placeholder: '过滤这一页…（Esc 清空）',
          spellCheck: false,
          onChange: event => setFilter(event.target.value),
          onKeyDown: (event) => {
            if (event.key === 'Escape') setFilter('')
          },
        }),
        filter === ''
          ? null
          : h('button', {
              type: 'button',
              className: 'bs-btn bs-btn--plain',
              onClick: () => setFilter(''),
            }, '清除'),
      )

      return h('div', { className: 'bs-root', 'data-scheme': scheme, 'data-drawer': collapsed ? 'compact' : 'wide' },
        h('style', { dangerouslySetInnerHTML: { __html: CSS } }),
        h('div', { className: 'bs-shell' },
          h('aside', { className: 'bs-drawer' },
            h('div', { className: 'bs-drawer__head' },
              h('div', { className: 'bs-drawer__headtext' },
                h('span', { className: 'bs-drawer__title' }, title),
                h('span', { className: 'bs-drawer__sub' }, '总面板'),
              ),
              h('button', {
                type: 'button',
                className: 'bs-drawer__toggle',
                title: collapsed ? '展开抽屉' : '收起抽屉',
                'aria-label': collapsed ? '展开抽屉' : '收起抽屉',
                'aria-expanded': collapsed ? 'false' : 'true',
                onClick: toggleDrawer,
              }, collapsed ? '»' : '«'),
            ),
            h('nav', { className: 'bs-nav' },
              SECTIONS.map(item => h('button', {
                key: item.key,
                type: 'button',
                className: 'bs-navitem',
                title: item.label,
                'data-on': item.key === section ? 'true' : 'false',
                onClick: () => setSection(item.key),
              },
                h('span', { className: 'bs-navitem__icon' }, navIcon(item.key)),
                h('span', { className: 'bs-navitem__label' }, item.label),
                counts[item.key] === null || counts[item.key] === undefined
                  ? null
                  : h('span', { className: 'bs-navitem__count' }, String(counts[item.key])),
              )),
            ),
            h('div', { className: 'bs-drawer__spacer' }),
            h('div', { className: 'bs-drawer__foot' }, footerText),
          ),
          h('main', { className: 'bs-main' },
            h('header', { className: 'bs-mainhead' },
              h('h1', { className: 'bs-h1' }, meta.label),
              h('p', { className: 'bs-sub' }, meta.hint),
            ),
            banner,
            errorCard,
            loading && state === null
              ? h(Skeleton)
              : h(React.Fragment, null, searchRow, content),
          ),
        ),
      )
    }

    /* ------------------------------------------------------------------ */
    /* 样式                                                               */
    /* ------------------------------------------------------------------ */

    const CSS = `
.bs-root{
  --bs-brand-50:#ecfdf5; --bs-brand-100:#d1fae5; --bs-brand-500:#10b981;
  --bs-brand-600:#059669; --bs-brand-700:#047857; --bs-brand-800:#065f46;
  --bs-surface-0:#ffffff; --bs-surface-1:#f9fafb; --bs-surface-2:#f3f4f6; --bs-surface-3:#eceeed;
  --bs-text-1:#111827; --bs-text-2:#374151; --bs-text-3:#6b7280; --bs-text-4:#9ca3af;
  --bs-bg:#fafbfa; --bs-dot:#e5e7eb; --bs-switch-off:#e6e8ea;
  --bs-elev-1:0 1px 2px rgba(15,40,28,.06), 0 8px 18px -12px rgba(15,40,28,.30);
  --bs-elev-2:0 4px 12px -8px rgba(17,24,39,.12), 0 12px 32px -16px rgba(6,78,59,.28);
  height:100%; min-height:100%; overflow:auto; box-sizing:border-box;
  background:var(--bs-bg);
  background-image:radial-gradient(var(--bs-dot) 1px, transparent 1px);
  background-size:16px 16px;
  color:var(--bs-text-2);
  font:14px/1.6 -apple-system,"PingFang SC","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif;
  letter-spacing:0;
  -webkit-font-smoothing:antialiased;
}
.bs-root,.bs-root *{box-sizing:border-box;}
.bs-root[data-scheme="dark"]{
  --bs-brand-50:#132a20; --bs-brand-100:#17392b; --bs-brand-500:#10b981;
  --bs-brand-600:#34d399; --bs-brand-700:#34d399; --bs-brand-800:#6ee7b7;
  --bs-surface-0:#242424; --bs-surface-1:#2a2a2a; --bs-surface-2:#2f2f2f; --bs-surface-3:#363636;
  --bs-text-1:#ececec; --bs-text-2:#d2d2d2; --bs-text-3:#b4b4b4; --bs-text-4:#6d6d6d;
  --bs-bg:#1e1e1e; --bs-dot:#282828; --bs-switch-off:#3a3a3a;
  --bs-elev-1:0 1px 2px rgba(0,0,0,.30), 0 10px 24px -14px rgba(0,0,0,.55);
  --bs-elev-2:0 6px 18px -10px rgba(0,0,0,.45), 0 20px 52px -26px rgba(0,0,0,.55);
}

.bs-shell{display:flex;height:100%;min-height:100%;}

.bs-drawer{
  width:236px;flex:none;display:flex;flex-direction:column;gap:8px;
  padding:20px 12px 14px;background:var(--bs-surface-0);
  border-right:1px solid var(--bs-surface-2);
  box-sizing:border-box;
}
.bs-drawer__head{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;padding:0 8px 10px;}
.bs-drawer__headtext{min-width:0;}
.bs-drawer__title{display:block;font-size:14px;font-weight:600;color:var(--bs-text-1);line-height:1.4;}
.bs-drawer__sub{display:block;margin-top:2px;font-size:11.5px;color:var(--bs-text-4);}
.bs-drawer__toggle{
  flex:none;width:24px;height:24px;display:inline-flex;align-items:center;justify-content:center;
  border:0;border-radius:7px;background:var(--bs-surface-1);color:var(--bs-text-4);
  font-family:inherit;font-size:12px;font-weight:600;line-height:1;cursor:pointer;
}
.bs-drawer__toggle:hover{background:var(--bs-surface-2);color:var(--bs-text-2);}
.bs-drawer__toggle:focus-visible{outline:2px solid var(--bs-brand-600);outline-offset:1px;}
.bs-root[data-drawer=compact] .bs-drawer{width:64px;padding:16px 8px 12px;}
.bs-root[data-drawer=compact] .bs-drawer__head{justify-content:center;padding:0 0 10px;}
.bs-root[data-drawer=compact] .bs-drawer__title,
.bs-root[data-drawer=compact] .bs-drawer__sub,
.bs-root[data-drawer=compact] .bs-navitem__label,
.bs-root[data-drawer=compact] .bs-navitem__count,
.bs-root[data-drawer=compact] .bs-drawer__foot{display:none;}
.bs-root[data-drawer=compact] .bs-navitem{justify-content:center;padding:10px 0;}
.bs-drawer__spacer{flex:1;}
.bs-drawer__foot{
  padding:10px 8px 2px;border-top:1px solid var(--bs-surface-2);
  font-size:11px;line-height:1.65;color:var(--bs-text-4);
}

.bs-nav{display:flex;flex-direction:column;gap:2px;}
.bs-navitem{
  display:flex;align-items:center;gap:9px;width:100%;padding:8px 10px;
  border:0;border-radius:9px;background:transparent;
  color:var(--bs-text-2);font:inherit;font-size:13px;text-align:left;cursor:pointer;
  transition:background .12s ease,color .12s ease;
}
.bs-navitem:hover{background:var(--bs-surface-1);}
.bs-navitem[data-on=true]{background:var(--bs-surface-2);color:var(--bs-text-1);font-weight:600;}
.bs-navitem__icon{flex:none;color:var(--bs-text-4);}
.bs-navitem[data-on=true] .bs-navitem__icon{color:var(--bs-brand-600);}
.bs-navitem__label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.bs-navitem__count{font-size:11px;color:var(--bs-text-4);font-variant-numeric:tabular-nums;}

.bs-main{flex:1;min-width:0;overflow:auto;padding:26px 30px 52px;box-sizing:border-box;}
.bs-mainhead{margin-bottom:18px;}
.bs-empty{
  padding:22px 16px;text-align:center;font-size:12.5px;color:var(--bs-text-4);
  border:1px dashed var(--bs-surface-3);border-radius:12px;margin-top:10px;
}
.bs-filelist{display:flex;flex-direction:column;gap:2px;margin-top:10px;}
.bs-filehead{display:flex;align-items:center;justify-content:space-between;gap:12px;}
.bs-filerow{
  display:flex;align-items:baseline;gap:10px;padding:8px 10px;border-radius:9px;
  font-size:12.5px;color:var(--bs-text-2);
}
.bs-filerow:hover{background:var(--bs-surface-1);}
.bs-filerow__name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.bs-filerow__meta{flex:none;font-size:11px;color:var(--bs-text-4);font-variant-numeric:tabular-nums;}
/* 工作区行：上一行是输入目录，下一行是产出目录，路径长就换行，不省略到看不全。 */
.bs-filerow--stack{flex-direction:column;align-items:flex-start;gap:2px;}
.bs-filerow--stack .bs-filerow__name,
.bs-filerow--stack .bs-filerow__meta{flex:none;white-space:normal;overflow:visible;text-overflow:clip;word-break:break-all;}
.bs-filerow--stack .bs-filerow__name{font:11.5px/1.7 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:var(--bs-text-2);}
.bs-filerow--stack .bs-filerow__meta{font:11px/1.7 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;}
/* 资料库工作区行：左边两条路径，右边「手动建立 / 打开文件夹」、文件数、白名单 */
.bs-wslist{display:flex;flex-direction:column;gap:2px;margin-top:10px;}
.bs-wsitem{display:flex;flex-direction:column;min-width:0;}
.bs-wsrow{display:flex;align-items:flex-start;gap:12px;padding:8px 10px;border-radius:9px;flex-wrap:wrap;}
.bs-wsrow:hover{background:var(--bs-surface-1);}
.bs-wsrow__paths{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;}
.bs-wsrow__line{
  font:11.5px/1.7 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  color:var(--bs-text-2);white-space:normal;word-break:break-all;
}
.bs-wsrow__line--sub{font-size:11px;color:var(--bs-text-4);}
.bs-wsrow__actions{flex:none;display:flex;align-items:center;gap:6px;padding-top:1px;flex-wrap:wrap;justify-content:flex-end;}
.bs-wsrow__btn{height:26px;padding:0 10px;font-size:12px;white-space:nowrap;}
.bs-wsrow__forget{
  height:26px;padding:0 4px;border:0;background:transparent;color:var(--bs-text-4);
  font:inherit;font-size:11.5px;cursor:pointer;
}
.bs-wsrow__forget:hover{color:var(--bs-text-2);text-decoration:underline;}
/* 展开的文件清单：贴着这一行缩进，别和下一行的工作区混在一起 */
.bs-wsitem__files{margin:0 10px 8px 20px;padding:2px 0 2px 10px;border-left:2px solid var(--bs-surface-3);}
.bs-wsitem__more{margin:4px 0 0;font-size:11px;color:var(--bs-text-4);}
.bs-rule{margin-top:14px;padding-top:12px;border-top:1px solid var(--bs-surface-2);}
.bs-rule__text{
  margin:10px 0 0;padding:10px 12px;border-radius:9px;background:var(--bs-surface-1);
  color:var(--bs-text-2);font:11.5px/1.7 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  white-space:pre-wrap;word-break:break-word;
}
.bs-wlmenu{position:relative;}
.bs-wlmenu__toggle{
  width:24px;height:26px;border:0;border-radius:7px;background:var(--bs-surface-2);
  color:var(--bs-text-3);font-size:11px;line-height:1;cursor:pointer;
}
.bs-wlmenu__toggle:hover{background:var(--bs-surface-3);color:var(--bs-text-1);}
.bs-wlmenu__toggle[aria-expanded="true"]{background:var(--bs-surface-3);color:var(--bs-text-1);}
.bs-wlmenu__body{
  position:absolute;top:30px;right:0;z-index:6;min-width:112px;padding:4px;
  border-radius:9px;background:var(--bs-surface-0);box-shadow:0 12px 28px -10px rgba(15,23,42,.32);
}
.bs-wlmenu__item{
  display:block;width:100%;padding:6px 9px;border:0;border-radius:6px;background:transparent;
  color:var(--bs-text-2);font:inherit;font-size:12px;text-align:left;white-space:nowrap;cursor:pointer;
}
.bs-wlmenu__item:hover{background:var(--bs-surface-1);color:var(--bs-text-1);}
.bs-wlchip{
  display:inline-flex;align-items:center;height:26px;padding:0 10px;border:0;border-radius:7px;
  background:var(--bs-brand-50);color:var(--bs-brand-700);
  font:inherit;font-size:12px;white-space:nowrap;cursor:pointer;
}
.bs-wlchip__ghost{display:none;color:var(--bs-text-3);}
.bs-wlchip:hover .bs-wlchip__label{display:none;}
.bs-wlchip:hover .bs-wlchip__ghost{display:inline;}
.bs-root[data-scheme="dark"] .bs-wlchip{background:rgba(16,185,129,.14);color:#6ee7b7;}
.bs-readonly{margin-top:6px;}
/* 蓝卡的第二组（本机插件）和 DSH 内置之间隔一条线 */
.bs-groupdivider{margin:6px 0 6px;border-top:1px solid var(--bs-surface-2);}

.bs-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;margin-bottom:18px;}
.bs-head__text{min-width:0;}
.bs-h1{margin:0;font-size:24px;font-weight:600;line-height:1.35;color:var(--bs-text-1);letter-spacing:0;}
.bs-sub{margin:6px 0 0;font-size:13px;color:var(--bs-text-3);}

.bs-search{display:flex;align-items:center;gap:8px;margin:0 0 14px;}
.bs-search__input{
  flex:1;min-width:0;height:36px;padding:0 12px;border-radius:10px;
  border:0;background:#f8fafc;color:var(--bs-text-1);
  box-shadow:inset 0 0 0 1px #f3f4f6;
  outline:0;transition:background .14s ease,box-shadow .14s ease;
  font:13px/1 -apple-system,"PingFang SC","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif;
}
.bs-search__input::placeholder{color:var(--bs-text-4);}
.bs-search__input:focus{background:#fff;box-shadow:inset 0 0 0 1px rgba(16,185,129,.40);}
.bs-root[data-scheme="dark"] .bs-search__input{background:#242424;box-shadow:inset 0 0 0 1px #343434;}
.bs-root[data-scheme="dark"] .bs-search__input:focus{background:#242424;box-shadow:inset 0 0 0 1px rgba(16,185,129,.5);}

.bs-card{background:var(--bs-surface-0);border-radius:12px;box-shadow:var(--bs-elev-1);padding:16px 18px;margin-bottom:14px;transition:box-shadow .14s ease;}
.bs-card:hover{box-shadow:var(--bs-elev-2);}
.bs-summary{display:flex;align-items:center;justify-content:space-between;gap:20px;}
.bs-summary__text{min-width:0;}
.bs-summary__side{display:flex;align-items:center;gap:12px;flex:none;}
.bs-h2{margin:0;font-size:15px;font-weight:600;line-height:1.5;color:var(--bs-text-1);}
.bs-h3{margin:0;font-size:15px;font-weight:600;line-height:1.5;color:var(--bs-text-1);}
.bs-p{margin:6px 0 0;font-size:12px;line-height:1.6;color:var(--bs-text-3);}

.bs-tag{display:inline-flex;align-items:center;height:22px;padding:0 9px;border-radius:999px;
  background:var(--bs-surface-2);color:#4b5563;font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap;}
.bs-tag--accent{background:var(--bs-brand-50);color:var(--bs-brand-700);}

.bs-row{display:flex;align-items:center;gap:12px;margin-top:12px;}

.bs-btn{height:32px;padding:0 14px;display:inline-flex;align-items:center;justify-content:center;gap:6px;
  border:0;border-radius:10px;font-family:inherit;font-size:13px;font-weight:600;letter-spacing:0;
  cursor:pointer;transition:background .14s ease,box-shadow .14s ease;}
.bs-btn--ghost{background:var(--bs-brand-50);color:var(--bs-brand-800);}
.bs-btn--ghost:hover{background:var(--bs-brand-100);}
.bs-btn--plain{background:var(--bs-surface-2);color:var(--bs-text-2);}
.bs-btn--plain:hover{background:var(--bs-surface-3);}
.bs-btn:disabled{opacity:.45;cursor:not-allowed;}
.bs-btn:focus-visible{outline:2px solid var(--bs-brand-600);outline-offset:2px;}

.bs-list{display:block;}

.bs-cmd{position:relative;display:block;background:var(--bs-surface-0);border-radius:12px;
  box-shadow:var(--bs-elev-1);padding:14px 16px;margin-bottom:10px;cursor:pointer;
  transition:box-shadow .14s ease,background .14s ease;}
.bs-cmd:hover{box-shadow:var(--bs-elev-2);}
.bs-cmd:has(.bs-cmd__input:focus-visible){outline:2px solid var(--bs-brand-600);outline-offset:2px;}
.bs-cmd__input{position:absolute;width:1px;height:1px;opacity:0;pointer-events:none;}

.bs-cmd__top{display:flex;align-items:center;gap:10px;}
.bs-cmd__name{font:600 13px/1.45 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  color:var(--bs-brand-700);background:var(--bs-brand-50);border-radius:999px;padding:3px 10px;white-space:nowrap;}
.bs-cmd__title{flex:1;min-width:0;font-size:15px;font-weight:600;color:var(--bs-text-1);
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.bs-cmd__desc{display:block;margin-top:8px;font-size:12px;line-height:1.6;color:var(--bs-text-3);}
.bs-cmd__hint{display:block;margin-top:4px;font:400 11.5px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  color:var(--bs-text-4);}

.bs-cmd__input:not(:checked) ~ .bs-cmd__top .bs-cmd__title{color:var(--bs-text-4);font-weight:500;}
.bs-cmd__input:not(:checked) ~ .bs-cmd__top .bs-cmd__name{background:var(--bs-surface-2);color:var(--bs-text-4);}
.bs-cmd__input:disabled ~ .bs-cmd__top .bs-switch{opacity:.45;}

/* 内置指令：卡片本身保持原样式（白底绿系），只把开关和代码名做成蓝色 */
.bs-cmd--builtin .bs-cmd__name{color:#1d4ed8;background:#dbeafe;}
.bs-cmd--builtin .bs-switch{background:#c7ddfb;}
.bs-cmd--builtin .bs-cmd__input:checked ~ .bs-cmd__top .bs-switch{background:#3b82f6;}
.bs-cmd--builtin .bs-cmd__input:not(:checked) ~ .bs-cmd__top .bs-cmd__name{background:#e3eefc;color:#93c5fd;}
.bs-root[data-scheme="dark"] .bs-cmd--builtin .bs-cmd__name{color:#93c5fd;background:#1e3358;}
.bs-root[data-scheme="dark"] .bs-cmd--builtin .bs-switch{background:#28436b;}

/* 只读卡片（技能）：没有开关，别做点击反馈 */
.bs-cmd--static{cursor:default;}
.bs-cmd--static:hover{box-shadow:var(--bs-elev-1);}

.bs-switch{position:relative;flex:none;width:44px;height:26px;border-radius:999px;
  background:var(--bs-switch-off);transition:background .18s ease;}
.bs-switch i{position:absolute;top:3px;left:3px;width:20px;height:20px;border-radius:999px;
  background:#fff;box-shadow:0 1px 3px rgba(15,23,42,.22);
  transition:transform .18s cubic-bezier(.2,.8,.3,1);}
.bs-cmd__input:checked ~ .bs-cmd__top .bs-switch{background:var(--bs-brand-500);}
.bs-cmd__input:checked ~ .bs-cmd__top .bs-switch i{transform:translateX(18px);}
.bs-root[data-scheme="dark"] .bs-switch i{background:#d8d8d8;}

.bs-note{margin:0 0 14px;padding:10px 14px;border-radius:12px;font-size:13px;
  background:var(--bs-brand-50);color:var(--bs-brand-800);}
.bs-note--error{background:#fef2f2;color:#b91c1c;}
.bs-root[data-scheme="dark"] .bs-note--error{background:#2e1b1b;color:#fca5a5;}

.bs-foot{margin:18px 0 0;font-size:11.5px;line-height:1.6;color:var(--bs-text-4);}

.bs-gloss{margin-top:6px;}
.bs-group{margin-top:16px;}
.bs-group:first-of-type{margin-top:12px;}
.bs-group__title{margin:0 0 4px;font-size:12px;font-weight:600;color:var(--bs-text-3);letter-spacing:0;}
.bs-items{margin:0;padding:0;list-style:none;}
.bs-item{display:block;padding:8px 10px;border-radius:10px;transition:background .14s ease;}
.bs-item:hover{background:var(--bs-surface-1);}
.bs-item__head{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;}
.bs-item__name{font:600 12.5px/1.45 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  color:var(--bs-brand-700);word-break:break-word;}
.bs-item__title{font-size:13px;font-weight:500;color:var(--bs-text-1);}
.bs-item__text{display:block;margin-top:2px;font-size:12px;line-height:1.6;color:var(--bs-text-3);}

.bs-skel{height:76px;border-radius:12px;background:var(--bs-surface-2);margin-bottom:10px;
  animation:bs-breathe 1.4s ease-in-out infinite;}
@keyframes bs-breathe{0%,100%{opacity:1}50%{opacity:.6}}

.bs-error{box-shadow:inset 0 0 0 1px rgba(185,28,28,.18), var(--bs-elev-1);}

@media (prefers-reduced-motion: reduce){
  .bs-root *{animation:none !important;transition:none !important;}
}
`

    /* ------------------------------------------------------------------ */
    /* 「+」：接管原生那颗按钮 + 浮层面板（空壳子）                        */
    /* ------------------------------------------------------------------ */

    /**
     * 认出输入卡片左侧那颗原生「+」，特征：
     *  - `aria-haspopup="listbox"`（它打开命令菜单）；
     *  - 后面紧跟一个隐藏的 `<input type="file">`，或者
     *  - 往上几层能找到 `[data-composer-overlay]` 这个输入卡片的浮层锚点。
     *
     * 不另画一颗按钮：接管原生的点击，位置、大小、悬停都由 DSH 自己给，
     * 也就没有"两个 +"和跟着输入框乱跑的问题。
     */
    function isComposerAddButton(node) {
      if (!node || node.tagName !== 'BUTTON') return false
      if (node.getAttribute('aria-haspopup') !== 'listbox') return false
      const next = node.nextElementSibling
      if (next && next.tagName === 'INPUT' && next.type === 'file') return true
      let host = node.parentElement
      for (let depth = 0; depth < 4 && host; depth += 1) {
        if (host.querySelector('[data-composer-overlay]')) return true
        host = host.parentElement
      }
      return false
    }

    /** 从按钮往上找这张输入卡片的浮层锚点（`[data-composer-overlay]`）。 */
    function composerAnchorOf(button) {
      let host = button.parentElement
      for (let depth = 0; depth < 4 && host; depth += 1) {
        const anchor = host.querySelector('[data-composer-overlay]')
        if (anchor) return anchor
        host = host.parentElement
      }
      return null
    }

    /**
     * 这个会话跑的是哪个预置。
     * 客户端会话对象上带着 `agentPreset`（字符串 id），拿不到就返回 undefined：
     * 宁可不接管，也不要在别的模式里把原生的「+」菜单吃掉。
     */
    /** 预置投影可能是字符串，也可能是 `{ id }`；统一成 id。 */
    function presetIdOfValue(value) {
      if (typeof value === 'string') return value
      if (value && typeof value.id === 'string') return value.id
      return undefined
    }

    function presetOfSession(sessions, sessionId) {
      try {
        const scope = sessions.scope(sessionId)
        if (!scope) return undefined
        const session = sessions.sessionOf(scope)
        if (!session) return undefined

        const projections = session.projections
        if (projections && typeof projections.faceOf === 'function') {
          const face = projections.faceOf('agentPreset')
          if (face && typeof face.getSnapshot === 'function') {
            return presetIdOfValue(face.getSnapshot())
          }
        }
      } catch {
        /* 服务还没就绪或接口变了：当作不是本模式 */
      }
      return undefined
    }

    /**
     * 捕获阶段拦下「+」的点击：不再弹原生菜单，改开本面板。
     * 只拦已经由本模式会话标记过的输入卡片（`data-bs-add` 的值是会话 id），
     * 其他模式的「+」原样放行。
     */
    function installAddTrigger() {
      const onClick = event => {
        const node = event.target
        if (!node || typeof node.closest !== 'function') return
        const button = node.closest('button')
        if (button === null || !isComposerAddButton(button) || button.disabled) return
        const anchor = composerAnchorOf(button)
        // 标记里存的是会话 id：既是「归我们管」的开关，也告诉面板该开哪一格。
        const sessionId = anchor && anchor.dataset ? anchor.dataset.bsAdd : ''
        if (!sessionId) return
        event.preventDefault()
        event.stopPropagation()
        addPanelStore.toggle(sessionId)
      }
      document.addEventListener('click', onClick, true)
      return () => document.removeEventListener('click', onClick, true)
    }

    /** 原生发送键当前是什么形态：发送 / 暂停 / 稍等 / 继续。 */
    function sendButtonKind(button) {
      if (!button) return 'send'
      if (button.hasAttribute('data-sending')) return 'sending'
      const label = (button.getAttribute('aria-label') || '').toLowerCase()
      if (/停止|stop/.test(label)) return 'stop'
      if (/继续|continue/.test(label)) return 'continue'
      if (/正在发送|sending/.test(label)) return 'sending'
      if (/排队|queue/.test(label)) return 'queue'
      if (/插话|steer/.test(label)) return 'steer'
      return 'send'
    }

    /** 胶囊上只写短词；「排队 / 插话」仍然显示「发送」，靠原生 tooltip 说明。 */
    function sendButtonLabel(kind) {
      switch (kind) {
        case 'stop': return '暂停'
        case 'sending': return '稍等'
        case 'continue': return '继续'
        default: return '发送'
      }
    }

    /**
     * 把原生那颗 34px 圆形发送键改成 28px 小胶囊，并在右侧箭头位置铺一层透明热区。
     * 热区负责打开选项浮窗：原生按钮禁用（空草稿）时也能点，不抢「发送」本身的点击。
     */
    function installSendButtons() {
      if (typeof document === 'undefined' || !document.body || typeof MutationObserver !== 'function') {
        return () => {}
      }

      const hits = new Map()
      let frame = 0
      let syncFrame = 0
      let observer = null

      const raf = typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame
        : callback => setTimeout(callback, 16)
      const cancelRaf = typeof cancelAnimationFrame === 'function'
        ? cancelAnimationFrame
        : id => clearTimeout(id)

      const updateHits = () => {
        for (const [button, hit] of hits) {
          if (!button.isConnected || !button.hasAttribute('data-bs-send-main')) {
            hit.remove()
            hits.delete(button)
            continue
          }
          const rect = button.getBoundingClientRect()
          if (rect.width <= 0 || rect.height <= 0) {
            hit.style.display = 'none'
            continue
          }
          hit.style.display = 'block'
          hit.style.left = `${Math.round(rect.right - 28)}px`
          hit.style.top = `${Math.round(rect.top)}px`
          hit.style.width = '28px'
          hit.style.height = `${Math.round(rect.height)}px`
          const card = button.closest('[data-composer-card]')
          const open = card !== null && sendMenuStore.get().openFor === card.dataset.bsSend
          hit.setAttribute('aria-expanded', open ? 'true' : 'false')
        }
      }

      const scheduleHits = () => {
        if (frame) return
        frame = raf(() => {
          frame = 0
          updateHits()
        })
      }

      const ensureHit = (button, card) => {
        let hit = hits.get(button)
        if (hit) return hit
        hit = document.createElement('button')
        hit.type = 'button'
        hit.className = 'bs-send-chevron-hit'
        hit.tabIndex = -1
        hit.setAttribute('aria-label', '发送选项')
        hit.setAttribute('aria-haspopup', 'menu')
        hit.setAttribute('aria-expanded', 'false')
        hit.style.display = 'none'
        hit.addEventListener('mousedown', event => {
          event.preventDefault()
          event.stopPropagation()
        })
        hit.addEventListener('click', event => {
          event.preventDefault()
          event.stopPropagation()
          const liveCard = button.closest('[data-composer-card]') || card
          const sessionId = liveCard && liveCard.dataset ? liveCard.dataset.bsSend : ''
          if (sessionId) sendMenuStore.toggle(sessionId)
        })
        hit.addEventListener('mouseenter', () => {
          if (!button.disabled) button.dataset.bsSendHover = 'true'
        })
        hit.addEventListener('mouseleave', () => {
          delete button.dataset.bsSendHover
        })
        document.body.appendChild(hit)
        hits.set(button, hit)
        return hit
      }

      const sessionState = card => {
        try {
          const sessionId = card.dataset.bsSend
          if (!sessionId || !composerBridge.sessions) return null
          const scope = composerBridge.sessions.scope(sessionId)
          if (!scope) return null
          const session = composerBridge.sessions.sessionOf(scope)
          const snapshot = session && typeof session.getSnapshot === 'function' ? session.getSnapshot() : null
          return { sessionId, scope, running: snapshot !== null && snapshot.running === true }
        } catch {
          return null
        }
      }

      const clickNativeStop = card => {
        const stop = Array.from(card.querySelectorAll('button[class*="_primary"]'))
          .find(button => sendButtonKind(button) === 'stop')
        if (stop) stop.click()
      }

      const cancelRunning = card => {
        const state = sessionState(card)
        if (state) {
          try {
            const conversation = state.scope.get('conversation')
            if (conversation && typeof conversation.cancel === 'function') {
              Promise.resolve(conversation.cancel()).catch(() => clickNativeStop(card))
              return
            }
          } catch {
            /* 退回原生停止键 */
          }
        }
        clickNativeStop(card)
      }

      const sync = () => {
        const cards = document.querySelectorAll('[data-composer-card][data-bs-send]')
        const seen = new Set()
        for (const card of cards) {
          const buttons = Array.from(card.querySelectorAll('button[class*="_primary"]'))
          if (buttons.length === 0) continue
          let main = null
          for (const button of buttons) {
            if (button.hasAttribute('aria-busy')) main = button
          }
          if (main === null) main = buttons[buttons.length - 1]
          const mainKind = sendButtonKind(main)
          const hasStopPartner = buttons.some(button => button !== main && sendButtonKind(button) === 'stop')
          const state = sessionState(card)
          const running = mainKind !== 'sending' && mainKind !== 'continue' && (
            (state !== null && state.running)
            || mainKind === 'stop'
            || mainKind === 'queue'
            || mainKind === 'steer'
            || hasStopPartner
          )
          // 生成中只留一颗「暂停 | ∨」：主键自己变成暂停，原生多出来的停止键藏掉。
          const displayKind = running ? 'stop' : mainKind
          const customPause = running && mainKind !== 'stop'
          for (const button of buttons) {
            if (button === main) {
              button.dataset.bsSendMain = ''
              button.dataset.bsSendKind = displayKind
              button.dataset.bsSendLabel = running ? '暂停' : sendButtonLabel(mainKind)
              button.dataset.bsSendOpen = sendMenuStore.get().openFor === card.dataset.bsSend ? 'true' : 'false'
              if (customPause) button.dataset.bsSendPause = 'true'
              else delete button.dataset.bsSendPause
              delete button.dataset.bsSendPartner
              delete button.dataset.bsSendDup
              seen.add(button)
              ensureHit(button, card)
              if (!observer && typeof ResizeObserver === 'function') {
                observer = new ResizeObserver(scheduleHits)
              }
              if (observer) observer.observe(card)
            } else {
              // 原生在生成中会再渲染一颗停止键：一律藏掉，主键负责暂停。
              button.dataset.bsSendPartner = ''
              button.dataset.bsSendDup = 'true'
              delete button.dataset.bsSendMain
              delete button.dataset.bsSendPause
              delete button.dataset.bsSendOpen
              delete button.dataset.bsSendKind
              delete button.dataset.bsSendLabel
            }
          }
        }
        for (const [button, hit] of hits) {
          if (!seen.has(button)) {
            hit.remove()
            hits.delete(button)
          }
        }
        updateHits()
        scheduleHits()
      }

      const scheduleSync = () => {
        if (syncFrame) return
        syncFrame = raf(() => {
          syncFrame = 0
          sync()
        })
      }

      // 发送态的 data-sending / aria-label 是提交瞬间加的：这一类变化必须同步改，
      // 等下一帧的话「发送中」的转圈会先闪一下，来不及换成「稍等」。
      const needsImmediateSync = records => {
        for (const record of records) {
          if (record.type === 'attributes') {
            if (record.attributeName === 'data-sending'
              || record.attributeName === 'aria-label'
              || record.attributeName === 'data-bs-send') return true
            continue
          }
          for (const node of record.addedNodes) {
            if (!node || node.nodeType !== 1 || typeof node.matches !== 'function') continue
            if (node.matches('button[class*="_primary"]') || node.querySelector('button[class*="_primary"]')) {
              return true
            }
          }
        }
        return false
      }
      const mo = new MutationObserver(records => {
        if (needsImmediateSync(records)) sync()
        else scheduleSync()
      })
      mo.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['aria-label', 'data-sending', 'disabled', 'data-bs-send'],
      })

      const unsubscribeMenu = sendMenuStore.subscribe(() => {
        for (const [button, hit] of hits) {
          const card = button.closest('[data-composer-card]')
          const open = card !== null && sendMenuStore.get().openFor === card.dataset.bsSend
          button.dataset.bsSendOpen = open ? 'true' : 'false'
          hit.setAttribute('aria-expanded', open ? 'true' : 'false')
        }
      })

      // 兜底：热区如果因为层级/布局没盖住箭头，点击仍落在原生按钮上时，
      // 在捕获阶段按坐标把它截下来，别让「点箭头」变成「发消息」。
      const onChevronClick = event => {
        const target = event.target
        if (!target || typeof target.closest !== 'function') return
        const button = target.closest('button[data-bs-send-main]')
        if (!button || button.disabled || event.detail === 0) return
        const rect = button.getBoundingClientRect()
        if (event.clientX < rect.right - 28) return
        event.preventDefault()
        event.stopPropagation()
        const card = button.closest('[data-composer-card]')
        const sessionId = card && card.dataset ? card.dataset.bsSend : ''
        if (sessionId) sendMenuStore.toggle(sessionId)
      }
      document.addEventListener('click', onChevronClick, true)

      // 生成中主键会被改成「暂停」，但原生按钮的 onClick 还是排队/发送；
      // 在捕获阶段按坐标拦下左半边，真正去 cancel 当前这一轮。
      const onPauseClick = event => {
        const target = event.target
        if (!target || typeof target.closest !== 'function') return
        const button = target.closest('button[data-bs-send-pause="true"]')
        if (!button) return
        const rect = button.getBoundingClientRect()
        if (event.clientX >= rect.right - 28) return
        event.preventDefault()
        event.stopPropagation()
        const card = button.closest('[data-composer-card]')
        if (card) cancelRunning(card)
      }
      document.addEventListener('click', onPauseClick, true)

      const onViewport = () => scheduleHits()
      window.addEventListener('resize', onViewport)
      window.addEventListener('scroll', onViewport, true)

      sync()

      return () => {
        mo.disconnect()
        if (observer) observer.disconnect()
        unsubscribeMenu()
        document.removeEventListener('click', onChevronClick, true)
        document.removeEventListener('click', onPauseClick, true)
        window.removeEventListener('resize', onViewport)
        window.removeEventListener('scroll', onViewport, true)
        if (frame) cancelRaf(frame)
        if (syncFrame) cancelRaf(syncFrame)
        for (const hit of hits.values()) hit.remove()
        hits.clear()
      }
    }

    /**
     * 「按 Ctrl + Enter 发送」模式：裸 Enter 走 Lexical 的换行命令，Ctrl/Cmd+Enter 仍交给原生发送。
     * 这里只拦输入框里的 Enter；聊天区、搜索框、输入法选词都不碰。
     */
    function installSendKeyBehavior() {
      const insertLineBreak = root => {
        const editor = root && root.__lexicalEditor
        if (editor && typeof editor.dispatchCommand === 'function'
          && editor._commands && typeof editor._commands.keys === 'function') {
          for (const command of editor._commands.keys()) {
            if (command && command.type === 'INSERT_LINE_BREAK_COMMAND') {
              try {
                if (editor.dispatchCommand(command, false)) return true
              } catch {
                /* 退回 DOM 命令 */
              }
              break
            }
          }
        }
        try {
          if (document.execCommand('insertLineBreak')) return true
        } catch {
          /* 退回纯文本换行 */
        }
        try {
          return document.execCommand('insertText', false, '\n')
        } catch {
          return false
        }
      }

      const onKeyDown = event => {
        if (sendKeyStore.get() !== 'ctrl-enter') return
        if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return
        if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
        const target = event.target
        if (!target || typeof target.closest !== 'function') return
        const root = target.closest('[data-composer-card] [contenteditable="true"]')
        if (!root || root.getAttribute('contenteditable') !== 'true') return
        if (root.hasAttribute('data-composer-composing')) return
        const card = root.closest('[data-composer-card]')
        if (!card || !card.dataset.bsSend) return
        // 斜杠指令 / @ 引用菜单开着时，Enter 是「选中这一项」，不能被换成换行。
        if (document.querySelector('[data-trigger-menu]')) return
        event.preventDefault()
        event.stopPropagation()
        if (event.repeat) return
        insertLineBreak(root)
      }

      document.addEventListener('keydown', onKeyDown, true)
      return () => document.removeEventListener('keydown', onKeyDown, true)
    }

    function AddPanel(props) {
      const scheme = useScheme()
      // 预置投影是响应式的：会话里就地换预置时，「+」的接管和面板一起跟上。
      const projectedPreset = typeof props.useProjection === 'function'
        ? props.useProjection('agentPreset')
        : undefined
      const snapshot = React.useSyncExternalStore(addPanelStore.subscribe, addPanelStore.get, addPanelStore.get)
      const [active, setActive] = useState('file')
      const panelRef = useRef(null)
      const markerRef = useRef(null)
      const injectedPresetId = props === null || props === undefined ? undefined : props.presetId
      const presetId = presetIdOfValue(projectedPreset) ?? injectedPresetId
      const sessionId = props === null || props === undefined ? undefined : props.sessionId
      const inputActions = props === null || props === undefined ? undefined : props.inputActions
      const open = typeof sessionId === 'string' && sessionId !== '' && snapshot.openFor === sessionId
      const openedAt = useRef(0)

      // 浮窗贴在原生「+」正上方、左边缘和「+」对齐；放不下就夹进视口。
      // 直接改 DOM style，不走 state：少一次重渲染，也避免重渲染时闪一下。
      const usePanelLayout = React.useLayoutEffect || useEffect
      usePanelLayout(() => {
        if (!open) return undefined
        openedAt.current = Date.now()
        const place = () => {
          const panel = panelRef.current
          try {
            const anchor = panel && typeof panel.closest === 'function'
              ? panel.closest('[data-composer-overlay]')
              : null
            if (!panel || !anchor) return
            // 找 DSH 原生那颗「+」：浮窗对齐它，而不是对齐右下角的浮层锚点。
            const card = anchor.closest('[data-composer-card]')
            let button = null
            if (card) {
              for (const candidate of card.querySelectorAll('button[aria-haspopup="listbox"]')) {
                if (isComposerAddButton(candidate)) {
                  button = candidate
                  break
                }
              }
            }
            const buttonRect = (button || anchor).getBoundingClientRect()
            // 用 offsetParent 的坐标算：输入卡片可能有 transform，position:fixed 会被它带跑。
            const parent = panel.offsetParent || document.body
            const parentRect = parent.getBoundingClientRect()
            const width = panel.offsetWidth || 560
            const height = panel.offsetHeight || 376
            const margin = 10
            const minLeft = 8 - parentRect.left
            const maxLeft = Math.max(minLeft, window.innerWidth - 8 - width - parentRect.left)
            let left = buttonRect.left - parentRect.left
            if (left < minLeft) left = minLeft
            if (left > maxLeft) left = maxLeft
            const minTop = 8 - parentRect.top
            let top = buttonRect.top - parentRect.top - height - margin
            if (top < minTop) top = minTop
            panel.style.position = 'absolute'
            panel.style.left = `${Math.round(left)}px`
            panel.style.top = `${Math.round(top)}px`
            panel.style.bottom = 'auto'
            panel.style.right = 'auto'
          } catch {
            /* 定位失败就保留 CSS 默认位置 */
          }
        }
        const onScroll = (event) => {
          const panel = panelRef.current
          if (panel && event.target instanceof Node && panel.contains(event.target)) return
          place()
        }
        place()
        // 输入框随正文长高时「+」会移动，跟着重算，别让浮窗飘走。
        let observer = null
        try {
          const panel = panelRef.current
          const anchor = panel && typeof panel.closest === 'function'
            ? panel.closest('[data-composer-overlay]')
            : null
          const card = anchor ? anchor.closest('[data-composer-card]') : null
          if (card && typeof ResizeObserver === 'function') {
            observer = new ResizeObserver(() => place())
            observer.observe(card)
          }
        } catch {
          observer = null
        }
        window.addEventListener('resize', place)
        window.addEventListener('scroll', onScroll, true)
        return () => {
          if (observer !== null) observer.disconnect()
          window.removeEventListener('resize', place)
          window.removeEventListener('scroll', onScroll, true)
        }
      }, [open])

      // 每个会话的输入卡片自己举手：是不是本模式。标记值就是会话 id。
      useEffect(() => {
        const marker = markerRef.current
        if (!marker || typeof marker.closest !== 'function') return undefined
        const anchor = marker.closest('[data-composer-overlay]')
        if (!anchor) return undefined
        const canOpen = presetId === PRESET_ID && typeof sessionId === 'string' && sessionId !== ''
        if (canOpen) anchor.dataset.bsAdd = sessionId
        else delete anchor.dataset.bsAdd
        return () => {
          if (anchor.dataset.bsAdd === sessionId) delete anchor.dataset.bsAdd
          addPanelStore.closeFor(sessionId)
        }
      }, [presetId, sessionId])

      useEffect(() => {
        if (!open) return undefined

        const onPointerDown = (event) => {
          // 刚打开的这一下别被当成「点外面」：某些输入法/触控板会补发一次 mousedown。
          if (Date.now() - openedAt.current < 250) return
          const panel = panelRef.current
          if (panel && panel.contains(event.target)) return
          const button = event.target && typeof event.target.closest === 'function'
            ? event.target.closest('button')
            : null
          // 点本格「+」交给 click 处理（开 / 关）；点别人的「+」则先收起自己。
          if (button !== null && isComposerAddButton(button)) {
            const ownAnchor = panel && typeof panel.closest === 'function'
              ? panel.closest('[data-composer-overlay]')
              : null
            if (ownAnchor !== null && composerAnchorOf(button) === ownAnchor) return
          }
          addPanelStore.closeFor(sessionId)
        }
        const onKeyDown = (event) => {
          if (event.key === 'Escape') addPanelStore.closeFor(sessionId)
        }

        document.addEventListener('mousedown', onPointerDown, true)
        document.addEventListener('keydown', onKeyDown, true)
        return () => {
          document.removeEventListener('mousedown', onPointerDown, true)
          document.removeEventListener('keydown', onKeyDown, true)
        }
      }, [open, sessionId])

      // 打开时读一次：指令与技能来自 /state，预置清单来自 /diagnostics。
      // 只读，不发任何会改状态的请求。
      const [data, setData] = useState(null)
      const [loadError, setLoadError] = useState('')

      useEffect(() => {
        if (!open) return undefined
        let cancelled = false
        setData(null)
        setLoadError('')

        const read = path => call(path).then(
          value => ({ value }),
          error => ({ error: error && error.message ? error.message : String(error) }),
        )

        Promise.all([read('/state'), read('/diagnostics')]).then(([panelState, diagnostics]) => {
          if (cancelled) return
          if (panelState.error !== undefined) {
            setLoadError(panelState.error)
            return
          }
          const value = panelState.value || {}
          const diagnosticsValue = diagnostics.value || {}
          setData({
            commands: Array.isArray(value.commands) ? value.commands : [],
            skills: value.glossary && Array.isArray(value.glossary.skills) ? value.glossary.skills : [],
            presets: Array.isArray(diagnosticsValue.presets) ? diagnosticsValue.presets : [],
            builtins: value.glossary && Array.isArray(value.glossary.builtins) ? value.glossary.builtins : [],
            builtinState: value.builtins || {},
            skillState: value.skills || {},
          })
        })

        return () => {
          cancelled = true
        }
      }, [open])

      // 标记用的隐形容器要和面板一起常驻：关着的时候也得知道这张卡片归不归我们管。
      const marker = h('span', { ref: markerRef, hidden: true, 'aria-hidden': true })

      /* ---------- 文件区：拖 / 点 / 粘贴 ---------- */

      const [files, setFiles] = useState([])
      const [libraryDir, setLibraryDir] = useState('')
      const [fileBusy, setFileBusy] = useState(false)
      const [fileError, setFileError] = useState('')
      const [commandError, setCommandError] = useState('')
      const [query, setQuery] = useState('')
      const [dragState, setDragState] = useState('idle')
      const pickRef = useRef(null)
      const droppedAt = useRef(0)

      // 切分区或重新打开时清空搜索，免得「搜过指令再点技能」看到空列表。
      useEffect(() => {
        setQuery('')
      }, [open, active])

      // 每次重新打开都从干净的错误状态开始，别把上次的报错留在面板上。
      useEffect(() => {
        if (!open) return
        setFileError('')
        setCommandError('')
      }, [open])

      // 资料库按会话的工作区推导：问 Host 要这一张输入卡片对应的目录。
      const refreshFiles = useCallback(async () => {
        if (typeof sessionId !== 'string' || sessionId === '') return
        try {
          const result = await call(`/files?sessionId=${encodeURIComponent(sessionId)}`)
          setFiles(Array.isArray(result.files) ? result.files : [])
          setLibraryDir(typeof result.dir === 'string' ? result.dir : '')
        } catch (error) {
          setFileError(error && error.message ? error.message : String(error))
        }
      }, [sessionId])

      useEffect(() => {
        if (!open) return
        refreshFiles()
      }, [open, refreshFiles])


      const uploadFiles = useCallback(async (list, asShot) => {
        const all = Array.from(list || [])
        if (all.length === 0) return
        if (all.length > MAX_FILES_PER_BATCH) {
          setFileError(`一次最多添加 ${MAX_FILES_PER_BATCH} 个文件，请分批添加。`)
          return
        }
        const picked = all

        // 图片交给 DSH 原生附件 file input；普通文件存资料库后再插卡片。
        // 图片和文件可以混在一批里，各自走各自的入口。
        const imageFiles = picked.filter(file => /^image\//i.test(file.type) || isImageName(file.name))
        const fileFiles = picked.filter(file => !(/^image\//i.test(file.type) || isImageName(file.name)))
        if (imageFiles.length > 0) {
          if (!addImageFilesToComposer(sessionId, inputActions, imageFiles, markerRef.current)) {
            setFileError('没找到 DSH 原生的附件入口，图片没加上；刷新页面再试。')
            return
          }
        }
        if (fileFiles.length === 0) {
          addPanelStore.closeFor(sessionId)
          return
        }

        setFileBusy(true)
        setFileError('')
        let failed = false
        try {
          for (const file of fileFiles) {
            // 这个面板只处理普通文件：存本地目录 + 插纯文本 @path，不挂附件。
            const onDisk = hostPathOf(file)
            let item = null
            if (onDisk !== '') {
              item = { kind: 'path', path: onDisk, name: file.name }
            } else {
              try {
                item = {
                  kind: 'blob',
                  name: file.name,
                  mime: file.type || '',
                  data: await readAsBase64(file),
                }
              } catch (error) {
                setFileError(error && error.message ? error.message : String(error))
                failed = true
                continue
              }
            }

            let saved = null
            try {
              const result = await call('/files', { sessionId, items: [item] })
              saved = Array.isArray(result.saved) ? result.saved[0] : null
            } catch (error) {
              setFileError(error && error.message ? error.message : String(error))
              failed = true
              continue
            }
            if (!saved) {
              setFileError('文件没存进目录，后面都没做。')
              failed = true
              continue
            }

            const display = file.name || saved.name
            const mention = formatPathMention(saved.path) || saved.path
            if (!insertFileCard(sessionId, inputActions, display, saved.path, false)
              && !insertPlainPlaceholder(inputActions, mention)) {
              setFileError(`${display} 已存到目录，但没能插进输入框；可以手动 @ 它。`)
              failed = true
            }
          }
          await refreshFiles()
          if (!failed) addPanelStore.closeFor(sessionId)
        } finally {
          setFileBusy(false)
        }
      }, [sessionId, inputActions, refreshFiles])

      const uploadUrls = useCallback(async (urls) => {
        const all = Array.from(urls || [])
        if (all.length === 0) return
        if (all.length > MAX_FILES_PER_BATCH) {
          setFileError(`一次最多添加 ${MAX_FILES_PER_BATCH} 个文件，请分批添加。`)
          return
        }
        const list = all
        setFileBusy(true)
        setFileError('')
        let failed = false
        try {
          for (const url of list) {
            let saved = null
            try {
              const result = await call('/files', { sessionId, items: [{ kind: 'url', url }] })
              saved = Array.isArray(result.saved) ? result.saved[0] : null
            } catch (error) {
              setFileError(error && error.message ? error.message : String(error))
              failed = true
              continue
            }
            if (!saved) {
              failed = true
              continue
            }
            const image = isImageName(saved.name)
            if (!image) {
              // 链接文件只插纯文本 @path，由 AI 需要时读取。
              const mention = formatPathMention(saved.path) || saved.path
              if (!insertFileCard(sessionId, inputActions, saved.name, saved.path, false)
                && !insertPlainPlaceholder(inputActions, mention)) {
                setFileError(`${saved.name} 已存到目录，但没能插进输入框；可以手动 @ 它。`)
                failed = true
              }
              continue
            }
            if (typeof saved.size === 'number' && saved.size > MAX_INLINE_READ_BYTES) {
              setFileError(`${saved.name} 有 ${fileSize(saved.size)}，链接图片太大，没有拉回浏览器；文件已存到本地目录。`)
              failed = true
              continue
            }
            let file = null
            try {
              const response = await fetch(`${API}/files/raw?sessionId=${encodeURIComponent(sessionId)}&path=${encodeURIComponent(saved.path)}`, {
                headers: { accept: 'application/octet-stream' },
              })
              if (response.ok) {
                const blob = await response.blob()
                file = new File([blob], saved.name, { type: blob.type || 'image/png' })
              }
            } catch {
              file = null
            }
            if (file === null) {
              setFileError(`${saved.name} 已存到目录，但链接图片没能拉回浏览器。`)
              failed = true
              continue
            }
            if (!addImageFilesToComposer(sessionId, inputActions, [file], markerRef.current)) {
              setFileError(`${saved.name} 已拉回浏览器，但没能交给原生附件入口；请直接粘贴图片。`)
              failed = true
              continue
            }
          }
          await refreshFiles()
          if (!failed) addPanelStore.closeFor(sessionId)
        } finally {
          setFileBusy(false)
        }
      }, [sessionId, inputActions, refreshFiles])

      // 面板里的 Ctrl+V：只认图片，且只处理落在面板里的粘贴；输入框里的图片交给下面那支监听。
      useEffect(() => {
        if (!open || active !== 'file') return undefined
        const onPaste = (event) => {
          const node = event.target
          if (!node || typeof node.closest !== 'function' || !node.closest('.bs-add-panel')) return
          const images = imageFilesFromClipboard(event.clipboardData)
          if (images.length === 0) return
          event.preventDefault()
          event.stopPropagation()
          uploadFiles(images, true)
        }
        document.addEventListener('paste', onPaste, true)
        return () => document.removeEventListener('paste', onPaste, true)
      }, [open, active, uploadFiles])

      // 看图层跟输入卡片的频繁重渲染解耦：只在换会话/卸载时关，
      // 否则 inputActions 一变，刚打开的浮层就会被 effect cleanup 收掉。
      useEffect(() => () => destroyChipLightbox(), [sessionId])

      // 输入卡片里的粘贴/拖放：只截图片，转交原生附件 input 并补胶囊；
      // 文字、表格、普通文件、链接都放行给 DSH 自己处理。
      useEffect(() => {
        if (typeof sessionId !== 'string' || sessionId === '' || presetId !== PRESET_ID) return undefined

        /** 卡片当前是否真的在页面上（隐藏会话的 composer 不参与拦截）。 */
        const cardVisible = (card) => {
          try {
            const rect = card.getBoundingClientRect()
            return rect.width > 0 && rect.height > 0
          } catch {
            return false
          }
        }

        /** 这张会话对应的输入卡片；浮层锚点不一定和卡片同一层，找不到时单卡片兜底。 */
        const ownComposerCard = () => {
          try {
            const marker = markerRef.current
            const card = marker ? composerCardNear(marker) : null
            if (card !== null && cardVisible(card)) return card
            const cards = Array.from(document.querySelectorAll('[data-composer-card]'))
            const single = cards.length === 1 ? cards[0] : null
            return single !== null && cardVisible(single) ? single : null
          } catch {
            return null
          }
        }

        /** 已经看到过系统文件拖拽：mouseup 时用它兜底关掉 DSH 可能残留的遮罩。 */
        let sawFileDrag = false
        const closeDragOverlay = () => {
          try {
            window.dispatchEvent(new Event('dragend'))
          } catch {
            /* 只是收尾，失败不影响输入 */
          }
        }
        const scheduleDragClose = () => {
          window.setTimeout(closeDragOverlay, 0)
        }

        /** 只有系统文件拖拽才归我们；DSH 内部拖拽（x-dsh-file）放行。 */
        const fileDragOf = (event) => {
          const transfer = event.dataTransfer
          if (!transfer) return null
          let types
          try {
            types = Array.from(transfer.types || [])
          } catch {
            return null
          }
          if (!types.includes('Files') || types.includes('application/x-dsh-file')) return null
          return transfer
        }

        const onPaste = (event) => {
          if (event.defaultPrevented) return
          const target = event.target
          if (!target || typeof target.closest !== 'function') return
          if (target.closest('.bs-add-panel')) return
          const card = ownComposerCard()
          if (card === null || composerCardOf(target) !== card) return
          const all = Array.from((event.clipboardData && event.clipboardData.files) || [])
          if (all.length === 0) return
          if (all.length > MAX_FILES_PER_BATCH) {
            event.preventDefault()
            event.stopPropagation()
            showPathToast(`一次最多添加 ${MAX_FILES_PER_BATCH} 个文件，请分批粘贴。`, 'error')
            return
          }
          const images = all.filter(file => /^image\//i.test(file.type) || isImageName(file.name))
          const files = all.filter(file => !(/^image\//i.test(file.type) || isImageName(file.name)))
          const paths = files.map(hostPathOf)
          const canImages = images.length === 0 || nativeFileInputOf(card) !== null
          const canFiles = files.length === 0
            || (referenceEventReady(sessionId) && paths.every(value => value !== ''))
          // 有一类接不住就整单交还 DSH 原生，别只处理一半。
          if (!canImages || !canFiles) return
          event.preventDefault()
          event.stopPropagation()
          if (images.length > 0) {
            if (addImageFilesToComposer(sessionId, inputActions, images, card)) {
              addPanelStore.closeFor(sessionId)
            } else {
              showPathToast('图片没加上：没找到原生附件入口', 'error')
            }
          }
          if (files.length > 0) {
            void insertCopiedFileCards(sessionId, inputActions, files, paths, new Set())
          }
        }

        // 文件拖拽全部在捕获阶段吃掉：DSH 的全屏「拖到这里」遮罩不会弹出来。
        const onDragCatch = (event) => {
          if (fileDragOf(event) === null) return
          sawFileDrag = true
          if (ownComposerCard() === null) return
          const target = event.target
          const inPanel = target && typeof target.closest === 'function' && target.closest('.bs-add-panel')
          // 面板自己的 dragover 要留着画高亮；dragenter 仍然拦掉，免得把 DSH 遮罩叫起来。
          if (inPanel && event.type !== 'dragenter') return
          event.preventDefault()
          event.stopPropagation()
          if (event.type === 'dragover' && event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
        }

        const onDrop = (event) => {
          // 多个面板实例同时挂监听时，只让第一个真正处理。
          if (event.__bsHandled === true) return
          const transfer = fileDragOf(event)
          if (transfer === null) return
          const card = ownComposerCard()
          if (card === null) return
          const target = event.target
          if (target && typeof target.closest === 'function' && target.closest('.bs-add-panel')) return
          const files = Array.from(transfer.files || [])
          if (files.length === 0) return
          if (files.length > MAX_FILES_PER_BATCH) {
            event.__bsHandled = true
            event.preventDefault()
            event.stopPropagation()
            showPathToast(`一次最多添加 ${MAX_FILES_PER_BATCH} 个文件，请分批拖入。`, 'error')
            sawFileDrag = false
            scheduleDragClose()
            return
          }
          const images = files.filter(file => /^image\//i.test(file.type) || isImageName(file.name))
          const plainFiles = files.filter(file => !(/^image\//i.test(file.type) || isImageName(file.name)))
          const paths = plainFiles.map(hostPathOf)
          const directories = droppedDirectoriesOf(transfer, files)
          const canImages = images.length === 0 || nativeFileInputOf(card) !== null
          const canFiles = plainFiles.length === 0
            || (referenceEventReady(sessionId) && paths.every(value => value !== ''))
          // 有一类接不住就整单交还 DSH 原生，别只处理一半。
          if (!canImages || !canFiles) return
          event.__bsHandled = true
          event.preventDefault()
          event.stopPropagation()
          if (images.length > 0) {
            if (addImageFilesToComposer(sessionId, inputActions, images, card)) {
              addPanelStore.closeFor(sessionId)
            } else {
              showPathToast('图片没加上：没找到原生附件入口', 'error')
            }
          }
          if (plainFiles.length > 0) {
            void insertCopiedFileCards(
              sessionId,
              inputActions,
              plainFiles,
              paths,
              directories,
            )
          }
          sawFileDrag = false
          scheduleDragClose()
        }

        // 任何一次 drop / mouseup 都兜底关一次遮罩：丢了 drop 事件也不至于把界面占死。
        const onAnyDrop = () => {
          sawFileDrag = false
          scheduleDragClose()
        }
        const onAnyMouseUp = () => {
          if (!sawFileDrag) return
          sawFileDrag = false
          window.setTimeout(closeDragOverlay, 80)
        }

        // 胶囊被原生 Backspace / Delete 删掉后，状态监听偶尔晚一拍；这里按 DOM 再核对一次。
        const onReconcileImages = (event) => {
          if (event.type === 'keyup' && event.key !== 'Backspace' && event.key !== 'Delete') return
          closeChipPreview()
          const card = ownComposerCard()
          if (card === null) return
          stampChips(card)
          window.setTimeout(() => {
            try {
              reconcileImageAttachments(sessionId, card)
            } catch {
              /* 核对失败不影响输入 */
            }
          }, 40)
        }

        // 胶囊左侧图标的幽灵 ×：点在图标区域时删掉这条胶囊，再核对附件。
        const onChipDeleteClick = (event) => {
          const target = event.target
          if (!target || typeof target.closest !== 'function') return
          const chip = target.closest('[data-composer-chip="reference"]')
          if (!chip) return
          const card = ownComposerCard()
          if (card === null || !card.contains(chip)) return
          const rect = chip.getBoundingClientRect()
          if (event.clientX > rect.left + 30) return
          const label = chipLabelOf(chip)
          if (label === '') return
          closeChipPreview()
          event.preventDefault()
          event.stopPropagation()
          removeChipByLabel(sessionId, label)
          window.setTimeout(() => {
            try {
              reconcileImageAttachments(sessionId, card)
            } catch {
              /* 附件核对失败不影响删除 */
            }
          }, 60)
        }

        // 浏览器自带的 title 气泡会重复显示胶囊文字：鼠标一进来就把 title 挪到 data 属性。
        const onChipStamp = (event) => {
          const target = event.target
          if (!target || typeof target.closest !== 'function') return
          const chip = target.closest('[data-composer-chip="reference"]')
          if (!chip) return
          const card = ownComposerCard()
          if (card === null || !card.contains(chip)) return
          stampChip(chip)
        }

        // 图片胶囊悬浮：延迟一点弹出原图预览；鼠标离开、滚动、按键都收起来。
        const onChipPreviewOver = (event) => {
          const info = imageChipInfoOf(event.target)
          if (info === null) return
          stampChip(info.chip)
          if (event.relatedTarget && info.chip.contains(event.relatedTarget)) return
          scheduleChipPreview(() => openChipPreview(sessionId, info.chip, info.label))
        }
        const onChipPreviewOut = (event) => {
          const info = imageChipInfoOf(event.target)
          if (info === null) return
          if (event.relatedTarget && info.chip.contains(event.relatedTarget)) return
          closeChipPreview()
        }
        // 聊天记录里的图片胶囊：只换蓝底 + 预览，不出现 ×，也不改聊天区光标。
        const onSentChipOver = (event) => {
          const target = event.target
          const chip = target && typeof target.closest === 'function' ? target.closest('.bs-sent-image-chip') : null
          if (!chip) return
          if (event.relatedTarget && chip.contains(event.relatedTarget)) return
          const label = chip.getAttribute('data-bs-sent-label') || ''
          if (label === '') return
          scheduleChipPreview(() => openSentChipPreview(chip, label))
        }
        const onSentChipOut = (event) => {
          const target = event.target
          const chip = target && typeof target.closest === 'function' ? target.closest('.bs-sent-image-chip') : null
          if (!chip) return
          if (event.relatedTarget && chip.contains(event.relatedTarget)) return
          closeChipPreview()
        }
        const onChipPreviewDismiss = () => closeChipPreview()

        // 原生缩略图右上角的 ×：先确认，再把正文卡片和草稿附件一起删掉。
        const onNativeRemoveClick = (event) => {
          const target = event.target
          const button = target && typeof target.closest === 'function' ? target.closest('[class*="_remove"]') : null
          if (!button) return
          const card = ownComposerCard()
          if (card === null || !card.contains(button)) return
          event.preventDefault()
          event.stopPropagation()
          openDeletePopconfirm(button, () => deleteAttachmentByThumb(sessionId, button))
        }

        const composerCard = ownComposerCard()
        stampChips(composerCard)
        let chipTitleObserver = null
        if (composerCard !== null && typeof MutationObserver === 'function') {
          chipTitleObserver = new MutationObserver((records) => {
            for (const record of records) {
              if (record.type === 'attributes') {
                if (record.attributeName !== 'title') continue
                const target = record.target
                if (!target || typeof target.closest !== 'function') continue
                const chip = target.closest('[data-composer-chip="reference"]')
                if (chip) stampChip(chip)
                continue
              }
              if (record.type !== 'childList') continue
              for (const node of record.addedNodes) {
                if (!node || node.nodeType !== 1) continue
                if (typeof node.matches === 'function' && node.matches('[data-composer-chip="reference"]')) stampChip(node)
                stampChips(node)
              }
            }
          })
          chipTitleObserver.observe(composerCard, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['title'],
          })
        }
        // 别的插件（dsh-workspace-explorer 的面板）把手里的文件拖进输入框时，从这里交给 better-standard：
        // 落点和从资源管理器拖进来是同一条规则——图片挂原生附件 + 胶囊，普通文件 / 文件夹插 📃 / 📂 卡片。
        // items: [{ name, path, folder, file? }]，file 只有图片才需要（调用方已经按路径读好字节）。
        const takeFiles = (sid, items) => {
          if (sid !== sessionId) return false
          if (!Array.isArray(items) || items.length === 0) return false
          const card = ownComposerCard()
          if (card === null) return false
          const images = []
          const others = []
          for (const item of items) {
            if (!item || typeof item.path !== 'string' || item.path === '') return false
            const file = item.file
            if (item.folder !== true && file && /^image\//i.test(file.type || '')) images.push(file)
            else others.push(item)
          }
          let handled = false
          if (images.length > 0 && addImageFilesToComposer(sessionId, inputActions, images, card)) handled = true
          if (others.length > 0 && referenceEventReady(sessionId)) {
            for (const item of others) {
              insertFileCard(sessionId, inputActions, item.name, item.path, item.folder === true)
            }
            handled = true
          }
          if (handled) addPanelStore.closeFor(sessionId)
          return handled
        }
        globalThis.__BS_TAKE_FILES__ = takeFiles
        document.addEventListener('paste', onPaste, true)
        document.addEventListener('click', onNativeRemoveClick, true)
        document.addEventListener('click', onChipDeleteClick, true)
        document.addEventListener('keyup', onReconcileImages, true)
        document.addEventListener('input', onReconcileImages, true)
        document.addEventListener('dragenter', onDragCatch, true)
        document.addEventListener('dragover', onDragCatch, true)
        document.addEventListener('drop', onDrop, true)
        document.addEventListener('drop', onAnyDrop, true)
        document.addEventListener('mouseover', onChipStamp, true)
        document.addEventListener('mouseover', onChipPreviewOver, true)
        document.addEventListener('mouseout', onChipPreviewOut, true)
        document.addEventListener('mouseover', onSentChipOver, true)
        document.addEventListener('mouseout', onSentChipOut, true)
        document.addEventListener('mousedown', onChipPreviewDismiss, true)
        document.addEventListener('scroll', onChipPreviewDismiss, true)
        document.addEventListener('keydown', onChipPreviewDismiss, true)
        window.addEventListener('mouseup', onAnyMouseUp, true)
        window.addEventListener('resize', onChipPreviewDismiss, true)
        return () => {
          if (globalThis.__BS_TAKE_FILES__ === takeFiles) delete globalThis.__BS_TAKE_FILES__
          if (chipTitleObserver !== null) chipTitleObserver.disconnect()
          document.removeEventListener('paste', onPaste, true)
          document.removeEventListener('click', onNativeRemoveClick, true)
          document.removeEventListener('click', onChipDeleteClick, true)
          document.removeEventListener('keyup', onReconcileImages, true)
          document.removeEventListener('input', onReconcileImages, true)
          document.removeEventListener('dragenter', onDragCatch, true)
          document.removeEventListener('dragover', onDragCatch, true)
          document.removeEventListener('drop', onDrop, true)
          document.removeEventListener('drop', onAnyDrop, true)
          document.removeEventListener('mouseover', onChipStamp, true)
          document.removeEventListener('mouseover', onChipPreviewOver, true)
          document.removeEventListener('mouseout', onChipPreviewOut, true)
          document.removeEventListener('mouseover', onSentChipOver, true)
          document.removeEventListener('mouseout', onSentChipOut, true)
          document.removeEventListener('mousedown', onChipPreviewDismiss, true)
          document.removeEventListener('scroll', onChipPreviewDismiss, true)
          document.removeEventListener('keydown', onChipPreviewDismiss, true)
          window.removeEventListener('mouseup', onAnyMouseUp, true)
          window.removeEventListener('resize', onChipPreviewDismiss, true)
          closeChipPreview()
        }
      }, [sessionId, presetId, inputActions])

      // 拖放绑在整块上（不是只绑虚线框）：差一点点没落进去也能接住。
      const onDragOver = (event) => {
        event.preventDefault()
        event.stopPropagation()
        if (fileBusy) return
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
        setDragState('dragover')
      }
      const onDragLeave = (event) => {
        event.preventDefault()
        event.stopPropagation()
        if (event.currentTarget && event.currentTarget.contains(event.relatedTarget)) return
        setDragState('idle')
      }
      const onDrop = (event) => {
        // 不拦默认行为的话，拖一张网页图会把页面导航走（Electron 里就是白屏）。
        event.preventDefault()
        event.stopPropagation()
        setDragState('idle')
        droppedAt.current = Date.now()
        if (fileBusy) return
        const transfer = event.dataTransfer
        const dropped = transfer && transfer.files ? Array.from(transfer.files) : []
        if (dropped.length > 0) {
          const directories = droppedDirectoriesOf(transfer, dropped)
          if (directories.size > 0) {
            const remaining = []
            for (const file of dropped) {
              if (!directories.has(file)) {
                remaining.push(file)
                continue
              }
              const path = hostPathOf(file)
              if (path === '') {
                setFileError('文件夹路径取不到，请重新拖入。')
                continue
              }
              insertFileCard(sessionId, inputActions, file.name, path, true)
            }
            if (remaining.length > 0) uploadFiles(remaining, false)
            else addPanelStore.closeFor(sessionId)
            return
          }
          uploadFiles(dropped, false)
          return
        }
        const urls = transfer ? urlsFromTransfer(transfer) : []
        if (urls.length > 0) uploadUrls(urls)
      }

      if (!open) return marker

      const section = ADD_SECTIONS.find(item => item.key === active) || ADD_SECTIONS[0]
      const needle = query.trim().toLowerCase()
      const matches = (...parts) => needle === ''
        || parts.some(part => typeof part === 'string' && part.toLowerCase().includes(needle))

      const insertCommand = (name) => {
        const anchor = panelRef.current && panelRef.current.closest
          ? panelRef.current.closest('[data-composer-overlay]')
          : null
        const ok = insertIntoComposer(sessionId, anchor, `/${name} `)
        if (!ok) {
          setCommandError(`没能插进输入框，手动敲 /${name} 吧`)
          return false
        }
        setCommandError('')
        addPanelStore.closeFor(sessionId)
        return true
      }

      const row = (key, name, title, text, stateText, mark) => h('div', {
        key,
        className: 'bs-add-panel__row',
        'data-off': mark === 'off' ? 'true' : 'false',
      },
        name === null || name === undefined ? null : h('span', { className: 'bs-add-panel__name' }, name),
        h('span', { className: 'bs-add-panel__rowmain' },
          h('span', { className: 'bs-add-panel__rowtitle' }, title || ''),
          text ? h('span', { className: 'bs-add-panel__rowtext' }, text) : null,
        ),
        stateText
          ? h('span', { className: 'bs-add-panel__state', 'data-mark': mark === 'on' ? 'on' : undefined }, stateText)
          : null,
      )

      // 指令 / 技能共用的一行：代码名 + 名字，点一下把 /name 塞进输入框。
      const pick = (key, name, title, builtin) => h('button', {
        key,
        type: 'button',
        className: 'bs-add-panel__pick',
        title: `插入 /${name}`,
        onClick: () => insertCommand(name),
      },
        h('span', {
          className: builtin ? 'bs-add-panel__name bs-add-panel__name--builtin' : 'bs-add-panel__name',
        }, `/${name}`),
        h('span', { className: 'bs-add-panel__picktitle' }, title),
      )

      const body = () => {
        if (active === 'file') {
          const drop = h('div', {
            className: 'bs-drop',
            'data-scheme': scheme,
            'data-drag': dragState,
            'data-busy': fileBusy ? 'true' : 'false',
            role: 'button',
            tabIndex: 0,
            title: '文件拖到这里，或点一下选文件',
            onClick: () => {
              if (fileBusy) return
              // drop 之后浏览器常会补一次 click，500ms 内别理它，否则选择框会自己弹出来。
              if (Date.now() - droppedAt.current < 500) return
              if (pickRef.current) pickRef.current.click()
            },
            onKeyDown: (event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return
              event.preventDefault()
              if (fileBusy) return
              if (pickRef.current) pickRef.current.click()
            },
          },
            h('span', { className: 'bs-drop__icon' }, FolderDownIcon()),
            h('span', { className: 'bs-drop__text' },
              fileBusy ? '正在收…' : '文件拖拽到此',
              fileBusy ? null : h('span', { className: 'bs-drop__sep', 'aria-hidden': true }, '|'),
              fileBusy ? null : '点击打开文件管理器',
              fileBusy ? null : h('span', { className: 'bs-drop__sep', 'aria-hidden': true }, '|'),
              fileBusy ? null : 'Ctrl+V 粘贴截图',
            ),
            h('input', {
              ref: pickRef,
              type: 'file',
              multiple: true,
              style: { display: 'none' },
              onChange: (event) => {
                // 先把 FileList 拷贝成数组再清值：FileList 是活的，清空 value 会把它一起清掉。
                const picked = event.target.files ? Array.from(event.target.files) : []
                event.target.value = ''
                uploadFiles(picked, false)
              },
            }),
          )

          const list = files.length === 0
            ? h('div', { className: 'bs-add-panel__empty' }, '还没有文件。拖一个进来，或点上面的框选一个。')
            : h('div', { className: 'bs-files' }, files.map(file => h('div', {
                key: file.path || file.name,
                className: 'bs-file-row',
                title: file.path || file.name,
                role: 'button',
                tabIndex: 0,
                onClick: event => {
                  event.preventDefault()
                  event.stopPropagation()
                  if (typeof file.path !== 'string' || file.path === '') return
                  openPathPreferred(sessionId, file.path, false)
                  addPanelStore.closeFor(sessionId)
                },
                onKeyDown: event => {
                  if (event.target !== event.currentTarget) return
                  if (event.key !== 'Enter' && event.key !== ' ') return
                  event.preventDefault()
                  event.stopPropagation()
                  if (typeof file.path !== 'string' || file.path === '') return
                  openPathPreferred(sessionId, file.path, false)
                  addPanelStore.closeFor(sessionId)
                },
              },
                h('span', { className: 'bs-file-row__name' }, file.name),
                h('button', {
                  type: 'button',
                  className: 'bs-file-row__insert',
                  title: '插入到输入框',
                  'aria-label': `把 ${file.name} 插入到输入框`,
                  onClick: event => {
                    event.preventDefault()
                    event.stopPropagation()
                    if (typeof file.path !== 'string' || file.path === '') return
                    if (insertFileCard(sessionId, inputActions, file.name, file.path, false)) {
                      addPanelStore.closeFor(sessionId)
                    } else {
                      setFileError(`没能把 ${file.name} 插入输入框`)
                    }
                  },
                }, h('svg', {
                  viewBox: '0 0 24 24',
                  width: 13,
                  height: 13,
                  fill: 'currentColor',
                  'aria-hidden': 'true',
                }, h('path', { d: 'M2 21 23 12 2 3v7l15 2-15 2z' }))),
              )))

          return h('div', { className: 'bs-file', onDragOver, onDragLeave, onDrop },
            drop,
            fileError === '' ? null : h('div', { className: 'bs-add-panel__error' }, fileError),
            list,
            h('div', { className: 'bs-drop__note' },
              libraryDir === ''
                ? '存储位置：当前工作区下的 better-standard-lib'
                : `存储位置：${libraryDir}`),
          )
        }
        if (loadError !== '') {
          return h('div', { className: 'bs-add-panel__empty' }, `读不到面板数据：${loadError}`)
        }
        if (data === null) {
          return h('div', { className: 'bs-add-panel__empty' }, '读取中…')
        }
        if (active === 'commands') {
          // 本模式开着的指令 + 总面板里没被关掉显示的内置指令；点一下塞进输入框。
          const own = data.commands.filter(command => command.enabled
            && matches(command.name, command.title, command.description))
          const builtins = data.builtins.filter(item => data.builtinState[item.name] !== false
            && matches(item.name, item.title, item.text))
          const dshBuiltins = builtins.filter(item => commandGroupOf(item) === 'dsh')
          const pluginBuiltins = builtins.filter(item => commandGroupOf(item) === 'plugin')
          const first = own.length > 0
            ? own[0].name
            : builtins.length > 0 ? builtins[0].name : ''

          const search = h('input', {
            className: 'bs-add-panel__search',
            value: query,
            placeholder: '搜索指令…（回车插入第一条）',
            spellCheck: false,
            autoFocus: true,
            onChange: event => setQuery(event.target.value),
            onKeyDown: (event) => {
              if ((event.nativeEvent && event.nativeEvent.isComposing) || event.keyCode === 229) return
              if (event.key !== 'Enter' || first === '') return
              event.preventDefault()
              insertCommand(first)
            },
          })

          if (own.length === 0 && builtins.length === 0) {
            return h('div', { className: 'bs-add-panel__section' },
              search,
              h('div', { className: 'bs-add-panel__empty' },
                needle === ''
                  ? '没有可用的指令。去「总面板 → 本地指令」把要用的打开。'
                  : '没有匹配的指令。'),
            )
          }

          return h('div', { className: 'bs-add-panel__section' },
            search,
            h('div', { className: 'bs-add-panel__scroll' },
              commandError === '' ? null : h('div', { className: 'bs-add-panel__error' }, commandError),
              own.length === 0 ? null : h(React.Fragment, null,
                h('div', { className: 'bs-add-panel__group' }, '本模式'),
                own.map(command => pick(`cmd-${command.id}`, command.name, command.title, false)),
              ),
              dshBuiltins.length === 0 ? null : h(React.Fragment, null,
                h('div', { className: 'bs-add-panel__group' }, 'DSH 内置'),
                dshBuiltins.map(item => pick(`builtin-${item.name}`, item.name, item.title, true)),
              ),
              pluginBuiltins.length === 0 ? null : h(React.Fragment, null,
                h('div', { className: 'bs-add-panel__group' }, '本机插件'),
                pluginBuiltins.map(item => pick(`builtin-${item.name}`, item.name, item.title, true)),
              ),
            ),
          )
        }
        if (active === 'skills') {
          const visible = data.skills.filter(skill => data.skillState[skill.name] !== false
            && matches(skill.name, skill.title, skill.text))

          const search = h('input', {
            className: 'bs-add-panel__search',
            value: query,
            placeholder: '搜索技能…（回车插入第一条）',
            spellCheck: false,
            autoFocus: true,
            onChange: event => setQuery(event.target.value),
            onKeyDown: (event) => {
              if ((event.nativeEvent && event.nativeEvent.isComposing) || event.keyCode === 229) return
              if (event.key !== 'Enter' || visible.length === 0) return
              event.preventDefault()
              insertCommand(visible[0].name)
            },
          })

          if (visible.length === 0) {
            return h('div', { className: 'bs-add-panel__section' },
              search,
              h('div', { className: 'bs-add-panel__empty' },
                needle === ''
                  ? '没有可显示的技能。去「总面板 → 技能」把要用的打开。'
                  : '没有匹配的技能。'),
            )
          }
          return h('div', { className: 'bs-add-panel__section' },
            search,
            h('div', { className: 'bs-add-panel__scroll' },
              commandError === '' ? null : h('div', { className: 'bs-add-panel__error' }, commandError),
              h('div', { className: 'bs-add-panel__group' }, 'DSH 自带'),
              visible.map(skill => pick(`skill-${skill.name}`, skill.name, skill.title, true)),
            ),
          )
        }
        if (data.presets.length === 0) {
          return h('div', { className: 'bs-add-panel__empty' }, '没有读到预置清单。')
        }

        const presets = data.presets.filter(preset => matches(
          preset.id,
          preset.name || '',
          preset.broken ? '加载失败' : '',
        ))
        const search = h('input', {
          className: 'bs-add-panel__search',
          value: query,
          placeholder: '搜索模式…',
          spellCheck: false,
          autoFocus: true,
          onChange: event => setQuery(event.target.value),
        })
        if (presets.length === 0) {
          return h('div', { className: 'bs-add-panel__section' },
            search,
            h('div', { className: 'bs-add-panel__empty' }, '没有匹配的预置。'),
          )
        }
        return h('div', { className: 'bs-add-panel__section' },
          search,
          h('div', { className: 'bs-add-panel__scroll' }, presets.map(preset => row(
            preset.id,
            null,
            preset.name || preset.id,
            preset.broken ? '加载失败' : null,
            preset.id === presetId ? '当前' : null,
            preset.id === presetId ? 'on' : null,
          ))),
        )
      }

      const counts = data === null
        ? {}
        : {
            commands: data.commands.filter(command => command.enabled).length
              + data.builtins.filter(item => data.builtinState[item.name] !== false).length,
            skills: data.skills.filter(skill => data.skillState[skill.name] !== false).length,
            modes: data.presets.length,
          }

      return h(React.Fragment, null,
        marker,
        h('div', {
          ref: panelRef,
          className: 'bs-add-panel',
          'data-scheme': scheme,
          role: 'dialog',
          'aria-label': '添加',
        },
          h('div', { className: 'bs-add-panel__rail' },
            h('div', { className: 'bs-add-panel__railhead' }, '添加'),
            ADD_SECTIONS.map(item => h('button', {
              key: item.key,
              type: 'button',
              className: 'bs-add-panel__item',
              'data-on': item.key === active ? 'true' : 'false',
              onClick: () => setActive(item.key),
            },
              h('span', { className: 'bs-add-panel__label' }, item.label),
              counts[item.key] === undefined
                ? null
                : h('span', { className: 'bs-add-panel__count' }, String(counts[item.key])),
            )),
          ),
          h('div', { className: 'bs-add-panel__body' },
            h('div', { className: 'bs-add-panel__head' },
              h('span', { className: 'bs-add-panel__title' }, section.label),
              h('span', { className: 'bs-add-panel__hint' }, section.hint),
              h('button', {
                type: 'button',
                className: 'bs-add-panel__close',
                'aria-label': '关闭',
                title: '关闭（Esc）',
                onClick: () => addPanelStore.closeFor(sessionId),
              }, '×'),
            ),
            body(),
          ),
        ),
      )
    }

    function sendMenuCheck() {
      return h('svg', {
        viewBox: '0 0 16 16',
        width: 14,
        height: 14,
        'aria-hidden': 'true',
        fill: 'none',
      }, h('path', {
        d: 'M3.5 8.4l3 3 6-6',
        stroke: 'currentColor',
        strokeWidth: 1.7,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }))
    }

    /**
     * 发送键右侧箭头的浮窗：只负责「按 Enter / 按 Ctrl+Enter 发送」这一项设置。
     * 按钮本体仍由原生按钮发送；这里不碰草稿，也不改原生键盘处理器。
     */
    function SendSplit(props) {
      const scheme = useScheme()
      const snapshot = React.useSyncExternalStore(sendMenuStore.subscribe, sendMenuStore.get, sendMenuStore.get)
      const mode = React.useSyncExternalStore(sendKeyStore.subscribe, sendKeyStore.get, () => 'enter')
      const injectedPresetId = props === null || props === undefined ? undefined : props.presetId
      const projectedPreset = props !== null && props !== undefined && typeof props.useProjection === 'function'
        ? props.useProjection('agentPreset')
        : undefined
      const presetId = presetIdOfValue(projectedPreset) ?? injectedPresetId
      const sessionId = props === null || props === undefined ? undefined : props.sessionId
      const open = typeof sessionId === 'string' && sessionId !== '' && snapshot.openFor === sessionId
      const markerRef = useRef(null)
      const panelRef = useRef(null)
      const openedAt = useRef(0)

      // 给本会话的输入卡片打标记：全局的按钮改造只认这个标记。
      useEffect(() => {
        const marker = markerRef.current
        if (!marker || typeof marker.closest !== 'function') return undefined
        const anchor = marker.closest('[data-composer-overlay]')
        const card = anchor && anchor.closest('[data-composer-card]')
        if (!card) return undefined
        const mine = presetId === PRESET_ID && typeof sessionId === 'string' && sessionId !== ''
        if (mine) card.dataset.bsSend = sessionId
        else delete card.dataset.bsSend
        // 顺手给会话根打标记：聊天区的助手白底气泡只在本模式的会话里生效。
        let chatRoot = card.closest('[data-conversation-session]') || card.closest('[data-conversation-region]')
        if (!chatRoot) {
          const flows = document.querySelectorAll('[data-chat-flow]')
          if (flows.length === 1) chatRoot = flows[0]
        }
        if (chatRoot) {
          if (mine) chatRoot.dataset.bsChat = sessionId
          else delete chatRoot.dataset.bsChat
        }
        let scrollRoot = card.closest('[data-conversation-scroll]')
        if (!scrollRoot && chatRoot) {
          scrollRoot = chatRoot.matches('[data-conversation-scroll]')
            ? chatRoot
            : chatRoot.querySelector('[data-conversation-scroll]')
        }
        if (!scrollRoot) {
          const scrolls = document.querySelectorAll('[data-conversation-scroll]')
          if (scrolls.length === 1) scrollRoot = scrolls[0]
        }
        if (scrollRoot) {
          if (mine) scrollRoot.dataset.bsChatScroll = sessionId
          else delete scrollRoot.dataset.bsChatScroll
        }
        return () => {
          if (card.dataset.bsSend === sessionId) delete card.dataset.bsSend
          if (chatRoot && chatRoot.dataset.bsChat === sessionId) delete chatRoot.dataset.bsChat
          if (scrollRoot && scrollRoot.dataset.bsChatScroll === sessionId) delete scrollRoot.dataset.bsChatScroll
          sendMenuStore.closeFor(sessionId)
        }
      }, [presetId, sessionId])

      // 浮窗贴在发送键上方、右边缘对齐；放不下就翻到下方，并夹进视口。
      const usePanelLayout = React.useLayoutEffect || useEffect
      usePanelLayout(() => {
        if (!open) return undefined
        openedAt.current = Date.now()
        const place = () => {
          const panel = panelRef.current
          if (!panel) return
          try {
            const marker = markerRef.current
            const anchor = marker && typeof marker.closest === 'function'
              ? marker.closest('[data-composer-overlay]')
              : null
            const card = anchor && typeof anchor.closest === 'function'
              ? anchor.closest('[data-composer-card]')
              : null
            const button = card ? card.querySelector('button[data-bs-send-main]') : null
            if (!button) return
            const buttonRect = button.getBoundingClientRect()
            const width = panel.offsetWidth || 216
            const height = panel.offsetHeight || 76
            const margin = 8
            let left = buttonRect.right - width
            left = Math.max(8, Math.min(left, window.innerWidth - width - 8))
            let top = buttonRect.top - height - margin
            let side = 'top'
            if (top < 8) {
              top = buttonRect.bottom + margin
              side = 'bottom'
            }
            top = Math.max(8, Math.min(top, window.innerHeight - height - 8))
            panel.dataset.side = side
            panel.style.left = `${Math.round(left)}px`
            panel.style.top = `${Math.round(top)}px`
          } catch {
            /* 定位失败就保留 CSS 默认位置 */
          }
        }
        place()
        const onScroll = event => {
          const panel = panelRef.current
          if (panel && event.target instanceof Node && panel.contains(event.target)) return
          place()
        }
        let observer = null
        try {
          const marker = markerRef.current
          const anchor = marker && typeof marker.closest === 'function'
            ? marker.closest('[data-composer-overlay]')
            : null
          const card = anchor && typeof anchor.closest === 'function'
            ? anchor.closest('[data-composer-card]')
            : null
          if (card && typeof ResizeObserver === 'function') {
            observer = new ResizeObserver(() => place())
            observer.observe(card)
          }
        } catch {
          observer = null
        }
        window.addEventListener('resize', place)
        window.addEventListener('scroll', onScroll, true)
        return () => {
          if (observer !== null) observer.disconnect()
          window.removeEventListener('resize', place)
          window.removeEventListener('scroll', onScroll, true)
        }
      }, [open])

      useEffect(() => {
        if (!open) return undefined
        const onPointerDown = event => {
          // 刚打开的这一下别被当成「点外面」。
          if (Date.now() - openedAt.current < 200) return
          const panel = panelRef.current
          if (panel && panel.contains(event.target)) return
          const target = event.target
          // 箭头热区的点击由它自己 toggle，不在这里先关一次。
          if (target && typeof target.closest === 'function' && target.closest('.bs-send-chevron-hit')) return
          sendMenuStore.closeFor(sessionId)
        }
        const onKeyDown = event => {
          if (event.key === 'Escape') {
            sendMenuStore.closeFor(sessionId)
            return
          }
          const target = event.target
          if (target && typeof target.closest === 'function'
            && target.closest('[data-composer-card] [contenteditable="true"]')) {
            sendMenuStore.closeFor(sessionId)
          }
        }
        document.addEventListener('mousedown', onPointerDown, true)
        document.addEventListener('keydown', onKeyDown, true)
        return () => {
          document.removeEventListener('mousedown', onPointerDown, true)
          document.removeEventListener('keydown', onKeyDown, true)
        }
      }, [open, sessionId])

      const choose = next => {
        sendKeyStore.set(next)
        sendMenuStore.closeFor(sessionId)
      }

      const menu = open
        ? h('div', {
            ref: panelRef,
            className: 'bs-send-menu',
            'data-scheme': scheme,
            role: 'menu',
            'aria-label': '发送选项',
          },
            h('button', {
              type: 'button',
              role: 'menuitemradio',
              className: 'bs-send-menu__item',
              'data-active': mode === 'enter' ? 'true' : 'false',
              'aria-checked': mode === 'enter' ? 'true' : 'false',
              onMouseDown: event => event.preventDefault(),
              onClick: () => choose('enter'),
            },
              h('span', { className: 'bs-send-menu__check', 'aria-hidden': 'true' },
                mode === 'enter' ? sendMenuCheck() : null),
              h('span', { className: 'bs-send-menu__text' }, '按 Enter 键发送消息'),
            ),
            h('button', {
              type: 'button',
              role: 'menuitemradio',
              className: 'bs-send-menu__item',
              'data-active': mode === 'ctrl-enter' ? 'true' : 'false',
              'aria-checked': mode === 'ctrl-enter' ? 'true' : 'false',
              onMouseDown: event => event.preventDefault(),
              onClick: () => choose('ctrl-enter'),
            },
              h('span', { className: 'bs-send-menu__check', 'aria-hidden': 'true' },
                mode === 'ctrl-enter' ? sendMenuCheck() : null),
              h('span', { className: 'bs-send-menu__text' }, '按 Ctrl + Enter 键发送消息'),
            ),
          )
        : null

      return h(React.Fragment, null,
        h('span', { ref: markerRef, hidden: true, 'aria-hidden': 'true' }),
        menu && ReactDOM ? ReactDOM.createPortal(menu, document.body) : menu,
      )
    }

    /* ------------------------------------------------------------------ */
    /* 装配                                                               */
    /* ------------------------------------------------------------------ */

    class ErrorBoundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { error: null }
      }
      static getDerivedStateFromError(error) {
        return { error }
      }
      render() {
        if (this.state.error) {
          const message = this.state.error && this.state.error.message
            ? this.state.error.message
            : String(this.state.error)
          return h('div', { className: 'bs-root', 'data-scheme': themeStore.get(), style: { padding: '40px 32px' } },
            h('style', { dangerouslySetInnerHTML: { __html: CSS } }),
            h('div', { className: 'bs-card bs-error' },
              h('h3', { className: 'bs-h3' }, '面板渲染出错'),
              h('p', { className: 'bs-p' }, message)),
          )
        }
        return this.props.children
      }
    }

    function Page() {
      return h(ErrorBoundary, null, h(Panel))
    }

    /* ------------------------------------------------------------------ */
    /* Mermaid 代码块                                                      */
    /* ------------------------------------------------------------------ */

    /** 懒加载分片：与 client.js 同级，由模块加载器按需取回（2.7 MB，不进主包）。 */
    const MMD_CHUNK = './client.mermaid.js'
    let mmdLoading = null
    let mmdSeq = 0
    let mmdQueue = Promise.resolve()

    function loadMermaid(requireFn) {
      if (!mmdLoading) {
        mmdLoading = requireFn.async(MMD_CHUNK).then(
          (mod) => (mod && mod.default ? mod.default : mod),
        ).catch((error) => {
          mmdLoading = null
          throw error
        })
      }
      return mmdLoading
    }

    /** 一条消息里的多张图串行渲染：mermaid 吃 CPU，并发会把主线程卡死。 */
    function queueMermaid(task) {
      const run = mmdQueue.then(task, task)
      mmdQueue = run.then(() => {}, () => {})
      return run
    }

    const MMD_LIGHT = {
      background: '#ffffff',
      primaryColor: '#ecfdf5',
      primaryBorderColor: '#10b981',
      primaryTextColor: '#064e3b',
      lineColor: '#9ca3af',
      textColor: '#374151',
      fontFamily: '"Microsoft YaHei", system-ui, sans-serif',
      fontSize: '13px',
    }
    const MMD_DARK = {
      background: '#1b1e24',
      primaryColor: '#0f2a22',
      primaryBorderColor: '#34d399',
      primaryTextColor: '#d1fae5',
      lineColor: '#4b5563',
      textColor: '#d1d5db',
      fontFamily: '"Microsoft YaHei", system-ui, sans-serif',
      fontSize: '13px',
    }

    /** 渲染前后补滚动位置：图比源码高/矮时，对话不应该跳一下。 */
    function findScroller(element) {
      let node = element
      while (node && node !== document.body) {
        const style = window.getComputedStyle(node)
        if (/(auto|scroll|overlay)/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 1) {
          return node
        }
        node = node.parentElement
      }
      return null
    }

    async function renderMermaid(requireFn, code, dark) {
      const mermaid = await loadMermaid(requireFn)
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: 'base',
        fontFamily: '"Microsoft YaHei", system-ui, sans-serif',
        themeVariables: dark ? MMD_DARK : MMD_LIGHT,
      })
      const stage = document.createElement('div')
      // 独立测量容器：不塞 <body>，避免流式重渲染时的鬼影。
      stage.setAttribute('aria-hidden', 'true')
      stage.style.cssText = 'position:fixed;left:-100000px;top:0;width:820px;height:0;overflow:hidden;'
      document.body.appendChild(stage)
      try {
        const result = await mermaid.render('bs-mmd-' + (++mmdSeq), code, stage)
        return result && typeof result.svg === 'string' ? result.svg : ''
      } finally {
        stage.remove()
      }
    }

    function copyText(text) {
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          void navigator.clipboard.writeText(text)
          return
        }
      } catch {
        /* 落到下面的兜底 */
      }
      try {
        const area = document.createElement('textarea')
        area.value = text
        area.style.cssText = 'position:fixed;left:-100000px;top:0;'
        document.body.appendChild(area)
        area.select()
        document.execCommand('copy')
        area.remove()
      } catch {
        /* 浏览器不给复制就这样 */
      }
    }

    /**
     * `conversation.chat.markdown.fence` 的 mermaid 层。
     * 流式期间原样返回原生代码块；文档落定后再一次性换成图。
     */
    function MermaidFence(props) {
      const code = typeof props.code === 'string' ? props.code : ''
      const streaming = props.streaming === true
      const children = props.children
      // 拿不到原生代码块时，至少把源码摆出来，别让块变空白。
      const native = children || h('pre', { className: 'bs-mmd-fallback' }, code)
      const dark = useScheme() === 'dark'
      const [svg, setSvg] = useState('')
      const [error, setError] = useState('')
      const [showSource, setShowSource] = useState(false)
      const [zoomOpen, setZoomOpen] = useState(false)
      const closeZoom = useCallback(() => setZoomOpen(false), [])
      const boxRef = useRef(null)
      const deltaRef = useRef(0)

      useEffect(() => {
        if (streaming) {
          setError('')
          return undefined
        }
        let alive = true
        setError('')
        const scroller = findScroller(boxRef.current)
        deltaRef.current = scroller ? scroller.scrollHeight : 0
        queueMermaid(() => renderMermaid(require, code, dark))
          .then((markup) => {
            if (!alive) return
            setSvg(markup)
          })
          .catch((err) => {
            if (!alive) return
            setSvg('')
            setError(err && err.message ? err.message : String(err))
            setShowSource(true)
          })
        return () => { alive = false }
      }, [code, dark, streaming])

      React.useLayoutEffect(() => {
        const scroller = findScroller(boxRef.current)
        if (scroller && deltaRef.current) {
          const delta = scroller.scrollHeight - deltaRef.current
          if (delta !== 0) scroller.scrollTop += delta
        }
        deltaRef.current = 0
      }, [svg, error])

      // 整张图塞进块里（宽、高都算），字小也认——要看清就点开全屏放大。
      React.useLayoutEffect(() => {
        const box = boxRef.current
        if (!box) return
        const svgEl = box.querySelector('svg')
        if (!svgEl) return
        const naturalW = svgEl.getBoundingClientRect().width
        const naturalH = svgEl.getBoundingClientRect().height
        const availableW = box.clientWidth - 24
        if (naturalW > 0 && naturalH > 0 && availableW > 0) {
          const fit = Math.min(1, availableW / naturalW, 480 / naturalH)
          if (fit < 0.999) {
            svgEl.style.maxWidth = 'none'
            svgEl.style.width = Math.max(24, Math.floor(naturalW * fit)) + 'px'
            svgEl.style.height = 'auto'
          }
        }
      }, [svg])

      if (streaming) return native

      const bar = h('div', { className: 'bs-mmd-bar' },
        h('span', { className: 'bs-mmd-tag' }, '图表'),
        h('div', { className: 'bs-mmd-actions' },
          svg && !showSource ? iconButton('expand', '全屏查看', () => setZoomOpen(true)) : null,
          iconButton('code', showSource ? '查看图表' : '查看源码', () => setShowSource((value) => !value)),
          iconButton('copy', '复制源码', () => copyText(code))))

      if (showSource || error) {
        return h('div', { className: 'bs-mmd', 'data-scheme': dark ? 'dark' : 'light', 'data-view': 'source' },
          bar,
          error ? h('div', { className: 'bs-mmd-error', role: 'alert' }, 'Mermaid 渲染失败：' + error) : null,
          h('div', { className: 'bs-mmd-native' }, native))
      }

      return h('div', {
        className: 'bs-mmd',
        'data-scheme': dark ? 'dark' : 'light',
        'data-view': 'render',
      },
        bar,
        h('div', {
          className: 'bs-mmd-body',
          ref: boxRef,
          onClick: () => { if (svg) setZoomOpen(true) },
          dangerouslySetInnerHTML: { __html: svg },
        }),
        svg ? null : h('div', { className: 'bs-mmd-wait' }, '正在渲染图表…'),
        zoomOpen && svg ? h(DiagramZoom, { svg, dark, onClose: closeZoom }) : null)
    }

    /** 全屏看图挂到 body 上，避免被消息行的 transform / overflow 裁掉。 */
    let ReactDOM = null
    try {
      ReactDOM = require('react-dom')
    } catch {
      ReactDOM = null
    }

    const ZOOM_MIN = 0.25
    const ZOOM_MAX = 8

    /** 图标按钮用的细线图标，颜色跟 currentColor。 */
    function glyph(paths) {
      return h('svg', {
        viewBox: '0 0 16 16',
        width: 14,
        height: 14,
        'aria-hidden': 'true',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }, paths.map((d, index) => h('path', { key: index, d })))
    }

    const ICONS = {
      zoomOut: ['M12.8 12.8L9.4 9.4', 'M6.6 2.6a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z', 'M4.8 6.6h3.6'],
      zoomIn: ['M12.8 12.8L9.4 9.4', 'M6.6 2.6a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z', 'M4.8 6.6h3.6', 'M6.6 4.8v3.6'],
      reset: ['M13 8a5 5 0 1 1-1.7-3.7', 'M11.2 1.8v2.9H8.3'],
      close: ['M4.2 4.2l7.6 7.6', 'M11.8 4.2l-7.6 7.6'],
      expand: ['M6 3H3v3', 'M10 3h3v3', 'M13 10v3h-3', 'M6 13H3v-3'],
      code: ['M5.6 4.4L2.4 8l3.2 3.6', 'M10.4 4.4L13.6 8l-3.2 3.6'],
      copy: ['M6.5 6.5h6v6h-6z', 'M4 9.5v-6h6'],
    }

    function iconButton(name, title, onClick) {
      return h('button', {
        type: 'button',
        className: 'bs-mmd-iconbtn',
        title,
        'aria-label': title,
        onClick,
      }, glyph(ICONS[name]))
    }

    /**
     * 全屏看图：点图或「放大」打开，滚轮缩放、空格 + 左键拖动平移、Esc 关闭。
     * 缩放以光标为中心；平移用 drag 起点快照，避免拖拽时状态互相追。
     */
    function DiagramZoom({ svg, image, alt, dark, owner, onClose }) {
      const isImage = typeof image === 'string' && image !== ''
      const [scale, setScale] = useState(1)
      const [pos, setPos] = useState({ x: 0, y: 0 })
      const [spaceDown, setSpaceDown] = useState(false)
      const [dragging, setDragging] = useState(false)
      const stageRef = useRef(null)
      const innerRef = useRef(null)
      const dragRef = useRef(null)
      const closeRef = useRef(onClose)
      closeRef.current = onClose
      const viewRef = useRef({ scale: 1, x: 0, y: 0 })
      viewRef.current = { scale, x: pos.x, y: pos.y }

      useEffect(() => {
        const onKeyDown = (event) => {
          if (event.code === 'Escape') {
            event.preventDefault()
            closeRef.current()
            return
          }
          if (event.code === 'Space') {
            event.preventDefault()
            setSpaceDown(true)
          }
        }
        const onKeyUp = (event) => {
          if (event.code === 'Space') setSpaceDown(false)
        }
        const onBlur = () => setSpaceDown(false)
        window.addEventListener('keydown', onKeyDown, true)
        window.addEventListener('keyup', onKeyUp, true)
        window.addEventListener('blur', onBlur)
        const previousOverflow = document.body.style.overflow
        document.body.style.overflow = 'hidden'
        return () => {
          window.removeEventListener('keydown', onKeyDown, true)
          window.removeEventListener('keyup', onKeyUp, true)
          window.removeEventListener('blur', onBlur)
          document.body.style.overflow = previousOverflow
        }
      }, [])

      useEffect(() => {
        const stage = stageRef.current
        if (!stage) return undefined
        const onWheel = (event) => {
          event.preventDefault()
          const view = viewRef.current
          const rect = stage.getBoundingClientRect()
          const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, view.scale * (event.deltaY < 0 ? 1.12 : 1 / 1.12)))
          const ratio = next / view.scale
          const cx = event.clientX - rect.left - rect.width / 2 - view.x
          const cy = event.clientY - rect.top - rect.height / 2 - view.y
          setScale(next)
          setPos({ x: view.x - cx * (ratio - 1), y: view.y - cy * (ratio - 1) })
        }
        stage.addEventListener('wheel', onWheel, { passive: false })
        return () => stage.removeEventListener('wheel', onWheel)
      }, [])

      useEffect(() => {
        if (!dragging) return undefined
        const onMove = (event) => {
          const drag = dragRef.current
          if (!drag) return
          const dx = event.clientX - drag.startX
          const dy = event.clientY - drag.startY
          setPos({ x: drag.x + dx, y: drag.y + dy })
        }
        const onUp = () => {
          dragRef.current = null
          setDragging(false)
        }
        window.addEventListener('mousemove', onMove)
        window.addEventListener('mouseup', onUp)
        return () => {
          window.removeEventListener('mousemove', onMove)
          window.removeEventListener('mouseup', onUp)
        }
      }, [dragging])

      // 不靠测量：直接从 svg 的 viewBox 读自然宽高，算出「整张塞进舞台」的卡片尺寸。
      // 卡片布局尺寸就是最终可见尺寸，缩放只用来放大，所以不会被未缩放的巨大盒子带偏。
      const [box, setBox] = useState(null)
      const [imageSize, setImageSize] = useState(null)

      useEffect(() => {
        if (!isImage) {
          setImageSize(null)
          return undefined
        }
        let live = true
        const probe = new Image()
        probe.onload = () => {
          if (live) setImageSize({ w: probe.naturalWidth, h: probe.naturalHeight })
        }
        probe.onerror = () => {
          if (live) setImageSize(null)
        }
        probe.src = image
        return () => {
          live = false
          probe.onload = null
          probe.onerror = null
        }
      }, [image, isImage])

      useEffect(() => {
        const stage = stageRef.current
        if (!stage) return undefined
        const compute = () => {
          let naturalW = 0
          let naturalH = 0
          if (isImage) {
            if (!imageSize) return
            naturalW = imageSize.w
            naturalH = imageSize.h
          } else {
            const match = /viewBox="([^"]+)"/.exec(svg)
            if (!match) return
            const parts = match[1].trim().split(/[\s,]+/).map(Number)
            if (parts.length !== 4) return
            naturalW = parts[2]
            naturalH = parts[3]
          }
          const availableW = stage.clientWidth - 32
          const availableH = stage.clientHeight - 32
          if (!(naturalW > 0) || !(naturalH > 0) || availableW <= 0 || availableH <= 0) return
          const fit = Math.min(1, (availableW - 44) / naturalW, (availableH - 44) / naturalH)
          setBox({ w: naturalW * fit, h: naturalH * fit })
        }
        const raf = requestAnimationFrame(compute)
        let observer = null
        if (typeof ResizeObserver === 'function') {
          observer = new ResizeObserver(compute)
          observer.observe(stage)
        }
        return () => {
          cancelAnimationFrame(raf)
          if (observer) observer.disconnect()
        }
      }, [svg, image, isImage, imageSize])

      const zoomBy = (factor) => {
        setScale((current) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, current * factor)))
      }

      /** 回到「整张图」：卡片本身已经是塞满舞台的尺寸，缩放归 1、位移归零即可。 */
      const fitAll = () => {
        setScale(1)
        setPos({ x: 0, y: 0 })
      }

      const onMouseDown = (event) => {
        // 左键和中键都能拖；空格仍然保留（习惯性按住空格也不会坏）。
        if (event.button !== 0 && event.button !== 1) return
        event.preventDefault()
        dragRef.current = { startX: event.clientX, startY: event.clientY, x: pos.x, y: pos.y }
        setDragging(true)
      }

      const overlay = h('div', {
        className: 'bs-zoom',
        'data-scheme': dark ? 'dark' : 'light',
        'data-bs-zoom-image': isImage ? 'true' : undefined,
        'data-bs-zoom-owner': isImage ? owner : undefined,
      },
        h('div', {
          className: 'bs-zoom-stage',
          ref: stageRef,
          onMouseDown,
          'data-dragging': dragging ? 'true' : undefined,
          style: { cursor: dragging ? 'grabbing' : 'grab' },
        },
          h('div', {
            className: 'bs-zoom-inner',
            ref: innerRef,
            style: {
              // 缩放走布局尺寸而不是 transform：SVG 按目标像素宽度重新排版，
              // 文字始终是矢量的（transform 放大会让合成层被位图放大，发糊）。
              width: box ? (box.w * scale + 44) + 'px' : '94vw',
              height: box ? (box.h * scale + 44) + 'px' : 'auto',
              transform: 'translate(-50%, -50%) translate(' + pos.x + 'px, ' + pos.y + 'px)',
            },
          },
            isImage
              ? h('img', {
                  className: 'bs-zoom-image',
                  src: image,
                  alt: alt || '',
                  draggable: false,
                })
              : h('div', { dangerouslySetInnerHTML: { __html: svg } }))),
        h('div', { className: 'bs-zoom-bar' },
          h('span', { className: 'bs-zoom-hint' }, '滚轮缩放 · 左键拖动 · Esc 关闭'),
          h('div', { className: 'bs-zoom-actions' },
            iconButton('zoomOut', '缩小', () => zoomBy(1 / 1.25)),
            iconButton('zoomIn', '放大', () => zoomBy(1.25)),
            iconButton('reset', '整图适应屏幕', () => fitAll()),
            iconButton('close', '关闭', () => closeRef.current()))))

      return ReactDOM ? ReactDOM.createPortal(overlay, document.body) : overlay
    }

    /**
     * 原生 `math` 围栏只有公式，没有代码块外壳：settled 之后既复制不了源码，
     * 也没有"查看源码"。这里在它外面包一层和 mermaid 同款的头条。
     * order 压到最小，保证包在原生公式层外面（那层 settled 后不再渲染 children）。
     */
    function MathFence(props) {
      const code = typeof props.code === 'string' ? props.code : ''
      const streaming = props.streaming === true
      const native = props.children || h('pre', { className: 'bs-mmd-fallback' }, code)
      const dark = useScheme() === 'dark'
      const [showSource, setShowSource] = useState(false)

      if (streaming) return native

      return h('div', { className: 'bs-mmd', 'data-kind': 'math', 'data-scheme': dark ? 'dark' : 'light' },
        h('div', { className: 'bs-mmd-bar' },
          h('span', { className: 'bs-mmd-tag' }, '公式'),
          h('div', { className: 'bs-mmd-actions' },
            iconButton('code', showSource ? '查看公式' : '查看源码', () => setShowSource((value) => !value)),
            iconButton('copy', '复制源码', () => copyText(code)))),
        showSource
          ? h('pre', { className: 'bs-mmd-fallback' }, code)
          : h('div', { className: 'bs-mmd-body bs-mmd-math' }, native))
    }

    /**
     * 原生公式层也住在 ui-primitives 里。拿不到（平台表变了）就退回源码块，
     * 不要让整个插件在加载期抛错。
     */
    let formulaPrimitives = null
    try {
      formulaPrimitives = require('@deepseek-ai/dsh-client-ui-primitives')
    } catch {
      formulaPrimitives = null
    }

    /** ```latex / ```tex 围栏：原生只认 `math`，这里用同一个公式组件补上别名。 */
    function LatexFence(props) {
      const code = typeof props.code === 'string' ? props.code : ''
      const streaming = props.streaming === true
      const native = props.children || h('pre', { className: 'bs-mmd-fallback' }, code)
      const dark = useScheme() === 'dark'
      const [showSource, setShowSource] = useState(false)

      if (streaming) return native

      const formula = formulaPrimitives && typeof formulaPrimitives.FenceMathBlock === 'function'
        ? h(formulaPrimitives.FenceMathBlock, { code })
        : native

      return h('div', { className: 'bs-mmd', 'data-kind': 'math', 'data-scheme': dark ? 'dark' : 'light' },
        h('div', { className: 'bs-mmd-bar' },
          h('span', { className: 'bs-mmd-tag' }, '公式'),
          h('div', { className: 'bs-mmd-actions' },
            iconButton('code', showSource ? '查看公式' : '查看源码', () => setShowSource((value) => !value)),
            iconButton('copy', '复制源码', () => copyText(code)))),
        showSource
          ? h('pre', { className: 'bs-mmd-fallback' }, code)
          : h('div', { className: 'bs-mmd-body bs-mmd-math' }, formula))
    }

    const MMD_CSS = `
.bs-mmd {
  margin: 10px 0;
  border: 1px solid rgba(15, 23, 42, .1);
  border-radius: 12px;
  background: #fff;
  overflow: hidden;
}
.bs-mmd[data-scheme="dark"] {
  border-color: rgba(255, 255, 255, .12);
  background: #1b1e24;
}
.bs-mmd-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  border-bottom: 1px solid rgba(15, 23, 42, .07);
  font-size: 12px;
  color: #475569;
}
.bs-mmd[data-scheme="dark"] .bs-mmd-bar {
  border-bottom-color: rgba(255, 255, 255, .1);
  color: #a8b1bd;
}
.bs-mmd-tag { font-weight: 600; letter-spacing: .02em; }
.bs-mmd-actions { display: flex; gap: 2px; }
.bs-mmd-iconbtn {
  appearance: none;
  border: 0;
  background: transparent;
  color: inherit;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 24px;
  padding: 0;
  border-radius: 6px;
  cursor: pointer;
  opacity: .72;
}
.bs-mmd-iconbtn:hover { background: rgba(16, 185, 129, .12); opacity: 1; }
.bs-mmd[data-scheme="dark"] .bs-mmd-iconbtn:hover { background: rgba(52, 211, 153, .18); }
.bs-mmd-body {
  padding: 10px 12px;
  max-height: 480px;
  overflow: hidden;
  display: flex;
  justify-content: safe center;
  align-items: flex-start;
}
.bs-mmd-body > svg { flex: 0 0 auto; }
.bs-mmd-body svg { max-width: 100%; height: auto; }
.bs-mmd[data-kind="math"] .bs-mmd-body {
  display: flex;
  justify-content: center;
  align-items: center;
}
.bs-mmd[data-kind="math"] .bs-mmd-body > .katex-display { margin: 0; }
.bs-mmd[data-kind="math"] .bs-mmd-fallback { padding: 10px 12px; }
.bs-mmd-wait { padding: 0 12px 10px; font-size: 12px; color: #94a3b8; }
.bs-mmd-error {
  margin: 8px 10px 0;
  padding: 8px 10px;
  border-radius: 8px;
  font-size: 12px;
  line-height: 1.5;
  color: #b42318;
  background: rgba(254, 228, 226, .7);
  white-space: pre-wrap;
  word-break: break-word;
}
.bs-mmd[data-scheme="dark"] .bs-mmd-error {
  color: #fca5a5;
  background: rgba(127, 29, 29, .35);
}
.bs-mmd-native > * { margin: 0; }
.bs-mmd[data-view="render"] .bs-mmd-body { cursor: zoom-in; }
.bs-mmd-fallback {
  margin: 0;
  padding: 10px 12px;
  overflow: auto;
  font-size: 12.5px;
  line-height: 1.6;
  white-space: pre;
}
.bs-zoom {
  position: fixed;
  inset: 0;
  /* 顶部空出一条给系统的窗口按钮区（Electron 的 titleBarOverlay 盖不住），
     让那一条和遮罩之间有一条明确的边界。 */
  top: 40px;
  z-index: 2147483000;
  display: flex;
  flex-direction: column;
  background: rgba(255, 255, 255, .92);
  border-top: 1px solid rgba(15, 23, 42, .07);
}
.bs-zoom[data-scheme="dark"] {
  background: rgba(0, 0, 0, .96);
  border-top-color: rgba(255, 255, 255, .08);
}
.bs-zoom-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 16px 14px;
  color: #334155;
  font-size: 12.5px;
}
.bs-zoom-hint {
  opacity: .62;
  letter-spacing: .01em;
}
.bs-zoom-actions { display: flex; gap: 4px; }
.bs-zoom-actions .bs-mmd-iconbtn {
  color: inherit;
  opacity: .8;
}
.bs-zoom-actions .bs-mmd-iconbtn:hover {
  color: #0f172a;
  opacity: 1;
  background: rgba(15, 23, 42, .08);
}
.bs-zoom[data-scheme="dark"] .bs-zoom-bar { color: #e5e7eb; }
.bs-zoom[data-scheme="dark"] .bs-zoom-actions .bs-mmd-iconbtn:hover {
  color: #f2f6fb;
  background: rgba(255, 255, 255, .12);
}
.bs-zoom-stage {
  flex: 1;
  min-height: 0;
  position: relative;
  overflow: hidden;
  user-select: none;
}
.bs-zoom-stage[data-dragging="true"] { user-select: none; }
.bs-zoom-inner {
  position: absolute;
  left: 50%;
  top: 50%;
  transform-origin: center center;
  background: transparent;
  border-radius: 0;
  padding: 22px;
  box-shadow: none;
  max-width: none;
}
.bs-zoom[data-scheme="dark"] .bs-zoom-inner { background: transparent; }
.bs-zoom-inner svg { display: block; width: 100%; height: auto; max-width: none; background: transparent; }
.bs-zoom-inner .bs-zoom-image {
  display: block; width: 100%; height: 100%;
  object-fit: contain; user-select: none; -webkit-user-drag: none;
}
`

    return {
      inject: ['slots'],
      apply(ctx) {
        let theme = null
        try {
          theme = ctx.get && ctx.get('theme')
        } catch {
          theme = null
        }

        if (theme && typeof theme.getTheme === 'function') {
          try {
            themeStore.set(theme.getTheme().active.colorScheme)
          } catch {
            themeStore.set('light')
          }
          ctx.effect(() => ctx.on('theme/change', () => {
            try {
              themeStore.set(theme.getTheme().active.colorScheme)
            } catch {
              themeStore.set('light')
            }
          }))
        } else {
          try {
            const query = window.matchMedia('(prefers-color-scheme: dark)')
            themeStore.set(query.matches ? 'dark' : 'light')
            ctx.effect(() => {
              const onChange = () => themeStore.set(query.matches ? 'dark' : 'light')
              query.addEventListener('change', onChange)
              return () => query.removeEventListener('change', onChange)
            })
          } catch {
            themeStore.set('light')
          }
        }

        ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: 'better-standard',
          order: 30,
          label: () => '更好的标准模式',
        }, PanelIcon)))

        ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: 'better-standard',
        }, Page)))

        // ```mermaid 围栏：流式期间仍是原生代码块，文档落定后换成图。
        ctx.effect(() => ctx.slots.inject('conversation.chat.markdown.fence', () => ctx.slots.register({
          name: 'conversation.chat.markdown.fence',
          key: 'mermaid',
          id: 'better-standard/mermaid',
        }, MermaidFence)), 'better-standard: mermaid fence layer')

        // 原生 `math` 围栏只有公式、没有外壳；包一层让它也能复制源码。
        ctx.effect(() => ctx.slots.inject('conversation.chat.markdown.fence', () => ctx.slots.register({
          name: 'conversation.chat.markdown.fence',
          key: 'math',
          id: 'better-standard/math',
          order: -10,
        }, MathFence)), 'better-standard: math fence shell')

        // 原生层只认 `math`；`latex` / `tex` 这两个常见写法的别名由插件补。
        ctx.effect(() => ctx.slots.inject('conversation.chat.markdown.fence', () => ctx.slots.register({
          name: 'conversation.chat.markdown.fence',
          key: 'latex',
          id: 'better-standard/latex',
        }, LatexFence)), 'better-standard: latex fence alias')

        ctx.effect(() => ctx.slots.inject('conversation.chat.markdown.fence', () => ctx.slots.register({
          name: 'conversation.chat.markdown.fence',
          key: 'tex',
          id: 'better-standard/tex',
        }, LatexFence)), 'better-standard: tex fence alias')

        ctx.effect(() => {
          const style = document.createElement('style')
          style.dataset.bsMermaid = 'true'
          style.textContent = MMD_CSS
          document.head.appendChild(style)
          return () => style.remove()
        }, 'better-standard: mermaid styles')

        // 发出的消息里把 @绝对路径 显示成文件胶囊；只影响显示，模型收到的仍是路径文本。
        ctx.effect(() => ctx.slots.inject('conversation.user.text.node', () => ctx.slots.register({
          name: 'conversation.user.text.node',
          key: SENT_PATH_RULE_ID,
          priority: 100,
        }, SentFilePathChip)), 'better-standard: sent file path chips')

        ctx.effect(() => ctx.slots.inject('conversation.user.text.node', () => ctx.slots.register({
          name: 'conversation.user.text.node',
          key: SENT_IMAGE_RULE_ID,
          priority: 100,
        }, SentImageChip)), 'better-standard: sent image chips')

        ctx.inject(['uiConversation'], (scope) => {
          try {
            const ui = scope.uiConversation
            if (!ui || !ui.userText || typeof ui.userText.register !== 'function') return
            scope.effect(() => {
              const offs = [
                ui.userText.register(sentFilePathRule),
                ui.userText.register(sentImageRule),
              ]
              return () => {
                for (const off of offs) if (typeof off === 'function') off()
              }
            }, 'better-standard: sent chip rules')
          } catch {
            /* 渲染层没接上就不加这层显示 */
          }
        })

        ctx.effect(() => {
          const style = document.createElement('style')
          style.dataset.bsAddPanel = 'true'
          style.textContent = ADD_CSS
          document.head.appendChild(style)
          return () => style.remove()
        }, 'better-standard: add panel styles')

        ctx.effect(() => installAddTrigger(), 'better-standard: take over composer add button')
        ctx.effect(() => installSendButtons(), 'better-standard: send split button')
        ctx.effect(() => installSendKeyBehavior(), 'better-standard: send key behavior')
        // 立即装监听，不等 effect 调度；发送后的 React onClick 能用，输入框里的胶囊全靠这里。
        let disposeChipViewers = () => {}
        try {
          disposeChipViewers = installChipImageViewers()
        } catch {
          /* 装不上也不影响其他功能 */
        }
        ctx.effect(() => disposeChipViewers, 'better-standard: chip image viewers')
        let disposeAssistantFiles = () => {}
        try {
          disposeAssistantFiles = installAssistantFileChips()
        } catch {
          /* 助手行内文件卡片装不上也不影响其他功能 */
        }
        ctx.effect(() => disposeAssistantFiles, 'better-standard: assistant inline file chips')
        let disposeFileChipPreview = () => {}
        try {
          disposeFileChipPreview = installFileChipPreview()
        } catch {
          /* 文件悬浮面包屑装不上也不影响其他功能 */
        }
        ctx.effect(() => disposeFileChipPreview, 'better-standard: file chip path preview')

        // 每个会话的输入卡片单独注册：注入这一格属于哪个预置，非本模式的面板不接管「+」。
        ctx.inject(['slots', 'sessions', 'remote', 'remote.session', 'remote.workspaceFiles', 'sidebarRight', 'sidebarRightTabs'], (scope) => {
          composerBridge.sessions = scope.sessions
          remoteBridge = scope.remote || null
          sidebarBridge = scope.sidebarRight || null
          // 右侧栏「这台电脑」：注册 tab 类型 + 页面/标题插槽。
          scope.effect(() => scope.sidebarRightTabs.register(computerTabDefinition), 'better-standard: computer tab type')
          scope.effect(() => scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register({
            name: 'sidebar.right.pane.tab',
            key: COMPUTER_TAB_ID,
          }, ComputerExplorer)), 'better-standard: computer tab body')
          scope.effect(() => scope.slots.inject('sidebar.right.pane.tab.title', () => scope.slots.register({
            name: 'sidebar.right.pane.tab.title',
            key: COMPUTER_TAB_ID,
          }, ComputerTitle)), 'better-standard: computer tab title')
          scope.effect(() => scope.sidebarRightTabs.register(localFileTabDefinition), 'better-standard: local file tab type')
          scope.effect(() => scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register({
            name: 'sidebar.right.pane.tab',
            key: LOCAL_FILE_TAB_ID,
          }, LocalFilePage)), 'better-standard: local file tab body')
          scope.effect(() => scope.slots.inject('sidebar.right.pane.tab.title', () => scope.slots.register({
            name: 'sidebar.right.pane.tab.title',
            key: LOCAL_FILE_TAB_ID,
          }, LocalFileTitle)), 'better-standard: local file tab title')
          try {
            composerBridge.conversation = ctx.get('conversation') || null
          } catch {
            composerBridge.conversation = null
          }
          scope.effect(() => scope.slots.inject('conversation.input.overlay', () => scope.slots.register({
            name: 'conversation.input.overlay',
            id: 'better-standard-add-panel',
            order: 5,
            inject: sessionId => ({
              presetId: presetOfSession(scope.sessions, sessionId),
              sessionId,
            }),
          }, AddPanel)), 'better-standard: composer add panel')

          scope.effect(() => scope.slots.inject('conversation.input.overlay', () => scope.slots.register({
            name: 'conversation.input.overlay',
            id: 'better-standard-send-split',
            order: 6,
            inject: sessionId => ({
              presetId: presetOfSession(scope.sessions, sessionId),
              sessionId,
            }),
          }, SendSplit)), 'better-standard: send split menu')
        })

      },
    }
  },
})


