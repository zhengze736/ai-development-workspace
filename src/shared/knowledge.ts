import type { Role } from './workspace'
import type { Project } from './model'
export type SourceMode = 'off' | 'search' | 'rules' | 'matches'
export type Source = {
  id: string
  name: string
  path: string
  type: 'private' | 'obsidian' | 'codex' | 'linked'
  mode: SourceMode
  available: boolean
  registered: boolean
}
export type MemoryHit = {
  id: string
  sourceId: string
  source: string
  path: string
  title: string
  text: string
  line: number
  hash: string
  kind: '通用规则' | '岗位规则' | '项目记忆' | '个人笔记' | '共享记忆'
}
export type RecallRequest = { projectId: string; request: string; role?: Role; manual?: string[] }
export type Recall = { token: string; hits: MemoryHit[]; warnings: string[] }
export type Selection = { token: string; ids: string[] }
export type SnippetRef = Omit<MemoryHit, 'text'>
export type SymbolHit = {
  name: string
  kind: string
  file: string
  line: number
  links?: { relation: string; file: string; name: string; line: number }[]
}
export type IndexInfo = {
  at: number
  state: 'ready' | 'empty' | 'missing' | 'error' | 'off'
  files: number
  nodes: number
  edges: number
  languages: string[]
  info: string
  version: string
}
export type ProjectSetup = {
  role: Role
  created: string[]
  kept: string[]
  root: string
  initialized: number
  index?: IndexInfo
  profile: string
}
export type AgentContext = {
  snippets: SnippetRef[]
  graph?: IndexInfo
  symbols: SymbolHit[]
  warnings: string[]
}
export type InstallInfo = {
  obsidian: string
  obsidianVersion: string
  graph: string
  graphVersion: string
  bundled: boolean
  defaultBase: string
  portable: string
  installBusy: boolean
}
export type Preferences = { autoRecall: boolean; autoGraph: boolean; limit: number }
export type MemoryChannel = 'builtin' | 'codex'
export type MemoryConnection = {
  target: MemoryChannel
  builtin: boolean
  codex: boolean
  linked?: MemoryChannel
  checkedAt?: number
  error?: string
}
export type IndexState = {
  memoryConnection: MemoryConnection
  linkedGraphs: Record<string, IndexInfo>
  preferences: Preferences
  tools: InstallInfo
  sources: Source[]
  setups: Record<string, ProjectSetup>
}
export type SearchResult = { hits: MemoryHit[]; scanned: number; warnings: string[] }
export type NewMemory = {
  title: string
  text: string
  kind: 'rule' | 'shared' | 'project' | 'role'
  projectId?: string
  role?: Role
  tags: string
}
export type KnowledgeCommands = {
  scanTools: [undefined, InstallInfo]
  toolPath: [{ tool: 'obsidian' | 'graph'; path: string }, InstallInfo]
  installTool: [{ tool: 'obsidian' | 'graph'; parent: string; installer?: string }, InstallInfo]
  memoryOptions: [Preferences, void]
  linkVault: [string, Source]
  sourceMode: [{ id: string; mode: SourceMode }, void]
  memorySearch: [{ text: string; sourceId?: string; projectId?: string; role?: Role }, SearchResult]
  memoryNote: [NewMemory, MemoryHit]
  connectMemory: [MemoryChannel, MemoryConnection]
  saveMemory: [
    { note: NewMemory; target: MemoryChannel; sourceId: string; confirmed: boolean },
    { hit: MemoryHit; duplicate: boolean },
  ]
  memoryOpen: [{ id: string; how: 'locate' | 'obsidian' }, void]
  memoryFolder: [string, void]
  recall: [RecallRequest, Recall]
  initProject: [{ id: string; role: Role }, Project]
  syncGraph: [string, IndexInfo]
  linkGraph: [string, IndexInfo]
  queryGraph: [{ id: string; query: string }, SymbolHit[]]
  projectDocument: [{ id: string; file: string }, string]
  graphDocumentFolder: [string, void]
}
export const guideFiles = [
  'README.md',
  'AGENTS.md',
  'docs/01-工程说明.md',
  'docs/02-开发与维护.md',
  'docs/03-验收清单.md',
  'docs/04-代码图谱.md',
] as const
export const defaultPreferences: Preferences = { autoRecall: true, autoGraph: true, limit: 4 }
export const roleGuides: Record<
  Role,
  { title: string; directories: string[]; rules: string[]; checks: string[] }
> = {
  frontend: {
    title: '前端工程',
    directories: [],
    rules: [
      '先确认入口、路由与状态来源，复用当前组件、样式、数据契约和适配方式。',
      '按设计材料核实尺寸和资源，覆盖加载、空数据、异常、禁用、键盘操作和恢复。',
      '界面变化执行浏览器交互验证。在相关项目中分开记录 UE、语音或多端联调结果。',
    ],
    checks: ['类型或构建通过，记录实际命令。', '检查目标分辨率和关键操作，附截图或交互记录。'],
  },
  backend: {
    title: '后端工程',
    directories: ['src', 'tests', 'docs/接口'],
    rules: [
      '按真实接口定义约束参数、返回值、权限、异常和兼容性。',
      '区分验证环境与生产环境。保持幂等、可追踪和可恢复，不修改真实客户数据。',
      '密钥从运行环境取得，日志与交接示例必须脱敏。',
    ],
    checks: ['验证合法输入、缺参、越权、超时与重试。', '保留接口变化记录、调用示例和回滚方法。'],
  },
  ue: {
    title: 'UE 工程',
    directories: ['Source', 'Config', 'Content', 'Docs/联调'],
    rules: [
      '以实际引擎、插件与目标平台为准。明确 C++、蓝图、资源、打包和运行环境的边界。',
      '记录 WebSocket 分组、事件、超时、回执、重复和取消。发送成功不能代替镜头或业务完成。',
      '禁止自动替换二进制资产。数字人和语音任务分别测试麦克风、扬声器首声、回声、口型和打断。',
    ],
    checks: [
      'C++ 改动核对编译和打包，未具备引擎时保留未验证状态。',
      '模拟协议、运行包、多端联调和演示机现场分开记录。',
    ],
  },
  ui: {
    title: 'UI 设计工程',
    directories: ['设计稿', '组件', '样式变量', '切图', '交付'],
    rules: [
      '保留可编辑源文件和版本，标明尺寸、字体许可、图标、背景及视觉基准。',
      '明确组件状态、布局约束、适配规则、主题与交互。优先使用真实素材。',
      '交接文件按页面和组件组织，避免与已确认的设计基准同名覆盖。',
    ],
    checks: [
      '逐一核对原稿、导出尺寸、文字溢出和关键状态。',
      '标注各资源的使用范围，设计稿和运行截图分别留档。',
    ],
  },
  product: {
    title: '产品工程',
    directories: ['需求', '原型', '业务规则', '变更记录', '交付'],
    rules: [
      '保留客户原话和来源，区分事实、假设、待确认项和明确排除的范围。',
      '按角色明确入口、输入、流程、异常、权限与验收条件。',
      '用任务编号关联设计、接口、开发和测试，变更时核对下游影响。',
    ],
    checks: ['每条必需需求有清晰的通过条件。', '数据口径、依赖、风险和待确认问题有明确去向。'],
  },
  qa: {
    title: '测试工程',
    directories: ['用例', '回归', '证据'],
    rules: [
      '优先覆盖业务风险、边界与故障恢复，标明实际环境和数据。',
      '执行前确认基线，禁止用模拟证据代替真实联调。',
    ],
    checks: ['保留失败复现和修复回归证据。', '区分通过、失败、阻塞和未运行。'],
  },
  ai: {
    title: 'AI 与数据工程',
    directories: ['协议', '配置说明', '评估'],
    rules: [
      '区分模型结果、工具执行与业务效果。对敏感字段、权限、重试和超时设置边界。',
      '模型与数据版本需可追踪。记录实际采用的工具和输入范围。',
    ],
    checks: ['验证输出格式、失败恢复、重复请求和取消。', '只使用获准的数据和服务。'],
  },
  ops: {
    title: '运维交付工程',
    directories: ['环境说明', '发布记录', '回滚'],
    rules: ['记录版本、环境、产物哈希和依赖。禁止未经授权连接生产。', '先核对可恢复版本，再执行变更。'],
    checks: ['验收产物与源版本一致。', '演练恢复，保留核验结果。'],
  },
  common: {
    title: '通用工程',
    directories: [],
    rules: [
      '识别已有工具、模块和约定，按需求选择最小修改范围。',
      '用可复查的证据交接各专业环节，遇到缺失信息保留缺口。',
    ],
    checks: ['核对文件变化、实际运行结果和剩余限制。'],
  },
}
