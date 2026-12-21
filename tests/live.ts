import { join, resolve } from 'node:path'
import { cpSync, mkdtempSync, readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { Store } from '../src/desktop/store'
import { Projects, getScripts } from '../src/desktop/projects'
import { Library } from '../src/desktop/library'
import { Runner } from '../src/desktop/runner'
import { ensure, save } from '../src/desktop/files'
import { detectEngine } from '../src/desktop/processes'
import { primaryId } from '../src/shared/model'
const root = mkdtempSync(join(ensure(resolve('verification')), 'codex-'))
const db = new Store(join(root, 'state.sqlite'))
const lib = new Library(db, join(root, '资料'), resolve('resources'))
await lib.init()
assert.deepEqual(lib.alerts, [])
const projects = new Projects(db, lib)
const folder = join(root, 'fixture')
cpSync(resolve('tests/fixture/inspection'), folder, { recursive: true })
const example = projects.add(folder)
const engine = await detectEngine()
assert.equal(engine.login, 'signed-in')
console.log(root, engine.version)
const runner = new Runner(
  db,
  lib,
  projects,
  engine,
  () => {},
  async () => {
    throw Error('此测试未配置网页')
  },
)
const script = getScripts(example)[0]
const id = runner.start({
  projectId: example.id,
  mode: 'develop',
  request:
    '在练习项目中仅修改 index.html，将 h1 中的“设备巡检”改为“港区设备巡检清单”，保留示例数据和原有样式。仅核对实际文件改动，后续测试与工作流验收由桌面程序执行。',
  acceptance: ['index.html 中出现 <h1>港区设备巡检清单</h1> 且 node --test checks.mjs 通过。'],
  resourceIds: [primaryId, 'theme-1.0.0'],
  script: 'test',
  approval: script.fingerprint,
})
const progress = setInterval(() => {
  const last = db.logs(id, 1).at(-1)
  console.log(db.task(id).status, last?.message.slice(0, 70))
}, 30000)
try {
  await runner.live.get(id)!.promise
  const t = db.task(id)
  const a = t.attempts[0]
  const result = {
    id,
    status: t.status,
    files: a.changes.map((c) => c.path),
    checks: a.checks.map((c) => [c.name, c.status]),
    reason: a.reason,
    reply: a.reply.slice(-540),
  }
  console.log(result)
  save(join(root, 'result.json'), JSON.stringify(result, null, 2))
  assert.match(readFileSync(join(example.path, 'index.html'), 'utf8'), /<h1>港区设备巡检清单<\/h1>/)
  assert.equal(t.status, 'review')
  assert.deepEqual(
    a.changes.map((c) => c.path),
    ['index.html'],
  )
  assert.ok(a.checks.some((c) => c.kind === 'script' && c.status === 'pass'))
  await runner.verify(id, {
    accept: true,
    note: '集成测试在独立进程外部核对标题断言、变更范围和真实 npm test 结果。仅限该练习工程。',
  })
  assert.ok(db.task(id).attempts[0].checks.some((c) => c.kind === 'workflow' && c.status === 'pass'))
  assert.equal(db.task(id).status, 'accepted')
  save(
    join(root, 'verified.json'),
    JSON.stringify({ id, status: db.task(id).status, checks: db.task(id).attempts[0].checks }, null, 2),
  )
  assert.ok(a.checks.some((c) => c.kind === 'script' && c.status === 'pass'))
  assert.equal(await runner.verify(id), '当前工程与记录一致。')
} finally {
  clearInterval(progress)
  db.close()
}
