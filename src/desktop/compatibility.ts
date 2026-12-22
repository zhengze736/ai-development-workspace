import { statSync, realpathSync } from 'node:fs'
import { join, dirname, basename } from 'node:path'
import { deepseekHome } from './deepseek-desktop'
import { codexPath } from './processes'
import { agyPath, dshPath } from './providers'
import { findAntigravityDesktop } from './antigravity'
import { locateOrca } from './orca'
import { digest } from './files'
import type { HealthReport } from './health'
import type { Runner } from './runner'
import type { Store } from './store'
import { providers, type Provider } from '../shared/workspace'

const watched = ['codex', 'deepseek', 'antigravity', 'orca', 'memory', 'graph', 'local'] as const
type Watched = (typeof watched)[number]
type Marker = { key: Watched; signature: string; at: number }
type Options = {
  fingerprint: (k: Watched) => string
  check: (k: Watched) => Promise<boolean>
  idle: () => boolean
  updated: (changed: Watched[]) => void
}
// Only stat known local binaries and installation manifests. No credentials, account or history.
export function installationId(files: string[], facts: string[] = []) {
  const locations = files.filter(Boolean).map((file) => {
    try {
      const stat = statSync(file, { bigint: true })
      if (!stat.isFile()) return 'not-file:' + file
      return [file, realpathSync.native(file), stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('|')
    } catch {
      return 'unavailable:' + file
    }
  })
  return digest(JSON.stringify([locations, facts]))
}
function locate(fn: () => string) {
  try {
    return fn()
  } catch {
    return ''
  }
}

export function clientSignature(r: Runner, key: Watched) {
  const options = r.providers.options
  if (key === 'codex') {
    const explicit = r.db.get<string>('setting', 'codex') || ''
    const path = locate(() => codexPath(explicit)) || explicit || r.engine.codex
    const npm = path.toLowerCase().endsWith('.js') ? join(dirname(path), '../package.json') : ''
    return installationId([path, npm], [String(!!r.codexProtocol?.()), options.codexModel])
  }
  if (key === 'deepseek') {
    const exe = options.deepseek || locate(() => dshPath(false)) || r.providers.connections.deepseek.path
    const home = deepseekHome()
    const files = [
      exe,
      join(home, 'profiles/desktop/package.json'),
      join(home, 'profiles/desktop/node_modules/adw-deepseek-desktop/package.json'),
      join(home, 'adw-desktop/connection.json'),
    ]
    if (exe && basename(exe).toLowerCase() === 'deepseek harness.exe')
      files.push(
        join(dirname(exe), 'resources/app.asar'),
        join(dirname(exe), 'resources/runtime/cli/bin/dsh.cmd'),
      )
    return installationId(files, [options.deepseekAuth, options.deepseekModel])
  }
  if (key === 'antigravity') {
    const app = locate(() => findAntigravityDesktop(r.db.get<string>('setting', 'antigravityApp')))
    return installationId(
      [options.antigravity || locate(agyPath), app, app ? join(dirname(app), 'resources/app.asar') : ''],
      [options.antigravityModel],
    )
  }
  if (key === 'orca') return installationId([locate(locateOrca)])
  if (key === 'local') return installationId([], [options.local, options.localModel])
  const tools = r.knowledge.tools.state
  if (key === 'graph') return installationId([tools.graph], [tools.graphVersion])
  return installationId([tools.obsidian], [r.knowledge.memory.connection.target])
}

export class ClientMonitor {
  private active?: Promise<Watched[]>
  private nextAttempt = new Map<Watched, number>()
  constructor(
    private db: Store,
    private options: Options,
  ) {}
  get busy() {
    return !!this.active
  }
  async refresh(required: readonly Watched[] = watched, strict = false): Promise<Watched[]> {
    if (this.active) {
      const first = await this.active
      if (!strict) return first
    }
    if (!this.options.idle()) {
      if (strict && required.some((key) => this.changed(key)))
        throw Error('本机应用正在切换版本。请等当前任务结束再重新检测，未发送。')
      return []
    }
    if (this.active) return this.active
    const run = this.scan(required, strict)
    this.active = run
    try {
      return await run
    } finally {
      if (this.active === run) this.active = undefined
    }
  }
  private changed(key: Watched) {
    const previous = this.db.get<Marker>('installation', key)
    return !!previous && previous.signature !== this.options.fingerprint(key)
  }
  private async scan(required: readonly Watched[], strict: boolean) {
    const changed: Watched[] = []
    const pending: Watched[] = []
    for (const key of required) {
      const old = this.db.get<Marker>('installation', key)
      const stamp = this.options.fingerprint(key)
      if (!old) {
        this.db.set('installation', key, { key, signature: stamp, at: Date.now() })
        continue
      }
      // A loopback service can be replaced without a local binary changing.
      if (old.signature === stamp && !(strict && key === 'local' && Date.now() - old.at > 60000)) continue
      if (!strict && Date.now() < (this.nextAttempt.get(key) || 0)) continue
      pending.push(key)
    }
    await Promise.all(
      pending.map(async (key) => {
        // Refuse to attribute a result to a replacement installed in the middle of a check.
        const signature = this.options.fingerprint(key)
        const good = await this.options.check(key).catch(() => false)
        if (good && signature === this.options.fingerprint(key)) {
          this.db.set('installation', key, { key, signature, at: Date.now() })
          this.nextAttempt.delete(key)
        } else this.nextAttempt.set(key, Date.now() + 20000)
        changed.push(key)
      }),
    )
    if (changed.length) this.options.updated(changed)
    if (strict && changed.some((key) => this.changed(key)))
      throw Error('客户端更新尚未稳定，请稍后再试。未发送任务。')
    return changed
  }
}
export function monitorClients(r: Runner, health: HealthReport, idle: () => boolean, notify: () => void) {
  return new ClientMonitor(r.db, {
    fingerprint: (key) => clientSignature(r, key),
    idle,
    updated: notify,
    check: async (key) => {
      if (Object.hasOwn(providers, key)) {
        const info = r.providers.connections[key as Provider]
        info.verifiedAt = undefined
        info.desktopAt = undefined
        info.desktopConnectedAt = undefined
        info.desktopIssue = undefined
        info.error = undefined
      }
      const rows = await health.scan({ key })
      const found = rows.find((v) => v.key === key)
      // A cleanly detected inactive program can be opened by the user. Never start it in a background check.
      return (
        !!found &&
        found.title !== '检查未通过' &&
        !!(
          found.level === 'ok' ||
          found.level === 'partial' ||
          found.level === 'missing' ||
          found.title === '尚未启动' ||
          found.title === '未确认登录' ||
          found.title === '服务未就绪' ||
          found.title === '扩展未响应'
        )
      )
    },
  })
}

const execution = new Set([
  'start',
  'continue',
  'retryTask',
  'probe',
  'clientDraft',
  'analyzeMaterial',
  'runRelay',
  'roomSend',
  'roomAdvice',
  'roomStart',
  'roomRecheck',
  'journeyStart',
  'startJourney',
  'newCodexTask',
  'openConversation',
  'deepseekExtension',
  'codexHistory',
  'deepseekHistory',
])
export function checkKeys(method: string, body: unknown, db?: Store): readonly Watched[] {
  if (method === 'orcaList') return ['orca']
  if (method === 'connectMemory' || method === 'saveMemory') return ['memory']
  if (!execution.has(method)) return []
  if (method === 'deepseekExtension' && body !== 'connect') return []
  if (method === 'deepseekHistory' || method === 'deepseekExtension') return ['deepseek']
  if (method === 'codexHistory' || method === 'newCodexTask') return ['codex']
  const target =
    body && typeof body === 'object'
      ? 'provider' in body
        ? body.provider
        : 'client' in body
          ? body.client
          : undefined
      : body
  if (target === 'deepseek' || target === 'codex' || target === 'antigravity') return [target]
  if (target === 'local') return ['local']
  if (
    db &&
    typeof body === 'object' &&
    body &&
    'id' in body &&
    typeof body.id === 'string' &&
    ['retryTask', 'continue', 'openConversation', 'runRelay'].includes(method)
  ) {
    const stored = db.get<{ input: { provider?: Provider } }>('task', body.id)?.input.provider
    if (stored && Object.hasOwn(providers, stored)) return [stored]
  }
  if (
    method === 'roomSend' &&
    body &&
    typeof body === 'object' &&
    'selected' in body &&
    Array.isArray(body.selected)
  )
    return [
      ...new Set(
        body.selected.filter((p): p is Provider => typeof p === 'string' && Object.hasOwn(providers, p)),
      ),
    ]
  if (['roomAdvice', 'journeyStart', 'startJourney'].includes(method)) return ['codex']
  return ['codex', 'deepseek', 'antigravity']
}
