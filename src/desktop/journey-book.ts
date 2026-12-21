import type { Runner } from './runner'
import type { Input, Project } from '../shared/model'
import type { JourneyDraft, JourneySelection } from '../shared/journey'
import { assertBase, confirmJourney, inspectJourney, planningPrompt, proposalOf } from './journey'
import { snapshot } from './snapshot'
import { digest } from './files'
import { viewFiles } from './journey-preview'

type Pending = {
  project: Project
  data: Input
  draft: JourneyDraft
  expires: number
  binding: string
  controller?: AbortController
  starting?: boolean
}

export class JourneyBook {
  private plans = new Map<string, Pending>()
  constructor(private runner: Runner) {}
  private binding(data: Input) {
    const material = data.resourceIds.map((id) => {
      const r = this.runner.db.resource(id)
      if (!r.enabled) throw Error('所选资料已停用，请更新选择。')
      return { id, version: r.version, digest: r.digest }
    })
    const notes = this.runner.team.selected(this.runner.db.project(data.projectId), data.knowledgeIds)
    return digest(
      JSON.stringify([material, notes, this.runner.providers.options.codexModel, this.runner.engine.codex]),
    )
  }
  async prepare(data: Input) {
    const p = this.runner.db.project(data.projectId)
    const input = {
      ...data,
      destination: 'managed' as const,
      clientRevision: undefined,
      plain: false,
      autoOpenCodex: false,
      recall: undefined,
    }
    const labels = input.resourceIds.map((id) => {
      const r = this.runner.db.resource(id)
      return r.name + ' ' + r.version
    })
    const binding = this.binding(input)
    const draft = await this.runner.exclusive(p, () => inspectJourney(p, input, labels))
    for (const [key, row] of this.plans)
      if (!row.controller && row.expires < Date.now()) this.plans.delete(key)
    if (this.plans.size >= 16) throw Error('待确认的计划过多，请关闭后重试。')
    this.plans.set(draft.token, {
      project: p,
      data: input,
      draft,
      binding,
      expires: Date.now() + 15 * 60 * 1000,
    })
    return draft
  }
  private pending(token: string) {
    const row = this.plans.get(token)
    if (!row || row.expires < Date.now()) throw Error('计划已过期或已经执行。请重新生成计划或查看任务列表。')
    if (row.controller || row.starting) throw Error('正在处理这条需求，请勿重复提交。')
    if (row.binding !== this.binding(row.data)) throw Error('资料、知识或执行器已变化，请重新生成计划。')
    return row
  }
  discard(token: string) {
    const row = this.plans.get(token)
    row?.controller?.abort()
    if (!row?.starting) this.plans.delete(token)
  }
  close() {
    for (const key of this.plans.keys()) this.discard(key)
  }
  async suggest(token: string) {
    const row = this.pending(token)
    const r = this.runner
    if (!r.providers.state.codex.ready) throw Error('请先登录本机 Codex，或手动填写。')
    const controller = new AbortController()
    row.controller = controller
    try {
      return await r.exclusive(row.project, async () => {
        const signal = controller.signal
        if ((await snapshot(row.project.path, signal)).hash !== row.draft.baseline)
          throw Error('工程已变化，请重新生成计划。')
        const result = await r.providers.perform(
          'codex',
          'analyze',
          planningPrompt(row.draft),
          row.project.path,
          r.providers.options,
          () => {},
          (spec) => r.executePlanning(spec, signal),
          signal,
          150000,
        )
        signal.throwIfAborted()
        if ((await snapshot(row.project.path, signal)).hash !== row.draft.baseline)
          throw Error('分析期间工程已变化，请重新生成计划。')
        return proposalOf(result)
      })
    } finally {
      row.controller = undefined
    }
  }
  async start(choice: JourneySelection) {
    const row = this.pending(choice.token)
    row.starting = true
    try {
      const { plan, acceptance } = confirmJourney(row.draft, row.project, choice)
      await this.runner.exclusive(row.project, async () => {
        await assertBase(row.project, plan, await snapshot(row.project.path), plan.baseline)
        if (this.binding(row.data) !== row.binding) throw Error('资料已变化，请重新生成计划。')
      })
      if (!this.plans.has(choice.token)) throw Error('计划已取消。')
      const id = this.runner.start(
        {
          ...row.data,
          acceptance,
          recall: plan.manual ? undefined : choice.recall,
          script: plan.build?.name,
          approval: plan.build?.fingerprint,
          page: undefined,
        },
        undefined,
        plan,
      )
      this.plans.delete(choice.token)
      return id
    } finally {
      row.starting = false
    }
  }
  async preview(
    id: string,
    open: (p: Project, bundle: Awaited<ReturnType<typeof viewFiles>>) => Promise<void>,
  ) {
    const t = this.runner.db.task(id)
    const a = t.attempts.at(-1)
    if (
      !t.journey ||
      !a?.previewHash ||
      !a.fingerprint ||
      !['review', 'accepted', 'blocked', 'rejected'].includes(t.status)
    )
      throw Error('当前版本还没有可操作的预览。')
    await this.runner.exclusive(t.project, async () => {
      const bundle = await viewFiles(t)
      if (bundle.hash !== a.previewHash || (await snapshot(t.project.path)).hash !== a.fingerprint)
        throw Error('工程或预览文件已变化，请重新检查。')
      await open(t.project, bundle)
      const current = this.runner.db.task(id)
      const last = current.attempts.at(-1)
      if (last && last.seq === a.seq && last.previewHash === a.previewHash) {
        last.previewedAt = Date.now()
        this.runner.db.saveTask(current)
      }
    })
  }
}
