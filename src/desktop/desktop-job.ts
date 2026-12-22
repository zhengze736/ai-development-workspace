import type { Conversation, EngineInfo, Mode, PermissionRequest } from '../shared/model'
import type { Execute } from './processes'

export type OpenApplication = (url: string) => Promise<void>
export type DesktopJob = {
  engine: EngineInfo
  cwd: string
  title: string
  message: string
  mode: Mode
  timeout: number
  model?: string
  previous?: Conversation
  confirm?: (request: PermissionRequest, signal: AbortSignal) => Promise<boolean>
  clientTool?: import('../shared/client').ClientTool
  autoOpen?: boolean
  codexProtocol?: () => boolean
  signal: AbortSignal
  open: OpenApplication
  launchDeepSeek?: () => Promise<boolean>
  run: Execute
  log: (text: string) => void
  progress: (receipt: Partial<Conversation>) => void
  pid: (pid?: number) => void
}
const uuid = '[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}'
export function sessionId(provider: Conversation['provider'], id: unknown): string {
  const prefix = provider === 'deepseek' ? 'session-' : ''
  if (typeof id !== 'string' || !new RegExp('^' + prefix + uuid + '$', 'i').test(id))
    throw Error('应用没有返回有效的对话编号。')
  return id
}
export const codexLink = (id: string) => 'codex://threads/' + sessionId('codex', id)
