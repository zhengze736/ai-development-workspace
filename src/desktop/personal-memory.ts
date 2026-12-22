import { basename, dirname, join, resolve, isAbsolute, sep } from 'node:path'
import { existsSync, readdirSync, realpathSync, writeFileSync, promises as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'
import type { Store } from './store'
import {
  digest,
  ensure,
  readSmall,
  safeChild,
  localFolder,
  sensitive,
  excluded,
  noLink,
  redact,
  titleDir,
  field,
  within,
} from './files'
import {
  defaultPreferences,
  type MemoryHit,
  type NewMemory,
  type Source,
  type SourceMode,
  type MemoryChannel,
  type MemoryConnection,
  type Preferences,
  type RecallRequest,
  type Selection,
  type SearchResult,
} from '../shared/knowledge'
import { roles, type Role } from '../shared/workspace'
import type { Project } from '../shared/model'
import { projectFolder } from './collaboration'
import type { Library } from './library'
import { configuredAddress, executeNote, memoryRuntime } from './obsidian-bridge'

const SEP = 'Codex-Memory'
const lower = (s: string) => s.normalize('NFKC').toLowerCase()
const key = (s: string) => digest(lower(resolve(s))).slice(0, 22)
const safeName = (s: string) =>
  !s.startsWith('.') &&
  !excluded(s) &&
  !sensitive(s) &&
  !/(password|credentials?|tokens?|secrets?|private[-_ ]?keys?|密钥|密码|口令|私钥|账密|登录凭证)/i.test(s)
function scrub(s: string) {
  return redact(s)
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[邮箱已隐藏]')
    .replace(/(?:api[_ -]?key|password|secret|token|密钥|密码|令牌)\s*[:=：]\s*[^\s，。]+/gi, '[已隐藏]')
    .replace(/[a-zA-Z]:[\\/]+Users[\\/]+[^\\/\s]+/gi, '<个人目录>')
}
const chinese = new Intl.Segmenter('zh-CN', { granularity: 'word' })
export function words(s: string) {
  const pieces: string[] = []
  for (const x of chinese.segment(lower(s).slice(0, 1500))) {
    if (!x.isWordLike) continue
    const part = x.segment
    if (
      part.length > 1 &&
      part.length <= 65 &&
      !/^(需要|这里|这个|这些|实现|进行|对应|使用|项目|页面|当前|工作|根据|功能|可以|请|修改|添加|the|for|with|and|of|to|in|an|is|on|this|that|to)$/i.test(
        part,
      )
    )
      pieces.push(part)
  }
  return [...new Set(pieces)].slice(0, 28)
}
function activeLines(raw: string) {
  const lines = raw.replace(/\r/g, '').split('\n')
  let allowed = true,
    code = false
  const global = lines.findIndex((line) => /^##\s+Active Rules\s*$/i.test(line))
  let end = lines.length
  if (global >= 0) {
    const next = lines.findIndex(
      (x, i) =>
        i > global &&
        /^(?:#\s|##\s+(?:archive|inactive|history|deprecated|obsolete|已停用|归档|历史|废弃|附录))/i.test(x),
    )
    if (next > global) end = next
  }
  return lines.map((source, i) => {
    const text = source.trim()
    if (/^(`{3}|~{3})/.test(text)) {
      code = !code
      return ''
    }
    if (/^---\s*$/.test(text) && (i === 0 || !allowed)) {
      allowed = !allowed
      return ''
    }
    if (
      code ||
      !allowed ||
      (global >= 0 && (i <= global || i >= end)) ||
      /^\s*(?:<!--|<script|BEGIN .*KEY)/i.test(text)
    )
      return ''
    return scrub(text).slice(0, 850)
  })
}
type Candidate = { hit: MemoryHit; score: number }
type Cache = { requestHash: string; hits: MemoryHit[]; created: number }
const configPaths = (base: string) => join(base, 'obsidian', 'obsidian.json')
function registered(base: string) {
  try {
    const obj = JSON.parse(readSmall(configPaths(base), 1024 * 1024))
    return (Object.values(obj.vaults || {}) as { path: string; open?: boolean }[])
      .filter((r) => typeof r?.path === 'string' && isAbsolute(r.path) && !/^[\\/]{2}/.test(r.path))
      .slice(0, 18)
  } catch {
    return []
  }
}
function newest<T>(items: Map<string, T>, max: number) {
  if (items.size >= max) {
    const first = items.keys().next().value
    if (first) items.delete(first)
  }
}
const requestHash = (q: RecallRequest) =>
  digest(JSON.stringify([q.projectId, q.role || 'frontend', q.request.trim()]))
export type Locations = { home: string; appData: string; source: string; isolated: boolean }
export class PersonalMemory {
  private notes = new Map<string, MemoryHit>()
  private tokens = new Map<string, Cache>()
  private roots: Source[] = []
  private dir: string
  private pending = false
  private codexConfigured = false
  private bundled = false
  private last?: Pick<MemoryConnection, 'linked' | 'checkedAt' | 'error'>
  get busy() {
    return this.pending
  }
  get connection(): MemoryConnection {
    const saved = this.db.get<MemoryChannel>('setting', 'memoryChannel')
    return {
      target: saved || (this.codexConfigured ? 'codex' : 'builtin'),
      builtin: this.bundled,
      codex: this.codexConfigured,
      ...this.last,
    }
  }
  constructor(
    private db: Store,
    lib: Library,
    private env: Locations,
  ) {
    this.dir = lib.folder('memory')
    if (db.readOnly) this.reload()
    else this.init()
  }
  get prefs() {
    return { ...defaultPreferences, ...this.db.get<Preferences>('setting', 'knowledge') }
  }
  preferences(p: Preferences) {
    if (
      !Number.isInteger(p.limit) ||
      p.limit < 1 ||
      p.limit > 8 ||
      typeof p.autoGraph !== 'boolean' ||
      typeof p.autoRecall !== 'boolean'
    )
      throw Error('记忆引用上限为 1 至 8 条。')
    this.db.set('setting', 'knowledge', { autoGraph: p.autoGraph, autoRecall: p.autoRecall, limit: p.limit })
    this.tokens.clear()
  }
  private init() {
    ensure(this.dir)
    const folders = ['00-Global', '10-Shared', '20-Projects', '30-Roles', '90-Assets']
    for (const name of folders) ensure(safeChild(this.dir, SEP + '/' + name))
    const config = ensure(safeChild(this.dir, '.obsidian'))
    const app = safeChild(config, 'app.json')
    if (!existsSync(app))
      writeFileSync(
        app,
        JSON.stringify(
          {
            newFileLocation: 'folder',
            newFileFolderPath: 'Codex-Memory/10-Shared',
            attachmentFolderPath: 'Codex-Memory/90-Assets',
            useMarkdownLinks: true,
            alwaysUpdateLinks: true,
            trashOption: 'local',
          },
          null,
          2,
        ),
        { flag: 'wx' },
      )
    const readme = safeChild(this.dir, '记忆库使用说明.md')
    if (!existsSync(readme))
      writeFileSync(
        readme,
        '# 个人开发记忆\n\n在 Obsidian 中选择“打开本地仓库”，选择本目录即可管理笔记。工作台只识别 Markdown，已有外部库只读。\n\n00-Global 放通用规则，10-Shared 放可检索的公共经验，20-Projects 按工程归档，30-Roles 按岗位归档。仅保存经确认、可复用且不含个人信息和凭据的内容。模型执行前可在确认窗口排除不需要的摘录。\n',
        { flag: 'wx' },
      )
    this.reload()
  }
  reload() {
    const registeredDirs = registered(this.env.appData)
    const sources = new Map<string, Source>()
    const add = (path: string, type: Source['type'], name: string, defaultMode: SourceMode) => {
      if (!isAbsolute(path) || /^[\\/]{2}/.test(path)) return
      try {
        if (existsSync(path)) path = localFolder(path)
      } catch {
        return
      }
      const id = key(path)
      if (sources.has(id)) return
      sources.set(id, {
        id,
        name,
        type,
        path,
        mode: this.db.get<SourceMode>('sourceMode', id) || defaultMode,
        available: existsSync(path),
        registered: registeredDirs.some((v) => key(v.path) === id),
      })
    }
    add(this.dir, 'private', '工作台个人记忆', 'rules')
    const native = join(this.env.home, '.codex/obsidian-vault')
    if (existsSync(join(native, SEP))) add(native, 'codex', 'Codex 开发记忆', 'rules')
    for (const r of registeredDirs) add(r.path, 'obsidian', basename(r.path), 'search')
    for (const s of this.db.list<Source>('vault')) add(s.path, 'linked', s.name, 'search')
    this.roots = [...sources.values()]
    this.last = undefined
    const runtime = memoryRuntime(this.env)
    this.bundled = existsSync(runtime.module) && existsSync(runtime.node) && existsSync(runtime.manifest)
    try {
      this.codexConfigured =
        this.roots.some((s) => s.type === 'codex' && s.available) && !!configuredAddress(this.env)
    } catch {
      this.codexConfigured = false
    }
  }
  get sources() {
    return this.roots
  }
  source(id: string) {
    const root = this.roots.find((r) => r.id === id)
    if (!root) throw Error('该库尚未连接。')
    return root
  }
  link(path: string) {
    const folder = localFolder(path)
    if (
      dirname(folder) === folder ||
      [this.env.home, this.env.appData, this.env.source, dirname(this.dir)].some((home) =>
        within(folder, home),
      ) ||
      folder
        .split(sep)
        .some((x) => ['.git', '.svn', 'node_modules', '.codegraph', '.ssh', '.aws'].includes(x.toLowerCase()))
    )
      throw Error('请选择具体的笔记库，不要选择个人根目录、软件目录或凭据目录。')
    if (
      !existsSync(join(folder, SEP)) &&
      !existsSync(join(folder, '.obsidian')) &&
      !readdirSync(folder).some((n) => n.toLowerCase().endsWith('.md'))
    )
      throw Error('请选择包含 .obsidian、Codex-Memory 或 Markdown 文件的目录。')
    const id = key(folder)
    this.db.set('vault', id, { name: basename(folder), id, path: folder })
    this.reload()
    return this.source(id)
  }
  setMode(id: string, mode: SourceMode) {
    this.source(id)
    if (!['off', 'search', 'rules', 'matches'].includes(mode)) throw Error('请选择检索范围。')
    this.db.set('sourceMode', id, mode)
    this.reload()
    this.tokens.clear()
  }
  private base(s: Source) {
    return existsSync(join(s.path, SEP)) ? SEP + '/' : ''
  }
  private classify(s: Source, path: string, p?: Project, role?: Role): MemoryHit['kind'] {
    const parts = path.slice(path.startsWith(SEP + '/') ? SEP.length + 1 : 0).split('/')
    if (parts[0] === '00-Global') return '通用规则'
    if (parts[0] === '10-Shared') return '共享记忆'
    if (parts[0] === '30-Roles' && role && ([role, roles[role]] as string[]).includes(parts[1]))
      return '岗位规则'
    if (p && ['10-Projects', '20-Projects'].includes(parts[0])) {
      const name = lower(p.name),
        parent = lower(basename(dirname(p.path)))
      const names = [lower(projectFolder(p))]
      if (s.type !== 'private') {
        if (!['web', 'app', 'src', 'server', 'ui', 'api', 'client', 'frontend', 'backend'].includes(name))
          names.push(name)
        else if (parent.length >= 3) names.push(parent)
      }
      if (names.includes(lower(parts[1] || ''))) return '项目记忆'
    }
    return '个人笔记'
  }
  private match(
    s: Source,
    path: string,
    raw: string,
    query: string,
    p?: Project,
    role?: Role,
    automatic = false,
  ): Candidate | undefined {
    if (
      raw.includes('\0') ||
      /-----BEGIN [^-]*PRIVATE KEY|^(?:private|sensitive|excludeFromAI)\s*:\s*true\s*$/im.test(raw)
    )
      return
    const kind = this.classify(s, path, p, role)
    if (
      automatic &&
      kind === '个人笔记' &&
      (s.mode !== 'matches' ||
        /^(?:Codex-Memory\/)?(?:10-Projects|20-Projects|30-Roles|90-Indexes)\//.test(path))
    )
      return
    const lines = activeLines(raw)
    const title = scrub(raw.match(/^#\s+(.{1,110})$/m)?.[1] || basename(path, '.md')).slice(0, 110)
    const q = lower(query.trim()).replace(/^#/, '')
    const terms = [...new Set([q.length < 90 ? q : '', ...words(q)].filter(Boolean))]
    const titleKey = lower(title + ' ' + path)
    const tagLine = (line: string) => !!line && line.split(/\s+/).every((part) => /^#[^#\s]+$/.test(part))
    const tags = lower((raw.match(/^tags:\s*[^\r\n]+/im)?.[0] || '') + ' ' + lines.filter(tagLine).join(' '))
    let score = 0,
      index = -1
    const weight = (text: string) =>
      terms.reduce((sum, word) => sum + (text.includes(word) ? Math.min(18, word.length + 2) : 0), 0)
    for (const [i, line] of lines.entries()) {
      if (!line || /^#{1,6}\s/.test(line) || tagLine(line)) continue
      const count = weight(lower(line))
      if (index === -1 || count > score) {
        score = count
        index = i
      }
    }
    if (index === -1) return
    const matched = score + weight(titleKey) * 2 + weight(tags)
    const rule = ['通用规则', '岗位规则'].includes(kind)
    if (q && !matched && !(automatic && rule)) return
    if (automatic && !rule && !matched) return
    const text = lines
      .slice(index, index + 2)
      .filter((v) => !!v && !tagLine(v) && !/^#{1,6}\s/.test(v))
      .join(' ')
      .slice(0, 460)
    if (!text || text.includes('[已隐藏]')) return
    const hash = digest(raw)
    const id = digest(JSON.stringify([s.id, path, hash, text]))
    const hit = { id, sourceId: s.id, source: s.name, path, title, text, line: index + 1, hash, kind }
    return { hit, score: matched + (kind === '项目记忆' ? 15 : rule ? 12 : 0) }
  }
  async search(
    query: string,
    sourceId?: string,
    p?: Project,
    role?: Role,
    automatic = false,
    allowedSources?: ReadonlySet<string>,
  ): Promise<SearchResult> {
    const text = field(query, 11000, '关键词', true)
    const warnings: string[] = [],
      found: Candidate[] = []
    let scanned = 0,
      bytes = 0,
      folders = 0
    const folderLimit = automatic ? 130 : 300
    const budget = automatic ? 180 : 600
    const limit = automatic ? this.prefs.limit : 35
    for (const s of this.roots.filter(
      (r) =>
        r.mode !== 'off' &&
        (!allowedSources || allowedSources.has(r.id)) &&
        (!sourceId || r.id === sourceId) &&
        (!automatic || r.mode === 'rules' || r.mode === 'matches'),
    )) {
      if (!existsSync(s.path)) {
        warnings.push(s.name + ' 暂时不可用。')
        continue
      }
      const base = this.base(s)
      const walk = async (sub: string, depth: number): Promise<void> => {
        if (depth > 10 || scanned >= budget || bytes >= 18 * 1024 * 1024 || folders++ >= folderLimit) return
        const dir = sub ? safeChild(s.path, sub) : s.path
        if (!existsSync(dir) || !noLink(dir).isDirectory()) return
        const names = await fs.readdir(dir, { withFileTypes: true })
        for (const ent of names.slice(0, 1200)) {
          if (scanned >= budget || bytes >= 18 * 1024 * 1024) break
          if (ent.isSymbolicLink() || !safeName(ent.name)) continue
          const rel = sub ? sub + '/' + ent.name : ent.name
          try {
            if (ent.isDirectory()) {
              if (
                automatic &&
                ['20-Projects', '10-Projects', '30-Roles'].some((n) => sub === base + n) &&
                this.classify(s, rel + '/entry.md', p, role) === '个人笔记'
              )
                continue
              await walk(rel, depth + 1)
            } else if (ent.isFile() && /\.md$/i.test(ent.name) && ent.name !== '目录说明.md') {
              if (automatic && this.classify(s, rel, p, role) === '个人笔记' && s.mode !== 'matches') continue
              const path = safeChild(s.path, rel)
              const stat = await fs.lstat(path)
              if (!stat.isFile() || stat.size > 256 * 1024) continue
              scanned++
              bytes += stat.size
              const raw = (await fs.readFile(path, 'utf8')).replace(/^\uFEFF/, '')
              const match = this.match(s, rel, raw, text, p, role, automatic)
              if (match) found.push(match)
            }
          } catch {
            /* unreadable personal notes are never forwarded */
          }
        }
      }
      try {
        if (automatic && (allowedSources || s.mode !== 'matches'))
          for (const dir of ['00-Global', '30-Roles', '20-Projects', '10-Projects', '10-Shared'])
            await walk(base + dir, 0)
        else await walk('', 0)
      } catch {
        warnings.push(s.name + ' 读取受限，已跳过。')
      }
    }
    if (scanned >= budget || bytes >= 18 * 1024 * 1024 || folders >= folderLimit)
      warnings.push('已达到本次检索上限，可指定更小的资料库。')
    const seen = new Set<string>()
    const hits = found
      .sort((a, b) => b.score - a.score || a.hit.path.localeCompare(b.hit.path))
      .map((c) => c.hit)
      .filter((h) => {
        if (seen.has(h.hash)) return false
        seen.add(h.hash)
        return true
      })
      .slice(0, limit)
    for (const hit of hits) {
      newest(this.notes, 350)
      this.notes.set(hit.id, hit)
    }
    return { hits, scanned, warnings }
  }
  private checked(hit: MemoryHit) {
    const src = this.source(hit.sourceId)
    if (src.mode === 'off' || key(realpathSync.native(src.path)) !== src.id)
      throw Error('记忆来源已停用或路径发生变化。')
    const file = safeChild(src.path, hit.path)
    if (digest(readSmall(file, 256 * 1024)) !== hit.hash) throw Error('记忆内容已更新，请重新检索并确认。')
    return file
  }
  open(id: string) {
    const hit = this.notes.get(id)
    if (!hit) throw Error('请重新搜索这条记忆。')
    return this.checked(hit)
  }
  async preview(q: RecallRequest) {
    const p = this.db.project(q.projectId)
    const role = q.role || 'frontend'
    if (!Object.hasOwn(roles, role)) throw Error('岗位不正确。')
    const result: SearchResult = this.prefs.autoRecall
      ? await this.search(q.request, undefined, p, role, true)
      : { hits: [], warnings: [], scanned: 0 }
    const chosen: MemoryHit[] = []
    for (const id of q.manual || []) {
      const hit = this.notes.get(id)
      if (!hit) throw Error('所选记忆已过期，请重新选用。')
      this.checked(hit)
      if (!chosen.some((h) => h.id === id)) chosen.push(hit)
    }
    if (chosen.length > 8) throw Error('单次最多带入 8 条记忆。')
    for (const hit of result.hits)
      if (chosen.length < 8 && !chosen.some((h) => h.id === hit.id)) chosen.push(hit)
    const token = randomUUID()
    newest(this.tokens, 40)
    this.tokens.set(token, { requestHash: requestHash(q), hits: chosen, created: Date.now() })
    return { token, hits: chosen, warnings: result.warnings }
  }
  take(q: RecallRequest, selection?: Selection) {
    if (!selection) return []
    const bundle = this.tokens.get(selection.token)
    if (!bundle || Date.now() - bundle.created > 15 * 60 * 1000 || bundle.requestHash !== requestHash(q))
      throw Error('需求或记忆已更新，请重新预览。')
    if (!Array.isArray(selection.ids) || selection.ids.length > 8) throw Error('记忆选择无效。')
    const selected = [...new Set(selection.ids)].map((id) => {
      const hit = bundle.hits.find((h) => h.id === id)
      if (!hit) throw Error('记忆不在本次预览中。')
      this.checked(hit)
      return hit
    })
    this.tokens.delete(selection.token)
    return selected
  }
  private buildNote(data: NewMemory, src: Source, stable = false) {
    if (src.mode === 'off') throw Error('请先启用工作台个人记忆。')
    const title = field(data.title, 75, '标题'),
      text = field(data.text, 7000, '正文'),
      tags = field(data.tags, 160, '关键词', true)
    const raw = [title, text, tags].join('\n')
    if (scrub(raw) !== raw || /\b(?:password|credentials|authorization)\b|密钥|密码|私钥|凭据/i.test(raw))
      throw Error('请先去除敏感信息。')
    let scope = ''
    switch (data.kind) {
      case 'rule':
        scope = '00-Global'
        break
      case 'shared':
        scope = '10-Shared'
        break
      case 'project':
        scope = '20-Projects/' + projectFolder(this.db.project(data.projectId || ''))
        break
      case 'role':
        if (!data.role || !Object.hasOwn(roles, data.role)) throw Error('请选择岗位。')
        scope = '30-Roles/' + roles[data.role]
        break
      default:
        throw Error('无效分类。')
    }
    if (
      stable &&
      (text.length > 1800 ||
        raw.split('\n').length > 32 ||
        scrub(raw) !== raw ||
        /\b(?:bearer|credential|secret|token|cookie|api[_ -]?key)\b\s*[:=： ]\s*\S+|(?:[A-Za-z]:[\\/]|(?:^|\s)\/(?:home|Users|etc|private|var)\/|\\\\[^\\\s]+\\)|[\u202a-\u202e\u2066-\u2069]|(?:\x60{3}|~~~|<script|!\[\[)|\b1[3-9]\d{9}\b|[a-z0-9+/=_-]{40,}/im.test(
          raw,
        ))
    )
      throw Error('请仅保存简短经验，移除凭据、个人信息、本机路径、长代码和日志。')
    const suffix = stable
      ? digest(JSON.stringify([title, text, tags])).slice(0, 16)
      : randomUUID().slice(0, 8)
    const rel = SEP + '/' + scope + '/' + (stable ? 'ADW-' : '') + titleDir(title) + '-' + suffix + '.md'
    const note = [
      '# ' + title,
      '',
      text,
      '',
      tags
        .split(/[\s，,、]+/)
        .filter(Boolean)
        .map((tag) => '#' + tag.replace(/^#/, ''))
        .join(' '),
      '',
    ].join('\n')
    const hit = this.match(
      src,
      rel,
      note,
      '',
      data.projectId ? this.db.project(data.projectId) : undefined,
      data.role,
    )
    if (!hit) throw Error('请输入可检索的正文。')
    return { rel, note, hit: hit.hit }
  }
  write(data: NewMemory) {
    const src = this.roots.find((s) => s.type === 'private')!
    const { rel, note, hit } = this.buildNote(data, src)
    const file = safeChild(src.path, rel)
    ensure(dirname(file))
    writeFileSync(file, note, { flag: 'wx' })
    newest(this.notes, 350)
    this.notes.set(hit.id, hit)
    return hit
  }
  private target(channel: MemoryChannel) {
    if (!['codex', 'builtin'].includes(channel)) throw Error('请选择记忆服务。')
    const source = this.roots.find((r) => r.type === (channel === 'codex' ? 'codex' : 'private'))
    if (!source || source.mode === 'off' || !source.available)
      throw Error('该记忆库不可用或已停用。请重新检测。')
    if (channel === 'codex' && !this.codexConfigured)
      throw Error('未识别本机 Codex Obsidian MCP，请核对本机配置。')
    return source
  }
  private async use<T>(channel: MemoryChannel, work: () => Promise<T>) {
    if (this.db.readOnly || this.pending) throw Error('记忆库只读或正在处理上一次操作。')
    this.pending = true
    try {
      const value = await work()
      this.last = { linked: channel, checkedAt: Date.now() }
      this.db.set('setting', 'memoryChannel', channel)
      return value
    } catch (e) {
      const message =
        e instanceof Error &&
        /^(?:请|记忆|未|仅|笔记|同名|目标|内置|本机|无法|确认|Obsidian|MCP|该记忆库)/.test(e.message)
          ? redact(e.message).slice(0, 160)
          : '记忆服务没有响应，请在记忆与图谱中重新连接。'
      this.last = { error: message }
      throw Error(message)
    } finally {
      this.pending = false
    }
  }
  async checkCurrent() {
    if (this.pending) throw Error('正在处理个人记忆。')
    this.pending = true
    try {
      this.reload()
      const { target } = this.connection
      const source = this.target(target)
      await executeNote(target, this.env, source)
      if (this.target(target).id !== source.id) throw Error('笔记库已变化。')
    } finally {
      this.pending = false
    }
  }
  async connect(channel: MemoryChannel) {
    await this.use(channel, async () => {
      this.reload()
      const source = this.target(channel)
      await executeNote(channel, this.env, source)
      if (this.target(channel).id !== source.id) throw Error('记忆库已变化，请重连。')
    })
    return this.connection
  }
  async writeMcp(data: import('../shared/knowledge').KnowledgeCommands['saveMemory'][0]) {
    if (data.confirmed !== true) throw Error('请先确认保存范围和正文。')
    return this.use(data.target, async () => {
      const source = this.target(data.target)
      if (source.id !== data.sourceId) throw Error('记忆目标已变化，请重新选择。')
      const prepared = this.buildNote(data.note, source, true)
      const current = () => {
        if (this.target(data.target).id !== source.id || this.source(source.id).mode === 'off')
          throw Error('记忆库已停用，未发起写入。')
        if (data.note.kind === 'project') this.db.project(data.note.projectId || '')
      }
      const result = await executeNote(data.target, this.env, source, prepared, current)
      const saved = readSmall(safeChild(source.path, prepared.rel))
      if (digest(saved) !== result.hash) throw Error('记忆内容已变化，请核对笔记。')
      const item = this.match(
        source,
        prepared.rel,
        saved,
        '',
        data.note.projectId ? this.db.project(data.note.projectId) : undefined,
        data.note.role,
      )
      if (!item) throw Error('笔记尚不可检索，请核对原文件。')
      newest(this.notes, 350)
      this.notes.set(item.hit.id, item.hit)
      this.tokens.clear()
      return { hit: item.hit, duplicate: result.existed }
    })
  }
}
