import { spawn } from 'node:child_process'
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { readFileSync } from 'node:fs'
import { childEnv, terminate } from './processes'
import { plain } from './meetings'
import { digest, redact, safeChild, noLink } from './files'
import type { Project } from '../shared/model'
import type { GroupChoice, RequestTrace } from '../shared/coordination'
export function routePath(value: string) {
  const p = plain(value, 240, '网页入口')
  if (
    !/^\/(?!\/)[a-z0-9_./-]*(?:[?#][a-zA-Z0-9_./=%&?~-]*)?$/i.test(p) ||
    p.includes('..') ||
    /%(?:0d|0a|2f|5c)/i.test(p)
  )
    throw Error('请输入本机页面路径，例如 / 或 /#/devices。')
  return p
}
export function apiPrefix(value: string) {
  const prefix = plain(value, 82, '接口前缀')
  if (!/^\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/i.test(prefix))
    throw Error('接口前缀请使用 /api 或 /api/devices 形式。')
  return prefix
}
// Check one numeric fact on a real request without storing response bodies.
export function responseRule(value: string | undefined, prefix: string) {
  if (value === undefined || value === '') return
  const raw = plain(value, 300, '接口数值检查')
  const parts =
    /^GET\s+(\/[a-zA-Z0-9_/-]+(?:\?[A-Za-z0-9_=&%.-]+)?)\s+([a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z][a-zA-Z0-9_]*){0,4})\s*=\s*(-?\d+(?:\.\d+)?)$/.exec(
      raw,
    )
  if (!parts) throw Error('请输入 GET、接口路径、数值字段和预期，例如 GET /api/devices total = 13。')
  const [, url, field, n] = parts
  const [path, query] = url.split('?')
  if (
    !(path === prefix || path.startsWith(prefix + '/')) ||
    path.includes('//') ||
    path === prefix + '/health' ||
    /password|secret|token|auth|cookie|key|signature/i.test(url + ' ' + field) ||
    !Number.isFinite(Number(n)) ||
    Math.abs(Number(n)) > Number.MAX_SAFE_INTEGER
  )
    throw Error('请核对允许的接口路径和数值。不要填写凭据。')
  const sort = (q: string) => {
    const params = new URLSearchParams(q)
    params.sort()
    return params.toString()
  }
  return {
    raw,
    field,
    expected: Number(n),
    matches: (request: string) =>
      request.split('?')[0] === path &&
      (query === undefined || sort(query) === sort(request.split('?')[1] || '')),
  }
}
export function observeNumber(rule: NonNullable<ReturnType<typeof responseRule>>, json: unknown) {
  let value: unknown = json
  for (const field of rule.field.split('.')) {
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, field)) {
      value = null
      break
    }
    value = (value as Record<string, unknown>)[field]
  }
  const actual = typeof value === 'number' && Number.isFinite(value) ? value : null
  return { field: rule.field, expected: rule.expected, actual, matches: actual === rule.expected }
}
export function serviceFile(project: Project, path: string) {
  const name = plain(path, 158, '本机服务入口')
  if (!/^(?:[\p{L}0-9_-]+\/){0,7}[\p{L}0-9_-]+\.[mc]?js$/u.test(name) || /node_modules|^vendor\//i.test(name))
    throw Error('请选择工程内已有的 Node 服务 js、mjs 或 cjs 文件。')
  const file = safeChild(project.path, name)
  const st = noLink(file)
  if (!st.isFile() || st.size > 2e6) throw Error('服务入口不可用。')
  return { file, name, hash: digest(readFileSync(file)) }
}
export type Bridge = {
  path: string
  token: string
  traces: RequestTrace[]
  forward: (req: IncomingMessage, res: ServerResponse) => Promise<void>
  matches: (path: string) => boolean
  stop: () => void
}
async function freePort() {
  const s = createServer()
  await new Promise<void>((ok, bad) => s.once('error', bad).listen(0, '127.0.0.1', ok))
  const addr = s.address()
  await new Promise<void>((ok) => s.close(() => ok()))
  if (!addr || typeof addr === 'string') throw Error('没有可用的本机端口。')
  return addr.port
}
async function readStream(stream: AsyncIterable<Uint8Array>, max: number) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const a of stream) {
    size += a.length
    if (size > max) throw Error('本机联调响应过大。')
    chunks.push(Buffer.from(a))
  }
  return Buffer.concat(chunks)
}
// Use a fresh socket for each mutation, without redirects or automatic retries.
function writeOnce(url: string, method: string, body: Buffer | undefined, key: string, signal: AbortSignal) {
  return new Promise<{ status: number; data: Buffer }>((ok, bad) => {
    const req = httpRequest(
      url,
      {
        method,
        agent: false,
        signal,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'Content-Length': body?.length || 0,
          'Idempotency-Key': key,
        },
      },
      (res) => {
        readStream(res, 2 * 1024 * 1024).then((data) => ok({ data, status: res.statusCode || 502 }), bad)
      },
    )
    req.once('error', bad)
    req.end(body)
  })
}
export async function startLocalService(
  project: Project,
  choice: GroupChoice,
  node: string,
  signal: AbortSignal,
  onPID?: (pid?: number) => void,
): Promise<Bridge> {
  signal.throwIfAborted()
  const prefix = apiPrefix(choice.prefix)
  const rule = responseRule(choice.responseCheck, prefix)
  let checked = false
  const path = routePath(choice.path)
  const script = serviceFile(project, choice.service)
  if (!node) throw Error('未找到 Node.js。')
  const port = await freePort()
  signal.throwIfAborted()
  const base = 'http://127.0.0.1:' + port,
    token = randomUUID()
  const server = spawn(node, [script.file], {
    cwd: project.path,
    env: {
      ...childEnv(),
      PORT: String(port),
      HOST: '127.0.0.1',
      NODE_ENV: 'test',
      ADW_LOCAL_TEST: '1',
      ADW_SERVICE_ID: token,
    },
    windowsHide: true,
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let fault = '',
    closed = false,
    error = ''
  server.stdout.resume()
  server.stderr.on('data', (chunk) => {
    error = redact(error + String(chunk)).slice(-450)
  })
  server.on('error', (e) => {
    fault = e.message
  })
  server.once('exit', () => {
    closed = true
  })
  onPID?.(server.pid)
  const lifetime = new AbortController()
  const stop = () => {
    if (lifetime.signal.aborted) return
    lifetime.abort()
    signal.removeEventListener('abort', stop)
    onPID?.(undefined)
    if (!closed) terminate(server)
  }
  signal.addEventListener('abort', stop, { once: true })
  try {
    let ready = false
    for (let i = 0; i < 70; i++) {
      signal.throwIfAborted()
      if (closed || fault) throw Error('服务启动失败。' + (fault || error))
      try {
        const res = await fetch(base + prefix + '/health', {
          redirect: 'error',
          signal: AbortSignal.any([signal, AbortSignal.timeout(900)]),
        })
        const result = await readStream(res.body as unknown as AsyncIterable<Uint8Array>, 16384)
        const json = JSON.parse(result.toString())
        if (res.ok && json.adwServiceId === token && json.test === true) {
          ready = true
          break
        }
        if (i > 10) throw Error('服务身份不符')
      } catch {
        /* wait for the specific child, never connect to another server */
      }
      await delay(160, undefined, { signal })
    }
    if (!ready || closed)
      throw Error('未收到本次本机服务回执。请检查 ' + prefix + '/health 的 test 和 adwServiceId。')
    const traces: RequestTrace[] = []
    const pending = new Set<string>()
    const uncertain = new Set<string>()
    const matches = (url: string) =>
      url === prefix || url.startsWith(prefix + '/') || url.startsWith(prefix + '?')
    const forward = async (req: IncomingMessage, res: ServerResponse) => {
      const method = req.method || '',
        url = req.url || '',
        started = Date.now()
      const urlPath = url.split('?')[0]
      if (
        !matches(url) ||
        url.length > 1800 ||
        url.includes('#') ||
        !/^\/[\p{L}0-9_./-]+$/u.test(urlPath) ||
        urlPath.includes('..') ||
        urlPath.includes('//') ||
        urlPath === prefix + '/health' ||
        closed ||
        req.headers['x-adw-preview'] !== token ||
        !['GET', ...(choice.writeApi ? ['POST', 'PUT', 'PATCH', 'DELETE'] : [])].includes(method)
      ) {
        res.writeHead(403)
        res.end()
        return
      }
      if (traces.length >= 200) {
        res.writeHead(429)
        res.end()
        return
      }
      const entry: RequestTrace = { method, path: redact(urlPath).slice(0, 180), status: 0, duration: 0 }
      const record = method === 'GET' && !checked && rule?.matches(url)
      if (record) checked = true
      traces.push(entry)
      let fingerprint = ''
      try {
        const body = method !== 'GET' ? await readStream(req, 256 * 1024) : undefined
        if (body?.length && !/^application\/json(\s*;|$)/i.test(req.headers['content-type'] || ''))
          throw Error('只接受 JSON')
        const current = AbortSignal.any([signal, lifetime.signal, AbortSignal.timeout(8000)])
        let status: number, data: Buffer
        if (method === 'GET') {
          const h = await fetch(base + url, {
            method,
            headers: { accept: 'application/json' },
            redirect: 'error',
            signal: current,
          })
          data = h.body
            ? await readStream(h.body as unknown as AsyncIterable<Uint8Array>, 2 * 1024 * 1024)
            : Buffer.alloc(0)
          status = h.status
        } else {
          if (body?.length) JSON.parse(body.toString())
          const key = digest(JSON.stringify([method, url, digest(body || Buffer.alloc(0))]))
          if (pending.has(key) || uncertain.has(key)) {
            entry.blocked = 'duplicate'
            throw Error('写入未确认，已阻止重复操作。')
          }
          fingerprint = key
          pending.add(key)
          const supplied = req.headers['idempotency-key']
          const requestId =
            typeof supplied === 'string' && /^[a-zA-Z0-9_-]{8,128}$/.test(supplied) ? supplied : randomUUID()
          const outcome = await writeOnce(base + url, method, body, requestId, current)
          status = outcome.status
          data = outcome.data
          if (status >= 500 || status === 408 || (status >= 300 && status < 400)) {
            uncertain.add(key)
            entry.blocked = 'uncertain'
          }
        }
        const result = data.length ? JSON.parse(data.toString()) : null
        if (record && rule && status >= 200 && status < 300) entry.observation = observeNumber(rule, result)
        entry.status = status
        entry.digest = digest(data)
        res.writeHead(status, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        })
        res.end(data)
      } catch {
        if (fingerprint) {
          uncertain.add(fingerprint)
          entry.blocked = 'uncertain'
        }
        entry.status = 502
        res.writeHead(502, { 'Content-Type': 'application/json' })
        res.end('{"error":"local verification unavailable"}')
      } finally {
        if (fingerprint) pending.delete(fingerprint)
        entry.duration = Date.now() - started
      }
    }
    return { token, path, traces, stop, forward, matches }
  } catch (e) {
    stop()
    throw e
  }
}
