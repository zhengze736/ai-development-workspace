import type { AgentContext, IndexState, KnowledgeCommands, Selection } from './knowledge'
import type { Role, Provider, Knowledge, ExtraState, ExtraCommands } from './workspace'
export const groups = {
  workflow: '01 工作流',
  components: '02 组件库',
  styles: '03 样式与素材',
  skill: '04 Skills',
  plugin: '05 插件',
  mcp: '10 MCP',
  practice: '15 经验与规范',
} as const
export type Kind = keyof typeof groups
export const labels: Record<Kind, string> = {
  workflow: '工作流',
  components: '组件库',
  styles: '样式与素材',
  skill: 'Skills',
  plugin: '插件',
  mcp: 'MCP 服务',
  practice: '经验与规范',
}
export const dirs = {
  ...groups,
  memory: '06 个人记忆',
  tasks: '07 任务记录',
  exports: '08 导出分享',
  roles: '09 岗位索引',
  notes: '11 项目知识',
  tickets: '12 协作任务',
  delivery: '13 本机交付',
  clients: '14 客户端接入',
}
export const primaryId = 'frontend-0.5.0'
export const widgetId = 'widgets-0.3.0'
export type Resource = {
  guide?: import('./organize').UsageGuide
  sourceDigest?: string
  practiceKind?: import('./assets').Practice['category']
  workflowDigest?: string
  role?: Role
  starter?: boolean
  id: string
  kind: Kind
  name: string
  version: string
  path: string
  entry: string
  description: string
  digest: string
  count: number
  builtin: boolean
  enabled: boolean
  added: number
}
export type Project = {
  orca?: import('./orca').OrcaLink
  id: string
  name: string
  path: string
  vcs: 'Git' | 'SVN' | '文件夹'
  stack: string
  branch: string
  updated: number
  starter?: import('./workspace').Starter
  installable?: boolean
  preferred?: string[]
  role?: Role
  provider?: Provider
}
export type EngineInfo = {
  codex: string
  node: string
  login: 'signed-in' | 'unknown' | 'signed-out'
  version: string
  issue: string
}
export type Mode = 'develop' | 'analyze'
export type Destination = 'desktop' | 'managed'
export type Conversation = {
  delivery?: 'connecting' | 'not-sent' | 'sending' | 'reconnecting' | 'received' | 'complete'
  deliveryId?: string
  reconnectable?: boolean
  connectAttempt?: number
  provider: 'codex' | 'deepseek'
  id?: string
  workspace?: string
  turn?: string
  opened?: boolean
  sent?: boolean
  visible?: boolean
  linked?: boolean
  released?: boolean
  occupied?: boolean
  verified?: boolean
  needsApproval?: boolean
  warning?: string
}
export type Input = {
  discussionId?: string
  requiredComponents?: import('./assets').Requirement[]
  clientRevision?: number
  autoOpenCodex?: boolean
  destination?: Destination
  plain?: boolean
  provider?: Provider
  role?: Role
  knowledgeIds?: string[]
  ticketId?: string
  projectId: string
  request: string
  acceptance: string[]
  resourceIds: string[]
  mode: Mode
  remember?: boolean
  personalIds?: string[]
  recall?: Selection
  script?: string
  page?: { url: string; text: string }
  approval?: string
}
export type Script = { name: string; body: string; fingerprint: string }
export type Status =
  | 'draft'
  | 'tracking'
  | 'preparing'
  | 'running'
  | 'checking'
  | 'stopping'
  | 'paused'
  | 'interrupted'
  | 'failed'
  | 'blocked'
  | 'replied'
  | 'review'
  | 'accepted'
  | 'rejected'
export const statuses: Record<Status, string> = {
  draft: '待执行',
  tracking: '跟进中',
  preparing: '准备中',
  running: '执行中',
  checking: '验证中',
  stopping: '正在暂停',
  paused: '已暂停',
  interrupted: '意外中断',
  failed: '执行失败',
  blocked: '待处理',
  replied: '已回复',
  review: '待复核',
  accepted: '已验收',
  rejected: '需修改',
}
export const active = (status: Status) => ['preparing', 'running', 'checking', 'stopping'].includes(status)
export type Change = { path: string; type: '新增' | '修改' | '删除'; patch?: string }
export type Check = {
  resourceId?: string
  kind: 'reuse' | 'agent' | 'workflow' | 'script' | 'page' | 'snapshot'
  name: string
  status: 'pass' | 'fail' | 'missing' | 'info'
  detail: string
  image?: string
}
export type Attempt = {
  repair?: number
  previewHash?: string
  previewedAt?: number
  stopReason?: string
  beforeHash?: string
  clientRunId?: string
  retriedFrom?: number
  cliSession?: { id?: string; sent?: boolean; verified?: boolean; protocol?: 'acp' | 'stream' }
  conversation?: Conversation
  provider?: Provider
  model?: string
  seq: number
  dir: string
  start: number
  end?: number
  status: Status
  pid?: number
  prompt: string
  reply: string
  changes: Change[]
  checks: Check[]
  clientTool?: string
  fingerprint?: string
  contractHash?: string
  planHash?: string
  scriptEvidence?: string
  context?: AgentContext
  reviewed?: boolean
  imageHash?: string
  reason?: string
}
export type CodexEntry = { id: string; title: string; updated: number }
export type CodexTurn = { id: string; prompt: string; reply: string; completed: boolean; time?: number }
export type CodexHistory = CodexEntry & { turns: CodexTurn[]; more: boolean }
export type Task = {
  room?: import('./coordination').Conference
  group?: import('./coordination').GroupRun
  journey?: import('./journey').Journey
  tracking?: { threadId?: string; orcaTask?: import('./orca').OrcaTask }
  originId?: string
  id: string
  title: string
  project: Project
  input: Input
  knowledge?: Knowledge[]
  resources: Resource[]
  dir: string
  status: Status
  created: number
  updated: number
  attempts: Attempt[]
  verdict?: { time: number; note: string; type: 'accepted' | 'rejected' }
  history: { time: number; message: string }[]
}
export type Summary = Pick<Task, 'id' | 'title' | 'status' | 'created' | 'updated'> & {
  project: string
  projectId: string
  originId?: string
  tracked?: boolean
  desktop?: boolean
  flow?: 'room' | 'group'
  members?: Provider[]
  localChecksOnly?: boolean
  orcaKey?: string
  replyPending?: boolean
  deletedAt?: number
  provider?: Provider
  mode: Mode
  checks: number
  passed: number
}
export type PermissionRequest = {
  project: string
  kind: string
  scope: 'project' | 'skill'
  title: string
  details: string
  skill?: string
}
export type Approval = PermissionRequest & { token: string; taskId: string; seq: number }
export type ApprovalAnswer = Pick<Approval, 'token' | 'taskId' | 'seq'> & { allow: boolean }
export type State = ExtraState & {
  follow?: Record<string, import('./follow').FollowRecord>
  collector?: import('./organize').CollectorState
  kits: import('./assets').RoleKit[]
  approvals: Approval[]
  intelligence: IndexState
  home: string
  projects: Project[]
  resources: Resource[]
  tasks: Summary[]
  trash: Summary[]
  engine: EngineInfo
  version: string
  alerts: string[]
}
export type Log = { time: number; message: string }
export type FileList = { paths: string[]; entry: string }
export type ImportInput = {
  role?: Role
  kind: Kind
  path: string
  name: string
  version: string
  description: string
}
export type ResourceAction = 'enable' | 'disable' | 'export' | 'forget'
export type OpenTarget = {
  kind: 'home' | 'project' | 'task' | 'resource' | 'group' | 'guide' | 'changes'
  id?: string
  relative?: string
}
export type Commands = import('./upgrade').UpgradeCommands &
  import('./follow').FollowCommands &
  import('./health').HealthCommands &
  import('./profile').ProfileCommands &
  import('./station').ToolCommands &
  import('./coordination').RoomCommands &
  import('./journey').JourneyCommands &
  import('./organize').OrganizeCommands &
  import('./experience').ExperienceCommands &
  import('./assets').AssetCommands &
  import('./orca').OrcaCommands &
  import('./catalog').CatalogCommands &
  import('./release').ReleaseCommands &
  import('./client').ClientCommands &
  KnowledgeCommands &
  ExtraCommands & {
    openFeatures: ['open' | 'locate', void]
    state: [undefined, State]
    detect: [undefined, EngineInfo]
    choose: [
      { kind: 'dir' | 'zip' | 'codex' | 'deepseek' | 'antigravity' | 'obsidian' | 'graph' | 'setup' },
      string,
    ]
    setCodex: [string, EngineInfo]
    project: [string, Project]
    forgetProject: [string, void]
    scripts: [string, Script[]]
    import: [ImportInput, Resource]
    resource: [{ id: string; action: ResourceAction }, string]
    files: [string, FileList]
    read: [{ id: string; path: string }, string]
    open: [OpenTarget, void]
    deepseekExtension: ['status' | 'install' | 'remove' | 'launch' | 'connect', string]
    retryTask: [
      { id: string; seq: number; confirmedUnsent?: boolean; approval?: string; recall?: Selection },
      void,
    ]
    antigravityApp: [string, { file: string; folders: string[] }]
    setAntigravityApp: [string, string]
    antigravityDraft: [{ projectId: string; text: string }, string]
    openConversation: [{ id: string; seq: number }, string]
    start: [Input, string]
    task: [string, Task]
    trashTask: [string, void]
    restoreTask: [string, void]
    codexList: [string, CodexEntry[]]
    trackProject: [
      {
        projectId: string
        provider: Provider
        title: string
        originId?: string
        plan?: Pick<Input, 'role' | 'resourceIds' | 'requiredComponents' | 'acceptance'> & {
          request?: string
        }
        orcaKey?: string
      },
      string,
    ]
    trackCodex: [{ projectId: string; threadId: string; originId?: string }, string]
    codexHistory: [{ id: string; seq: number }, CodexHistory]
    newCodexTask: [{ originId: string; request: string; mode: Mode }, string]
    reviewLocal: [{ id: string; acceptance: string[] }, void]
    logs: [{ id: string; seq: number }, Log[]]
    continue: [
      { id: string; prompt: string; approval?: string; provider?: Provider; recall?: Selection },
      void,
    ]
    answerApproval: [ApprovalAnswer, void]
    pause: [string, void]
    recheck: [{ id: string; approval?: string }, void]
    verify: [string, string]
    image: [{ id: string; seq: number }, string]
    review: [
      { id: string; accept: boolean; note: string; capture?: import('./organize').LessonMode | null },
      void,
    ]
    copy: [string, void]
  }
export type Request = <K extends keyof Commands>(
  command: K,
  ...args: Commands[K][0] extends undefined ? [] : [Commands[K][0]]
) => Promise<Commands[K][1]>
export interface Bridge {
  call: Request
  dropMaterial: (file: File) => Promise<import('./organize').Material>
  listen: (on: (id: string) => void) => () => void
}
declare global {
  interface Window {
    workspace: Bridge
  }
}
