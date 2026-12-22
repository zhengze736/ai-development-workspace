import { initializeCodex, UnsupportedHello } from './protocol'
import { tmpdir } from 'node:os'
import { spawn } from 'node:child_process'
import { isAbsolute, relative } from 'node:path'
import type { CodexEntry, CodexHistory, CodexTurn, EngineInfo } from '../shared/model'
import { childEnv, command, terminate } from './processes'
import { sessionId } from './desktop-job'
import { redact } from './files'

type Item = { type: string; text?: string; phase?: string; content?: { type: string; text?: string }[] }
type Turn = { id: string; status: string; completedAt?: number; startedAt?: number; items?: Item[] }
type Thread = {
  id: string
  name?: string
  preview?: string
  cwd: string
  ephemeral?: boolean
  updatedAt?: number
  turns?: Turn[]
}
type ReadMethod = 'initialize' | 'thread/list' | 'thread/read' | 'thread/turns/list'
type Read = <T>(method: ReadMethod, params: object) => Promise<T>
type Response = { id: number; result?: unknown; error?: { code: number }; method?: string }

const maxTurns = 8
const offline = '未读到 Codex 的本地记录。请核对客户端、账号和会话编号，或打开原对话。'
const unsupported = new Error('当前 Codex 版本不支持此查询。请更新 CLI 后重试。')

// A separate, read-only client. It never resumes, subscribes to or sends a turn.
// Bound even a partial line. Tool results, raw errors and reasoning stay out of the renderer and logs.
async function withReader<T>(engine: EngineInfo, cwd: string, use: (read: Read) => Promise<T>) {
  const spec = command(engine, ['app-server'])
  const child = spawn(spec.file, spec.args, {
    cwd,
    shell: false,
    windowsHide: true,
    detached: process.platform !== 'win32',
    env: childEnv(),
    stdio: 'pipe',
  })
  const closed = new Promise<void>((resolve) => child.once('close', () => resolve()))
  let next = 0,
    buffer = '',
    stopped = false
  let callback: ((msg: Response) => void) | undefined
  let fail: ((error: Error) => void) | undefined
  const stop = (message = offline) => {
    stopped = true
    fail?.(Error(message))
  }
  const timer = setTimeout(() => stop('读取 Codex 超时，稍后可直接刷新。'), 20000)
  child.on('error', () => stop())
  child.stdin.on('error', () => stop())
  child.stdout.on('error', () => stop())
  child.once('close', () => stop())
  child.stderr.resume()
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk: string) => {
    if (stopped) return
    buffer += chunk
    if (buffer.length > 24 * 1024 * 1024) return stop('这段对话过大，请打开 Codex 原对话查看。')
    let end
    while ((end = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, end)
      buffer = buffer.slice(end + 1)
      try {
        const msg: Response = JSON.parse(line)
        if (msg?.method && msg.id !== undefined) return stop()
        if (!msg?.method && msg?.id === next) callback?.(msg)
      } catch {
        /* CLI startup logs are not records. */
      }
    }
  })
  const read: Read = <R>(method: ReadMethod, params: object) =>
    new Promise<R>((resolve, reject) => {
      if (stopped || !child.stdin.writable) return reject(Error(offline))
      fail = reject
      callback = (msg) => {
        if (method === 'initialize' && msg.error?.code === -32602)
          reject(new UnsupportedHello('Codex 初始化参数不受支持。'))
        else if (msg.error?.code === -32601) reject(unsupported)
        else if (msg.error || !msg.result) reject(Error(offline))
        else resolve(msg.result as R)
      }
      child.stdin.write(JSON.stringify({ id: ++next, method, params }) + '\n')
    })
  try {
    await initializeCodex((params) => read('initialize', params))
    child.stdin.write('{"method":"initialized","params":{}}\n')
    return await use(read)
  } finally {
    clearTimeout(timer)
    stopped = true
    child.stdin.end()
    const kill = setTimeout(() => terminate(child), 1600)
    await closed
    clearTimeout(kill)
  }
}

export async function probeCodexServer(engine: EngineInfo) {
  return withReader(engine, tmpdir(), async () => true)
}
export function parseThread(text: string) {
  if (typeof text !== 'string') throw Error('请填写 Codex 会话编号或链接。')
  return sessionId('codex', text.trim().replace(/^codex:\/\/threads\//i, '')).toLowerCase()
}

function sameProject(thread: Thread, cwd: string) {
  return (
    thread &&
    !thread.ephemeral &&
    typeof thread.cwd === 'string' &&
    isAbsolute(thread.cwd) &&
    relative(cwd, thread.cwd) === ''
  )
}
function time(value?: number) {
  if (!value || !Number.isFinite(value)) return 0
  return value < 100000000000 ? value * 1000 : value
}
function safeText(text: string, limit: number) {
  const clean = redact(text)
    .replace(/[\u202A-\u202E\u2066-\u2069]/g, '')
    .trim()
  return clean.length > limit ? clean.slice(0, limit) + '…' : clean
}
function displayPrompt(text: string) {
  return safeText(text.split('—— 工作台所选项目与执行范围 ——')[0], 3500)
}
function entry(t: Thread): CodexEntry {
  const title = safeText((t.name || displayPrompt(t.preview || '')).split(/\r?\n/)[0], 84)
  return { id: parseThread(t.id), title: title || '未命名对话', updated: time(t.updatedAt) }
}
function visibleTurn(t: Turn): CodexTurn {
  const items = Array.isArray(t.items) ? t.items : []
  const prompt = items
    .filter((i) => i.type === 'userMessage')
    .flatMap((i) => i.content || [])
    .filter((i) => i.type === 'text' && typeof i.text === 'string')
    .map((i) => i.text)
    .join('\n')
  const answer = items.findLast(
    (i) =>
      i.type === 'agentMessage' && (!i.phase || i.phase === 'final_answer') && typeof i.text === 'string',
  )
  return {
    id: t.id,
    prompt: displayPrompt(prompt),
    reply: answer?.text ? safeText(answer.text.replace(/\s*ADW_(READY|BLOCKED)\s*$/, ''), 20000) : '',
    completed: t.status === 'completed',
    time: time(t.completedAt || t.startedAt),
  }
}

export async function listCodex(engine: EngineInfo, cwd: string) {
  return withReader(engine, cwd, async (read) => {
    const result = await read<{ data: Thread[] }>('thread/list', {
      cwd,
      limit: 30,
      archived: false,
      currentAccountOnly: true,
      sortDirection: 'desc',
      sortKey: 'updated_at',
    })
    if (!Array.isArray(result.data)) throw Error(offline)
    return result.data
      .filter((t) => sameProject(t, cwd))
      .slice(0, 30)
      .map(entry)
  })
}

async function readMetadata(read: Read, cwd: string, id: string, includeTurns = false) {
  const { thread } = await read<{ thread: Thread }>('thread/read', { threadId: id, includeTurns })
  if (!sameProject(thread, cwd) || thread.id !== id)
    throw Error('对话与所选项目目录不匹配，未关联或读取消息。')
  return thread
}
export function getCodexEntry(engine: EngineInfo, cwd: string, value: string) {
  const id = parseThread(value)
  return withReader(engine, cwd, async (read) => entry(await readMetadata(read, cwd, id)))
}
export function readCodexHistory(engine: EngineInfo, cwd: string, value: string): Promise<CodexHistory> {
  const id = parseThread(value)
  return withReader(engine, cwd, async (read) => {
    const thread = await readMetadata(read, cwd, id)
    let data: Turn[], more: boolean
    try {
      const page = await read<{ data: Turn[]; nextCursor?: string }>('thread/turns/list', {
        threadId: id,
        limit: maxTurns,
        sortDirection: 'desc',
        itemsView: 'full',
      })
      if (!Array.isArray(page.data)) throw Error(offline)
      data = page.data.slice(0, maxTurns)
      more = !!page.nextCursor
    } catch (e) {
      if (e !== unsupported) throw e
      const all = (await readMetadata(read, cwd, id, true)).turns || []
      data = all.slice(-maxTurns).reverse()
      more = all.length > maxTurns
    }
    return { ...entry(thread), turns: data.map(visibleTurn), more }
  })
}
