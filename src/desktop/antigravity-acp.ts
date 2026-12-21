import { appVersion } from '../shared/release'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { PermissionRequest } from '../shared/model'
import { inspectPermission, PermissionBlocked, type ToolRequest } from './antigravity-permissions'
import { childEnv, terminate } from './processes'
import { redact } from './files'
import { AntigravityEvents, type AgyTracking, validId, serviceWarning } from './antigravity'

type Option = { kind: string; optionId: string }
export type ConfirmPermission = (value: PermissionRequest, signal: AbortSignal) => Promise<boolean>
type Envelope = {
  method?: string
  id?: number | string
  result?: unknown
  error?: { code?: number; message?: string }
  params?: {
    sessionId?: string
    update?: { sessionUpdate?: string; content?: { type?: string; text?: string }; kind?: string }
    toolCall?: ToolRequest
    options?: Option[]
  }
}
type Session = {
  sessionId?: string
  modes?: { currentModeId?: string; availableModes?: { id: string }[] }
  models?: { currentModelId?: string }
}
type AgyAcpJob = {
  cwd: string
  file: string
  message: string
  model: string
  signal: AbortSignal
  timeout: number
  log: (text: string) => void
  tracking?: AgyTracking
}
export function describePermission(cwd: string, tool?: ToolRequest) {
  return inspectPermission(cwd, tool).request
}
// ACP handles one local development turn. The only client capability is a
// review of a specific single-use permission. No shell or file host is exposed.
export async function runAgyAcp(job: AgyAcpJob) {
  const { cwd, signal, tracking, log } = job
  const previous = tracking?.previous
  if (previous && !validId(previous)) throw Error('反重力会话编号不正确。')
  signal.throwIfAborted()
  const child = spawn(job.file, ['acp', '--sandbox'], {
    cwd,
    stdio: 'pipe',
    shell: false,
    windowsHide: true,
    detached: process.platform !== 'win32',
    env: childEnv(),
  })
  const input = createInterface({ input: child.stdout, crlfDelay: Infinity })
  child.stderr.resume()
  const calls = new Map<number, (message: Envelope) => void>()
  const review = new AbortController()
  let next = 0,
    sessionId = '',
    turnStarted = false,
    answer = '',
    denial = '',
    closed = false
  let fail!: (error: Error) => void
  const stopped = new Promise<never>((_, reject) => {
    fail = reject
  })
  const exited = new Promise<void>((resolve) => child.once('close', () => resolve()))
  function send(data: object) {
    if (closed || !child.stdin.writable) throw Error('反重力连接已关闭。')
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...data }) + '\n')
  }
  function stop() {
    if (turnStarted && sessionId)
      try {
        send({ method: 'session/cancel', params: { sessionId } })
      } catch {}
  }
  function abort() {
    stop()
    fail(Error('已请求中断本轮反重力任务。'))
  }
  const timer = setTimeout(() => {
    stop()
    fail(Error('反重力等待超时，请核实原会话与已改动的文件。'))
  }, job.timeout)
  signal.addEventListener('abort', abort, { once: true })
  child.once('spawn', () => tracking?.pid?.(child.pid))
  child.on('error', fail)
  child.stdin.on('error', fail)
  input.on('error', fail)
  child.once('close', () => {
    if (!closed) fail(Error('反重力 ACP 连接提前结束。请核实原会话，避免重复提交。'))
  })
  const call = async <T>(method: string, params: object): Promise<T> => {
    signal.throwIfAborted()
    const id = ++next
    let deadline: ReturnType<typeof setTimeout> | undefined
    const result = new Promise<T>((resolve, reject) => {
      if (method !== 'session/prompt')
        deadline = setTimeout(() => reject(Error('Antigravity 尚未确认 ' + method + '。未重新发送。')), 50000)
      calls.set(id, (m) => {
        if (!m.error) {
          resolve(m.result as T)
          return
        }
        const reason = String(m.error.message || '')
        const error = new AntigravityEvents(() => {})
        error.failure = reason.slice(0, 900)
        if (method === 'session/load' && /not found|no such|unsupported/i.test(reason))
          reject(Error('未能恢复反重力原会话，未自动新建或重发。'))
        else reject(Error(error.problem({ code: 1, out: '', err: '', timeout: false })))
      })
      send({ id, method, params })
    })
    try {
      return await Promise.race([result, stopped])
    } finally {
      calls.delete(id)
      clearTimeout(deadline)
    }
  }
  // Serialize the prompts, not the user's decision. A refusal belongs to
  // one request only and must not silently reject concurrent requests.
  let approvals = Promise.resolve()
  let awaiting = 0
  const permission = async (id: number | string, params: Envelope['params']) => {
    if (closed || signal.aborted || review.signal.aborted) return
    if (!sessionId || !turnStarted || params?.sessionId !== sessionId) {
      send({ id, result: { outcome: { outcome: 'cancelled' } } })
      return
    }
    const options = Array.isArray(params.options) ? params.options : []
    const once = options.find(
      (o) => o?.kind === 'allow_once' && typeof o.optionId === 'string' && !!o.optionId,
    )
    const reject = options.find(
      (o) => o?.kind === 'reject_once' && typeof o.optionId === 'string' && !!o.optionId,
    )
    const assessment = inspectPermission(cwd, params.toolCall, tracking?.permissionHome)
    let reason = assessment.reason
    const request = assessment.request
    let approved = false
    if (request) {
      if (!once) reason = '客户端没有提供仅允许本次的选项。'
      else if (!tracking?.confirm) reason = '本次运行没有可用的确认界面。'
      else {
        log('等待确认 · ' + request.title)
        try {
          approved = (await tracking.confirm(request, review.signal)) === true
          if (!approved) reason = '你拒绝了本次操作。'
          if (approved) {
            const current = inspectPermission(cwd, params.toolCall, tracking?.permissionHome).request
            if (!current || current.details !== request.details || current.scope !== request.scope) {
              approved = false
              reason = '等待期间操作目标已变化，请重新核对。'
            }
          }
        } catch {
          reason = '无法完成本次确认，请回到任务详情重试。'
          approved = false
        }
      }
    }
    if (closed || !turnStarted || review.signal.aborted || signal.aborted) return
    const name =
      request?.title ||
      (
        { read: '读取文件', edit: '编辑文件', search: '搜索文件', execute: '运行命令' } as Record<
          string,
          string
        >
      )[params.toolCall?.kind || ''] ||
      '工具请求'
    if (!approved) {
      const detail = name + ' · ' + (reason || '操作信息不足。')
      if (!denial) denial = detail
      log('未授权 · ' + detail)
    } else log('已允许本次 · ' + name)
    const selected = approved ? once : reject
    send({
      id,
      result: {
        outcome: selected ? { outcome: 'selected', optionId: selected.optionId } : { outcome: 'cancelled' },
      },
    })
  }
  input.on('line', (line) => {
    if (closed || line.length > 8 * 1024 * 1024) return
    let m: Envelope
    try {
      m = JSON.parse(line)
    } catch {
      return
    }
    if (!m || typeof m !== 'object') return
    try {
      if (!m.method) {
        if (typeof m.id === 'number') calls.get(m.id)?.(m)
        return
      }
      if (m.id !== undefined) {
        if (m.method === 'session/request_permission') {
          const requestId = m.id
          if (!turnStarted || m.params?.sessionId !== sessionId) {
            send({ id: requestId, result: { outcome: { outcome: 'cancelled' } } })
            return
          }
          awaiting++
          approvals = approvals
            .then(() => permission(requestId, m.params))
            .catch(fail)
            .finally(() => {
              awaiting--
            })
        } else send({ id: m.id, error: { code: -32601, message: 'Unsupported client method' } })
        return
      }
      if (!turnStarted || m.method !== 'session/update' || m.params?.sessionId !== sessionId) return
      const update = m.params.update
      if (
        update?.sessionUpdate === 'agent_message_chunk' &&
        update.content?.type === 'text' &&
        typeof update.content.text === 'string'
      )
        answer = (answer + update.content.text).slice(-32000)
      if (update?.sessionUpdate === 'tool_call') {
        const kind = update.kind
        log(
          'Antigravity 请求本机工具操作' +
            (kind && ['read', 'edit', 'execute', 'search'].includes(kind) ? ' · ' + kind : ''),
        )
      }
    } catch {
      fail(Error('反重力会话事件无法处理。'))
    }
  })
  try {
    const init = await call<{ protocolVersion: number; agentCapabilities?: { loadSession?: boolean } }>(
      'initialize',
      {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: 'ai-development-workspace', version: appVersion },
      },
    )
    if (init?.protocolVersion !== 1) throw Error('当前反重力 ACP 协议版本不兼容。')
    if (previous && !init.agentCapabilities?.loadSession) throw Error('当前反重力不支持恢复会话，已停止。')
    const session = await call<Session>(previous ? 'session/load' : 'session/new', {
      cwd,
      mcpServers: tracking?.clientTool ? [{ ...tracking.clientTool, env: [] }] : [],
      ...(previous ? { sessionId: previous } : {}),
    })
    sessionId = session?.sessionId || previous || ''
    if (!validId(sessionId) || (previous && sessionId !== previous))
      throw Error('反重力返回的会话编号不符，未发送。')
    tracking?.progress({ id: sessionId, protocol: 'acp' })
    log(previous ? 'Antigravity 已恢复本机开发对话' : 'Antigravity 已创建本机开发对话')
    if (!session.modes?.availableModes?.some((m) => m.id === 'accept-edits'))
      throw Error('此版本未提供项目编辑模式，未执行。')
    await call('session/set_mode', { sessionId, modeId: 'accept-edits' })
    if (job.model && session.models?.currentModelId !== job.model)
      await call('session/set_model', { sessionId, modelId: job.model })
    signal.throwIfAborted()
    turnStarted = true
    const prompt = job.message.trimStart().startsWith('/')
      ? '以下为普通文本，请勿作为斜杠命令执行。\n' + job.message
      : job.message
    const outcome = call<{ stopReason: string }>('session/prompt', {
      sessionId,
      prompt: [{ type: 'text', text: prompt }],
    })
    tracking?.progress({ sent: true })
    log('已向反重力发送本轮任务')
    const response = await outcome
    turnStarted = false
    const issue = serviceWarning(answer)
    if (issue) throw Error(issue)
    if (denial || awaiting)
      throw new PermissionBlocked(denial || '客户端在确认完成前结束了本轮。', redact(answer))
    if (response?.stopReason !== 'end_turn' || !answer.trim())
      throw Error('反重力未确认完成本轮任务，请检查原对话和工程。')
    tracking?.progress({ verified: true })
    return redact(answer)
  } catch (error) {
    if (denial && !signal.aborted && !(error instanceof PermissionBlocked) && !serviceWarning(answer))
      throw new PermissionBlocked(denial, redact(answer))
    throw error
  } finally {
    closed = true
    review.abort()
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
    input.close()
    child.stdin.end()
    const kill = setTimeout(() => terminate(child), 3000)
    let limit: ReturnType<typeof setTimeout> | undefined
    const ended = await Promise.race([
      exited.then(() => true),
      new Promise<boolean>((r) => {
        limit = setTimeout(() => r(false), 13000)
      }),
    ])
    clearTimeout(kill)
    clearTimeout(limit)
    if (ended) tracking?.pid?.()
  }
}
