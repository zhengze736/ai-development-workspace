import type { OrcaView } from '../shared/orca'

export type OrcaState = {
  data?: OrcaView
  error?: string
  busy: boolean
  updated: number
  stage?: 'link' | 'tasks'
}
// Per workbench window. Do not persist names, projects or branches across accounts.
export function orcaCache(
  list: (mode: 'enter' | 'refresh') => Promise<OrcaView>,
  tasks: (at: number) => Promise<OrcaView>,
  clock = Date.now,
) {
  let current: OrcaState = { busy: false, updated: 0 }
  const observers = new Set<() => void>()
  const update = (patch: Partial<OrcaState>) => {
    current = { ...current, ...patch }
    for (const cb of observers) cb()
  }
  let flight: Promise<void> | undefined
  return {
    snapshot: () => current,
    subscribe: (cb: () => void) => {
      observers.add(cb)
      return () => {
        observers.delete(cb)
      }
    },
    refresh(force = false) {
      if (flight) return flight
      if (!force && current.updated && clock() - current.updated < (current.error ? 12000 : 90000))
        return Promise.resolve()
      update({ busy: true, stage: 'link' })
      flight = Promise.resolve()
        .then(async () => {
          const snapshot = await list(force ? 'refresh' : 'enter')
          update({ data: snapshot, error: undefined, stage: 'tasks' })
          const next = await tasks(snapshot.at).catch(() => ({
            ...snapshot,
            notices: [...snapshot.notices, '编排任务暂不可用，请刷新重试。'],
          }))
          if (next.at === snapshot.at) update({ data: next })
        })
        .catch((e: unknown) => update({ error: e instanceof Error ? e.message : '连接中断，请重新连接。' }))
        .finally(() => {
          flight = undefined
          update({ updated: clock(), busy: false, stage: undefined })
        })
      return flight
    },
  }
}
