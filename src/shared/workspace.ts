import type { Mode, Kind, Destination, Input } from './model'
export const roles = {
  frontend: '前端',
  ui: 'UI 设计',
  ue: 'UE',
  product: '产品',
  backend: '后端',
  qa: '测试',
  ai: 'AI 与数据',
  ops: '运维交付',
  common: '通用',
} as const
export type Role = keyof typeof roles
export const providers = {
  codex: 'Codex',
  deepseek: 'DeepSeek Harness',
  antigravity: 'Antigravity',
  local: '本地模型',
} as const
export type Provider = keyof typeof providers
export const starters = {
  html: '静态网页',
  react: 'React + TypeScript',
  vue: 'Vue + TypeScript',
  backend: '后端 · Node.js',
  ue: 'UE · C++',
  ui: 'UI 设计',
  product: '产品与需求',
  blank: '通用工程',
} as const
export type Starter = keyof typeof starters
export const categories = {
  scope: '需求与范围',
  domain: '业务规则',
  design: '设计与交互',
  contract: '接口与协议',
  checks: '验收标准',
  notes: '项目经验',
}
export type Knowledge = {
  id: string
  projectId: string
  title: string
  category: keyof typeof categories
  body: string
  rev: number
  updated: number
  path: string
  hash: string
  enabled: boolean
}
export type Connection = {
  acp?: boolean
  streamSupported?: boolean
  desktopOnly?: boolean
  path: string
  version: string
  ready: boolean
  info: string
  models: string[]
  verifiedAt?: number
  desktopAt?: number
  desktopIssue?: string
  desktopConnectedAt?: number
  error?: string
}
export const supportsDesktop = (p?: Provider): p is 'codex' | 'deepseek' => p === 'codex' || p === 'deepseek'
export const isGreeting = (text: string) =>
  /^(?:你好(?:呀|啊|吗|哇)?|您好|嗨|哈[喽啰罗]|在吗|早(?:上好)?|下午好|晚上好|中午好|hi|hello|hey)[\s!！,.，。?？~～👋]*$/iu.test(
    text.trim(),
  )
export const isMessage = (input: Input) =>
  !input.ticketId &&
  !input.script &&
  !input.page &&
  ((!input.acceptance.length && input.plain === true) ||
    (isGreeting(input.request) &&
      (!input.acceptance.length ||
        (input.acceptance.length === 1 && input.acceptance[0].trim() === input.request.trim()))))
export type Options = {
  destination?: Destination
  antigravityDestination?: Destination
  provider: Provider
  role: Role
  mode: Mode
  minutes: number
  density: 'normal' | 'compact'
  scale: number
  deepseek: string
  deepseekAuth: 'desktop' | 'api'
  deepseekModel: string
  antigravity: string
  antigravityModel: string
  local: string
  localModel: string
  codexModel: string
}
export const defaults: Options = {
  destination: 'desktop',
  antigravityDestination: 'desktop',
  provider: 'codex',
  role: 'frontend',
  mode: 'develop',
  minutes: 60,
  density: 'normal',
  scale: 100,
  deepseek: '',
  deepseekAuth: 'desktop',
  deepseekModel: 'deepseek-flash',
  antigravity: '',
  antigravityModel: '',
  local: 'http://127.0.0.1:11434/v1',
  localModel: '',
  codexModel: '',
}
export type TicketInput = {
  code: string
  title: string
  projectId: string
  role: Role
  request: string
  criteria: string[]
  depends: string[]
  source: 'local' | 'file' | 'github' | 'feishu'
  link: string
}
export type Ticket = TicketInput & {
  id: string
  created: number
  taskId?: string
  dir: string
  resultPath?: string
}
export type Receipt = { title: string; path: string }
export type NewProject = { parent: string; name: string; type: Starter }
export type PublishInput = {
  id: string
  version: string
  folder: 'dist' | 'build' | 'out' | 'site' | 'static'
  build?: string
  approval?: string
  notes: string
}
export type Release = {
  id: string
  projectId: string
  project: string
  version: string
  taskId: string
  taskTitle: string
  seq: number
  dir: string
  zip: string
  hash: string
  manifest: string
  files: number
  created: number
  notes: string
}
export type Preview = { releaseId: string; projectId: string; url: string }
export type ResourceKind = Kind
export type McpReport = {
  server: string
  version: string
  tools: { name: string; summary: string }[]
  at: number
  url: string
}
export interface ExtraState {
  options: Options
  connections: Record<Provider, Connection>
  notes: Knowledge[]
  tickets: Ticket[]
  releases: Release[]
  previews: Preview[]
}
export type ExtraCommands = {
  options: [Options, Options]
  detectProvider: [Provider, Connection]
  probe: [Provider, Connection]
  newProject: [NewProject, import('./model').Project]
  previewProject: [string, void]
  installDependencies: [string, string]
  note: [
    Pick<Knowledge, 'projectId' | 'title' | 'category' | 'body'> & { id?: string; rev?: number },
    Knowledge,
  ]
  noteEnabled: [{ id: string; enabled: boolean }, void]
  ticket: [TicketInput, Ticket]
  importTickets: [string, { added: number; errors: string[] }]
  feedback: [string, Receipt]
  release: [PublishInput, Release]
  publish: [string, Preview]
  stopPreview: [string, void]
  viewPreview: [string, void]
  reclassify: [{ id: string; role: Role }, void]
  inspectMcp: [string, McpReport]
  openMore: [{ kind: 'note' | 'ticket' | 'release' | 'engine' | 'manual' | 'roles'; id?: string }, void]
}
export function roleLabel(value?: Role) {
  return roles[value || 'common']
}
export function roleOf(id: string): Role {
  if (id === 'public-frontend-design-v1') return 'ui'
  if (id === 'public-webapp-testing-v1') return 'qa'
  if (id === 'public-mcp-builder-v1') return 'ai'
  return id === 'handoff-1.0.0'
    ? 'common'
    : id === 'theme-1.0.0'
      ? 'ui'
      : id.startsWith('starter-')
        ? (id.slice(8) as Role)
        : id === 'frontend-0.5.0' || id === 'widgets-0.3.0' || id === 'list-review-1.0.0'
          ? 'frontend'
          : 'common'
}
export function useRole(available: { id: string; kind: Kind; enabled: boolean; role?: Role }[], role: Role) {
  return available.filter((r) => r.enabled && (r.role || roleOf(r.id)) === role)
}
export const defaultResources = (available: Parameters<typeof useRole>[0], role: Role) => {
  const candidates = useRole(available, role)
  const main = candidates.find((r) => r.kind === 'workflow')
  return [
    main?.id,
    ...candidates.filter((r) => role === 'frontend' && r.id === 'widgets-0.3.0').map((r) => r.id),
  ].filter(Boolean) as string[]
}
