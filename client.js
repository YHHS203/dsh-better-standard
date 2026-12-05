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

    /** 与 catalog.js 的 PRESET_ID 同一个值：client 不能用 ESM 引 host 的目录，只能照抄。 */
    const PRESET_ID = 'better-standard'

    /** 「+」面板插入指令/技能时，需要会话的 input shell。 */
    const composerBridge = { sessions: null, conversation: null }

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

    /** 左栏分区；先给空壳，内容后续往里接。 */
    const ADD_SECTIONS = [
      { key: 'file', label: '文件', hint: '本地文件、图片与附件' },
      { key: 'commands', label: '指令', hint: '斜杠命令' },
      { key: 'skills', label: '技能', hint: '技能说明' },
      { key: 'modes', label: '模式', hint: 'Agent 预设' },
    ]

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
      const icon = data.folder === true ? '📂' : '📃'
      return h('span', { className: 'bs-sent-file-chip', title: path }, `${icon}〖-${label}-〗`)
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
      return h('span', { className: 'bs-sent-image-chip', title: `〖-${label}-〗` }, `📜〖-${label}-〗`)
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
      return emitReferenceChip(sessionId, inputActions, {
        source: 'reference',
        ref: mention,
        label: `${folder ? '📂' : '📃'}〖-${clean}-〗`,
        clipboardText: mention,
      })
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
        const inner = chip.querySelector('[title]')
        const label = inner ? inner.getAttribute('title') || '' : ''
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
    const isImageName = name => IMAGE_NAME_RE.test(String(name || ''))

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
.bs-file-row{display:flex;align-items:baseline;gap:8px;padding:5px 8px;border-radius:8px;font-size:12.5px;color:#374151;}
.bs-file-row:hover{background:#f6f7f6;}
.bs-add-panel[data-scheme=dark] .bs-file-row{color:#d2d2d2;}
.bs-add-panel[data-scheme=dark] .bs-file-row:hover{background:#2f2f2f;}
.bs-file-row__name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.bs-file-row__meta{flex:none;font-size:11px;color:#9ca3af;font-variant-numeric:tabular-nums;}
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
/* 只按 title 文案认，不按 source 认：source 必须用 DSH 自带的 reference，否则发送时没有 serializer。 */
[data-composer-card] span[title^="〖-"][title$="-〗"],
[data-composer-card] span[title^="📃〖-"][title$="-〗"],
[data-composer-card] span[title^="📂〖-"][title$="-〗"]{
  position:relative;
  display:inline-flex;align-items:center;vertical-align:baseline;
  margin:0 1px;padding:0 8px;border-radius:999px;
  background:#fff;color:#111827;
  box-shadow:0 1px 2px rgba(15,23,42,.10);
  transition:background .12s ease,box-shadow .14s ease;
}
[data-composer-card] span[title^="〖-"][title$="-〗"]::before{
  content:"📜";flex:none;
  font-size:inherit;line-height:1;margin-right:-3px;
  font-family:"Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif;
}
[data-composer-card] span[title^="〖-"][title$="-〗"]:hover,
[data-composer-card] span[title^="📃〖-"][title$="-〗"]:hover,
[data-composer-card] span[title^="📂〖-"][title$="-〗"]:hover{
  background:#eef4ff;box-shadow:0 4px 14px -4px rgba(15,23,42,.28);
}
/* 悬停时用 × 盖住左侧图标，不占额外宽度；点击落在最左 30px 由 JS 接管。 */
[data-composer-card] span[title^="〖-"][title$="-〗"]:hover::after,
[data-composer-card] span[title^="📃〖-"][title$="-〗"]:hover::after,
[data-composer-card] span[title^="📂〖-"][title$="-〗"]:hover::after{
  content:"×";position:absolute;left:2px;top:50%;transform:translateY(-50%);
  width:22px;height:20px;display:flex;align-items:center;justify-content:center;
  border-radius:999px;background:#eef4ff;color:#2563eb;font-size:14px;font-weight:600;line-height:1;
  font-family:system-ui,-apple-system,sans-serif;pointer-events:none;
}
[data-composer-card] span[title^="〖-"][title$="-〗"] > [aria-hidden="true"],
[data-composer-card] span[title^="📃〖-"][title$="-〗"] > [aria-hidden="true"],
[data-composer-card] span[title^="📂〖-"][title$="-〗"] > [aria-hidden="true"]{
  display:none;
}

/* ---------- 聊天记录里的 @绝对路径 / 图片胶囊：显示成胶囊（只改显示） ---------- */
.bs-sent-file-chip,
.bs-sent-image-chip{
  display:inline-flex;align-items:center;vertical-align:baseline;
  max-width:100%;padding:0 7px;border-radius:999px;
  background:rgba(255,255,255,.78);color:inherit;
  box-shadow:0 1px 2px rgba(15,23,42,.08);
  font-size:inherit;line-height:1.5;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
}
.bs-sent-file-chip:hover,
.bs-sent-image-chip:hover{background:#fff;}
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
        throw new Error((data && data.error) || `请求失败（HTTP ${response.status}）`)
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
      const [files, setFiles] = useState(null)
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
          const [panelState, diagnostics, fileList] = await Promise.all([
            call('/state'),
            call('/diagnostics').catch(() => null),
            call('/files').catch(() => null),
          ])
          setState(panelState)
          setPresets(diagnostics && Array.isArray(diagnostics.presets) ? diagnostics.presets : [])
          setFiles(fileList && Array.isArray(fileList.files) ? fileList.files : [])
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

      const [filesBusy, setFilesBusy] = useState(false)
      const filesSeen = useRef(false)

      const refreshFiles = useCallback(async () => {
        setFilesBusy(true)
        try {
          const result = await call('/files')
          setFiles(Array.isArray(result.files) ? result.files : [])
        } catch (err) {
          notify(err && err.message ? err.message : String(err), 'error')
        } finally {
          setFilesBusy(false)
        }
      }, [notify])

      // 从别的格子切回「本地文件」时重读一次目录；添加面板刚收进来的文件不会漏。
      useEffect(() => {
        if (section !== 'files') return
        if (!filesSeen.current) {
          filesSeen.current = true
          return
        }
        refreshFiles()
      }, [section, refreshFiles])

      /* ---------- 存储位置 ---------- */

      const [dirDraft, setDirDraft] = useState('')
      const [dirBusy, setDirBusy] = useState(false)

      useEffect(() => {
        if (state && state.storage) setDirDraft(state.storage.configured || '')
      }, [state])

      const saveDir = useCallback(async (value) => {
        if (dirBusy) return
        setDirBusy(true)
        try {
          const data = await call('/settings', { storageDir: typeof value === 'string' ? value : '' })
          setState(previous => (previous === null ? previous : { ...previous, storage: data.storage }))
          setDirDraft(data.storage.configured || '')
          notify(value === '' ? '已恢复默认位置' : '存储位置已保存')
          await refreshFiles()
        } catch (err) {
          notify(err && err.message ? err.message : String(err), 'error')
        } finally {
          setDirBusy(false)
        }
      }, [dirBusy, notify, refreshFiles])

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
        { key: 'files', label: '本地文件', hint: '添加面板收进来的文件、粘贴的截图，落在这个目录里。' },
        { key: 'commands', label: '本地指令', hint: 'DSH 内置指令，加上本模式自己注册的 8 条。' },
        { key: 'skills', label: '技能', hint: '技能包：选中后会把它的说明注入给模型。' },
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
        files: files === null ? null : files.length,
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

      /* ---------- 本地文件 ---------- */

      const storageCard = state === null || state.storage === undefined || state.storage === null
        ? null
        : h('section', { className: 'bs-card' },
          h('h2', { className: 'bs-h2' }, '存放位置'),
          h('p', { className: 'bs-p' }, '「添加面板」收进来的文件、Ctrl+V 贴的截图，都落到这个目录。留空用默认位置。'),
          h('div', { className: 'bs-set' },
            h('input', {
              className: 'bs-input',
              value: dirDraft,
              placeholder: state.storage.defaultDir,
              spellCheck: false,
              disabled: dirBusy,
              onChange: event => setDirDraft(event.target.value),
              onKeyDown: (event) => {
                if (event.key === 'Enter') saveDir(dirDraft)
              },
            }),
            h('button', {
              type: 'button',
              className: 'bs-btn bs-btn--ghost',
              disabled: dirBusy,
              onClick: () => saveDir(dirDraft),
            }, '保存'),
            h('button', {
              type: 'button',
              className: 'bs-btn bs-btn--plain',
              disabled: dirBusy,
              onClick: () => saveDir(''),
            }, '默认'),
          ),
          h('p', { className: 'bs-path' }, `当前生效：${state.storage.resolved}`),
          h('p', { className: 'bs-foot', style: { marginTop: '6px' } }, `默认位置：${state.storage.defaultDir}`),
        )

      const shownFiles = files === null ? null : files.filter(file => hit(file.name))
      const fileRows = files === null
        ? h('p', { className: 'bs-p' }, '读取中…')
        : files.length === 0
          ? h('div', { className: 'bs-empty' }, '这个目录还是空的。去输入框「+」里拖一个进来。')
          : shownFiles.length === 0
            ? h('div', { className: 'bs-empty' }, '没有匹配的文件。')
            : h('div', { className: 'bs-filelist' }, shownFiles.map(file => h('div', {
                key: file.path || file.name,
                className: 'bs-filerow',
                title: file.path || file.name,
              },
                h('span', { className: 'bs-filerow__name' }, file.name),
                h('span', { className: 'bs-filerow__meta' }, humanSize(file.size)),
              )))

      const filesPanel = h(React.Fragment, null,
        storageCard,
        h('section', { className: 'bs-card' },
          h('div', { className: 'bs-filehead' },
            h('h2', { className: 'bs-h2' }, '目录里的文件'),
            h('button', {
              type: 'button',
              className: 'bs-btn bs-btn--plain',
              disabled: filesBusy,
              onClick: refreshFiles,
            }, filesBusy ? '刷新中…' : '刷新'),
          ),
          h('p', { className: 'bs-p' }, '最近 40 个；同名进来自动加 (2)。'),
          fileRows,
        ),
      )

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
      const builtinsShown = state === null || state.glossary === null || state.glossary === undefined
        || !Array.isArray(state.glossary.builtins)
        ? null
        : state.glossary.builtins.filter(row => hit(row.name, row.title, row.text))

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
          state.glossary === null || state.glossary === undefined || !Array.isArray(state.glossary.builtins)
            ? null
            : h(React.Fragment, null,
              h('section', { className: 'bs-card bs-readonly' },
                h('h2', { className: 'bs-h2' }, 'DSH 内置指令'),
                h('p', { className: 'bs-p' }, '这些由 DSH 自己提供。开关只影响这里的显示，不会让指令失效。'),
              ),
              builtinsShown.length === 0
                ? h('section', { className: 'bs-card' },
                    h('div', { className: 'bs-empty' }, '没有匹配的内置指令。'))
                : h('section', { className: 'bs-list' },
                    builtinsShown.map(row => {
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
                    }),
                  ),
            ),
        )

      /* ---------- 技能 ---------- */

      const skills = state && state.glossary && Array.isArray(state.glossary.skills) ? state.glossary.skills : null
      const skillsShown = skills === null ? null : skills.filter(skill => hit(skill.name, skill.title, skill.text))
      const skillsPanel = h(React.Fragment, null,
        h('section', { className: 'bs-card' },
          h('h2', { className: 'bs-h2' }, '技能包'),
          h('p', { className: 'bs-p' }, '这些是 DSH 自带的技能：选中后会把它的说明注入给模型。按蓝色标出来，和本模式的绿卡区分。'),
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
            : '还没有会话在用「更好的标准模式」：新建会话时选它。'} 内置的 /goal、/plan、/compact 等由 DSH 提供，不受这里的开关影响。`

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
.bs-readonly{margin-top:6px;}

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
            storage: value.storage || null,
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

      const refreshFiles = useCallback(async () => {
        try {
          const result = await call('/files')
          setFiles(Array.isArray(result.files) ? result.files : [])
        } catch (error) {
          setFileError(error && error.message ? error.message : String(error))
        }
      }, [])

      useEffect(() => {
        if (!open) return
        refreshFiles()
      }, [open, refreshFiles])


      const uploadFiles = useCallback(async (list, asShot) => {
        const picked = Array.from(list || []).slice(0, 20)
        if (picked.length === 0) return

        // 图片交给 DSH 原生附件 file input：原生栏自己挂图、自己出缩略图。
        const imageFiles = picked.filter(file => /^image\//i.test(file.type) || isImageName(file.name))
        if (imageFiles.length > 0) {
          if (imageFiles.length !== picked.length) {
            setFileError('一次只处理图片或文件，别混着加。')
            return
          }
          if (addImageFilesToComposer(sessionId, inputActions, picked, markerRef.current)) {
            // 图片进原生附件栏（上方原生显示保留），正文再插一条纯文本胶囊。
            addPanelStore.closeFor(sessionId)
            return
          }
          setFileError('没找到 DSH 原生的附件入口，图片没加上；刷新页面再试。')
          return
        }

        setFileBusy(true)
        setFileError('')
        let failed = false
        try {
          for (const file of picked) {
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
              const result = await call('/files', { items: [item] })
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
        const list = Array.from(urls || []).slice(0, 20)
        if (list.length === 0) return
        setFileBusy(true)
        setFileError('')
        let failed = false
        try {
          for (const url of list) {
            let saved = null
            try {
              const result = await call('/files', { items: [{ kind: 'url', url }] })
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
              const response = await fetch(`${API}/files/raw?path=${encodeURIComponent(saved.path)}`, {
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
          const images = imageFilesFromClipboard(event.clipboardData)
          if (images.length > 0) {
            // 找不到原生附件入口就别拦，让 DSH 自己试。
            if (nativeFileInputOf(card) === null) return
            event.preventDefault()
            event.stopPropagation()
            if (addImageFilesToComposer(sessionId, inputActions, images, card)) {
              addPanelStore.closeFor(sessionId)
            }
            return
          }
          // 粘贴的是普通文件：有宿主路径就插 📃 卡片（ref 就是 @path）。
          const files = Array.from((event.clipboardData && event.clipboardData.files) || [])
          if (files.length === 0) return
          if (files.some(file => /^image\//i.test(file.type))) return
          const paths = files.map(hostPathOf)
          if (paths.some(value => value === '')) return
          if (!referenceEventReady(sessionId)) return
          event.preventDefault()
          event.stopPropagation()
          for (let index = 0; index < files.length; index += 1) {
            insertFileCard(sessionId, inputActions, files[index].name, paths[index], false)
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
          const images = files.filter(file => /^image\//i.test(file.type) || isImageName(file.name))
          if (images.length === files.length) {
            if (nativeFileInputOf(card) === null) return
            event.__bsHandled = true
            event.preventDefault()
            event.stopPropagation()
            if (addImageFilesToComposer(sessionId, inputActions, images, card)) {
              addPanelStore.closeFor(sessionId)
            }
          } else if (images.length === 0) {
            // 全是普通文件 / 文件夹：要有宿主路径才能生成原生 @path 引用。
            const paths = files.map(hostPathOf)
            if (paths.some(value => value === '')) return
            if (!referenceEventReady(sessionId)) return
            const directories = droppedDirectoriesOf(transfer, files)
            event.__bsHandled = true
            event.preventDefault()
            event.stopPropagation()
            for (let index = 0; index < files.length; index += 1) {
              insertFileCard(sessionId, inputActions, files[index].name, paths[index], directories.has(files[index]))
            }
          } else {
            // 图片和文件混着拖：整单交给 DSH，别拆坏。
            return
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
          const card = ownComposerCard()
          if (card === null) return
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
          const inner = chip.querySelector('[title]')
          const label = inner ? inner.getAttribute('title') || '' : ''
          if (label === '') return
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

        document.addEventListener('paste', onPaste, true)
        document.addEventListener('click', onNativeRemoveClick, true)
        document.addEventListener('click', onChipDeleteClick, true)
        document.addEventListener('keyup', onReconcileImages, true)
        document.addEventListener('input', onReconcileImages, true)
        document.addEventListener('dragenter', onDragCatch, true)
        document.addEventListener('dragover', onDragCatch, true)
        document.addEventListener('drop', onDrop, true)
        document.addEventListener('drop', onAnyDrop, true)
        window.addEventListener('mouseup', onAnyMouseUp, true)
        return () => {
          document.removeEventListener('paste', onPaste, true)
          document.removeEventListener('click', onNativeRemoveClick, true)
          document.removeEventListener('click', onChipDeleteClick, true)
          document.removeEventListener('keyup', onReconcileImages, true)
          document.removeEventListener('input', onReconcileImages, true)
          document.removeEventListener('dragenter', onDragCatch, true)
          document.removeEventListener('dragover', onDragCatch, true)
          document.removeEventListener('drop', onDrop, true)
          document.removeEventListener('drop', onAnyDrop, true)
          window.removeEventListener('mouseup', onAnyMouseUp, true)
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
              },
                h('span', { className: 'bs-file-row__name' }, file.name),
                h('span', { className: 'bs-file-row__meta' }, humanSize(file.size)),
              )))

          const storage = data === null ? null : data.storage
          return h('div', { className: 'bs-file', onDragOver, onDragLeave, onDrop },
            drop,
            fileError === '' ? null : h('div', { className: 'bs-add-panel__error' }, fileError),
            list,
            storage === null
              ? null
              : h('div', { className: 'bs-drop__note' },
                  `存到：${storage.resolved}；再在输入框里插入 @ 引用`),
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
              builtins.length === 0 ? null : h(React.Fragment, null,
                h('div', { className: 'bs-add-panel__group' }, 'DSH 内置'),
                builtins.map(item => pick(`builtin-${item.name}`, item.name, item.title, true)),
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
    function DiagramZoom({ svg, dark, onClose }) {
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

      useEffect(() => {
        const stage = stageRef.current
        if (!stage) return undefined
        const compute = () => {
          const match = /viewBox="([^"]+)"/.exec(svg)
          if (!match) return
          const parts = match[1].trim().split(/[\s,]+/).map(Number)
          if (parts.length !== 4) return
          const naturalW = parts[2]
          const naturalH = parts[3]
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
      }, [svg])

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
            dangerouslySetInnerHTML: { __html: svg },
          })),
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

        // 每个会话的输入卡片单独注册：注入这一格属于哪个预置，非本模式的面板不接管「+」。
        ctx.inject(['slots', 'sessions'], (scope) => {
          composerBridge.sessions = scope.sessions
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
        })

      },
    }
  },
})


