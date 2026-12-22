import type { Input, Project, Resource, Script } from './model'
import type { Provider, Role } from './workspace'

export const channels = ['codex', 'deepseek', 'antigravity', 'local'] as const
export const jobs = ['product', 'ui', 'frontend', 'backend', 'qa', 'ue', 'ai', 'ops', 'common'] as const
export type ChannelInfo = {
  id: Provider
  detected: boolean
  ready: boolean
  reply: boolean
  verified?: number
  mode: string
  model: string
  source: string
  quota?: { label: string; value: string; time: number }
}
export type CallStatus = 'queued' | 'working' | 'done' | 'failed' | 'cancelled' | 'unknown'
export type Answer = {
  pid?: number
  id: string
  provider: Provider
  role: Role
  request: string
  state: CallStatus
  projectId?: string
  taskId?: string
  source?: string
  created: number
  start?: number
  end?: number
  first?: number
  arrival?: number
  revision?: string
  requestedModel: string
  actualModel?: string
  session?: string
  inputTokens?: number
  outputTokens?: number
  cachedTokens?: number
  text: string
  error?: string
  identity?: string
  captions: string[]
  retryOf?: string
}
export type Round = {
  seq: number
  id: string
  text: string
  selected: Provider[]
  replyTo?: string
  calls: Answer[]
  created: number
  destination: string
}
export type Decision = { id: string; action: 'adopt' | 'reject' | 'question'; note: string; time: number }
export const relayGoals = {
  product: '明确目标、非目标和可测试的验收条件。标注未确认假设。',
  ui: '交接布局、操作路径、空态与错误态。注明需要补充的设计文件。',
  frontend: '按项目技术栈列出修改范围、可复用组件与界面验证。',
  backend: '交接接口字段、错误处理、数据边界与测试方案。',
  ue: '列出场景、交互事件、坐标与实机联调条件。不得声称已完成现场验证。',
  qa: '输出可执行的验收步骤、预期结果与阻塞问题。不得声称测试已通过。',
  ops: '列出本机交付、上线前人工检查和回退条件。不得实际部署或发布。',
} as const
export type RelayRole = keyof typeof relayGoals
export type RelayStage = { role: RelayRole; assets: { id: string; digest: string }[] }
export type RelayPlan = {
  stages: RelayStage[]
  provider: Provider
  text: string
  cursor: number
  completed: string[]
}
export type RelayInput = (
  | { projectId: string; text: string; provider: Provider; stages: RelayStage[]; minutes: number }
  | { id: string; revision: number; retryConfirmed: true }
) & { nonce: string; approved: true }
export type Conference = {
  rounds: Round[]
  decisions: Decision[]
  budget: number
  minutes: number
  relay?: RelayPlan
}
export type Invited = { provider: Provider; role: Role; materialIds: string[]; context: string }
export type SendTopic = {
  id?: string
  projectId: string
  text: string
  selected: Provider[]
  recipients: Invited[]
  nonce: string
  target?: Provider
  replyTo?: string
  retry?: string
  budget: number
  minutes: number
}
export type GroupLink = {
  projectId: string
  backendId: string
  designId?: string
  ueId?: string
  title: string
}
export type ProjectInfo = Pick<Project, 'id' | 'path' | 'name' | 'stack' | 'vcs'>
export type ReviewIssue = {
  id: string
  author: string
  location: string
  steps: string
  expected: string
  actual: string
  regression: string
  severity: 'high' | 'normal'
  resolution?: string
  outcome?: 'verified' | 'dismissed' | 'fixed'
}
export type GroupDraft = {
  token: string
  expires: number
  sourceTask?: string
  request: string
  projectId: string
  backendId: string
  group: GroupLink
  input: Input
  front: ProjectInfo
  back: ProjectInfo
  frontHash: string
  backHash: string
  frontDirty: string[]
  backDirty: string[]
  scripts: { front: Script[]; back: Script[] }
  root: 'dist' | 'build' | 'site' | '.'
  frontend: string
  backend: string
  service: string
  contract: string
  ui: string
  criteria: string[]
  steps: string
  path: string
  prefix: string
  assets: { role: Role; id: string; name: string; version: string; hash: string }[]
  notes: string[]
  evidence: string[]
  external?: string
}
export type GroupChoice = {
  token: string
  criteria: string[]
  contract: string
  ui: string
  steps: string
  path: string
  prefix: string
  service: string
  responseCheck?: string
  frontend: string
  backend: string
  root: GroupDraft['root']
  writers: { frontend: Provider; backend: Provider }
  reviewers: Provider[]
  required: Provider[]
  parallel: boolean
  manual: boolean
  writeApi: boolean
  allowRepair: boolean
  testFront: boolean
  testBack: boolean
  wide: boolean
  budget: number
  minutes: number
  deviceRequired?: boolean
  requirement?: string
  sourceTask?: string
  approved: boolean
}
export type WorkPhase =
  'plan' | 'design' | 'frontend' | 'backend' | 'service' | 'test' | 'review' | 'preview' | 'accept'
export type Stage = {
  id: WorkPhase
  state: 'pending' | 'running' | 'ready' | 'failed' | 'blocked' | 'skipped' | 'waiting'
  detail: string
  round: number
  time: number
}
export type RequestTrace = {
  method: string
  path: string
  status: number
  duration: number
  digest?: string
  blocked?: 'duplicate' | 'uncertain'
  observation?: { field: string; expected: number; actual: number | null; matches: boolean }
}
export type WorkEvidence = {
  title: string
  file: string
  sha: string
  kind: 'image' | 'file' | 'report'
  round: number
}
export type GroupRun = {
  plan: GroupDraft
  choice: GroupChoice
  phases: Stage[]
  calls: Answer[]
  issues: ReviewIssue[]
  traces: RequestTrace[]
  evidence: WorkEvidence[]
  revision?: string
  frontHash?: string
  backHash?: string
  buildHash?: string
  repairs: number
  failKeys: string[]
  owner?: 'frontend' | 'backend'
  decision?: string
  version: number
  waitFor?: string
  started: number
  regression?: string[]
  deviceEvidence?: string
  entryFiles?: { name: string; hash: string }[]
  checkpoints?: { frontend?: string; backend?: string }
  changes?: { frontend: string[]; backend: string[] }
}
export type RoomSetup = {
  members: ChannelInfo[]
  team?: GroupLink
  capacity: number
  usages: { id: Provider; requests: number; reported: number; tokens: number; unknown: number }[]
}
export type RoomCommands = {
  runRelay: [RelayInput, string]
  roomUsage: [{ projectId?: string; taskId?: string; role?: string; days?: number }, Answer[]]
  roomContext: [{ id: string; role: Role }, string]
  roomSetup: [string, RoomSetup]
  saveTeam: [GroupLink, GroupLink]
  roomQuota: [{ provider: Provider; label: string; value: string }, void]
  roomSend: [SendTopic, string]
  roomStop: [{ id: string; callId: string }, void]
  roomDecision: [{ id: string; choice: Decision }, void]
  roomPlan: [Input, GroupDraft]
  roomAdvice: [string, { contract: string; ui: string; criteria: string[]; steps: string; question: string }]
  roomDiscard: [string, void]
  roomStart: [GroupChoice, string]
  roomRecheck: [
    {
      id: string
      target: 'review' | 'verify' | 'backend' | 'frontend' | 'both'
      note: string
      revision: number
    },
    void,
  ]
  roomPreview: [string, void]
  roomRegression: [{ id: string; revision: number; steps: string }, void]
  roomResolve: [
    { id: string; issue: string; note: string; outcome: 'dismissed' | 'verified'; revision: number },
    void,
  ]
  roomImage: [{ id: string; index: number }, string]
  roomJudge: [{ id: string; revision: number; accept: boolean; note: string; items: number[] }, void]
  roomStages: [{ id: string; revision: number }, string[]]
  roomReconcile: [{ id: string; note: string }, void]
}
export type MaterialOption = Pick<Resource, 'id' | 'name' | 'kind' | 'version' | 'enabled'>
export const phaseTitles: Record<WorkPhase, string> = {
  plan: '产品约定',
  design: '设计交接',
  frontend: '前端开发',
  backend: '后端开发',
  service: '接口测试',
  test: '网页联调',
  review: '独立复核',
  preview: '成果预览',
  accept: '最终验收',
}
export const phaseState: Record<Stage['state'], string> = {
  pending: '待开始',
  running: '进行中',
  ready: '已交接',
  failed: '未通过',
  blocked: '需核对',
  skipped: '未启用',
  waiting: '等你处理',
}
export const callState: Record<CallStatus, string> = {
  queued: '已排队',
  working: '等待回复',
  done: '已回复',
  failed: '失败',
  cancelled: '已取消',
  unknown: '待核对',
}
export const mentions: Record<Provider, string> = {
  codex: 'Codex',
  deepseek: 'DeepSeek',
  antigravity: '反重力',
  local: '本地模型',
}
export const isProvider = (p: unknown): p is Provider => channels.includes(p as Provider)
export function routeTopic(text: string, selected: Provider[], target?: Provider, parent?: Provider) {
  const match = /^\s*[@＠]([^\s，,：:、。!！?？]+)(?:[\s，,：:、。!！?？]|$)/u.exec(text)
  const typed =
    match &&
    (Object.entries(mentions).find(([id, n]) =>
      [n.toLowerCase(), id].includes(match[1].toLowerCase()),
    )?.[0] as Provider | undefined)
  if (match && !typed) throw Error('未识别点名对象。请选择一个可用成员。')
  const explicit = [...new Set([target, typed, parent].filter((p) => p != null))]
  if (explicit.length > 1) throw Error('点名和追问的对象不同，请只保留一个。')
  const rest = match ? text.slice(match[0].length).trim() : text.trim()
  if (/^[@＠]/.test(rest)) throw Error('本轮只支持定向一人。多人议题请使用勾选。')
  const dest = explicit.length ? explicit : [...new Set(selected)]
  if (!dest.length || !dest.every(isProvider)) throw Error('请先选择本轮收件人。')
  if (!rest && !explicit.length) throw Error('请填写讨论内容。')
  return {
    dest: dest as Provider[],
    message: rest || '你好，请只回复是否可以参与讨论，不执行任何操作。',
    greeting: !rest,
  }
}
