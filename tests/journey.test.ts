import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, symlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  parseScenario,
  proposalOf,
  confirmJourney,
  inspectJourney,
  protectChanges,
  repairDecision,
} from '../src/desktop/journey'
import { viewFiles } from '../src/desktop/journey-preview'
import { Runner } from '../src/desktop/runner'
import { Projects, detectProject } from '../src/desktop/projects'
import { Library } from '../src/desktop/library'
import { Store } from '../src/desktop/store'
import { snapshot } from '../src/desktop/snapshot'
import { ensure } from '../src/desktop/files'
import type { Execute } from '../src/desktop/processes'
import type { Input, Check, Task } from '../src/shared/model'
import type { JourneySelection } from '../src/shared/journey'

const temp = () => mkdtempSync(join(ensure(resolve('verification')), 'journey-test-'))
function put(path: string, value: string) {
  writeFileSync(path, value)
}
const form: Omit<JourneySelection, 'token'> = {
  manual: false,
  repair: true,
  runTests: false,
  scope: ['index.html'],
  criteria: ['示例验收'],
  scenario: '看到 巡检',
}
const input = (projectId: string): Input => ({
  projectId,
  role: 'frontend',
  provider: 'codex',
  mode: 'develop',
  request: '在当前页面增加巡检入口',
  resourceIds: [],
  acceptance: [],
})
test('页面检查只接受规定的操作和明确的结尾断言', () => {
  assert.deepEqual(parseScenario('填写 名称 = \n值为 名称 = '), [
    { action: '填写', target: '名称', value: '' },
    { action: '值为', target: '名称', value: '' },
  ])
  const plan = parseScenario(
    '选择 区域 = 东区\n点击 下一页\n已选中 设备一\n未选中 设备二\n看到 第 2 页\n看不到 加载中',
  )
  assert.equal(plan.length, 6)
  for (const bad of [
    '执行 alert(1)',
    '点击 下一页',
    '看到 你好\n填写 姓名',
    '填写 姓名\n看到 王',
    '看到 secret=not_a_valid_credential',
    '看到 x\n'.repeat(25),
  ])
    assert.throws(() => parseScenario(bad))
  assert.equal(
    proposalOf(JSON.stringify({ criteria: ['成功'], scenario: '看到 成功' })).scenario,
    '看到 成功',
  )
  assert.throws(() => proposalOf('not json'))
  assert.throws(() => proposalOf(JSON.stringify({ criteria: [], scenario: '执行删除' })))
})
test('已导入的 Vue 工程可用 dist，配置、路径穿越、测试和远程命令被拦截', async () => {
  const p = temp()
  ensure(join(p, 'src'))
  const pkg = join(p, 'package.json')
  const script = (build: string) =>
    put(pkg, JSON.stringify({ dependencies: { vue: '3' }, scripts: { build, test: 'node --test' } }))
  script('vite build')
  const proj = detectProject(p)
  const d = await inspectJourney(proj, input(proj.id), [])
  assert.equal(d.root, 'dist')
  const select = { ...form, token: d.token, approval: d.build!.fingerprint, scope: ['src'], runTests: true }
  const { plan } = confirmJourney(d, proj, select)
  assert.equal(plan.test?.name, 'test')
  const snap = await snapshot(p)
  assert.doesNotThrow(() => protectChanges(plan, ['src/pages/App.vue'], snap))
  for (const file of [
    'src2/Foo.vue',
    'src/a.spec.ts',
    'src/tests/z.ts',
    'src/vite.config.ts',
    'package.json',
  ])
    assert.throws(() => protectChanges(plan, [file], snap))
  for (const path of [
    '../',
    'C:/x',
    'src/.env',
    'src/../other',
    'node_modules',
    'scripts',
    'src/a.test.js',
    'package.json',
    'src\\\\x',
    '',
  ])
    assert.throws(() => confirmJourney(d, proj, { ...select, scope: [path] }))
  assert.throws(() => confirmJourney(d, proj, { ...select, approval: undefined }))
  script('vite build && npm publish')
  assert.throws(() => confirmJourney(d, proj, select))
  await assert.rejects(inspectJourney(proj, input(proj.id), []), /发布/)
})
test('Git 中尚未提交的文件按路径保护，已有工程不初始化、不覆盖', async () => {
  const dir = temp()
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, windowsHide: true })
  git('init', '-q')
  put(join(dir, 'index.html'), '未提交的工作')
  const p = detectProject(dir)
  const d = await inspectJourney(p, input(p.id), [])
  assert.deepEqual(d.protectedFiles, ['index.html'])
  const snap = await snapshot(dir)
  assert.throws(() => confirmJourney(d, p, { ...form, token: d.token }), /已有 Git/)
  const { plan } = confirmJourney(d, p, { ...form, manual: true, token: d.token })
  assert.throws(() => protectChanges(plan, ['index.html'], snap), /受保护/)
  assert.equal(readFileSync(join(dir, 'index.html'), 'utf8'), '未提交的工作')
})
test('预览清单排除隐藏文件、配置、非静态资源，拒绝目录链接', async () => {
  const dir = temp(),
    outside = temp()
  put(join(dir, 'index.html'), '测试')
  put(join(dir, '.env'), 'ignored test')
  put(join(dir, 'hidden.json'), '{}')
  put(join(dir, 'main.js'), '// test')
  const task = { project: { path: dir }, journey: { root: '.' } } as Task
  const one = await viewFiles(task)
  assert.deepEqual([...one.hashes.keys()], ['index.html', 'main.js'])
  put(join(dir, 'main.js'), '// v2')
  assert.notEqual((await viewFiles(task)).hash, one.hash)
  symlinkSync(outside, join(dir, 'assets'), 'junction')
  await assert.rejects(viewFiles(task), /链接/)
  assert.ok((await snapshot(dir)).incomplete)
})
// The unit adapter is deterministic. The separate live command uses the installed CLI and browser.
async function bench(
  ctx: import('node:test').TestContext,
  result: (round: number) => string,
  prepare?: (path: string, round: number) => void,
) {
  const folder = temp(),
    code = ensure(join(folder, 'app'))
  put(join(code, 'index.html'), '<h1>初始</h1>')
  const db = new Store(join(folder, 'task.sqlite'))
  const lib = new Library(db, join(folder, 'library'), resolve('resources'))
  await lib.init()
  const projects = new Projects(db, lib)
  const project = projects.add(code)
  const prompts: string[] = []
  const run: Execute = async (spec) => {
    prompts.push(spec.input || '')
    const round = prompts.length
    if (prepare) prepare(code, round)
    else put(join(code, 'index.html'), '<h1>巡检 ' + round + '</h1>')
    const emit = (event: object) => spec.onLine?.(JSON.stringify(event), false)
    emit({ type: 'thread.started', thread_id: randomUUID() })
    emit({ type: 'item.completed', item: { type: 'agent_message', text: '模拟本机执行\nADW_READY' } })
    emit({ type: 'turn.completed' })
    return { code: 0, timeout: false, out: '', err: '' }
  }
  const runner = new Runner(
    db,
    lib,
    projects,
    { codex: 'mock-codex.exe', node: process.execPath, version: 'mock', login: 'signed-in', issue: '' },
    () => {},
    async (t, a) => {
      const problem = result(prompts.length)
      a.previewHash = (await viewFiles(t)).hash
      return {
        kind: 'page',
        name: '页面交互',
        status: problem ? 'fail' : 'pass',
        detail: problem || '模拟通过',
      }
    },
    run,
    { home: folder, appData: folder, source: lib.source, isolated: true },
  )
  ctx.after(async () => {
    await runner.shutdown()
    db.close()
  })
  const api = runner.journeys
  const d = await api.prepare(input(project.id))
  const choice = { ...form, token: d.token }
  async function wait(id: string) {
    await runner.live.get(id)?.promise
    return db.task(id)
  }
  return { runner, db, project, code, prompts, choice, api, wait }
}
test('同一需求只启动一次，失败回传、修复、打开预览、验收与过期保护', async (ctx) => {
  const f = await bench(ctx, (i) => (i === 1 ? '未找到巡检' : ''))
  const start = f.api.start(f.choice)
  await assert.rejects(f.api.start(f.choice), /重复/)
  const id = await start
  await assert.rejects(f.api.start(f.choice), /过期/)
  const t = await f.wait(id)
  assert.equal(t.status, 'review')
  assert.equal(t.attempts.length, 2)
  assert.equal(t.attempts[1].repair, 1)
  assert.ok(t.attempts.every((a) => a.clientRunId))
  assert.match(f.prompts[1], /未找到巡检/)
  assert.match(t.attempts[1].changes[0].patch!, /初始/)
  await assert.rejects(f.runner.verify(id, { accept: true, note: '通过' }), /预览/)
  await f.api.preview(id, async (_p, bundle) => {
    assert.ok(bundle.hashes.has('index.html'))
  })
  await f.runner.verify(id, { accept: true, note: '隔离测试核对' })
  assert.equal(f.db.task(id).status, 'accepted')
  put(join(f.code, 'index.html'), '新版本')
  await assert.rejects(
    f.api.preview(id, async () => {}),
    /变化/,
  )
  await f.runner.verify(id)
  assert.equal(f.db.task(id).status, 'blocked')
})
test('同一条断言连续失败立即停止，环境和账号错误不回传', async (ctx) => {
  const f = await bench(ctx, () => '相同失败')
  const t = await f.wait(await f.api.start(f.choice))
  assert.equal(f.prompts.length, 2)
  assert.match(t.attempts.at(-1)!.stopReason!, /相同/)
  const last = t.attempts.at(-1)!
  last.checks = [{ name: '构建', kind: 'script', status: 'fail', detail: 'EPERM' }]
  assert.match(repairDecision(t, last)?.stop || '', /环境/)
  last.checks.push({ name: '授权', kind: 'agent', status: 'missing', detail: '拒绝' })
  assert.equal(repairDecision(t, last), undefined)
})
test('独立错误最多自动修复两轮，暂停、范围越界、缺失证据均不追加运行', async (ctx) => {
  const f = await bench(ctx, (i) => '失败 ' + i)
  const t = await f.wait(await f.api.start(f.choice))
  assert.equal(f.prompts.length, 3)
  assert.equal(t.attempts.at(-1)?.repair, 2)
  assert.match(t.attempts.at(-1)?.stopReason || '', /用完/)
  for (const check of [
    { kind: 'snapshot', status: 'fail' },
    { kind: 'script', status: 'missing' },
  ])
    assert.equal(repairDecision(t, { ...t.attempts[0], checks: [check as Check] }), undefined)
  assert.equal(repairDecision(t, { ...t.attempts[0], status: 'paused' }), undefined)
})
test('计划过期、取消和基线漂移不会调起模型', async (ctx) => {
  const f = await bench(ctx, () => '')
  put(join(f.code, 'index.html'), '人工修改')
  await assert.rejects(f.api.start(f.choice), /版本不同/)
  f.api.discard(f.choice.token)
  await assert.rejects(f.api.start(f.choice), /过期/)
  assert.equal(f.prompts.length, 0)
  assert.equal(f.db.summaries().length, 0)
})
test('越界变更保留证据，跳过后续命令并拒绝自动重试', async (ctx) => {
  const f = await bench(
    ctx,
    () => '',
    (dir) => put(join(dir, 'out-of-scope.txt'), 'mock'),
  )
  const t = await f.wait(await f.api.start(f.choice))
  assert.equal(t.status, 'blocked')
  assert.equal(t.attempts.length, 1)
  assert.match(t.attempts[0].reason!, /范围外/)
  assert.throws(() => f.runner.continue(t.id, '继续'), /范围/)
})
test('手动检查可离线执行，重新检查不消耗模型额度', async (ctx) => {
  const f = await bench(ctx, () => '')
  f.runner.engine.login = 'signed-out'
  const t = await f.wait(await f.api.start({ ...f.choice, manual: true }))
  assert.equal(t.status, 'review')
  assert.equal(t.journey!.limit, 0)
  assert.equal(f.prompts.length, 0)
  f.runner.continue(t.id, '', undefined, true)
  const newer = await f.wait(t.id)
  assert.equal(newer.status, 'review')
  assert.equal(newer.attempts.length, 2)
  assert.equal(f.prompts.length, 0)
})
