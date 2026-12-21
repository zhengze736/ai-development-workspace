import { randomUUID } from 'node:crypto'
import { existsSync, writeFileSync, readFileSync, promises as fs } from 'node:fs'
import { join, dirname, extname } from 'node:path'
import { createServer, type Server } from 'node:http'
import type { Runner } from './runner'
import { projectFolder } from './collaboration'
import { digest, ensure, field, safeChild, redact, save, noLink, finishStagedFolder } from './files'
import { getScripts } from './projects'
import { execute, findNpm } from './processes'
import { checkScript } from './checks'
import { snapshot } from './snapshot'
import { entries, exportArchive } from './archives'
import type { Preview, Release, PublishInput } from '../shared/workspace'

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
  '.txt': 'text/plain; charset=utf-8',
}
type Files = Record<string, string>
type Serving = { server: Server; preview: Preview }
type Staged = { item: Release; folder: string; files: Files }
function checkAsset(path: string) {
  const ext = extname(path).toLowerCase()
  if (
    !Object.hasOwn(mime, ext) ||
    path.split('/').some((x) => x.startsWith('.')) ||
    /(^|\/)(package(-lock)?\.json|tsconfig\.json|.*secret.*|credentials.*|.*\.map)$/i.test(path)
  )
    throw Error('交付目录包含不支持的文件，请先分离源码或敏感资料。' + path)
  return mime[ext]
}
function stop(server?: Server) {
  if (server) {
    server.close()
    server.closeAllConnections()
  }
}
export class Delivery {
  private servers = new Map<string, Serving>()
  private switching = new Set<string>()
  constructor(private runner: Runner) {}
  list() {
    return this.runner.db.list<Release>('release').sort((a, b) => b.created - a.created)
  }
  previews() {
    return [...this.servers.values()].map((v) => v.preview)
  }
  get(id: string) {
    const item = this.runner.db.get<Release>('release', id)
    if (!item) throw Error('未找到本机交付版本。')
    return item
  }
  async build(data: PublishInput) {
    const t = this.runner.db.task(data.id)
    if (t.status !== 'accepted' || t.input.mode !== 'develop') throw Error('只能选择已验收的开发任务。')
    const version = field(data.version, 35, '版本号')
    if (!/^\d+\.\d+\.\d+(?:-[\w-]+)?$/.test(version)) throw Error('请输入版本号，例如 1.0.0。')
    const notes = field(data.notes, 2000, '说明', true)
    if (redact(notes) !== notes) throw Error('发布说明请先脱敏。')
    if (!['dist', 'build', 'site', 'out', 'static'].includes(data.folder))
      throw Error('请选择独立的产物目录。')
    const project = this.runner.db.project(t.project.id)
    if (this.list().some((x) => x.projectId === project.id && x.version === version))
      throw Error('版本已归档，请使用新版本。')
    await this.runner.requireAccepted(t.id)
    const now = this.runner.db.task(t.id)
    if (now.status !== 'accepted' || now.attempts.length !== t.attempts.length)
      throw Error('验收结果已经变化，请重试。')
    return this.runner.exclusive(project, async () => {
      const root = ensure(safeChild(this.runner.lib.folder('delivery'), projectFolder(project)))
      const dir = safeChild(root, version)
      if (existsSync(dir)) throw Error('交付目录已存在，无法覆盖。')
      const a = t.attempts.at(-1)!
      const source = safeChild(project.path, data.folder)
      let buildLabel = '使用现有产物'
      if (data.build) {
        if (data.build !== 'build' || !getScripts(project).some((s) => s.name === 'build'))
          throw Error('仅允许已确认的 build 脚本。')
        checkScript(project, 'build', data.approval)
        const node = this.runner.engine.node
        if (!node) throw Error('没有找到 Node.js。')
        const started = Date.now()
        const proc = await execute({
          file: node,
          args: [findNpm(node), '--ignore-scripts', 'run', 'build'],
          cwd: project.path,
          timeout: 300000,
        })
        if (proc.code !== 0 || proc.timeout)
          throw Error('构建未通过。' + redact(proc.err + ' ' + proc.out).slice(-420))
        if (
          !existsSync(join(source, 'index.html')) ||
          noLink(join(source, 'index.html')).mtimeMs + 1500 < started
        )
          throw Error('未找到本次构建生成的新首页，请核对输出目录。')
        buildLabel = 'npm run build · 退出码 0'
      }
      if (!existsSync(source) || !noLink(source).isDirectory())
        throw Error('找不到 ' + data.folder + '。请先构建项目或选择正确的产物目录。')
      const selected = await entries(source)
      if (!selected.some((x) => x.path === 'index.html')) throw Error('本地静态交付需要 index.html。')
      for (const asset of selected) checkAsset(asset.path)
      const id = randomUUID()
      const stage = safeChild(root, '准备中-' + id.slice(0, 8))
      const content = ensure(join(stage, '交付内容'))
      const site = ensure(join(content, 'site'))
      const files: Files = Object.create(null)
      for (const f of selected) {
        const src = safeChild(source, f.path)
        const bytes = await fs.readFile(src)
        if (
          /\.(js|json|mjs|html|css|txt)$/i.test(f.path) &&
          /(?:-----BEGIN [^-]*PRIVATE KEY-----|sk-[\w-]{24,}|gh[pousr]_[\w-]{24,})/.test(
            bytes.toString('utf8'),
          )
        )
          throw Error('检测到疑似敏感资料，已停止交付。' + f.path)
        const dest = safeChild(site, f.path)
        ensure(dirname(dest))
        await fs.writeFile(dest, bytes, { flag: 'wx' })
        files[f.path] = digest(bytes)
      }
      if ((await snapshot(project.path)).hash !== a.fingerprint)
        throw Error('构建或归档期间源码发生变化，需重新验收。')
      const manifest = JSON.stringify(
        { version, project: project.name, task: t.id, seq: a.seq, build: buildLabel, files },
        null,
        2,
      )
      save(join(content, '文件清单.json'), manifest)
      const report = [
        '# ' + project.name + ' · ' + version,
        notes,
        '## 验收来源',
        t.title,
        '第 ' + a.seq + ' 轮 · ' + buildLabel,
        ...a.checks.map((c) => '- ' + c.name + ' · ' + c.status),
        '## 运行',
        '使用本地 HTTP 静态服务器打开 site 目录。核对 index.html 和文件清单。仅限本机测试环境，不含生产环境凭据。',
      ].join('\n\n')
      save(join(content, '交付说明.md'), report)
      const filename = 'local-' + version + '.zip'
      const zip = join(stage, filename)
      await exportArchive(content, zip)
      const hash = digest(await fs.readFile(zip))
      writeFileSync(zip + '.sha256', hash + '  ' + filename + '\n')
      if (existsSync(dir)) throw Error('版本已存在。')
      await finishStagedFolder(stage, dir)
      const item: Release = {
        id,
        projectId: project.id,
        project: project.name,
        version,
        taskId: t.id,
        taskTitle: t.title,
        seq: a.seq,
        dir,
        zip: join(dir, filename),
        hash,
        manifest: digest(manifest),
        files: selected.length,
        created: Date.now(),
        notes,
      }
      this.runner.db.set('release', id, item)
      return item
    })
  }
  private async verify(item: Release): Promise<Staged> {
    const folder = safeChild(item.dir, '交付内容/site')
    const manifest = readFileSync(safeChild(item.dir, '交付内容/文件清单.json'))
    if (
      digest(manifest) !== item.manifest ||
      digest(await fs.readFile(safeChild(item.dir, 'local-' + item.version + '.zip'))) !== item.hash
    )
      throw Error('交付清单或压缩包内容已经变化。')
    const files = JSON.parse(manifest.toString('utf8')).files as Files
    for (const [path, expected] of Object.entries(files)) {
      checkAsset(path)
      if (digest(await fs.readFile(safeChild(folder, path))) !== expected)
        throw Error('归档文件发生变化，不能启用。' + path)
    }
    return { item, folder, files }
  }
  async publish(id: string): Promise<Preview> {
    const release = this.get(id),
      projectId = release.projectId
    if (this.switching.has(projectId)) throw Error('项目正在切换版本。')
    this.switching.add(projectId)
    let pending: Server | undefined
    try {
      const staged = await this.verify(release)
      const server = createServer(async (req, res) => {
        try {
          if (req.method !== 'GET' && req.method !== 'HEAD') throw Error()
          const address = server.address()
          if (!address || typeof address === 'string' || req.headers.host !== '127.0.0.1:' + address.port)
            throw Error()
          const rel =
            decodeURIComponent(new URL(req.url || '/', 'http://127.0.0.1').pathname.slice(1)) || 'index.html'
          if (!Object.hasOwn(staged.files, rel)) throw Error()
          const data = await fs.readFile(safeChild(staged.folder, rel))
          if (digest(data) !== staged.files[rel]) throw Error()
          res.writeHead(200, {
            'Content-Type': checkAsset(rel),
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'no-store',
            'Content-Security-Policy':
              "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; worker-src 'none'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
          })
          res.end(req.method === 'HEAD' ? undefined : data)
        } catch {
          res.writeHead(404)
          res.end()
        }
      })
      pending = server
      await new Promise<void>((yes, no) => {
        server.once('error', no)
        server.listen(0, '127.0.0.1', yes)
      })
      const address = server.address()
      if (!address || typeof address === 'string') throw Error('无法分配本机端口。')
      const url = 'http://127.0.0.1:' + address.port + '/'
      const check = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(6000) })
      if (
        check.status !== 200 ||
        digest(Buffer.from(await check.arrayBuffer())) !== staged.files['index.html']
      )
        throw Error('首页验证失败，保持原有版本。')
      const preview = { releaseId: id, projectId, url }
      const old = this.servers.get(projectId)
      const history = join(dirname(release.dir), '本机切换记录.jsonl')
      if (existsSync(history)) noLink(history)
      await fs.appendFile(
        history,
        JSON.stringify({
          time: Date.now(),
          from: old?.preview.releaseId || null,
          to: id,
          version: release.version,
          scope: 'loopback',
        }) + '\n',
      )
      this.servers.set(projectId, { server, preview })
      pending = undefined
      stop(old?.server)
      return preview
    } finally {
      this.switching.delete(projectId)
      stop(pending)
    }
  }
  stop(projectId: string) {
    const current = this.servers.get(projectId)
    if (current) {
      stop(current.server)
      this.servers.delete(projectId)
    }
  }
  close() {
    for (const k of this.servers.keys()) this.stop(k)
  }
}
