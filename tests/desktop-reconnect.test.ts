import { createServer, type Socket } from 'node:net'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { createHmac, randomUUID, randomBytes } from 'node:crypto'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { probeDeepSeekDesktop, runDeepSeekDesktop } from '../src/desktop/deepseek-desktop'
import type { Conversation } from '../src/shared/model'
import { retryPolicy } from '../src/shared/retry'

type Payload = {
  action: string
  message?: string
  deliveryId?: string
  session?: string
  workspace?: string
  cwd: string
}
const sign = (secret: string, value: string) => createHmac('sha256', secret).update(value).digest('hex')
const send = (s: Socket, v: object) => s.write(JSON.stringify(v) + '\n')
function harness(t: TestContext) {
  const root = mkdtempSync(
    join(mkdirSync(resolve('verification'), { recursive: true }) || resolve('verification'), 'desktop-link-'),
  )
  const home = join(root, 'adw-desktop')
  mkdirSync(home)
  const id = randomUUID(),
    secret = randomBytes(32).toString('hex'),
    session = 'session-' + randomUUID()
  const file = join(home, 'connection.json')
  const write = (key = id) => writeFileSync(file, JSON.stringify({ id: key, secret, version: 1 }))
  const receipt: Conversation = { provider: 'deepseek' }
  const records: Payload[] = [],
    opened: string[] = [],
    logs: string[] = []
  const stop = new AbortController()
  const job = {
    mode: 'analyze' as const,
    cwd: root,
    message: '隔离测试内容',
    signal: stop.signal,
    timeout: 4800,
    log: (l: string) => logs.push(l),
    open: async (url: string) => {
      opened.push(url)
    },
    progress: (patch: Partial<Conversation>) => Object.assign(receipt, patch),
  }
  const reply = (s: Socket, turn: string) => {
    send(s, { type: 'session', id: session, workspace: 'same-project' })
    send(s, { type: 'visible' })
    send(s, { type: 'sent', turn })
    send(s, { type: 'answer', reply: '完成一次' })
    send(s, { type: 'done' })
    s.end()
  }
  async function listen(
    on: (socket: Socket, payload: Payload) => void,
    options: { reconnect?: boolean; skip?: number; wrong?: boolean } = {},
  ) {
    const sockets = new Set<Socket>()
    let accepted = 0
    const server = createServer((socket) => {
      sockets.add(socket)
      socket.once('close', () => sockets.delete(socket))
      socket.on('error', () => socket.destroy())
      if (++accepted <= (options.skip || 0)) {
        socket.destroy()
        return
      }
      const challenge = randomUUID()
      send(socket, {
        challenge,
        proof: sign(options.wrong ? 'unrelated' : secret, 'dsh:' + challenge),
        ...(options.reconnect ? { reconnect: 1 } : {}),
      })
      let body = ''
      socket.setEncoding('utf8')
      socket.on('data', (part) => {
        body += part
        if (!body.includes('\n')) return
        const envelope = JSON.parse(body.split('\n')[0])
        if (!envelope.payload) return
        assert.equal(envelope.signature, sign(secret, 'adw:' + challenge + ':' + envelope.payload))
        const data = JSON.parse(envelope.payload) as Payload
        records.push(data)
        on(socket, data)
      })
    })
    t.after(() => {
      for (const s of sockets) s.destroy()
      server.close()
    })
    server.listen('\\\\.\\pipe\\adw-dsh-' + id)
    await once(server, 'listening')
    write()
  }
  return { id, session, job, root, write, listen, records, receipt, opened, logs, stop, reply }
}
test('冷启动读取过期管道，等待换址后连接一次。没有未处理的 ENOENT', async (t) => {
  const h = harness(t)
  h.write(randomUUID())
  const answer = runDeepSeekDesktop(h.job, false, h.root)
  await wait(375)
  await h.listen((socket, payload) => h.reply(socket, payload.deliveryId!), { skip: 1 })
  assert.equal(await answer, '完成一次')
  assert.equal(h.records.length, 1)
  assert.equal(h.records[0].action, 'start')
  assert.equal(h.receipt.delivery, 'complete')
  assert.equal(h.opened.length, 1)
  assert.ok(h.logs.some((l) => l.includes('自动重连')))
})
test('桌面链接不可用可回退安装位置，连接测试只做握手，不发送内容', async (t) => {
  const h = harness(t)
  let opened = 0
  const message = await probeDeepSeekDesktop(
    async () => {
      throw Error('handler missing')
    },
    async () => {
      ++opened
      await h.listen(() => assert.fail('不应发起请求'))
      return true
    },
    h.root,
    2500,
  )
  assert.equal(opened, 1)
  assert.match(message, /已连接/)
  assert.equal(h.records.length, 0)
})
test('握手失败不发送正文，停止或超时不继续连接', async (t) => {
  const h = harness(t)
  await h.listen(() => assert.fail('身份不匹配时禁止发送'), { wrong: true })
  await assert.rejects(runDeepSeekDesktop(h.job, false, h.root), /校验失败/)
  h.write(randomUUID())
  const pending = runDeepSeekDesktop(h.job, false, h.root)
  await wait(70)
  h.stop.abort()
  await assert.rejects(pending, /abort|停止/i)
  const next = { ...h.job, timeout: 250, signal: new AbortController().signal }
  await assert.rejects(runDeepSeekDesktop(next, false, h.root), /未发送/)
  assert.equal(h.records.length, 0)
})
test('0.4.0 扩展写入后断线，不把未知状态当作未发送，绝不重投', async (t) => {
  const h = harness(t)
  await h.listen((s) => s.destroy())
  await assert.rejects(runDeepSeekDesktop(h.job, false, h.root), /无法确认/)
  assert.equal(h.receipt.delivery, 'sending')
  assert.equal(h.records.length, 1)
})
test('收到回执后中断，只订阅相同的任务，不带第二份需求', async (t) => {
  const h = harness(t)
  await h.listen(
    (socket, data) => {
      if (data.action === 'start') {
        send(socket, { type: 'session', id: h.session, workspace: 'same-project' })
        send(socket, { type: 'visible' })
        send(socket, { type: 'sent', turn: data.deliveryId })
        socket.end()
      } else h.reply(socket, data.deliveryId!)
    },
    { reconnect: true },
  )
  assert.equal(await runDeepSeekDesktop(h.job, false, h.root), '完成一次')
  assert.deepEqual(
    h.records.map((x) => x.action),
    ['start', 'watch'],
  )
  assert.equal(h.records[1].message, undefined)
  assert.equal(h.records[0].deliveryId, h.records[1].deliveryId)
  assert.equal(h.receipt.turn, h.receipt.deliveryId)
  assert.equal(h.opened.length, 1)
})
test('已投递后桌面重启，不向变更地址或会话重新发起请求', async (t) => {
  const h = harness(t)
  await h.listen(
    (s) => {
      send(s, { type: 'session', id: h.session, workspace: 'same-project' })
      send(s, { type: 'visible' })
      send(s, { type: 'sent', turn: randomUUID() })
      h.write(randomUUID())
      s.end()
    },
    { reconnect: true },
  )
  await assert.rejects(runDeepSeekDesktop(h.job, false, h.root), /已接收/)
  assert.equal(h.records.length, 1)
  assert.equal(h.receipt.sent, true)
})
test('只允许失败任务最新未接收的原文重发，历史记录、已发送、已改动、权限失败一律不自动重发', () => {
  const a = {
    seq: 1,
    status: 'failed',
    provider: 'deepseek',
    prompt: 'UI',
    changes: [],
    checks: [],
    conversation: { provider: 'deepseek', opened: true },
  } as unknown as import('../src/shared/model').Attempt
  const task = {
    attempts: [a],
    input: { provider: 'deepseek', destination: 'desktop' },
    status: 'failed',
  } as unknown as import('../src/shared/model').Task
  assert.equal(retryPolicy(task, a), 'verify')
  a.conversation!.delivery = 'not-sent'
  assert.equal(retryPolicy(task, a), 'unsent')
  for (const patch of [{ sent: true }, { turn: 'id' }, { verified: true }, { needsApproval: true }])
    assert.equal(retryPolicy(task, { ...a, conversation: { ...a.conversation!, ...patch } }), undefined)
  assert.equal(retryPolicy(task, { ...a, changes: [{ path: 'x', type: '修改' }] }), undefined)
  assert.equal(retryPolicy({ ...task, attempts: [a, { ...a, seq: 2 }] }, a), undefined)
  assert.equal(retryPolicy({ ...task, status: 'running' }, a), undefined)
})
