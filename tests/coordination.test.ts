import { createServer } from 'node:http'
import { once } from 'node:events'
import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { mkdtempSync, readFileSync, writeFileSync, existsSync, appendFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { Store } from '../src/desktop/store'
import { Library } from '../src/desktop/library'
import { Projects } from '../src/desktop/projects'
import { digest, ensure } from '../src/desktop/files'
import { Runner } from '../src/desktop/runner'
import { Portfolio } from '../src/desktop/portfolio'
import { parseUsage, memberMismatch, createParent, prepareAttempt, newAnswer } from '../src/desktop/meetings'
import {
  routeTopic,
  channels,
  type SendTopic,
  type GroupChoice,
  type Answer,
  type ReviewIssue,
} from '../src/shared/coordination'
import type { Provider } from '../src/shared/workspace'
import { type Task, type Input } from '../src/shared/model'
import { checkGroup, checkScope, changeAllowed, problemReport } from '../src/desktop/group-plan'
import { viewFiles } from '../src/desktop/journey-preview'
import { sideFailure, combinedIssue, type BoardPage } from '../src/desktop/group-run'
import {
  apiPrefix,
  routePath,
  serviceFile,
  observeNumber,
  responseRule,
  startLocalService,
} from '../src/desktop/local-service'
import { Station, checkStationReceipt, makeWorkflow } from '../src/desktop/station'
import { sceneExchange } from '../src/desktop/scene-bridge'
import { type ToolResult, ueSteps } from '../src/shared/station'

const temp = () => mkdtempSync(join(ensure(resolve('verification')), 'coop-unit-'))
const json = (file: string, x: unknown) => writeFileSync(file, JSON.stringify(x))
const id = () => randomUUID()
function base(ctx: TestContext, page?: BoardPage) {
  const root = temp()
  const db = new Store(join(root, 'test.sqlite'))
  const lib = new Library(db, ensure(join(root, 'workspace')), resolve('resources'))
  const projects = new Projects(db, lib)
  const frontPath = ensure(join(root, 'web')),
    backPath = ensure(join(root, 'api'))
  writeFileSync(join(frontPath, 'index.html'), '<h1>示例</h1>')
  ensure(join(backPath, 'src'))
  writeFileSync(
    join(backPath, 'src/server.mjs'),
    readFileSync('tests/fixture/coordination/server.mjs.fixture'),
  )
  const front = projects.add(frontPath),
    back = projects.add(backPath)
  const engine = {
    node: process.execPath,
    codex: 'mock.exe',
    version: 'test only',
    login: 'signed-in' as const,
    issue: '',
  }
  const r = new Runner(
    db,
    lib,
    projects,
    engine,
    () => {},
    async () => {
      throw Error('not used')
    },
    undefined,
    { home: root, source: lib.source, isolated: true, appData: root },
  )
  for (const p of channels) {
    r.providers.connections[p].ready = true
    r.providers.connections[p].verifiedAt = Date.now()
  }
  const requests: { id: Provider; mode: string; dir: string; prompt: string }[] = []
  const mock = (impl: (p: Provider, q: string, cwd: string, signal: AbortSignal) => Promise<string>) => {
    r.providers.perform = async (p, m, q, dir, _opts, _log, _run, signal) => {
      requests.push({ id: p, mode: m, dir, prompt: q })
      return impl(p, q, dir, signal)
    }
  }
  mock(async (p) => (p === 'deepseek' ? '豆包在岗' : '模拟成员回复'))
  const service = new Portfolio(r, () => {}, page || fakePage())
  service.link({ projectId: front.id, backendId: back.id, title: '双工程测试' })
  const input: Input = {
    projectId: front.id,
    request: '请完善设备示例',
    role: 'frontend',
    mode: 'develop',
    provider: 'codex',
    acceptance: ['保留筛选'],
    resourceIds: [],
  }
  const choice = async (manual = false) => {
    const plan = await service.plan(input)
    const c: GroupChoice = {
      token: plan.token,
      criteria: plan.criteria,
      contract: '只读查询测试',
      ui: '界面完整',
      steps: '看到 示例',
      path: '/',
      prefix: '/api',
      service: 'src/server.mjs',
      root: '.',
      frontend: 'index.html',
      backend: 'src',
      reviewers: manual ? [] : ['codex'],
      required: manual ? [] : ['codex'],
      manual,
      writeApi: false,
      parallel: false,
      budget: 9,
      minutes: 4,
      writers: { frontend: 'codex', backend: 'codex' },
      testBack: false,
      testFront: false,
      wide: false,
      approved: true,
      allowRepair: !manual,
    }
    return c
  }
  const send = (actors: Provider[], patch: Partial<SendTopic> = {}): SendTopic => ({
    projectId: front.id,
    nonce: id(),
    text: '独立看一下',
    minutes: 2,
    budget: 6,
    selected: actors,
    recipients: actors.map((provider) => ({ provider, materialIds: [], context: '', role: 'qa' })),
    ...patch,
  })
  const wait = async (key: string) => {
    await r.live.get(key)?.promise
    return db.task(key)
  }
  ctx.after(async () => {
    await r.shutdown()
    db.close()
  })
  return {
    r,
    lib,
    db,
    root,
    front,
    back,
    input,
    service,
    room: service.meetings,
    requests,
    wait,
    choice,
    mock,
    send,
  }
}
function fakePage(outcome: (index: number) => string = () => '', http = 200): BoardPage {
  let round = 0
  return async (t, a, _signal, bridge, _size, file) => {
    const hash = await viewFiles(t)
    a.previewHash = hash.hash
    const path = join(a.dir, file)
    writeFileSync(path, '模拟截图，仅用于单元测试')
    bridge.traces.push({ method: 'GET', path: '/api/devices', status: http, duration: 12 })
    const fail = outcome(++round)
    return {
      kind: 'page',
      name: '测试通道',
      status: fail ? 'fail' : 'pass',
      detail: fail || 'mock',
      image: path,
    }
  }
}
const mockWork = async (_p: Provider, prompt: string, cwd: string) => {
  if (prompt.includes('独立') && prompt.includes('issues'))
    return JSON.stringify({ summary: '模拟核对完成', issues: [] })
  if (existsSync(join(cwd, 'src/server.mjs'))) appendFileSync(join(cwd, 'src/server.mjs'), '\n// 修改示例\n')
  else appendFileSync(join(cwd, 'index.html'), '<p>修改示例</p>')
  return '模拟实现结束'
}

test('路由只处理开头点名，引用冲突、无效姓名和空名单不会群发', () => {
  assert.deepEqual(routeTopic('给 hello@example.org 回答', ['codex', 'local']).dest, ['codex', 'local'])
  assert.deepEqual(routeTopic('`@DeepSeek` 是谁', ['codex']).dest, ['codex'])
  assert.deepEqual(routeTopic('＠DeepSeek，确认', ['codex']).dest, ['deepseek'])
  assert.equal(routeTopic('@反重力', []).greeting, true)
  assert.throws(() => routeTopic('@陌生人 试试', ['codex']))
  assert.throws(() => routeTopic('继续', ['local'], 'codex', 'antigravity'))
  assert.throws(() => routeTopic('问题', []))
  assert.throws(() => routeTopic('@Codex @Deepseek 问题', ['codex']))
  assert.deepEqual(routeTopic('问题', ['codex', 'codex']).dest, ['codex'])
  assert.deepEqual(routeTopic('追问', ['local'], 'codex', 'codex').dest, ['codex'])
})
test('一个客户端依次承担不同岗位，失败暂停，续接只处理未完成岗位', async (ctx) => {
  const f = base(ctx)
  let i = 0
  f.mock(async (_name, prompt, cwd) => {
    assert.notEqual(cwd, f.front.path)
    i++
    if (i === 2) throw Error('模拟设计端离线')
    if (i > 1) assert.match(prompt, /目标完成/)
    if (i === 4) assert.match(prompt, /蓝色列表/)
    return i === 1 ? '目标完成' : i === 3 ? '蓝色列表' : '核对表格筛选'
  })
  const input = {
    nonce: id(),
    approved: true as const,
    projectId: f.front.id,
    text: '列出表格筛选验收步骤',
    provider: 'codex' as const,
    minutes: 2,
    stages: (['product', 'ui', 'qa'] as const).map((role) => ({ role, assets: [] })),
  }
  await assert.rejects(f.room.relay({ ...input, stages: [input.stages[0], input.stages[0]] }), /不同岗位/)
  const taskId = await f.room.relay(input)
  await assert.rejects(f.room.relay(input), /已提交/)
  const paused = await f.wait(taskId)
  assert.equal(paused.status, 'blocked')
  assert.equal(i, 2)
  assert.equal(paused.room?.relay?.cursor, 1)
  assert.equal(paused.room?.rounds[0].calls.at(-1)?.start, undefined)
  const next = {
    id: taskId,
    nonce: id(),
    retryConfirmed: true as const,
    revision: paused.updated,
    approved: true as const,
  }
  await assert.rejects(f.room.relay({ ...next, revision: 0 }), /接力状态有变化/)
  assert.equal(await f.room.relay(next), taskId)
  const done = await f.wait(taskId)
  assert.equal(i, 4)
  assert.equal(done.room?.relay?.completed.length, 3)
  assert.equal(done.status, 'replied')
  assert.ok(f.requests.every((v) => v.mode === 'analyze' && v.id === 'codex'))
  await assert.rejects(f.room.relay({ ...next, nonce: id(), revision: done.updated }), /接力状态有变化/)
  await assert.rejects(f.room.send(f.send(['codex'], { id: taskId })), /岗位接力/)
})
test('三人乱序、失败保留和身份错位，点名第四人其他零请求，恢复旧名单', async (ctx) => {
  const f = base(ctx)
  f.mock(async (p) => {
    await delay({ codex: 90, antigravity: 45, deepseek: 10, local: 1 }[p])
    if (p === 'antigravity') throw Error('模拟服务断线')
    return p === 'deepseek' ? '豆包：豆包在岗' : '模拟回复'
  })
  const selection: Provider[] = ['codex', 'antigravity', 'deepseek']
  const x = f.send(selection),
    key = await f.room.send(x)
  await assert.rejects(f.room.send(x), /已提交/)
  const t = await f.wait(key)
  assert.equal(t.status, 'blocked')
  const first = t.room!.rounds[0].calls
  assert.equal(first.find((c) => c.arrival === 1)?.provider, 'deepseek')
  assert.match(first.find((c) => c.provider === 'deepseek')!.identity!, /豆包/)
  assert.equal(first.find((c) => c.provider === 'codex')?.state, 'done')
  assert.equal(first.find((c) => c.provider === 'antigravity')?.state, 'failed')
  const target = f.send(['local'], { id: key, selected: selection, text: '@本地模型' })
  const next = await f.wait(await f.room.send(target))
  assert.equal(f.requests.length, 4)
  assert.equal(f.requests.at(-1)?.id, 'local')
  assert.deepEqual(next.room!.rounds[1].selected, selection)
  assert.equal(next.room!.rounds[1].calls.length, 1)
  assert.ok(f.requests.every((x) => x.mode === 'analyze' && x.dir !== f.front.path))
  assert.equal(new Set(f.requests.map((x) => x.dir)).size, 4)
  const follow = await f.wait(await f.room.send(f.send(['codex'], { id: key, replyTo: first[0].id })))
  assert.equal(follow.room!.rounds[2].calls[0].provider, 'codex')
  f.room.decide(key, { id: first[0].id, note: '采纳复核意见', action: 'adopt', time: 0 })
  assert.equal(f.db.task(key).room!.decisions.length, 1)
  await assert.rejects(f.room.send(f.send(['codex'], { id: key, budget: 5 })), /上限/)
})
test('资料按人隔离，取消一位不影响同轮其他成员，不消耗额外重试', async (ctx) => {
  const f = base(ctx)
  f.mock(async (p, _q, _dir, s) => {
    await delay(p === 'codex' ? 500 : 25, undefined, { signal: s })
    return '完成'
  })
  const x = f.send(['codex', 'deepseek'])
  x.recipients[0].context = '甲的独立资料'
  const key = await f.room.send(x)
  await delay(10)
  f.room.stop(key, f.db.task(key).room!.rounds[0].calls[0].id)
  const t = await f.wait(key)
  assert.equal(t.room!.rounds[0].calls[0].state, 'cancelled')
  assert.equal(t.room!.rounds[0].calls[1].state, 'done')
  assert(!f.requests.find((v) => v.id === 'deepseek')!.prompt.includes('甲的独立资料'))
  assert.equal(f.requests.length, 2)
  f.r.providers.connections.deepseek.verifiedAt = undefined
  await assert.rejects(f.room.send(f.send(['deepseek'])), /测试连接/)
})
test('原始返回和实际用量独立，未知不填 0，缓存不重复计费', (ctx) => {
  const f = base(ctx)
  const a = newAnswer(f.r, 'codex', 'qa', '核对', [])
  a.start = 123
  parseUsage(a, '{"type":"item.completed","usage":{"input_tokens":333}}')
  assert.equal(a.inputTokens, undefined)
  f.room.record(a)
  parseUsage(
    a,
    '{"type":"turn.completed","model":"real-name","usage":{"input_tokens":24,"cached_input_tokens":20,"output_tokens":6}}',
  )
  f.room.record(a)
  const other: Answer = { ...a, id: id(), inputTokens: undefined }
  f.room.record(other)
  const u = f.room.setup(f.front.id).usages.find((x) => x.id === 'codex')!
  assert.deepEqual([u.requests, u.reported, u.tokens, u.unknown], [2, 1, 30, 1])
  assert.equal(memberMismatch('codex', 'Codex 在岗'), undefined)
  f.room.quota({ provider: 'local', label: '应用积分', value: '10 积分' })
  assert.equal(f.room.setup(f.front.id).members.find((x) => x.id === 'local')!.quota?.label, '应用积分')
})
test('拒绝嵌套工程、目录穿越、外部入口、任意启动脚本与测试基准改动', (ctx) => {
  const f = base(ctx)
  const child = f.r.projects.add(ensure(join(f.front.path, 'child')))
  assert.throws(() => checkGroup(f.r, { title: '关联', projectId: f.front.id, backendId: child.id }))
  for (const p of [
    '../etc',
    'node_modules',
    'src/../ss',
    'tests',
    'src/secret.key',
    'src/.ssh',
    '../.git',
    'server;cmd',
  ])
    assert.throws(() => checkScope(p, 'backend'))
  for (const p of ['/.hidden?a', '../api', 'http://remote', '//external', '/api?q=1'])
    assert.throws(() => apiPrefix(p))
  for (const p of ['//a', '/../x', '/a#%5c', 'http://remote']) assert.throws(() => routePath(p))
  assert.throws(() => serviceFile(f.back, '../other.js'))
  assert.throws(() => changeAllowed(['src/a.test.ts'], ['src'], []))
  assert.throws(() => changeAllowed(['src/a.js'], ['src'], ['src/a.js']))
  assert.equal(routePath('/#/devices'), '/#/devices')
})
test('协作计划固定版本与脚本，重复确认不会二次写入', async (ctx) => {
  const f = base(ctx)
  const choice = await f.choice(true)
  writeFileSync(join(f.back.path, 'temporary.md'), '外部改动')
  await assert.rejects(f.service.start(choice), /变化/)
  const latest = await f.choice(true)
  const first = f.service.start(latest)
  await assert.rejects(f.service.start(latest), /重复/)
  const key = await first
  assert.equal(await f.service.start(latest), key)
  const t = await f.wait(key)
  assert.equal(t.status, 'review')
  assert.equal(f.requests.length, 0)
  await assert.rejects(
    f.service.judge({ id: key, revision: 1, accept: true, note: '说明', items: [0] }),
    /预览/,
  )
  await f.service.preview(key, async (_project, _bundle, bridge) => bridge.stop())
  await f.service.judge({ id: key, revision: 1, accept: true, note: '本机检查', items: [0] })
  assert.equal(f.db.task(key).status, 'accepted')
  appendFileSync(join(f.back.path, 'src/server.mjs'), '// 外部更改')
  assert.ok((await f.service.verify(key, 2)).length)
  assert.equal(f.db.task(key).status, 'blocked')
})
test('仅把明确页面失败交回前端，后端不重复开发，复核和联调重新执行', async (ctx) => {
  const f = base(
    ctx,
    fakePage((i) => (i === 1 ? '未找到 筛选结果' : '')),
  )
  f.mock(mockWork)
  const key = await f.service.start(await f.choice())
  const t = await f.wait(key)
  assert.equal(t.status, 'review', t.group!.waitFor)
  assert.equal(t.group!.repairs, 1)
  assert.deepEqual(t.group!.calls.filter((x) => x.role === 'backend').length, 1)
  assert.equal(t.group!.calls.filter((x) => x.role === 'frontend').length, 2)
  assert.equal(t.group!.calls.filter((x) => x.role === 'qa').length, 2)
  assert.ok(f.requests.filter((x) => x.mode === 'analyze').every((x) => !x.dir.startsWith(f.root)))
  assert.ok(f.requests.at(-2)!.prompt.includes('未找到 筛选结果'))
})
test('服务端测试不通过只退回后端，复核不能用多数票决定结果', async (ctx) => {
  const f = base(ctx)
  f.mock(mockWork)
  json(join(f.back.path, 'package.json'), { scripts: { test: 'node api-test.mjs' } })
  writeFileSync(
    join(f.back.path, 'api-test.mjs'),
    "import {readFileSync} from 'node:fs';if(readFileSync('src/server.mjs','utf8').split('修改示例').length<3)process.exit(1)",
  )
  const q = await f.choice()
  const task = await f.wait(await f.service.start({ ...q, testBack: true }))
  assert.equal(task.status, 'review', task.group?.waitFor)
  assert.deepEqual(task.group!.calls.filter((x) => x.role === 'backend').length, 2)
  assert.deepEqual(task.group!.calls.filter((x) => x.role === 'frontend').length, 1)
  const failures: Task['attempts'][number]['checks'] = [
    { kind: 'page', detail: 'failed', name: '前端 · 页面', status: 'fail' },
    { kind: 'script', name: '后端 · 接口', detail: 'failed', status: 'fail' },
  ]
  assert.equal(sideFailure(failures), undefined)
})
test('独立复核合并同一问题，缺失结论、证据和重复失败时不能验收', async (ctx) => {
  const f = base(
    ctx,
    fakePage(() => '找不到列表'),
  )
  f.mock(mockWork)
  const t = await f.wait(await f.service.start(await f.choice()))
  assert.equal(t.status, 'blocked')
  assert.equal(t.group!.repairs, 1)
  assert.match(t.group!.waitFor!, /相同/)
  const list: ReviewIssue[] = []
  const sample = {
    location: 'app.jsx',
    steps: '翻页',
    expected: '有数据',
    actual: '空',
    regression: '检查页码',
  }
  for (const actor of ['deepseek', 'codex'] as const)
    combinedIssue(list, problemReport(JSON.stringify({ summary: '问题', issues: [sample] }), actor)[0])
  assert.equal(list.length, 1)
  assert.equal(list[0].author, 'deepseek、codex')
  assert.throws(() => problemReport('通过', 'codex'))
})
test('不同失败合计最多两次自动修复，禁止跨任务扩张上限', async (ctx) => {
  const f = base(
    ctx,
    fakePage((i) => '失败条件' + i),
  )
  f.mock(mockWork)
  const t = await f.wait(await f.service.start(await f.choice()))
  assert.equal(t.status, 'blocked')
  assert.equal(t.group!.repairs, 2)
  assert.equal(t.attempts.length, 3)
  assert.match(t.group!.waitFor!, /已用完/)
})
test('暂停阻止写入，重启不盲目补发，原任务需手动对账', async (ctx) => {
  const f = base(ctx)
  f.mock(async (_p, _text, _cwd, s) => {
    await delay(1300, undefined, { signal: s })
    return '结束'
  })
  const plan = await f.choice()
  const key = await f.service.start(plan)
  await delay(70)
  f.r.pause(key)
  const task = await f.wait(key)
  assert.equal(task.status, 'paused')
  assert.equal(task.group!.repairs, 0)
  const crashed = createParent(f.r, f.front, f.input)
  const a = prepareAttempt(crashed, '模拟中断')
  a.status = crashed.status = 'running'
  crashed.room = {
    minutes: 1,
    budget: 4,
    decisions: [],
    rounds: [
      {
        seq: 1,
        id: id(),
        selected: ['codex'],
        text: '示例',
        created: 0,
        destination: 'codex',
        calls: [{ ...newAnswer(f.r, 'codex', 'qa', '未确认', []), state: 'working' }],
      },
    ],
  }
  f.db.saveTask(crashed)
  const previous = f.requests.length
  f.db.recover()
  const restored = f.db.task(crashed.id)
  assert.equal(restored.status, 'interrupted')
  assert.equal(restored.room?.rounds[0].calls[0].state, 'unknown')
  await f.service.reconcile(crashed.id, '已核对未执行')
  assert.equal(f.requests.length, previous)
})
test('工具投递必须核对来源、文件和版本。缺失软件不隐式安装', async (ctx) => {
  const f = base(ctx)
  const s = new Station(
    f.r,
    f.root,
    () => {},
    () => false,
  )
  const key = await s.run({ kind: 'file', content: '受控任务', approved: true })
  const row = s.get(key)
  assert.equal(row.state, 'sent')
  await assert.rejects(s.refresh(key), /收到/)
  const receipt = {
    id: key,
    requestHash: row.link,
    kind: row.kind,
    status: 'completed',
    file: 'result.json',
    sha256: 'wrong',
  }
  assert.throws(() => checkStationReceipt(row, { ...receipt, id: id() }))
  assert.throws(() => checkStationReceipt(row, { ...receipt, file: '../other.json' }))
  writeFileSync(join(row.folder, 'result.json'), '{}')
  assert.throws(() => checkStationReceipt(row, receipt))
  json(join(row.folder, 'receipt.json'), { ...receipt, sha256: digest('{}') })
  assert.equal((await s.refresh(key)).state, 'verified')
  writeFileSync(join(row.folder, 'result.json'), '{"modified":true}')
  assert.equal((await s.refresh(key)).state, 'error')
  const check = await s.run({ kind: 'sketch', approved: true, content: '' })
  assert.equal(s.get(check).state, 'sent')
  assert.match(readFileSync(join(s.get(check).folder, 'verify-box.rb'), 'utf8'), /save_copy/)
  assert.throws(() =>
    checkStationReceipt(s.get(check), {
      id: check,
      kind: 'sketch',
      requestHash: s.get(check).link,
      status: 'completed',
      dimensions: [10, 60, 20],
      file: 'sample.skp',
      units: 'mm',
      reopened: true,
    }),
  )
  const workflow = makeWorkflow('样本', 'test.safetensors', 'X')
  assert.equal(workflow['4'].inputs.width, 512)
  assert.equal(workflow['7'].inputs.filename_prefix, 'ADW_X')
})
test('UE 模拟传输：忽略错误分组、过期、重复和乱序消息，回执不冒充实机结果', async (ctx) => {
  const f = base(ctx),
    s = new Station(
      f.r,
      f.root,
      () => {},
      () => false,
    )
  const key = await s.run({ kind: 'ue', approved: true, content: '本机模拟定位', group: 'East' })
  const row: ToolResult = s.get(key)
  const test = { id: key, port: 19455, device: 'D11', approved: true, timeoutMs: 1200 }
  const result = await sceneExchange(row, test, () => {
    const stub = {
      send: (raw: string) => {
        const data = JSON.parse(raw).data
        for (const [event, patch] of [
          ['executed', {}],
          ['received', { group: 'West' }],
          ['received', { requestId: 'expired' }],
          ['received', {}],
          ['received', {}],
          ['executed', {}],
        ] as const) {
          stub.onmessage?.({
            data: JSON.stringify({
              event: 'adw.scene.' + event,
              data: { ...data, ...patch, ok: true, simulated: true },
            }),
          })
        }
      },
      onmessage: null as ((e: { data: string }) => void) | null,
      onopen: null as (() => void) | null,
      onerror: null,
      onclose: null,
      close: () => {},
    }
    setImmediate(() => stub.onopen?.())
    return stub as unknown as WebSocket
  })
  assert.equal(result.events, 2)
  assert.equal(result.simulated, true)
  assert.equal(result.hash, digest(readFileSync(join(row.folder, 'scene-' + result.key + '.json'))))
  assert.equal(s.get(key).state, 'sent')
  const fresh = s.device({
    id: key,
    items: ueSteps.map((step) => ({ step, result: 'pending', note: '' })),
    machine: '仅模拟',
  })
  assert.match(fresh.detail, /0\/10/)
  assert.throws(() => sceneExchange(row, { ...test, port: 1 }))
})

test('用户先安装再连接，单击查找不会启动程序，旧路径失效后允许换版本', async (ctx) => {
  const f = base(ctx)
  const station = new Station(
    f.r,
    f.root,
    () => {},
    () => false,
  )
  const fake = ensure(join(f.root, '安装目录'))
  const app = join(fake, 'SketchUp.exe')
  await assert.rejects(station.pick('sketch', app), /程序名或目录/)
  writeFileSync(app, '占位，仅检测路径，不能执行')
  const path = await station.pick('sketch', app)
  assert.equal(path.connected, true)
  assert.equal(path.file, app)
  assert.equal(path.running, false)
  assert.equal(station.status().history.length, 0)
  assert.equal((await station.connect('sketch')).connected, true)
  assert.equal((await station.connect('comfy', 65531)).connected, false)
  await assert.rejects(station.connect('comfy', 100), /范围|数值|整数|设置|请/)
  assert.throws(() => station.stop(), /仅能关闭/)
  const second = new Station(
    f.r,
    f.root,
    () => {},
    () => false,
  )
  assert.equal(second.info('sketch').connected, false)
  assert.equal((await second.connect('sketch')).file, app)
  station.close()
  second.close()
})
test('接口数值只核对首个匹配查询，避免把告警条数当成设备数', () => {
  const rule = responseRule('GET /api/devices?page=1&order=asc result.total = 13', '/api')!
  assert.equal(rule.matches('/api/devices?order=asc&page=1'), true)
  assert.equal(rule.matches('/api/devices?order=asc&page=2'), false)
  assert.equal(rule.matches('/api/devices'), false)
  assert.equal(observeNumber(rule, { result: { total: 13 } }).matches, true)
  assert.equal(observeNumber(rule, { result: { total: 17 } }).matches, false)
  assert.equal(observeNumber(rule, { result: { total: '13' } }).actual, null)
  assert.equal(observeNumber(rule, { result: { wrong: 13 } }).actual, null)
  for (const s of [
    'GET /admin total = 13',
    'GET /api/key?token=user num = 1',
    'POST /api/devices total = 13',
    'GET /api/health ok = 1',
  ])
    assert.throws(() => responseRule(s, '/api'))
})
test('Orca 同工程的未结单跟进防止重复开发，保留零模型联调入口', async (ctx) => {
  const f = base(ctx)
  const draft = await f.choice()
  const k = id()
  f.db.set('summary', k, {
    id: k,
    title: '另一个执行者',
    projectId: f.back.id,
    status: 'tracking',
    provider: 'codex',
    tracked: true,
    orcaKey: 'external-1',
  })
  await assert.rejects(f.service.start(draft), /Orca/)
  assert.equal(f.requests.length, 0)
  const t = await f.wait(await f.service.start(await f.choice(true)))
  assert.equal(t.status, 'review')
  assert.equal(f.db.summaries().find((x) => x.id === t.id)?.localChecksOnly, true)
  assert.equal(f.requests.length, 0)
})
test('新增回归条件保留原始步骤，联调刷新后仍需人工预览并核验真实 UE', async (ctx) => {
  const f = base(ctx)
  const choice = await f.choice(true)
  const t = await f.wait(await f.service.start({ ...choice, deviceRequired: true }))
  const key = t.id
  assert.equal(t.status, 'review')
  f.service.regression({ id: key, revision: 1, steps: '看到 联调通过' })
  assert.equal(f.db.task(key).status, 'blocked')
  assert.equal(f.db.task(key).group?.choice.steps, choice.steps)
  await assert.rejects(
    f.service.judge({ id: key, revision: 1, accept: true, note: '不能复用', items: [0] }),
    /状态|版本/,
  )
  await f.service.recheck({ id: key, revision: 2, note: '', target: 'verify' })
  const next = await f.wait(key)
  assert.equal(next.status, 'review')
  assert.equal(next.attempts.length, 2)
  await f.service.preview(key, async (_, __, bridge) => bridge.stop())
  await assert.rejects(
    f.service.judge({ id: key, revision: 3, accept: true, note: '仅网页通过', items: [0] }),
    /UE/,
  )
  assert.equal(f.db.task(key).status, 'review')
  assert.equal(f.requests.length, 0)
  const fingerprint = next.group!.entryFiles!.find((item) => item.name.startsWith('补充用例'))!
  writeFileSync(join(t.dir, fingerprint.name), '擅自变更')
  assert.match((await f.service.verify(key)).join(''), /交接条件/)
  assert.equal(f.db.task(key).status, 'blocked')
})

test('受控联调只转发一次未知写入，拒绝并发、断线重试和未批准的删除', async (ctx) => {
  const f = base(ctx)
  const choice = await f.choice(true)
  const server = join(f.back.path, 'src/server.mjs')
  writeFileSync(
    server,
    [
      "import {createServer} from 'node:http'",
      'let count=0,key=false',
      'createServer((req,res)=>{',
      " if(req.url==='/api/health'){res.end(JSON.stringify({test:true,adwServiceId:process.env.ADW_SERVICE_ID}));return}",
      " if(req.method==='DELETE'){count++;key=!!req.headers['idempotency-key'];setTimeout(()=>res.destroy(),200);return}",
      ' res.end(JSON.stringify({count,key}))',
      "}).listen(Number(process.env.PORT),'127.0.0.1')",
    ].join('\n'),
  )
  for (const writeApi of [false, true]) {
    const bridge = await startLocalService(
      f.back,
      { ...choice, writeApi },
      process.execPath,
      AbortSignal.timeout(20000),
    )
    const http = createServer((req, res) => {
      req.headers['x-adw-preview'] = bridge.token
      void bridge.forward(req, res)
    })
    try {
      http.listen(0, '127.0.0.1')
      await once(http, 'listening')
      const address = http.address()
      assert.ok(address && typeof address === 'object')
      const url = 'http://127.0.0.1:' + address.port + '/api/devices/D11'
      const remove = async () => {
        const res = await fetch(url, { method: 'DELETE' })
        await res.text()
        return res.status
      }
      const results = await Promise.all([remove(), remove()])
      results.push(await remove())
      assert.deepEqual(results, Array(3).fill(writeApi ? 502 : 403))
      assert.deepEqual(await (await fetch(url)).json(), { count: writeApi ? 1 : 0, key: writeApi })
      if (writeApi) {
        assert.equal(bridge.traces.filter((t) => t.blocked === 'duplicate').length, 2)
        assert.equal(bridge.traces.filter((t) => t.blocked === 'uncertain').length, 1)
      }
    } finally {
      http.closeAllConnections()
      http.close()
      bridge.stop()
    }
  }
})

test('检查结束时尚未得到写入回执不得算作成功，不能自动补写', async (ctx) => {
  const original = fakePage()
  const f = base(ctx, async (...args) => {
    const result = await original(...args)
    args[3].traces.push({ method: 'DELETE', path: '/api/devices/D11', status: 0, duration: 0 })
    return result
  })
  f.mock(mockWork)
  const t = await f.wait(await f.service.start({ ...(await f.choice()), writeApi: true }))
  assert.equal(t.status, 'blocked')
  assert.equal(t.group?.traces.at(-1)?.blocked, 'uncertain')
  assert.equal(t.group?.repairs, 0)
  assert.equal(t.group?.owner, undefined)
})

test('固定机位交接保留结构、单位、相机和阶段，不拿同一份白模替代最终效果', async (ctx) => {
  const f = base(ctx),
    s = new Station(
      f.r,
      f.root,
      () => {},
      (_, general) => !!general,
    )
  const data = { kind: 'file' as const, approved: true, content: '示例，空白测试工程' }
  const shot = {
    stage: 'white' as const,
    source: '样本 A1',
    camera: '镜位一，0 50 90，对准原点，60度',
    units: 'mm' as const,
    projection: '透视' as const,
    material: '白',
    lighting: '顶光',
    structure: '测试几何体',
  }
  await assert.rejects(s.run({ ...data, view: { ...shot, camera: '' } }))
  const first = await s.run({ ...data, view: shot })
  const white = s.get(first)
  const receive = async (r: ToolResult, content: string, patch: object = {}) => {
    writeFileSync(join(r.folder, 'result.png'), content)
    json(join(r.folder, 'receipt.json'), {
      id: r.id,
      kind: r.kind,
      requestHash: r.link,
      status: 'completed',
      file: 'result.png',
      sha256: digest(content),
      projection: shot.projection,
      units: shot.units,
      camera: shot.camera,
      stage: r.view?.stage,
      ...patch,
    })
    return s.refresh(r.id)
  }
  await assert.rejects(receive(white, 'mock image bytes', { units: 'm' }), /单位/)
  assert.equal((await receive(white, 'mock image bytes')).state, 'verified')
  const follow = { ...shot, stage: 'final' as const, reference: first }
  await assert.rejects(s.run({ ...data, view: { ...follow, projection: '正交' } }), /白模/)
  const last = s.get(await s.run({ ...data, view: follow }))
  await assert.rejects(receive(last, 'mock image bytes'), /重复使用/)
  assert.equal((await receive(last, 'modified mock image')).state, 'verified')
  writeFileSync(join(white.folder, 'request.json'), '{}')
  await assert.rejects(s.refresh(last.id), /白模依据/)
})
test('出图队列串行、限制容量，取消未出队任务不会请求服务', async (ctx) => {
  const f = base(ctx)
  let count = 0,
    live = 0,
    peak = 0
  // This server intentionally fails each job to check that the queue continues.
  const server = createServer((req, res) => {
    const done = (data: object) => res.end(JSON.stringify(data))
    if (req.url === '/system_stats') done({ system: { comfyui_version: 'mock' }, devices: [] })
    else if (req.url === '/object_info/CheckpointLoaderSimple')
      done({ CheckpointLoaderSimple: { input: { required: { ckpt_name: [['demo.safetensors']] } } } })
    else if (req.url === '/prompt') {
      req.resume()
      count++
      live++
      peak = Math.max(live, peak)
      setTimeout(() => {
        live--
        done({ error: 'end of mock job' })
      }, 130)
    } else {
      res.statusCode = 404
      done({})
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const a = server.address()
  assert.ok(a && typeof a === 'object')
  const s = new Station(
    f.r,
    f.root,
    () => {},
    () => false,
  )
  const run = () =>
    s.run({ kind: 'comfy', content: '模拟队列', approved: true, model: 'demo.safetensors', port: a.port })
  try {
    assert.equal((await s.connect('comfy', a.port)).connected, true)
    const keys = await Promise.all([run(), run(), run(), run()])
    await assert.rejects(run(), /4 项/)
    await s.cancel(keys[2])
    assert.equal(s.get(keys[2]).state, 'cancelled')
    for (let i = 0; i < 150 && s.busy; i++) await delay(50)
    assert.equal(s.busy, false)
    assert.equal(count, 3)
    assert.equal(peak, 1)
    assert.deepEqual(
      keys.map((k) => s.get(k).state),
      ['error', 'error', 'cancelled', 'error'],
    )
  } finally {
    s.close()
    server.closeAllConnections()
    server.close()
  }
})
