import { runAgyAcp } from './antigravity-acp'
import { harnessEntry, supportsAgyStream } from './client-routing'
import { AntigravityEvents, runAntigravity, type AgyTracking } from './antigravity'
export { agyArgs } from './antigravity'
import { existsSync, mkdtempSync, writeFileSync, readdirSync, statSync, unlinkSync, rmdirSync } from 'node:fs'
import { basename, dirname, join, isAbsolute, delimiter } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import type { EngineInfo, Mode } from '../shared/model'
import { defaults, roles, providers, type Provider, type Connection, type Options } from '../shared/workspace'
import { redact, field, errorText } from './files'
import type { Store } from './store'
import { Events, command, codexArgs, execute, type Execute, type ProcessSpec } from './processes'
import { httpJSON, loopback } from './local-http'

const blank = (): Connection => ({ ready: false, version: '', path: '', info: '尚未检测', models: [] })
export const modelName = (o: Options, p: Provider) =>
  p === 'deepseek'
    ? o.deepseekModel
    : p === 'antigravity'
      ? o.antigravityModel
      : p === 'codex'
        ? o.codexModel
        : o.localModel
export function settings(db: Store) {
  return { ...defaults, ...db.get<Options>('setting', 'options') }
}
export function validateSettings(value: Options): Options {
  const opt = { ...defaults }
  if (
    !Object.hasOwn(providers, value.provider) ||
    !Object.hasOwn(roles, value.role) ||
    (value.destination !== undefined && !['desktop', 'managed'].includes(value.destination)) ||
    (value.antigravityDestination !== undefined &&
      !['desktop', 'managed'].includes(value.antigravityDestination)) ||
    !['analyze', 'develop'].includes(value.mode) ||
    !['desktop', 'api'].includes(value.deepseekAuth) ||
    !['normal', 'compact'].includes(value.density)
  )
    throw Error('无效的偏好设置。')
  if (
    ![90, 100, 110, 120].includes(value.scale) ||
    !Number.isInteger(value.minutes) ||
    value.minutes < 2 ||
    value.minutes > 180
  )
    throw Error('缩放或超时设置不正确。')
  for (const k of Object.keys(opt) as (keyof Options)[]) Object.assign(opt, { [k]: value[k] })
  opt.local = loopback(opt.local)
  for (const k of ['antigravityModel', 'codexModel', 'deepseekModel', 'localModel'] as const) {
    opt[k] = field(opt[k], 125, '模型 ID', k !== 'deepseekModel')
    if (redact(opt[k]) !== opt[k]) throw Error('填写模型 ID，不可填写密钥。')
    if (opt[k] && !/^[\w][\w.:/+-]{0,124}$/.test(opt[k])) throw Error('请使用实际模型 ID。')
  }
  for (const p of ['antigravity', 'deepseek'] as const) {
    opt[p] = field(opt[p], 650, '程序路径', true)
    if (opt[p]) validateProviderPath(p, opt[p])
  }
  return opt
}
export function validateProviderPath(id: 'deepseek' | 'antigravity', path: string) {
  const allowed =
    id === 'deepseek'
      ? ['deepseek harness.exe', 'dsh.exe', 'dsh', 'dsh.js']
      : ['agy.exe', 'agy', 'antigravity.exe']
  if (
    !isAbsolute(path) ||
    /^[\\/]{2}/.test(path) ||
    !allowed.includes(basename(path).toLowerCase()) ||
    !existsSync(path) ||
    !statSync(path).isFile()
  )
    throw Error('请选择正确的本机程序。')
  if (id === 'antigravity' && existsSync(join(dirname(path), 'resources/app.asar')))
    throw Error('选中的是桌面界面，请改选 agy.exe 或 CLI 的 antigravity.exe。')
  return path
}
function first(candidates: string[]) {
  return (
    candidates.find((f) => isAbsolute(f) && !/^[\\/]{2}/.test(f) && existsSync(f) && statSync(f).isFile()) ||
    ''
  )
}
function pathEntries(file: string) {
  return (process.env.PATH || '')
    .split(delimiter)
    .filter((p) => isAbsolute(p))
    .slice(0, 130)
    .map((p) => join(p, file))
}
export function dshPath(registry = true) {
  const local = process.env.LOCALAPPDATA || ''
  const candidates = [
    ...pathEntries('dsh.exe'),
    join(local, 'Programs/DeepSeek Harness/DeepSeek Harness.exe'),
    join(local, 'Programs/DeepSeek/DeepSeek Harness.exe'),
    'C:/AppInstall/DeepSeek/DeepSeek Harness.exe',
    join(process.env.ProgramFiles || '', 'DeepSeek Harness/DeepSeek Harness.exe'),
  ]
  const found = first(candidates)
  if (found || !registry || process.platform !== 'win32') return found
  for (const scope of ['HKCU', 'HKLM'])
    try {
      const items = execFileSync(
        join(process.env.SystemRoot || 'C:/Windows', 'System32/reg.exe'),
        [
          'query',
          scope + '\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
          '/s',
          '/v',
          'DisplayIcon',
          '/f',
          '*DeepSeek Harness.exe*',
          '/d',
        ],
        { encoding: 'utf8', windowsHide: true, timeout: 1800 },
      )
      const match = items.match(/REG_SZ\s+"?([A-Z]:\\[^"\r\n]+?DeepSeek Harness\.exe)/i)
      if (match && first([match[1]])) return match[1]
    } catch {}
  return ''
}
export function agyPath() {
  const root = join(process.env.APPDATA || '', 'app.codeg/acp-binaries/antigravity-acp')
  const choices = [
    ...pathEntries('agy.exe'),
    join(homedir(), '.local/bin/agy.exe'),
    join(homedir(), '.gemini/antigravity-cli/bin/agy.exe'),
    join(process.env.LOCALAPPDATA || '', 'Programs/Antigravity CLI/agy.exe'),
  ]
  if (existsSync(root))
    for (const version of readdirSync(root)
      .filter((v) => /^\d+\.\d+\.\d+$/.test(v))
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
      .slice(0, 6))
      choices.push(join(root, version, 'windows-x86_64/antigravity.exe'))
  return first(choices)
}
export function dshCommand(
  path: string,
  args: string[],
  node: string,
): Pick<ProcessSpec, 'file' | 'args' | 'desktopRuntime'> {
  const name = basename(path).toLowerCase()
  if (name === 'deepseek harness.exe') {
    const entry = harnessEntry(path)
    return {
      file: path,
      args: [...(entry.internals ? ['--expose-internals'] : []), entry.path, ...args],
      desktopRuntime: true,
    }
  }
  return name === 'dsh.js' ? { file: node, args: [path, ...args] } : { file: path, args }
}
function patch(o: Options) {
  const folder = mkdtempSync(join(tmpdir(), 'adw-dsh-'))
  const path = join(folder, 'account.yml')
  const entries =
    o.deepseekAuth === 'desktop'
      ? ['credentials', 'authorization', 'deepseek-account'].map((id) => ({ id, disabled: false }))
      : []
  const route = {
    id: 'agent-default-model',
    config: {
      provider: o.deepseekAuth === 'desktop' ? 'deepseek-account' : 'deepseek-official',
      model: o.deepseekModel,
    },
  }
  writeFileSync(path, JSON.stringify([...entries, route]), { flag: 'wx', mode: 0o600 })
  return path
}
export function dshArgs(_o: Options, mode: Mode, file: string) {
  return [
    '--profile',
    'headless',
    '--patch',
    file,
    '--permission-mode',
    mode === 'develop' ? 'workspace-write' : 'read-only',
    '--json',
    '-',
  ]
}
export class OtherEvents {
  private agy?: AntigravityEvents
  completed = false
  reply = ''
  failure = ''
  constructor(
    private key: 'deepseek' | 'antigravity',
    private log: (s: string) => void,
  ) {
    if (key === 'antigravity') this.agy = new AntigravityEvents(log)
  }
  line = (text: string, stderr: boolean) => {
    if (this.agy) {
      this.agy.line(text, stderr)
      this.completed = this.agy.completed
      this.reply = this.agy.reply
      this.failure = this.agy.failure
      return
    }
    if (stderr) return
    try {
      const e = JSON.parse(text)
      if (this.key === 'deepseek') {
        if (e.type === 'session') this.log('DeepSeek 已启动任务')
        if (e.type === 'tool_call') this.log('DeepSeek 正在调用工具')
        if (e.type === 'final') {
          this.completed = e.reason?.kind === 'completed'
          if (this.completed && typeof e.text === 'string') this.reply = redact(e.text).slice(-32000)
          else this.failure = 'DeepSeek 没有完成本轮任务。'
        }
      }
    } catch {}
  }
}
export class Providers {
  connections: Record<Provider, Connection> = {
    codex: blank(),
    deepseek: blank(),
    antigravity: blank(),
    local: blank(),
  }
  constructor(
    private db: Store,
    private getEngine: () => EngineInfo,
    private base: Execute = execute,
  ) {}
  get options() {
    return settings(this.db)
  }
  get state() {
    const e = this.getEngine()
    return {
      ...this.connections,
      codex: {
        ...this.connections.codex,
        ready: !!e.codex && e.login === 'signed-in',
        version: e.version,
        path: e.codex,
        info: e.issue || (e.login === 'signed-in' ? '已登录' : '尚未登录'),
      },
    }
  }
  currentPath(p: 'deepseek' | 'antigravity') {
    const path = this.options[p] || (p === 'deepseek' ? dshPath() : agyPath())
    return path ? validateProviderPath(p, path) : ''
  }
  async detect(p: Provider, changed = false) {
    const previous = this.connections[p]
    if (!Object.hasOwn(providers, p)) throw Error('未知执行器。')
    if (p === 'codex') return this.state.codex
    const result = blank()
    try {
      if (p === 'local') {
        result.path = this.options.local
        const data = await httpJSON(result.path + '/models', { timeout: 4500 })
        const items = (data.body as { data?: { id: string }[] }).data
        if (!Array.isArray(items)) throw Error('没有读取到 /models 模型清单。')
        result.models = items
          .map((x) => String(x.id))
          .filter((x) => /^[\w][\w.:/+-]{0,124}$/.test(x))
          .slice(0, 150)
        result.ready = result.models.includes(this.options.localModel)
        result.info = result.ready ? '已找到所选模型' : '请从清单中选模型并保存。'
      } else {
        const path = this.currentPath(p)
        if (!path)
          throw Error(
            p === 'deepseek'
              ? '请选择 DeepSeek Harness.exe 或 dsh.exe。'
              : '未检测到 Antigravity CLI，请选择 agy.exe。',
          )
        result.path = path
        const spec =
          p === 'deepseek'
            ? dshCommand(path, ['--version'], this.getEngine().node)
            : { file: path, args: ['--version'] }
        const ver = await this.base({ ...spec, cwd: homedir(), timeout: 12000 })
        result.version = ver.out.trim().split('\n')[0].slice(0, 60)
        if (ver.code !== 0 || !result.version) throw Error('版本检测失败，请检查 CLI 路径。')
        result.info = '已检测程序，尚未发送真实请求'
        if (p === 'antigravity') {
          const help = await this.base({ file: path, args: ['--help'], cwd: homedir(), timeout: 6000 }).catch(
            () => null,
          )
          if (help?.code === 0) result.streamSupported = supportsAgyStream(help.out + ' ' + help.err)
          const acp = await this.base({
            file: path,
            args: ['acp', '--help'],
            cwd: homedir(),
            timeout: 8000,
          }).catch(() => null)
          result.acp = acp?.code === 0 && /--sandbox\b/.test(acp.out + acp.err)
          result.info = result.acp ? '已检测本机 CLI 和 ACP 开发接口' : '已检测本机 CLI，仅支持后台命令模式'
        }
        result.ready = true
        if (p === 'antigravity' && !result.acp && result.streamSupported === false) {
          result.ready = false
          result.info = '当前 CLI 未提供安全的自动执行参数。可使用桌面草稿。'
        }
      }
    } catch (e) {
      result.info = errorText(e)
      result.ready = false
    }
    if (
      !changed &&
      result.ready &&
      previous.ready &&
      previous.path === result.path &&
      previous.version === result.version
    ) {
      if (previous.verifiedAt) result.verifiedAt = previous.verifiedAt
      result.desktopAt = previous.desktopAt
      result.desktopConnectedAt = previous.desktopConnectedAt
      result.desktopIssue = previous.desktopIssue
    }
    this.connections[p] = result
    return result
  }
  async probe(p: Provider) {
    const info = await this.detect(p)
    if (!info.ready) return info
    const folder = mkdtempSync(join(tmpdir(), 'adw-connect-'))
    try {
      const reply = await this.perform(
        p,
        'analyze',
        'Reply with the word ADW_CONNECTED. Do not use tools or read files.',
        folder,
        this.options,
        () => {},
        this.base,
        AbortSignal.timeout(95000),
        90000,
      )
      if (!reply.includes('ADW_CONNECTED'))
        throw Error('收到了回复，但没有返回预期的连接标记。请检查当前模型或权限。')
      info.verifiedAt = Date.now()
      info.info = '真实请求成功'
      info.error = undefined
    } catch (e) {
      info.error = errorText(e)
      info.info = '实测未通过'
    } finally {
      try {
        rmdirSync(folder)
      } catch {}
    }
    this.connections[p] = info
    return info
  }
  async perform(
    p: Provider,
    mode: Mode,
    prompt: string,
    cwd: string,
    o: Options,
    log: (s: string) => void,
    run: Execute,
    signal: AbortSignal,
    timeout = o.minutes * 60000,
    tracking?: AgyTracking,
    onCodexRun?: (id: string) => void,
  ) {
    const engine = this.getEngine()
    if (p === 'deepseek' && this.connections.deepseek.desktopOnly)
      throw Error('当前仅能通过桌面扩展发送，请重新检测命令行。')
    if (p === 'local') {
      if (mode !== 'analyze') throw Error('本机模型接口仅支持文字分析，不写文件。')
      if (!o.localModel) throw Error('请在设置里选择本地模型。')
      const data = await httpJSON(loopback(o.local) + '/chat/completions', {
        body: {
          model: o.localModel,
          messages: [
            {
              role: 'system',
              content: '只能根据所给的文字和资料分析，不具备访问文件或执行工具的能力，不得声称完成工程改动。',
            },
            { role: 'user', content: prompt },
          ],
          stream: false,
        },
        timeout,
        signal,
      })
      const v = (data.body as { choices?: { message?: { content: string } }[] }).choices?.[0]?.message
        ?.content
      if (typeof v !== 'string' || !v.trim()) throw Error('本地模型没有返回有效消息。')
      return redact(v).slice(-32000)
    }
    if (p === 'antigravity') {
      const file = validateProviderPath('antigravity', this.connections.antigravity.path)
      if (
        mode === 'develop' &&
        (tracking?.protocol === 'acp' || (!tracking?.previous && this.connections.antigravity.acp))
      ) {
        if (!this.connections.antigravity.acp) throw Error('原会话需要反重力 ACP 接口，请核对客户端版本。')
        return runAgyAcp({
          file,
          message: prompt,
          cwd,
          model: o.antigravityModel,
          log,
          signal,
          timeout,
          tracking,
        })
      }
      if (this.connections.antigravity.streamSupported === false)
        throw Error('新版反重力缺少安全流式命令参数，未发送。可使用桌面草稿。')
      return runAntigravity({
        file,
        mode,
        message: prompt,
        cwd,
        model: o.antigravityModel,
        log,
        run,
        signal,
        timeout,
        tracking,
      })
    }
    const stream = p === 'codex' ? new Events(log, onCodexRun) : new OtherEvents(p, log)
    let spec: ProcessSpec
    let tempPatch = ''
    if (p === 'codex') {
      const args = codexArgs(cwd, '', mode)
      if (o.codexModel) args.splice(1, 0, '--model', o.codexModel)
      spec = { ...command(engine, args), input: prompt, cwd }
    } else {
      const path = this.connections[p].path
      validateProviderPath(p, path)
      if (o.deepseekAuth === 'api' && !process.env.DEEPSEEK_API_KEY)
        throw Error('当前进程没有 DEEPSEEK_API_KEY。可改用复用桌面账号，或配置本机环境后重启。')
      tempPatch = patch(o)
      spec = {
        ...dshCommand(path, dshArgs(o, mode, tempPatch), engine.node),
        input: prompt,
        cwd,
        deepseekKey: o.deepseekAuth === 'api',
      }
    }
    let res
    try {
      res = await run({ ...spec, signal, timeout, onLine: stream.line })
    } finally {
      if (tempPatch)
        try {
          unlinkSync(tempPatch)
          rmdirSync(dirname(tempPatch))
        } catch {}
    }
    if (res.timeout) throw Error('本轮达到超时上限，请核对文件后继续。')
    if (res.code !== 0 || !stream.completed || !stream.reply.trim()) {
      const msg = res.err + ' ' + stream.failure
      if (/user location is not supported/i.test(msg))
        throw Error('服务端暂不支持当前使用地区。请在官方客户端核对可用性，或选用其他执行 AI。')
      if (
        /MISSING_CREDENTIAL|unauthenticated|sign[ -]?in|not logged|authentication required|invalid.authorization/i.test(
          msg,
        )
      )
        throw Error('没有可用登录。请登录对应客户端，核对账号方式，再重新测试。')
      if (/quota|rate limit|429|balance/i.test(msg)) throw Error('当前账号余额或额度不足，请核对客户端。')
      if (p === 'deepseek') throw Error('DeepSeek 未完成。请检查客户端版本、账号、模型名称与权限。')
      throw Error(
        stream.failure ||
          (p === 'codex' ? redact(res.err).slice(-520) : '') ||
          providers[p] + ' 未返回有效的结束事件或回复。',
      )
    }
    return stream.reply
  }
}
