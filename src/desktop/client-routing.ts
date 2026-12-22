import { existsSync } from 'node:fs'
import { join, dirname, resolve, relative } from 'node:path'
import { readSmall, safeChild } from './files'

// The shipped CLI shim can move between releases. Treat it as metadata, never execute
// shell text. Only accept a JS entry within the same installed application archive.
export function harnessEntry(file: string) {
  const root = dirname(file)
  const archive = join(root, 'resources', 'app.asar')
  const fallback = {
    path: join(archive, 'dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js'),
    internals: true,
  }
  for (const candidate of [
    'resources/runtime/cli/bin/dsh.cmd',
    'resources/bin/dsh.cmd',
    'resources/cli/bin/dsh.cmd',
  ]) {
    const shim = safeChild(root, candidate)
    if (!existsSync(shim)) continue
    const lines = readSmall(shim, 32768)
      .split(/\r?\n/)
      .map((s) => s.trim())
    for (const line of lines) {
      const m = line.match(
        /^@?"%~dp0([.a-z0-9 \\/_-]+\.exe)"\s+(?:(--expose-internals)\s+)?"%~dp0([.a-z0-9@ \\/_-]+\.(?:c|m)?js)"\s+%\*$/i,
      )
      if (!m) continue
      const local = (p: string) => resolve(dirname(shim), p.replaceAll('\\', '/'))
      const path = local(m[3])
      const suffix = relative(archive, path).replaceAll('\\', '/')
      if (
        relative(file, local(m[1])) !== '' ||
        !suffix ||
        suffix.startsWith('../') ||
        /^[.:/\\]|:/.test(suffix)
      )
        continue
      return { path, internals: !!m[2] }
    }
  }
  return fallback
}

export function supportsAgyStream(help: string) {
  const flags = new Set(help.match(/--[a-z][a-z-]+/gi) || [])
  if (flags.size < 4) return undefined
  return (
    ['--input-format', '--output-format', '--mode', '--sandbox', '--log-file'].every((k) => flags.has(k)) &&
    /stream-json/i.test(help)
  )
}
