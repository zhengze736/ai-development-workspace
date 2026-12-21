import { randomUUID } from 'node:crypto'
import { realpathSync, lstatSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Approval, ApprovalAnswer, PermissionRequest } from '../shared/model'
import { redact, safeChild, sensitive, within } from './files'

export type ToolRequest = {
  title?: string
  kind?: string
  rawInput?: Record<string, unknown>
  locations?: { path: string }[]
}
type Review = { request: PermissionRequest; reason?: never } | { reason: string; request?: never }
const malformed = '请求信息不完整，无法核对操作。'
const outside = '目标超出当前工程或允许单次确认的技能说明范围。'
const hidden = '请求包含敏感信息或无法完整展示的参数。'
const unsafeText = (s: string) =>
  s.includes('\0') || /[\u202a-\u202e\u2066-\u2069]/.test(s) || redact(s) !== s
const names: Record<string, string> = {
  CommandLine: '命令',
  command: '命令',
  Path: '路径',
  path: '路径',
  StartLine: '起始行',
  EndLine: '结束行',
  Cwd: '执行目录',
  WorkingDirectory: '执行目录',
}
const supported = new Set(['read', 'edit', 'execute', 'search'])
const labels: Record<string, string> = {
  read: '读取工程文件',
  edit: '编辑工程文件',
  execute: '运行项目命令',
  search: '搜索工程文件',
}

// On Windows the ACP location and raw input can identify the same path using
// “/C:/dir/file”, “file:///C:/dir/file” and “C:\dir\file”.
function toolPath(cwd: string, value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim() || unsafeText(value) || /[\r\n]/.test(value)) return
  if (/[\\/]\.{1,2}(?:[\\/]|$)/.test(value)) return
  let p = value
  if (/^file:/i.test(p)) {
    try {
      const u = new URL(p)
      if (u.host || u.hash || u.search || u.username || u.password) return
      p = fileURLToPath(u)
    } catch {
      return
    }
  }
  if (process.platform === 'win32') {
    p = p.replace(/^\/(?=[a-z]:[\\/])/i, '')
    if (/^[a-z]:[^\\/]/i.test(p) || p.replace(/^[a-z]:/i, '').includes(':') || /^[\\/](?![a-z]:)/i.test(p))
      return
  }
  if (
    /^[\\/]{2}/.test(p) ||
    p
      .split(/[\\/]/)
      .some((x) => x === '..' || x.endsWith(' ') || sensitive(x) || /^\.codegraph$|^codegraph\.db/i.test(x))
  )
    return
  return isAbsolute(p) ? resolve(p) : resolve(cwd, p)
}
function projectPath(cwd: string, path: string) {
  if (!within(cwd, path)) return false
  const rel = relative(cwd, path)
  try {
    if (rel) safeChild(cwd, rel.split(sep).join('/'))
    return true
  } catch {
    return false
  }
}

// Only the entry and its Markdown reference documents can be presented
// for a single read. Never grant access to a directory or executable.
function personalSkill(home: string, path: string) {
  for (const base of [
    '.gemini/skills',
    '.agents/skills',
    '.gemini/antigravity-cli/skills',
    '.gemini/antigravity/skills',
  ]) {
    const root = join(home, base)
    if (!within(root, path)) continue
    const parts = relative(root, path).split(sep)
    const entry = parts.length === 2 && parts[1] === 'SKILL.md'
    const reference =
      parts.length === 3 && parts[1] === 'references' && /^[\p{L}\p{N}_.-]+\.md$/u.test(parts[2])
    if ((!entry && !reference) || !/^[\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,127}$/u.test(parts[0])) continue
    try {
      const anchor = safeChild(home, [base, parts[0], 'SKILL.md'].join('/'))
      if (!lstatSync(anchor).isFile()) return
      const target = safeChild(home, [base, ...parts].join('/'))
      const st = lstatSync(target)
      if (!st.isFile() || st.nlink !== 1 || relative(target, realpathSync.native(target)) !== '') return
      return { name: parts[0], target }
    } catch {
      return
    }
  }
}

export function inspectPermission(cwd: string, tool?: ToolRequest, home = homedir()): Review {
  if (!tool?.kind || !supported.has(tool.kind)) return { reason: '当前客户端没有提供可审核的操作类型。' }
  const { kind } = tool
  const raw = tool.rawInput ?? {}
  const locs = tool.locations ?? []
  if (
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    !Array.isArray(locs) ||
    locs.length > 24 ||
    !tool.title ||
    typeof tool.title !== 'string' ||
    (!locs.length && !Object.keys(raw).length)
  )
    return { reason: malformed }
  const encoded = JSON.stringify({ locs, raw })
  if (tool.title.length > 2400 || encoded.length > 2400 || unsafeText(tool.title) || unsafeText(encoded))
    return { reason: hidden }
  const paths: string[] = []
  for (const item of locs) {
    const path = toolPath(cwd, item?.path)
    if (!path) return { reason: outside }
    paths.push(path)
  }
  const pathFields = Object.keys(raw).filter((k) =>
    /^(?:path|file_?path|absolute_?path|target_?file|cwd|working_?directory|directory_?path|source_?file|destination_?file)$/i.test(
      k,
    ),
  )
  for (const key of pathFields) {
    const path = toolPath(cwd, raw[key])
    if (!path) return { reason: outside }
    paths.push(path)
  }
  if ((kind === 'read' || kind === 'edit') && !paths.length) return { reason: malformed }
  if (paths.some((path) => !projectPath(cwd, path))) {
    const path = paths[0]
    if (
      kind !== 'read' ||
      pathFields.length !== 1 ||
      paths.some((p) => relative(path, p) !== '') ||
      Object.keys(raw).some(
        (k) => !['Path', 'path', 'AbsolutePath', 'StartLine', 'EndLine', 'toolSummary'].includes(k),
      ) ||
      [raw.StartLine, raw.EndLine].some(
        (v) => v !== undefined && (!Number.isSafeInteger(v) || Number(v) < 0),
      ) ||
      (raw.toolSummary !== undefined && typeof raw.toolSummary !== 'string')
    )
      return { reason: outside }
    const skill = personalSkill(home, path)
    if (!skill) return { reason: outside }
    return {
      request: {
        kind: 'read',
        scope: 'skill',
        project: cwd,
        title: '读取个人技能说明',
        details: skill.target,
        skill: skill.name,
      },
    }
  }
  const cmd = raw.CommandLine ?? raw.commandLine ?? raw.command
  if (kind === 'execute' && (typeof cmd !== 'string' || !cmd.trim()))
    return { reason: '命令内容缺失，无法核对本次操作。' }
  const details: string[] = []
  if (typeof cmd === 'string') details.push(cmd)
  else if (!paths.length) details.push(tool.title)
  for (const item of new Set(paths)) details.push(item)
  for (const [key, value] of Object.entries(raw)) {
    if (
      pathFields.includes(key) ||
      key === 'toolSummary' ||
      key === 'WaitMsBeforeAsync' ||
      (key === 'CommandLine' && cmd === value) ||
      ((key === 'command' || key === 'commandLine') && cmd === value)
    )
      continue
    details.push((names[key] ?? key) + '  ' + (typeof value === 'string' ? value : JSON.stringify(value)))
  }
  const full = details.join('\n')
  if (!full || unsafeText(full) || full.length > 6500) return { reason: hidden }
  // A narrow display label only. Even this directory query still needs a
  // real allow_once decision and the full command remains visible.
  const listing =
    kind === 'execute' &&
    details.length === 1 &&
    !/[\x60$*?[\]"]/u.test(cwd) &&
    full ===
      'Get-ChildItem -Force -Recurse -Depth 3 -Path "' + cwd + '" | Select-Object FullName, Mode, Length'
  const childListing =
    kind === 'execute' && details.length === 1
      ? /^Get-ChildItem -Path ["'](\.[\\/][\p{L}\p{N}_. -]+)["'] -Recurse -Force -Depth [0-9]$/u.exec(full)
      : null
  const target = childListing && toolPath(cwd, childListing[1])
  const title = listing
    ? '查看项目目录（含隐藏项）'
    : target && projectPath(cwd, target)
      ? '查看项目子目录（含隐藏项）'
      : labels[kind]
  return { request: { kind, scope: 'project', project: cwd, title, details: full } }
}

export class PermissionBlocked extends Error {
  constructor(
    reason: string,
    readonly reply = '',
  ) {
    super('本轮有操作未获批准。' + reason + ' 核对后可在原会话补充要求继续。')
  }
}

// The renderer sees a single-use ticket. The command and its parameters live
// only in memory and never enter the task database or evidence files.
export class ApprovalInbox {
  private pending = new Map<string, { approval: Approval; settle: (allow: boolean) => void }>()
  constructor(private notify: (id: string) => void) {}
  list() {
    return [...this.pending.values()].map((x) => x.approval)
  }
  request(taskId: string, seq: number, data: PermissionRequest, signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) return Promise.resolve(false)
    const token = randomUUID()
    const approval = { taskId, seq, token, ...data }
    return new Promise((resolve) => {
      const cancel = () => settle(false)
      const settle = (allow: boolean) => {
        if (!this.pending.delete(token)) return
        signal.removeEventListener('abort', cancel)
        resolve(allow && !signal.aborted)
        this.notify(taskId)
      }
      this.pending.set(token, { approval, settle })
      signal.addEventListener('abort', cancel, { once: true })
      this.notify(taskId)
    })
  }
  answer(input: ApprovalAnswer) {
    const entry = this.pending.get(input?.token)
    if (
      !entry ||
      entry.approval.taskId !== input.taskId ||
      entry.approval.seq !== input.seq ||
      typeof input.allow !== 'boolean'
    )
      throw Error('这次确认已失效，请查看当前任务。')
    entry.settle(input.allow)
  }
}
