import { JourneyBook } from './journey-book'
import { assertBase, protectChanges, repairDecision } from './journey'
import { buildStamp, viewFiles } from './journey-preview'
import type { Journey } from '../shared/journey'
import { TaskCenter } from './task-center'
import { ApprovalInbox, PermissionBlocked } from './antigravity-permissions'
import { Intelligence, renderReferences } from './intelligence'
import type { Locations } from './personal-memory'
import type { MemoryHit, Selection, ProjectSetup } from '../shared/knowledge'
import { Providers, modelName } from './providers'
import { providers, supportsDesktop, roleLabel } from '../shared/workspace'
import { runCodexDesktop } from './codex-desktop'
import { runDeepSeekDesktop, probeDeepSeekDesktop } from './deepseek-desktop'
import { retryPolicy } from '../shared/retry'
import { type DesktopJob, type OpenApplication, codexLink } from './desktop-job'
import { Collaboration, checkKnowledgeIntegrity } from './collaboration'
import { Delivery } from './delivery'
import { ProjectFactory } from './project-create'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { appendFileSync, existsSync } from 'node:fs'
import {
  type Attempt,
  type Task,
  type Check,
  type Project,
  type State,
  type Input,
  type EngineInfo,
  active,
  statuses,
} from '../shared/model'
import { ensure, errorText, redact, field, titleDir, save, safeChild, within } from './files'
import { type Store, writeLog } from './store'
import type { Library } from './library'
import type { Projects } from './projects'
import { snapshot, changes, type Snapshot } from './snapshot'
import { execute, running, type Execute } from './processes'
import {
  type RunTool,
  projectHint,
  buildPrompt,
  formal,
  prepare,
  verifyWorkflow,
  automatic,
  assertReceipt,
  finishWithReview,
  attachPlan,
} from './instructions'
import { validateRequirements, reuseChecks } from './reuse'
import { verifyLinks } from '../shared/assets'
import { type Capture, checkScript, runScript, validateInput, missing, imageDigest } from './checks'

type Activity = {
  related?: Project[]
  controller: AbortController
  project: Project
  promise: Promise<void>
  task: Task
}
export class Runner {
  live = new Map<string, Activity>()
  inspecting = new Set<string>()
  providers: Providers
  team: Collaboration
  delivery: Delivery
  factory: ProjectFactory
  other = new Set<Project>()
  private readonly permissionHome?: string
  readonly journeys = new JourneyBook(this)
  executePlanning(spec: Parameters<RunTool>[0], signal: AbortSignal, onPID?: (pid?: number) => void) {
    return this.run({ ...spec, signal, onPID })
  }
  readonly center = new TaskCenter(this, (id) => this.notify(id))
  readonly approvals = new ApprovalInbox((id) => this.notify(id))
  clientTools?: (
    data: import('../shared/client').Connect,
    revision: number,
  ) => import('../shared/client').ClientTool | undefined
  codexProtocol?: () => boolean
  openApplication: OpenApplication = async () => {
    throw Error('当前环境没有连接桌面应用。')
  }
  launchDeepSeek?: () => Promise<boolean>
  private desktopProbe?: Promise<string>
  probeDesktop() {
    if (this.desktopProbe) return this.desktopProbe
    const info = this.providers.connections.deepseek
    this.desktopProbe = probeDeepSeekDesktop(this.openApplication, this.launchDeepSeek)
      .then((reply) => {
        info.desktopIssue = undefined
        info.desktopConnectedAt = Date.now()
        return reply
      })
      .catch((e) => {
        info.desktopIssue = errorText(e)
        info.desktopConnectedAt = undefined
        throw e
      })
      .finally(() => {
        this.desktopProbe = undefined
        this.notify('')
      })
    return this.desktopProbe
  }
  async openConversation(id: string, seq: number) {
    const t = this.db.task(id)
    const receipt =
      t.tracking && seq === 0
        ? { provider: 'codex' as const, id: t.tracking.threadId }
        : t.attempts.find((a) => a.seq === seq)?.conversation
    if (!receipt?.id) throw Error('此轮没有可定位的应用对话。')
    if (receipt.provider === 'codex') {
      // Older rounds share the same Codex thread. Check the latest execution too.
      const latest = t.attempts.at(-1)
      const writer = [...this.live.values()].some(
        (job) => job.task.attempts.at(-1)?.conversation?.id === receipt.id,
      )
      if (active(t.status) || this.live.has(id) || writer || running(latest?.pid))
        throw Error('工作台正在处理此对话。请等本轮结束并释放会话后再打开。')
      await this.openApplication(codexLink(receipt.id))
    } else {
      this.projects.verify(t.project)
      await runDeepSeekDesktop(
        {
          cwd: t.project.path,
          previous: receipt,
          message: '',
          mode: 'analyze',
          timeout: 40000,
          signal: AbortSignal.timeout(45000),
          open: this.openApplication,
          launchDeepSeek: this.launchDeepSeek,
          progress: () => {},
          log: () => {},
        },
        true,
      )
    }
    return '已请求打开原对话，没有重新发送需求。'
  }
  async exclusive<T>(p: Project, job: () => Promise<T>) {
    this.guard(p)
    this.other.add(p)
    try {
      return await job()
    } finally {
      this.other.delete(p)
    }
  }
  knowledge: Intelligence
  constructor(
    public db: Store,
    public lib: Library,
    public projects: Projects,
    public engine: EngineInfo,
    private notify: (id: string) => void,
    private capture: Capture,
    private run: Execute = execute,
    environment?: Locations,
  ) {
    this.permissionHome = environment?.isolated ? environment.home : undefined
    this.knowledge = new Intelligence(db, lib, environment)
    this.providers = new Providers(db, () => this.engine, run)
    this.team = new Collaboration(db, lib)
    this.delivery = new Delivery(this)
    this.factory = new ProjectFactory(db, lib, projects)
  }
  state(version: string): State {
    return {
      approvals: this.approvals.list(),
      follow: Object.fromEntries(
        this.db.db
          .prepare(
            "SELECT id,body FROM items WHERE category='follow' AND id NOT IN (SELECT id FROM items WHERE category='trash')",
          )
          .all()
          .map((r) => [r.id, JSON.parse(String(r.body))]),
      ),
      kits: this.db.list<import('../shared/assets').RoleKit>('roleKit'),
      intelligence: this.knowledge.state(),
      home: this.lib.home,
      options: this.providers.options,
      connections: this.providers.state,
      notes: this.team.notes(),
      tickets: this.team.tickets(),
      releases: this.delivery.list(),
      previews: this.delivery.previews(),
      projects: this.db.projects(),
      resources: this.db.resources(),
      tasks: this.db.summaries(),
      trash: this.db.summaries(true),
      engine: this.engine,
      version,
      alerts: this.lib.alerts,
    }
  }
  private commit(t: Task) {
    this.db.saveTask(t)
    this.notify(t.id)
  }
  private guard(p: Project, id?: string) {
    this.projects.verify(p)
    if ([...this.other].some((x) => within(x.path, p.path) || within(p.path, x.path)))
      throw Error('正在为该工程安装依赖或生成交付。')
    if (
      (id && this.inspecting.has(id)) ||
      [...this.inspecting].some((key) => {
        const other = this.db.task(key).project
        return within(p.path, other.path) || within(other.path, p.path)
      })
    )
      throw Error('正在核实当前版本，请稍后再试。')
    for (const a of this.live.values())
      if ([a.project, ...(a.related || [])].some((q) => within(q.path, p.path) || within(p.path, q.path)))
        throw Error('该项目或父子目录已有任务运行，请先暂停或等待结束。')
    for (const summary of this.db.summaries().filter((s) => s.status === 'interrupted')) {
      const prev = this.db.task(summary.id)
      if (
        [prev.project.path, prev.group?.plan.back.path].some(
          (root) => root && (within(root, p.path) || within(p.path, root)),
        ) &&
        (running(prev.attempts.at(-1)?.pid) ||
          prev.group?.calls.some((c) => c.state === 'unknown' && running(c.pid)))
      )
        throw Error('上次记录的进程仍在运行。请先核对该进程，避免重复执行。')
    }
  }
  reserve(t: Task, extra: Project[], work: (signal: AbortSignal) => Promise<void>) {
    if (this.live.has(t.id)) throw Error('任务正在运行。')
    for (const p of [t.project, ...extra]) this.guard(p, t.id)
    const controller = new AbortController()
    const entry: Activity = {
      project: t.project,
      related: extra,
      controller,
      task: t,
      promise: Promise.resolve(),
    }
    this.live.set(t.id, entry)
    try {
      this.commit(t)
    } catch (e) {
      this.live.delete(t.id)
      throw e
    }
    entry.promise = Promise.resolve()
      .then(() => work(controller.signal))
      .catch((e) => {
        const a = t.attempts.at(-1)!
        t.status = a.status = controller.signal.aborted ? 'paused' : 'blocked'
        a.reason = controller.signal.aborted ? '已暂停。请核对本轮文件和回执。' : errorText(e)
        if (t.group) t.group.waitFor = a.reason
        a.end = Date.now()
        this.commit(t)
      })
      .finally(() => {
        this.live.delete(t.id)
        this.notify(t.id)
      })
  }
  async locked<T>(roots: Project[], work: () => Promise<T>) {
    for (const p of roots) this.guard(p)
    roots.forEach((p) => this.other.add(p))
    try {
      return await work()
    } finally {
      roots.forEach((p) => this.other.delete(p))
    }
  }
  private preflight(t: Task) {
    this.guard(t.project, t.id)
    if (
      t.resources.some((r) => {
        const current = this.db.resource(r.id)
        return !current.enabled || current.digest !== r.digest
      })
    )
      throw Error('选定资料已停用或更新，请检查版本。')
    if (t.resources.filter((r) => r.kind === 'workflow').length > 1) throw Error('每次只能选择一个主工作流。')
    verifyLinks(t.resources)
    this.team.validate(t.input, t.id)
    checkKnowledgeIntegrity(t)
    const provider = t.input.provider || 'codex'
    if (t.input.destination === 'desktop' && !supportsDesktop(provider))
      throw Error('该 AI 仅支持工作台执行。')
    const adapter = this.providers.state[provider]
    if (!t.journey?.manual && !adapter?.ready) throw Error(adapter?.info || '请先检查所选 AI。')
    if (provider === 'local' && t.input.mode !== 'analyze') throw Error('本地模型仅支持文字分析。')
    checkScript(t.project, t.input.script, t.input.approval)
  }
  taskFolder(p: Project, id: string, title: string) {
    const date = new Date().toLocaleDateString('sv-SE')
    return ensure(
      safeChild(
        this.lib.folder('tasks'),
        titleDir(p.name) + '-' + p.id.slice(0, 6) + '/' + date + ' ' + titleDir(title) + '-' + id.slice(0, 8),
      ),
    )
  }
  start(data: Input, originId?: string, journey?: Journey) {
    const p = this.db.project(data.projectId)
    const input = validateInput(p, data)
    const id = randomUUID(),
      time = Date.now()
    const t: Task = {
      id,
      ...(originId ? { originId } : {}),
      ...(journey ? { journey } : {}),
      title: input.request.split('\n')[0].slice(0, 72),
      project: p,
      input,
      knowledge: this.team.selected(p, input.knowledgeIds),
      resources: input.resourceIds.map((id) => this.db.resource(id)),
      dir: '',
      status: 'draft',
      created: time,
      updated: time,
      attempts: [],
      history: [],
    }
    if (input.requiredComponents)
      input.requiredComponents = validateRequirements(input.requiredComponents, t.resources)
    this.preflight(t)
    const memory = input.plain ? [] : this.knowledge.memory.take(input, data.recall)
    t.dir = this.taskFolder(p, id, t.title)
    if (journey)
      save(
        join(t.dir, '执行计划.json'),
        JSON.stringify(
          {
            task: id,
            request: input.request,
            acceptance: input.acceptance,
            project: p.id,
            resources: t.resources.map(({ id, version, digest }) => ({ id, version, digest })),
            ...journey,
          },
          null,
          2,
        ),
      )
    save(
      join(t.dir, '需求与资料.md'),
      '# 需求\n\n' +
        input.request +
        '\n\n## 项目\n\n' +
        p.path +
        '\n\n## 验收条件\n\n' +
        input.acceptance.map((v) => '- ' + v).join('\n') +
        (input.requiredComponents?.length
          ? '\n\n## 必用组件\n\n' +
            input.requiredComponents.map((c) => '- ' + c.component + ' · ' + c.module).join('\n')
          : '') +
        '\n\n## 选用的知识\n\n' +
        (t.knowledge || []).map((k) => '- ' + k.title + ' · 第 ' + k.rev + ' 版 · ' + k.path).join('\n') +
        '\n\n## 选用的资料\n\n' +
        t.resources
          .map((r) => '- ' + r.name + ' ' + r.version + '  ' + r.path + '  SHA256 ' + r.digest)
          .join('\n'),
    )
    this.db.set('project', p.id, {
      ...p,
      updated: time,
      role: input.remember ? input.role : p.role,
      provider: input.remember ? input.provider : p.provider,
      preferred: input.remember ? input.resourceIds : p.preferred,
    })
    this.launch(t, input.request, false, memory)
    return id
  }
  retryTask(data: import('../shared/model').Commands['retryTask'][0]) {
    const t = this.db.task(data.id)
    const last = t.attempts.at(-1)
    const policy = retryPolicy(t, last)
    if (!last || last.seq !== data.seq || !policy || this.live.has(t.id) || running(last.pid))
      throw Error('这轮无法重新发送。请刷新记录，核对原对话和工程改动。')
    if (policy === 'verify' && data.confirmedUnsent !== true)
      throw Error('请先确认原客户端没有执行本轮消息。')
    if (t.input.script && !data.approval) throw Error('请重新核对项目脚本。')
    this.continue(t.id, last.prompt, data.approval, false, t.input.provider, data.recall, last.seq)
  }
  continue(
    id: string,
    message: string,
    approval?: string,
    recheck = false,
    provider?: Input['provider'],
    selection?: Selection,
    retry?: number,
  ) {
    const t = this.db.task(id)
    if (t.group || t.room) throw Error('请从协作详情继续。')
    if (t.tracking) throw Error('关联的对话请直接在 Codex 继续，工作台不会重复发送。')
    if (t.journey) {
      if (t.journey.manual && !recheck) throw Error('手动检查不会调用模型，请从需求重新生成计划。')
      if (provider && provider !== 'codex') throw Error('本次计划绑定了 Codex。更换执行端请新建任务。')
      if (t.status === 'interrupted' || !t.attempts.at(-1)?.fingerprint)
        throw Error('上轮未确认结束，请核对本地改动后重新生成计划。')
      if (t.journey.build && approval && approval !== t.journey.build.fingerprint)
        throw Error('项目脚本已变化，请重新生成计划。')
      if (t.attempts.at(-1)?.checks.some((c) => c.kind === 'snapshot' && c.status === 'fail'))
        throw Error('存在范围或版本变化，请重新生成计划。')
    }
    if (active(t.status)) throw Error('当前任务尚未结束。')
    if (t.input.destination === 'desktop' && !recheck && !message.trim())
      throw Error('请填写要发送到原对话的内容。')
    if (t.input.plain && (recheck || !message.trim())) throw Error('请输入要发送的消息。')
    if (t.input.destination === 'desktop' && provider && provider !== t.input.provider)
      throw Error('原生对话绑定了应用。如需更换，请新建任务。')
    const prompt =
      field(message, retry ? 11000 : 4000, '补充内容', true) ||
      '核对当前改动与上轮结果，继续原需求，完成剩余检查。'
    if (redact(prompt) !== prompt) throw Error('请勿在补充内容中输入凭据。')
    if (!recheck && provider) {
      if (!Object.hasOwn(providers, provider)) throw Error('执行器无效。')
      t.input.provider = provider
    }
    if (t.input.script && approval) t.input.approval = approval
    if (recheck) {
      this.guard(t.project, id)
      if (
        !['review', 'accepted', 'rejected', 'blocked'].includes(t.status) ||
        !t.attempts.at(-1)?.checks.some((c) => c.kind === 'agent' && c.status === 'pass') ||
        t.attempts.at(-1)?.checks.some((c) => c.kind === 'agent' && c.status !== 'pass')
      )
        throw Error('需要先完成一次有效的 AI 执行。')
      checkScript(t.project, t.input.script, t.input.approval)
    } else this.preflight(t)
    t.verdict = undefined
    const memory =
      recheck || t.input.plain
        ? []
        : this.knowledge.memory.take(
            { ...t.input, request: (t.input.request + '\n' + message).trim() },
            selection,
          )
    this.launch(t, prompt, recheck, memory, retry)
  }
  pause(id: string) {
    const job = this.live.get(id)
    if (!job) throw Error('任务已停止。')
    job.task.status = 'stopping'
    job.controller.abort()
    this.commit(job.task)
  }
  async shutdown() {
    this.journeys.close()
    const jobs = [...this.live.values()]
    jobs.forEach((job) => job.controller.abort())
    await Promise.allSettled(jobs.map((job) => job.promise))
  }
  private newRound(t: Task, prompt: string, recheck: boolean, repair?: number, retriedFrom?: number) {
    const seq = t.attempts.length + 1
    const dir = ensure(safeChild(t.dir, '第' + String(seq).padStart(2, '0') + '轮'))
    const previous = t.attempts.at(-1)
    const current: Attempt = {
      dir,
      ...(repair ? { repair } : {}),
      ...(retriedFrom ? { retriedFrom } : {}),
      provider: t.input.provider || 'codex',
      model: modelName(this.providers.options, t.input.provider || 'codex'),
      seq,
      prompt: recheck ? '仅重新执行检查' : prompt,
      reply: '',
      status: 'preparing',
      start: Date.now(),
      checks: [],
      changes: [],
    }
    if (t.input.destination === 'desktop' && t.input.provider === 'deepseek')
      current.model = '桌面应用当前模型'
    if (recheck && previous) {
      current.conversation = previous.conversation
      current.cliSession = previous.cliSession
      current.changes = previous.changes
      current.reply = previous.reply
      current.checks = [...previous.checks.filter((c) => c.kind === 'agent')]
      current.contractHash = previous.contractHash
    }
    t.attempts.push(current)
    t.status = 'preparing'
    this.commit(t)
    return current
  }
  private launch(t: Task, prompt: string, recheck: boolean, memory: MemoryHit[], retry?: number) {
    const controller = new AbortController()
    let current = this.newRound(t, prompt, recheck, undefined, retry)
    if (retry) this.db.log(t.id, current.seq, '已确认重新发送第 ' + retry + ' 轮原文，重新核对工程和资料权限')
    const series: { first?: Snapshot } = {}
    const perform = async () => {
      for (;;) {
        await this.work(t, current, controller.signal, recheck, memory, series)
        if (recheck || controller.signal.aborted || !t.journey) return
        const decision = repairDecision(t, current)
        if (!decision) return
        if (decision.stop) {
          current.stopReason = decision.stop
          this.db.log(t.id, current.seq, decision.stop)
          this.commit(t)
          return
        }
        if (!decision.prompt) return
        const number = t.attempts.filter((previous) => !!previous.repair).length + 1
        this.db.log(t.id, current.seq, '独立检查未通过，带入失败证据进行第 ' + number + ' 次修复。')
        current = this.newRound(t, decision.prompt, false, number)
      }
    }
    const job: Activity = { controller, project: t.project, task: t, promise: Promise.resolve() }
    this.live.set(t.id, job)
    job.promise = perform()
      .catch((error) => {
        t.status = current.status = 'failed'
        current.end = Date.now()
        current.reason = errorText(error)
        this.commit(t)
      })
      .finally(() => {
        this.live.delete(t.id)
        this.notify(t.id)
      })
  }
  private sourceAttempt(task: Task, a: Attempt) {
    return (
      task.attempts
        .slice(0, a.seq)
        .reverse()
        .find((x) => x.contractHash && existsSync(join(x.dir, '工作流验收', 'task.json'))) || a
    )
  }
  private async work(
    t: Task,
    a: Attempt,
    signal: AbortSignal,
    recheck: boolean,
    memory: MemoryHit[],
    series: { first?: Snapshot },
  ) {
    const engine = { ...this.engine }
    const options = this.providers.options
    const ai = t.input.provider || 'codex'
    const provider = providers[ai]
    const log = (message: string) => {
      this.db.log(t.id, a.seq, redact(message).slice(0, 2200))
      this.notify(t.id)
    }
    const tool: RunTool = (spec) =>
      this.run({
        ...spec,
        signal,
        onPID: (pid) => {
          a.pid = pid
          this.db.saveTask(t)
        },
      })
    const status = (s: Task['status']) => {
      a.status = t.status = s
      this.commit(t)
    }
    let clientTool: import('../shared/client').ClientTool | undefined
    const askAI = async (message: string) => {
      if (ai === 'antigravity') {
        const prev = t.attempts.at(-2)
        const previous = prev?.provider === 'antigravity' ? prev.cliSession?.id : undefined
        if (previous) a.cliSession = { id: previous, protocol: prev?.cliSession?.protocol }
        const answer = await this.providers.perform(
          ai,
          t.input.mode,
          message,
          t.project.path,
          options,
          log,
          tool,
          signal,
          options.minutes * 60000,
          {
            previous,
            protocol: previous ? prev?.cliSession?.protocol : undefined,
            clientTool,
            permissionHome: this.permissionHome,
            confirm: (request, signal) => this.approvals.request(t.id, a.seq, request, signal),
            pid: (pid) => {
              a.pid = pid
              this.db.saveTask(t)
            },
            progress: (patch) => {
              a.cliSession = { ...a.cliSession, ...patch }
              this.commit(t)
            },
          },
        )
        this.providers.connections.antigravity.verifiedAt = Date.now()
        this.providers.connections.antigravity.error = undefined
        return answer
      }
      if (t.input.destination !== 'desktop')
        return this.providers.perform(
          ai,
          t.input.mode,
          message,
          t.project.path,
          options,
          log,
          tool,
          signal,
          undefined,
          undefined,
          t.journey
            ? (runId) => {
                a.clientRunId = runId
                this.commit(t)
              }
            : undefined,
        )
      if (!supportsDesktop(ai)) throw Error('当前 AI 未提供桌面会话入口。')
      const previous = t.attempts.slice(0, -1).findLast((x) => x.conversation?.id)?.conversation
      if (previous && previous.provider !== ai) throw Error('原对话不属于当前应用。')
      a.conversation = {
        provider: ai,
        id: previous?.id,
        workspace: previous?.workspace,
        delivery: 'connecting',
      }
      this.commit(t)
      const job: DesktopJob = {
        engine,
        cwd: t.project.path,
        title: (t.project.name + ' · ' + t.title).slice(0, 96),
        message,
        mode: t.input.mode,
        model: options.codexModel,
        autoOpen: t.input.autoOpenCodex,
        codexProtocol: this.codexProtocol,
        clientTool,
        confirm: (request, signal) => this.approvals.request(t.id, a.seq, request, signal),
        previous,
        timeout: options.minutes * 60000,
        signal,
        open: this.openApplication,
        launchDeepSeek: this.launchDeepSeek,
        log,
        run: this.run,
        progress: (patch) => {
          Object.assign(a.conversation!, patch)
          this.commit(t)
        },
        pid: (pid) => {
          a.pid = pid
          this.db.saveTask(t)
        },
      }
      const info = this.providers.connections[ai]
      try {
        const answer = await (ai === 'codex' ? runCodexDesktop(job) : runDeepSeekDesktop(job))
        info.desktopConnectedAt = Date.now()
        info.desktopIssue = undefined
        return answer
      } catch (error) {
        if (a.conversation.delivery === 'connecting') a.conversation.delivery = 'not-sent'
        if (!signal.aborted && !a.conversation.occupied && !a.conversation.sent) {
          info.desktopIssue = errorText(error)
          info.desktopConnectedAt = undefined
        }
        throw error
      }
    }
    let before: Snapshot | undefined
    let compared = false
    const compare = async () => {
      const after = await snapshot(t.project.path)
      if (before && !recheck) a.changes = changes(series.first || before, after)
      if (after.limited || before?.limited || after.skipped || before?.skipped) {
        a.checks.push({
          kind: 'snapshot',
          name: '改动范围',
          status: after.limited || before?.limited ? 'missing' : 'info',
          detail: '扫描达到上限或有链接、大文件、不可读文件，请结合版本管理复查。',
        })
      }
      compared = true
      return after
    }
    try {
      if (t.input.plain) {
        this.projects.verify(t.project)
        log('普通对话 · 只发送本轮原文')
        status('running')
        a.reply = await askAI(a.prompt)
        signal.throwIfAborted()
        if (!a.reply.trim()) throw Error('应用未返回有效回复。')
        if (a.conversation?.verified) this.providers.connections[ai].desktopAt = Date.now()
        save(join(a.dir, provider + ' 回复.md'), a.reply)
        if (a.conversation?.needsApproval) {
          a.status = t.status = 'blocked'
          a.reason = a.conversation.warning
        } else a.status = t.status = 'replied'
        return
      }
      log(recheck ? '复查现有结果，不调用 AI' : '核对资料指纹与项目范围')
      checkKnowledgeIntegrity(t)
      for (const k of t.knowledge || []) log('已加载项目知识 ' + k.title + ' 第' + k.rev + '版')
      this.projects.verify(t.project)
      for (const r of t.resources) {
        await this.lib.verify(r)
        signal.throwIfAborted()
        log('已选用 ' + r.name + ' ' + r.version)
      }
      if (!recheck) {
        if (
          t.input.clientRevision &&
          ((ai === 'codex' && t.input.destination === 'desktop') ||
            (ai === 'antigravity' &&
              t.input.mode === 'develop' &&
              this.providers.connections.antigravity.acp))
        ) {
          clientTool = this.clientTools?.(
            { projectId: t.project.id, role: t.input.role || 'frontend' },
            t.input.clientRevision,
          )
          if (!clientTool) throw Error('本任务的岗位资料授权已变化。请重新核对后新建任务，未发送需求。')
          a.clientTool = clientTool.name
          log('本轮附加已授权的工作台只读工具 · ' + roleLabel(t.input.role))
        }
        log('检索个人记忆与工程图谱')
        a.context = await this.knowledge.context(
          t.project,
          a.seq === 1 ? t.input.request : t.input.request + ' ' + a.prompt,
          memory,
          signal,
          t.input.mode,
        )
        log('已带入 ' + memory.length + ' 条记忆 · 图谱定位 ' + a.context.symbols.length + ' 个符号')
        for (const issue of a.context.warnings) log(issue)
        save(join(a.dir, '检索来源.json'), JSON.stringify(a.context, null, 2))
      }
      before = await snapshot(t.project.path, signal)
      signal.throwIfAborted()
      if (t.journey) {
        a.beforeHash = before.hash
        const prior = t.attempts.at(-2)
        const expected = prior ? prior.fingerprint : t.journey.baseline
        if (!expected) throw Error('上轮项目状态不明，请重新生成计划。')
        await assertBase(t.project, t.journey, before, expected)
        if (!series.first) series.first = before
        if (a.repair) log('自动修复 ' + a.repair + ' / ' + t.journey.limit + ' · 已核对输入版本和原检查条件')
      }
      const plan = await prepare(t, a, this.lib, engine.node, tool)
      const workflow =
        ai === 'antigravity' && t.input.mode === 'develop'
          ? [plan, projectHint(before)].filter(Boolean).join('\n\n')
          : plan
      if (t.journey?.manual && !recheck) {
        a.reply = '已选择仅检查本机工程，本轮没有调用 AI。'
        a.checks.push({
          kind: 'agent',
          name: '手动提交检查',
          status: 'pass',
          detail: '仅核对当前工程，未调用模型。',
        })
      } else if (!recheck) {
        signal.throwIfAborted()
        if (t.journey) {
          if (!this.providers.state.codex.ready) throw Error('Codex 未就绪，请检查登录状态。')
          for (const r of t.resources) {
            const now = this.db.resource(r.id)
            if (!now.enabled || now.digest !== r.digest) throw Error('所选资料发生变化，请重新生成计划。')
          }
          signal.throwIfAborted()
        }
        const instructions = buildPrompt(
          t,
          a,
          [workflow, renderReferences(a.context!, memory, true)].filter(Boolean).join('\n\n'),
        )
        save(
          join(a.dir, '执行提示词.md'),
          buildPrompt(
            t,
            a,
            [workflow, renderReferences(a.context!, memory, false)].filter(Boolean).join('\n\n'),
          ),
        )
        log(
          (t.input.mode === 'analyze' ? '只读分析' : '本地开发') +
            ' · ' +
            provider +
            ' ' +
            (a.model || '默认模型'),
        )
        status('running')
        const reply = await askAI(instructions).catch((e) => {
          if (e instanceof PermissionBlocked) {
            this.providers.connections[ai].error = undefined
          } else if (!signal.aborted && t.input.destination !== 'desktop') {
            this.providers.connections[ai].error = errorText(e)
            this.providers.connections[ai].verifiedAt = undefined
          }
          throw e
        })
        if (a.conversation?.verified) this.providers.connections[ai].desktopAt = Date.now()
        else {
          this.providers.connections[ai].error = undefined
          this.providers.connections[ai].verifiedAt = Date.now()
        }
        a.reply = reply.replace(/\s*ADW_(READY|BLOCKED)\s*$/, '')
        if (!a.reply.trim()) throw Error('缺少实际回复。')
        if (a.conversation?.needsApproval)
          a.checks.push({
            kind: 'agent',
            name: '工具授权',
            status: 'missing',
            detail: a.conversation.warning || '操作未获批准，请核对本轮结果。',
          })
        if (/(?:^|\n)\s*ADW_BLOCKED\s*$/.test(reply))
          a.checks.push({
            kind: 'agent',
            name: '执行者提出问题',
            status: 'missing',
            detail: '请阅读回复，补充信息后继续执行。',
          })
        if (a.reply) save(join(a.dir, provider + ' 回复.md'), a.reply)
        signal.throwIfAborted()
        a.checks.push({
          kind: 'agent',
          name: provider + ' 返回',
          status: 'pass',
          detail: '收到了本轮结束事件及答复。请继续核对实际改动和验收条件。',
        })
      } else {
        const prev = t.attempts.at(-2)!
        if (!prev.fingerprint || before.hash !== prev.fingerprint)
          throw Error('项目内容已经变化，请使用继续执行，让 AI 核实新版本。')
      }
      signal.throwIfAborted()
      status('checking')
      const after = await compare()
      if (t.journey) {
        a.fingerprint = after.hash
        try {
          protectChanges(
            t.journey,
            a.changes.map((c) => c.path),
            after,
          )
          for (const s of [t.journey.build, t.journey.test])
            if (s) checkScript(t.project, s.name, s.fingerprint)
        } catch (error) {
          a.checks.push({ kind: 'snapshot', name: '执行范围', status: 'fail', detail: errorText(error) })
        }
        if (missing(a.checks).length) {
          a.status = t.status = 'blocked'
          a.reason = a.checks.find((c) => c.status === 'fail' || c.status === 'missing')?.detail
          return
        }
      }
      if (
        t.input.mode === 'develop' &&
        a.changes.length &&
        this.knowledge.memory.prefs.autoGraph &&
        this.db.get<ProjectSetup>('projectSetup', t.project.id)
      ) {
        const graph = await this.knowledge.sync(t.project, signal)
        log('改动后同步图谱 · ' + graph.info)
        if (graph.state === 'error' || graph.state === 'missing')
          a.checks.push({ kind: 'snapshot', name: 'CodeGraph 同步', status: 'info', detail: graph.info })
      }
      log('本轮记录了 ' + a.changes.length + ' 个文件改动')
      const check = async (kind: Check['kind'], name: string, fn: () => Promise<Check>) => {
        signal.throwIfAborted()
        log('检查 ' + name)
        try {
          const c = await fn()
          a.checks.push(c)
          log(c.name + ' · ' + (c.status === 'pass' ? '通过' : '需要处理'))
        } catch (e) {
          a.checks.push({ kind, name, status: 'missing', detail: errorText(e) })
          log(name + ' · ' + errorText(e))
        }
        signal.throwIfAborted()
      }
      if (t.input.mode === 'analyze' && a.changes.length)
        a.checks.push({
          kind: 'snapshot',
          name: '只读范围',
          status: 'fail',
          detail: '本轮期间检测到文件变化，需要核对。',
        })
      if (formal(t)) await attachPlan(t, a, this.lib, engine.node, tool)
      const oldBuild = t.journey?.build ? await buildStamp(t) : undefined
      if (t.input.script)
        await check('script', '项目脚本', () => {
          checkScript(t.project, t.input.script, t.input.approval)
          if (
            !recheck &&
            a.changes.some((c) =>
              /(?:^|\/)(?:tests?|scripts?|__tests__)(?:\/|$)|(?:^|[.\-_])(?:checks?|tests?|spec|config)\.[cm]?[tj]sx?$/i.test(
                c.path,
              ),
            )
          )
            throw Error('本轮修改了测试或脚本文件。请先查看差异，确认可信后点“重新检查”。')
          return formal(t) ? automatic(t, a, this.lib, engine.node, tool) : runScript(t, a, engine.node, tool)
        })
      if (t.journey?.test && !missing(a.checks).length) {
        const test = t.journey.test
        await check('script', '项目测试', async () => {
          if ((await snapshot(t.project.path, signal)).hash !== after.hash)
            throw Error('构建期间的工程变化需复核。')
          return runScript(t, a, engine.node, tool, test)
        })
      }
      if (t.input.page || (t.journey && !missing(a.checks).length))
        await check('page', '网页检查', async () => {
          if (t.journey?.build) {
            const fresh = await buildStamp(t)
            if (!fresh || fresh === oldBuild) throw Error('本轮未生成新的 dist/index.html，不能使用旧预览。')
          }
          const c = await this.capture(t, a, signal)
          if (c.image) a.imageHash = imageDigest(a)
          return c
        })
      if (formal(t)) {
        assertReceipt(a)
        a.checks.push({
          kind: 'workflow',
          name: '前端工作流',
          status: 'info',
          detail: '已登记计划与实际变更。逐项人工复核后将写入外部证据并执行原包最终检查。',
        })
      }
      const current = await snapshot(t.project.path, signal)
      a.fingerprint = current.hash
      if (current.hash !== after.hash) {
        a.checks.push({
          kind: 'snapshot',
          name: '检查期间的工程变化',
          status: 'fail',
          detail: '版本已变化，请核对工程并重新执行。',
        })
        if (!recheck) a.changes = changes(before, current)
      }
      if (t.input.mode === 'develop' && !formal(t) && !t.input.page && !t.input.script)
        a.checks.push({
          kind: 'snapshot',
          name: '人工检查',
          status: 'info',
          detail: '未选择独立自动检查。请按需打开工程，逐项核实后再验收。',
        })
      a.checks.push(
        ...reuseChecks(
          t.input.requiredComponents,
          current,
          t.attempts.flatMap((v) => v.changes.map((c) => c.path)),
        ),
      )
      if (t.journey && !a.previewHash && !missing(a.checks).length)
        a.checks.push({
          kind: 'page',
          name: '预览版本',
          status: 'missing',
          detail: '没有获得本轮预览，请检查页面。',
        })
      if (t.journey && !t.journey.manual && !recheck && !a.changes.length && !t.journey.steps.length)
        a.checks.push({
          kind: 'snapshot',
          name: '开发结果待确认',
          status: 'missing',
          detail: '没有检测到源码变更或业务交互证据，请补充需求或改用仅检查现有工程。',
        })
      const problems = missing(a.checks)
      a.status = t.status = problems.length ? 'blocked' : 'review'
      if (problems.includes('工具授权')) a.reason = a.conversation?.warning
      else if (problems.length)
        a.reason = problems.includes('执行者提出问题')
          ? '需要补充信息，请查看回复后继续对话。'
          : '请核对 ' + problems.join('、')
    } catch (error) {
      if (before && !compared)
        try {
          const stopped = await compare()
          if (t.journey && before?.hash === a.beforeHash) {
            protectChanges(
              t.journey,
              a.changes.map((c) => c.path),
              stopped,
            )
            if (a.beforeHash === (t.attempts.at(-2)?.fingerprint || t.journey.baseline))
              a.fingerprint = stopped.hash
          }
        } catch {
          log('无法完成文件比对，请手动核实项目。')
        }
      const needsPermission = error instanceof PermissionBlocked && !signal.aborted
      if (needsPermission) {
        a.reply = error.reply.replace(/\s*ADW_(READY|BLOCKED)\s*$/, '')
        if (a.reply) save(join(a.dir, provider + ' 回复.md'), a.reply)
        a.checks.push({ kind: 'agent', name: '工具授权', status: 'missing', detail: error.message })
      }
      t.status = a.status = signal.aborted
        ? 'paused'
        : a.conversation?.occupied || needsPermission
          ? 'blocked'
          : 'failed'
      a.reason = signal.aborted
        ? a.conversation?.id
          ? '已请求停止本轮。请先在原对话确认当前进度。'
          : '已中断本轮并保留文件与记录。继续时将重新核对现场。'
        : errorText(error)
    } finally {
      a.end = Date.now()
      log(a.reason || (t.input.plain ? '本轮对话已回复' : '本轮执行结束，等待人工复核'))
      try {
        if (a.cliSession?.id) save(join(a.dir, '反重力会话.json'), JSON.stringify(a.cliSession, null, 2))
        if (a.conversation) save(join(a.dir, '应用对话.json'), JSON.stringify(a.conversation, null, 2))
        if (!t.input.plain)
          save(
            join(a.dir, '改动清单.md'),
            '# 文件变化\n\n' +
              a.changes
                .map((c) => '## ' + c.type + ' ' + c.path + '\n\n' + (c.patch || '请到项目中查看。'))
                .join('\n\n'),
          )
        if (!t.input.plain)
          save(
            join(a.dir, '验收结果.json'),
            JSON.stringify(
              {
                status: a.status,
                reason: a.reason,
                checks: a.checks,
                projectHash: a.fingerprint,
                ...(t.journey
                  ? { repair: a.repair || 0, previewHash: a.previewHash, clientRunId: a.clientRunId }
                  : {}),
                deployment: false,
              },
              null,
              2,
            ),
          )
        writeLog(a.dir, this.db, t.id, a.seq)
      } catch (error) {
        a.reason = '记录写入失败。' + errorText(error)
        t.status = a.status = 'blocked'
      }
      this.commit(t)
    }
  }
  async requireAccepted(id: string) {
    if (this.db.task(id).group) throw Error('跨工程结果请使用协作交付清单，不支持单个站点直接发布。')
    const result = await this.verify(id)
    if (this.db.task(id).status !== 'accepted') throw Error(result || '任务未通过验收。')
  }
  async verify(id: string, decision?: { accept: boolean; note: string }) {
    const t = this.db.task(id)
    const a = t.attempts.at(-1)!
    if (t.group || t.room) throw Error('请在协作记录中核实对应版本。')
    if (!a) throw Error('请先发起本地复核。')
    if (active(t.status)) throw Error('请等待任务结束。')
    if (decision && t.status !== 'review') throw Error('此任务不在待复核状态。')
    this.guard(t.project, id)
    this.inspecting.add(id)
    try {
      let issue = ''
      try {
        checkKnowledgeIntegrity(t)
        this.team.validate(t.input, t.id)
        for (const r of t.resources) await this.lib.verify(r)
        const verified = await snapshot(t.project.path)
        if (!a.fingerprint || a.fingerprint !== verified.hash) issue = '当前工作目录与上次检查结果不一致。'
        if (t.input.requiredComponents?.length) {
          const evidence = reuseChecks(
            validateRequirements(t.input.requiredComponents, t.resources),
            verified,
            t.attempts.flatMap((v) => v.changes.map((c) => c.path)),
          )
          if (missing(evidence).length) issue = '未能复核指定组件的代码引用。'
        }
        if (a.imageHash && a.imageHash !== imageDigest(a)) issue = '截图与上次检查不一致。'
        if (t.journey) {
          if (!a.previewHash || a.previewHash !== (await viewFiles(t)).hash)
            issue = '预览文件已变化，请重新检查。'
          for (const s of [t.journey.build, t.journey.test])
            if (s) checkScript(t.project, s.name, s.fingerprint)
        }
        if (formal(t)) assertReceipt(a)
        if (formal(t) && a.reviewed) {
          const check = await verifyWorkflow(
            t,
            this.sourceAttempt(t, a),
            this.lib,
            this.engine.node,
            this.run,
          )
          if (check.status !== 'pass') issue = check.detail
        }
      } catch (error) {
        issue = errorText(error)
      }
      if (issue && ['review', 'accepted'].includes(t.status)) {
        t.status = 'blocked'
        t.verdict = undefined
        a.reason = issue
        a.checks.push({ kind: 'snapshot', name: '版本复核', status: 'missing', detail: issue })
        this.commit(t)
      }
      if (decision) {
        if (issue || missing(a.checks).length) throw Error(issue || '仍有检查未通过。')
        if (decision.accept && t.journey && !a.previewedAt) throw Error('请先打开本轮预览，确认实际效果。')
        const note = field(decision.note, 1400, '人工复核说明')
        if (redact(note) !== note) throw Error('请勿在备注中输入凭据。')
        if (decision.accept && formal(t)) {
          try {
            await finishWithReview(t, a, note, this.lib, this.engine.node, this.run)
            if ((await snapshot(t.project.path)).hash !== a.fingerprint) throw Error('复核期间工程已变化。')
          } catch (error) {
            t.status = 'blocked'
            a.reason = errorText(error)
            a.checks.push({ kind: 'workflow', status: 'missing', name: '工作流复核', detail: a.reason })
            this.commit(t)
            throw error
          }
        }
        t.status = decision.accept ? 'accepted' : 'rejected'
        t.verdict = { time: Date.now(), note, type: t.status }
        const message = statuses[t.status] + ' · ' + note
        a.status = t.status
        t.history.push({ time: Date.now(), message })
        appendFileSync(
          join(t.dir, '人工复核.md'),
          '\n## 第 ' +
            a.seq +
            ' 轮 · ' +
            new Date().toLocaleString('zh-CN') +
            '\n\n' +
            message +
            '\n' +
            (decision.accept ? t.input.acceptance.map((x) => '- [x] ' + x).join('\n') + '\n' : '') +
            a.checks
              .filter((c) => c.kind === 'reuse')
              .map((c) => '- ' + c.name + ' · ' + c.detail)
              .join('\n') +
            '\n',
        )
        this.commit(t)
      }
      return issue || '当前工程与记录一致。'
    } finally {
      this.inspecting.delete(id)
    }
  }
}
