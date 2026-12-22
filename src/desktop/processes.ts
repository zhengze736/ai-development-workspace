import { spawn, execFile, type ChildProcess } from 'node:child_process'
import { delimiter, join, dirname, isAbsolute, basename } from 'node:path'
import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { StringDecoder } from 'node:string_decoder'
import { redact, errorText } from './files'
import type { EngineInfo, Mode } from '../shared/model'
export type ProcessSpec = {
  graph?: boolean
  desktopRuntime?: boolean
  dshHome?: string
  deepseekKey?: boolean
  file: string
  args: string[]
  cwd: string
  input?: string
  timeout?: number
  onLine?: (line: string, stderr: boolean) => void
  onPID?: (pid?: number) => void
  signal?: AbortSignal
}
export type ProcessResult = { code: number | null; out: string; err: string; timeout: boolean }
export type Execute = (spec: ProcessSpec) => Promise<ProcessResult>
const win = process.platform === 'win32'
function search(paths: string[]) {
  for (const dir of (process.env.PATH || '').split(delimiter).slice(0, 160)) {
    const cleaned = dir.replace(/^"|"$/g, '')
    if (!isAbsolute(cleaned) || /^[\\/]{2}/.test(cleaned)) continue
    for (const path of paths) {
      const p = join(cleaned, path)
      try {
        if (statSync(p).isFile()) return p
      } catch {}
    }
  }
  return ''
}
export function findNode() {
  return search([win ? 'node.exe' : 'node'])
}
export function findNpm(node: string) {
  const local = join(dirname(node), 'node_modules/npm/bin/npm-cli.js')
  const cli = existsSync(local) ? local : search(['node_modules/npm/bin/npm-cli.js'])
  if (!cli) throw Error('没有找到 npm。请安装带 npm 的 Node.js。')
  return cli
}
export function validateCodex(path: string) {
  if (!path) return ''
  if (
    !isAbsolute(path) ||
    /^[\\/]{2}/.test(path) ||
    !['codex.exe', 'codex.js', 'codex'].includes(basename(path).toLowerCase()) ||
    !statSync(path).isFile()
  )
    throw Error('请选择本地官方 codex.exe 或 @openai/codex/bin/codex.js。')
  return path
}
export function command(engine: EngineInfo, args: string[]) {
  if (!engine.codex) throw Error('未发现 Codex CLI。请安装并登录，再到 AI 与设置重新检测。')
  if (/\.js$/i.test(engine.codex)) {
    if (!engine.node) throw Error('使用 codex.js 需要 Node.js。')
    return { file: engine.node, args: [engine.codex, ...args] }
  }
  return { file: engine.codex, args }
}
export function childEnv() {
  const env: NodeJS.ProcessEnv = {}
  const allowed =
    /^(appdata|localappdata|windir|systemroot|systemdrive|comspec|path|pathext|home|userprofile|homedrive|homepath|username|userdomain|temp|tmp|programfiles(?:\(x86\))?|programw6432|programdata|allusersprofile|commonprogramfiles(?:\(x86\))?|processor_architecture|number_of_processors|lang|lc_all|term|http_proxy|https_proxy|all_proxy|no_proxy|codex_home|node_extra_ca_certs|ssl_cert_file|proxy|nvm_home|nvm_symlink|git_install_root)$/i
  for (const [k, v] of Object.entries(process.env)) if (allowed.test(k)) env[k] = v
  return { ...env, NO_COLOR: '1', CI: '1', npm_config_update_notifier: 'false' }
}
export function running(pid?: number) {
  if (!pid) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}
export function terminate(child: ChildProcess) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
  if (win) {
    const killer = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe')
    execFile(
      killer,
      ['/PID', String(child.pid), '/T', '/F'],
      { windowsHide: true, timeout: 10000 },
      (err) => {
        if (err && child.exitCode === null) child.kill()
      },
    )
  } else {
    try {
      process.kill(-child.pid, 'SIGTERM')
    } catch {
      child.kill()
    }
  }
}
export const execute: Execute = async (spec) => {
  spec.signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn(spec.file, spec.args, {
      cwd: spec.cwd,
      windowsHide: true,
      detached: !win,
      shell: false,
      stdio: 'pipe',
      env: {
        ...childEnv(),
        ...(spec.graph ? { CODEGRAPH_TELEMETRY: '0', DO_NOT_TRACK: '1' } : {}),
        ...(spec.desktopRuntime ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
        ...(spec.dshHome ? { DSH_HOME: spec.dshHome } : {}),
        ...(spec.deepseekKey && process.env.DEEPSEEK_API_KEY
          ? { DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY }
          : {}),
      },
    })
    let timeout = false,
      err = '',
      out = ''
    const abort = () => terminate(child)
    const timer = setTimeout(() => {
      timeout = true
      abort()
    }, spec.timeout ?? 30000)
    spec.signal?.addEventListener('abort', abort, { once: true })
    const finish = () => {
      clearTimeout(timer)
      spec.signal?.removeEventListener('abort', abort)
    }
    child.on('error', (error) => {
      finish()
      reject(error)
    })
    child.on('spawn', () => {
      spec.onPID?.(child.pid)
      if (spec.signal?.aborted) abort()
    })
    child.stdin.on('error', () => {})
    child.stdin.end(spec.input || '', 'utf8')
    function collect(stream: typeof child.stdout, stderr: boolean) {
      const decoder = new StringDecoder('utf8')
      let last = ''
      stream.on('data', (buf: Buffer) => {
        const text = decoder.write(buf)
        if (stderr) err = (err + text).slice(-65536)
        else out = (out + text).slice(-1024 * 1024)
        if (!spec.onLine) return
        const lines = (last + text).split(/\r?\n/)
        last = lines.pop()?.slice(-2 * 1024 * 1024) || ''
        for (const line of lines) spec.onLine(line, stderr)
      })
      stream.on('end', () => {
        if (last) spec.onLine?.(last + decoder.end(), stderr)
      })
    }
    collect(child.stdout, false)
    collect(child.stderr, true)
    child.on('close', (code) => {
      finish()
      spec.onPID?.()
      resolve({ code, out, err, timeout })
    })
  })
}
export function codexPath(explicit=''){
 return validateCodex(explicit)||search(['node_modules/@openai/codex/bin/codex.js',win?'codex.exe':'codex'])
}
export async function detectEngine(explicit = '', run = execute): Promise<EngineInfo> {
  const engine: EngineInfo = { codex: '', node: findNode(), version: '', login: 'unknown', issue: '' }
  try {
    engine.codex=codexPath(explicit)
    if (!engine.codex) throw Error('未检测到 Codex CLI，请安装后重新检测或手动选择。')
    const call = (args: string[]) => run({ ...command(engine, args), cwd: homedir(), timeout: 15000 })
    const [version, auth] = await Promise.all([call(['--version']), call(['login', 'status'])])
    if (version.code !== 0) throw Error('Codex CLI 版本检测失败。')
    engine.version = version.out.trim().split('\n')[0].slice(0, 90)
    engine.login =
      auth.code === 0
        ? 'signed-in'
        : /not logged|not signed|log in/i.test(auth.err + auth.out)
          ? 'signed-out'
          : 'unknown'
    if (engine.login !== 'signed-in')
      engine.issue = '未确认 Codex 登录，请在终端使用 codex login 后重新检测。'
  } catch (error) {
    engine.issue = errorText(error)
  }
  return engine
}
export function codexArgs(project: string, _dir: string, mode: Mode) {
  const args = [
    'exec',
    '--cd',
    project,
    '--sandbox',
    mode === 'analyze' ? 'read-only' : 'workspace-write',
    '--skip-git-repo-check',
    '--ephemeral',
    '--color',
    'never',
    '--json',
  ]
  // The application owns the evidence directory. Codex only writes to the project.
  args.push('-')
  return args
}
export class Events {
  reply = ''
  failure = ''
  completed = false
  changes = 0
  constructor(
    private log: (s: string) => void,
    private started?: (id: string) => void,
  ) {}
  line = (line: string, stderr: boolean) => {
    if (stderr || !line.trim()) return
    try {
      const event = JSON.parse(line)
      const item = event?.item
      if (
        event.type === 'thread.started' &&
        typeof event.thread_id === 'string' &&
        /^[a-z0-9-]{12,80}$/i.test(event.thread_id)
      )
        this.started?.(event.thread_id)
      if (event.type === 'turn.started') this.log('Codex 正在处理需求')
      if (event.type === 'turn.completed') {
        this.completed = true
        this.failure = ''
        this.log('Codex 已结束本轮对话')
      }
      if (['error', 'turn.failed'].includes(event.type)) {
        this.failure = redact(String(event.error?.message || event.message || 'Codex 执行失败')).slice(0, 450)
        this.log(this.failure)
      }
      if (event.type === 'item.started') {
        if (item?.type === 'command_execution') this.log('调用本地命令')
        if (item?.type === 'mcp_tool_call') this.log('调用已配置工具 ' + String(item.tool || '').slice(0, 80))
      }
      if (event.type !== 'item.completed') return
      if (item?.type === 'agent_message' && typeof item.text === 'string') {
        this.reply = redact(item.text).slice(-32000)
        this.log(this.reply.slice(0, 600))
      }
      if (item?.type === 'file_change') {
        this.changes++
        this.log('写入改动 · ' + (item.changes?.length ?? 1) + ' 个文件')
      }
      if (item?.type === 'command_execution')
        this.log('命令结束 · 退出码 ' + String(item.exit_code ?? '未知'))
    } catch {
      /* task events only; do not retain unrelated diagnostic output */
    }
  }
}
