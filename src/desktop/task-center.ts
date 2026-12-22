import { validateRequirements, reuseChecks } from './reuse'
import { validateInput } from './checks'
import type { OrcaTask } from '../shared/orca'
import { verifyLinks } from '../shared/assets'
import { randomUUID } from 'node:crypto'
import { readDeepSeekHistory } from './deepseek-desktop'
import { noteClientMessages } from './follow'
import { join } from 'node:path'
import { active, type Attempt, type Commands, type Project, type Task } from '../shared/model'
import { getCodexEntry, listCodex, readCodexHistory } from './codex-history'
import { field, redact, ensure, safeChild, save, within } from './files'
import { running } from './processes'
import { changes, snapshot, type Snapshot } from './snapshot'
import type { Runner } from './runner'
import { providers, type Provider } from '../shared/workspace'

type Baseline = { files: [string, string][]; limited: boolean; skipped: number; hash: string }

export class TaskCenter {
  constructor(
    private runner: Runner,
    private notify: (id: string) => void,
  ) {}
  private get db() {
    return this.runner.db
  }

  private idle(task: Task) {
    const r = this.runner
    if (
      active(task.status) ||
      r.live.has(task.id) ||
      r.inspecting.has(task.id) ||
      r.approvals.list().some((a) => a.taskId === task.id) ||
      running(task.attempts.at(-1)?.pid) ||
      [...r.other].some((p) => within(p.path, task.project.path) || within(task.project.path, p.path))
    )
      throw Error('任务还在执行或核对中，请先暂停或等待结束。')
  }
  // Deleting changes visibility only. Keep evidence and collaboration bindings intact.
  trashTask(id: string) {
    const task = this.db.task(id)
    this.idle(task)
    this.db.set('trash', id, { deletedAt: Date.now() })
    this.notify('')
  }
  restoreTask(id: string) {
    if (!this.db.get('trash', id) || !this.db.get('task', id)) throw Error('回收站没有这条任务。')
    this.db.remove('trash', id)
    this.notify('')
  }
  private project(id: string) {
    const p = this.db.project(id)
    this.runner.projects.verify(p)
    return p
  }
  codexList(projectId: string) {
    return listCodex(this.runner.engine, this.project(projectId).path)
  }
  private reads = new Map<string, ReturnType<typeof readCodexHistory>>()
  codexHistory(id: string, seq: number, provider: 'codex' | 'deepseek' = 'codex') {
    const t = this.db.task(id)
    this.runner.projects.verify(t.project)
    if (active(t.status) || this.runner.live.has(t.id) || running(t.attempts.at(-1)?.pid))
      throw Error('正在接收本轮回复，请稍后刷新。')
    const c = t.attempts.find((a) => a.seq === seq)?.conversation
    const threadId = (provider === 'codex' && t.tracking?.threadId) || (c?.provider === provider && c.id)
    if (!threadId || this.db.project(t.project.id).path !== t.project.path)
      throw Error('没有关联所选客户端的当前项目对话。')
    const key = t.id + '-' + provider + '-' + threadId + '-' + seq
    const existing = this.reads.get(key)
    if (existing) return existing
    if (this.reads.size >= 3) throw Error('正在读取其他对话，请稍后刷新。')
    const read = (
      provider === 'codex'
        ? readCodexHistory(this.runner.engine, t.project.path, threadId)
        : readDeepSeekHistory(t.project.path, c!)
    )
      .then((data) => {
        const current = this.db.task(id)
        if (
          data.id !== threadId ||
          current.updated !== t.updated ||
          active(current.status) ||
          this.db.project(current.project.id).path !== t.project.path
        )
          throw Error('会话已变化，请重新打开任务。')
        this.runner.projects.verify(current.project)
        noteClientMessages(this.db, current, seq, data)
        this.notify('follow')
        return data
      })
      .finally(() => this.reads.delete(key))
    this.reads.set(key, read)
    return read
  }

  private source(id: string, p: Project) {
    const origin = this.db.task(id)
    if (
      origin.project.id !== p.id ||
      origin.project.path !== p.path ||
      origin.tracking ||
      origin.attempts.some((a) => a.conversation?.id)
    )
      throw Error('原任务的项目或对话已变化，请重新核对。')
    this.idle(origin)
    return origin
  }
  newCodexTask({ originId, request, mode }: Commands['newCodexTask'][0]) {
    const project = this.project(this.db.task(originId).project.id)
    const origin = this.source(originId, project)
    const child = this.db.summaries().find((s) => s.originId === originId)
    if (child) return child.id
    // A new, explicit send. Do not silently replay scripts, project notes, personal memory or the previous log.
    return this.runner.start(
      {
        projectId: project.id,
        provider: 'codex',
        destination: 'desktop',
        autoOpenCodex: true,
        request,
        plain: mode === 'analyze',
        mode,
        role: origin.input.role,
        resourceIds: [],
        acceptance: [],
      },
      origin.id,
    )
  }
  async trackCodex({ projectId, threadId, originId }: Commands['trackCodex'][0]) {
    const p = this.project(projectId)
    if (originId) this.source(originId, p)
    const entry = await getCodexEntry(this.runner.engine, p.path, threadId)
    const owner = this.db.forThread(entry.id)
    if (owner) {
      if (this.db.get('trash', owner)) throw Error('这条对话的任务已删除，请先到回收站恢复。')
      if (this.db.task(owner).project.path !== p.path) throw Error('对话已经关联至其他项目。')
      return owner
    }
    if (originId) this.source(originId, p)
    return this.capture(p, entry, 'codex', originId)
  }
  async trackProject(
    { projectId, provider, title, originId, plan }: Commands['trackProject'][0],
    orcaTask?: OrcaTask,
  ) {
    const p = this.project(projectId)
    if (typeof provider !== 'string' || !Object.hasOwn(providers, provider))
      throw Error('请选择实际开发客户端。')
    const name = field(title, 100, '跟进标题')
    if (redact(name) !== name || /[\r\n]/.test(name)) throw Error('标题应为不含凭据的单行文字。')
    let threadId: string | undefined
    if (originId) {
      const origin = this.db.task(originId)
      this.idle(origin)
      if (
        origin.project.id !== p.id ||
        origin.project.path !== p.path ||
        origin.tracking ||
        provider !== origin.input.provider
      )
        throw Error('项目或客户端与原任务不一致。')
      const existing = [...this.db.summaries(), ...this.db.summaries(true)].find(
        (t) => t.tracked && t.originId === originId,
      )
      if (existing) {
        if (existing.deletedAt) throw Error('本地跟进已在回收站，请先恢复。')
        return existing.id
      }
      const receipt = origin.attempts.at(-1)?.conversation
      if (receipt?.provider === 'codex' && receipt.sent) threadId = receipt.id
    }
    return this.capture(p, { title: name, id: threadId }, provider, originId, plan, orcaTask)
  }
  private capture(
    p: Project,
    entry: { title: string; id?: string },
    provider: Provider,
    originId?: string,
    plan?: Commands['trackProject'][0]['plan'],
    orcaTask?: OrcaTask,
  ) {
    return this.runner.exclusive(p, async () => {
      // Record only digests for later comparison, never the original source or transcript.
      if (orcaTask) {
        if (!p.orca || (orcaTask.treeKey && orcaTask.treeKey !== p.orca.tree))
          throw Error('Orca 工作树不匹配。')
        const prior = [...this.db.summaries(), ...this.db.summaries(true)].find(
          (x) => x.orcaKey === orcaTask.key,
        )
        if (prior) {
          if (prior.deletedAt) throw Error('此任务已在回收站，请先恢复。')
          if (prior.projectId !== p.id) throw Error('此编排任务已关联其他项目。')
          return prior.id
        }
      }
      const input = plan
        ? validateInput(p, {
            projectId: p.id,
            provider,
            mode: 'develop',
            role: plan.role,
            request: plan.request || entry.title,
            resourceIds: plan.resourceIds,
            acceptance: plan.acceptance.length ? plan.acceptance : [entry.title],
            requiredComponents: plan.requiredComponents,
          })
        : null
      if (input?.plain) throw Error('请填写具体的跟进任务。')
      const resources = (input?.resourceIds || []).map((id) => this.db.resource(id))
      if (resources.filter((r) => r.kind === 'workflow').length > 1) throw Error('最多选用一个工作流。')
      verifyLinks(resources)
      if (input) input.requiredComponents = validateRequirements(input.requiredComponents, resources)
      for (const item of resources) {
        if (!item.enabled) throw Error('含已停用的资料。')
        await this.runner.lib.verify(item)
      }
      const before = await snapshot(p.path)
      this.runner.projects.verify(p)
      if (originId) this.db.task(originId)
      const id = randomUUID(),
        time = Date.now()
      const dir = this.runner.taskFolder(p, id, entry.title)
      const task: Task = {
        id,
        title: entry.title,
        project: p,
        status: 'tracking',
        created: time,
        updated: time,
        dir,
        tracking: { threadId: entry.id, orcaTask },
        ...(originId ? { originId } : {}),
        input: input ?? {
          projectId: p.id,
          provider,
          mode: 'develop',
          role: p.role,
          request: entry.title,
          acceptance: [],
          resourceIds: [],
        },
        attempts: [],
        resources,
        history: [],
      }
      const baseline: Baseline = {
        ...before,
        files: Array.from(before.files, ([name, value]) => [name, value.hash]),
      }
      save(
        join(dir, '本地跟进.md'),
        '# ' +
          entry.title +
          '\n\n' +
          p.path +
          '\n\n' +
          providers[provider] +
          (entry.id ? '\n\ncodex://threads/' + entry.id : '') +
          '\n\n从记录时的项目版本开始比对，未导入历史执行或验收结果。' +
          (orcaTask ? '\n\nOrca · ' + orcaTask.run + ' / ' + orcaTask.id : '') +
          (input
            ? '\n\n## 需求\n\n' +
              input.request +
              '\n\n## 计划选用的资料\n\n' +
              resources.map((r) => '- ' + r.name + ' ' + r.version + ' · ' + r.entry).join('\n') +
              '\n\n## 验收要求\n\n' +
              [
                ...input.acceptance,
                ...(input.requiredComponents || []).map((c) => '必用 ' + c.component + ' · ' + c.module),
              ]
                .map((x) => '- ' + x)
                .join('\n')
            : ''),
      )
      this.db.set('trackingBaseline', id, baseline)
      try {
        this.db.saveTask(task)
      } catch (e) {
        this.db.remove('trackingBaseline', id)
        throw e
      }
      this.notify(id)
      return id
    })
  }
  async reviewLocal(id: string, acceptance: string[]) {
    const task = this.db.task(id)
    if (!task.tracking) throw Error('工作台执行的任务请走原有检查流程。')
    this.idle(task)
    if (!Array.isArray(acceptance) || !acceptance.length || acceptance.length > 30)
      throw Error('请填写 1 至 30 条验收条件。')
    const criteria = acceptance.map((v) => field(v, 1000, '验收条件'))
    if (criteria.some((v) => redact(v) !== v)) throw Error('请勿将凭据写入验收条件。')
    const baseline = this.db.get<Baseline>('trackingBaseline', id)
    if (!baseline) throw Error('缺少关联时的版本记录，无法比对。')
    return this.runner.exclusive(task.project, async () => {
      const start = Date.now(),
        seq = task.attempts.length + 1
      const now = await snapshot(task.project.path)
      this.runner.projects.verify(task.project)
      const first: Snapshot = {
        ...baseline,
        files: new Map(baseline.files.map(([name, hash]) => [name, { hash }])),
      }
      const changed = changes(first, now).map(({ path, type }) => ({ path, type }))
      const dir = ensure(safeChild(task.dir, '第' + String(seq).padStart(2, '0') + '次本地复核'))
      const reuse = reuseChecks(
        task.input.requiredComponents,
        now,
        changed.map((c) => c.path),
      )
      const missing = reuse.filter((c) => c.status !== 'pass')
      const limited = now.limited || baseline.limited
      const detail =
        '只比较关联以来的项目文件。包含其他来源的改动，未执行自动测试。' +
        (now.skipped || baseline.skipped ? ' 部分大文件、链接或不可读文件未逐字比对。' : '')
      const a: Attempt = {
        seq,
        dir,
        start,
        end: Date.now(),
        provider: task.input.provider,
        status: limited || missing.length ? 'blocked' : 'review',
        prompt: '本地版本复核',
        reply: '',
        fingerprint: now.hash,
        changes: changed,
        checks: [
          { kind: 'snapshot', name: '本地版本', status: limited ? 'missing' : 'info', detail },
          ...reuse,
        ],
        reason: limited
          ? '扫描达到上限，无法完整核对版本。'
          : missing.length
            ? '请补齐 ' + missing.map((c) => c.name).join('、')
            : undefined,
      }
      save(
        join(dir, '本地复核.json'),
        JSON.stringify(
          { time: a.end, criteria, version: now.hash, changes: changed, detail, limited, reuse },
          null,
          2,
        ),
      )
      task.attempts.push(a)
      task.input.acceptance = criteria
      task.status = a.status
      task.verdict = undefined
      task.history.push({ time: Date.now(), message: '第 ' + seq + ' 次本地复核 · ' + criteria.join('、') })
      this.db.saveTask(task)
      this.notify(task.id)
    })
  }
}
