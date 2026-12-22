import { randomUUID } from 'node:crypto'
import { existsSync, realpathSync, copyFileSync, constants, renameSync } from 'node:fs'
import { join, relative, basename, dirname, resolve, isAbsolute } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import type { MergePlan, PreviousSource, ProfileOverview } from '../shared/profile'
import { active, statuses, type Project, type Summary, type Task } from '../shared/model'
import { Store } from './store'
import type { Projects } from './projects'
import { digest, ensure, noLink, safeChild, within, redact } from './files'

export type OldRoots = Record<PreviousSource, string>
const labels = { desktop: '旧版桌面', codex: 'Codex 启动的旧工作台' }
const sources = Object.keys(labels) as PreviousSource[]
const stamp = 'profileOrigin'
function quick(db: DatabaseSync) {
  if (db.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok')
    throw Error('数据库校验失败，保留原文件。')
  for (const name of ['items', 'activity']) {
    const row = db.prepare('SELECT type FROM sqlite_master WHERE name=?').get(name)
    if (row?.type !== 'table') throw Error('未识别到完整的旧工作台数据。')
  }
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='trigger' LIMIT 1").get())
    throw Error('数据结构异常，未迁移。')
}
function verifyFile(path: string) {
  const stat = noLink(path)
  if (!stat.isFile() || stat.size > 512 * 1024 * 1024 || stat.size === 0)
    throw Error('数据文件为空或过大，请检查备份。')
  for (const suffix of ['-wal', '-shm', '-journal']) if (existsSync(path + suffix)) noLink(path + suffix)
}
function readLegacy(file: string) {
  verifyFile(file)
  const db = new Store(file, true)
  try {
    db.db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON')
    quick(db.db)
    return db
  } catch (e) {
    db.close()
    throw e
  }
}
function validRoot(root: string) {
  if (!isAbsolute(root) || /^[/\\]{2}/.test(root)) throw Error('需要本机数据目录。')
  return root
}
function resolveOld(roots: OldRoots, source: PreviousSource) {
  if (!Object.hasOwn(labels, source)) throw Error('仅能读取本机工作台的历史数据。')
  const path = safeChild(validRoot(roots[source]), 'workspace.sqlite')
  if (!existsSync(path)) return ''
  verifyFile(path)
  const actual = realpathSync.native(path)
  if (!sources.some((k) => relative(join(roots[k], 'workspace.sqlite'), actual) === ''))
    throw Error('旧库路径不匹配，请核实文件位置。')
  return actual
}
function ensureIdle(store: Store) {
  if (
    store.db
      .prepare(
        "SELECT 1 FROM items WHERE category='summary' AND json_extract(body,'$.status') in ('preparing','running','checking','stopping') LIMIT 1",
      )
      .get()
  )
    throw Error('请等待正在执行的任务结束，再迁移数据。')
}
async function verifiedCopy(store: Store, directory: string, tag: string) {
  const path = safeChild(ensure(directory), tag + '-' + Date.now() + '-' + randomUUID() + '.sqlite')
  if (existsSync(path)) throw Error('备份已存在。')
  await backup(store.db, path)
  const copy = readLegacy(path)
  try {
    if (copy.db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok')
      throw Error('备份未通过完整性检查。')
  } finally {
    copy.close()
  }
  return path
}
export async function openProfile(directory: string, roots: OldRoots) {
  const file = safeChild(ensure(directory), 'workspace.sqlite')
  if (!existsSync(file)) {
    // The primary is a consistent snapshot. Do not rename or change the previous database.
    const old = resolveOld(roots, 'desktop')
    if (old) {
      const previous = readLegacy(old)
      try {
        const copy = await verifiedCopy(previous, safeChild(directory, 'backups'), 'initial')
        const stage = safeChild(directory, 'migrate-' + randomUUID() + '.sqlite')
        copyFileSync(copy, stage, constants.COPYFILE_EXCL)
        const next = new Store(stage)
        try {
          next.set(
            'setting',
            stamp,
            sources.find((k) => relative(join(roots[k], 'workspace.sqlite'), old) === '') || 'desktop',
          )
          next.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
        } finally {
          next.close()
        }
        if (existsSync(file)) throw Error('启动时主库已经变化，未覆盖。')
        renameSync(stage, file)
      } finally {
        previous.close()
      }
    }
  }
  const db = new Store(file)
  try {
    quick(db.db)
    return db
  } catch (e) {
    db.close()
    throw e
  }
}

type AddedTask = { task: Task; summary: Summary; trash?: unknown }
function identity(p: Project) {
  const root = resolve(p.path)
  return digest(process.platform === 'win32' ? root.toLowerCase() : root).slice(0, 24)
}
function sessions(t: Task) {
  const set = new Set<string>()
  if (t.tracking?.threadId) set.add('codex:' + t.tracking.threadId)
  for (const a of t.attempts) {
    if (a.conversation?.id) set.add(a.conversation.provider + ':' + a.conversation.id)
    if (a.cliSession?.id) set.add('antigravity:' + a.cliSession.id)
  }
  return set
}
function inside(root: string, path: string) {
  if (!isAbsolute(path) || !within(root, path) || relative(root, path) === '') return false
  const actual = safeChild(root, relative(root, path).replaceAll('\\', '/'))
  return (
    existsSync(actual) && noLink(actual).isDirectory() && relative(realpathSync.native(actual), actual) === ''
  )
}
function fingerprint(db: Store, full = false) {
  const where = full
    ? "'project','task','summary','trash','trackingBaseline','resource'"
    : "'project','task','summary','trash','trackingBaseline'"
  const counts = db.db
    .prepare('SELECT count(*) n, sum(length(body)) bytes FROM items WHERE category IN (' + where + ')')
    .get()!
  if (Number(counts.n) > 16000 || Number(counts.bytes) > 96 * 1024 * 1024)
    throw Error('历史数据量过大，保留旧库，请先分批整理。')
  const rows = db.db
    .prepare('SELECT category,id,body FROM items WHERE category IN (' + where + ') ORDER BY category,id')
    .iterate()
  const hashes: string[] = []
  for (const r of rows) hashes.push(digest(JSON.stringify(r)))
  const stats = db.db.prepare('SELECT count(*) n,max(rowid) last FROM activity').get()
  return digest(hashes.join('|') + JSON.stringify(stats))
}
export class Profiles {
  private latest?: MergePlan
  busy = false
  constructor(
    private db: Store,
    private directory: string,
    private roots: OldRoots,
    private taskRoot: string,
    private projects: Pick<Projects, 'inspect'>,
    private idle: () => boolean,
  ) {}
  get backups() {
    return safeChild(this.directory, 'backups')
  }
  get root() {
    return this.directory
  }
  private source(key: PreviousSource) {
    const file = resolveOld(this.roots, key)
    if (!file || relative(join(this.directory, 'workspace.sqlite'), file) === '')
      throw Error('找不到该旧版数据。')
    const original = this.db.get<string>('setting', stamp)
    if (
      original &&
      Object.hasOwn(this.roots, original) &&
      relative(join(this.roots[original as PreviousSource], 'workspace.sqlite'), file) === ''
    )
      throw Error('旧版主库已迁移，不再重复导入。')
    return readLegacy(file)
  }
  overview(): ProfileOverview {
    const result: ProfileOverview = {
      directory: this.directory,
      backup: this.backups,
      projects: this.db.projects().length,
      tasks: this.db.summaries().length,
      sources: [],
      lastMerge: this.db.get('setting', 'lastProfileMerge'),
    }
    const seen = new Set<string>()
    for (const source of sources) {
      const row = {
        source,
        name: labels[source],
        original: this.db.get('setting', stamp) === source,
        projects: 0,
        tasks: 0,
      }
      try {
        const path = resolveOld(this.roots, source)
        if (!path || seen.has(path) || relative(path, join(this.directory, 'workspace.sqlite')) === '')
          continue
        seen.add(path)
        const real =
          sources.find((k) => relative(join(this.roots[k], 'workspace.sqlite'), path) === '') || source
        row.source = real
        row.name = labels[real]
        row.original = this.db.get('setting', stamp) === real
        const src = readLegacy(path)
        try {
          const count = (kind: string) =>
            Number(src.db.prepare('SELECT count(*) n FROM items WHERE category=?').get(kind)!.n)
          result.sources.push({ ...row, projects: count('project'), tasks: count('task') })
        } finally {
          src.close()
        }
      } catch {
        result.sources.push({ ...row, issue: '无法安全读取，已保留原库。' })
      }
    }
    return result
  }
  private prepare(source: PreviousSource, old: Store) {
    ensureIdle(old)
    ensureIdle(this.db)
    const token = digest(source + fingerprint(old) + fingerprint(this.db, true))
    const plan: MergePlan = {
      source,
      token,
      projects: [],
      tasks: 0,
      duplicateProjects: 0,
      duplicateTasks: 0,
      skipped: 0,
      issues: [],
    }
    const projects: Project[] = [],
      tasks: AddedTask[] = []
    const skip = (why: string) => {
      plan.skipped++
      if (!plan.issues.includes(why)) plan.issues.push(why)
    }
    const resolvable = new Map<string, Project>()
    const existing = this.db.projects()
    for (const p of old.projects()) {
      try {
        if (identity(p) !== p.id || p.orca || !/^[a-f0-9]{24}$/.test(p.id)) throw Error()
        const verified = this.projects.inspect(p.path)
        if (verified.id !== p.id || relative(p.path, verified.path) !== '') throw Error()
        const before = existing.find((q) => q.id === p.id || relative(p.path, q.path) === '')
        if (before) {
          if (before.id !== p.id || relative(p.path, before.path) !== '' || before.orca) throw Error()
          plan.duplicateProjects++
        } else {
          projects.push(verified)
          plan.projects.push(redact(verified.name))
        }
        resolvable.set(p.id, before || verified)
      } catch {
        skip('项目路径冲突、受限或不存在，Orca 工作树需重新关联。')
      }
    }
    const used = new Set<string>()
    const directories = new Set<string>()
    for (const t of this.db.list<Task>('task')) {
      directories.add(resolve(t.dir).toLowerCase())
      for (const k of sessions(t)) used.add(k)
    }
    for (const t of old.list<Task>('task')) {
      try {
        const p = resolvable.get(t.project.id)
        const summary = old.get<Summary>('summary', t.id)
        if (
          !p ||
          p.id !== t.input.projectId ||
          relative(p.path, t.project.path) !== '' ||
          !summary ||
          summary.id !== t.id ||
          !/^[-a-f0-9]{36}$/i.test(t.id) ||
          summary.projectId !== p.id ||
          t.status !== summary.status ||
          active(t.status) ||
          !Object.hasOwn(statuses, t.status)
        )
          throw Error()
        const current = this.db.get<Task>('task', t.id)
        if (current) {
          if (
            digest(JSON.stringify(current)) === digest(JSON.stringify(t)) ||
            this.db.get('mergedDigest', t.id) === digest(JSON.stringify(t))
          )
            plan.duplicateTasks++
          else skip('同编号任务内容有差异，已保留当前记录。')
          continue
        }
        if (
          ['trash', 'summary', 'trackingBaseline'].some((k) => this.db.get(k, t.id)) ||
          t.tracking ||
          t.group ||
          t.room ||
          t.journey ||
          t.input.ticketId ||
          t.input.discussionId ||
          t.originId ||
          t.input.clientRevision ||
          t.project.orca ||
          t.project.id !== p.id
        )
          throw Error()
        if (
          !inside(this.taskRoot, t.dir) ||
          !basename(t.dir).endsWith(t.id.slice(0, 8)) ||
          directories.has(resolve(t.dir).toLowerCase()) ||
          t.attempts.some(
            (a) => !inside(t.dir, a.dir) || relative(dirname(a.dir), t.dir) !== '' || active(a.status),
          )
        )
          throw Error()
        if (
          t.resources.some((r) => {
            const value = this.db.get<typeof r>('resource', r.id)
            return !value || value.digest !== r.digest || relative(value.path, r.path) !== ''
          })
        )
          throw Error()
        if ([...sessions(t)].some((key) => used.has(key))) {
          skip('原对话已归属其他任务，未重复关联。')
          continue
        }
        const task: Task = { ...t, input: { ...t.input } }
        // A past authorization cannot grant a new run or inherit a user's private memory scope.
        delete task.input.approval
        delete task.input.personalIds
        delete task.input.recall
        delete task.input.remember
        const record = this.db.get<string>('mergedDigest', t.id)
        if (record) throw Error()
        tasks.push({ task, summary, trash: old.get('trash', t.id) })
        for (const k of sessions(t)) used.add(k)
        directories.add(resolve(t.dir).toLowerCase())
      } catch {
        skip('任务依赖的目录、资料、授权或协作关系不一致，已留在原库。')
      }
    }
    plan.tasks = tasks.length
    return { plan, tasks, projects }
  }
  preview(source: PreviousSource) {
    const old = this.source(source)
    try {
      const { plan } = this.prepare(source, old)
      this.latest = plan
      return plan
    } finally {
      old.close()
    }
  }
  private start() {
    if (this.busy || !this.idle()) throw Error('请等待当前任务、预览或资料处理结束。')
    this.busy = true
  }
  async backup() {
    this.start()
    try {
      return await verifiedCopy(this.db, this.backups, 'manual')
    } finally {
      this.busy = false
    }
  }
  async apply(source: PreviousSource, token: string) {
    if (!this.latest || token !== this.latest.token || this.latest.source !== source)
      throw Error('请先重新预览。')
    this.start()
    try {
      this.latest = undefined
      const original = this.source(source)
      let snapshot: string
      try {
        if (this.prepare(source, original).plan.token !== token)
          throw Error('历史或当前内容已改变，请重新预览。')
        snapshot = await verifiedCopy(original, this.backups, 'other')
      } finally {
        original.close()
      }
      await verifiedCopy(this.db, this.backups, 'before-merge')
      if (!this.idle()) throw Error('有新任务启动，未合并。')
      const old = readLegacy(snapshot)
      try {
        this.db.db.exec('BEGIN IMMEDIATE')
        try {
          const { plan, tasks, projects } = this.prepare(source, old)
          if (token !== plan.token) throw Error('数据已变更，请重新预览。')
          const put = this.db.db.prepare('INSERT INTO items(category,id,body) VALUES(?,?,?)')
          for (const p of projects) put.run('project', p.id, JSON.stringify(p))
          const append = this.db.db.prepare('INSERT INTO activity(task,seq,time,message) VALUES(?,?,?,?)')
          for (const { task, summary, trash } of tasks) {
            put.run('task', task.id, JSON.stringify(task))
            put.run('summary', task.id, JSON.stringify(summary))
            put.run('mergedDigest', task.id, JSON.stringify(digest(JSON.stringify(old.get('task', task.id)))))
            if (trash) put.run('trash', task.id, JSON.stringify(trash))
            for (const r of old.db
              .prepare('SELECT seq,time,message FROM activity WHERE task=? ORDER BY rowid')
              .iterate(task.id))
              append.run(task.id, r.seq, r.time, r.message)
          }
          if (tasks.length + projects.length)
            this.db.set('setting', 'lastProfileMerge', {
              at: Date.now(),
              source,
              projects: projects.length,
              tasks: tasks.length,
              skipped: plan.skipped,
            })
          quick(this.db.db)
          this.db.db.exec('COMMIT')
          return plan
        } catch (e) {
          this.db.db.exec('ROLLBACK')
          throw e
        }
      } finally {
        old.close()
      }
    } finally {
      this.busy = false
    }
  }
}
