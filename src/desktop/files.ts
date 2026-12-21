import { createHash, randomUUID } from 'node:crypto'
import {
  mkdirSync,
  realpathSync,
  readFileSync,
  writeFileSync,
  renameSync,
  lstatSync,
  statSync,
  existsSync,
} from 'node:fs'
import { dirname, resolve, relative, join, isAbsolute, sep, basename } from 'node:path'

import { setTimeout as delay } from 'node:timers/promises'

// A newly copied directory may be briefly held by a Windows indexer.
// Retry only the final rename; never replace another process's destination.
export async function finishStagedFolder(
  staging: string,
  dest: string,
  move: (from: string, to: string) => void = renameSync,
) {
  for (const wait of [0, 50, 120, 260, 550, 1100]) {
    if (wait) await delay(wait)
    if (existsSync(dest)) throw Error('资料目录已存在，保留现有版本。')
    try {
      move(staging, dest)
      return
    } catch (error) {
      if (
        wait === 1100 ||
        !['EPERM', 'EACCES', 'EBUSY'].includes((error as NodeJS.ErrnoException).code || '')
      )
        throw error
    }
  }
}

export const digest = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
export function within(parent: string, file: string) {
  const rel = relative(resolve(parent), resolve(file))
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel))
}
export function noLink(path: string) {
  const st = lstatSync(path)
  if (st.isSymbolicLink()) throw Error('遇到链接目录或文件，请改用真实路径。')
  return st
}
export function safeChild(root: string, name: string) {
  if (!name || isAbsolute(name) || name.includes('\\') || name.split('/').some((x) => !validPart(x)))
    throw Error('文件相对路径无效。')
  if (existsSync(root)) noLink(root)
  const path = resolve(root, name)
  if (!within(root, path)) throw Error('路径超出资料目录。')
  let p = root
  for (const part of name.split('/')) {
    p = join(p, part)
    if (existsSync(p)) noLink(p)
  }
  return path
}
export function validPart(name: string) {
  return (
    name.length > 0 &&
    name.length <= 180 &&
    !/[\\/:*?"<>|\p{Cc}]/u.test(name) &&
    !/[. ]$/.test(name) &&
    !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)
  )
}
export function titleDir(name: string) {
  const clean = Array.from(
    name
      .replace(/[\\/:*?"<>|\p{Cc}]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  )
    .slice(0, 28)
    .join('')
    .replace(/[. ]+$/, '')
  return validPart(clean) ? clean : '任务'
}
export function localFolder(input: string) {
  if (typeof input !== 'string' || !input.trim() || !isAbsolute(input) || /^[\\/]{2}/.test(input))
    throw Error('请选择本机的绝对目录。')
  const path = realpathSync.native(input)
  if (!statSync(path).isDirectory() || dirname(path) === path || /^[\\/]{2}/.test(path))
    throw Error('请选择具体的本地项目目录。')
  return path
}
export function ensure(dir: string) {
  mkdirSync(dir, { recursive: true })
  if (!noLink(dir).isDirectory()) throw Error('需要目录')
  return dir
}
export function save(path: string, text: string) {
  const tmp = join(dirname(path), '.' + randomUUID() + '.tmp')
  writeFileSync(tmp, text, { flag: 'wx' })
  renameSync(tmp, path)
}
export function readSmall(path: string, max = 128 * 1024) {
  const st = noLink(path)
  if (!st.isFile() || st.size > max) throw Error('文件过大或无法读取，请在目录中查看。')
  return readFileSync(path, 'utf8').replace(/^\uFEFF/, '')
}
export function redact(input: string) {
  return input
    .replace(/(?:sk-|gh[pousr]_|github_pat_)[A-Za-z0-9_-]{12,}/gi, '[已隐藏]')
    .replace(
      /(Bearer\s+|(?:token|api[_-]?key|password|secret|authorization|cookie)["']?\s*[:=]\s*["']?)[^\s,;\x22']+/gi,
      '$1[已隐藏]',
    )
    .replace(/(https?:\/\/)[^\s/@]+@/gi, '$1[已隐藏]@')
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[^]*?(?:-----END [^-]*PRIVATE KEY-----|$)/g, '[已隐藏]')
}
export const errorText = (e: unknown) => redact(e instanceof Error ? e.message : String(e)).slice(-1800)
export const sensitive = (name: string) =>
  /^(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.pypirc|\.ssh|\.aws|\.gnupg|\.codex|credentials?(?:\..+)?|auth\.json|mima\.txt|id_rsa|id_ed25519|secrets?(?:\..*)?|.*\.(?:key|pem|pfx|p12|jks|keystore))$/i.test(
    basename(name),
  )
export const excluded = (name: string) =>
  /^(?:node_modules|\.git|\.svn|\.hg|\.cache|\.idea|\.vscode|\.codegraph|\.next|\.nuxt|\.venv|venv|dist|out|build|target|coverage|\.DS_Store|__pycache__|\.feds|\.playwright|\.vite|test-results|playwright-report|graphify-out|\.turbo)$/i.test(
    name,
  )
export function field(value: unknown, limit: number, title: string, allowEmpty = false) {
  if (
    typeof value !== 'string' ||
    value.includes('\0') ||
    value.trim().length > limit ||
    (!allowEmpty && !value.trim())
  )
    throw Error(title + '不能为空且最多 ' + limit + ' 个字符。')
  return value.trim()
}
