import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  createReadStream,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { readdir } from 'node:fs/promises'
import { join, dirname, basename, relative } from 'node:path'
import { groups, type Resource, type Kind } from '../shared/model'
import { roles } from '../shared/workspace'
import {
  teamLabel,
  type TeamOverview,
  type TeamItem,
  type TeamEntry,
  type SharePreview,
} from '../shared/experience'
import type { Library } from './library'
import {
  ensure,
  within,
  localFolder,
  safeChild,
  noLink,
  digest,
  readSmall,
  redact,
  validPart,
  sensitive,
  excluded,
} from './files'
import { stageImport, entries, exportArchive, fingerprint, readPreview } from './archives'

const kinds: Kind[] = ['practice', 'components', 'workflow', 'styles', 'skill']
const metaFile = '资料清单.json',
  packFile = '资料.zip'
const max = 64 * 1024 * 1024
type Descriptor = Omit<TeamEntry, 'token'> & { format: 'adw-team-1'; zip: string; entry: string }
const cleanText = (s: string) =>
  redact(s) === s &&
  !/[\0\u202a-\u202e\u2066-\u2069]|(?:^|[\s"'\x60])[a-z]:[\\/]|\\\\[^\\\s]+\\|\/(?:Users|home)\/|(?:密码|口令|密钥)\s*[:=：]\s*\S+/i.test(
    s,
  )
const validName = (s: unknown): s is string =>
  typeof s === 'string' && validPart(s) && !s.startsWith('.') && s.length <= 54 && cleanText(s)
const validVersion = (v: unknown): v is string =>
  typeof v === 'string' && validPart(v) && /^[\da-z][.\w+-]{0,27}$/i.test(v)
const sha = (s: unknown) => typeof s === 'string' && /^[a-f\d]{64}$/.test(s)
const compare = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' })
function check(d: Descriptor) {
  if (
    !d ||
    d.format !== 'adw-team-1' ||
    !kinds.includes(d.kind) ||
    !validName(d.name) ||
    !validVersion(d.version) ||
    typeof d.role !== 'string' ||
    !Object.hasOwn(roles, d.role) ||
    !sha(d.digest) ||
    !sha(d.zip) ||
    typeof d.description !== 'string' ||
    d.description.length > 300 ||
    !cleanText(d.description) ||
    !Number.isSafeInteger(d.count) ||
    d.count < 1 ||
    d.count > 2500 ||
    !Number.isSafeInteger(d.time) ||
    d.time <= 0 ||
    d.time > 8640000000000000 ||
    !Number.isSafeInteger(d.bytes) ||
    d.bytes <= 0 ||
    d.bytes > max ||
    typeof d.entry !== 'string' ||
    !d.entry ||
    !cleanText(d.entry) ||
    d.entry.length > 350 ||
    Object.keys(d).some(
      (k) =>
        ![
          'format',
          'kind',
          'name',
          'version',
          'digest',
          'zip',
          'role',
          'description',
          'count',
          'time',
          'bytes',
          'entry',
        ].includes(k),
    )
  )
    throw Error('资料清单格式不正确。')
}
function summary(d: Descriptor): TeamEntry {
  return {
    kind: d.kind,
    name: d.name,
    version: d.version,
    digest: d.digest,
    role: d.role,
    description: d.description,
    count: d.count,
    time: d.time,
    bytes: d.bytes,
    token: digest(JSON.stringify(d)),
  }
}
async function hashZip(file: string) {
  const st = noLink(file)
  if (!st.isFile() || st.size > max || st.nlink !== 1) throw Error('共享附件不符合大小或文件要求。')
  const h = createHash('sha256')
  for await (const part of createReadStream(file)) h.update(part)
  return h.digest('hex')
}
async function inspect(root: string, entry: string) {
  const list = await entries(root)
  let bytes = 0
  for (const f of list) {
    const file = safeChild(root, f.path)
    const parts = f.path.split('/')
    bytes += f.size
    if (
      bytes > max ||
      parts.some((s) => s.startsWith('.') || sensitive(s) || excluded(s)) ||
      !cleanText(f.path) ||
      noLink(file).nlink !== 1 ||
      !/\.(?:md|txt|json|css|less|scss|sass|js|ts|jsx|tsx|vue|html|svg|png|jpe?g|gif|webp|woff2?|ico)$/i.test(
        f.path,
      ) ||
      /(?:^|\/)(?:package-lock|mcp[_-]?(?:config)?|config|settings|connection|auth|credentials?|secrets?|token|launch|tasks)\.json$/i.test(
        f.path,
      )
    )
      throw Error('只能分享审核过的文档、组件、样式、图片或字体。请移除配置、凭据和其他附件。')
    if (!/\.(?:png|jpe?g|gif|webp|woff2?|ico)$/i.test(file)) {
      if (f.size > 2 * 1024 * 1024) throw Error('单个文本文件最多 2 MB。')
      const text = readSmall(file, 2 * 1024 * 1024)
      if (!cleanText(text) || text.includes('\ufffd'))
        throw Error('附件包含本机路径、疑似凭据或二进制内容，请先移除。')
    } else {
      const bytes = readFileSync(file)
      const header = bytes.subarray(0, 12).toString('hex')
      if (!/^(?:89504e470d0a1a0a|ffd8ff|47494638|52494646.{8}57454250|774f46(?:46|32)|00000100)/.test(header))
        throw Error('图片或字体格式与文件名不符。')
    }
  }
  const paths = list.map((f) => f.path)
  if (!paths.includes(entry)) throw Error('找不到资料入口。')
  const preview = /\.(?:png|jpe?g|gif|webp|woff2?|ico)$/i.test(entry)
    ? '请先在本机核对图片、字体等二进制文件的内容与许可。'
    : readPreview(root, entry).slice(0, 2400)
  return { bytes, paths, preview }
}
type Review = {
  direction: 'send' | 'receive'
  id: string
  folder: string
  created: number
  digest: string
  token: string
}
export class TeamSync {
  private review?: Review
  private running = false
  constructor(
    private lib: Library,
    private stateDir: string,
    private reserved: () => string[] = () => [],
  ) {}
  get busy() {
    return this.running
  }
  private base() {
    const path = this.lib.db.get<string>('setting', 'sharedFolder')
    if (!path) throw Error('请选择团队共享目录。')
    return this.resolve(path)
  }
  private resolve(path: string) {
    const dir = localFolder(path)
    if (
      relative(path, dir) !== '' ||
      dir
        .split(/[\\/]/)
        .some((n) => sensitive(n) || excluded(n) || /^\.(?:agents|gemini|obsidian|dsh)$/i.test(n))
    )
      throw Error('请选择独立的本机同步文件夹或映射盘。')
    const base = safeChild(dir, teamLabel)
    const blocked = [
      this.stateDir,
      this.lib.home,
      this.lib.source,
      ...this.reserved(),
      ...this.lib.db.projects().map((p) => p.path),
    ]
    if (blocked.filter(Boolean).some((p) => within(p, base) || within(base, p)))
      throw Error('请将共享目录放在业务工程、记忆库和本机资料目录以外。')
    return base
  }
  open() {
    const base = this.base()
    if (!existsSync(base)) throw Error('共享目录尚未创建。')
    return base
  }
  async connect(path: string) {
    if (this.running) throw Error('正在传输资料。')
    this.review = undefined
    if (path) {
      const base = this.resolve(path)
      ensure(base)
      this.lib.db.set('setting', 'sharedFolder', dirname(base))
    } else this.lib.db.remove('setting', 'sharedFolder')
    return this.status()
  }
  async status(): Promise<TeamOverview> {
    const result: TeamOverview = { folder: '', entries: [], warnings: [], at: Date.now() }
    const dir = this.lib.db.get<string>('setting', 'sharedFolder')
    if (!dir) return result
    result.folder = join(dir, teamLabel)
    let base: string
    try {
      base = this.open()
    } catch {
      result.warnings.push('团队目录不可用，请检查同步状态、磁盘或重新选择目录。')
      return result
    }
    const local = this.lib.db.resources()
    let inspected = 0,
      bad = 0
    scan: for (const kind of kinds) {
      const cat = safeChild(base, groups[kind])
      if (!existsSync(cat)) continue
      let names: string[]
      try {
        names = (await readdir(cat)).sort()
      } catch {
        bad++
        continue
      }
      for (const name of names) {
        if (++inspected > 1800) {
          result.warnings.push('本次仅展示部分版本。')
          break scan
        }
        if (!validName(name)) continue
        try {
          const path = safeChild(cat, name)
          for (const version of (await readdir(path)).sort(compare).reverse()) {
            if (version.startsWith('.')) continue
            if (++inspected > 1800 || result.entries.length >= 400) {
              result.warnings.push('本次仅展示部分版本。')
              break scan
            }
            try {
              if (!validVersion(version)) throw Error()
              const folder = safeChild(path, version)
              const d = JSON.parse(readSmall(safeChild(folder, metaFile), 8192)) as Descriptor
              check(d)
              if (
                d.name !== name ||
                d.kind !== kind ||
                d.version !== version ||
                !noLink(safeChild(folder, packFile)).isFile()
              )
                throw Error()
              const same = local
                .filter((r) => r.kind === kind && r.name.toLowerCase() === name.toLowerCase())
                .sort((a, b) => compare(b.version, a.version))
              const exact = same.find((x) => compare(x.version, version) === 0)
              const item: TeamItem = {
                ...summary(d),
                localId: exact?.id,
                localVersion: exact?.version || same[0]?.version,
                status: exact
                  ? exact.digest !== d.digest
                    ? '同版冲突'
                    : exact.enabled
                      ? '已接收'
                      : '待启用'
                  : !same.length
                    ? '可接收'
                    : compare(d.version, same[0].version) > 0
                      ? '有新版'
                      : '较早版本',
              }
              if (exact && exact.digest === d.digest)
                try {
                  await this.lib.verify(exact)
                } catch {
                  item.status = '本机文件变化'
                }
              result.entries.push(item)
            } catch {
              bad++
            }
          }
        } catch {
          bad++
        }
      }
    }
    if (bad) result.warnings.push('已忽略 ' + bad + ' 份尚未同步完成、包含链接或清单异常的资料。')
    result.entries.sort((a, b) => b.time - a.time || a.name.localeCompare(b.name, 'zh-CN'))
    return result
  }
  private outgoing(id: string) {
    const r = this.lib.db.resource(id)
    if (
      !r.enabled ||
      r.builtin ||
      !kinds.includes(r.kind) ||
      !validName(r.name) ||
      !validVersion(r.version) ||
      !cleanText(r.description)
    )
      throw Error('请选择已启用的自定义资料。内置包、插件和 MCP 请通过岗位组合清单匹配。')
    return r
  }
  private async incoming(id: string) {
    const item = (await this.status()).entries.find((e) => e.token === id)
    if (!item) throw Error('团队版本已变化，请重新刷新。')
    if (!['可接收', '有新版', '较早版本'].includes(item.status))
      throw Error('同一版本已存在或冲突。保留本机资料，请核对版本号。')
    const folder = safeChild(this.base(), [groups[item.kind], item.name, item.version].join('/'))
    const d = JSON.parse(readSmall(safeChild(folder, metaFile), 8192)) as Descriptor
    check(d)
    if (summary(d).token !== id) throw Error('资料清单已变化。')
    const zip = safeChild(folder, packFile)
    if ((await hashZip(zip)) !== d.zip) throw Error('共享附件校验失败，请等待同步完成后刷新。')
    return { zip, d }
  }
  private async unpack<T>(
    id: string,
    run: (path: string, d: Descriptor, content: Awaited<ReturnType<typeof inspect>>) => Promise<T>,
  ) {
    const { zip, d } = await this.incoming(id)
    const parent = this.lib.folder('exports')
    const temp = mkdtempSync(join(parent, '.团队预览-'))
    try {
      const path = await stageImport(zip, temp)
      const result = await fingerprint(path)
      if (result.digest !== d.digest || result.count !== d.count) throw Error('共享资料与清单不一致。')
      const content = await inspect(path, d.entry)
      if (content.bytes !== d.bytes) throw Error('共享资料大小与清单不一致。')
      return await run(path, d, content)
    } finally {
      this.clear(temp, parent, '.团队预览-')
    }
  }
  private clear(dir: string, parent: string, prefix: string) {
    if (
      existsSync(dir) &&
      dirname(dir) === parent &&
      basename(dir).startsWith(prefix) &&
      localFolder(dir) === dir
    )
      rmSync(dir, { recursive: true, force: true })
  }
  private folder(base: string, r: Pick<Resource, 'kind' | 'name' | 'version'>) {
    return safeChild(base, [groups[r.kind], r.name, r.version].join('/'))
  }
  private async exclusive<T>(fn: () => Promise<T>) {
    if (this.running) throw Error('另一项同步正在进行。')
    this.running = true
    try {
      return await fn()
    } finally {
      this.running = false
    }
  }
  async preview(direction: Review['direction'], id: string): Promise<SharePreview> {
    return this.exclusive(async () => {
      const folder = this.base(),
        token = randomUUID()
      this.review = undefined
      let data: SharePreview
      if (direction === 'send') {
        const r = this.outgoing(id)
        await this.lib.verify(r)
        if (existsSync(this.folder(folder, r))) throw Error('团队中已有同名版本。要发布改进，请另存新版本。')
        const info = await inspect(r.path, r.entry)
        data = {
          token,
          ...info,
          entry: {
            kind: r.kind,
            role: r.role || 'common',
            name: r.name,
            digest: r.digest,
            version: r.version,
            description: r.description,
            bytes: info.bytes,
            count: r.count,
            token: '',
            time: Date.now(),
          },
        }
      } else if (direction === 'receive') {
        data = await this.unpack(id, async (_path, d, info) => {
          const local = this.lib.db
            .resources()
            .find((r) => r.kind === d.kind && r.name === d.name && r.enabled)
          return { token, entry: summary(d), ...info, other: local?.version }
        })
      } else throw Error('同步操作无效。')
      this.review = { id, token, folder, direction, digest: data.entry.digest, created: Date.now() }
      return data
    })
  }
  private take(token: string, direction: Review['direction']) {
    const r = this.review
    if (
      !r ||
      r.token !== token ||
      r.direction !== direction ||
      this.base() !== r.folder ||
      Date.now() - r.created > 300000
    )
      throw Error('预览已过期，请重新核对。')
    this.review = undefined
    return r
  }
  async publish(token: string) {
    return this.exclusive(async () => {
      const review = this.take(token, 'send')
      const r = this.outgoing(review.id)
      if (review.digest !== r.digest) throw Error('本机版本已变化。')
      await this.lib.verify(r)
      const target = this.folder(review.folder, r)
      if (existsSync(target)) throw Error('该版本已经存在，未覆盖。')
      const parent = this.lib.folder('exports')
      const scratch = mkdtempSync(join(parent, '.发布检查-'))
      try {
        const staged = await stageImport(r.path, scratch)
        if ((await fingerprint(staged)).digest !== review.digest) throw Error('资料在准备期间发生变化。')
        const info = await inspect(staged, r.entry)
        this.outgoing(review.id)
        const dest = ensure(dirname(target))
        const temp = mkdtempSync(join(dest, '.发送-'))
        try {
          const zip = safeChild(temp, packFile)
          await exportArchive(staged, zip)
          const d: Descriptor = {
            format: 'adw-team-1',
            name: r.name,
            role: r.role || 'common',
            version: r.version,
            kind: r.kind,
            digest: r.digest,
            description: r.description,
            entry: r.entry,
            time: Date.now(),
            bytes: info.bytes,
            count: r.count,
            zip: await hashZip(zip),
          }
          check(d)
          writeFileSync(safeChild(temp, metaFile), JSON.stringify(d, null, 2) + '\n', { flag: 'wx' })
          if (this.base() !== review.folder || existsSync(target) || this.folder(review.folder, r) !== target)
            throw Error('目录已变化或版本冲突。')
          renameSync(temp, target)
          return summary(d)
        } finally {
          this.clear(temp, dest, '.发送-')
        }
      } finally {
        this.clear(scratch, parent, '.发布检查-')
      }
    })
  }
  async receive(token: string) {
    return this.exclusive(async () => {
      const review = this.take(token, 'receive')
      return this.unpack(review.id, async (path, d) => {
        if (review.folder !== this.base() || review.digest !== d.digest) throw Error('团队资料已变化。')
        return this.lib.import(
          { name: d.name, version: d.version, kind: d.kind, role: d.role, path, description: d.description },
          d.digest,
        )
      })
    })
  }
}
