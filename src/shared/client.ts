import type { Role } from './workspace'

export type ClientTool = { name: string; command: string; args: string[] }
export type ClientTarget = 'codex' | 'antigravity' | 'deepseek'
export type Connect = { projectId: string; role: Role }
export type Access = Connect & {
  workspaceOnly?: boolean
  resourceIds: string[]
  sources: string[]
}
export type Grant = Access & {
  digests: Record<string, string>
  home: string
  appData: string
  userHome: string
  skillHash: string
  created: boolean
  updated: number
}
export type AccessInfo = Access & {
  enabled: boolean
  revision?: number
  skill: string
  folder: string
  issue: string
  node: boolean
  configs: Record<ClientTarget | 'orca', string>
}
export type ClientCommands = {
  access: [Connect, AccessInfo]
  setAccess: [Access, AccessInfo]
  revokeAccess: [Connect, void]
  accessFolder: [Connect, void]
  clientDraft: [Connect & { client: ClientTarget; text: string }, string]
  accessProbe: [Connect, string]
}
