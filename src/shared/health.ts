import type { Connection, Provider } from './workspace'
export const healthNames = {
  codex: 'Codex',
  deepseek: 'DeepSeek Harness',
  antigravity: 'Antigravity',
  local: '本地模型',
  orca: 'Orca',
  memory: 'Obsidian MCP',
  graph: 'CodeGraph',
  comfy: 'ComfyUI',
} as const
export type HealthKey = keyof typeof healthNames
export type HealthLevel = 'ok' | 'partial' | 'offline' | 'missing' | 'unknown'
export type HealthItem = {
  key: HealthKey
  level: HealthLevel
  title: string
  detail: string
  version?: string
  checked: number
  success?: number
  previous?: string
  lastError?: string
  lastFailure?: number
}
export type HealthCommands = {
  healthList: [undefined, HealthItem[]]
  healthCheck: [{ key: HealthKey | 'all'; repair?: boolean }, HealthItem[]]
}

export function clientBadge(provider: Provider, c: Connection, desktop: boolean, now = Date.now()) {
  const proof = (time?: number) => !!time && now >= time && now - time < 120000
  if (desktop && provider === 'antigravity') return '桌面草稿'
  if (desktop && c.desktopIssue) return '桌面需重连'
  if (!c.ready) return '待连接'
  if (desktop && provider === 'deepseek') {
    if (proof(c.desktopAt)) return '桌面已验证'
    if (proof(c.desktopConnectedAt)) return '扩展已连接'
    return c.desktopAt || c.desktopConnectedAt ? '待复检' : '已检测'
  }
  if (c.error) return '需检查'
  if (proof(desktop ? c.desktopAt : c.verifiedAt)) return '已验证'
  if (provider === 'codex') return '已登录'
  return '已检测'
}
