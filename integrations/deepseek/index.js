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
      signal.throwIfAborted()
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
    !['open', 'start', 'resume', 'history'].includes(data.action) ||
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
    data.action !== 'history' &&
    (!['analyze', 'develop'].includes(data.mode) || !data.message?.trim() || data.message.length > 180000)
  )
    fail('请检查消息内容与权限。')
  return realpathSync.native(data.cwd)
}
// The only inputs are a workspace and an exact session previously returned by Harness.
// Keep no transcript on disk. Never activate an agent or request a prompt just to read a page.
export async function visibleHistory(ctx, data) {
  if (
    data.message !== undefined ||
    data.deliveryId !== undefined ||
    typeof data.workspace !== 'string' ||
    !data.workspace ||
    data.workspace.length > 150
  )
    fail('无效的只读会话请求。')
  const cwd = validate(data)
  const workspace = ctx.workspaceRegistry.get(data.workspace)
  if (
    !workspace ||
    workspace.id !== data.workspace ||
    relative(cwd, realpathSync.native(workspace.path)) !== '' ||
    !workspace.sessionIds.includes(data.session)
  )
    fail('会话不属于当前工程，未读取消息。')
  const live = ctx.agents.get(data.session)
  if (
    live &&
    (!live.session.header.cwd || relative(cwd, realpathSync.native(live.session.header.cwd)) !== '')
  )
    fail('会话目录已变化。')
  if (typeof ctx.sessionController.events !== 'function')
    fail('当前 DeepSeek 版本不支持查看对话，请到原应用核对。')
  const result = await ctx.sessionController.events(
    { address: { kind: 'session', sessionId: data.session }, maxMessages: 24 },
    globalThis.AbortSignal.timeout(5500),
  )
  if (!Array.isArray(result?.records)) fail('无法读取 DeepSeek 的可见对话。')
  const current = ctx.workspaceRegistry.get(data.workspace)
  if (
    !current ||
    relative(cwd, realpathSync.native(current.path)) !== '' ||
    !current.sessionIds.includes(data.session)
  )
    fail('会话归属已变化。')
  const turns = []
  const text = (v) =>
    typeof v === 'string'
      ? v
      : Array.isArray(v)
        ? v
            .filter((p) => p?.type === 'text' && typeof p.text === 'string')
            .map((p) => p.text)
            .join('\n')
        : ''
  let active
  for (const row of result.records) {
    const e = row?.event
    if (!e || !Number.isSafeInteger(e.seq)) continue
    const d = e.data
    if (e.type === 'turn/start') active = undefined
    if (e.type === 'user/message') {
      // Context, catalog and tool events share the same turn as the user's message.
      if (e.surfaceOp !== 'append' || d?.source?.kind !== 'user') continue
      const prompt = text(d?.message?.content ?? d?.content)
        .split('—— 工作台所选项目与执行范围 ——')[0]
        .trim()
      const ref = d.source.rpcId
      active = {
        id: typeof ref === 'string' && /^[a-zA-Z0-9_:-]{1,128}$/.test(ref) ? ref : 'event-' + e.seq,
        prompt: prompt.slice(0, 3200),
        reply: '',
        completed: false,
        time:
          typeof e.time === 'number' ? e.time : typeof e.time === 'string' ? Date.parse(e.time) : undefined,
      }
      turns.push(active)
    } else if (e.type === 'assistant/message' && active && e.surfaceOp === 'append') {
      const reply = text(d?.message?.content)
      if (reply.trim()) active.reply = reply.slice(-12000)
    } else if (e.type === 'turn/end' && active) {
      active.completed = d?.reason?.kind === 'completed'
      active = undefined
    }
  }
  // Tool events, hidden instructions, files and private reasoning never leave Harness.
  return {
    type: 'history',
    id: data.session,
    workspace: data.workspace,
    turns: turns.slice(-8).reverse(),
    more: !!result.hasMore || turns.length > 8,
  }
}

async function run(ctx, nav, data, send, signal, submitting) {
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
  signal.throwIfAborted()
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
  const requestId = data.deliveryId || randomUUID()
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
    submitting()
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
    // One in-memory record per authorized operation. Reconnects subscribe to its
    // events only. Prompts are not retained or put into the connection file.
    const requests = new Map()
    const operationId = (value) =>
      typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
    const server = createServer((socket) => {
      connections.add(socket)
      const challenge = randomUUID()
      let subscribed,
        received = false
      const send = (data) => {
        if (!socket.destroyed && socket.writable && !socket.writableEnded)
          socket.write(JSON.stringify(data) + '\n')
      }
      const end = () => {
        if (!socket.destroyed && !socket.writableEnded) socket.end()
      }
      const attach = (record) => {
        subscribed = record
        clearTimeout(record.grace)
        for (const event of record.events) send(event)
        if (record.done) end()
        else record.sinks.set(socket, send)
      }
      socket.on('error', () => socket.destroy())
      socket.on('close', () => {
        connections.delete(socket)
        const entry = subscribed
        if (!entry) return
        entry.sinks.delete(socket)
        if (entry.sinks.size || entry.done) return
        // No model work has been handed off yet. Do not issue a late prompt.
        if (!entry.submitted || !entry.key) entry.controller.abort()
        else entry.grace = setTimeout(() => entry.controller.abort(), 15000)
      })
      send({ challenge, proof: proof(secret, 'dsh:' + challenge), reconnect: 1, history: 1 })
      socket.setTimeout(6500, () => socket.destroy())
      const input = createInterface({ input: socket })
      input.on('error', () => socket.destroy())
      input.on('line', async (line) => {
        if (line.length > 1200000) return socket.destroy()
        if (received) {
          try {
            if (subscribed?.key && JSON.parse(line).cancel === subscribed.key) subscribed.controller.abort()
          } catch {
            /* a malformed second packet cannot start a turn */
          }
          return
        }
        received = true
        let lock, entry
        try {
          const { signature, payload } = JSON.parse(line)
          const mac = proof(secret, 'adw:' + challenge + ':' + payload)
          if (
            typeof payload !== 'string' ||
            typeof signature !== 'string' ||
            !/^[0-9a-f]{64}$/.test(signature) ||
            !timingSafeEqual(Buffer.from(mac), Buffer.from(signature))
          )
            return socket.destroy()
          const data = JSON.parse(payload)
          socket.setTimeout(0)
          const key = data.deliveryId
          if (key !== undefined && !operationId(key)) return socket.destroy()
          if (data.action === 'history') {
            send(await visibleHistory(ctx, data))
            end()
            return
          }
          if (data.action === 'watch') {
            const current = key && requests.get(key)
            if (
              !current ||
              data.message !== undefined ||
              typeof data.cwd !== 'string' ||
              !isAbsolute(data.cwd) ||
              /^[\\/]{2}/.test(data.cwd) ||
              realpathSync.native(data.cwd).toLowerCase() !== current.path
            ) {
              send({ type: 'error', message: '没有可续接的本轮回执，请直接核对原对话。' })
              end()
              return
            }
            attach(current)
            return
          }
          const path = validate(data).toLowerCase()
          if (key && requests.has(key)) {
            send({ type: 'error', message: '该请求已经登记，请核对原对话，未再次执行。' })
            end()
            return
          }
          if (data.action !== 'open') {
            if (busy.has(path)) fail('此项目已有 DeepSeek 请求，请稍后再试。')
            if (requests.size >= 64) fail('当前请求较多，请在一分钟后重新发送。')
            busy.add(path)
            lock = path
          }
          entry = {
            path,
            key,
            events: [],
            sinks: new Map(),
            controller: new AbortController(),
            submitted: false,
            done: false,
          }
          if (key) requests.set(key, entry)
          attach(entry)
          const emit = (event) => {
            if (entry.done) return
            entry.events.push(event)
            for (const notify of entry.sinks.values()) notify(event)
          }
          try {
            await run(ctx, nav, data, emit, entry.controller.signal, () => {
              entry.submitted = true
            })
            emit({ type: 'done' })
          } catch (err) {
            emit({
              type: 'error',
              submitted: entry.submitted,
              message: err?.publicReason || 'DeepSeek 扩展未能完成请求。请查看原应用及扩展版本。',
            })
          }
        } catch (err) {
          send({
            type: 'error',
            submitted: !!entry?.submitted,
            message: err?.publicReason || '请核对本机工程和桌面扩展。',
          })
          end()
        } finally {
          if (lock) busy.delete(lock)
          if (entry) {
            entry.done = true
            clearTimeout(entry.grace)
            for (const peer of entry.sinks.keys()) if (peer.writable && !peer.writableEnded) peer.end()
            entry.sinks.clear()
            if (entry.key) entry.expiry = setTimeout(() => requests.delete(entry.key), 45000)
          }
        }
      })
    })
    server.on('error', () => {
      for (const socket of connections) socket.destroy()
    })
    server.listen('\\\\.\\pipe\\adw-dsh-' + id, () => {
      const tmp = join(target, id + '.tmp')
      try {
        writeFileSync(tmp, JSON.stringify({ id, secret, version: 1 }), { flag: 'wx', mode: 0o600 })
        renameSync(tmp, file)
      } catch {
        try {
          unlinkSync(tmp)
        } catch {
          /* no partial connection */
        }
        server.close()
      }
    })
    return () => {
      for (const socket of connections) socket.destroy()
      for (const entry of requests.values()) {
        clearTimeout(entry.expiry)
        clearTimeout(entry.grace)
        entry.controller.abort()
      }
      requests.clear()
      if (server.listening) server.close()
      nav.dispose()
      try {
        if (JSON.parse(readFileSync(file, 'utf8')).id === id) unlinkSync(file)
      } catch {}
    }
  }, 'adw-desktop-connection')
}
