/**
 * 「更好的标准模式」· 指令目录
 *
 * Host 与 Client 共用这一份目录：Host 用它注册斜杠命令，Client 用它渲染开关面板。
 * 每个条目只描述"用户按了什么 → 模型收到什么"，不引入新的工具或权限。
 */

export const PRESET_ID = 'better-standard'
export const PRESET_NAME = '更好的标准模式'

/** 输入为空时的占位，避免提示词里出现空的"重点："。 */
const orFallback = (value, fallback) => (value !== '' ? value : fallback)

/**
 * @typedef {object} CatalogEntry
 * @property {string} id       稳定标识（也是 / 命令名）
 * @property {string} name     斜杠命令名（不含 /）
 * @property {string} title    面板里的中文标题，也是 / 菜单里的一行说明
 * @property {string} description 面板里的说明
 * @property {string} hint     输入提示，例如 "[重点]"
 * @property {boolean} defaultOn 默认是否启用
 * @property {(input: string) => string} prompt 注入给模型的指令正文
 */

/** @type {readonly CatalogEntry[]} */
export const catalog = [
  {
    id: 'ask',
    name: 'ask',
    title: '先问再做',
    description: '让模型在动手前先问你几个关键问题，把选项确认清楚再开始。',
    hint: '[补充说明]',
    defaultOn: true,
    prompt: input => [
      '[/ask] 先不要动手。',
      '请先用 ask_user_question 问我 2~4 个对方案影响最大的问题（每题给 2~4 个选项，允许自定义回答），等我回答后再继续。',
      `补充：${orFallback(input, '（无）')}`,
    ].join('\n'),
  },
  {
    id: 'review',
    name: 'review',
    title: '审查改动',
    description: '只审不改：看 git diff，按严重程度列出问题，给到文件与行号。',
    hint: '[重点]',
    defaultOn: true,
    prompt: input => [
      '[/review] 请审查当前工作区的改动：先用 git status / git diff 看清范围，再逐项列出问题（正确性、边界情况、安全、可维护性），按严重程度排序，指出具体文件与行号，并给出最小修改建议。',
      '这一轮不要直接改代码。',
      `重点：${orFallback(input, '（无，按通用优先级）')}`,
    ].join('\n'),
  },
  {
    id: 'test',
    name: 'test',
    title: '跑测试',
    description: '找出本仓库正确的测试命令，跑通为止，失败就修到绿。',
    hint: '[范围]',
    defaultOn: true,
    prompt: input => [
      '[/test] 请运行与本任务相关的测试：先从仓库的 package.json / 脚本里确认正确的测试命令，再执行；有失败就定位并修到通过。',
      '如果测试本身有问题，说明原因并给出替代验证方式，不要删断言。',
      `范围：${orFallback(input, '（与本任务相关的全部）')}`,
    ].join('\n'),
  },
  {
    id: 'explain',
    name: 'explain',
    title: '讲解',
    description: '先读代码再讲：做什么、关键数据流、改动时要注意的坑。',
    hint: '<文件|函数|改动>',
    defaultOn: true,
    prompt: input => [
      '[/explain] 请用中文讲清下面这个对象：它做什么、关键数据流怎么走、改动时要注意哪些坑。',
      '先读代码再回答，不要凭猜测。',
      `对象：${orFallback(input, '（请先问我具体要看哪一块）')}`,
    ].join('\n'),
  },
  {
    id: 'status',
    name: 'status',
    title: '状态',
    description: '简报：正在做什么、下一步、卡在哪，不复述历史。',
    hint: '',
    defaultOn: true,
    prompt: () => [
      '[/status] 请用中文汇报当前状态：正在做的任务、进度、下一步、卡住的地方（没有就说没有）。',
      '简短，不要复述历史，不要罗列工具调用。',
    ].join('\n'),
  },
  {
    id: 'summarize',
    name: 'summarize',
    title: '总结',
    description: '把这段对话收成：目标、已完成、关键决定与理由、未完成项。',
    hint: '',
    defaultOn: true,
    prompt: () => [
      '[/summarize] 请用中文总结这段对话：目标、已完成、关键决定与理由、未完成项。',
      '保留具体文件与命令名，方便之后回查。',
    ].join('\n'),
  },
  {
    id: 'handoff',
    name: 'handoff',
    title: '交接',
    description: '写一段可以直接交给另一个人的接手说明。',
    hint: '[接手人背景]',
    defaultOn: true,
    prompt: input => [
      '[/handoff] 请写一段交接说明：现在做到哪、下一步该做什么、有哪些未决问题与风险。',
      '写成可以直接交给另一个人的简短说明，不要写成日记。',
      `接手人背景：${orFallback(input, '（无）')}`,
    ].join('\n'),
  },
  {
    id: 'commit',
    name: 'commit',
    title: '提交',
    description: '复核改动、按逻辑分组、写清提交信息；默认关闭，需要时再打开。',
    hint: '[提交信息要求]',
    defaultOn: false,
    prompt: input => [
      '[/commit] 请把当前改动整理成一次提交：先 git status / git diff 复核，按逻辑分组，写清提交信息。',
      '不要提交无关文件、构建产物或密钥；不确定的文件先问我。',
      `提交信息要求：${orFallback(input, '（按仓库既有风格）')}`,
    ].join('\n'),
  },
]

/** 默认启用表：{ [id]: boolean }。 */
export const defaults = Object.freeze(Object.fromEntries(catalog.map(entry => [entry.id, entry.defaultOn])))

/** 按 id 找条目。 */
export function findCommand(id) {
  return catalog.find(entry => entry.id === id)
}

/**
 * `/` 菜单里那些英文条目的中文对照。
 *
 * 这些文字来自 DSH 内置命令与各个技能包（`SKILL.md` 的 frontmatter），插件改不动它们
 * 在菜单里的展示，所以面板里给一份对照表，方便查"这一条到底是干嘛的"。
 */
export const glossary = {
  note: '这几组来自 DSH 与技能包本身，菜单里的名字和说明是英文；本模式的 8 条指令本来就是中文。',
  builtins: [
    { name: 'clear', title: '先交接再清空', text: '按人设约定先写好交接条，再清空上下文，回到人设卡与账本。' },
    { name: 'compact', title: '压缩上下文', text: '手动把较早的对话压缩掉，给后续对话腾上下文。' },
    { name: 'export', title: '导出会话', text: '把当前会话内容导出成 ZIP 下载。' },
    { name: 'feedback', title: '提交反馈', text: '给这一段会话记一条反馈。' },
    { name: 'goal', title: '长期目标', text: '设置或查看跨轮目标；可 pause / resume / edit / clear。' },
    { name: 'permission', title: '权限预设', text: '切换沙箱模式与审批策略（只读 / 工作区可写 / 完全权限）。' },
    { name: 'plan', title: '计划模式', text: '进入计划模式，先出方案再动手；/plan off 退出。' },
    { name: 'find-plugin', title: '找插件', text: '用一句话说需求，让模型从插件市场里挑合适的插件。' },
  ],
  skills: [
    { name: 'archify', title: '画架构图', text: '生成架构 / 流程 / 时序 / 数据流等图，输出可交互的 HTML。' },
    { name: 'diagnose-windows-sandbox-acl', title: '修沙箱 ACL', text: 'Windows 上写文件被沙箱拒绝时，诊断并修复路径权限。' },
    { name: 'dsh-doc', title: 'DSH 资料', text: '查 DSH 自身的文档、插件与预置开发规范。' },
    { name: 'office', title: 'Office 通用', text: 'Office 文件的渲染、转换与公式重算。' },
    { name: 'office-docx', title: 'Word', text: '读、写、改 Word 文档（.docx）。' },
    { name: 'office-pptx', title: 'PowerPoint', text: '读、写、改演示文稿（.pptx）。' },
    { name: 'office-xlsx', title: 'Excel', text: '读、写、改工作簿与公式（.xlsx）。' },
    { name: 'write-notes-like-deepseek', title: '写决策笔记', text: '把非平凡的改动写成 .agents/notes 下的决策笔记。' },
  ],
}

