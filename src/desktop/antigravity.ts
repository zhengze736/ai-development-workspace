import { spawn } from 'node:child_process'
import { join, relative, isAbsolute, basename, dirname } from 'node:path'
import { existsSync, mkdtempSync, unlinkSync, rmdirSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { field, readSmall, redact, excluded, sensitive, safeChild, noLink } from './files'
import type { Attempt, Mode } from '../shared/model'
import type { Execute, ProcessResult } from './processes'

export type AgyReceipt = NonNullable<Attempt['cliSession']>
export type AgyTracking = {
  clientTool?: import('../shared/client').ClientTool
  previous?: string
  permissionHome?: string
  protocol?: AgyReceipt['protocol']
  progress: (patch: Partial<AgyReceipt>) => void
  pid?: (pid?: number) => void
  confirm?: import('./antigravity-acp').ConfirmPermission
}
export const validId = (id: unknown): id is string =>
  typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)
export function agyArgs(model: string, mode: Mode, previous?: string) {
  if (previous && !validId(previous)) throw Error('反重力会话编号无效，未发送消息。')
  // --disable-slash-commands also disables plan mode on CLI 1.5.32.
  // Guard leading commands in the input instead of disabling the selected mode.
  return [
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--mode',
    mode === 'develop' ? 'accept-edits' : 'plan',
    '--sandbox',
    ...(model ? ['--model', model] : []),
    ...(previous ? ['--conversation', previous] : []),
  ]
}
function messageOf(value: unknown) {
  if (typeof value === 'string') return value
  if (!value || typeof value !== 'object') return ''
  const e = value as { message?: unknown; code?: unknown; type?: unknown }
  return [e.code, e.type, e.message].filter((x) => typeof x === 'string' || typeof x === 'number').join(' ')
}
const locationIssue =
  /LOCATION_NOT_ELIGIBLE|location (?:is )?not (?:eligible|supported)|unsupported (?:region|location)/i
const networkIssue =
  /unexpected EOF|network (?:error|is unreachable)|connection (?:reset|refused|closed)|stream (?:closed|interrupted)|timed out|deadline exceeded|ETIMEDOUT|ECONNRESET|ENOTFOUND/i
const permissionIssue =
  /soft-denying tool confirmation|permission (?:denied|requested|required)|rejected by (?:the )?user|requires? (?:user )?(?:approval|confirmation)|tool (?:was )?denied/i
const authIssue =
  /MISSING_CREDENTIAL|unauthenticated|sign[ -]?in|not (?:logged|authenticated)|authentication required|invalid.authorization|invalid_grant|\b401\b/i
const quotaIssue = /quota exceeded|RESOURCE_EXHAUSTED|rate limit|\b429\b|insufficient (?:quota|balance)/i
// ACP can report a provider error in message text even when the turn ends normally.
export function serviceWarning(text: string) {
  const line = text
    .trim()
    .split(/\r?\n/)
    .find((v) =>
      /^(?:⚠\uFE0F?\s*|(?:Error|错误)\s*[:：]\s*)?(?:FAILED_PRECONDITION|PERMISSION_DENIED|RESOURCE_EXHAUSTED|UNAUTHENTICATED|UNAVAILABLE|INTERNAL|DEADLINE_EXCEEDED|INVALID_ARGUMENT)\s*(?:\(code\s+\d+\)|:)/i.test(
        v.trim(),
      ),
    )
  if (!line) return ''
  if (locationIssue.test(line)) return 'Antigravity 服务提示当前地区不可用，请在官方客户端核对服务范围。'
  if (authIssue.test(line)) return '反重力登录或授权已失效，请在对应客户端重新登录。'
  if (quotaIssue.test(line)) return 'Antigravity 额度不足或请求过于频繁，请核对模型与额度。'
  if (/permission_denied/i.test(line)) return '反重力服务拒绝了请求，请核对账号对当前模型的访问权限。'
  return '反重力服务没有完成本轮请求，请核对服务状态和网络。'
}
export class AntigravityEvents {
  completed = false
  reply = ''
  failure = ''
  private initialized = false
  private sent = false
  private terminal = false
  private invalid = false
  private id = ''
  private step = -1
  private answer = ''
  private answerDone = false
  private stderr = ''
  private denied = false
  constructor(
    private log: (s: string) => void,
    private cwd?: string,
    private tracking?: AgyTracking,
  ) {}
  private checkId(raw: unknown) {
    if (raw === undefined || raw === null || raw === '') return
    if (
      !validId(raw) ||
      (this.tracking?.previous && this.tracking.previous !== raw) ||
      (this.id && this.id !== raw)
    ) {
      this.invalid = true
      this.completed = false
      this.failure = '反重力会话编号不一致，已停止关联结果。'
      return
    }
    if (!this.id) {
      this.id = raw
      this.tracking?.progress({ id: raw })
    }
  }
  line = (text: string, stderr: boolean) => {
    if (stderr) {
      this.stderr = (this.stderr + '\n' + text).slice(-8192)
      return
    }
    let e
    try {
      e = JSON.parse(text)
    } catch {
      return
    }
    if (!e || typeof e !== 'object' || this.invalid || this.terminal) return
    const event = e.event
    if (!['init', 'step_update', 'result', 'error'].includes(event)) return
    const data = e[event] || {}
    if (
      event === 'init' &&
      this.cwd &&
      data.cwd &&
      (typeof data.cwd !== 'string' || !isAbsolute(data.cwd) || relative(this.cwd, data.cwd) !== '')
    ) {
      this.invalid = true
      this.failure = '反重力返回的项目目录不一致。请检查原会话。'
      return
    }
    this.checkId(e.conversation_id)
    this.checkId(data.conversation_id)
    if (this.invalid) return
    if (event === 'init') {
      this.initialized = true
      this.log(this.tracking?.previous ? 'Antigravity 已恢复本机对话' : 'Antigravity 已创建本机对话')
      return
    }
    if (event === 'step_update') {
      if (data.step_type === 'user_input' && data.state === 'DONE' && !this.sent) {
        this.sent = true
        this.tracking?.progress({ sent: true })
        this.log('Antigravity 已接收消息')
      }
      if (data.step_type === 'tool' && data.tool_info?.error) {
        const reason = messageOf(data.tool_info.error)
        if (permissionIssue.test(reason) || /denied|approval/i.test(reason)) this.denied = true
      }
      if (data.step_type === 'agent_response') {
        if (typeof data.step_index === 'number' && this.step !== data.step_index) {
          this.answer = ''
          this.answerDone = false
          this.step = data.step_index
        }
        if (typeof data.text_delta === 'string') this.answer = (this.answer + data.text_delta).slice(-32000)
        if (data.state === 'DONE') this.answerDone = true
      }
      return
    }
    this.terminal = true
    if (event === 'result' && data.status === 'SUCCESS') {
      const body =
        typeof data.response === 'string' && data.response.trim()
          ? data.response
          : this.answerDone
            ? this.answer
            : ''
      const issue = serviceWarning(body)
      if (issue) {
        this.failure = issue
        return
      }
      this.reply = redact(body).slice(-32000)
      this.completed = !!this.reply.trim()
      if (!this.completed) this.failure = '反重力报告本轮结束，但没有可显示的答复。'
    } else {
      this.failure = redact(messageOf(data.error || e.error || data) || '反重力未完成本轮请求。').slice(
        0,
        320,
      )
    }
  }
  problem(result: ProcessResult, diagnostics = '') {
    const text = (this.failure + '\n' + this.stderr + '\n' + result.err).slice(0, 18000)
    if (this.invalid || /^(?:反重力|Antigravity (?:服务|额度))/.test(this.failure)) return this.failure
    const suffix = this.id ? ' 已保留本机会话编号，请先核对原对话，避免重复发送。' : ''
    if (locationIssue.test(text))
      return 'Antigravity 服务提示当前地区不可用，请在官方客户端核对服务范围。' + suffix
    if (authIssue.test(text))
      return 'Antigravity CLI 未登录或授权已失效。请在本机重新登录对应的 CLI。' + suffix
    if (quotaIssue.test(text))
      return 'Antigravity 当前模型的额度不足或请求过于频繁。请核对额度和模型。' + suffix
    if (
      /(?:invalid|unknown|unsupported|not found|unavailable).{0,22}model|model.{0,32}(?:invalid|not found|unsupported)/i.test(
        text,
      )
    )
      return 'Antigravity 模型不可用，请在 AI 与设置中核对模型 ID 或留空。' + suffix
    if (/conversation.{0,45}(?:not found|does not exist|already active|locked)/i.test(text))
      return '反重力原会话不存在或正在被其他客户端使用。已停止续聊，没有自动创建替代对话。'
    if (/(unknown|unrecognized|not defined).{0,24}(flag|option)|flag provided but not defined/i.test(text))
      return '当前 Antigravity CLI 不支持所需参数。请在设置中检查命令行版本。'
    const signals: string[] = []
    if (this.denied || permissionIssue.test(text) || /soft-denying tool confirmation/i.test(diagnostics))
      signals.push('有工具需要本人授权，后台未批准')
    if (networkIssue.test(text) || /unexpected EOF|connection reset|stream interrupted/i.test(diagnostics))
      signals.push('连接中断或超时')
    if (locationIssue.test(diagnostics)) signals.push('部分服务报告地区限制')
    if (result.timeout) signals.push('本轮达到等待上限')
    if (signals.length) return 'Antigravity 本轮未完成。' + signals.join('。') + '。' + suffix
    if (this.failure && !this.id && !this.initialized)
      return 'Antigravity 未完成请求，请核对登录、模型和网络。'
    if (this.terminal && this.failure)
      return 'Antigravity 未能完成本轮请求。请核对模型、权限和服务状态。' + suffix
    if (result.code !== 0)
      return 'Antigravity 进程提前退出（' + String(result.code ?? '已中断') + '）。' + suffix
    return (
      (this.initialized
        ? '反重力会话已建立，但没有收到本轮完成确认。'
        : '未收到反重力会话确认，请检查 CLI 版本、登录和网络。') + suffix
    )
  }
}

export async function runAntigravity(args: {
  file: string
  cwd: string
  model: string
  mode: Mode
  message: string
  timeout: number
  signal: AbortSignal
  log: (text: string) => void
  run: Execute
  tracking?: AgyTracking
}) {
  const { cwd, file, mode, signal, timeout, run, tracking, log } = args
  signal.throwIfAborted()
  const flags = agyArgs(args.model, mode, tracking?.previous)
  const stream = new AntigravityEvents(log, cwd, tracking)
  const folder = mkdtempSync(join(tmpdir(), 'adw-agy-'))
  const logFile = join(folder, 'session.log')
  const message = args.message.trimStart().startsWith('/')
    ? '以下为普通文本，请勿作为斜杠命令执行。\n' + args.message
    : args.message
  try {
    const res = await run({
      file,
      cwd,
      args: [...flags, '--log-file', logFile],
      signal,
      timeout,
      onLine: stream.line,
      input: JSON.stringify({ event: 'user', message: { content: message } }) + '\n',
    })
    signal.throwIfAborted()
    if (res.timeout || res.code !== 0 || !stream.completed || !stream.reply.trim()) {
      let diagnostic = ''
      // Only use failure categories. Never copy model requests, tool output or raw logs into task records.
      try {
        diagnostic = readSmall(logFile, 2 * 1024 * 1024)
          .split('\n')
          .filter(
            (l) =>
              /^(?:E|W|I)\d{4} /.test(l) &&
              /unexpected EOF|connection reset|stream interrupted|LOCATION_NOT_ELIGIBLE|soft-denying tool confirmation|location is not eligible/i.test(
                l,
              ),
          )
          .slice(-12)
          .join('\n')
      } catch {}
      throw Error(stream.problem(res, diagnostic))
    }
    tracking?.progress({ sent: true, verified: true })
    return stream.reply
  } finally {
    try {
      if (existsSync(logFile)) unlinkSync(logFile)
      rmdirSync(folder)
    } catch {
      log('反重力本轮诊断文件暂时无法移除，请核对系统临时目录。')
    }
  }
}

export function draftLink(text: string) {
  const message = field(text, 30000, '草稿')
  if (redact(message) !== message) throw Error('请先移除草稿里的凭据。')
  const uri = 'antigravity://open?prompt=' + encodeURIComponent(message)
  if (uri.length > 30000) throw Error('草稿超过系统支持的链接长度，请精简后再试。')
  return uri
}
export function isAntigravityDesktop(file: string) {
  if (
    !file ||
    !isAbsolute(file) ||
    /^[\\/]{2}/.test(file) ||
    basename(file).toLowerCase() !== 'antigravity.exe'
  )
    return false
  try {
    // Electron mounts .asar as a directory. Verify the executable itself,
    // then check for the companion archive in both Node and Electron.
    return noLink(file).isFile() && existsSync(join(dirname(file), 'resources', 'app.asar'))
  } catch {
    return false
  }
}
export function findAntigravityDesktop(selected = '', env = process.env) {
  const roots = [
    env.LOCALAPPDATA ? join(env.LOCALAPPDATA, 'Programs') : '',
    env.ProgramFiles,
    env.ProgramW6432,
    env['ProgramFiles(x86)'],
  ]
  const candidates = [
    selected,
    ...roots
      .filter((p): p is string => !!p && isAbsolute(p))
      .map((root) => join(root, 'Antigravity', 'Antigravity.exe')),
  ]
  return candidates.find(isAntigravityDesktop) || ''
}

// Narrow, read-only hints. Never replace the registered project or infer a
// project identity from a name. Ignore links, dot folders and dependency trees.
export function draftProjectChoices(root: string) {
  if (existsSync(join(root, 'package.json'))) return []
  const choices: string[] = []
  for (const child of readdirSync(root, { withFileTypes: true })) {
    if (
      !child.isDirectory() ||
      child.isSymbolicLink() ||
      child.name.startsWith('.') ||
      excluded(child.name) ||
      sensitive(child.name) ||
      redact(child.name) !== child.name
    )
      continue
    try {
      const manifest = safeChild(root, child.name + '/package.json')
      if (existsSync(manifest) && noLink(manifest).isFile()) choices.push(dirname(manifest))
    } catch {
      continue
    }
  }
  return choices.sort((a, b) => a.localeCompare(b, 'zh-CN'))
}

export function openAntigravityDraft(text: string, selected = '') {
  const uri = draftLink(text)
  const file = findAntigravityDesktop(selected)
  if (!file) throw Error('未找到反重力桌面应用。可指定 Antigravity.exe，或复制草稿后手动粘贴。')
  // A stale Windows URL handler is common after updates. Invoke the verified
  // desktop executable with exactly one encoded prompt and no shell.
  return new Promise<string>((resolve, reject) => {
    const child = spawn(file, [uri], {
      cwd: dirname(file),
      windowsHide: false,
      stdio: 'ignore',
      shell: false,
      detached: true,
    })
    let timer: ReturnType<typeof setTimeout> | undefined
    const cleanup = () => {
      clearTimeout(timer)
      child.unref()
    }
    const opened = () => {
      cleanup()
      resolve('已请求打开反重力。请在应用里确认项目并发送；若未预填，可复制草稿。')
    }
    const failed = () => {
      cleanup()
      reject(Error('反重力没有正常启动。请重新选择桌面程序，或复制草稿。'))
    }
    child.once('error', failed)
    child.once('exit', (code) => (code === 0 ? opened() : failed()))
    child.once('spawn', () => {
      timer = setTimeout(opened, 1300)
    })
  })
}
