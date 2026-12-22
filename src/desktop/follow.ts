import type { ChangeProbe, FollowRecord } from '../shared/follow'
import { latestOnly } from '../shared/follow'
import { active, type CodexHistory, type Task } from '../shared/model'
import type { Runner } from './runner'
import type { Store } from './store'
import { redact } from './files'
import { snapshot } from './snapshot'

type Baseline = { hash: string; files: [string, string][]; limited: boolean; incomplete?: boolean }
// Save only task-local counts and paths. Conversation text stays with the selected client.
function storeUpdate(db: Store, t: Task, patch: Partial<FollowRecord>) {
  const prev = latestOnly(t, db.get('follow', t.id))
  db.set('follow', t.id, { ...prev, ...patch, revision: t.updated })
}
export function noteClientMessages(db: Store, t: Task, seq: number, history: CodexHistory) {
  const last = t.attempts.at(-1)
  if (!t.tracking && last?.seq !== seq) return
  const turn = last?.conversation?.turn
  const ix = turn ? history.turns.findIndex((x) => x.id === turn) : -1
  const recent = t.tracking || ix < 0 ? history.turns : history.turns.slice(0, ix)
  const ids = new Set(t.attempts.map((x) => x.conversation?.turn))
  const extra = recent.filter((x) => !ids.has(x.id)).length
  storeUpdate(db, t, { messages: { at: Date.now(), extra, pending: history.turns[0]?.completed === false } })
}

export class FileWatch {
  private pending = new Map<string, Promise<ChangeProbe>>()
  constructor(
    private runner: Pick<Runner, 'db' | 'projects' | 'live' | 'inspecting' | 'other'>,
    private notify: (key: string) => void,
  ) {}
  get busy() {
    return this.pending.size > 0
  }
  async read(id: string, force = false): Promise<ChangeProbe> {
    const db = this.runner.db,
      t = db.task(id)
    const last = t.attempts.at(-1)
    const base = t.tracking ? db.get<Baseline>('trackingBaseline', id) : undefined
    const hash = last?.fingerprint || base?.hash
    if (!hash || t.room || t.group || t.input.plain) return { at: Date.now(), state: 'unavailable' }
    const confirm = () => {
      const fresh = db.task(id)
      if (
        fresh.updated !== t.updated ||
        fresh.attempts.length !== t.attempts.length ||
        active(fresh.status) ||
        this.runner.live.has(id) ||
        this.runner.inspecting.has(id) ||
        this.runner.other.size ||
        db.project(t.project.id).path !== t.project.path
      )
        throw Error('项目或任务状态有变化，请稍后同步。')
      this.runner.projects.verify(t.project)
    }
    confirm()
    const prev = latestOnly(t, db.get('follow', id))?.files
    if (prev && !force && Date.now() - prev.at < 45000) return prev
    const key = id + ':' + t.updated
    const work = this.pending.get(key)
    if (work) return work
    if (this.pending.size >= 2) throw Error('正在检查其他任务，请稍后同步。')
    const p = snapshot(t.project.path, AbortSignal.timeout(18000), true)
      .then((now) => {
        confirm()
        const partial = now.incomplete || now.limited || base?.limited || base?.incomplete
        const record: ChangeProbe = {
          at: Date.now(),
          state: partial ? 'partial' : hash === now.hash ? 'same' : 'changed',
        }
        if (base && !last?.fingerprint && !partial) {
          const old = new Map(base.files)
          const delta = [...new Set([...old.keys(), ...now.files.keys()])].filter(
            (name) => old.get(name) !== now.files.get(name)?.hash,
          )
          record.delta = delta.length
          record.paths = delta.slice(0, 6).map((name) => redact(name).slice(0, 120))
        }
        storeUpdate(db, t, { files: record })
        this.notify('follow')
        return record
      })
      .finally(() => this.pending.delete(key))
    this.pending.set(key, p)
    return p
  }
}
