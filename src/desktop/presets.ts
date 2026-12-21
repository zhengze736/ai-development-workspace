import { randomUUID } from 'node:crypto'
import { join, dirname } from 'node:path'
import { existsSync } from 'node:fs'
import { entries, exportArchive } from './archives'
import { providers, roles, type Role } from '../shared/workspace'
import { labels, type Resource } from '../shared/model'
import type { CatalogCommands, MatchResult, PresetItem, PresetMatch } from '../shared/catalog'
import type { Library } from './library'
import type { LocalCatalog } from './catalog'
import { field, noLink, readSmall, save, redact, safeChild, ensure } from './files'

const format = 'adw-selection-v1'
const safe = (text: string) =>
  redact(text) === text && !/[\\/\p{Cc}]|:\/\/|[a-z]:|[\u202a-\u202e\u2066-\u2069]/iu.test(text)
function descriptors(items: Resource[]) {
  return items.map((r) => ({ kind: r.kind, name: r.name, version: r.version, digest: r.digest }))
}
function validate(data: unknown) {
  const p = data as { format: string; role: Role; client: string; items: PresetItem[] }
  if (
    !p ||
    p.format !== format ||
    typeof p.role !== 'string' ||
    !Object.hasOwn(roles, p.role) ||
    typeof p.client !== 'string' ||
    !Object.hasOwn(providers, p.client) ||
    !Array.isArray(p.items) ||
    !p.items.length ||
    p.items.length > 16 ||
    Object.keys(p).some((k) => !['format', 'role', 'client', 'items'].includes(k))
  )
    throw Error('此文件不是受支持的岗位组合。')
  const seen = new Set<string>()
  let workflows = 0
  for (const row of p.items) {
    if (
      !row ||
      typeof row.kind !== 'string' ||
      !Object.hasOwn(labels, row.kind) ||
      Object.keys(row).some((k) => !['kind', 'name', 'version', 'digest'].includes(k)) ||
      !safe(field(row.name, 54, '资料名称')) ||
      !safe(field(row.version, 28, '版本')) ||
      typeof row.digest !== 'string' ||
      !/^[a-f0-9]{64}$/.test(row.digest)
    )
      throw Error('岗位组合含有无效字段。')
    if (row.kind === 'workflow') workflows++
    const key = row.kind + '/' + row.digest
    if (seen.has(key) || workflows > 1) throw Error('组合中有重复的资料或多个主流程。')
    seen.add(key)
  }
  return p
}

export async function exportPreset(lib: Library, data: CatalogCommands['exportPreset'][0]) {
  if (!Array.isArray(data.resourceIds) || data.resourceIds.length > 16) throw Error('最多选择 16 份资料。')
  const chosen = data.resourceIds.map((id) => lib.db.resource(id))
  const preset = validate({ format, role: data.role, client: data.client, items: descriptors(chosen) })
  for (const r of chosen) {
    if (!r.enabled) throw Error('资料已停用，请刷新后重试。')
    await lib.verify(r)
  }
  const name = '岗位组合-' + data.role + '-' + randomUUID().slice(0, 8)
  const withFiles = data.includeCustom === true
  const dir = withFiles ? ensure(safeChild(lib.folder('exports'), name)) : lib.folder('exports')
  if (withFiles) {
    const custom = chosen.filter((r) => !r.builtin && r.kind !== 'mcp' && r.kind !== 'plugin')
    // Only explicitly selected, already registered assets. Never follow a path in a preference file.
    for (const r of custom) {
      for (const f of await entries(r.path)) {
        if (
          /(?:^|\/)(?:\.env[^/]*|[.]?npmrc|auth\.json|connection\.json|mcp(?:_config)?\.json|config\.toml|credentials[^/]*)$|\.(?:pem|exe|dll|bat|cmd|ps1|com|msi|pfx|key|sqlite|db|zip|7z|log)$/i.test(
            f.path,
          )
        )
          throw Error('自定义资料含配置、可执行文件或不支持的附件，请只导出清单。')
        if (!/\.(?:png|jpe?g|webp|woff2?|gif|ico)$/i.test(f.path)) {
          if (f.size > 2 * 1024 * 1024) throw Error('自定义文本附件过大，请单独核对后分享。')
          const body = readSmall(safeChild(r.path, f.path), 2 * 1024 * 1024)
          if (
            body.includes('\0') ||
            redact(body) !== body ||
            /\b[A-Z]:[\\/]+(?:Users|Documents and Settings)[\\/]/i.test(body)
          )
            throw Error('附件疑似含凭据、个人路径或二进制内容，请先检查。')
        }
      }
    }
    for (const r of custom) {
      await lib.verify(r)
      await exportArchive(r.path, safeChild(dir, r.digest + '-' + r.kind + '.zip'))
    }
  }
  const path = join(dir, name + '.json')
  save(path, JSON.stringify(preset, null, 2) + '\n')
  return path
}
export async function matchPreset(lib: Library, catalog: LocalCatalog, path: string): Promise<MatchResult> {
  if (!path.toLowerCase().endsWith('.json') || !noLink(path).isFile()) throw Error('请使用岗位组合 JSON。')
  const p = validate(JSON.parse(readSmall(path, 32768)))
  const all = lib.db.resources(),
    index = await catalog.read()
  const entries: PresetMatch[] = []
  for (const row of p.items) {
    const same = all.filter((r) => r.kind === row.kind)
    const exact =
      same.find((r) => r.digest === row.digest && r.enabled) ?? same.find((r) => r.digest === row.digest)
    const other = same.some((r) => r.name === row.name)
    const native = index.items.some(
      (g) => g.kind === row.kind && g.entries.some((e) => !e.resourceId && e.name === row.name),
    )
    let valid = true
    if (exact)
      try {
        await lib.verify(exact)
      } catch {
        valid = false
      }
    const state =
      exact && valid
        ? exact.enabled
          ? 'ready'
          : 'off'
        : other || exact
          ? 'other'
          : native
            ? 'native'
            : 'missing'
    const attachment =
      !exact &&
      row.kind !== 'mcp' &&
      row.kind !== 'plugin' &&
      !same.some((r) => r.name === row.name && r.version === row.version) &&
      existsSync(safeChild(dirname(path), row.digest + '-' + row.kind + '.zip'))
    entries.push({ ...row, state, resourceId: exact && valid ? exact.id : undefined, attachment })
  }
  return { role: p.role, entries, client: p.client, source: path }
}
