import test from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { ensure } from '../src/desktop/files'
import { describePermission, runAgyAcp, type ConfirmPermission } from '../src/desktop/antigravity-acp'
import { type AgyReceipt, serviceWarning } from '../src/desktop/antigravity'
const dir = mkdtempSync(join(ensure(resolve('verification')), 'acp-client-'))
const init = () => {
  const cwd = mkdtempSync(join(dir, 'test-'))
  // The Node executable runs the isolated fixture in place of a vendor binary.
  writeFileSync(join(cwd, 'package.json'), '{"type":"module"}')
  copyFileSync(resolve('tests/fixture/acp.js'), join(cwd, 'acp'))
  const send = async (
    message: string,
    confirm?: ConfirmPermission,
    previous?: string,
    signal = new AbortController().signal,
  ) => {
    const receipt: AgyReceipt = {}
    const logs: string[] = []
    const reply = await runAgyAcp({
      file: process.execPath,
      cwd,
      signal,
      message,
      model: '',
      timeout: 11000,
      log: (l) => logs.push(l),
      tracking: { previous, confirm, progress: (v) => Object.assign(receipt, v) },
    })
    return { reply, logs, receipt }
  }
  return { send, cwd }
}
test('ACP 创建、恢复同一会话，排除历史回放、非当前会话与内部推理', async () => {
  const { send } = init()
  const first = await send('first')
  assert.equal(first.receipt.protocol, 'acp')
  assert.ok(first.receipt.id && first.receipt.verified)
  const second = await send('next', undefined, first.receipt.id)
  assert.equal(second.receipt.id, first.receipt.id)
  assert.equal(second.reply, '测试通过')
  assert.doesNotMatch(JSON.stringify(second), /hidden-reasoning|history-should-not-leak|wrong-session/)
})
test('ACP 逐次授权，不代用户批准，不选择长期授权', async () => {
  const { send, cwd } = init()
  const allowed = await send(
    'allow',
    async (info) => info.project === cwd && info.kind === 'edit' && info.details.includes('test.md'),
  )
  assert.ok(allowed.receipt.verified)
  assert.equal(readFileSync(join(cwd, 'receipt.txt'), 'utf8'), 'one')
  await assert.rejects(
    send('deny', async () => false),
    /未获批准/,
  )
  assert.equal(readFileSync(join(cwd, 'receipt.txt'), 'utf8'), 'skip')
  await assert.rejects(send('deny'), /未获批准/)
  assert.equal(readFileSync(join(cwd, 'receipt.txt'), 'utf8'), 'skip')
})
test('ACP 拒绝越界、未知类型、内容不完整和暴露凭据的请求', () => {
  const tool = { title: '确认操作', kind: 'edit', locations: [{ path: 'demo.md' }] }
  assert.ok(describePermission(dir, tool))
  for (const input of [
    { ...tool, kind: 'unknown' },
    { ...tool, locations: [{ path: '../elsewhere' }] },
    { ...tool, title: 'sk-' + 'x'.repeat(24) },
    { ...tool, locations: [] },
    { ...tool, rawInput: { cmd: 'x'.repeat(3000) } },
  ]) {
    assert.equal(describePermission(dir, input), undefined)
  }
})
test('Google 服务限制即使包在 end_turn 中，也不能被登记为已回复', async () => {
  const { send } = init()
  await assert.rejects(send('region'), /地区/)
  assert.match(serviceWarning('RESOURCE_EXHAUSTED (code 429): wait'), /额度/)
  assert.equal(serviceWarning('检查通过，文档中举例提到 FAILED_PRECONDITION。'), '')
})
test('暂停 ACP 时不额外提交消息', async () => {
  const { send } = init()
  const c = new AbortController()
  const result = send('wait', undefined, undefined, c.signal)
  setTimeout(() => c.abort(), 500)
  await assert.rejects(result, /中断|abort/i)
})
