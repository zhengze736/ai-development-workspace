import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { basename, dirname, join, relative, isAbsolute } from 'node:path'
import { existsSync, promises as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { backup, DatabaseSync } from 'node:sqlite'
import type { Candidate, Update } from '../shared/release'
import { product, setupName } from '../shared/release'
import { verifyInstaller, newerVersion, parseRepository } from './updates'
import { ensure, safeChild, noLink, localFolder, readSmall, redact, finishStagedFolder } from './files'
import { childEnv } from './processes'
import type { Store } from './store'

const limit = 550 * 1024 * 1024
type Meta = { name: string; version: string; signature: string; publisher: string }
type Download = (url: string, options: RequestInit) => Promise<Response>
export async function metadata(file: string): Promise<Meta> {
  if (process.platform !== 'win32') throw Error('当前只支持 Windows 安装包。')
  const powershell = join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  )
  // Only a constant program; file names are never interpreted as shell text.
  const script = [
    "$ErrorActionPreference='Stop'",
    '[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false)',
    '$v=[System.Diagnostics.FileVersionInfo]::GetVersionInfo($env:ADW_SETUP_FILE)',
    '$s=Get-AuthenticodeSignature -LiteralPath $env:ADW_SETUP_FILE',
    '[pscustomobject]@{name=$v.ProductName;version=$v.ProductVersion;signature=$s.Status.ToString();publisher=$s.SignerCertificate.Subject}|ConvertTo-Json -Compress',
  ].join(';')
  try {
    const r = await promisify(execFile)(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
      shell: false,
      env: { ...childEnv(), ADW_SETUP_FILE: file },
      timeout: 22000,
      encoding: 'utf8',
      maxBuffer: 16000,
    })
    return JSON.parse(r.stdout)
  } catch {
    throw Error('无法核对 Windows 文件属性和签名，未启动安装。')
  }
}

export function localRelease(path: string, current: string): Update {
  if (
    !isAbsolute(path) ||
    /^[\\/]{2}/.test(path) ||
    relative(dirname(path), localFolder(dirname(path))) !== ''
  )
    throw Error('请选择本机普通目录中的安装包。')
  const file = basename(path)
  const version = /-Setup-(\d+\.\d+\.\d+)\.exe$/.exec(file)?.[1]
  if (!version || file !== setupName(version)) throw Error('安装文件名与当前发行版不符。请保持原始文件名。')
  if (!newerVersion(version, current)) throw Error('只允许安装比当前版本更新的稳定版。')
  const meta = noLink(path)
  if (!meta.isFile() || !meta.size || meta.size > limit) throw Error('安装包大小或文件类型不正确。')
  let sum
  try {
    sum = readSmall(path + '.sha256', 1024).trim()
  } catch {
    throw Error('请把同版本的 .exe 和 .exe.sha256 文件放在同一目录。')
  }
  if (!/^[a-fA-F0-9]{64} {2}/.test(sum) || sum.slice(66) !== file) throw Error('校验文件与所选安装包不匹配。')
  return {
    file,
    digest: sum.slice(0, 64).toLowerCase(),
    size: meta.size,
    url: '',
    repository: '',
    version,
    newer: true,
  }
}
function trustedDownload(r: Update) {
  const repo = parseRepository(r.repository)
  const allowed = ['v' + r.version, r.version].map(
    (tag) => 'https://github.com/' + repo + '/releases/download/' + tag + '/' + setupName(r.version),
  )
  if (
    !repo ||
    !r.newer ||
    !r.assetUrl ||
    !allowed.includes(r.assetUrl) ||
    r.file !== setupName(r.version) ||
    !r.digest ||
    !/^[a-f0-9]{64}$/.test(r.digest) ||
    !Number.isSafeInteger(r.size) ||
    r.size <= 0 ||
    r.size > limit
  )
    throw Error('缺少可信的下载地址或文件摘要，请检查版本。')
  return r.assetUrl
}
export async function downloadFile(release: Update, dest: string, fetcher: Download) {
  let url = trustedDownload(release)
  const signal = AbortSignal.timeout(240000)
  let response: Response | undefined
  for (let i = 0; i <= 3; i++) {
    try {
      response = await fetcher(url, {
        signal,
        method: 'GET',
        credentials: 'omit',
        redirect: 'manual',
        cache: 'no-store',
        headers: { Accept: 'application/octet-stream' },
      })
    } catch {
      throw Error('未能连接 GitHub 下载服务。可使用本机安装包更新。')
    }
    if (response.status === 200) break
    await response.body?.cancel()
    if (![301, 302, 303, 307, 308].includes(response.status)) throw Error('下载失败，HTTP ' + response.status)
    const next = response.headers.get('location')
    if (!next) throw Error('下载地址不完整。')
    const redirect = new URL(next, url)
    if (
      redirect.protocol !== 'https:' ||
      redirect.username ||
      redirect.password ||
      redirect.port ||
      ![
        'release-assets.githubusercontent.com',
        'objects.githubusercontent.com',
        'github-releases.githubusercontent.com',
      ].includes(redirect.hostname)
    )
      throw Error('下载地址不属于允许的 GitHub 资源域名。')
    url = redirect.toString()
  }
  if (!response?.body || response.status !== 200) throw Error('未取得完整的下载响应。')
  const reader = response.body.getReader()
  const handle = await fs.open(dest, 'wx')
  let total = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > release.size) throw Error('下载内容超过发布文件大小。')
      await handle.writeFile(value)
    }
    if (total !== release.size) throw Error('下载中断，文件不完整。')
  } finally {
    await handle.close()
    await reader.cancel().catch(() => {})
  }
  await verifyInstaller(dest, release)
  // Preserve Windows download-origin checks on files streamed directly to disk.
  if (process.platform === 'win32')
    await fs.writeFile(dest + ':Zone.Identifier', '[ZoneTransfer]\r\nZoneId=3\r\n')
}

export class Installer {
  private active?: { info: Candidate; path: string; release: Update }
  busy = false
  get pending() {
    return this.active?.info
  }
  constructor(
    private dir: string,
    private current: string,
    private inspect = metadata,
  ) {}
  reset() {
    this.active = undefined
  }
  private async prepare(release: Update, source: 'local' | 'github', file: string, load?: Download) {
    if (this.busy) throw Error('正在处理安装包。')
    if (!newerVersion(release.version, this.current) || !release.digest) throw Error('没有符合条件的新版本。')
    this.busy = true
    this.reset()
    let temp = '',
      verifiedPath = ''
    try {
      if (load) {
        trustedDownload(release)
        const root = ensure(safeChild(this.dir, 'Updates'))
        // Cache only complete, verified packages. Never replace an existing path.
        const dest = safeChild(root, 'github-' + release.digest)
        file = safeChild(dest, release.file)
        if (existsSync(file)) await verifyInstaller(file, release)
        else {
          const folder = await fs.mkdtemp(join(root, 'pending-'))
          temp = safeChild(folder, release.file)
          await downloadFile(release, temp, load)
          verifiedPath = file
          file = temp
        }
      } else await verifyInstaller(file, release)
      const meta = await this.inspect(file)
      if (meta.name !== product || meta.version !== release.version)
        throw Error('文件内的产品名或版本不匹配，已停止。')
      if (!['Valid', 'NotSigned'].includes(meta.signature)) throw Error('数字签名无效或无法验证，已停止。')
      if (verifiedPath) {
        await finishStagedFolder(dirname(file), dirname(verifiedPath))
        temp = ''
        file = verifiedPath
      }
      const info: Candidate = {
        token: randomUUID(),
        source,
        version: release.version,
        name: release.file,
        digest: release.digest,
        size: release.size,
        signature:
          meta.signature === 'Valid' ? '签名有效 · ' + redact(meta.publisher || '').slice(0, 128) : '未签名',
        repository: release.repository || undefined,
      }
      this.active = { info, path: file, release }
      return info
    } catch (e) {
      if (temp) await fs.unlink(temp).catch(() => {})
      throw e
    } finally {
      this.busy = false
    }
  }
  local(file: string) {
    return this.prepare(localRelease(file, this.current), 'local', file)
  }
  online(release: Update, fetcher: Download) {
    return this.prepare(release, 'github', '', fetcher)
  }
  async launch(token: string, db: Store, open: (path: string) => Promise<void>, idle: () => boolean) {
    const item = this.active
    if (!item || item.info.token !== token || this.busy) throw Error('本次安装已失效，请重新核对。')
    if (!idle()) throw Error('请先结束任务、检查和本机站点。')
    this.busy = true
    try {
      const path = ensure(safeChild(this.dir, 'Backups'))
      const folder = ensure(safeChild(path, 'before-' + item.info.version + '-' + randomUUID()))
      const target = safeChild(folder, 'workspace.sqlite')
      await backup(db.db, target)
      const copy = new DatabaseSync(target, { readOnly: true })
      try {
        if (copy.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok')
          throw Error('升级备份校验失败。')
      } finally {
        copy.close()
      }
      if (this.active !== item || !idle()) throw Error('工作台状态已变化，请重新核对。')
      await verifyInstaller(item.path, item.release)
      if (this.active !== item || !idle()) throw Error('工作台状态已变化，请重新核对。')
      this.active = undefined
      await open(item.path)
      return target
    } finally {
      this.busy = false
    }
  }
}
