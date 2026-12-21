import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve, join } from 'node:path'
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, existsSync, appendFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { Store } from '../src/desktop/store'
import { Projects } from '../src/desktop/projects'
import { Runner } from '../src/desktop/runner'
import { Library, finishBuiltinCopy } from '../src/desktop/library'
import { detectEngine, execute } from '../src/desktop/processes'
import { OtherEvents, validateSettings, agyArgs, dshArgs } from '../src/desktop/providers'
import { ensure } from '../src/desktop/files'
import { loopback, mcpSpec, discover } from '../src/desktop/local-http'
import { defaults, roles, type TicketInput } from '../src/shared/workspace'
import type { Input } from '../src/shared/model'
const root = mkdtempSync(join(ensure(resolve('verification')), 'phase-unit-'))
async function setup() {
  const parent = mkdtempSync(join(root, '新建-'))
  const db = new Store(join(parent, 'db.sqlite'))
  const lib = new Library(db, join(parent, '资料'), resolve('resources'))
  await lib.init()
  assert.deepEqual(lib.alerts, [])
  const runner = new Runner(
    db,
    lib,
    new Projects(db, lib),
    await detectEngine(resolve('tests/fixture/codex.js')),
    () => {},
    async () => {
      throw Error()
    },
  )
  const p = runner.factory.create({ name: '企业门户', type: 'html', parent })
  const input: Input = {
    projectId: p.id,
    request: '仅核对页面内容',
    acceptance: ['首页显示正确'],
    mode: 'develop',
    resourceIds: [],
  }
  const ticket: TicketInput = {
    code: 'FE-01',
    projectId: p.id,
    request: input.request,
    criteria: input.acceptance,
    role: 'frontend',
    title: '调整首页',
    source: 'local',
    link: '',
    depends: [],
  }
  const run = async (i = input) => {
    const id = runner.start(i)
    await runner.live.get(id)?.promise
    const task = db.task(id)
    assert.equal(task.status, 'review', task.attempts.at(-1)?.reason)
    await runner.verify(id, { accept: true, note: '模拟执行器测试，已核对网页文件。' })
    return db.task(id)
  }
  return { db, runner, p, parent, input, ticket, run, lib }
}
test('岗位索引 9 类，7 个资源类型；v0.1.0 未分类资料平滑保留', async () => {
  const { db, lib } = await setup()
  const old = db.resource('widgets-0.3.0')
  db.set('resource', old.id, { ...old, role: undefined, enabled: false })
  await lib.init()
  assert.equal(db.resource(old.id).path, old.path)
  assert.equal(db.resource(old.id).enabled, false)
  assert.equal(db.resource(old.id).role, 'frontend')
  for (const role of Object.values(roles)) {
    const path = join(lib.folder('roles'), role, '资源索引.md')
    const content = readFileSync(path, 'utf8')
    assert.equal((content.match(/^## /gm) || []).length, 7)
    for (const link of content.matchAll(/\]\(([^)]+)\)/g))
      assert.ok(existsSync(resolve(path, '..', decodeURIComponent(link[1]))))
  }
  lib.reclassify('theme-1.0.0', 'product')
  await lib.init()
  assert.equal(db.resource('theme-1.0.0').role, 'product')
  db.close()
})
test('项目工厂不覆盖原目录或写到资料根目录', async () => {
  const { db, runner, parent, lib } = await setup()
  assert.throws(() => runner.factory.create({ name: '企业门户', parent, type: 'vue' }))
  assert.throws(() => runner.factory.create({ name: '../outside', parent, type: 'react' }))
  assert.throws(() => runner.factory.create({ name: '业务项目', parent: lib.home, type: 'blank' }))
  const empty = runner.factory.create({ name: '独立空白工程', parent, type: 'blank' })
  assert.ok(readdirSync(empty.path).includes('AGENTS.md'))
  const p = runner.factory.create({ name: '可视化', parent, type: 'react' })
  appendFileSync(join(p.path, 'package.json'), ' ')
  await assert.rejects(() => runner.factory.install(p.id, process.execPath), /配置已有改动/)
  db.close()
})
test('项目知识隔离、版本锁定、重复修订冲突与文件完整性', async () => {
  const { runner, p, db, parent, input, run } = await setup()
  const other = runner.factory.create({ name: '其他项目', type: 'blank', parent })
  const n = runner.team.note({
    projectId: p.id,
    title: '统计口径',
    category: 'domain',
    body: '按自然月计算。',
  })
  const selected = { ...input, knowledgeIds: [n.id] }
  assert.throws(() => runner.start({ ...selected, projectId: other.id }), /不属于/)
  const task = await run(selected)
  const v2 = runner.team.note({ ...n, body: '按自然日计算。' })
  assert.equal(v2.rev, 2)
  assert.throws(() => runner.team.note(n), /更新/)
  assert.ok(readFileSync(join(task.attempts[0].dir, '执行提示词.md'), 'utf8').includes('按自然月计算。'))
  await runner.requireAccepted(task.id)
  runner.team.toggle(n.id, false)
  assert.throws(() => runner.start(selected), /已停用/)
  appendFileSync(n.path, '后改')
  await assert.rejects(() => runner.requireAccepted(task.id), /变化/)
  assert.equal(db.task(task.id).status, 'blocked')
  db.close()
})
test('收件箱拒绝命令、重复和循环任务；原始条件与岗位不可被静默删减', async () => {
  const { runner, db, lib, p, input, ticket } = await setup()
  const box = join(lib.folder('tickets'), '收件箱')
  const json = {
    schemaVersion: 1,
    code: ticket.code,
    request: ticket.request,
    role: ticket.role,
    criteria: ticket.criteria,
    title: ticket.title,
  }
  writeFileSync(join(box, '1.json'), JSON.stringify(json))
  writeFileSync(join(box, '2.json'), JSON.stringify({ ...json, code: 'SHELL', command: 'command' }))
  const report = runner.team.importTickets(p.id)
  assert.equal(report.added, 1)
  assert.equal(report.errors.length, 1)
  assert.equal(runner.team.importTickets(p.id).added, 0)
  assert.throws(() => runner.team.ticket(ticket), /重复/)
  const t = runner.team.tickets()[0]
  assert.throws(() => runner.start({ ...input, ticketId: t.id, role: 'qa' }), /岗位/)
  assert.throws(() => runner.start({ ...input, ticketId: t.id, acceptance: ['已编辑'] }), /验收条件/)
  runner.team.ticket({ ...ticket, code: 'UE-03', depends: ['UI-03'] })
  assert.throws(() => runner.team.ticket({ ...ticket, code: 'UI-03', depends: ['UE-03'] }), /循环/)
  assert.equal(db.summaries().length, 0)
  db.close()
})
test('前置任务验收后可接单，同单不可重复派发，回执不含项目路径、回复及凭据', async () => {
  const { db, runner, input, ticket, run } = await setup()
  const first = runner.team.ticket({ ...ticket, code: 'UI-01', role: 'ui' })
  const next = runner.team.ticket({ ...ticket, depends: ['UI-01'] })
  assert.throws(() => runner.start({ ...input, ticketId: next.id }), /前置/)
  await run({ ...input, role: 'ui', ticketId: first.id })
  const task = await run({ ...input, ticketId: next.id })
  assert.throws(() => runner.start({ ...input, ticketId: next.id }), /已有执行/)
  const path = runner.team.receipt(task).path
  const txt = readFileSync(path, 'utf8')
  const r = JSON.parse(txt)
  assert.equal(r.status, 'accepted')
  assert.equal(r.deployment, false)
  assert.equal(r.code, 'FE-01')
  assert.doesNotMatch(txt, /verification|prompt|reply|password|模拟测试/)
  assert.equal(db.summaries().length, 2)
  db.close()
})
test('交付门槛、版本防覆盖、真实 HTTP 切换与回滚、损坏包保持现网不变', async () => {
  const { runner, db, p, input, run } = await setup()
  const d = runner.delivery
  const file = join(p.path, 'site/index.html')
  const first = await run()
  const build = { id: first.id, folder: 'site' as const, notes: '本地测试', version: '1.0.0' }
  const initial = await d.build(build)
  const current = await d.publish(initial.id)
  assert.match(await (await fetch(current.url)).text(), /企业门户/)
  assert.equal((await fetch(current.url + 'package.json')).status, 404)
  assert.equal((await fetch(current.url, { method: 'POST' })).status, 404)
  await assert.rejects(() => d.build(build), /已归档/)
  writeFileSync(file, '<h1>第 2 版</h1>')
  await assert.rejects(() => d.build({ ...build, version: '1.0.1' }), /不一致/)
  const second = await run()
  const revision = await d.build({ ...build, id: second.id, version: '1.0.1' })
  const next = await d.publish(revision.id)
  assert.match(await (await fetch(next.url)).text(), /第 2 版/)
  const rollback = await d.publish(initial.id)
  assert.match(await (await fetch(rollback.url)).text(), /企业门户/)
  assert.equal(readFileSync(file, 'utf8'), '<h1>第 2 版</h1>', '回滚本机站点不改变第二版源码')
  appendFileSync(revision.zip, 'tamper')
  await assert.rejects(() => d.publish(revision.id), /变化/)
  assert.equal(d.previews()[0].releaseId, initial.id)
  assert.ok((await fetch(rollback.url)).ok)
  d.stop(p.id)
  assert.equal(d.previews().length, 0)
  const read = await run({ ...input, mode: 'analyze' })
  await assert.rejects(() => d.build({ ...build, id: read.id, version: '1.0.2' }), /已验收的开发任务/)
  d.close()
  db.close()
})
test('内置资料暂时被 Windows 占用时仅重试最终改名，禁止覆盖', async () => {
  const dir = mkdtempSync(join(ensure(resolve('verification')), 'stage-'))
  const target = join(dir, 'component')
  let count = 0
  await finishBuiltinCopy(dir, target, () => {
    if (++count === 1) throw Object.assign(Error('busy'), { code: 'EPERM' })
  })
  assert.equal(count, 2)
  await assert.rejects(
    finishBuiltinCopy(dir, target, () => {
      throw Object.assign(Error('unexpected'), { code: 'ENOENT' })
    }),
    /unexpected/,
  )
  writeFileSync(target, '保留已有内容')
  await assert.rejects(
    finishBuiltinCopy(dir, target, () => {
      throw Error('不应执行')
    }),
    /已存在/,
  )
  assert.equal(readFileSync(target, 'utf8'), '保留已有内容')
})
test('交付校验拦截敏感文件、非法版本和未验收的来源', async () => {
  const { runner, db, p, input, run } = await setup()
  const opts = { id: '', folder: 'site' as const, version: '1.0.0', notes: '' }
  const id = runner.start(input)
  await runner.live.get(id)?.promise
  await assert.rejects(() => runner.delivery.build({ ...opts, id }), /只能选择/)
  const task = await run()
  writeFileSync(join(p.path, 'site/.env'), 'placeholder')
  await assert.rejects(() => runner.delivery.build({ ...opts, id: task.id, version: '../' }))
  await assert.rejects(() => runner.delivery.build({ ...opts, id: task.id }), /敏感/)
  db.close()
})
test('DeepSeek、Antigravity 只保留正式事件，不记录私有推理和原始工具输出', () => {
  const output: string[] = []
  const d = new OtherEvents('deepseek', (e) => output.push(e)),
    a = new OtherEvents('antigravity', (e) => output.push(e))
  for (const s of [d, a])
    s.line(JSON.stringify({ event: 'thinking', type: 'thinking', text: 'private-message' }), false)
  d.line(JSON.stringify({ type: 'final', reason: { kind: 'completed' }, text: '过关' }), false)
  a.line(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: '已完成' } }), false)
  assert.equal(d.reply, '过关')
  assert.equal(a.reply, '已完成')
  assert.ok(d.completed && a.completed)
  assert.deepEqual(output, [])
  assert.ok(agyArgs('', 'analyze').includes('plan'))
  assert.ok(agyArgs('', 'develop').includes('--sandbox'))
  assert.ok(dshArgs(defaults, 'develop', 'file').includes('workspace-write'))
  assert.ok(dshArgs(defaults, 'analyze', 'file').includes('read-only'))
})
test('设置边界与本地 HTTP 保护', () => {
  assert.deepEqual(validateSettings({ ...defaults }), defaults)
  for (const point of [
    'https://online.test',
    'http://127.0.0.1.evil.com',
    'file:///Users',
    'http://a:b@localhost:7798/',
    'http://localhost?q=1',
  ])
    assert.throws(() => loopback(point))
  assert.throws(() => validateSettings({ ...defaults, minutes: 0 }))
  assert.throws(() => validateSettings({ ...defaults, deepseekModel: 'model --danger' }))
  assert.throws(() =>
    mcpSpec(
      JSON.stringify({ name: '试验', url: defaults.local, transport: 'streamable-http', command: 'cmd' }),
    ),
  )
})
test('本地兼容模型实测协议（模拟回复），只读且不跟随跳转', async () => {
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json')
    if (req.url === '/v1/models') res.end(JSON.stringify({ data: [{ id: 'deepseek-test' }] }))
    else if (req.url === '/v1/chat/completions')
      res.end(JSON.stringify({ choices: [{ message: { content: '模拟本地模型回答' } }] }))
    else {
      res.writeHead(302, { location: 'http://example.invalid/' })
      res.end()
    }
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const addr = server.address()
  assert.ok(addr && typeof addr === 'object')
  const { db, runner, input } = await setup()
  const backend = runner.providers
  const base = 'http://127.0.0.1:' + addr.port
  db.set('setting', 'options', { ...defaults, local: base + '/v1', localModel: 'deepseek-test' })
  try {
    assert.ok((await backend.detect('local')).ready)
    assert.throws(() => runner.start({ ...input, provider: 'local' }), /文字分析/)
    const id = runner.start({ ...input, provider: 'local', mode: 'analyze' })
    await runner.live.get(id)?.promise
    assert.equal(db.task(id).attempts[0].reply, '模拟本地模型回答')
    db.set('setting', 'options', { ...defaults, local: base })
    assert.match((await backend.detect('local')).info, /302/)
  } finally {
    db.close()
    server.close()
    server.closeAllConnections()
  }
})
test('本机 MCP 测试端完成握手、工具分页、会话关闭，未调用任何业务工具', async () => {
  const messages: string[] = []
  const server = createServer((req, res) => {
    if (req.method === 'DELETE') {
      messages.push('delete')
      res.writeHead(204)
      res.end()
      return
    }
    let raw = ''
    req.on('data', (d) => (raw += d))
    req.on('end', () => {
      const msg = JSON.parse(raw)
      messages.push(msg.method)
      if (!msg.id) {
        res.writeHead(202)
        res.end()
        return
      }
      const init = msg.method === 'initialize'
      if (!init) assert.equal(req.headers['mcp-session-id'], 'demo')
      res.setHeader('mcp-session-id', 'demo')
      res.setHeader('Content-Type', init ? 'application/json' : 'text/event-stream')
      const data = JSON.stringify({
        jsonrpc: '2.0',
        id: msg.id,
        result: init
          ? { protocolVersion: '2025-06-18' }
          : {
              tools: [{ name: msg.params.cursor ? 'second' : 'first' }],
              nextCursor: msg.params.cursor ? undefined : 'page2',
            },
      })
      res.end(init ? data : 'data: ' + data + '\n\n')
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const addr = server.address()
  assert.ok(addr && typeof addr === 'object')
  const data = {
    name: '清单测试',
    transport: 'streamable-http',
    url: 'http://127.0.0.1:' + addr.port + '/mcp',
  }
  try {
    const report = await discover(JSON.stringify(data))
    assert.equal(report.tools.length, 2)
    assert.deepEqual(messages, [
      'initialize',
      'notifications/initialized',
      'tools/list',
      'tools/list',
      'delete',
    ])
  } finally {
    server.close()
    server.closeAllConnections()
  }
})
test('可用的 CLI 不会把退出 0 且错误状态当为成功', async () => {
  const { runner, db } = await setup()
  const key = 'antigravity'
  // Parse official terminal events independently from the local client installation.
  const events = new OtherEvents(key, () => {})
  events.line(JSON.stringify({ event: 'result', result: { status: 'ERROR', error: 'denied' } }), false)
  assert.equal(events.completed, false)
  assert.equal(events.failure, 'denied')
  assert.ok(runner.providers.state.codex.ready)
  assert.equal(typeof execute, 'function')
  db.close()
})
