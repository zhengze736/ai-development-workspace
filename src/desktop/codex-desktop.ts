import { initializeCodex, UnsupportedHello } from './protocol'
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { createInterface } from 'node:readline'
import { isAbsolute, relative } from 'node:path'
import { inspectPermission } from './antigravity-permissions'
import { errorText, redact } from './files'
import { childEnv, command, terminate } from './processes'
import { codexLink, sessionId, type DesktopJob } from './desktop-job'

type Turn = { id: string; status: string; error?: { message?: string }; items?: Item[] }
type Item = { type: string; text?: string; phase?: string }
type Thread = { id: string; cwd: string; ephemeral?: boolean; status?: { type: string }; turns?: Turn[] }
type Envelope = {
  id?: number | string
  method?: string
  result?: unknown
  error?: { code?: number; message?: string }
  params?: {
    threadId?: string
    turnId?: string
    item?: Item
    turn?: Turn
    itemId?: string
    kind?: string
    cwd?: string
    command?: string
    reason?: string
    networkApprovalContext?: unknown
    environmentId?: string
    additionalPermissions?: unknown
  }
}

function checkThread(thread: Thread, cwd: string, expected?: string) {
  const id = sessionId('codex', thread?.id)
  if (!thread.cwd || relative(cwd, thread.cwd) !== '' || thread.ephemeral || (expected && id !== expected))
    throw Error('Codex 返回的项目或会话不匹配，已停止。')
  if (thread.status?.type === 'active' || thread.turns?.at(-1)?.status === 'inProgress')
    throw Error('Codex 中该会话还在执行。请先回到原对话查看进度。')
  return id
}

// Supply only the verified workbench bridge to this process. Never edit the
// global configuration or materialize content in command-line arguments.
export function codexAppArgs(tool?: import('../shared/client').ClientTool) {
  const args = ['app-server', '-c', 'thread_unload_delay_secs=0']
  if (tool) {
    if (!/^adw_[a-z]+_[0-9a-f]{6}$/.test(tool.name)) throw Error('工作台工具名称无效。')
    const prefix = 'mcp_servers.' + tool.name + '.'
    args.push(
      '-c',
      prefix + 'command=' + JSON.stringify(tool.command),
      '-c',
      prefix + 'args=' + JSON.stringify(tool.args),
    )
  }
  return args
}
// Use the local signed-in Codex App Server. Do not place prompts on the command line,
// pass user input as developer instructions, or retry any call that may have sent it.
export async function runCodexDesktop(job: DesktopJob) {
  const deadline = Date.now() + job.timeout
  let turnPossible = false,
    released = false
  const remaining = () => Math.max(1, deadline - Date.now())
  const attempt = () =>
    openCodex(
      {
        ...job,
        timeout: remaining(),
        progress: (patch) => {
          if (patch.released !== undefined) released = patch.released
          job.progress(patch)
        },
      },
      () => {
        turnPossible = true
      },
    )
  try {
    return await attempt()
  } catch (e) {
    // Reconnect only the handshake. Do not repeat a thread/start, resume or turn/start.
    if (
      job.signal.aborted ||
      turnPossible ||
      !released ||
      remaining() < 1700 ||
      !/通道提前关闭|通道已关闭|EPIPE|ECONNRESET|未及时确认 initialize/i.test(errorText(e))
    )
      throw e
    job.log('Codex 初始化连接中断，正在重连一次。本轮消息还未发送。')
    await delay(350, undefined, { signal: job.signal })
    job.progress({ released: false, delivery: 'connecting', connectAttempt: 1 })
    return attempt()
  }
}
async function openCodex(job: DesktopJob, beforeThread: () => void) {
  const { engine, cwd, open, signal, progress, log } = job
  signal.throwIfAborted()
  const previous = job.previous?.id && sessionId('codex', job.previous.id)
  // A registered desktop protocol is sufficient. Opening the project now
  // would bring up an empty window while the writer still holds the thread.
  if (!previous && job.autoOpen !== false && !job.codexProtocol?.()) {
    log('未检测到 Codex 协议，尝试通过客户端命令打开项目。本轮完成后再定位原对话。')
    const app = await job.run({ ...command(engine, ['app', cwd]), cwd, signal, timeout: 30000 })
    if (app.code !== 0 || app.timeout)
      throw Error('无法用 codex app 打开该目录。请检查 Codex 桌面应用及 CLI 版本，未发送需求。')
    progress({ opened: true })
  }
  signal.throwIfAborted()
  // The dedicated stdio host is the only writer until it has exited. Never open the
  // desktop thread before a resume or while that host is still processing a turn.
  const spec = command(engine, codexAppArgs(job.clientTool))
  const child = spawn(spec.file, spec.args, {
    cwd,
    stdio: 'pipe',
    windowsHide: true,
    detached: process.platform !== 'win32',
    shell: false,
    env: childEnv(),
  })
  const exited = new Promise<void>((resolve) => child.once('close', () => resolve()))
  let released = false
  const rl = createInterface({ input: child.stdout, crlfDelay: Infinity })
  child.stderr.resume()
  const calls = new Map<number, (response: Envelope) => void>()
  let serial = 0,
    threadId = '',
    turnId = '',
    reply = '',
    warning = '',
    closed = false
  let failed!: (e: Error) => void
  const failure = new Promise<never>((_, reject) => {
    failed = reject
  })
  let received!: (turn: Turn) => void
  const completed = new Promise<Turn>((resolve) => {
    received = resolve
  })
  const send = (data: object) => {
    if (!child.stdin.writable || closed) throw Error('Codex 通道已关闭。')
    child.stdin.write(JSON.stringify(data) + '\n')
  }
  async function request<T = unknown>(method: string, params: object, timeout = 45000) {
    signal.throwIfAborted()
    const id = ++serial
    let timer: ReturnType<typeof setTimeout> | undefined
    const result = new Promise<T>((resolve, reject) => {
      timer = setTimeout(
        () => reject(Error('Codex 未及时确认 ' + method + '。请先核对应用中的对话。')),
        timeout,
      )
      calls.set(id, (m) =>
        m.error
          ? reject(
              method === 'initialize' && m.error.code === -32602
                ? new UnsupportedHello('Codex 初始化参数不受支持。')
                : Error(redact(m.error.message || 'Codex 请求失败。').slice(0, 400)),
            )
          : resolve(m.result as T),
      )
      send({ id, method, params })
    })
    try {
      return await Promise.race([result, failure])
    } finally {
      clearTimeout(timer)
      calls.delete(id)
    }
  }
  const approvalScope = new AbortController()
  const approvals = new Map<string | number, AbortController>()
  const rejectOperation = (reason: string) => {
    warning = reason
    progress({ warning, needsApproval: true })
    log('本轮有操作未授权，仍将保留回复和对话入口。')
  }
  async function approval(msg: Envelope, id: string | number) {
    const p = msg.params
    const file = msg.method === 'item/fileChange/requestApproval'
    const cmd = msg.method === 'item/commandExecution/requestApproval'
    const matched = !!threadId && p?.threadId === threadId && !!turnId && p.turnId === turnId
    if (!cmd && !file) {
      send({ id, error: { code: -32601, message: 'This request requires an interactive user.' } })
      if (!p?.threadId || p.threadId === threadId)
        rejectOperation('Codex 需要本人确认，工作台无法代答。请在原对话核对。')
      return
    }
    let allow = false
    // Only a fully visible local command in a development turn is eligible.
    // No network, write-stdin, sandbox/permission changes or session-wide approvals.
    if (
      cmd &&
      matched &&
      job.mode === 'develop' &&
      job.confirm &&
      p?.kind === 'command' &&
      typeof p.itemId === 'string' &&
      p.itemId &&
      !p.environmentId &&
      !p.networkApprovalContext &&
      !p.additionalPermissions &&
      typeof p.cwd === 'string' &&
      isAbsolute(p.cwd) &&
      typeof p.command === 'string' &&
      p.command.trim() &&
      (!p.reason || typeof p.reason === 'string')
    ) {
      const review = inspectPermission(cwd, {
        kind: 'execute',
        title: 'Codex 请求执行命令',
        rawInput: { command: p.command, cwd: p.cwd, ...(p.reason ? { 原因: p.reason } : {}) },
      })
      if (review.request) {
        const controller = new AbortController()
        approvals.set(id, controller)
        log('Codex 需要你确认一次本机命令。')
        try {
          allow = await job.confirm(
            review.request,
            AbortSignal.any([signal, approvalScope.signal, controller.signal]),
          )
        } finally {
          approvals.delete(id)
        }
        if (controller.signal.aborted) return
      }
    }
    if (closed || signal.aborted) return
    if (!allow && (!p?.threadId || p.threadId === threadId))
      rejectOperation('有操作需要本人确认，本轮未获批准。请核对结果，在原对话中处理剩余操作。')
    send({ id, result: { decision: allow ? 'accept' : 'decline' } })
  }
  const abort = () => {
    if (threadId && turnId && child.stdin.writable) {
      try {
        send({ id: ++serial, method: 'turn/interrupt', params: { threadId, turnId } })
      } catch {}
    }
    failed(Error('已请求停止 Codex 本轮。'))
  }
  const expiry = setTimeout(
    () => failed(Error('Codex 等待超时。请先打开原对话核实，避免重复发送。')),
    job.timeout,
  )
  signal.addEventListener('abort', abort, { once: true })
  child.once('spawn', () => job.pid(child.pid))
  child.once('error', failed)
  child.stdin.on('error', failed)
  rl.on('error', failed)
  child.once('close', () => {
    if (!closed) failed(Error('Codex 通道提前关闭，请查看原对话。'))
  })
  rl.on('line', (line) => {
    if (closed || line.length > 16 * 1024 * 1024) return
    let msg: Envelope
    try {
      msg = JSON.parse(line)
    } catch {
      return
    }
    if (!msg || typeof msg !== 'object') return
    try {
      if (!msg.method) {
        if (typeof msg.id === 'number') calls.get(msg.id)?.(msg)
        return
      }
      if (msg.id !== undefined) {
        void approval(msg, msg.id).catch(() => failed(Error('无法处理本次授权，请到 Codex 原对话中核实。')))
        return
      }
      if (msg.method === 'serverRequest/resolved') {
        const req = msg.params as { requestId?: string | number }
        if (req?.requestId !== undefined) approvals.get(req.requestId)?.abort()
        return
      }
      const p = msg.params
      if (!threadId || p?.threadId !== threadId || (turnId && p.turnId && p.turnId !== turnId)) return
      if (msg.method === 'error') log('Codex 报告了网络或执行异常，正在等待本轮结果。')
      if (msg.method === 'item/completed' && p.item?.type === 'agentMessage' && p.item.text)
        reply = redact(p.item.text).slice(-32000)
      if (msg.method === 'item/started' && p.item?.type === 'commandExecution') log('Codex 正在执行本地命令')
      if (msg.method === 'turn/completed' && p.turn && (!turnId || p.turn.id === turnId)) received(p.turn)
    } catch (err) {
      failed(Error(errorText(err)))
    }
  })
  try {
    const hello = await initializeCodex((params) => request('initialize', params))
    if (hello === 'standard') log('Codex 使用标准初始化参数，原权限和工程范围保持不变。')
    send({ method: 'initialized', params: {} })
    const settings = {
      sandbox: job.mode === 'analyze' ? 'read-only' : 'workspace-write',
      approvalPolicy: 'on-request',
      ...(job.model ? { model: job.model } : {}),
    }
    if (previous) {
      const { thread } = await request<{ thread: Thread }>('thread/read', {
        threadId: previous,
        includeTurns: true,
      })
      checkThread(thread, cwd, previous)
    }
    beforeThread()
    const { thread } = await request<{ thread: Thread }>(
      previous ? 'thread/resume' : 'thread/start',
      previous ? { threadId: previous, ...settings } : { cwd, ephemeral: false, ...settings },
    )
    threadId = checkThread(thread, cwd, previous)
    progress({ id: threadId })
    log(previous ? '已核对原会话与项目目录' : 'Codex 已为该目录创建持久对话')
    progress({ delivery: 'sending' })
    const { turn } = await request<{ turn: Turn }>('turn/start', {
      threadId,
      input: [{ type: 'text', text: job.message, text_elements: [] }],
    })
    if (!turn?.id) throw Error('未收到 Codex 轮次编号。请先打开原对话核对。')
    turnId = turn.id
    progress({ sent: true, turn: turnId, delivery: 'received' })
    log(
      job.autoOpen === false
        ? 'Codex 已接收消息，完成后留在工作台。'
        : 'Codex 已接收消息。本轮完成并释放会话后自动打开原对话。',
    )
    if (!previous) {
      try {
        await request('thread/name/set', { threadId, name: job.title })
      } catch {
        log('未设置对话标题，保留 Codex 默认标题。')
      }
    }
    const end = await Promise.race([completed, failure])
    if (end.id !== turnId || end.status !== 'completed')
      throw Error(redact(end.error?.message || 'Codex 没有完成此轮。').slice(0, 400))
    const check = await request<{ thread: Thread }>('thread/read', { threadId, includeTurns: true })
    if (check.thread?.id !== threadId || relative(cwd, check.thread.cwd) !== '')
      throw Error('Codex 回读的会话目录发生变化。')
    const persisted = check.thread.turns?.find((t) => t.id === turnId)
    if (persisted?.status !== 'completed') throw Error('对话已发送，暂未确认保存结果。请打开原对话核对。')
    const last = persisted.items?.findLast((item) => item.type === 'agentMessage' && item.text)
    if (last?.text) reply = redact(last.text).slice(-32000)
    if (!reply.trim()) throw Error(warning || 'Codex 已结束，但没有返回可显示的答复。')
    // An unapproved tool and a completed turn can coexist. Retain the verified
    // response, but block acceptance separately in Runner.
    progress({ verified: true, delivery: 'complete' })
    log('已从 Codex 读回相同目录、对话和轮次的答复')
    try {
      await request('thread/unsubscribe', { threadId }, 2500)
    } catch {
      log('未收到取消订阅确认，等待本轮独立进程退出。')
    }
  } catch (error) {
    if (
      previous &&
      !turnId &&
      /already has an active writer|already open in another (app|application)|thread is locked/i.test(
        errorText(error),
      )
    ) {
      progress({ occupied: true, delivery: 'not-sent' })
      throw Error(
        '原对话已在另一个窗口中使用，本轮补充未发送。可在 Codex 原对话直接继续，或先在占用它的应用中离开此对话。',
      )
    }
    throw error
  } finally {
    closed = true
    approvalScope.abort()
    clearTimeout(expiry)
    signal.removeEventListener('abort', abort)
    rl.close()
    child.stdin.end()
    // A kill request, a successful read and an unsubscribe response are all
    // insufficient proof of release. Wait for the actual child close event.
    const stop = setTimeout(() => terminate(child), 3500)
    let deadline: ReturnType<typeof setTimeout> | undefined
    try {
      released = await Promise.race([
        exited.then(() => true),
        new Promise<boolean>((resolve) => {
          deadline = setTimeout(() => resolve(false), 12000)
        }),
      ])
    } finally {
      clearTimeout(stop)
      clearTimeout(deadline)
    }
    if (released) job.pid()
    progress(
      released
        ? { released: true }
        : { released: false, warning: '尚未确认工作台已释放对话，未自动跳转。请先核对进度，勿重复发送。' },
    )
    if (released && threadId && turnId && !signal.aborted && job.autoOpen !== false) {
      log('工作台已释放 Codex 会话，正在打开原对话')
      try {
        try {
          await open(codexLink(threadId))
        } catch {
          signal.throwIfAborted()
          log('正在重试打开已完成的 Codex 对话，未重新发送需求。')
          await delay(480, undefined, { signal })
          await open(codexLink(threadId))
        }
        progress({ opened: true, linked: true })
      } catch {
        progress({
          warning: [warning, '未能打开对话链接。可点“打开原对话”重试跳转，勿重复发送。']
            .filter(Boolean)
            .join(' '),
        })
      }
    }
  }
  signal.throwIfAborted()
  return reply
}
