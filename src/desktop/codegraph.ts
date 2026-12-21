import { stripVTControlCharacters } from 'node:util'
import { existsSync, statSync, realpathSync } from 'node:fs'
import { resolve, basename, join, dirname, delimiter, isAbsolute } from 'node:path'
import { homedir } from 'node:os'
import { type Execute, execute, findNode } from './processes'
import { field, noLink, redact, within, errorText, sensitive, excluded } from './files'
import { words } from './personal-memory'
import type { IndexInfo, SymbolHit } from '../shared/knowledge'

type Launcher = { file: string; args: string[]; path: string; version: string; bundled: boolean }
function launcher(candidate: string, bundled: boolean): Launcher | undefined {
  if (
    !candidate ||
    !isAbsolute(candidate) ||
    /^[\\/]{2}/.test(candidate) ||
    !existsSync(candidate) ||
    !statSync(candidate).isFile()
  )
    return
  const path = realpathSync.native(candidate),
    file = basename(path).toLowerCase()
  if (file === 'codegraph.exe' || (file === 'codegraph' && process.platform !== 'win32'))
    return { path, file: path, args: [], version: '', bundled }
  let js = path
  if (file === 'codegraph.cmd') {
    const root = resolve(dirname(path), '..')
    const native = join(root, 'lib/dist/bin/codegraph.js')
    const npm = join(dirname(path), 'node_modules/@colbymchenry/codegraph/dist/bin/codegraph.js')
    const shim = join(dirname(path), 'node_modules/@colbymchenry/codegraph/npm-shim.js')
    js = [native, npm, shim].find((f) => existsSync(f)) || ''
  } else if (!['codegraph.js', 'npm-shim.js'].includes(file)) return
  if (!js || !existsSync(js)) return
  const local = resolve(dirname(js), '../../../node.exe')
  const node = existsSync(local) ? local : findNode()
  if (!node) return
  return { file: node, args: ['--liftoff-only', js], path, version: '', bundled }
}
export const graphStatus = (state: IndexInfo['state'], info: string, version = ''): IndexInfo => ({
  at: Date.now(),
  state,
  info,
  files: 0,
  nodes: 0,
  edges: 0,
  languages: [],
  version,
})
function number(v: unknown) {
  return typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : 0
}
export class CodeGraph {
  private cli?: Launcher
  constructor(
    private embedded: string,
    private run: Execute = execute,
    private allowExternal = true,
  ) {}
  get active() {
    return this.cli
  }
  async detect(custom = '') {
    const built = join(this.embedded, 'bin/codegraph.cmd')
    const list = custom
      ? [custom]
      : [
          ...(this.allowExternal
            ? [
                join(process.env.LOCALAPPDATA || '', 'codegraph/current/bin/codegraph.cmd'),
                ...(process.env.PATH || '')
                  .split(delimiter)
                  .filter((dir) => isAbsolute(dir))
                  .slice(0, 100)
                  .flatMap((dir) => ['codegraph.exe', 'codegraph.cmd'].map((f) => join(dir, f))),
              ]
            : []),
          built,
        ]
    const seen = new Set<string>()
    for (const path of list) {
      if (seen.has(path)) continue
      seen.add(path)
      try {
        const entry = launcher(path, within(this.embedded, path))
        if (!entry) continue
        const v = await this.run({
          file: entry.file,
          args: [...entry.args, '--version'],
          cwd: homedir(),
          timeout: 12000,
          graph: true,
        })
        const version = v.out.trim().match(/^v?(\d+\.\d+\.\d+(?:-[\w.]+)?)$/)?.[1]
        if (v.code === 0 && version) {
          this.cli = { ...entry, version }
          return this.cli
        }
      } catch {}
    }
    if (custom)
      throw Error('此路径无法启动 CodeGraph。请选择官方 codegraph.cmd、codegraph.js 或 codegraph.exe。')
    this.cli = undefined
  }
  private async invoke(project: string, args: string[], signal?: AbortSignal) {
    if (!this.cli) throw Error('请到记忆与图谱设置中检测 CodeGraph。')
    signal?.throwIfAborted()
    const base = resolve(project)
    if (
      dirname(base) === base ||
      base.toLowerCase() === homedir().toLowerCase() ||
      !noLink(base).isDirectory()
    )
      throw Error('需要独立的本机工程目录。')
    const index = join(base, '.codegraph')
    if (existsSync(index) && !noLink(index).isDirectory()) throw Error('索引位置不是目录。')
    const r = await this.run({
      file: this.cli.file,
      args: [...this.cli.args, ...args],
      cwd: base,
      signal,
      timeout: ['index', 'sync', 'init'].includes(args[0]) ? 180000 : 25000,
      graph: true,
    })
    if (r.timeout) throw Error('图谱操作超时，请检查工程范围并重试。')
    if (r.code !== 0)
      throw Error('CodeGraph ' + args[0] + ' 未成功。' + redact(stripVTControlCharacters(r.err)).slice(-210))
    return r.out.trim()
  }
  async status(project: string, signal?: AbortSignal) {
    const version = this.cli?.version || ''
    if (!this.cli) return graphStatus('missing', '工具不可用，项目文件仍可使用。')
    if (!existsSync(join(project, '.codegraph')))
      return graphStatus('missing', '还没有初始化代码图谱。', version)
    const result = JSON.parse(await this.invoke(project, ['status', '-j', '.'], signal))
    if (
      !result.initialized ||
      !result.projectPath ||
      resolve(result.projectPath).toLowerCase() !== resolve(project).toLowerCase()
    )
      throw Error('CodeGraph 返回了其他目录的状态，已停止使用。')
    const files = number(result.fileCount)
    const nodes = number(result.nodeCount),
      edges = number(result.edgeCount)
    const langs = Array.isArray(result.languages)
      ? result.languages.filter((v: unknown) => typeof v === 'string').slice(0, 20)
      : []
    const dirty = Object.values(result.pendingChanges || {}).some((k) => number(k) > 0)
    const info = dirty
      ? '索引有待同步的改动，请刷新。'
      : files
        ? '已同步当前源文件。'
        : '已初始化。暂无可索引源码，仍可查阅项目文档。'
    return {
      at: Date.now(),
      state: dirty ? ('error' as const) : files ? ('ready' as const) : ('empty' as const),
      files,
      nodes,
      edges,
      languages: langs,
      info,
      version,
    }
  }
  async sync(project: string, signal?: AbortSignal) {
    if (!this.cli) return graphStatus('missing', '未检测到 CodeGraph，请检查工具路径。')
    try {
      const major = Number(this.cli.version.split('.')[0])
      const args = existsSync(join(project, '.codegraph'))
        ? ['sync', '.', '--quiet']
        : major >= 1
          ? ['init', '.', '--yes', '--local-only']
          : ['init', '-i', '.']
      await this.invoke(project, args, signal)
      return await this.status(project, signal)
    } catch (error) {
      signal?.throwIfAborted()
      return graphStatus('error', errorText(error), this.cli.version)
    }
  }
  async search(
    project: string,
    question: string,
    mode: 'symbol' | 'context',
    signal?: AbortSignal,
  ): Promise<SymbolHit[]> {
    if (!existsSync(join(project, '.codegraph'))) return []
    const q = field(question, 16000, '图谱查询')
    // Never put the whole task or private data on a command line.
    const terms = words(redact(q))
      .filter((t) => /^[\p{L}_][\p{L}\d_]{1,54}$/u.test(t))
      .slice(0, 10)
    const input = mode === 'symbol' ? q : terms.join(' ')
    if (!input) return []
    if (input.length > 260 || input.startsWith('-') || /[\r\n]/.test(input))
      throw Error('请输入短符号名或模块名。')
    const args =
      mode === 'symbol'
        ? ['query', input, '--path', '.', '-l', '8', '-j']
        : ['context', input, '--path', '.', '--no-code', '-f', 'json', '-n', '6']
    const data = JSON.parse(await this.invoke(project, args, signal))
    type NodeRecord = {
      id?: string
      name?: string
      qualifiedName?: string
      kind?: string
      filePath?: string
      startLine?: number
    }
    type Edge = { source: string; target: string; kind: string; line?: number }
    function convert(node: NodeRecord): SymbolHit | undefined {
      if (!node?.name || !node.filePath || isAbsolute(node.filePath)) return
      const file = String(node.filePath).replaceAll('\\', '/')
      if (
        !within(project, resolve(project, file)) ||
        file.split('/').some((p) => sensitive(p) || excluded(p) || p.startsWith('.'))
      )
        return
      return {
        name: redact(String(node.qualifiedName || node.name)).slice(0, 140),
        kind: String(node.kind || 'symbol').slice(0, 35),
        file: file.slice(0, 300),
        line: number(node.startLine) || 1,
      }
    }
    const items = Array.isArray(data) ? data : data.entryPoints || []
    let context = data
    if (mode === 'symbol' && items.length) {
      try {
        context = JSON.parse(
          await this.invoke(
            project,
            ['context', input, '--path', '.', '--no-code', '-f', 'json', '-n', '8'],
            signal,
          ),
        )
      } catch {
        signal?.throwIfAborted()
      }
    }
    const adjacent = new Map<string, SymbolHit>()
    for (const node of (context.nodes || []) as NodeRecord[]) {
      const other = convert(node)
      if (other && node.id) adjacent.set(node.id, other)
    }
    const hits: SymbolHit[] = []
    const relations: Record<string, [string, string]> = {
      calls: ['调用', '调用方'],
      imports: ['导入', '引用方'],
      extends: ['继承', '派生类'],
      implements: ['实现', '实现方'],
      references: ['引用', '引用方'],
    }
    for (const row of items.slice(0, 8)) {
      const node: NodeRecord = row.node || row
      const hit = convert(node)
      if (!hit) continue
      const links: NonNullable<SymbolHit['links']> = []
      for (const edge of (context.edges || []) as Edge[]) {
        if (
          !Object.hasOwn(relations, edge.kind) ||
          !node.id ||
          (edge.source !== node.id && edge.target !== node.id)
        )
          continue
        const incoming = edge.target === node.id
        const related = adjacent.get(incoming ? edge.source : edge.target)
        if (!related) continue
        links.push({
          relation: relations[edge.kind][incoming ? 1 : 0],
          file: related.file,
          name: related.name,
          line: incoming && edge.line ? edge.line : related.line,
        })
        if (links.length === 4) break
      }
      if (links.length) hit.links = links
      hits.push(hit)
    }
    return hits
  }
}
