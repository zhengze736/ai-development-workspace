import { appVersion } from '../shared/release'
import { request } from 'node:http'
import { randomUUID } from 'node:crypto'
import type { McpReport } from '../shared/workspace'
import { field, redact } from './files'

export function loopback(value: string) {
  const url = new URL(field(value, 350, '本机地址'))
  if (
    url.protocol !== 'http:' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw Error('只允许本机 HTTP 地址，不可包含凭据、参数或片段。')
  if (url.hostname === 'localhost') url.hostname = '127.0.0.1'
  return url.href.replace(/\/$/, '')
}
// Direct node:http calls, never follow redirects or environment proxy variables.
export async function httpJSON(
  value: string,
  options: {
    method?: string
    body?: unknown
    headers?: Record<string, string>
    timeout?: number
    signal?: AbortSignal
  } = {},
) {
  const url = new URL(loopback(value))
  const data = options.body ? Buffer.from(JSON.stringify(options.body)) : null
  const signal = AbortSignal.any([
    AbortSignal.timeout(options.timeout || 12000),
    ...(options.signal ? [options.signal] : []),
  ])
  return new Promise<{ body: unknown; session?: string }>((yes, no) => {
    const req = request(
      url,
      {
        signal,
        method: options.method || (data ? 'POST' : 'GET'),
        headers: {
          Accept: 'application/json, text/event-stream',
          ...(data ? { 'Content-Type': 'application/json', 'Content-Length': String(data.length) } : {}),
          ...options.headers,
        },
      },
      (res) => {
        const code = res.statusCode || 0
        if (code < 200 || code >= 300) {
          res.destroy()
          no(Error('本机接口返回 HTTP ' + code))
          return
        }
        let text = '',
          bytes = 0
        const session = res.headers['mcp-session-id']
        const finish = (raw: string) => {
          try {
            yes({
              body: raw.trim() ? JSON.parse(raw) : null,
              session: typeof session === 'string' ? session : undefined,
            })
          } catch {
            no(Error('本机接口响应格式错误。'))
          }
        }
        res.setEncoding('utf8')
        res.on('data', (block: string) => {
          text += block
          bytes += Buffer.byteLength(block)
          if (bytes > 2 * 1024 * 1024) {
            no(Error('接口响应超过限制。'))
            res.destroy()
            return
          }
          if (res.headers['content-type']?.includes('text/event-stream')) {
            const frames = text.split(/\r?\n\r?\n/)
            text = frames.pop() || ''
            for (const frame of frames) {
              const payload = frame
                .split(/\r?\n/)
                .filter((line) => line.startsWith('data:'))
                .map((x) => x.slice(5))
                .join('\n')
              if (!payload) continue
              try {
                const v = JSON.parse(payload)
                if (v.id !== undefined) {
                  finish(payload)
                  res.destroy()
                  return
                }
              } catch {
                no(Error('MCP 流数据无效。'))
                res.destroy()
                return
              }
            }
          }
        })
        res.on('error', no)
        res.on('end', () => finish(text))
      },
    )
    req.on('error', (e) => no(signal.aborted ? Error('操作已取消或连接超时。') : e))
    req.end(data)
  })
}
export function mcpSpec(raw: string) {
  const data = JSON.parse(raw)
  if (
    !data ||
    data.transport !== 'streamable-http' ||
    Object.keys(data).some((k) => !['transport', 'name', 'url', 'description'].includes(k))
  )
    throw Error('mcp.json 仅支持 name、description、transport 和 url。请勿包含密钥或命令。')
  return { url: loopback(data.url), name: field(data.name, 80, '服务名') }
}
export async function discover(raw: string): Promise<McpReport> {
  const { url, name } = mcpSpec(raw)
  let sid: string | undefined
  let version = '2025-06-18'
  const headers = () => ({ 'MCP-Protocol-Version': version, ...(sid ? { 'Mcp-Session-Id': sid } : {}) })
  async function rpc(method: string, params: unknown, notification = false) {
    const id = notification ? undefined : randomUUID()
    const r = await httpJSON(url, { body: { jsonrpc: '2.0', method, params, id }, headers: headers() })
    if (r.session && !sid) sid = r.session
    if (notification) return {}
    const v = r.body as { id?: string; jsonrpc?: string; error?: unknown; result?: Record<string, unknown> }
    if (v?.id !== id || v.jsonrpc !== '2.0' || v.error || !v.result) throw Error('服务未正确响应 ' + method)
    return v.result
  }
  try {
    const init = await rpc('initialize', {
      protocolVersion: version,
      capabilities: {},
      clientInfo: { name: 'ai-development-workspace', version: appVersion },
    })
    if (
      typeof init.protocolVersion !== 'string' ||
      !['2025-03-26', '2025-06-18', '2025-11-25'].includes(init.protocolVersion)
    )
      throw Error('不支持该 MCP 协议版本。')
    version = init.protocolVersion
    await rpc('notifications/initialized', {}, true)
    const tools: McpReport['tools'] = []
    let cursor: string | undefined
    for (let i = 0; i < 10; i++) {
      const res = await rpc('tools/list', cursor ? { cursor } : {})
      if (!Array.isArray(res.tools)) throw Error('没有工具清单。')
      for (const tool of res.tools) {
        if (tools.length >= 300) throw Error('工具过多，请限定服务范围。')
        tools.push({
          name: field(tool.name, 175, '工具名'),
          summary: redact(String(tool.description || '')).slice(0, 180),
        })
      }
      if (!res.nextCursor) break
      cursor = field(res.nextCursor, 1000, '分页标识')
      if (i === 9) throw Error('工具清单分页超限。')
    }
    return { url, server: name, version, tools, at: Date.now() }
  } finally {
    if (sid) await httpJSON(url, { method: 'DELETE', headers: headers(), timeout: 2500 }).catch(() => {})
  }
}
