import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { probeCodexServer } from './codex-history'
import { acpHello, supportedAcp } from './protocol'
import { execute } from './processes'
import { existsSync } from 'node:fs'
import type { HealthCommands, HealthItem, HealthKey } from '../shared/health'
import { healthNames } from '../shared/health'
import { providers, type Provider } from '../shared/workspace'
import type { Store } from './store'
import type { Runner } from './runner'
import type { Station } from './station'
import type { OrcaBridge } from './orca'
import { findAntigravityDesktop } from './antigravity'
import { probeDeepSeekDesktop, deepseekHome } from './deepseek-desktop'
import { extensionStatus } from './extension'
import { redact, readSmall } from './files'

type Finding = Pick<HealthItem, 'level' | 'title' | 'detail' | 'version'>
const keys = Object.keys(healthNames) as HealthKey[]
function label(raw: string, limit: number) {
  return redact(raw.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, ' ')).slice(0, limit)
}
export class HealthReport {
  private jobs = new Map<HealthKey, Promise<void>>()
  constructor(
    private db: Store,
    private check: (key: HealthKey, repair: boolean) => Promise<Finding>,
  ) {}
  get busy() {
    return this.jobs.size > 0
  }
  list(): HealthItem[] {
    return keys.map(
      (key) =>
        this.db.get<HealthItem>('health', key) || {
          key,
          level: 'unknown',
          checked: 0,
          title: '未检查',
          detail: '尚无本机检查记录',
        },
    )
  }
  private run(key: HealthKey, repair: boolean) {
    const pending = this.jobs.get(key)
    if (pending) return pending
    const work = Promise.resolve()
      .then(() => this.check(key, repair))
      .catch((): Finding => ({
        level: 'offline',
        title: '检查未通过',
        detail: '未取得有效响应，请核对应用、登录和本机权限。',
      }))
      .then((f) => {
        const prev = this.db.get<HealthItem>('health', key)
        const version = f.version ? label(f.version, 70) : prev?.version
        const checked = Date.now()
        const changed = prev?.version && version && version !== prev.version ? prev.version : undefined
        const good = f.level === 'ok'
        const failed = f.level === 'offline' || f.level === 'missing'
        const item: HealthItem = {
          key,
          checked,
          level: f.level,
          title: label(f.title, 32),
          detail: label(f.detail, 150),
          version,
          previous: changed || (!good ? prev?.previous : undefined),
          success: good ? checked : prev?.success,
          lastFailure: failed ? checked : prev?.lastFailure,
          lastError: failed ? label(f.title, 32) : prev?.lastError,
        }
        this.db.set('health', key, item)
      })
      .finally(() => this.jobs.delete(key))
    this.jobs.set(key, work)
    return work
  }
  async scan({ key, repair = false }: HealthCommands['healthCheck'][0]) {
    if (
      typeof repair !== 'boolean' ||
      (key !== 'all' && !Object.hasOwn(healthNames, key)) ||
      (key === 'all' && repair)
    )
      throw Error('请选择单个工具进行恢复。')
    if (key === 'all') {
      // No model request, worktree operation, program launch, installation, or account changes.
      const queue = [...keys]
      const next = async () => {
        while (queue.length) {
          const id = queue.shift()
          if (id) await this.run(id, false)
        }
      }
      await Promise.all([next(), next(), next()])
    } else await this.run(key, repair)
    return this.list()
  }
}

export function liveHealth(
  r: Runner,
  station: Station,
  orca: OrcaBridge,
  detectCodex: () => Promise<void>,
  isolated: boolean,
) {
  const check = async (key: HealthKey, repair: boolean): Promise<Finding> => {
    if (key === 'orca') {
      if (repair) {
        const view = await orca.workspaces({ connect: true, force: true })
        return {
          level: 'ok',
          title: '清单已验证',
          detail: view.projects.length + ' 个项目 · ' + view.trees.length + ' 棵工作树',
        }
      }
      return orca.inspect()
    }
    if (key === 'memory') {
      const m = r.knowledge.memory
      const { target } = m.connection
      try {
        if (repair) await m.connect(target)
        else await m.checkCurrent()
        return {
          level: 'ok',
          title: '读写校验可用',
          detail: (target === 'codex' ? 'Codex 开发记忆' : '工作台个人记忆') + ' · 已验证提案，未写入笔记。',
        }
      } catch {
        return {
          level: 'offline',
          title: '记忆服务未连接',
          detail: '请核对已选笔记库、授权和本机服务。也可在记忆与图谱中选择内置 MCP。',
        }
      }
    }
    if (key === 'graph') {
      const tools = await r.knowledge.detect()
      return tools.graph && tools.graphVersion
        ? {
            level: 'ok',
            title: '程序可用',
            version: tools.graphVersion,
            detail: (tools.bundled ? '随应用提供' : '本机安装') + ' · 索引按项目核对。',
          }
        : { level: 'missing', title: '未找到运行程序', detail: '请在记忆与图谱中指定安装位置。' }
    }
    if (key === 'comfy') {
      const tool = await station.connect('comfy')
      if (!tool.connected)
        return {
          level: tool.file ? 'offline' : 'missing',
          title: tool.file ? '等待本机服务' : '未发现服务',
          detail: tool.detail,
        }
      return {
        level: tool.models?.length ? 'ok' : 'partial',
        title: tool.models?.length ? '服务已连接' : '缺少模型',
        detail: tool.detail,
        version: tool.version,
      }
    }
    if (!Object.hasOwn(providers, key)) throw Error('未知服务。')
    if (key === 'codex') await detectCodex()
    const id = key as Provider
    const info = await r.providers.detect(id)
    const version = info.version
    if (key === 'codex') {
      if (!info.path)
        return { level: 'missing', title: '未找到 CLI', detail: '请安装 Codex CLI 或在模型连接中指定路径。' }
      if (!info.ready)
        return {
          level: 'offline',
          version,
          title: '未确认登录',
          detail: '检查 Codex 登录状态和版本，完成登录后再检测。',
        }
      try {
        await probeCodexServer(r.engine)
      } catch {
        return {
          level: 'partial',
          title: '仅确认命令行登录',
          detail: 'App Server 未完成握手，请重新检测或检查客户端版本。未发送需求。',
          version,
        }
      }
      return r.codexProtocol?.()
        ? {
            level: 'ok',
            title: '已登录',
            version,
            detail: '已核实命令行登录、App Server 握手与桌面对话链接。未发送任务。',
          }
        : { level: 'partial', title: '命令行已登录', detail: '未检测到桌面链接，可使用工作台执行。', version }
    }
    if (key === 'local')
      return info.ready
        ? { level: 'ok', title: '模型可见', detail: '本机服务已返回所选模型，未发起推理。' }
        : {
            level: info.models.length ? 'partial' : 'offline',
            title: info.models.length ? '请选模型' : '服务未就绪',
            detail: '检查本机 /v1 地址和模型，保存后重新检测。',
          }
    if (key === 'antigravity') {
      const desktop = !isolated && findAntigravityDesktop(r.db.get<string>('setting', 'antigravityApp'))
      if (!info.ready)
        return desktop
          ? { level: 'partial', title: '仅桌面草稿', detail: '未检测到可用的自动执行 CLI。' }
          : { level: 'missing', title: '未找到 CLI', detail: '请在模型连接中指定程序。' }
      if (info.acp) {
        try {
          const wire = await execute({
            file: info.path,
            cwd: tmpdir(),
            args: ['acp', '--sandbox'],
            input: JSON.stringify({ id: 1, jsonrpc: '2.0', method: 'initialize', params: acpHello() }) + '\n',
            timeout: 12000,
          })
          const reply = wire.out
            .split('\n')
            .map((line) => {
              try {
                return JSON.parse(line)
              } catch {
                return undefined
              }
            })
            .find((x) => x?.id === 1)?.result
          const capabilities = supportedAcp(reply)
          return {
            level: 'ok',
            title: '开发接口已验证',
            version,
            detail:
              (desktop ? '桌面草稿可用。' : '') +
              (capabilities.restore ? '可恢复原会话。' : '只支持新会话。') +
              '未发起模型推理。',
          }
        } catch {
          return {
            level: 'partial',
            title: 'ACP 握手未确认',
            version,
            detail: '已找到命令行。将按实际协议和权限复核，原会话不会自动重建。',
          }
        }
      }
      return {
        level: info.acp ? 'ok' : 'partial',
        title: info.acp ? '开发接口可用' : '仅命令行',
        detail:
          (desktop ? '桌面端可预填草稿。' : '未检测桌面入口。') +
          (info.acp ? '已核对 ACP 能力。' : '未确认 ACP，自动执行受限。') +
          '未请求模型。',
        version,
      }
    }
    if (!info.ready && extensionStatus() !== 'installed')
      return {
        level: info.path ? 'offline' : 'missing',
        title: info.path ? '版本检查失败' : '未找到程序',
        detail: '请核对 DeepSeek Harness 的安装位置。',
        version,
      }
    if (extensionStatus() !== 'installed')
      return {
        level: 'partial',
        title: '缺少桌面扩展',
        detail: '命令行已检测。进入模型连接，安装扩展后再打开 DeepSeek。',
        version,
      }
    const file = join(deepseekHome(), 'profiles/desktop/node_modules/adw-deepseek-desktop/package.json')
    let plugin = ''
    try {
      if (existsSync(file)) plugin = String(JSON.parse(readSmall(file)).version || '')
    } catch {
      /* handshake remains authoritative */
    }
    const combined = version + (plugin ? ' · 扩展 ' + plugin : '')
    try {
      const answer = repair
        ? await r.probeDesktop()
        : await probeDeepSeekDesktop(async () => {}, undefined, undefined, 4300)
      if (r.providers.connections.deepseek === info) {
        info.desktopConnectedAt = Date.now()
        info.desktopIssue = undefined
        if (!info.ready) {
          info.ready = true
          info.desktopOnly = true
          info.info = '桌面扩展可用，命令行需要重新检测。'
        }
      }
      return {
        level: answer.includes('原对话核对') && !info.desktopOnly ? 'ok' : 'partial',
        title: answer.includes('原对话核对') ? '扩展已连接' : '已连接 · 回读待升级',
        detail:
          answer +
          (info.desktopOnly ? ' 当前只支持桌面对话。' : '') +
          (!answer.includes('原对话核对') ? ' 查看后续消息需要更新桌面扩展。' : ''),
        version: combined,
      }
    } catch {
      if (r.providers.connections.deepseek === info) {
        info.desktopIssue = '扩展已登记，连接未确认。'
        info.desktopConnectedAt = undefined
      }
      return {
        level: 'offline',
        title: '扩展未响应',
        detail: '点重新连接可尝试唤起桌面端。仍失败时检查扩展版本和登录。',
        version: combined,
      }
    }
  }
  return new HealthReport(r.db, check)
}
