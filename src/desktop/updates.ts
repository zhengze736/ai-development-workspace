import { createReadStream, lstatSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { basename } from 'node:path'
import { setupName, repoDefault, type Update } from '../shared/release'
import type { Store } from './store'
import { field } from './files'

type Fetcher = (url: string, options: RequestInit) => Promise<Response>
const stable = /^v?(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})$/
export function parseRepository(text: string) {
  const repo = field(text, 200, 'GitHub 仓库', true)
    .replace(/^https:\/\/github\.com\//i, '')
    .replace(/\/$/, '')
    .replace(/\.git$/, '')
  if (
    repo &&
    (!/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9_.-]{1,100}$/i.test(repo) ||
      /^\.{1,2}$/.test(repo.split('/')[1]))
  )
    throw Error('请填写 GitHub 公开仓库，格式为 用户名/仓库名。')
  return repo
}
function versionParts(value: string) {
  const match = typeof value === 'string' ? stable.exec(value) : null
  if (!match) throw Error('未找到格式为 v1.2.3 的稳定版本。')
  return match.slice(1).map(Number)
}
export function newerVersion(candidate: string, current: string) {
  const next = versionParts(candidate),
    now = versionParts(current)
  for (let i = 0; i < 3; i++) if (next[i] !== now[i]) return next[i] > now[i]
  return false
}
type Release = {
  draft: boolean
  prerelease: boolean
  tag_name: string
  assets?: { name: string; state: string; size: number; digest?: string; browser_download_url: string }[]
}
export async function latest(repository: string, current: string, fetchRelease: Fetcher): Promise<Update> {
  const repo = parseRepository(repository)
  if (!repo) throw Error('请先填写公开发布仓库。')
  const url = 'https://api.github.com/repos/' + repo + '/releases/latest'
  const resp = await fetchRelease(url, {
    method: 'GET',
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'AI-Development-Workspace' },
    signal: AbortSignal.timeout(15000),
  }).catch(() => {
    throw Error('无法连接 GitHub，请检查网络后重试。')
  })
  if (resp.status === 404) throw Error('未找到公开仓库或稳定发布。请核对仓库和 Releases。')
  if (!resp.ok) throw Error('GitHub 检查失败，HTTP ' + resp.status + '。请稍后重试。')
  const reader = resp.body?.getReader()
  if (!reader) throw Error('未收到版本信息。')
  let body = '',
    bytes = 0
  const decoder = new TextDecoder()
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    bytes += value.byteLength
    if (bytes > 1024 * 1024) {
      await reader.cancel()
      throw Error('版本说明过大，已停止检查。')
    }
    body += decoder.decode(value, { stream: true })
  }
  let data: Release
  try {
    data = JSON.parse(body + decoder.decode())
  } catch {
    throw Error('返回的版本资料格式不正确。')
  }
  if (!data || data.draft !== false || data.prerelease !== false) throw Error('当前发布不是稳定版本。')
  const version = versionParts(data.tag_name).join('.')
  const file = setupName(version)
  const asset =
    Array.isArray(data.assets) && data.assets.find((x) => x?.name === file && x.state === 'uploaded')
  const base = 'https://github.com/' + repo + '/releases/'
  const newer = newerVersion(version, current)
  if (
    !asset ||
    typeof asset.browser_download_url !== 'string' ||
    asset.browser_download_url.toLowerCase() !==
      (base + 'download/' + data.tag_name + '/' + file).toLowerCase() ||
    !Number.isSafeInteger(asset.size) ||
    asset.size <= 0
  )
    throw Error('未找到匹配本机发行版的安装包。请核对仓库或发布文件名。')
  return {
    repository: repo,
    version,
    newer,
    file,
    size: asset.size,
    digest:
      typeof asset.digest === 'string' && /^sha256:[a-f0-9]{64}$/i.test(asset.digest)
        ? asset.digest.slice(7).toLowerCase()
        : undefined,
    url: base + 'tag/' + data.tag_name,
    assetUrl: base + 'download/' + data.tag_name + '/' + file,
  }
}

export async function verifyInstaller(path: string, release: Update) {
  if (!release.digest || basename(path) !== release.file) throw Error('请选择该版本原始文件名的安装程序。')
  const s = lstatSync(path)
  if (s.isSymbolicLink() || !s.isFile() || s.size !== release.size)
    throw Error('安装文件类型或大小不符，请勿运行。')
  const hash = createHash('sha256')
  for await (const part of createReadStream(path)) hash.update(part)
  if (hash.digest('hex') !== release.digest) throw Error('SHA-256 不匹配，请勿运行该文件。')
  return '文件与该仓库发布的 SHA-256 一致。请核实发布者，退出工作台后再安装。'
}

export class Updates {
  private checked?: Update
  private lastCheck?: number
  private error?: string
  private sequence = 0
  get checkAtLaunch() {
    return !!this.repository && this.db.get<boolean>('setting', 'checkAtLaunch') === true
  }
  setCheckAtLaunch(on: boolean) {
    if (typeof on !== 'boolean' || (on && !this.repository)) throw Error('请先保存更新仓库。')
    this.db.set('setting', 'checkAtLaunch', on)
  }
  status() {
    return {
      latest: this.checked,
      checkAtLaunch: this.checkAtLaunch,
      lastCheck: this.lastCheck,
      error: this.error,
    }
  }
  constructor(
    private db: Store,
    private version: string,
    private fetchRelease: Fetcher,
  ) {}
  get repository() {
    return parseRepository(this.db.get<string>('setting', 'repository') ?? repoDefault)
  }
  setRepository(text: string) {
    const repo = parseRepository(text)
    if (this.repository !== repo) this.setCheckAtLaunch(false)
    this.db.set('setting', 'repository', repo)
    this.lastCheck = undefined
    this.error = undefined
    this.sequence++
    this.checked = undefined
    return repo
  }
  async check() {
    this.checked = undefined
    const serial = ++this.sequence
    this.error = undefined
    try {
      const result = await latest(this.repository, this.version, this.fetchRelease)
      if (serial !== this.sequence || this.repository !== result.repository)
        throw Error('仓库已变化，请重新检查。')
      this.checked = result
      return result
    } catch (e) {
      if (serial === this.sequence) this.error = (e as Error).message
      throw e
    } finally {
      if (serial === this.sequence) this.lastCheck = Date.now()
    }
  }
  release() {
    if (!this.checked || this.checked.repository !== this.repository) throw Error('请先检查可用版本。')
    return this.checked
  }
}
