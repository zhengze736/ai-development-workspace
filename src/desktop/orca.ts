// Only the installed local Orca CLI. Never pass a renderer-provided path, environment, or command.
import { existsSync, realpathSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import { isAbsolute, join, resolve, dirname, relative } from 'node:path'
import { parse } from 'yaml'
import { redact, localFolder, safeChild, readSmall, digest, noLink, validPart } from './files'
import { execute, type Execute, childEnv } from './processes'
import type { OrcaView, OrcaTask, OrcaLink, OrcaTree } from '../shared/orca'
import type { Project } from '../shared/model'
import type { Projects } from './projects'
import type { Store } from './store'

type Data = Record<string, unknown>
const object = (v: unknown): v is Data => !!v && typeof v === 'object' && !Array.isArray(v)
const key = (x: unknown) =>
  typeof x === 'string' && /^[a-z\d_.:-]{1,180}$/i.test(x) && !x.startsWith('-') ? x : ''
const number = (x: unknown) => (typeof x === 'number' && Number.isSafeInteger(x) && x > 0 ? x : undefined)
const clean = (v: unknown, n = 120) =>
  typeof v === 'string'
    ? redact(v.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, ' '))
        .trim()
        .slice(0, n)
    : ''
const array = (d: Data, k: string) => {
  const x = d[k]
  if (!Array.isArray(x)) throw Error('Orca 列表格式发生变化，请检查本机版本。')
  return x.filter(object)
}
export function locateOrca() {
  const bins = [
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs'),
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)'],
  ]
  for (const bin of bins) {
    if (!bin || !isAbsolute(bin) || /^[/\\]{2}/.test(bin)) continue
    const path = join(bin, 'orca', 'resources', 'bin', 'orca.exe')
    if (existsSync(path) && noLink(path).isFile() && relative(realpathSync.native(path), path) === '')
      return path
  }
  return ''
}
function localPath(raw: unknown) {
  if (typeof raw !== 'string' || !isAbsolute(raw) || /^[/\\]{2}/.test(raw) || redact(raw) !== raw)
    throw Error('必须使用本机工程。')
  const path = localFolder(raw)
  if (relative(resolve(raw), path) !== '') throw Error('目录含链接。')
  return path
}
export function orcaScopes(root: string, mainRoot = root) {
  const own = safeChild(root, 'settings/scopes.yml')
  const main = safeChild(mainRoot, 'settings/scopes.yml')
  const file = existsSync(own) ? own : main
  if (main !== own && existsSync(main) && existsSync(own) && readSmall(own, 65536) !== readSmall(main, 65536))
    throw Error('主仓库和工作树的目录规则不一致，请先核对。')
  if (!existsSync(file)) return { policy: '', scopes: [{ folder: '', label: '工程根目录' }] }
  const body = readSmall(file, 65536)
  const policy = digest(body)
  const d = parse(body, { schema: 'core', maxAliasCount: 0, logLevel: 'silent' })
  if (!object(d) || !object(d.roles)) throw Error('无法识别目录约定。')
  const protect = [d.deny, d.readonly].flatMap((v) => {
    if (v == null) return []
    if (typeof v !== 'string') throw Error('目录约定需要人工核对。')
    return v.split(',').map((rule) => rule.trim().split('/')[0])
  })
  const scopes: { folder: string; label: string }[] = []
  for (const [label, rule] of Object.entries(d.roles)) {
    if (typeof rule !== 'string' || !key(label)) continue
    const match = /^([^/,\\*?[\]]+)\/\*\*$/.exec(rule.trim())
    const folder = match?.[1]
    if (
      !folder ||
      !validPart(folder) ||
      folder.startsWith('.') ||
      protect.some((p) => /[*?[\]]/.test(p) || folder.toLowerCase() === p.toLowerCase())
    )
      continue
    const path = safeChild(root, folder)
    if (existsSync(path) && noLink(path).isDirectory())
      scopes.push({ folder, label: label + ' · ' + folder + '/' })
  }
  return { policy, scopes }
}
export function verifyOrca(p: Project) {
  const link = p.orca
  if (!link) return
  const root = localPath(link.root)
  const current = orcaScopes(root, localPath(link.mainRoot))
  if (
    current.policy !== link.policy ||
    !current.scopes.some((s) => s.folder === link.scope) ||
    relative(join(root, link.scope), p.path) !== ''
  )
    throw Error('Orca 工程目录规则已更改，请重新核对并关联。')
  const git = safeChild(root, '.git')
  if (!existsSync(git) || digest(readGitMarker(git, link.mainRoot)) !== link.instance)
    throw Error('Orca 工作树或分支已变化，请重新核对工作目录。')
}
function readGitMarker(git: string, mainRoot: string) {
  const st = noLink(git)
  const prefix = String(st.birthtimeMs) + '|'
  if (st.isDirectory()) return prefix + readSmall(safeChild(git, 'HEAD'), 4096)
  const meta = readSmall(git, 4096).trim()
  const dir = /^gitdir: (.+)$/.exec(meta)?.[1]
  if (!dir) throw Error('无效的工作树。')
  const rel = relative(safeChild(mainRoot, '.git/worktrees'), resolve(dirname(git), dir))
  if (!validPart(rel)) throw Error('无法验证工作树目录。')
  const head = readSmall(safeChild(mainRoot, '.git/worktrees/' + rel + '/HEAD'), 4096).trim()
  return prefix + meta + '|' + (head.startsWith('ref:') ? head : 'detached')
}
// Never wait on inherited handles from the desktop application. 'open' accepts no
// project, branch, service or caller arguments here. A later status check is authoritative.
export async function openLocalOrca(file: string) {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(file, ['open', '--environment', 'local', '--json'], {
      cwd: dirname(file),
      stdio: 'ignore',
      shell: false,
      windowsHide: true,
      detached: true,
      env: childEnv(),
    })
    child.once('error', () => reject(Error('无法启动 Orca，请核对安装位置和运行权限。')))
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}
// Only a timeout or an explicitly unavailable local runtime can be transient.
// A denied request or an unknown response must never trigger a desktop launch.
class OrcaNotReady extends Error {}

export class OrcaBridge {
  private latest?: OrcaView
  private pending?: Promise<OrcaView>
  private ids = new Map<string, string>()
  private batch?: { at: number; result: Promise<OrcaView> }
  private bin = ''
  constructor(
    private readonly configuredBin?: string,
    private run: Execute = execute,
    private launch: (file: string) => Promise<void> = openLocalOrca,
  ) {}
  private async read(args: string[], retry = true, statusTimeout = 5000): Promise<Data> {
    if (!this.bin) throw Error('未找到本机 Orca。仍可直接添加本地项目并使用研发资产库。')
    const r = await this.run({
      file: this.bin,
      cwd: dirname(this.bin),
      args: [...args, '--environment', 'local', '--json'],
      timeout: args[0] === 'status' ? statusTimeout : retry ? 16000 : 12000,
    })
    if (/runtime_access_denied/.test(r.err) || (r.code !== 0 && /runtime_access_denied/.test(r.out)))
      throw Error('Orca 拒绝本机连接。请核对当前 Windows 用户和 Orca 权限。')
    if (
      retry &&
      (r.timeout ||
        /runtime_unavailable/.test(r.err) ||
        (!r.out.includes('"ok":true') && r.out.includes('runtime_unavailable')))
    ) {
      await new Promise((resolve) => setTimeout(resolve, 800))
      return this.read(args, false)
    }
    if (r.timeout)
      throw new OrcaNotReady(
        args[0] === 'status'
          ? '未能及时确认 Orca 状态。请确认应用可用后点一键连接。'
          : 'Orca 清单读取超时，请点一键连接重试。',
      )
    let value: unknown
    try {
      value = JSON.parse(r.out)
    } catch {
      if (/runtime_unavailable/.test(r.err)) throw new OrcaNotReady('Orca 本机服务尚未就绪，请稍后重连。')
      throw Error('未读到有效的 Orca 清单，请检查本机应用和 CLI 版本。')
    }
    if (r.code !== 0 || !object(value) || !value.ok || !object(value.result)) {
      const issue = object(value) && object(value.error) ? value.error.code : ''
      if (issue === 'runtime_unavailable' || /runtime_unavailable/.test(r.err))
        throw new OrcaNotReady('Orca 本机服务尚未就绪，请稍后重连。')
      if (issue === 'runtime_access_denied')
        throw Error('Orca 拒绝本机连接。请核对当前 Windows 用户和 Orca 权限。')
      throw Error('无法读取本机 Orca，请检查应用和 CLI 版本。')
    }
    return value.result
  }
  async inspect(): Promise<
    Pick<import('../shared/health').HealthItem, 'level' | 'title' | 'detail' | 'version'>
  > {
    const file = this.configuredBin ?? locateOrca()
    if (!file) return { level: 'missing', title: '未找到程序', detail: '请从公司渠道安装并登录。' }
    const probe = new OrcaBridge(file, this.run, this.launch)
    probe.bin = file
    try {
      const status = await probe.read(['status'], false, 7000)
      if (!object(status.app) || typeof status.app.running !== 'boolean')
        throw Error('无法确认 Orca 状态，请检查版本。')
      const version = clean(status.app.version, 60)
      if (
        status.app.restarting ||
        (status.app.running && object(status.runtime) && status.runtime.reachable === false)
      )
        return { level: 'partial', title: '正在启动', detail: '请稍后再检查。', version }
      if (!status.app.running)
        return { level: 'offline', title: '尚未启动', detail: '点重新连接会唤起本机 Orca。', version }
      return {
        level: object(status.runtime) && status.runtime.reachable === true ? 'ok' : 'partial',
        title: '程序已运行',
        detail: '在 Orca 协作中读取项目清单。',
        version,
      }
    } catch (e) {
      return {
        level: 'offline',
        title: '未能连接',
        detail: e instanceof Error && e.message.startsWith('Orca ') ? e.message : '请核对权限和客户端版本。',
      }
    }
  }
  async list() {
    const index = await this.workspaces()
    return this.tasks(index.at)
  }
  workspaces(options: { connect?: boolean; force?: boolean } = {}) {
    if (!this.pending) {
      const executable = this.configuredBin ?? locateOrca()
      if (!options.force && this.latest && executable === this.bin && Date.now() - this.latest.at < 90000)
        return Promise.resolve(this.latest)
      this.bin = executable
      const last = this.latest?.at || 0
      this.latest = undefined
      this.batch = undefined
      this.pending = this.collect(options.connect === true)
        .then(({ data, byId }) => {
          data.at = Math.max(last + 1, data.at)
          this.ids = byId
          this.latest = data
          return data
        })
        .finally(() => {
          this.pending = undefined
        })
    }
    return this.pending
  }
  async tasks(at: number) {
    if (!this.latest || this.latest.at !== at) throw Error('工作树清单已刷新，请重新查看。')
    if (!this.batch || this.batch.at !== at) {
      const initial = this.latest
      const result = this.readTasks({ ...initial, notices: [...initial.notices], tasks: [] }, this.ids).then(
        (v) => {
          if (this.latest === initial) this.latest = v
          return v
        },
      )
      this.batch = { at, result }
    }
    return this.batch.result
  }
  private async ready(connect: boolean) {
    const check = async (timeout?: number) => {
      const status = await this.read(['status'], !connect, timeout)
      if (!object(status.app) || typeof status.app.running !== 'boolean')
        throw Error('无法确认 Orca 状态，请核对应用和 CLI 版本。')
      if (status.app.restarting) return 'restarting'
      if (!status.app.running) return 'stopped'
      if (object(status.runtime) && status.runtime.reachable === false) return 'restarting'
      return 'running'
    }
    if (!connect) {
      if ((await check()) !== 'running') throw Error('请先打开本机 Orca，待它启动后刷新。')
      return
    }
    // Cold CLI startup can outlast the first probe. Never interpret a timeout as "stopped".
    const timeouts = [6000, 9000, 13000]
    for (const [index, timeout] of timeouts.entries()) {
      let state
      try {
        state = await check(timeout)
      } catch (e) {
        if (!(e instanceof OrcaNotReady) || index === timeouts.length - 1) throw e
        await wait(400 * (index + 1))
        continue
      }
      if (state === 'running') return
      if (state === 'stopped') await this.launch(this.bin)
      break
    }
    const end = Date.now() + 30000
    for (let i = 0; Date.now() < end; i++) {
      await wait(Math.min(2400, 360 * 2 ** Math.min(i, 3)))
      const remaining = end - Date.now()
      if (remaining <= 0) break
      try {
        if ((await check(Math.min(10000, remaining))) === 'running') return
      } catch (e) {
        if (!(e instanceof OrcaNotReady)) throw e
      }
    }
    throw Error('Orca 正在启动或重启。请在桌面端确认登录后点一键连接。')
  }
  private async collect(connect = false) {
    const data: OrcaView = { at: Date.now(), projects: [], trees: [], tasks: [], notices: [], runs: 0 }
    await this.ready(connect)
    const [repos, trees] = await Promise.all([
      this.read(['repo', 'list']),
      this.read(['worktree', 'list', '--limit', '500']),
    ])
    const records = array(repos, 'repos')
    for (const r of records) {
      if (!key(r.id) || (r.hostId && r.hostId !== 'local') || r.kind !== 'git') continue
      try {
        localPath(r.path)
      } catch {
        continue
      }
      data.projects.push({ id: key(r.id), name: clean(r.displayName) || '本机项目' })
    }
    const byId = new Map<string, string>()
    let skipped = 0
    for (const row of array(trees, 'worktrees')) {
      const repo = data.projects.find((r) => r.id === row.repoId)
      if (!repo || row.hostId !== 'local' || row.isArchived || row.isBare || typeof row.id !== 'string') {
        skipped++
        continue
      }
      const path = clean(row.path, 1024)
      const branch = clean(row.branch, 240).replace(/^refs\/heads\//, '')
      const tree: OrcaTree = {
        mainRoot: '',
        key: digest(JSON.stringify([row.id, row.instanceId, path, branch])),
        repoId: repo.id,
        repo: repo.name,
        path,
        branch,
        main: row.isMainWorktree === true,
        status: clean(row.workspaceStatus),
        issue: number(row.linkedIssue),
        pr: object(row.linkedPR) ? number(row.linkedPR.number) : number(row.linkedPR),
        warning: '',
        scopes: [],
      }
      try {
        tree.path = localPath(row.path)
        tree.mainRoot = localPath(records.find((r) => r.id === repo.id)?.path)
        readGitMarker(safeChild(tree.path, '.git'), tree.mainRoot)
        tree.scopes = orcaScopes(tree.path, tree.mainRoot).scopes
        if (!tree.scopes.length) tree.warning = '未找到规则允许的现有子目录，请先核对 settings/scopes.yml。'
      } catch {
        tree.warning = '目录缺失、含链接或权限规则无法识别。请在 Orca 中核对。'
      }
      byId.set(row.id, tree.key)
      data.trees.push(tree)
    }
    if (skipped) data.notices.push('已略过 ' + skipped + ' 个非本地、已归档或无法识别的工作树。')
    if (repos.truncated || trees.truncated) data.notices.push('Orca 清单已截断，只展示本次返回的工程。')
    data.at = Date.now()
    return { data, byId }
  }
  private async readTasks(data: OrcaView, byId: Map<string, string>) {
    const start = Date.now()
    try {
      const runs = await this.read(['orchestration', 'run-list', '--limit', '20'])
      const active = array(runs, 'runs')
        .map((r) => key(r.id))
        .filter(Boolean)
      data.runs = active.length
      if (runs.nextCursor != null || runs.truncated || active.length >= 20)
        data.notices.push('仅查询最近 20 个编排批次。')
      for (let n = 0; n < active.length; n += 4) {
        if (Date.now() - start > 33000) {
          data.notices.push('部分编排批次读取超时，仅显示已读取的任务。')
          break
        }
        await Promise.all(
          active.slice(n, n + 4).map(async (run) => {
            try {
              const r = await this.read(['orchestration', 'task-list', '--run', run])
              if (r.runId && r.runId !== run) throw Error()
              const tasks = array(r, 'tasks')
              if (tasks.length > 300 || r.truncated) data.notices.push(run + ' 的任务列表未完整显示。')
              for (const t of tasks.slice(0, 300)) {
                const id = key(t.id) || key(t.taskId)
                if (!id) {
                  data.notices.push('有任务缺少有效编号，已忽略。')
                  continue
                }
                data.tasks.push({
                  key: digest(JSON.stringify([run, id])),
                  id,
                  run,
                  title: clean(t.title, 100) || id,
                  status: clean(t.status, 48) || '未知',
                  treeKey: byId.get(String(t.worktreeId)),
                })
              }
            } catch {
              data.notices.push('未能读取编排批次 ' + run + ' 的任务。')
            }
          }),
        )
      }
    } catch {
      data.notices.push('编排任务不可用，请检查 Orca 版本。仍可选择工作树。')
    }
    data.notices = [...new Set(data.notices)]
    data.tasks.sort((a, b) => a.run.localeCompare(b.run) || a.id.localeCompare(b.id))
    return data
  }
  async attach(data: { key: string; scope: string }, projects: Projects, db: Store) {
    const before = this.latest?.trees.find((t) => t.key === data.key)
    if (!before || before.warning || !before.scopes.some((s) => s.folder === data.scope))
      throw Error('请刷新并选择有效的 Orca 工作树和工程范围。')
    const tree = (await this.collect()).data.trees.find((t) => t.key === data.key)
    if (
      !tree ||
      tree.warning ||
      tree.path !== before.path ||
      !tree.scopes.some((s) => s.folder === data.scope)
    )
      throw Error('工作树已变化，请刷新后重新选择。')
    const link: OrcaLink = {
      repo: tree.repo,
      tree: tree.key,
      root: tree.path,
      mainRoot: tree.mainRoot,
      branch: tree.branch,
      scope: data.scope,
      issue: tree.issue,
      instance: digest(readGitMarker(safeChild(tree.path, '.git'), tree.mainRoot)),
      policy: orcaScopes(tree.path, tree.mainRoot).policy,
    }
    const path = data.scope ? safeChild(tree.path, data.scope) : tree.path
    const prior = db.projects().find((p) => relative(p.path, path) === '')
    if (prior?.orca && prior.orca.tree !== tree.key)
      throw Error('该路径已关联其他工作树，请先核对原工程和岗位授权。')
    if (
      prior &&
      (!prior.orca || prior.orca.policy !== link.policy || prior.orca.instance !== link.instance) &&
      db.list<import('../shared/client').Grant>('clientGrant').some((g) => g.projectId === prior.id)
    )
      throw Error('该工程仍有旧的客户端授权，请到研发资产库撤销后重新关联。')
    const p = projects.add(path)
    const next = {
      ...p,
      orca: link,
      name: prior?.name || [link.repo, link.branch, link.scope].filter(Boolean).join(' · '),
    }
    db.set('project', p.id, next)
    return next
  }
  task(value: string, p: Project): OrcaTask {
    const task = this.latest?.tasks.find((t) => t.key === value)
    if (
      !task ||
      !p.orca ||
      (task.treeKey && task.treeKey !== p.orca.tree) ||
      Date.now() - (this.latest?.at || 0) > 15 * 60000
    )
      throw Error('编排任务已过期或与工作树不匹配，请刷新 Orca 清单。')
    return task
  }
}
