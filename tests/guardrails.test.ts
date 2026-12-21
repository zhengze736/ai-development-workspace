import test from 'node:test'
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { mkdtempSync, writeFileSync, readFileSync, appendFileSync, cpSync, existsSync } from 'node:fs'
import { Store } from '../src/desktop/store'
import { ensure } from '../src/desktop/files'
import { Projects, getScripts } from '../src/desktop/projects'
import { Library, builtPath, seeds } from '../src/desktop/library'
import { Runner } from '../src/desktop/runner'
import { detectEngine, execute, type Execute } from '../src/desktop/processes'
import { primaryId, type Input } from '../src/shared/model'
import { fingerprint } from '../src/desktop/archives'
const root = mkdtempSync(join(ensure(resolve('verification')), 'scope-'))
const setup = async (adapter: Execute = execute) => {
  const dir = mkdtempSync(join(root, '用例-'))
  const db = new Store(join(dir, 'state.sqlite'))
  const lib = new Library(db, join(dir, '我的资料'), resolve('resources'))
  await lib.init()
  const projects = new Projects(db, lib)
  const folder = join(dir, 'fixture')
  cpSync(resolve('tests/fixture/inspection'), folder, { recursive: true })
  const p = projects.add(folder)
  const engine = await detectEngine(resolve('tests/fixture/codex.js'))
  const runner = new Runner(
    db,
    lib,
    projects,
    engine,
    () => {},
    async () => {
      throw Error('Unexpected')
    },
    adapter,
  )
  const d: Input = {
    request: '模拟改动',
    mode: 'develop',
    projectId: p.id,
    acceptance: ['检查标题'],
    resourceIds: [primaryId],
  }
  return { runner, db, p, lib, d, projects }
}
test('受信任的原包改变时不启用该版本', async () => {
  const folder = mkdtempSync(join(root, '完整性-'))
  cpSync('resources', join(folder, 'source'), { recursive: true })
  const db = new Store(':memory:')
  const lib = new Library(db, join(folder, 'home'), join(folder, 'source'))
  appendFileSync(
    join(
      builtPath(
        lib.source,
        seeds.find((row) => row[3] === primaryId)!,
      ),
      'scripts/bridge.mjs',
    ),
    '\n// changed',
  )
  await lib.init()
  assert.ok(lib.alerts.some((n) => n.includes('发布版')))
  assert.ok(!db.get('resource', primaryId))
  db.close()
})
test('拒绝在正式资料目录、任务目录或其父目录中启动工程', async () => {
  const { db, lib, projects } = await setup()
  for (const path of [lib.home, lib.folder('tasks'), lib.folder('workflow'), lib.source])
    assert.throws(() => projects.add(path), /工程/)
  db.close()
})
test('导入文字会出现在执行提示，入口之外未选择的资料不注入', async () => {
  const { db, lib, runner, d } = await setup()
  const path = mkdtempSync(join(root, 'skill-'))
  writeFileSync(join(path, 'SKILL.md'), '# 行复核\n检查编号和行数，不向外发送。')
  const skill = await lib.import({
    name: '我的行复核',
    version: '1.0.0',
    path,
    kind: 'skill',
    description: '按编号',
  })
  await lib.action(skill.id, 'enable')
  const id = runner.start({ ...d, resourceIds: [skill.id], remember: true })
  await runner.live.get(id)?.promise
  const prompt = readFileSync(join(db.task(id).attempts[0].dir, '执行提示词.md'), 'utf8')
  assert.match(prompt, /检查编号和行数/)
  assert.doesNotMatch(prompt, /公共可视化组件库/)
  assert.deepEqual(db.project(d.projectId).preferred, [skill.id])
  db.close()
})
test('取消登记后可以从保留目录恢复，图像仅预览本机文件', async () => {
  const { db, lib } = await setup()
  const path = mkdtempSync(join(root, 'style-'))
  writeFileSync(join(path, 'README.md'), '样式')
  writeFileSync(
    join(path, 'logo.png'),
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAEElEQVR42mMAAQAABQABDQottAAAAABJRU5ErkJggg==',
      'base64',
    ),
  )
  const r = await lib.import({ path, name: '我的样式', version: '0.1', kind: 'styles', description: '测试' })
  await lib.action(r.id, 'forget')
  const next = await lib.import(r)
  assert.equal(next.digest, r.digest)
  assert.match(await lib.read(next.id, 'logo.png'), /^data:image\/png;base64,/)
  assert.ok(readFileSync(join(lib.home, '本机资料清单.md'), 'utf8').includes('我的样式'))
  db.close()
})
test('CLI 的阻断声明不会被正常退出误判或被重新检查绕过', async () => {
  const { db, d, runner } = await setup(async (spec) => {
    spec.onLine?.(
      JSON.stringify({
        type: 'item.completed',
        item: { type: 'agent_message', text: '缺少上游字段说明\nADW_BLOCKED' },
      }),
      false,
    )
    spec.onLine?.('{"type":"turn.completed"}', false)
    return { code: 0, timeout: false, out: '', err: '' }
  })
  const id = runner.start({ ...d, resourceIds: [] })
  await runner.live.get(id)?.promise
  assert.equal(db.task(id).status, 'blocked')
  assert.throws(() => runner.continue(id, '', undefined, true))
  db.close()
})
test('执行中脚本变动后暂停主机检查，要求核对新版本再跑', async () => {
  let modified = false
  const { db, d, p, runner } = await setup(async (spec) => {
    if (spec.args.includes('exec') && !modified) {
      modified = true
      appendFileSync(join(spec.cwd, 'checks.mjs'), '\n// fixture change')
    }
    return execute(spec)
  })
  const script = getScripts(p)[0]
  const id = runner.start({ ...d, script: script.name, approval: script.fingerprint })
  await runner.live.get(id)?.promise
  const a = db.task(id).attempts[0]
  assert.equal(a.status, 'blocked')
  assert.match(a.checks.find((c) => c.kind === 'script')!.detail, /重新检查/)
  assert.ok(!a.scriptEvidence)
  runner.continue(id, '', script.fingerprint, true)
  await runner.live.get(id)?.promise
  assert.equal(db.task(id).status, 'review')
  assert.ok(db.task(id).attempts[1].scriptEvidence)
  db.close()
})
test('正式工作流只做外部复核时保留用户证据类型', async () => {
  const { db, d, p, runner } = await setup()
  const id = runner.start(d)
  await runner.live.get(id)?.promise
  const a = db.task(id).attempts[0]
  assert.equal(a.status, 'review')
  assert.match(readFileSync(join(p.path, 'index.html'), 'utf8'), /测试设备巡检/)
  await runner.verify(id, { accept: true, note: '外部测试断言确认标题' })
  const value = JSON.parse(readFileSync(join(a.dir, '工作流验收/result.json'), 'utf8'))
  assert.ok(
    value.checks.every(
      (x: { type: string; automaticExecution: boolean }) =>
        x.type === 'external_validation' && !x.automaticExecution,
    ),
  )
  db.close()
})
test('同一资料的多次导出互不覆盖', async () => {
  const { lib, db } = await setup()
  const old = await lib.action(primaryId, 'export')
  const current = await lib.action(primaryId, 'export')
  assert.notEqual(old, current)
  assert.ok(existsSync(old) && existsSync(current))
  const copy = await lib.import({
    kind: 'workflow',
    path: current,
    name: '再导入验证',
    version: '0.5.0',
    description: '',
  })
  assert.equal((await fingerprint(copy.path)).digest, db.resource(primaryId).digest)
  assert.equal(copy.builtin, false)
  db.close()
})
