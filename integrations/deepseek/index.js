// Local DSH desktop plugin. Only a paired local client may start a turn.
// DSH's authenticated web route carries a short-lived navigation ticket, never a prompt.
import { createServer } from 'node:net'
import { createInterface } from 'node:readline'
import { randomBytes, randomUUID, createHmac, timingSafeEqual } from 'node:crypto'
import {
  realpathSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  lstatSync,
  unlinkSync,
  renameSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, dirname } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

export const inject = ['webServer', 'workspaceRegistry', 'sessionController', 'agents', 'permissionPresets']
const validId = (id) =>
  typeof id === 'string' && /^session-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)
const proof = (secret, value) => createHmac('sha256', secret).update(value).digest('hex')
const relay = () => join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'adw-desktop')
const fail = (message) => {
  throw Object.assign(Error(message), { publicReason: message })
}

function navigator(ctx) {
  const waiting = new Set()
  const pending = new Map()
  const dispose = ctx.webServer.register({
    kind: 'exact',
    path: '/api/adw-desktop-focus',
    auth: 'required',
    handler(req, res) {
      const url = new URL(req.url, 'http://localhost')
      res.setHeader('Cache-Control', 'no-store')
      if (req.method !== 'GET') {
        res.writeHead(405).end()
        return
      }
      const ticket = url.searchParams.get('ack')
      if (ticket) {
        const entry = pending.get(ticket)
        if (entry?.offered) entry.finish(true)
        res.writeHead(204).end()
        return
      }
      function deliver() {
        if (res.destroyed || res.writableEnded) return
        const next = [...pending.values()].find((p) => !p.offered)
        if (!next) return
        next.offered = true
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({ sessionId: next.sessionId, ticket: next.ticket }))
      }
      const timer = setTimeout(() => {
        if (!res.writableEnded) res.writeHead(204).end()
      }, 15000)
      waiting.add(deliver)
      res.once('close', () => {
        clearTimeout(timer)
        waiting.delete(deliver)
      })
      deliver()
    },
  })
  return {
    reveal(sessionId, signal) {
      return new Promise((resolve, reject) => {
        const ticket = randomUUID()
        const stop = () => finish(false)
        const timer = setTimeout(stop, 25000)
        function finish(ok) {
          clearTimeout(timer)
          pending.delete(ticket)
          signal.removeEventListener('abort', stop)
          if (ok) resolve()
          else
            reject(
              Object.assign(Error('focus'), {
                publicReason: 'DeepSeek 桌面窗口未确认打开会话，未发送需求。请完全退出再打开 DeepSeek。',
              }),
            )
        }
        pending.set(ticket, { sessionId, ticket, offered: false, finish })
        signal.addEventListener('abort', stop, { once: true })
        for (const deliver of waiting) deliver()
      })
    },
    dispose() {
      for (const item of pending.values()) item.finish(false)
      dispose()
    },
  }
}
function validate(data) {
  if (
    !data ||
    !['open', 'start', 'resume'].includes(data.action) ||
    (data.action !== 'start' && !validId(data.session)) ||
    (data.action === 'start' && data.session !== undefined) ||
    typeof data.cwd !== 'string' ||
    !isAbsolute(data.cwd) ||
    /^[\\/]{2}/.test(data.cwd) ||
    dirname(data.cwd) === data.cwd ||
    !lstatSync(data.cwd).isDirectory()
  )
    fail('请检查 DeepSeek 的项目目录与会话编号。')
  if (
    data.action !== 'open' &&
    (!['analyze', 'develop'].includes(data.mode) || !data.message?.trim() || data.message.length > 180000)
  )
    fail('请检查消息内容与权限。')
  return realpathSync.native(data.cwd)
}
async function run(ctx, nav, data, send, signal) {
  const cwd = validate(data)
  const workspace =
    data.action === 'start'
      ? await ctx.workspaceRegistry.create(cwd)
      : ctx.workspaceRegistry.get(data.workspace)
  if (!workspace || relative(cwd, workspace.path) !== '')
    fail('该会话不属于当前 DeepSeek 工作区，请检查项目路径。')
  signal.throwIfAborted()
  const sessionId =
    data.action === 'start'
      ? (await ctx.sessionController.create({ workspaceId: workspace.id })).sessionId
      : data.session
  if (!validId(sessionId) || !workspace.sessionIds.includes(sessionId))
    fail('该会话不属于当前 DeepSeek 工作区。请回到原项目查看。')
  send({ type: 'session', id: sessionId, workspace: workspace.id })
  await nav.reveal(sessionId, signal)
  send({ type: 'visible' })
  if (data.action === 'open') return
  // Opening a persisted conversation activates its agent asynchronously.
  let agent
  for (let i = 0; i < 100 && !agent; i++) {
    signal.throwIfAborted()
    agent = ctx.agents.get(sessionId)
    if (!agent) await wait(80)
  }
  if (!agent || agent.status !== 'idle') fail('原对话尚未就绪或正在处理消息，请在 DeepSeek 中核对。')
  if (!agent.session.header.cwd || relative(cwd, realpathSync.native(agent.session.header.cwd)) !== '')
    fail('对话中的项目路径已变化，已阻止发送。')
  const preset = data.mode === 'analyze' ? 'read-only' : 'workspace-write'
  ctx.permissionPresets.resolve(preset)
  ctx.permissionPresets.set(agent.session, preset)
  const requestId = randomUUID()
  let started = false,
    ended = false,
    answer = '',
    reason = '',
    own = true
  const off = agent.ctx.on('session/event', (session, event) => {
    if (session !== agent.session || ended) return
    if (event.type === 'turn/start') started = true
    if (!started) return
    if (event.type === 'assistant/message') {
      const parts = event.data.message.content
      const text =
        typeof parts === 'string'
          ? parts
          : parts
              .filter((p) => p.type === 'text')
              .map((p) => p.text)
              .join('')
      if (text) answer = text.slice(-32000)
    }
    if (event.type === 'turn/end') {
      reason = event.data.reason?.kind
      ended = true
      own = false
    }
  })
  const abort = () => {
    if (own && started && !ended) agent.cancel({ kind: 'user' }, { keepInbox: true })
  }
  signal.addEventListener('abort', abort, { once: true })
  try {
    signal.throwIfAborted()
    const accepted = await ctx.sessionController.prompt(
      { sessionId, requestId, mode: 'queue', content: [{ type: 'text', text: data.message }] },
      signal,
    )
    if (!accepted?.accepted) fail('DeepSeek 没有确认接收本轮消息。')
    send({ type: 'sent', turn: requestId })
    await agent.whenIdle()
    if (!ended || reason !== 'completed' || !answer.trim())
      fail('DeepSeek 已接收，但未返回完整答复。请在原会话中查看登录、额度或执行情况。')
    send({ type: 'answer', reply: answer })
  } finally {
    own = false
    off()
    signal.removeEventListener('abort', abort)
  }
}
export function apply(ctx) {
  if (process.platform !== 'win32') return
  ctx.effect(() => {
    const nav = navigator(ctx)
    const target = relay()
    mkdirSync(target, { recursive: true, mode: 0o700 })
    if (lstatSync(target).isSymbolicLink()) throw Error('Expected a private ADW directory')
    const id = randomUUID(),
      secret = randomBytes(32).toString('hex')
    const file = join(target, 'connection.json')
    const connections = new Set()
    const busy = new Set()
    const server = createServer((socket) => {
      connections.add(socket)
      const abort = new AbortController()
      socket.on('error', () => socket.destroy())
      socket.on('close', () => {
        connections.delete(socket)
        abort.abort()
      })
      const challenge = randomUUID()
      const send = (d) => {
        if (!socket.destroyed) socket.write(JSON.stringify(d) + '\n')
      }
      send({ challenge, proof: proof(secret, 'dsh:' + challenge) })
      socket.setTimeout(6500, () => socket.destroy())
      const input = createInterface({ input: socket })
      let received = false
      input.on('line', async (line) => {
        if (received || line.length > 1200000) return socket.destroy()
        received = true
        let lock
        try {
          const { signature, payload } = JSON.parse(line)
          const mac = proof(secret, 'adw:' + challenge + ':' + payload)
          if (!/^[a-f0-9]{64}$/.test(signature) || !timingSafeEqual(Buffer.from(mac), Buffer.from(signature)))
            return socket.destroy()
          const data = JSON.parse(payload)
          const path = validate(data).toLowerCase()
          if (data.action !== 'open') {
            if (busy.has(path)) fail('此项目已有 DeepSeek 请求。')
            busy.add(path)
            lock = path
          }
          socket.setTimeout(0)
          await run(ctx, nav, data, send, abort.signal)
          send({ type: 'done' })
        } catch (err) {
          send({
            type: 'error',
            message: err.publicReason || 'DeepSeek 扩展未能完成请求。请查看原应用及扩展版本。',
          })
        } finally {
          if (lock) busy.delete(lock)
          socket.end()
        }
      })
    })
    server.listen('\\\\.\\pipe\\adw-dsh-' + id, () => {
      const tmp = join(target, id + '.tmp')
      writeFileSync(tmp, JSON.stringify({ id, secret, version: 1 }), { flag: 'wx', mode: 0o600 })
      renameSync(tmp, file)
    })
    return () => {
      for (const socket of connections) socket.destroy()
      server.close()
      nav.dispose()
      try {
        if (JSON.parse(readFileSync(file, 'utf8')).id === id) unlinkSync(file)
      } catch {}
    }
  }, 'adw-desktop-connection')
}
