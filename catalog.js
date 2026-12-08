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

/**
 * deepseek-stack 技能包的中文对照。
 *
 * 技能正文不在这个包里：它们由 `../deepseek-stack/skills/<name>/SKILL.md` 提供，
 * 这里只负责面板上的中文标题。匹配按 SKILL.md 的 `name`，包自己更新了也不会错位；
 * 表里没有的名字退回显示原名。
 */
export const packTitles = {
  'ds-adopt': '接手别人的 PR',
  'ds-best-of-n': '多方案取最优',
  'ds-blast-radius': '评估改动影响面',
  'ds-blueprint': '先定类型与骨架',
  'ds-catchup': '补上离开期间的变化',
  'ds-context-reset': '长任务分段续跑',
  'ds-design': '有设计感的前端',
  'ds-design-audit': 'UI 打分与修复',
  'ds-explain': '讲清代码',
  'ds-help': '选技能',
  'ds-jury': '多模型会审',
  'ds-ledger': '决策账本',
  'ds-lessons': '把反复出错变成规则',
  'ds-mode': '常开的工作方式',
  'ds-plan-loop': '计划-执行循环',
  'ds-pr': '提 PR',
  'ds-pr-comments': '写 PR 评论',
  'ds-principles': '21 条工程铁律',
  'ds-ready': '推到合并前',
  'ds-review-loop': '作者+审者循环',
  'ds-revive': '复活旧 PR',
  'ds-sharpen': '把任务问深',
  'ds-ship': '一路推到合并',
  'ds-swarm': '并行分工汇总',
  'ds-tdd': '测试先行',
  'ds-unslop': '去掉 AI 味',
  'ds-unstick': '卡两次就换思路',
  'ds-verify-loop': '改完就跑验证',
  'ds-watch-pr': '盯 CI 与评审机器人',
}

/**
 * 每个技能下面那行小字的中文版。
 *
 * 只用于面板（和添加面板）显示；发给模型的技能描述仍然是 SKILL.md 里那句英文原文——
 * 模型靠它路由，替它改文案风险比收益大。表里没有的名字自动退回英文原文。
 */
export const packNotes = {
  'ds-adopt': '在别人已有的 PR 或分支上接着做，把原目标收尾；功劳仍算第一批作者的。',
  'ds-best-of-n': '同一个任务并行做 N 份，挑最好的当底子，再把其余几份的亮点补进来。怕一次做不对时用。',
  'ds-blast-radius': '看这次改动会波及 diff 之外的哪些地方，再跑真实代码验证关键那条安全结论。上线前用。',
  'ds-blueprint': '先把类型、函数签名、模块划分定下来并对齐，再照着写实现。怕一开始就写歪结构时用。',
  'ds-catchup': '用大白话讲清你离开这段时间改了什么，再把还等你拍板的事一件件列出来。',
  'ds-context-reset': '长任务维护一份 PROGRESS.md；上下文变长或开始重复时，换新会话只读这份文件接着干。',
  'ds-design': '做前端时先定一套明确的视觉方向，别做成那种一眼 AI 的模板脸。',
  'ds-design-audit': '按证据给现有界面打分，再优先修影响最大的问题。界面发虚、发乱或上线前用。',
  'ds-explain': '用能听懂的话讲清这段代码在干什么、为什么这么写、改的时候要注意什么。',
  'ds-help': '拿不准该用哪个技能时问它：说一下任务，它挑一个并说明理由。',
  'ds-jury': '拉两三个不同模型各自独立评审同一份改动，来回修到都说没问题。',
  'ds-ledger': '长跑或无人值守时，一个决定记一行，每步之前重读一遍，防止越跑越偏。',
  'ds-lessons': '把反复犯的错变成硬约束：优先补类型，其次 lint、测试、文档，顺手做一次复盘。',
  'ds-mode': '最基础的干活方式：复述任务、先读再改、小步验证、拿证据说话、报告写短。',
  'ds-plan-loop': '先写带验收标准的编号计划，换个视角批一遍，改完再一步一步做。',
  'ds-pr': '把当前分支提成一个简短清楚的 PR：先说清问题是什么，再说怎么解的。',
  'ds-pr-comments': '替你发 PR 评论时统一格式：注明是谁说的、不带密钥、不甩锅。发回复或驳回理由时用。',
  'ds-principles': '21 条工程判断口诀，每条都标了什么时候用：选结构、定 diff 大小、调试、写测试。',
  'ds-ready': '走完整套交付流程，但停在「可以合了」这一步，永不自己合并。',
  'ds-review-loop': '作者和一个全新上下文的审者来回打磨，直到双方都认为对了，最多四轮。',
  'ds-revive': '先看旧 PR 的思路还适不适用于现在的代码，再决定 rebase、重做还是建议关掉。',
  'ds-sharpen': '把目标复述一遍，把任务做深而不是做大，重写需求，顺便挑一挑计划里的漏洞。',
  'ds-ship': '从代码一路推到合并：构建、证明、评审、提 PR、盯 CI，绿了就合。',
  'ds-swarm': '把活切成几块并行派出去，或者让几个方案赛跑，收齐结果合成一份有证据的报告。',
  'ds-tdd': '修 bug 先写一个能正确失败的测试，再改最小的代码让它过。',
  'ds-unslop': '把文案和注释里的 AI 腔去掉，换成具体、平实的人话。',
  'ds-unstick': '同一个错修两次还在就停下：说出这些修法共同的假设，直接验证它，再换三条别的路。',
  'ds-verify-loop': '改完就真跑一遍检查，读真实报错，修根因再重跑，直到通过或到轮次上限。',
  'ds-watch-pr': '盯着一个 PR 的 CI 和评审，真问题就修，直到可以合并、已合或卡住为止。',
}

