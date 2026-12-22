// Only the three scoped Obsidian tools are callable from this module. No renderer-supplied
// server URLs, tokens, tool names, file names, command lines or global configuration edits.
import { createHash, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { readFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parse as parseToml } from 'smol-toml'
import { appVersion } from '../shared/release'
import { childEnv } from './processes'
import { safeChild, readSmall, noLink, localFolder, digest } from './files'
import { httpJSON, loopback } from './local-http'
import type { Locations } from './personal-memory'
import type { MemoryChannel, Source } from '../shared/knowledge'

const names = ['obsidian_validate_note_proposal', 'obsidian_read_note', 'obsidian_create_note'] as const
const anchor = 'Codex-Memory/00-Global/codex-global-rules.md'
type Json = Record<string, unknown>
type Tool = (typeof names)[number]
type Wire = {
  exchange: (msg: Json, version: string) => Promise<unknown>
  close: () => Promise<void>
}
export function configuredAddress(env: Locations) {
  const filename = safeChild(env.home, '.codex/config.toml')
  if (!existsSync(filename)) return
  const tables = parseToml(readSmall(filename, 1024 * 1024), { maxDepth: 40 }).mcp_servers as
    Record<string, Json> | undefined
  const server = tables?.obsidian_memory
  if (!server || server.enabled === false) return
  if (server.bearer_token_env_var !== 'OBSIDIAN_API_KEY' || typeof server.url !== 'string')
    throw Error('请检查本机 Codex 的 obsidian_memory 配置。')
  const url = loopback(server.url)
  if (!/^http:\/\/(?:127\.0\.0\.1|\[::1\]):\d+\/mcp$/.test(url))
    throw Error('仅连接本机 obsidian_memory 的 /mcp 服务。')
  return url
}
export function memoryRuntime(env: Locations) {
  const root = resolve(env.source, '../../obsidian-3.11.6/runtime')
  return {
    node: join(env.source, 'node.exe'),
    module: join(root, 'enquire.mjs'),
    manifest: join(root, 'runtime.json'),
  }
}
function webWire(url: string, env: Locations): Wire {
  // An isolated verification profile must never inherit the user's token.
  const token = env.isolated ? undefined : process.env.OBSIDIAN_API_KEY
  if (!token || token.includes('\r') || token.includes('\n'))
    throw Error('未检测到本机 Obsidian MCP 授权。请核对原配置，或使用工作台内置服务。')
  let id: string | undefined,
    version = '2025-06-18'
  const headers = () => ({
    Authorization: 'Bearer ' + token,
    'MCP-Protocol-Version': version,
    ...(id ? { 'Mcp-Session-Id': id } : {}),
  })
  return {
    async exchange(msg, protocol) {
      version = protocol
      const response = await httpJSON(url, { headers: headers(), body: msg, timeout: 11000 })
      if (response.session && id && response.session !== id) throw Error('Obsidian 会话已变化，请重新连接。')
      if (response.session) id = response.session
      return response.body
    },
    async close() {
      if (id) await httpJSON(url, { method: 'DELETE', headers: headers(), timeout: 2600 }).catch(() => {})
    },
  }
}
function localWire(root: string, env: Locations): Wire {
  const entry = memoryRuntime(env)
  if (!existsSync(entry.module) || !existsSync(entry.node) || !existsSync(entry.manifest))
    throw Error('尚未准备内置 Obsidian MCP。请检查工作台安装或运行 npm run tools:prepare。')
  const manifest = JSON.parse(readSmall(entry.manifest))
  if (
    manifest.version !== '3.11.6' ||
    !noLink(entry.node).isFile() ||
    !noLink(entry.module).isFile() ||
    noLink(entry.module).size > 25e6 ||
    createHash('sha256').update(readFileSync(entry.module)).digest('hex') !== manifest.digest
  )
    throw Error('内置记忆服务版本或内容已变化。')
  const child = spawn(
    entry.node,
    [
      entry.module,
      'serve',
      '--vault',
      root,
      '--enable-write',
      '--read-paths',
      'Codex-Memory/**',
      '--enabled-tools',
      ...names,
    ],
    { cwd: root, stdio: 'pipe', env: childEnv(), windowsHide: true, shell: false },
  )
  let stopped = false
  let joined = ''
  type Waiting = {
    id: unknown
    ok: (v: unknown) => void
    bad: (e: Error) => void
    timer: ReturnType<typeof setTimeout>
  }
  let pending: Waiting | undefined
  const fail = () => {
    if (stopped) return
    stopped = true
    if (pending) {
      clearTimeout(pending.timer)
      pending.bad(Error('内置记忆服务未响应，请重新连接。'))
      pending = undefined
    }
    if (child.exitCode === null) child.kill()
  }
  const exited = new Promise<void>((ok) =>
    child.once('close', () => {
      fail()
      ok()
    }),
  )
  child.on('error', fail)
  child.stderr.on('error', fail)
  child.stderr.resume()
  child.stdin.on('error', fail)
  child.stdout.on('error', fail)
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk) => {
    joined += chunk
    if (joined.length > 2000000) return fail()
    try {
      let split: number
      while ((split = joined.indexOf('\n')) >= 0) {
        const line = joined.slice(0, split).trim()
        joined = joined.slice(split + 1)
        if (!line) continue
        const v = JSON.parse(line)
        if (pending && pending.id === v.id) {
          clearTimeout(pending.timer)
          pending.ok(v)
          pending = undefined
        }
      }
    } catch {
      fail()
    }
  })
  return {
    exchange(msg) {
      if (stopped || pending) throw Error('内置记忆服务不可用，请重试。')
      return new Promise((ok, bad) => {
        if (msg.id) pending = { ok, bad, id: msg.id, timer: setTimeout(fail, 18000) }
        child.stdin.write(JSON.stringify(msg) + '\n', (err) => {
          if (err) fail()
          else if (!msg.id) ok(null)
        })
      })
    },
    async close() {
      if (child.stdin.writable) child.stdin.end()
      const timeout = setTimeout(fail, 1200)
      await exited
      clearTimeout(timeout)
    },
  }
}
function decode(raw: Json) {
  if (raw.isError) throw Error('Obsidian 拒绝了该操作，请检查笔记库和写入权限。')
  if (raw.structuredContent && typeof raw.structuredContent === 'object') return raw.structuredContent as Json
  if (!Array.isArray(raw.content)) throw Error('Obsidian 工具没有返回内容。')
  const content = raw.content.find((x) => x.type === 'text')?.text
  if (typeof content !== 'string') throw Error('未取得 Obsidian 工具结果。')
  try {
    return JSON.parse(content) as Json
  } catch {
    throw Error('Obsidian 的返回格式不兼容。')
  }
}
export type NoteBody = { rel: string; note: string }
const normalized = (s: string) =>
  s
    .replace(/^\uFEFF/, '')
    .replaceAll('\r\n', '\n')
    .trim()
function same(a: unknown, b: string) {
  return typeof a === 'string' && normalized(a) === normalized(b)
}
export async function executeNote(
  channel: MemoryChannel,
  env: Locations,
  source: Source,
  body?: NoteBody,
  confirm = () => {},
) {
  const home = localFolder(source.path)
  const external = channel === 'codex'
  if (!source.available || source.mode === 'off' || source.type !== (external ? 'codex' : 'private'))
    throw Error('请先启用对应的个人记忆库。')
  const address = external ? configuredAddress(env) : undefined
  if (external && !address) throw Error('未找到 Codex 已登记的 obsidian_memory 服务。')
  const wire = address ? webWire(address, env) : localWire(home, env)
  let version = '2025-06-18'
  async function rpc(method: string, params: Json = {}, notify = false) {
    const id = notify ? undefined : randomUUID()
    const result = (await wire.exchange({ jsonrpc: '2.0', method, params, id }, version)) as Json
    if (notify) return {}
    if (
      !result ||
      result.id !== id ||
      result.jsonrpc !== '2.0' ||
      result.error ||
      typeof result.result !== 'object' ||
      !result.result
    )
      throw Error('记忆服务没有正确响应 ' + method)
    return result.result as Json
  }
  const tool = async (name: Tool, args: Json) => decode(await rpc('tools/call', { name, arguments: args }))
  try {
    const init = await rpc('initialize', {
      protocolVersion: version,
      capabilities: {},
      clientInfo: { name: 'ai-development-workspace-memory', version: appVersion },
    })
    const v = init.protocolVersion
    if (typeof v !== 'string' || !['2025-03-26', '2025-06-18', '2025-11-25'].includes(v))
      throw Error('记忆服务协议不匹配。')
    version = v
    await rpc('notifications/initialized', {}, true)
    const available = new Set()
    let cursor = ''
    for (let page = 0; page < 6; page++) {
      const list = await rpc('tools/list', cursor ? { cursor } : {})
      if (!Array.isArray(list.tools)) throw Error('无法检查记忆工具。')
      for (const t of list.tools) available.add(t.name)
      if (!list.nextCursor) break
      cursor = String(list.nextCursor).slice(0, 600)
    }
    if (!names.every((name) => available.has(name)))
      throw Error('MCP 缺少校验、读取或新建笔记的权限。未写入。')
    if (external) {
      // Confirm the server points at this same user's configured vault without sending any note body.
      const expected = readSmall(safeChild(home, anchor), 256 * 1024)
      const checked = await tool('obsidian_read_note', { path: anchor })
      const stripped = expected.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')
      if (!same(checked.content, expected) && !same(checked.content, stripped))
        throw Error('MCP 挂载的笔记库与本机 Codex 规则不匹配，未写入。')
    }
    const proposed = body || {
      rel: 'Codex-Memory/10-Shared/ADW-probe-' + randomUUID() + '.md',
      note: '# 工作台连接检查\n\n本次仅做格式校验。',
    }
    const { rel, note } = proposed
    const path = safeChild(home, rel)
    const check = await tool('obsidian_validate_note_proposal', { path: rel, content: note, mode: 'create' })
    if (typeof check.proposed_path !== 'string' || check.proposed_path.replaceAll('\\', '/') !== rel)
      throw Error('校验回执与笔记位置不符。')
    const existed = existsSync(path)
    if (existed && !same(readSmall(path), note)) throw Error('同名笔记已存在且内容不同，未覆盖。')
    if (!existed && (check.ok !== true || !Array.isArray(check.errors) || check.errors.length))
      throw Error('笔记未通过提案校验，请检查标题、正文和引用。')
    if (!body) return { existed: false }
    confirm()
    if (!existed) {
      const verified = safeChild(home, rel)
      if (verified !== path || existsSync(verified)) throw Error('目标已变化，请重新确认。')
      const result = await rpc('tools/call', {
        name: 'obsidian_create_note',
        arguments: { path: rel, content: note, overwrite: false },
      })
      if (result.isError) throw Error('记忆服务未确认写入。请检查权限和同名笔记。')
    }
    const saved = await tool('obsidian_read_note', { path: rel })
    if (!same(saved.content, note) || !same(readSmall(safeChild(home, rel)), note))
      throw Error('未确认本次笔记内容。请首先重新检索原笔记。')
    return { existed, hash: digest(readSmall(path)) }
  } finally {
    await wire.close()
  }
}
