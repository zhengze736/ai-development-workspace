import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { Socket } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { sessionId, type DesktopJob } from './desktop-job'
import { readSmall, redact } from './files'

export const deepseekHome = () => process.env.DSH_HOME || join(homedir(), '.dsh')
const sign = (secret: string, value: string) => createHmac('sha256', secret).update(value).digest('hex')
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const unavailable = 'DeepSeek 桌面扩展未就绪，未发送需求。请确认应用已启动和扩展已启用，然后重新发送。'
const uncertain = '连接中断，无法确认 DeepSeek 是否已收到。请先核对原对话，工作台没有重复发送。'
const incomplete = 'DeepSeek 已接收本轮消息，回复连接中断。请打开原对话查看进度，勿再次发送。'
type Endpoint = { id: string; secret: string }
function endpoint(home: string): Endpoint | undefined {
  try {
    const { id, secret, version } = JSON.parse(readSmall(join(home, 'adw-desktop', 'connection.json'), 1024))
    if (
      version === 1 &&
      typeof id === 'string' &&
      uuid.test(id) &&
      typeof secret === 'string' &&
      /^[a-f0-9]{64}$/.test(secret)
    )
      return { id, secret }
  } catch {
    /* the desktop extension replaces this file on each startup */
  }
}
type Job = Pick<
  DesktopJob,
  | 'cwd'
  | 'previous'
  | 'open'
  | 'log'
  | 'progress'
  | 'signal'
  | 'timeout'
  | 'message'
  | 'mode'
  | 'launchDeepSeek'
> & { newSocket?: () => Socket }
type Link = 'task' | 'focus' | 'probe' | 'history'
type Transport = {
  id?: string
  workspace?: string
  turn?: string
  reply?: string
  visible?: boolean
  dispatched?: string
  canWatch?: boolean
}
type Outcome = { retry: true } | { retry: false; answer: string }

// A fresh socket per connection. Attach error and close handlers before connecting.
// No readline Interface: it also emits a separate "error" when a pipe disappears.
function exchange(
  job: Job,
  link: Link,
  config: Endpoint,
  ref: Transport,
  key: string,
  deadline: number,
  pairedBy: number,
): Promise<Outcome> {
  const { signal, progress, log, previous } = job
  const watch = !!ref.dispatched
  const { id, secret } = config
  if (watch && id !== ref.dispatched) throw Error(ref.turn ? incomplete : uncertain)
  return new Promise<Outcome>((resolve, reject) => {
    const socket = job.newSocket?.() || new Socket()
    let done = false,
      paired = false,
      hasSession = false,
      visible = false,
      sent = false,
      raw = ''
    let timer = setTimeout(
      () => lost(),
      Math.max(1, Math.min(5500, pairedBy - Date.now(), deadline - Date.now())),
    )
    function finish(error?: Error, result?: Outcome) {
      if (done) return
      done = true
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      socket.setTimeout(0)
      if (!socket.writableEnded) socket.destroy()
      if (error) reject(error)
      else resolve(result!)
    }
    function lost() {
      if (done) return
      if (signal.aborted) return abort()
      if (!ref.dispatched || ref.canWatch) return finish(undefined, { retry: true })
      finish(Error(ref.turn ? incomplete : uncertain))
    }
    function abort() {
      if (done) return
      if (paired && ref.canWatch && socket.writable) {
        try {
          socket.end(JSON.stringify({ cancel: key }) + '\n')
          socket.destroySoon()
        } catch {
          socket.destroy()
        }
      }
      finish(Error(ref.dispatched ? '已停止等待 DeepSeek，请先核实原对话。' : '已停止连接，未发送需求。'))
    }
    function read(line: string) {
      if (done) return
      if (line.length > 300000) throw Error('DeepSeek 响应过长。')
      const data = JSON.parse(line)
      if (!paired) {
        if (
          !uuid.test(data?.challenge) ||
          typeof data.proof !== 'string' ||
          !/^[0-9a-f]{64}$/.test(data.proof) ||
          !timingSafeEqual(Buffer.from(sign(secret, 'dsh:' + data.challenge)), Buffer.from(data.proof))
        )
          throw Error('本机扩展身份校验失败。请重新启动 DeepSeek 并核对扩展。')
        paired = true
        clearTimeout(timer)
        timer = setTimeout(
          () =>
            finish(Error(ref.turn ? incomplete : ref.dispatched ? uncertain : '连接已超时，未发送需求。')),
          Math.max(1, deadline - Date.now()),
        )
        signal.throwIfAborted()
        if (link === 'probe')
          return finish(undefined, {
            retry: false,
            answer:
              data.reconnect === 1
                ? data.history === 1
                  ? '桌面扩展已连接，支持断线续接和原对话核对。未发送消息。'
                  : '桌面扩展已连接，支持断线续接。未发送消息。'
                : '桌面扩展已连接。更新扩展后可支持发送后的断线续接。未发送消息。',
          })
        if (link === 'history' && data.history !== 1)
          throw Error('当前扩展仅支持打开原对话。请在设置中更新 DeepSeek 扩展。')
        if (watch && data.reconnect !== 1) throw Error(ref.turn ? incomplete : uncertain)
        const payload = JSON.stringify(
          watch
            ? { action: 'watch', deliveryId: key, cwd: job.cwd }
            : {
                action:
                  link === 'history'
                    ? 'history'
                    : link === 'focus'
                      ? 'open'
                      : previous?.id
                        ? 'resume'
                        : 'start',
                session: previous?.id,
                workspace: previous?.id ? previous.workspace : undefined,
                cwd: job.cwd,
                ...(link === 'focus' || link === 'history'
                  ? {}
                  : { message: job.message, mode: job.mode, deliveryId: key }),
              },
        )
        if (link === 'task' && !watch) {
          // Persist the uncertain window *before* writing. A crash here must never imply non-delivery.
          ref.dispatched = id
          ref.canWatch = data.reconnect === 1
          progress({ delivery: 'sending', deliveryId: key, reconnectable: ref.canWatch })
        }
        const envelope = { payload, signature: sign(secret, 'adw:' + data.challenge + ':' + payload) }
        socket.write(JSON.stringify(envelope) + '\n')
        socket.setTimeout(Math.max(1, Math.min(35000, deadline - Date.now())))
        return
      }
      if (data.type === 'error') {
        if (data.submitted === false && !ref.turn && ref.canWatch) progress({ delivery: 'not-sent' })
        throw Error(redact(String(data.message)).slice(0, 340) || 'DeepSeek 返回异常，需核对原会话。')
      }
      if (link === 'history') {
        if (
          data.type !== 'history' ||
          data.id !== previous?.id ||
          data.workspace !== previous?.workspace ||
          !Array.isArray(data.turns) ||
          data.turns.length > 8
        )
          throw Error('DeepSeek 返回了错配的会话，未显示内容。')
        return finish(undefined, { retry: false, answer: line })
      }
      if (data.type === 'session' && !hasSession) {
        const sid = sessionId('deepseek', data.id)
        if (
          (previous?.id && sid !== previous.id) ||
          (ref.id && sid !== ref.id) ||
          typeof data.workspace !== 'string' ||
          !data.workspace ||
          data.workspace.length > 150 ||
          (ref.workspace && data.workspace !== ref.workspace) ||
          (previous?.workspace && previous.workspace !== data.workspace)
        )
          throw Error('DeepSeek 返回了不同的工作区或会话。')
        hasSession = true
        if (!ref.id) {
          ref.id = sid
          ref.workspace = data.workspace
          progress({ id: sid, workspace: data.workspace })
          log('DeepSeek 已确认工作区和会话')
        }
      } else if (data.type === 'visible' && hasSession && !visible) {
        visible = true
        if (!ref.visible) {
          ref.visible = true
          progress({ visible: true })
          log('DeepSeek 客户端已打开会话')
        }
      } else if (data.type === 'sent' && visible && !sent && link === 'task') {
        if (
          typeof data.turn !== 'string' ||
          !data.turn.trim() ||
          data.turn.length > 120 ||
          (ref.turn && ref.turn !== data.turn)
        )
          throw Error('DeepSeek 轮次不匹配。')
        sent = true
        if (!ref.turn) {
          ref.turn = data.turn
          progress({ sent: true, turn: ref.turn, delivery: 'received' })
          log('DeepSeek 已接收本轮消息')
        } else progress({ delivery: 'received' })
        socket.setTimeout(Math.max(1, deadline - Date.now()))
      } else if (data.type === 'answer' && sent && typeof data.reply === 'string') {
        ref.reply = redact(data.reply).slice(-32000)
      } else if (data.type === 'done' && visible && (link === 'focus' || (sent && ref.reply?.trim()))) {
        finish(undefined, { retry: false, answer: ref.reply || '' })
      } else throw Error('DeepSeek 扩展未按顺序确认会话和消息。')
    }
    socket.on('error', lost)
    socket.on('end', lost)
    socket.on('close', lost)
    socket.on('timeout', lost)
    socket.setEncoding('utf8')
    socket.on('data', (chunk) => {
      if (done) return
      raw += chunk
      try {
        for (let index = raw.indexOf('\n'); index >= 0 && !done; index = raw.indexOf('\n')) {
          const line = raw.slice(0, index).trim()
          raw = raw.slice(index + 1)
          if (line) read(line)
        }
        if (raw.length > 300000) throw Error('DeepSeek 数据超出上限。')
      } catch (err) {
        finish(
          err instanceof SyntaxError
            ? Error('DeepSeek 响应无法识别，请核对扩展版本。')
            : err instanceof Error
              ? err
              : Error('DeepSeek 响应异常。'),
        )
      }
    })
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) return abort()
    try {
      socket.connect('\\\\.\\pipe\\adw-dsh-' + id)
    } catch {
      lost()
    }
  })
}

export async function readDeepSeekHistory(
  cwd: string,
  previous: import('../shared/model').Conversation,
  home = deepseekHome(),
): Promise<import('../shared/model').CodexHistory> {
  const id = sessionId('deepseek', previous.id)
  if (previous.provider !== 'deepseek' || !previous.workspace || !previous.sent)
    throw Error('尚未确认这段对话的归属。')
  const config = endpoint(home)
  if (!config) throw Error('请先启动 DeepSeek 并连接桌面扩展。')
  const deadline = Date.now() + 8500
  const result = await exchange(
    {
      cwd,
      previous,
      mode: 'analyze',
      timeout: 8500,
      message: '',
      signal: AbortSignal.timeout(8600),
      open: async () => {},
      log: () => {},
      progress: () => {},
    },
    'history',
    config,
    {},
    randomUUID(),
    deadline,
    deadline,
  )
  if (result.retry) throw Error('DeepSeek 读取中断，请在原应用核对。')
  const page = JSON.parse(result.answer)
  const turns = page.turns.map((row: Record<string, unknown>) => {
    if (
      !row ||
      typeof row.id !== 'string' ||
      !/^[a-zA-Z0-9_:-]{1,128}$/.test(row.id) ||
      typeof row.prompt !== 'string' ||
      typeof row.reply !== 'string'
    )
      throw Error('对话格式已变化，请更新扩展。')
    return {
      id: row.id,
      prompt: redact(row.prompt).slice(0, 3200),
      reply: redact(row.reply)
        .replace(/\s*ADW_(READY|BLOCKED)\s*$/, '')
        .slice(0, 12000),
      completed: row.completed === true,
      time: typeof row.time === 'number' && Number.isFinite(row.time) ? row.time : undefined,
    }
  })
  return { id, title: 'DeepSeek', updated: Date.now(), turns, more: page.more === true }
}

async function openWithin(fn: () => Promise<unknown>, signal: AbortSignal, ms: number) {
  const bound = new AbortController()
  try {
    return await Promise.race([
      Promise.resolve()
        .then(fn)
        .then(
          (result) => result !== false,
          () => false,
        ),
      wait(ms, false, { signal: AbortSignal.any([signal, bound.signal]) }),
    ])
  } finally {
    bound.abort()
  }
}
async function transfer(job: Job, link: Link, home: string) {
  const { signal, log, progress } = job
  signal.throwIfAborted()
  const previous = job.previous?.id && sessionId('deepseek', job.previous.id)
  if (link === 'focus' && !previous) throw Error('当前任务没有 DeepSeek 会话。')
  const started = Date.now(),
    deadline = started + job.timeout
  const expires = Math.min(deadline, started + 45000)
  const key = randomUUID(),
    ref: Transport = {}
  let attempts = 0,
    recoverUntil = 0,
    pass = 0,
    fallback = false,
    lastLog = 0
  const opened = await openWithin(() => job.open('dsh://open'), signal, Math.min(3500, job.timeout))
  if (opened) progress({ opened: true })
  log(opened ? '已请求打开 DeepSeek Harness，正在等待桌面扩展' : '应用链接未确认，正在检查本机桌面连接')
  while (Date.now() < (recoverUntil || expires)) {
    signal.throwIfAborted()
    const config = endpoint(home)
    if (config) {
      const result = await exchange(job, link, config, ref, key, deadline, recoverUntil || expires)
      if (!result.retry) {
        if (link === 'task') progress({ verified: true, delivery: 'complete' })
        return result.answer
      }
    }
    if (ref.dispatched) {
      if (!ref.canWatch) break
      if (!recoverUntil) recoverUntil = Math.min(Date.now() + 12000, deadline)
      if (++pass > 7) break
      if (pass === 1) {
        log('正在重新连接本轮回复，不会再次发送需求')
        progress({ delivery: 'reconnecting' })
      }
    } else {
      attempts++
      if (!fallback && job.launchDeepSeek && (!opened || Date.now() - started >= 6500)) {
        fallback = true
        const launched = await openWithin(
          job.launchDeepSeek,
          signal,
          Math.max(1, Math.min(3000, expires - Date.now())),
        )
        if (launched) {
          progress({ opened: true })
          log('已通过本机安装位置唤起 DeepSeek，等待扩展就绪')
        }
      }
      if ((attempts > 1 || Date.now() - started > 1200) && Date.now() - lastLog > 5500) {
        lastLog = Date.now()
        progress({ delivery: 'connecting', connectAttempt: attempts })
        log('桌面通道尚未就绪，正在自动重连（第 ' + attempts + ' 次），未发送需求')
      }
    }
    const remaining = (recoverUntil || expires) - Date.now()
    if (remaining <= 0) break
    await wait(
      Math.min(remaining, Math.min(1600, 150 * 2 ** Math.min(4, ref.dispatched ? pass - 1 : attempts - 1))),
      undefined,
      { signal },
    )
  }
  throw Error(ref.dispatched ? (ref.turn ? incomplete : uncertain) : unavailable)
}
export function runDeepSeekDesktop(job: Job, focusOnly = false, home = deepseekHome()) {
  return transfer(job, focusOnly ? 'focus' : 'task', home)
}
export function probeDeepSeekDesktop(
  open: Job['open'],
  launchDeepSeek?: Job['launchDeepSeek'],
  home = deepseekHome(),
  timeout = 30000,
) {
  return transfer(
    {
      open,
      launchDeepSeek,
      cwd: home,
      mode: 'analyze',
      timeout,
      message: '',
      log: () => {},
      progress: () => {},
      signal: AbortSignal.timeout(timeout + 1000),
    },
    'probe',
    home,
  )
}
