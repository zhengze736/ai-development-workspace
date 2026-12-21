import { createHmac, timingSafeEqual } from 'node:crypto'
import { createConnection } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as wait } from 'node:timers/promises'
import { sessionId, type DesktopJob } from './desktop-job'
import { readSmall, redact } from './files'

export const deepseekHome = () => process.env.DSH_HOME || join(homedir(), '.dsh')
const sign = (secret: string, value: string) => createHmac('sha256', secret).update(value).digest('hex')
const unavailable =
  '未连接 DeepSeek 桌面扩展。请在「AI 与设置 → DeepSeek Harness」安装扩展并重启应用，未发送需求。'
function endpoint(home: string) {
  try {
    const { id, secret, version } = JSON.parse(readSmall(join(home, 'adw-desktop', 'connection.json'), 1024))
    if (
      version === 1 &&
      typeof id === 'string' &&
      /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id) &&
      typeof secret === 'string' &&
      /^[a-f0-9]{64}$/.test(secret)
    )
      return { id, secret }
  } catch {}
}
type Job = Pick<
  DesktopJob,
  'cwd' | 'previous' | 'open' | 'log' | 'progress' | 'signal' | 'timeout' | 'message' | 'mode'
>
export async function runDeepSeekDesktop(job: Job, focusOnly = false, home = deepseekHome()) {
  const { signal, progress, log } = job
  signal.throwIfAborted()
  const previous = job.previous?.id && sessionId('deepseek', job.previous.id)
  if (focusOnly && !previous) throw Error('当前任务没有 DeepSeek 会话。')
  await job.open('dsh://open')
  progress({ opened: true })
  log('已请求打开 DeepSeek Harness，正在等待桌面扩展')
  const expires = Date.now() + Math.min(22000, job.timeout)
  while (Date.now() < expires) {
    signal.throwIfAborted()
    const config = endpoint(home)
    if (config) {
      const { id, secret } = config
      const reply = await new Promise<string | undefined>((resolve, reject) => {
        const socket = createConnection('\\\\.\\pipe\\adw-dsh-' + id)
        const lines = createInterface({ input: socket })
        let paired = false,
          finished = false,
          received = '',
          bound = '',
          sent = false,
          visible = false
        const finish = (err?: Error, value?: string) => {
          if (finished) return
          finished = true
          clearTimeout(timer)
          signal.removeEventListener('abort', abort)
          lines.close()
          socket.destroy()
          if (err) reject(err)
          else resolve(value)
        }
        const abort = () => finish(Error('已停止等待 DeepSeek，请核实原对话状态。'))
        const timer = setTimeout(() => finish(Error('等待 DeepSeek 超时，请先核对原会话。')), job.timeout)
        signal.addEventListener('abort', abort, { once: true })
        socket.setTimeout(7000, () => finish(Error('DeepSeek 扩展没有响应。')))
        socket.on('error', () => (paired ? finish(Error('扩展连接已中断，请先核对原会话。')) : finish()))
        socket.on('close', () => finish(Error('DeepSeek 扩展连接提前结束，请先核对原会话。')))
        lines.on('line', (line) => {
          if (finished) return
          try {
            if (line.length > 300000) throw Error('DeepSeek 响应过长。')
            const data = JSON.parse(line)
            if (!paired) {
              const expected = sign(secret, 'dsh:' + data.challenge)
              if (
                typeof data.proof !== 'string' ||
                !/^[0-9a-f]{64}$/.test(data.proof) ||
                !timingSafeEqual(Buffer.from(expected), Buffer.from(data.proof))
              )
                throw Error('本机扩展身份校验失败，未发送需求。')
              paired = true
              socket.setTimeout(0)
              const payload = JSON.stringify({
                action: focusOnly ? 'open' : previous ? 'resume' : 'start',
                session: previous,
                workspace: previous ? job.previous?.workspace : undefined,
                cwd: job.cwd,
                ...(focusOnly ? {} : { message: job.message, mode: job.mode }),
              })
              signal.throwIfAborted()
              socket.write(
                JSON.stringify({
                  payload,
                  signature: sign(secret, 'adw:' + data.challenge + ':' + payload),
                }) + '\n',
              )
              return
            }
            if (data.type === 'error') throw Error(redact(String(data.message)).slice(0, 340))
            if (data.type === 'session') {
              bound = sessionId('deepseek', data.id)
              if (previous && bound !== previous) throw Error('DeepSeek 返回了不同的会话。')
              progress({ id: bound, workspace: String(data.workspace).slice(0, 150) })
              log('DeepSeek 已确认工作区和会话')
            } else if (data.type === 'visible' && bound) {
              visible = true
              progress({ visible: true })
              log('DeepSeek 客户端已打开会话')
            } else if (data.type === 'sent' && visible && !focusOnly) {
              sent = true
              progress({ sent: true, turn: String(data.turn).slice(0, 120) })
              log('DeepSeek 已接收本轮消息')
            } else if (data.type === 'answer' && sent && typeof data.reply === 'string')
              received = redact(data.reply).slice(-32000)
            else if (data.type === 'done' && visible && (focusOnly || received.trim()))
              finish(undefined, received)
            else throw Error('DeepSeek 扩展未按顺序确认会话和消息。')
          } catch (e) {
            finish(e instanceof Error ? e : Error('DeepSeek 消息无效。'))
          }
        })
      })
      if (reply !== undefined) {
        if (!focusOnly) progress({ verified: true })
        return reply
      }
    }
    await wait(400, undefined, { signal })
  }
  throw Error(unavailable)
}
