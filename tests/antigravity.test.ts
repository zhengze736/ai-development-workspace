import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, writeFileSync, mkdtempSync } from 'node:fs'
import { resolve, join } from 'node:path'
import {
  AntigravityEvents,
  agyArgs,
  draftLink,
  runAntigravity,
  type AgyReceipt,
} from '../src/desktop/antigravity'
import { type Execute, type ProcessResult } from '../src/desktop/processes'
import { ensure } from '../src/desktop/files'
import { Store } from '../src/desktop/store'
import { Library } from '../src/desktop/library'
import { Projects } from '../src/desktop/projects'
import { Runner } from '../src/desktop/runner'
const cwd = mkdtempSync(join(ensure(resolve('verification')), 'agy-check-'))
const sample = randomUUID()
const clean: ProcessResult = { code: 0, timeout: false, out: '', err: '' }
const init = {
  event: 'init',
  conversation_id: sample,
  init: { cwd, tools: [], permission_mode: 'request-review' },
}
const user = {
  event: 'step_update',
  step_update: { conversation_id: sample, step_type: 'user_input', step_index: 0, state: 'DONE' },
}
const response = (text: string, state = 'DONE') => ({
  event: 'step_update',
  step_update: {
    conversation_id: sample,
    step_type: 'agent_response',
    step_index: 2,
    state,
    text_delta: text,
  },
})
const finish = (text: string) => ({
  event: 'result',
  result: { conversation_id: sample, status: 'SUCCESS', response: text },
})
const encode = (v: unknown) => JSON.stringify(v)
const run = async (
  events: unknown[],
  options: { result?: ProcessResult; diagnostic?: string; previous?: string } = {},
) => {
  const receipt: AgyReceipt = {},
    entries: string[] = []
  let temp = '',
    flags: string[] = []
  const request = runAntigravity({
    file: 'agy.exe',
    cwd,
    mode: 'analyze',
    message: '你好',
    timeout: 1800,
    signal: new AbortController().signal,
    log: (t) => entries.push(t),
    model: '',
    tracking: { previous: options.previous, progress: (t) => Object.assign(receipt, t) },
    run: async (spec) => {
      flags = spec.args
      temp = flags[flags.indexOf('--log-file') + 1]
      assert.equal(JSON.parse(spec.input!).message.content, '你好')
      if (options.diagnostic) writeFileSync(temp, options.diagnostic)
      for (const e of events) spec.onLine?.(encode(e), false)
      return options.result || clean
    },
  })
  try {
    const reply = await request
    return { receipt, reply, entries, flags }
  } finally {
    if (temp) assert.equal(existsSync(temp), false)
  }
}
test('反重力按官方事件记录本机编号、终态和续聊参数，跳过推理及原始工具输出', async () => {
  const a = await run(
    [
      init,
      user,
      { event: 'step_update', step_update: { step_type: 'thinking', text_delta: 'SENSITIVE' } },
      response('你好'),
      finish('你好'),
    ],
    { previous: sample, diagnostic: 'I1216 … LOCATION_NOT_ELIGIBLE' },
  )
  assert.deepEqual(a.receipt, { id: sample, sent: true, verified: true })
  assert.equal(a.reply, '你好')
  assert.equal(a.flags[a.flags.indexOf('--conversation') + 1], sample)
  assert.ok(!a.flags.includes('--disable-slash-commands'))
  assert.ok(a.flags.includes('--sandbox') && a.flags.includes('plan'))
  assert.ok(!a.flags.includes('--dangerously-skip-permissions'))
  assert.doesNotMatch(JSON.stringify(a.entries), /SENSITIVE|LOCATION/)
  assert.throws(() => agyArgs('', 'develop', 'x --continue'))
})
test('反重力有完成确认才可以使用已结束的回答分段，不把半条消息当成成功', async () => {
  const a = await run([init, user, response('第一', 'ACTIVE'), response('段'), finish('')])
  assert.equal(a.reply, '第一段')
  await assert.rejects(run([init, user, response('仅有文字')]), /完成确认/)
  await assert.rejects(run([init, user, response('半句', 'ACTIVE'), finish('')]), /答复|完成/)
  await assert.rejects(run([init, finish('回复')], { result: { ...clean, code: 3 } }), /提前退出/)
  await assert.rejects(run([init], { result: { ...clean, timeout: true } }), /等待上限/)
})
test('反重力识别本次截图的连接中断和工具授权拒绝，并保留编号，不输出诊断原文', async () => {
  const diagnostic =
    'E1216 15:40:08.985785 client.go:148] Post "sensitive-url": unexpected EOF\nI1216 15:40:33.117098 printmode.go:238] Print mode: soft-denying tool confirmation "Bash" at step 2\nW1216 15:39:48 LOCATION_NOT_ELIGIBLE'
  await assert.rejects(run([init, user], { diagnostic }), (e) => {
    const msg = String(e)
    assert.match(msg, /连接中断/)
    assert.match(msg, /本人授权/)
    assert.match(msg, /地区限制/)
    assert.match(msg, /保留本机会话编号/)
    assert.doesNotMatch(msg, /Bash|sensitive-url/)
    return true
  })
})
test('反重力错误按服务限制、账号、额度、模型和网络分开提示，禁止错误会话关联', async () => {
  for (const [e, expected] of [
    ['User location is not supported for the API use', /地区/],
    ['LOCATION_NOT_ELIGIBLE', /地区/],
    ['unauthenticated', /登录/],
    ['rate limit 429', /额度/],
    ['model not found', /模型不可用/],
    ['connection reset', /连接中断/],
    ['unknown flag', /不支持所需参数/],
  ] as const)
    await assert.rejects(
      run([
        init,
        { event: 'result', result: { conversation_id: sample, status: 'ERROR', error: { message: e } } },
      ]),
      expected,
    )
  await assert.rejects(run([init, finish('ok')], { previous: randomUUID() }), /编号不一致/)
  await assert.rejects(run([{ ...init, init: { cwd: resolve('..') } }, finish('ok')]), /目录不一致/)
  const e = new AntigravityEvents(() => {})
  e.line('not json', false)
  e.line('unexpected EOF', true)
  assert.match(e.problem(clean), /连接中断/)
})
test('反重力桌面草稿只允许固定协议和被编码的原文，拒绝凭据与超长链接', () => {
  const u = new URL(draftLink('测试 ? &project=bad#x'))
  assert.equal(u.protocol, 'antigravity:')
  assert.equal(u.hostname, 'open')
  assert.deepEqual([...u.searchParams.keys()], ['prompt'])
  assert.equal(u.searchParams.get('prompt'), '测试 ? &project=bad#x')
  assert.throws(() => draftLink('sk-' + 'x'.repeat(26)), /凭据/)
  assert.throws(() => draftLink('界'.repeat(6000)), /长度/)
})
test('工作台反重力问候不载入记忆与工作流，失败后只在用户补充时续用原会话', async () => {
  const home = mkdtempSync(join(cwd, '工作台-'))
  const db = new Store(join(home, 'test.sqlite'))
  const lib = new Library(db, join(home, '资料'), resolve('resources'))
  await lib.init()
  const projects = new Projects(db, lib)
  const p = projects.add(ensure(join(home, 'test-001')))
  const file = join(home, 'agy.exe')
  writeFileSync(file, 'Test sentinel, never launched')
  const calls: string[][] = []
  const adapter: Execute = async (spec) => {
    calls.push(spec.args)
    for (const item of [{ ...init, init: { cwd: p.path } }, user]) spec.onLine?.(encode(item), false)
    if (calls.length > 1) spec.onLine?.(encode(finish('原会话已回复')), false)
    return clean
  }
  const runner = new Runner(
    db,
    lib,
    projects,
    { node: process.execPath, codex: '', login: 'unknown', version: '', issue: '' },
    () => {},
    async () => {
      throw Error('不需要浏览器')
    },
    adapter,
  )
  try {
    Object.assign(runner.providers.connections.antigravity, { ready: true, path: file })
    runner.knowledge.memory.take = () => {
      throw Error('不应注入记忆')
    }
    const id = runner.start({
      projectId: p.id,
      mode: 'develop',
      plain: false,
      request: '你好',
      acceptance: ['你好'],
      resourceIds: ['frontend-0.5.0'],
      provider: 'antigravity',
      destination: 'managed',
    })
    await runner.live.get(id)!.promise
    const first = db.task(id)
    assert.equal(first.status, 'failed')
    assert.equal(first.input.plain, true)
    assert.equal(first.resources.length, 0)
    assert.equal(first.attempts[0].cliSession?.id, sample)
    assert.equal(calls.length, 1)
    runner.continue(id, '请继续')
    await runner.live.get(id)!.promise
    const completed = db.task(id)
    assert.equal(completed.status, 'replied')
    assert.equal(completed.attempts[1].cliSession?.id, sample)
    assert.equal(completed.attempts[1].reply, '原会话已回复')
    assert.equal(calls[1][calls[1].indexOf('--conversation') + 1], sample)
    assert.equal(calls.length, 2)
  } finally {
    await runner.shutdown()
    db.close()
  }
})
