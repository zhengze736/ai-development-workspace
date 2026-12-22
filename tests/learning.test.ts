import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/desktop/store'
import { detectProject, Projects } from '../src/desktop/projects'
import { Library } from '../src/desktop/library'
import { Runner } from '../src/desktop/runner'
import { Organizer } from '../src/desktop/organizer'
import { projectEvidence } from '../src/desktop/project-evidence'
import { passiveChoices, recommend } from '../src/shared/assets'
import { FileWatch, noteClientMessages } from '../src/desktop/follow'
import type { Task, Resource } from '../src/shared/model'
import { snapshot } from '../src/desktop/snapshot'
function fixture() {
  const db = new Store(':memory:')
  const root = mkdtempSync(join(tmpdir(), 'adw-reuse-'))
  const p = detectProject(root)
  db.set('project', p.id, p)
  const r: Resource = {
    id: 'table',
    digest: 'same',
    role: 'frontend',
    kind: 'components',
    name: 'React 表格',
    path: root,
    entry: 'README.md',
    added: 1,
    version: '1.0',
    description: '设备筛选',
    enabled: true,
    builtin: true,
    count: 2,
  }
  const t: Task = {
    id: 'one',
    dir: root,
    title: '前端表格筛选',
    project: p,
    status: 'accepted',
    input: {
      role: 'frontend',
      projectId: p.id,
      request: '表格',
      acceptance: ['筛选不丢失'],
      resourceIds: [r.id],
      mode: 'develop',
    },
    verdict: { time: 12, type: 'accepted', note: '保留选择' },
    resources: [r],
    attempts: [
      {
        dir: root,
        start: 1,
        end: 12,
        seq: 1,
        status: 'accepted',
        prompt: '不留原文',
        reply: '私有回答',
        checks: [{ kind: 'reuse', name: '组件匹配', status: 'pass', resourceId: r.id, detail: '表格' }],
        changes: [],
      },
    ],
    created: 1,
    updated: 12,
    history: [],
  }
  db.saveTask(t)
  const lib = new Library(db, join(root, 'assets'), root)
  const projects = new Projects(db, lib)
  const runner = new Runner(
    db,
    lib,
    projects,
    { node: '', codex: '', version: '', login: 'unknown', issue: '' },
    () => {},
    async () => {
      throw Error()
    },
    undefined,
    { home: root, appData: root, isolated: true, source: root },
  )
  return { p, r, t, db, runner }
}
test('仅同项目同版本的已验收证据提高排序，批量采用不含插件、工作流和不匹配框架', () => {
  const { p, r, t, db } = fixture()
  const pool = [
    r,
    { ...r, id: 'vue', digest: 'vue', name: 'Vue 表格' },
    { ...r, id: 'a', name: 'React 表格 UI', kind: 'plugin' as const, digest: 'tool' },
  ]
  const history = projectEvidence(db, p.id, pool)
  assert.deepEqual(history, [{ id: r.id, digest: r.digest, chosen: 1, verified: 1 }])
  const ranked = recommend(pool, 'frontend', '设备筛选和表格', [], [], { stack: 'React · Vite', history })
  assert.equal(ranked[0].id, 'table')
  assert.match(ranked[0].reason, /已验证复用/)
  assert.ok(!ranked.some((x) => x.id === 'vue'))
  assert.deepEqual(passiveChoices(pool, ranked, 'frontend', []), [r])
  assert.equal(projectEvidence(db, p.id, [{ ...r, digest: 'changed' }]).length, 0)
  db.set('trash', t.id, { deletedAt: 1 })
  assert.equal(projectEvidence(db, p.id, pool).length, 0)
  db.close()
})
test('只在本机整理验收记录，重复候选合在一起，忽略不写资料库', () => {
  const { p, t, db, runner } = fixture()
  const o = new Organizer(
    runner,
    () => {},
    async () => {
      throw Error('不应调用模型')
    },
  )
  o.policy(p.id, 'offline')
  o.capture(t.id)
  const lesson = o.lesson(t.id)
  assert.equal(lesson.offline, true)
  assert.ok(lesson.draft)
  assert.doesNotMatch(JSON.stringify(lesson.draft), /不留原文|私有回答/)
  db.saveTask({ ...t, id: 'second' })
  o.capture('second')
  assert.equal(o.state().inbox.length, 1)
  assert.equal(o.state().inbox[0].copies, 2)
  o.dismiss('second')
  assert.equal(o.state().inbox.length, 0)
  assert.equal(db.resources().length, 0)
  db.close()
})
test('同一工程后续改动单独记录，外部消息不写进任务、验收或记忆', async () => {
  const { p, t, db, runner } = fixture()
  t.attempts[0].fingerprint = (await snapshot(p.path)).hash
  t.attempts[0].conversation = { provider: 'codex', id: 'session', turn: 'work' }
  db.saveTask(t)
  const old = JSON.stringify(t)
  const watch = new FileWatch(runner, () => {})
  assert.equal((await watch.read(t.id)).state, 'same')
  writeFileSync(join(p.path, 'a.ts'), 'visible')
  assert.equal((await watch.read(t.id, true)).state, 'changed')
  noteClientMessages(db, t, 1, {
    id: 'session',
    title: 'x',
    updated: 1,
    more: false,
    turns: ['new', 'work', 'before'].map((id) => ({
      id,
      prompt: 'extra private',
      reply: 'sensitive reply',
      completed: true,
    })),
  })
  const stored = db.get<{ messages: { extra: number } }>('follow', t.id)!
  assert.equal(stored.messages.extra, 1)
  assert.doesNotMatch(JSON.stringify(stored), /sensitive|private/)
  assert.equal(JSON.stringify(db.task(t.id)), old)
  assert.equal(db.list('pendingLesson').length, 0)
  db.close()
})
