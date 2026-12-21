import type { Kind, Resource } from './model'
import type { Role } from './workspace'
import type { Practice } from './assets'

export type DiscoverySource = '已验收任务' | '项目文档' | '项目知识' | '组件用法' | '工作流改进'
export type Sample = {
  framework: 'React' | 'Vue'
  exportName: string
  modulePath: string
  defaultExport: boolean
  props: string[]
  uses: { file: string; line: number }[]
  code: string
}
export type Suggestion = {
  key: string
  signature: string
  source: DiscoverySource
  label: string
  evidence: string
  draft: Practice
  sample?: Sample
  taskIds?: string[]
  savedId?: string
  skipped?: boolean
}
export type LibraryScan = {
  projectId: string
  at: number
  partial: boolean
  ignored: number
  visited: number
  components: number
  documents: number
  tasks: number
  rows: Suggestion[]
  warnings: string[]
}
export type OriginRef = { projectId: string; key: string; signature: string }
export type OriginLink = OriginRef & {
  source: DiscoverySource
  label: string
  resourceId: string
  created: number
}
export type TeamEntry = {
  name: string
  kind: Kind
  role: Role
  version: string
  digest: string
  description: string
  count: number
  token: string
  time: number
  bytes: number
}
export type TeamStatus = '可接收' | '有新版' | '较早版本' | '已接收' | '待启用' | '同版冲突' | '本机文件变化'
export type TeamItem = TeamEntry & { status: TeamStatus; localVersion?: string; localId?: string }
export type TeamOverview = { folder: string; entries: TeamItem[]; warnings: string[]; at: number }
export type SharePreview = {
  token: string
  entry: TeamEntry
  paths: string[]
  preview: string
  other?: string
}
export type ExperienceCommands = {
  extract: [{ projectId: string; mode: 'history' | 'components' | 'workflow' }, LibraryScan]
  dismissSuggestion: [OriginRef & { skip: boolean }, void]
  acceptSuggestion: [{ origin: OriginRef; draft: Practice }, Resource]
  assetOrigin: [string, OriginLink | null]
  teamStatus: [undefined, TeamOverview]
  teamConnect: [string, TeamOverview]
  teamPreview: [{ direction: 'send' | 'receive'; id: string }, SharePreview]
  teamPublish: [string, TeamEntry]
  teamReceive: [string, Resource]
  openTeam: [undefined, void]
}
export const teamLabel = 'AI Workspace 团队资产'
export const newCategories = ['技术方案', '组件用法', '工作流改进'] as const
export function nextVersion(current: string) {
  return /^\d+\.\d+\.\d+$/.test(current) ? current.replace(/\d+$/, (x) => String(Number(x) + 1)) : ''
}
export function suggestedTags(text: string, extra: string[] = []) {
  const tags = [
    '港口',
    '设备',
    '筛选',
    '表格',
    '趋势图',
    '组件',
    '协议',
    '语音',
    '数字人',
    '地图',
    '页面',
    '交互',
    '布局',
    '表单',
    '设计',
    '测试',
    '接口',
    '调度',
    '讲解',
    '蓝图',
    '权限',
    '验收',
    '性能',
    '构建',
    '接口',
    '项目',
    'UE',
    'MCP',
    'WebSocket',
    'React',
    'Vue',
    'TypeScript',
    'Playwright',
  ]
  return [
    ...new Set([
      ...extra,
      ...tags.filter((t) =>
        t.length < 3 && /^[a-z]+$/i.test(t)
          ? new RegExp('(?:^|[^a-z])' + t + '(?:$|[^a-z])', 'i').test(text)
          : text.toLowerCase().includes(t.toLowerCase()),
      ),
    ]),
  ]
    .filter(Boolean)
    .slice(0, 9)
    .join('、')
    .slice(0, 120)
}
