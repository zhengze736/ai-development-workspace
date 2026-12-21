import { promises as fs } from 'node:fs'
import { relative, join, isAbsolute } from 'node:path'
import { parse as toml } from 'smol-toml'
import { parse as yaml } from 'yaml'
import {
  digest,
  redact,
  validPart,
  sensitive,
  excluded,
  safeChild,
  localFolder,
  readSmall,
  noLink,
} from './files'
import { fingerprint } from './archives'
import type { Library } from './library'
import type { Store } from './store'
import type { Project, Resource, Kind } from '../shared/model'
import type { Capability, Catalog, EntryStatus, Origin, OriginRecord } from '../shared/catalog'
import { roleOf, type Role } from '../shared/workspace'

type Obj = Record<string, unknown>
type Location = { client: Origin; root: string; prefix: string; project?: Project }
type Row = { kind: Kind; item: OriginRecord; keys: string[]; variant: string; summary: string }
type SkillSource = {
  path: string
  root: string
  rel: string
  hash: string
  name: string
  role: Role
  version: string
}
type DiscoveryRoots = { home: string; codex?: string; dsh?: string }
const obj = (v: unknown): Obj => (!!v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const compact = (s: string) => s.trim().normalize('NFKC').toLowerCase().replace(/\s+/g, ' ')
const title = (v: unknown) => {
  const s = str(v).trim()
  return s.length &&
    s.length <= 120 &&
    redact(s) === s &&
    !/[\p{Cc}\u202a-\u202e\u2066-\u2069]|:\/\/|[?=]|[A-Za-z0-9_]{58,}/u.test(s)
    ? s
    : ''
}
const label = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '')
const roleFor = (name: string): Role => {
  const s = compact(name)
  if (/test|quality|playwright|e2e|验收|测试/.test(s)) return 'qa'
  if (/unreal|^ue(?:[-\s]|\d)|虚幻/.test(s)) return 'ue'
  if (/design|figma|image|icon|illustrat|配色|设计|^ui[- ]/.test(s)) return 'ui'
  if (/frontend|react|vue|svelte|webapp|browser|css|前端|gsap/.test(s)) return 'frontend'
  if (/backend|server|database|sql|后端/.test(s)) return 'backend'
  if (/mcp|data-|agent|大模型|人工智能/.test(s)) return 'ai'
  if (/product|requirement|产品|需求/.test(s)) return 'product'
  if (/deploy|devops|运维|发布/.test(s)) return 'ops'
  return 'common'
}
const textHash = (t: string) =>
  digest(
    t
      .replace(/^\uFEFF/, '')
      .replace(/\r\n/g, '\n')
      .trim(),
  )
const keyFor = (name: string) => 'name:' + compact(name)
const byVersion = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
const yamlData = (s: string) =>
  yaml(s, { schema: 'core', maxAliasCount: 0, uniqueKeys: true, logLevel: 'silent' })
function front(text: string) {
  const body = /^---[ \t]*\r?\n([\s\S]{1,12288}?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(
    text.replace(/^\uFEFF/, ''),
  )?.[1]
  if (!body) return {}
  try {
    return obj(yamlData(body))
  } catch {
    return {}
  }
}
// Identity keys are never sent to the renderer. In particular keep URLs, arguments,
// environment fields and inferred credentials out of the UI, logs and transfer files.
function endpoint(fields: Obj) {
  const raw = str(fields.url) || str(fields.serverUrl) || str(fields.server_url)
  if (raw) {
    try {
      const u = new URL(raw)
      if (!/^https?:$/.test(u.protocol)) return ''
      if (u.username || u.password || u.search || u.hash) return ''
      if (u.hostname === 'localhost') u.hostname = '127.0.0.1'
      return 'url:' + digest(u.origin + u.pathname)
    } catch {
      return ''
    }
  }
  const cmd = str(fields.command)
  const args = fields.args ?? []
  if (!cmd || !Array.isArray(args) || !args.every((s) => typeof s === 'string')) return ''
  const input = JSON.stringify([cmd, args, str(fields.cwd)])
  if (redact(input) !== input || /token|password|bearer|api[-_]?key|secret/i.test(input)) return ''
  return 'stdio:' + digest(input)
}

// Same display label with different implementations is ONE expandable card with
// separate variants. Never inherit grants or activate a variant by fuzzy matching.
export function groupCatalog(rows: Row[]): Capability[] {
  const sets = rows.map((_, i) => i)
  function root(i: number): number {
    while (sets[i] !== i) {
      sets[i] = sets[sets[i]]
      i = sets[i]
    }
    return i
  }
  const owner = new Map<string, number>()
  rows.forEach((row, i) => {
    for (const k of new Set(row.keys.filter(Boolean))) {
      const key = row.kind + ':' + k
      const previous = owner.get(key)
      if (previous === undefined) owner.set(key, i)
      else sets[root(i)] = root(previous)
    }
  })
  const members = new Map<number, Row[]>()
  rows.forEach((row, i) => {
    const k = root(i),
      group = members.get(k) || []
    group.push(row)
    members.set(k, group)
  })
  const score = (r: Row) =>
    r.item.resourceId
      ? r.item.status === 'enabled'
        ? 0
        : 1
      : r.item.status === 'cached' || r.item.status === 'disabled'
        ? 3
        : 2
  return [...members.values()]
    .map((group) => {
      group.sort(
        (a, b) =>
          score(a) - score(b) ||
          byVersion.compare(b.item.version || '', a.item.version || '') ||
          a.item.place.localeCompare(b.item.place),
      )
      const variants = [...new Set(group.map((row) => row.variant))]
      const best = group[0],
        items = group.map((row) => ({ ...row.item, variant: variants.indexOf(row.variant) + 1 }))
      return {
        id: digest(best.kind + '|' + keyFor(best.item.name)).slice(0, 24),
        kind: best.kind,
        name: best.item.name,
        role: best.item.role,
        roles: [...new Set(items.map((x) => x.role))],
        entries: items,
        summary: best.summary,
        variantCount: variants.length,
      }
    })
    .sort(
      (a, b) =>
        Number(!a.entries[0]?.resourceId) - Number(!b.entries[0]?.resourceId) ||
        a.name.localeCompare(b.name, 'zh-CN'),
    )
}

export class LocalCatalog {
  private pending?: Promise<Catalog>
  private cache?: { value: Catalog; key: string }
  private sources = new Map<string, SkillSource>()
  private files = new Map<string, { root: string; relative: string }>()
  locate(id: string) {
    const hit = this.files.get(id)
    if (!hit || localFolder(hit.root) !== hit.root) throw Error('原始位置已更改，请重新检测。')
    const file = safeChild(hit.root, hit.relative)
    if (!noLink(file).isFile()) throw Error('原始文件不存在。')
    return file
  }
  constructor(
    private db: Store,
    private lib: Library,
    private roots: DiscoveryRoots,
  ) {}
  invalidate() {
    this.cache = undefined
  }
  async read(force = false): Promise<Catalog> {
    if (this.pending) await this.pending
    const resources = this.db.resources(),
      projects = this.db.projects()
    const key = digest(
      JSON.stringify([
        resources.map((r) => [r.id, r.digest, r.role, r.enabled]),
        projects.map((p) => [p.id, p.path, p.role]),
      ]),
    )
    if (!force && this.cache?.key === key && Date.now() - this.cache.value.updated < 60000)
      return this.cache.value
    if (this.pending) return this.pending
    const scan = new Scanner(this.roots)
    this.pending = scan.read(resources, projects).then((value) => {
      this.cache = { value, key }
      this.sources = scan.sources
      this.files = scan.locations
      return value
    })
    try {
      return await this.pending
    } finally {
      this.pending = undefined
    }
  }
  async adopt(id: string) {
    const src = this.sources.get(id)
    if (!src) throw Error('此来源不能直接登记，请刷新后检查。')
    const path = safeChild(src.root, src.rel)
    if (
      localFolder(path) !== src.path ||
      textHash(readSmall(safeChild(path, 'SKILL.md'), 524288)) !== src.hash
    )
      throw Error('技能内容已变化，请刷新后核对。')
    const fp = await fingerprint(path)
    if (textHash(readSmall(safeChild(path, 'SKILL.md'), 524288)) !== src.hash)
      throw Error('技能内容已变化，请重新检测。')
    const existing = this.db.resources().find((r) => r.kind === 'skill' && r.digest === fp.digest)
    if (existing) return existing
    const name = src.name
    const version = this.db
      .resources()
      .some((r) => r.kind === 'skill' && r.name === name && r.version === src.version)
      ? 'local-' + fp.digest.slice(0, 10)
      : src.version
    const skill = await this.lib.import(
      {
        kind: 'skill',
        role: src.role,
        name,
        version,
        description: '本机 Skill 副本，启用前请核对说明与文件。',
        path,
      },
      fp.digest,
    )
    this.invalidate()
    return skill
  }
}

class Scanner {
  readonly sources = new Map<string, SkillSource>()
  readonly locations = new Map<string, { root: string; relative: string }>()
  private rows: Row[] = []
  private notices = new Set<string>()
  private seen = new Set<string>()
  private files = 0
  private bytes = 0
  private dirs = 0
  private capped = false
  constructor(private roots: DiscoveryRoots) {}
  private location(base: Location, where: string) {
    return base.prefix + (where ? '/' + label(where) : '')
  }
  private notice(base: Location, file: string) {
    if (this.notices.size < 15)
      this.notices.add('未读取 ' + this.location(base, file) + '，请检查格式、大小或访问权限。')
  }
  private async path(base: Location, rel: string, dir: boolean) {
    const path = join(base.root, rel)
    if (
      !isAbsolute(path) ||
      /^[\\/]{2}/.test(path) ||
      rel.split(/[\\/]/).some((x) => !validPart(x) || x === '.codegraph' || x === '..')
    )
      return
    try {
      const st = await fs.lstat(path)
      if (st.isSymbolicLink() || (dir ? !st.isDirectory() : !st.isFile())) return
      if (!dir && (st.size > 524288 || this.bytes + st.size > 48 * 1024 * 1024)) {
        this.notice(base, rel)
        return
      }
      if (relative(path, await fs.realpath(path)) !== '') return
      if (!dir) {
        this.files++
        this.bytes += st.size
      }
      return path
    } catch (e) {
      if (!['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code || '')) this.notice(base, rel)
    }
  }
  private async file(base: Location, rel: string) {
    if (this.files >= 2300) {
      this.capped = true
      return
    }
    const path = await this.path(base, rel, false)
    if (!path) return
    try {
      return (await fs.readFile(path, 'utf8')).replace(/^\uFEFF/, '')
    } catch {
      this.notice(base, rel)
    }
  }
  private async folders(base: Location, rel: string, limit = 240) {
    if (this.dirs > 640) {
      this.capped = true
      return []
    }
    const path = await this.path(base, rel, true)
    if (!path) return []
    this.dirs++
    const result: string[] = []
    try {
      const entries = await fs.opendir(path)
      for await (const e of entries) {
        if (
          e.isDirectory() &&
          !e.isSymbolicLink() &&
          !e.name.startsWith('.') &&
          !sensitive(e.name) &&
          !excluded(e.name) &&
          validPart(e.name) &&
          title(e.name)
        ) {
          if (result.length === limit) {
            this.capped = true
            break
          }
          result.push(e.name)
        }
      }
    } catch {
      this.notice(base, rel)
    }
    return result.sort()
  }
  private async parsed(base: Location, rel: string, format = 'json'): Promise<unknown> {
    const raw = await this.file(base, rel)
    if (!raw) return
    try {
      if (format === 'toml') return toml(raw, { maxDepth: 40 })
      if (format === 'yaml') return yamlData(raw)
      return JSON.parse(raw)
    } catch {
      this.notice(base, rel)
    }
  }
  private add(
    base: Location,
    rel: string,
    kind: Kind,
    name: string,
    keys: string[],
    variant: string,
    status: EntryStatus,
    version?: string,
    r?: Resource,
  ) {
    const place = this.location(base, rel)
    const id = digest(JSON.stringify([base.client, place, kind, name, base.project?.id, r?.id])).slice(0, 28)
    if (this.seen.has(id) || !name) return
    if (this.rows.length >= 3500) {
      this.capped = true
      return
    }
    this.seen.add(id)
    const role = r ? r.role || roleOf(r.id) : base.project?.role || roleFor(name)
    if (!r) this.locations.set(id, { root: base.root, relative: rel })
    const item: OriginRecord = {
      id,
      client: base.client,
      place,
      project: base.project?.name,
      projectId: base.project?.id,
      role,
      name,
      version,
      status,
      resourceId: r?.id,
    }
    this.rows.push({ kind, item, keys: [keyFor(name), ...keys], variant, summary: r?.description || '' })
    return item
  }
  private async skills(base: Location, rel: string, canImport = true, source?: EntryStatus) {
    const names = await this.folders(base, rel)
    const one = async (name: string) => {
      if (/^adw-(?:frontend|ui|ue|product|backend|qa|ai|ops|common)$/.test(name)) return
      const folder = rel + '/' + name
      const file = folder + '/SKILL.md'
      const raw = await this.file(base, file)
      if (!raw?.trim()) return
      const meta = front(raw)
      const display = title(meta.name) || name
      const version = title(meta.version) || title(obj(meta.metadata).version) || undefined
      const hash = textHash(raw)
      const origin = this.add(
        base,
        file,
        'skill',
        display,
        ['entry:' + hash],
        hash,
        source || 'found',
        version,
      )
      if (origin && canImport && validPart(display) && display.length <= 54 && !display.startsWith('.')) {
        origin.canImport = true
        this.sources.set(origin.id, {
          root: base.root,
          rel: folder,
          path: join(base.root, folder),
          name: display,
          role: origin.role,
          hash,
          version:
            version && /^[A-Za-z0-9][.\w+-]{0,27}$/.test(version) ? version : 'local-' + hash.slice(0, 10),
        })
      }
    }
    for (let i = 0; i < names.length; i += 12) await Promise.all(names.slice(i, i + 12).map(one))
  }
  private mcp(base: Location, rel: string, servers: unknown, parent?: EntryStatus) {
    for (const [key, raw] of Object.entries(obj(servers)).slice(0, 250)) {
      const cfg = obj(raw),
        name = title(cfg.serverName) || title(key)
      if (!name || !Object.keys(cfg).length) continue
      const address = endpoint(cfg)
      const status =
        cfg.enabled === false || cfg.disabled === true || parent === 'disabled'
          ? 'disabled'
          : parent === 'cached'
            ? 'cached'
            : 'declared'
      const keys = [address]
      if (
        /^adw_[a-z]+_[0-9a-f]{6}$/.test(name) &&
        Array.isArray(cfg.args) &&
        cfg.args.some((v) => /[\\/]客户端工具[\\/]workspace\.cjs$/.test(str(v)))
      )
        keys.push('workspace-service')
      this.add(base, rel, 'mcp', name, keys, address || digest(this.location(base, rel) + key), status)
    }
  }
  private async mcpFile(base: Location, rel: string, parent?: EntryStatus) {
    const data = obj(await this.parsed(base, rel))
    this.mcp(base, rel, data.mcpServers || data.mcp_servers, parent)
  }
  private async plugin(base: Location, dir: string, name: string, status: EntryStatus, version?: string) {
    let data: Obj = {},
      file = ''
    for (const leaf of ['.codex-plugin/plugin.json', 'plugin.json', 'gemini-extension.json']) {
      file = dir + '/' + leaf
      data = obj(await this.parsed(base, file))
      if (Object.keys(data).length) break
    }
    if (!Object.keys(data).length) return false
    const actual = title(data.name) || name
    const v = title(data.version) || version
    const repo = str(data.repository) || str(obj(data.repository).url)
    const canonical = repo.replace(/\.git$/, '').toLowerCase()
    this.add(
      base,
      file,
      'plugin',
      actual,
      [keyFor(name)],
      digest([canonical || base.client, actual, v].join('|')),
      status,
      v,
    )
    await this.skills(base, dir + '/skills', false, status)
    for (const leaf of ['.mcp.json', 'mcp_config.json']) await this.mcpFile(base, dir + '/' + leaf, status)
    if (typeof data.mcpServers === 'object') this.mcp(base, file, data.mcpServers, status)
    return true
  }
  private async codex(base: Location, file: string, includeCache: boolean) {
    const data = obj(await this.parsed(base, file, 'toml'))
    this.mcp(base, file, data.mcp_servers)
    const configured = obj(data.plugins)
    const found = new Set<string>()
    if (includeCache) {
      // Only known package levels and the newest manifest. Never walk package caches recursively.
      for (const channel of await this.folders(base, 'plugins/cache', 20)) {
        const parent = 'plugins/cache/' + channel
        for (const plug of await this.folders(base, parent, 90)) {
          const key = plug + '@' + channel.replace(/-remote$/, '')
          const code = Object.hasOwn(configured, key) ? key : plug + '@' + channel
          const cfg = obj(configured[code])
          const status = cfg.enabled === false ? 'disabled' : cfg.enabled === true ? 'declared' : 'cached'
          const versions = (await this.folders(base, parent + '/' + plug, 50))
            .sort(byVersion.compare)
            .reverse()
          for (const v of versions.slice(0, 2)) {
            if (await this.plugin(base, parent + '/' + plug + '/' + v, plug, status, v)) {
              found.add(code)
              break
            }
          }
        }
      }
    }
    for (const [key, v] of Object.entries(configured)) {
      const name = title(key.split('@')[0])
      if (!name || found.has(key)) continue
      this.add(
        base,
        file,
        'plugin',
        name,
        [],
        digest(key),
        obj(v).enabled === false ? 'disabled' : 'declared',
      )
    }
  }
  private async deepseek(base: Location) {
    for (const profile of await this.folders(base, 'profiles', 12)) {
      const prefix = 'profiles/' + profile + '/'
      const file = prefix + 'package.json'
      const pkg = obj(await this.parsed(base, file))
      const bundles = obj(obj(pkg.dsh).profile).bundles
      const deps = obj(pkg.dependencies)
      if (Array.isArray(bundles))
        for (const raw of bundles.slice(0, 100)) {
          const name = title(raw)
          if (!name) continue
          const ver = str(deps[name])
          const version = /^[~^]?\d+\.\d+\.\d+[-.\w]*$/.test(ver) ? ver : undefined
          this.add(base, file, 'plugin', name, [], digest(name + version), 'declared', version)
        }
      for (const leaf of ['cordis.yml', 'cordis.patch.yml']) {
        const config = await this.parsed(base, prefix + leaf, 'yaml')
        const visit = (value: unknown, depth = 0) => {
          if (depth > 7) return
          if (Array.isArray(value)) {
            for (const entry of value.slice(0, 100)) visit(entry, depth + 1)
            return
          }
          const row = obj(value),
            cfg = obj(row.config)
          if (!Object.keys(row).length) return
          if (row.id === 'mcp-manager' || str(row.name).endsWith('/dsh-mcp-manager')) {
            const list = cfg.servers
            if (Array.isArray(list)) {
              for (const v of list.slice(0, 100)) {
                const entry = obj(v),
                  server = title(entry.serverName) || title(entry.name)
                if (server) this.mcp(base, prefix + leaf, { [server]: entry })
              }
            } else this.mcp(base, prefix + leaf, list)
          } else if (/dsh-mcp-(?:client|manager\/server)$/.test(str(row.name)) && title(cfg.serverName)) {
            this.mcp(base, prefix + leaf, { [title(cfg.serverName)]: cfg })
          }
          for (const key of ['insert', 'plugins', 'children', 'update', 'patch'])
            if (row[key]) visit(row[key], depth + 1)
        }
        visit(config)
      }
    }
  }
  private async managed(resources: Resource[]) {
    for (const r of resources) {
      const base: Location = { root: r.path, prefix: '工作台', client: 'workspace' }
      const keys = ['digest:' + r.digest]
      let variant = r.digest
      const raw =
        r.kind === 'skill' || r.kind === 'mcp' || r.kind === 'plugin' ? await this.file(base, r.entry) : ''
      if (r.kind === 'skill' && raw) {
        const name = title(front(raw).name)
        if (name) keys.push(keyFor(name))
        variant = textHash(raw)
        keys.push('entry:' + variant)
      }
      if (r.kind === 'mcp' && r.entry === 'mcp.json' && raw) {
        try {
          const data = obj(JSON.parse(raw))
          const address = endpoint(data)
          if (address) {
            keys.push(address)
            variant = address
          }
          if (title(data.name)) keys.push(keyFor(title(data.name)))
        } catch {
          this.notice(base, r.entry)
        }
      }
      if (r.kind === 'mcp' && r.id === 'adw-tools-v1') keys.push('workspace-service')
      this.add(
        base,
        r.name + '/' + r.version + '/' + r.entry,
        r.kind,
        r.name,
        keys,
        variant,
        r.enabled ? 'enabled' : 'disabled',
        r.version,
        r,
      )
    }
  }
  async read(resources: Resource[], projects: Project[]): Promise<Catalog> {
    const home = this.roots.home
    await this.managed(resources)
    const general: Location = { client: 'shared', root: home, prefix: '~' }
    const codex: Location = {
      client: 'codex',
      root: this.roots.codex || join(home, '.codex'),
      prefix: this.roots.codex ? 'CODEX_HOME' : '~/.codex',
    }
    const agy: Location = { client: 'antigravity', root: home, prefix: '~' }
    const dsh: Location = {
      client: 'deepseek',
      root: this.roots.dsh || join(home, '.dsh'),
      prefix: this.roots.dsh ? 'DSH_HOME' : '~/.dsh',
    }
    await this.skills(general, '.agents/skills')
    await this.skills(codex, 'skills')
    await this.skills(codex, 'skills/.system', false)
    await this.skills(dsh, 'skills')
    await this.mcpFile(dsh, 'mcp.json')
    for (const sub of [
      '.gemini/config',
      '.gemini/antigravity',
      '.gemini/antigravity-cli',
      '.gemini/antigravity-ide',
      '.gemini',
    ]) {
      await this.skills(agy, sub + '/skills')
      await this.mcpFile(agy, sub + '/mcp_config.json')
      for (const name of await this.folders(agy, sub + '/plugins', 120))
        await this.plugin(agy, sub + '/plugins/' + name, name, 'found')
    }
    await this.codex(codex, 'config.toml', true)
    await this.deepseek(dsh)
    for (const project of projects.slice(0, 60)) {
      if (this.capped) break
      try {
        if (localFolder(project.path) !== project.path) continue
      } catch {
        continue
      }
      const base: Location = { client: 'shared', root: project.path, prefix: project.name, project }
      for (const [path, client] of [
        ['.agents/skills', 'shared'],
        ['.agent/skills', 'antigravity'],
        ['.dsh/skills', 'deepseek'],
        ['.codex/skills', 'codex'],
      ] as const)
        await this.skills({ ...base, client }, path)
      await this.codex({ ...base, client: 'codex' }, '.codex/config.toml', false)
      await this.mcpFile({ ...base, client: 'antigravity' }, '.agents/mcp_config.json')
      await this.mcpFile({ ...base, client: 'deepseek' }, '.dsh/mcp.json')
      await this.mcpFile(base, '.mcp.json')
      for (const plug of await this.folders(base, '.agents/plugins', 45))
        await this.plugin(base, '.agents/plugins/' + plug, plug, 'found')
    }
    if (this.capped || projects.length > 60) this.notices.add('本次已达到扫描上限，仅显示已发现的来源。')
    return {
      items: groupCatalog(this.rows),
      inspected: this.rows.length,
      updated: Date.now(),
      notices: [...this.notices],
    }
  }
}
