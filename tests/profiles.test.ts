import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { openProfile, Profiles } from '../src/desktop/profiles'
import { Store } from '../src/desktop/store'
import { detectProject } from '../src/desktop/projects'
import type { Task } from '../src/shared/model'
import { digest } from '../src/desktop/files'

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'adw-p-'))
  const roots = { desktop: join(root, 'desktop'), codex: join(root, 'codex') }
  for (const path of Object.values(roots)) mkdirSync(path)
  const target = join(root, 'current')
  const taskRoot = join(root, 'tasks')
  const path = join(root, '原工程')
  mkdirSync(path)
  mkdirSync(taskRoot)
  const p = detectProject(path)
  const primary = new Store(join(roots.desktop, 'workspace.sqlite')),
    other = new Store(join(roots.codex, 'workspace.sqlite'))
  for (const db of [primary, other]) db.set('project', p.id, p)
  const add = (which: Store, id = randomUUID()): Task => {
    const dir = join(taskRoot, '测试-' + id.slice(0, 8))
    mkdirSync(dir, { recursive: true })
    const task: Task = {
      id,
      title: '回归测试',
      project: p,
      input: {
        request: '保留',
        mode: 'develop',
        acceptance: [],
        resourceIds: [],
        projectId: p.id,
        approval: 'no',
        personalIds: ['one'],
      },
      resources: [],
      dir,
      status: 'failed',
      attempts: [],
      history: [],
      created: 1,
      updated: 1,
    }
    which.saveTask(task)
    which.log(id, 1, '一条记录')
    return task
  }
  const a = add(primary),
    b = add(other)
  other.set('clientGrant', 'fake', { ignore: 'token' })
  primary.close()
  other.close()
  const make = async () => {
    const db = await openProfile(target, roots)
    const svc = new Profiles(db, target, roots, taskRoot, { inspect: detectProject }, () => true)
    return { db, svc }
  }
  return { make, a, b, roots, target, p }
}
test('共享主库初次迁移、备份、去重合并和重启，保留旧库，其他授权不迁入', async () => {
  const { make, a, b, roots } = fixture()
  const old = () => Object.values(roots).map((d) => digest(readFileSync(join(d, 'workspace.sqlite'))))
  const before = old()
  const { db, svc } = await make()
  assert.equal(db.summaries().length, 1)
  assert.equal(svc.overview().sources[0].original, true)
  assert.throws(() => svc.preview('desktop'), /迁移/)
  const x = svc.preview('codex')
  assert.equal(x.duplicateProjects, 1)
  assert.equal(x.tasks, 1)
  await svc.apply('codex', x.token)
  assert.equal(db.task(a.id).input.approval, 'no')
  assert.equal(db.task(b.id).input.approval, undefined)
  assert.equal(db.task(b.id).input.personalIds, undefined)
  assert.equal(db.list('clientGrant').length, 0)
  assert.equal(db.logs(b.id, 1).length, 1)
  await assert.rejects(svc.apply('codex', x.token), /预览/)
  assert.deepEqual(old(), before)
  assert.equal(svc.preview('codex').duplicateTasks, 1)
  const path = await svc.backup()
  const copy = new Store(path, true)
  assert.equal(copy.summaries().length, 2)
  copy.close()
  assert.equal(readdirSync(svc.backups).filter((f) => f.endsWith('.sqlite')).length, 4)
  db.close()
  const after = await make()
  assert.equal(after.db.summaries().length, 2)
  after.db.close()
})
test('预览后任意项目变化、同号冲突、事务写入异常均不覆盖', async () => {
  const { make, a, b } = fixture()
  const { db, svc } = await make()
  const x = svc.preview('codex')
  db.set('project', a.project.id, { ...a.project, name: '已变更' })
  await assert.rejects(svc.apply('codex', x.token), /改变/)
  assert.equal(db.summaries().length, 1)
  db.set('task', b.id, { ...b, title: '当前值' })
  const conflict = svc.preview('codex')
  assert.equal(conflict.skipped, 1)
  assert.equal(conflict.tasks, 0)
  db.remove('task', b.id)
  const plan = svc.preview('codex')
  db.db.exec(
    "CREATE TEMP TRIGGER fault BEFORE INSERT ON main.activity BEGIN SELECT RAISE(ABORT, 'fixture rollback');END",
  )
  await assert.rejects(svc.apply('codex', plan.token), /fixture rollback/)
  assert.equal(db.summaries().length, 1)
  assert.equal(db.get('task', b.id), undefined)
  db.close()
})
test('非本机历史来源和未经预览的请求被拒绝', async () => {
  const { make } = fixture()
  const { db, svc } = await make()
  assert.throws(() => svc.preview('../escape' as 'codex'), /历史/)
  await assert.rejects(svc.apply('codex', ''), /预览/)
  db.close()
})
