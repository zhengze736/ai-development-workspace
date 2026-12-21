import type { Kind, Resource } from './model'
import type { Role } from './workspace'

export const clients = {
  workspace: '工作台',
  shared: '本机通用',
  codex: 'Codex',
  deepseek: 'DeepSeek',
  antigravity: 'Antigravity',
} as const
export type Origin = keyof typeof clients
export type EntryStatus = 'enabled' | 'disabled' | 'found' | 'declared' | 'cached'
export const sourceStatus: Record<EntryStatus, string> = {
  enabled: '已启用',
  disabled: '已停用',
  found: '本机发现',
  declared: '已配置',
  cached: '仅发现副本',
}
export type OriginRecord = {
  id: string
  client: Origin
  name: string
  place: string
  project?: string
  projectId?: string
  version?: string
  status: EntryStatus
  role: Role
  resourceId?: string
  canImport?: boolean
  variant?: number
}
export type Capability = {
  id: string
  kind: Kind
  name: string
  role: Role
  roles: Role[]
  summary: string
  variantCount: number
  entries: OriginRecord[]
}
export type Catalog = { items: Capability[]; notices: string[]; inspected: number; updated: number }
export type ProjectCheck = {
  project: string
  stack: string
  vcs: string
  manager: string
  scripts: string[]
  rules: string[]
  warnings: string[]
  files: string[]
}
export type PresetItem = { kind: Kind; name: string; version: string; digest: string }
export type PresetMatch = PresetItem & {
  state: 'ready' | 'off' | 'other' | 'native' | 'missing'
  attachment?: boolean
  resourceId?: string
}
export type MatchResult = { role: Role; entries: PresetMatch[]; client: string; source: string }
export type CatalogCommands = {
  capabilities: [{ force?: boolean }, Catalog]
  adoptSkill: [{ id: string }, Resource]
  revealOrigin: [string, void]
  projectCheck: [string, ProjectCheck]
  exportPreset: [{ role: Role; resourceIds: string[]; client: string; includeCustom?: boolean }, string]
  importSupplement: [{ source: string; digest: string; kind: Kind }, Resource]
  matchPreset: [undefined, MatchResult | null]
}
export const publicIds = [
  'public-frontend-design-v1',
  'public-webapp-testing-v1',
  'public-mcp-builder-v1',
  'adw-project-inspector-v1',
  'adw-tools-v1',
]
export const projectInspectorId = publicIds[3]
export const toolServiceId = publicIds[4]
export const matches = (group: Capability, query: string) => {
  const q = query.trim().toLowerCase()
  return (
    !q ||
    [
      group.name,
      group.summary,
      ...group.entries.flatMap((e) => [
        e.name,
        e.project,
        e.version,
        clients[e.client],
        e.client === 'antigravity' ? '反重力' : '',
      ]),
    ]
      .join(' ')
      .toLowerCase()
      .includes(q)
  )
}
export function representative(group: Capability, resources: Resource[]) {
  const ids = new Set(group.entries.map((x) => x.resourceId))
  const local = resources.filter((r) => ids.has(r.id))
  return local.find((r) => r.enabled) ?? local[0]
}

// Keep all original ids and approval boundaries. Only collapse the display list.
export function uniqueChoices(resources: Resource[], catalog?: Catalog, preferred: string[] = []) {
  if (!catalog) return resources
  const keys = new Map<string, string>()
  for (const g of catalog.items) for (const e of g.entries) if (e.resourceId) keys.set(e.resourceId, g.id)
  const chosen = new Map<string, Resource>()
  for (const r of resources) {
    const key = keys.get(r.id) || r.id
    const old = chosen.get(key)
    if (!old || (!preferred.includes(old.id) && preferred.includes(r.id))) chosen.set(key, r)
  }
  return [...chosen.values()]
}
