import { randomUUID, createHash } from 'node:crypto'
import { join, basename, dirname, isAbsolute, resolve } from 'node:path'
import {
  existsSync,
  statSync,
  promises as fs,
  readFileSync,
  createReadStream,
  createWriteStream,
  writeFileSync,
} from 'node:fs'
import { spawn } from 'node:child_process'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import { tmpdir } from 'node:os'
import { type InstallInfo } from '../shared/knowledge'
import { ensure, noLink, safeChild, within, digest } from './files'
import { CodeGraph } from './codegraph'
import { type Store } from './store'
import type { Locations } from './personal-memory'

export const obsidianRelease = {
  version: '1.15.1',
  name: 'Obsidian-1.15.1.exe',
  sha: '218c7d30acc065355ce94719dd996d5e2a2347cde3811ea5dc29380583f02b58',
  url: 'https://github.com/obsidianmd/obsidian-releases/releases/download/v1.15.1/Obsidian-1.15.1.exe',
}
const isLocal = (p: string) => !!p && isAbsolute(p) && !/^[\\/]{2}/.test(p)
function existing(path: string) {
  try {
    return isLocal(path) && statSync(path).isFile()
  } catch {
    return false
  }
}
const psPath = () =>
  join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe')
function child(
  file: string,
  args: string[],
  custom: Record<string, string> = {},
  verbatim = false,
  timeout = 16000,
) {
  return new Promise<string>((yes, no) => {
    const ch = spawn(file, args, {
      env: {
        ...Object.fromEntries(
          Object.entries(process.env).filter(([k]) =>
            /^(?:SystemRoot|windir|Path|PATHEXT|TEMP|TMP|ComSpec|APPDATA|LOCALAPPDATA|PROGRAMDATA|ProgramFiles|ProgramFiles\(x86\)|ProgramW6432|USERPROFILE|USERNAME|USERDOMAIN|SystemDrive|HOMEDRIVE|HOMEPATH|PUBLIC|ALLUSERSPROFILE|PROCESSOR_ARCHITECTURE)$/i.test(
              k,
            ),
          ),
        ),
        ...custom,
      },
      shell: false,
      windowsHide: true,
      windowsVerbatimArguments: verbatim,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let out = ''
    const timer = setTimeout(() => {
      if (!verbatim) ch.kill()
      no(Error('等待工具超时，请检查本机安装状态。'))
    }, timeout)
    ch.stdout.on('data', (b) => {
      out = (out + b.toString()).slice(-8192)
    })
    ch.stderr.resume()
    ch.once('error', (error) => {
      clearTimeout(timer)
      no(error)
    })
    ch.once('close', (code) => {
      clearTimeout(timer)
      if (code === 0) yes(out.trim())
      else no(Error('本机工具返回错误 ' + code + '。'))
    })
  })
}
const powershell = (body: string, env: Record<string, string> = {}) =>
  child(
    psPath(),
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      '[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false);' + body,
    ],
    env,
  )
async function findObsidian(env: Locations, custom: string) {
  if (custom && existing(custom)) return custom
  if (env.isolated) return ''
  const roots = [process.env.LOCALAPPDATA, process.env.ProgramFiles].filter(Boolean) as string[]
  const first = [
    ...roots.flatMap((root) => [
      join(root, 'Programs/Obsidian/Obsidian.exe'),
      join(root, 'Obsidian/Obsidian.exe'),
    ]),
    'C:\\AppInstall\\Obsidian\\Obsidian.exe',
  ].find(existing)
  if (first) return first
  if (process.platform === 'win32')
    try {
      const result = await powershell(
        `Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' -ErrorAction SilentlyContinue | Where-Object {$_.DisplayName -eq 'Obsidian'} | Select-Object -ExpandProperty DisplayIcon -First 1`,
      )
      const exe = result.replace(/,\d+$/, '').replaceAll('"', '')
      if (basename(exe).toLowerCase() === 'obsidian.exe' && existing(exe)) return exe
    } catch {}
  return ''
}
async function sha(path: string) {
  const h = createHash('sha256')
  for await (const chunk of createReadStream(path)) h.update(chunk)
  return h.digest('hex')
}
export async function verifyInstaller(path: string) {
  if (!existing(path) || !noLink(path).isFile() || (await sha(path)) !== obsidianRelease.sha)
    throw Error('安装包与已核对的 Obsidian 版本不一致，已停止。')
  const result = await powershell(
    `Import-Module (Join-Path $PSHOME 'Modules\\Microsoft.PowerShell.Security\\Microsoft.PowerShell.Security.psd1') -ErrorAction Stop; $s=Get-AuthenticodeSignature -LiteralPath $env:ADW_INSTALL_FILE; if($s.Status -eq 'Valid' -and $s.SignerCertificate.Subject -match '(^|, )CN=Dynalist Inc(,|$)') {Write-Output 'valid'}`,
    { ADW_INSTALL_FILE: path },
  )
  if (result !== 'valid') throw Error('未通过 Dynalist Inc 数字签名校验。')
}
export async function downloadInstaller(target: string, load: typeof fetch) {
  const response = await load(obsidianRelease.url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(300000),
    credentials: 'omit',
  })
  if (!response.ok || !response.body) throw Error('安装包下载失败，也可选择本机已下载的同版安装程序。')
  const url = new URL(response.url)
  if (
    url.protocol !== 'https:' ||
    !(url.hostname === 'github.com' || url.hostname.endsWith('.githubusercontent.com'))
  )
    throw Error('下载来源不受信任。')
  const source = Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0])
  let size = 0
  source.on('data', (data) => {
    size += data.length
    if (size > 420 * 1024 * 1024) source.destroy(Error('下载大小超出限制。'))
  })
  await pipeline(source, createWriteStream(target, { flags: 'wx' }))
}
export function installArgs(base: string) {
  const args = ['/S', '/currentuser']
  if (base) args.push('/D=' + join(base, 'Obsidian'))
  return args
}
export function safeBase(parent: string) {
  if (
    !isLocal(parent) ||
    !noLink(parent).isDirectory() ||
    /["\n\r]/.test(parent) ||
    /^[a-z]:\\Windows(?:\\|$)/i.test(parent)
  )
    throw Error('请选择可写的本机目录。')
  return resolve(parent)
}
export async function copyGraph(source: string, target: string) {
  const hashes: Record<string, string> = JSON.parse(readFileSync(join(dirname(source), 'files.json'), 'utf8'))
  if (!hashes['node.exe'] || !hashes['bin/codegraph.cmd'] || !hashes['lib/dist/bin/codegraph.js'])
    throw Error('缺少内置 CodeGraph 文件清单。')
  if (existsSync(target)) throw Error('该位置已有 CodeGraph 目录，请直接指定已有程序或更改位置。')
  const staging = await fs.mkdtemp(join(dirname(target), '.adw-graph-'))
  for (const [name, checksum] of Object.entries(hashes)) {
    const file = safeChild(staging, name)
    ensure(dirname(file))
    const raw = await fs.readFile(safeChild(source, name))
    if (digest(raw) !== checksum) throw Error('内置 CodeGraph 文件校验失败。')
    await fs.writeFile(file, raw, { flag: 'wx' })
  }
  await fs.rename(staging, target)
  return join(target, 'bin/codegraph.cmd')
}
export class Tools {
  obsidian = ''
  version = ''
  busy = false
  defaultBase = ''
  graph: CodeGraph
  constructor(
    private db: Store,
    private env: Locations,
  ) {
    this.defaultBase = env.isolated
      ? join(env.home, 'Programs')
      : join(process.env.LOCALAPPDATA || env.home, 'Programs')
    this.graph = new CodeGraph(env.source, undefined, !env.isolated)
  }
  get state(): InstallInfo {
    const entry = this.graph.active
    return {
      obsidian: this.obsidian,
      obsidianVersion: this.version,
      graph: entry?.path || '',
      graphVersion: entry?.version || '',
      bundled: !!entry?.bundled,
      defaultBase: this.defaultBase,
      portable: this.env.source,
      installBusy: this.busy,
    }
  }
  async detect() {
    const explicit = this.db.get<string>('tools', 'graph')
    const pick = this.db.get<string>('tools', 'obsidian') || ''
    await Promise.all([
      this.graph.detect(explicit).catch(() => this.graph.detect()),
      findObsidian(this.env, pick).then(async (path) => {
        this.obsidian = path
        this.version = path
          ? await powershell('(Get-Item -LiteralPath $env:ADW_APP).VersionInfo.ProductVersion', {
              ADW_APP: path,
            }).catch(() => '')
          : ''
      }),
    ])
    return this.state
  }
  async bind(tool: 'obsidian' | 'graph', path: string) {
    if (this.busy || !['obsidian', 'graph'].includes(tool)) throw Error('请等工具配置完成。')
    if (path) {
      if (!existing(path)) throw Error('请选择已有的本机程序。')
      if (tool === 'graph') await this.graph.detect(path)
      else if (basename(path).toLowerCase() !== 'obsidian.exe')
        throw Error('请选择安装目录中的 Obsidian.exe。')
    }
    this.db.set('tools', tool, path)
    return this.detect()
  }
  async install(
    tool: 'obsidian' | 'graph',
    parent: string,
    installer: string | undefined,
    load: typeof fetch,
    vault: string,
  ) {
    if (this.busy) throw Error('已有工具正在安装。')
    if (!['obsidian', 'graph'].includes(tool)) throw Error('不支持此工具。')
    this.busy = true
    try {
      const path = parent ? safeBase(parent) : ensure(this.defaultBase)
      if (within(vault, path) || within(this.env.source, path)) throw Error('请选择独立的应用目录。')
      await fs.access(path, fs.constants.W_OK)
      if (tool === 'graph') {
        const exe = await copyGraph(this.env.source, safeChild(path, 'CodeGraph-1.6.7'))
        this.db.set('tools', 'graph', exe)
      } else {
        if (this.obsidian || (await findObsidian(this.env, '')))
          throw Error('已有 Obsidian，直接使用已有安装即可。')
        if (this.env.isolated) throw Error('测试用户目录禁止修改本机 Obsidian 安装。')
        const target = safeChild(path, 'Obsidian')
        if (existsSync(target) && (await fs.readdir(target)).length)
          throw Error('目标目录非空，请选择其他位置。')
        const temp = await fs.mkdtemp(join(tmpdir(), 'adw-obsidian-'))
        const packagePath = join(temp, obsidianRelease.name)
        try {
          if (installer) {
            await fs.copyFile(installer, packagePath, 1)
          } else await downloadInstaller(packagePath, load)
          await verifyInstaller(packagePath)
          await child(packagePath, installArgs(parent ? path : ''), {}, true, 360000)
          const exe = [join(target, 'Obsidian.exe'), await findObsidian(this.env, '')].find(existing)
          if (!exe) throw Error('安装器已结束，请重新检测或指定 Obsidian.exe。')
          this.db.set('tools', 'obsidian', exe)
          const root = ensure(join(this.env.appData, 'obsidian'))
          const config = safeChild(root, 'obsidian.json')
          if (!existsSync(config)) {
            const id = randomUUID().replaceAll('-', '').slice(0, 16)
            writeFileSync(
              config,
              JSON.stringify({ vaults: { [id]: { path: vault, ts: Date.now(), open: true } } }),
              { flag: 'wx' },
            )
          }
        } finally {
          try {
            await fs.unlink(packagePath)
            await fs.rmdir(temp)
          } catch {}
        }
      }
      await this.detect()
    } finally {
      this.busy = false
    }
    return this.state
  }
}
