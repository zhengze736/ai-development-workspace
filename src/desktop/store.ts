import { DatabaseSync } from 'node:sqlite'
import type { Project, Resource, Task, Summary } from '../shared/model'
import { active } from '../shared/model'
import { providers, type Provider } from '../shared/workspace'

function knownProvider(value: unknown): Provider | undefined {
  return typeof value === 'string' && Object.hasOwn(providers, value) ? (value as Provider) : undefined
}
import { save } from './files'
import { join } from 'node:path'

export class Store {
  db: DatabaseSync
  constructor(
    path: string,
    readonly readOnly = false,
  ) {
    this.db = new DatabaseSync(path, { readOnly })
    if (readOnly) {
      this.db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=2500;')
      return
    }
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=2500;
    CREATE TABLE IF NOT EXISTS items(category TEXT, id TEXT, body TEXT NOT NULL,PRIMARY KEY(category,id));
    CREATE TABLE IF NOT EXISTS activity(task TEXT,seq INTEGER,time INTEGER,message TEXT);
    CREATE INDEX IF NOT EXISTS bytask ON activity(task,seq);`)
  }
  close() {
    this.db.close()
  }
  set(category: string, id: string, value: unknown) {
    this.db
      .prepare('INSERT INTO items VALUES(?,?,?) ON CONFLICT(category,id) DO UPDATE SET body=excluded.body')
      .run(category, id, JSON.stringify(value))
  }
  get<T>(category: string, id: string): T | undefined {
    const row = this.db.prepare('SELECT body FROM items WHERE category=? AND id=?').get(category, id)
    if (row) return JSON.parse(String(row.body)) as T
  }
  remove(category: string, id: string) {
    this.db.prepare('DELETE FROM items WHERE category=? AND id=?').run(category, id)
  }
  list<T>(category: string) {
    return this.db
      .prepare('SELECT body FROM items WHERE category=?')
      .all(category)
      .map((r) => JSON.parse(String(r.body)) as T)
  }
  projects() {
    return this.list<Project>('project').sort((a, b) => b.updated - a.updated)
  }
  project(id: string) {
    const p = this.get<Project>('project', id)
    if (!p) throw Error('项目已移除，请重新添加。')
    return p
  }
  resources() {
    return this.list<Resource>('resource').sort((a, b) => b.added - a.added)
  }
  resource(id: string) {
    const r = this.get<Resource>('resource', id)
    if (!r) throw Error('资料未登记。')
    return r
  }
  task(id: string) {
    if (this.get('trash', id)) throw Error('任务已移入回收站，请先恢复。')
    const t = this.get<Task>('task', id)
    if (!t) throw Error('找不到这条任务。')
    return t
  }
  forThread(threadId: string) {
    // Project the owner only. Never copy the transcript into a list or a second task.
    const row = this.db
      .prepare(
        `
      SELECT t.id FROM items t WHERE t.category='task' AND
      (json_extract(t.body,'$.tracking.threadId')=? OR EXISTS (
        SELECT 1 FROM json_each(t.body, '$.attempts') a
        WHERE json_extract(a.value, '$.conversation.provider')='codex'
          AND json_extract(a.value, '$.conversation.id')=?
      )) ORDER BY EXISTS(SELECT 1 FROM items d WHERE d.category='trash' AND d.id=t.id),
          json_extract(t.body,'$.tracking.threadId') IS NULL LIMIT 1
    `,
      )
      .get(threadId, threadId)
    return row && String(row.id)
  }
  summaries(trash = false) {
    // Older summaries omitted the client. Project just that field from the saved
    // task without loading transcripts into the list or changing history on read.
    return this.db
      .prepare(
        `
      SELECT s.body,
        CASE WHEN json_extract(s.body,'$.status') IN ('failed','interrupted') THEN (
          SELECT json_extract(t.body,'$.attempts[#-1].conversation.provider')='codex' AND
            json_extract(t.body,'$.attempts[#-1].conversation.sent')=1 AND
            json_extract(t.body,'$.attempts[#-1].conversation.id') IS NOT NULL AND
            COALESCE(json_extract(t.body,'$.attempts[#-1].reply'),'')=''
          FROM items t WHERE t.category='task' AND t.id=s.id
        ) END AS replyPending, json_extract(d.body, '$.deletedAt') AS deletedAt, COALESCE(json_extract(s.body, '$.provider'), (
        SELECT COALESCE(
          json_extract(t.body, '$.attempts[#-1].provider'),
          json_extract(t.body, '$.attempts[#-1].conversation.provider'),
          json_extract(t.body, '$.input.provider')
        ) FROM items t WHERE t.category = 'task' AND t.id = s.id
      )) AS provider
      FROM items s LEFT JOIN items d ON d.category='trash' AND d.id=s.id
      WHERE s.category = 'summary' AND (d.id IS NOT NULL) = ?
    `,
      )
      .all(Number(trash))
      .map((row) => {
        const item = JSON.parse(String(row.body)) as Summary
        item.provider = knownProvider(row.provider)
        if (row.replyPending) item.replyPending = true
        if (trash) item.deletedAt = Number(row.deletedAt)
        return item
      })
      .sort((a, b) => (b.deletedAt ?? b.updated) - (a.deletedAt ?? a.updated))
  }
  saveTask(task: Task) {
    const { id, title, project, status, created, input } = task
    const updated = (task.updated = Date.now())
    const last = task.attempts.at(-1)
    const checks = last?.checks.filter((c) => c.status !== 'info') || []
    const summary: Summary = {
      id,
      title,
      project: project.name,
      projectId: project.id,
      status,
      mode: input.mode,
      ...(input.destination === 'desktop' ? { desktop: true } : {}),
      ...(task.originId ? { originId: task.originId } : {}),
      ...(task.tracking ? { tracked: true } : {}),
      ...(task.room
        ? {
            flow: 'room' as const,
            members: [...new Set(task.room.rounds.flatMap((q) => q.calls.map((c) => c.provider)))],
          }
        : task.group
          ? {
              flow: 'group' as const,
              localChecksOnly: task.group.choice.manual,
              members: [...new Set(task.group.calls.map((c) => c.provider))],
            }
          : {}),
      ...(task.tracking?.orcaTask ? { orcaKey: task.tracking.orcaTask.key } : {}),
      provider: knownProvider(last?.provider ?? last?.conversation?.provider ?? input.provider),
      created,
      updated,
      checks: checks.length,
      passed: checks.filter((c) => c.status === 'pass').length,
    }
    this.db.exec('BEGIN IMMEDIATE')
    try {
      if (this.get('trash', id)) throw Error('已删除的任务需先恢复。')
      if (input.ticketId) {
        const ticket = this.get<import('../shared/workspace').Ticket>('ticket', input.ticketId)
        if (!ticket || (ticket.taskId && ticket.taskId !== id)) throw Error('任务已绑定其他执行记录。')
        if (!ticket.taskId) this.set('ticket', ticket.id, { ...ticket, taskId: id })
      }
      this.set('task', id, task)
      this.set('summary', id, summary)
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  log(task: string, seq: number, message: string) {
    this.db.prepare('INSERT INTO activity VALUES(?,?,?,?)').run(task, seq, Date.now(), message)
  }
  logs(task: string, seq: number) {
    return this.db
      .prepare('SELECT time,message FROM activity WHERE task=? AND seq=? ORDER BY rowid DESC LIMIT 400')
      .all(task, seq)
      .reverse()
      .map((r) => ({ time: Number(r.time), message: String(r.message) }))
  }
  recover() {
    for (const row of this.summaries().filter((t) => active(t.status))) {
      const task = this.task(row.id)
      const last = task.attempts.at(-1)
      task.status = 'interrupted'
      for (const call of [
        ...(task.group?.calls || []),
        ...(task.room?.rounds.flatMap((x) => x.calls) || []),
      ]) {
        if (call.state === 'working' || call.state === 'queued') {
          call.state = 'unknown'
          call.error = '上次执行中断，未自动发送。请先核对回执。'
        }
      }
      if (task.group) {
        task.group.waitFor = '上次执行中断。核对进程、文件和回执后再恢复。'
        for (const phase of task.group.phases)
          if (phase.state === 'running') {
            phase.state = 'blocked'
            phase.detail = '等待核对上次结果'
          }
      }
      if (last) {
        last.status = 'interrupted'
        last.end = Date.now()
        last.reason = '应用上次意外退出。核对原进程和文件后再继续，未自动重试。'
        this.log(task.id, last.seq, last.reason)
      }
      this.saveTask(task)
    }
  }
}
export function writeLog(dir: string, store: Store, id: string, seq: number) {
  save(
    join(dir, '执行记录.txt'),
    store
      .logs(id, seq)
      .map((r) => new Date(r.time).toLocaleString('zh-CN') + '  ' + r.message)
      .join('\n'),
  )
}
