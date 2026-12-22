import type { CodexHistory, Summary, Task } from './model'

export type ChangeProbe = {
  at: number
  state: 'same' | 'changed' | 'partial' | 'unavailable'
  paths?: string[]
  delta?: number
}
export type FollowRecord = {
  revision: number
  files?: ChangeProbe
  messages?: { at: number; extra: number; pending: boolean }
}
export function latestOnly(task: Pick<Task, 'updated'> | Pick<Summary, 'updated'>, note?: FollowRecord) {
  return note?.revision === task.updated ? note : undefined
}
export type FollowCommands = {
  deepseekHistory: [{ id: string; seq: number }, CodexHistory]
  compareWorkspace: [{ id: string; force?: boolean }, ChangeProbe]
}
