import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { formal, assertReceipt, finishWithReview, verifyWorkflow } from './instructions'
import type { ToolResult } from '../shared/station'
import { active, type Task, type Project, type Input } from '../shared/model'
import type { GroupChoice, GroupLink, GroupDraft, RoomCommands } from '../shared/coordination'
import type { Runner } from './runner'
import { digest, save, safeChild, noLink, errorText } from './files'
import { running } from './processes'
import { checkScript, imageDigest } from './checks'
import { parseScenario } from './journey'
import { viewFiles } from './journey-preview'
import { Meetings, plain, newAnswer, answerWith, prepareAttempt, createParent } from './meetings'
import {
  assertLocalWriter,
  checkGroup,
  validateGroup,
  verifyPlanAssets,
  versions,
  makeDraft,
  newStages,
  pinProject,
  toJourney,
  forRole,
} from './group-plan'
import { runGroup, frontTask, type RunScope, type BoardPage } from './group-run'
import { startLocalService, type Bridge } from './local-service'

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
export class Portfolio {
  readonly meetings: Meetings
  private advising = new Map<string, AbortController>()
  private pending = new Set<string>()
  constructor(
    readonly r: Runner,
    private notify: (id: string) => void,
    private page: BoardPage,
  ) {
    this.meetings = new Meetings(r, notify)
  }
  link(data: GroupLink) {
    const { link } = checkGroup(this.r, data)
    this.r.db.set('business', data.projectId, link)
    this.notify('')
    return link
  }
  private groupOf(id: string) {
    const link = this.r.db.get<GroupLink>('business', id)
    if (!link) throw Error('先在项目详情关联后端工程。')
    return checkGroup(this.r, link)
  }
  async plan(data: Input) {
    const { front, back, link } = this.groupOf(data.projectId)
    for (const item of this.r.db.list<GroupDraft>('groupDraft')) {
      if (item.expires < Date.now() && !this.advising.has(item.token))
        this.r.db.remove('groupDraft', item.token)
    }
    const d = await this.r.locked([front, back], () => makeDraft(this.r, link, data))
    this.r.db.set('groupDraft', d.token, d)
    return d
  }
  discard(token: string) {
    this.advising.get(token)?.abort()
    if (!this.pending.has(token)) this.r.db.remove('groupDraft', token)
  }
  private draft(token: string) {
    const d = this.r.db.get<GroupDraft>('groupDraft', token)
    if (!d || d.expires < Date.now()) throw Error('计划已提交、取消或过期，请核对任务。')
    if (!same(this.groupOf(d.projectId).link, d.group)) throw Error('关联工程已变化，请重新生成计划。')
    if (this.pending.has(token) || this.advising.has(token)) throw Error('计划正在处理，避免重复提交。')
    return d
  }
  async advice(token: string) {
    const d = this.draft(token)
    const ctrl = new AbortController()
    this.advising.set(token, ctrl)
    const a = newAnswer(this.r, 'codex', 'product', d.request, ['需求、项目入口名称、产品与设计规范'])
    try {
      a.projectId = d.projectId
      await verifyPlanAssets(this.r, d)
      const roles = await Promise.all([forRole(this.r, d, 'product'), forRole(this.r, d, 'ui')])
      const result = await answerWith(
        this.r,
        a,
        [
          '仅输出一个 JSON 对象。以产品负责人和设计交接的视角列出可验收结果。不要发明客户字段。contract 为双方接口及错误约定，ui 为页面和组件使用约定。不要把设计建议当成完成的设计稿。未知重要条件集中放 question。',
          '格式 {"criteria":["条件"],"contract":"约定","ui":"布局与交互","steps":"看到 表格","question":""}。steps 使用换行分隔，最多 12 步。只用实际文案，无法判断时留空。每行只能是 点击 名称、选择 名称 = 值、填写 名称 = 值、看到 文字、看不到 文字，必须以断言结束。',
          JSON.stringify({
            request: d.request,
            stack: [d.front.stack, d.back.stack],
            entries: d.evidence,
            roles,
          }),
        ].join('\n'),
        ctrl.signal,
        () => this.meetings.record(a),
        undefined,
        180000,
      )
      const x = JSON.parse(
        result
          .trim()
          .replace(/^```(?:json)?\s*/i, '')
          .replace(/\s*```$/, ''),
      ) as Record<string, unknown>
      const steps = plain(x.steps ?? '', 2000, '建议操作', true)
      parseScenario(steps)
      if (!Array.isArray(x.criteria) || !x.criteria.length) throw Error('缺少验收条件，请手动补充。')
      return {
        contract: plain(x.contract, 2600, '接口约定'),
        ui: plain(x.ui, 1900, '设计约定'),
        question: plain(x.question ?? '', 360, '业务问题', true),
        steps,
        criteria: x.criteria.slice(0, 18).map((t) => plain(t, 480, '验收条件')),
      }
    } finally {
      this.advising.delete(token)
    }
  }
  async start(selection: GroupChoice) {
    const r = this.r
    const token = selection.token
    const existing = r.db.get<Task>('task', token)
    if (existing?.group?.plan.token === token) return r.db.task(token).id
    const d = this.draft(token)
    this.pending.add(token)
    try {
      const { front, back } = checkGroup(r, d.group)
      const c = validateGroup(r, d, selection)
      const materials = await r.locked([front, back], async () => {
        const pair = await versions(front, back)
        if (pair.frontend.hash !== d.frontHash || pair.backend.hash !== d.backHash)
          throw Error('计划生成后工程已变化，请重新确认。')
        return verifyPlanAssets(r, d)
      })
      if (!c.manual) assertLocalWriter(r, d.group)
      if (d.input.ticketId) r.team.validate({ ...d.input, acceptance: c.criteria })
      if (!same(this.groupOf(d.projectId).link, d.group)) throw Error('工程关联已被替换，请重新确认。')
      const options = {
        ...d.input,
        request: d.request,
        acceptance: c.criteria,
        provider: c.writers.frontend,
        role: d.input.role,
        script: undefined,
        approval: undefined,
        resourceIds: materials.map((m) => m.id),
      }
      const task = createParent(r, front, options, materials, token)
      task.originId = d.sourceTask
      task.knowledge = r.team.selected(front, d.input.knowledgeIds)
      task.group = {
        plan: d,
        choice: c,
        phases: newStages(),
        calls: [],
        issues: [],
        traces: [],
        evidence: [],
        repairs: 0,
        failKeys: [],
        version: 1,
        started: Date.now(),
      }
      task.group.frontHash = d.frontHash
      task.group.backHash = d.backHash
      this.documents(task)
      if (d.sourceTask) task.history.push({ time: Date.now(), message: '采纳自同项目讨论 ' + d.sourceTask })
      this.startRun(task, back, c.manual ? 'verify' : 'both', d.request)
      r.db.remove('groupDraft', token)
      return task.id
    } finally {
      this.pending.delete(token)
    }
  }
  private documents(t: Task) {
    const g = t.group!,
      c = g.choice
    const write = (name: string, body: string) => save(join(t.dir, name), body)
    write(
      '01 需求与验收.md',
      ['# ' + t.title, g.plan.request, ...c.criteria.map((x) => '- ' + x)].join('\n\n'),
    )
    write(
      '02 接口与设计约定.md',
      [
        '# 接口',
        c.contract,
        '# 设计交接',
        c.ui,
        '# 检查步骤',
        c.steps,
        '# 已选资料',
        ...g.plan.assets.map((x) => '- ' + x.role + ' / ' + x.name + ' ' + x.version),
      ].join('\n\n'),
    )
    write(
      '03 执行计划.json',
      JSON.stringify(
        {
          group: g.plan.group,
          choice: c,
          baseline: [g.plan.frontHash, g.plan.backHash],
          assets: g.plan.assets,
        },
        null,
        2,
      ),
    )
    g.entryFiles = ['01 需求与验收.md', '02 接口与设计约定.md', '03 执行计划.json'].map((name) => ({
      name,
      hash: digest(readFileSync(safeChild(t.dir, name))),
    }))
  }
  private startRun(t: Task, b: Project, scope: RunScope, message: string) {
    const g = t.group!
    const a = prepareAttempt(t, message)
    g.waitFor = undefined
    if (g.choice.manual && scope !== 'verify') throw Error('仅联调计划不能发起模型操作。')
    this.r.reserve(t, [b], async (signal) => {
      await runGroup(this.r, this.meetings, t, a, scope, signal, this.page)
    })
  }
  get(id: string, version?: number) {
    const t = this.r.db.task(id)
    if (
      !t.group ||
      active(t.status) ||
      this.r.live.has(id) ||
      (version !== undefined && version !== t.group.version)
    )
      throw Error('当前任务运行中或版本已变化，请刷新。')
    const { front, back } = checkGroup(this.r, t.group.plan.group)
    if (!same(this.groupOf(t.project.id).link, t.group.plan.group))
      throw Error('项目关联变化，请重新拟定计划。')
    return { t, g: t.group, front, back, a: t.attempts.at(-1)! }
  }
  private verifyEntries(t: Task) {
    for (const entry of t.group!.entryFiles || []) {
      const file = safeChild(t.dir, entry.name)
      if (noLink(file).size > 300000 || digest(readFileSync(file)) !== entry.hash)
        throw Error('原始交接条件已变化。')
    }
  }
  private deviceVerified(t: Task) {
    const item = this.r.db
      .list<ToolResult>('station')
      .find(
        (row) =>
          row.task === t.id &&
          row.kind === 'ue' &&
          row.state === 'verified' &&
          row.device &&
          row.device.items.length === 10 &&
          row.device.items.every((i) => i.result === 'pass' && !!i.note) &&
          row.device.time >= t.attempts.at(-1)!.start &&
          !!row.scene &&
          !row.scene.simulated &&
          row.scene.time >= t.attempts.at(-1)!.start &&
          row.device.time >= row.scene.time,
      )
    if (!item?.device || !item.file || !item.hash)
      throw Error('此需求需要本轮 UE 执行回执、成果文件与全部现场画面和语音记录。')
    const asset = safeChild(item.folder, item.file)
    const manual = safeChild(item.folder, item.device.receipt)
    if (
      noLink(manual).size > 100000 ||
      !existsSync(asset) ||
      noLink(asset).size > 32 * 1024 * 1024 ||
      digest(readFileSync(asset)) !== item.hash
    )
      throw Error('UE 证据已变更。')
    const checkFile = (path: string, hash: string | undefined) => {
      const file = safeChild(item.folder, path)
      if (
        !hash ||
        !noLink(file).isFile() ||
        noLink(file).size > 180000 ||
        digest(readFileSync(file)) !== hash
      )
        throw Error('现场记录或回执已改变，请重新核对。')
    }
    checkFile('request.json', item.link)
    checkFile('receipt.json', item.receiptHash)
    checkFile('scene-' + item.scene?.request + '.json', item.scene?.hash)
    checkFile(item.device.receipt, item.device.hash)
    const report = JSON.parse(readFileSync(manual, 'utf8'))
    if (
      report.machine !== item.device.machine ||
      report.scene !== item.scene?.request ||
      report.request !== item.id ||
      !same(report.items, item.device.items)
    )
      throw Error('现场核验与定位请求不对应。')
    return item.id
  }
  async verify(id: string, version?: number) {
    const { t, g, front, back, a } = this.get(id, version)
    return this.r.locked([front, back], async () => {
      const issues: string[] = []
      try {
        this.verifyEntries(t)
        if (formal(t)) {
          assertReceipt(a)
          if (a.reviewed) {
            const v = await verifyWorkflow(frontTask(t), a, this.r.lib, this.r.engine.node, (spec) =>
              this.r.executePlanning(spec, AbortSignal.timeout(120000)),
            )
            if (v.status !== 'pass') issues.push(v.detail)
          }
        }
        if (g.choice.deviceRequired && t.status === 'accepted' && this.deviceVerified(t) !== g.deviceEvidence)
          issues.push('现场证据版本不同')
        const pair = await versions(front, back)
        if (pair.frontend.hash !== g.frontHash) issues.push('前端代码已变化')
        if (pair.backend.hash !== g.backHash) issues.push('后端代码已变化')
        await verifyPlanAssets(this.r, g.plan)
        const bundle = await viewFiles({ ...t, journey: toJourney(g) })
        if (!g.buildHash || bundle.hash !== g.buildHash) issues.push('网页产物已变化')
        if (
          !g.revision ||
          pinProject(g.plan, g.choice, pair.frontend.hash, pair.backend.hash, bundle.hash, g.regression) !==
            g.revision
        )
          issues.push('联调版本不同')
        if (!a.imageHash || a.imageHash !== imageDigest(a)) issues.push('截图已变化')
        for (const e of g.evidence.filter((x) => x.round === a.seq)) {
          const file = safeChild(a.dir, e.file)
          if (
            !existsSync(file) ||
            noLink(file).size > 20 * 1024 * 1024 ||
            digest(readFileSync(file)) !== e.sha
          )
            issues.push(e.title + ' 已变化')
        }
        for (const s of g.plan.scripts.front)
          if (s.name === 'build' || (s.name === 'test' && g.choice.testFront))
            checkScript(front, s.name, s.fingerprint)
        for (const s of g.plan.scripts.back)
          if (s.name === 'test' && g.choice.testBack) checkScript(back, s.name, s.fingerprint)
        if (!g.traces.some((x) => x.status >= 200 && x.status < 300)) issues.push('缺少本机请求回执')
        this.r.team.validate(t.input, t.id)
      } catch (e) {
        issues.push(errorText(e))
      }
      if (issues.length && ['accepted', 'review'].includes(t.status)) {
        t.status = a.status = 'blocked'
        a.reason = g.waitFor = issues.join('。')
        t.verdict = undefined
        g.version++
        this.meetings.save(t)
      }
      return issues
    })
  }
  async recheck(data: RoomCommands['roomRecheck'][0]) {
    const { t, g, front, back } = this.get(data.id, data.revision)
    if (t.status === 'interrupted') throw Error('请先核对中断现场。')
    this.verifyEntries(t)
    const target = data.target
    if (!['verify', 'frontend', 'backend', 'both', 'review'].includes(target)) throw Error('目标无效。')
    if (target === 'review' && g.choice.manual) throw Error('本计划只运行本机检查。')
    if (target !== 'verify' && t.status === 'accepted') throw Error('请为已验收成果发起新需求。')
    if (g.choice.manual && target !== 'verify') throw Error('本计划不调用 AI。')
    if (target !== 'verify' && target !== 'review') assertLocalWriter(this.r, g.plan.group)
    const note = plain(data.note, 1800, '补充要求', target === 'verify' || target === 'review')
    await this.r.locked([front, back], async () => {
      const pair = await versions(front, back)
      if (pair.frontend.hash !== g.frontHash || pair.backend.hash !== g.backHash)
        throw Error('代码与上次检查不一致。请保留改动并重新拟定计划。')
      await verifyPlanAssets(this.r, g.plan)
    })
    if (this.r.db.task(t.id).updated !== t.updated) throw Error('状态变化，请重新核对。')
    g.version++
    this.startRun(
      t,
      back,
      target,
      note || (target === 'verify' ? '仅检查原版本，不调用模型。' : '重新独立复核当前版本。'),
    )
  }
  async preview(
    id: string,
    show: (p: Project, files: Awaited<ReturnType<typeof viewFiles>>, bridge: Bridge) => Promise<void>,
  ) {
    const problems = await this.verify(id)
    if (problems.length) throw Error(problems.join('。'))
    const { t, g, a, front, back } = this.get(id)
    if (!['review', 'accepted', 'rejected', 'blocked'].includes(t.status)) throw Error('本轮没有有效预览。')
    await this.r.locked([front, back], async () => {
      const bundle = await viewFiles({ ...t, journey: toJourney(g) })
      if (g.buildHash !== bundle.hash) throw Error('预览内容已变化。')
      const link = await startLocalService(
        back,
        g.choice,
        this.r.engine.node,
        AbortSignal.timeout(30 * 60 * 1000),
      )
      try {
        await show(front, bundle, link)
        a.previewedAt = Date.now()
        this.meetings.save(t)
      } catch (e) {
        link.stop()
        throw e
      }
    })
  }
  regression(data: RoomCommands['roomRegression'][0]) {
    const { t, g } = this.get(data.id, data.revision)
    if (t.status === 'accepted' || t.status === 'interrupted') throw Error('请先核对当前任务状态。')
    const steps = plain(data.steps, 1000, '新回归用例')
    const all = [g.choice.steps, ...(g.regression || []), steps].join('\n')
    parseScenario(steps)
    parseScenario(all)
    const file = '补充用例-' + g.version + '.md'
    const record = join(t.dir, file)
    if (existsSync(record)) throw Error('同一版本已存在补充用例。')
    save(record, steps)
    g.entryFiles?.push({ name: file, hash: digest(steps) })
    g.regression = [...(g.regression || []), steps]
    g.version++
    const a = t.attempts.at(-1)!
    g.waitFor = a.reason = '已另存补充用例。原用例未修改，请重新检查。'
    t.status = a.status = 'blocked'
    g.revision = undefined
    g.buildHash = undefined
    this.meetings.save(t)
  }
  resolve(data: RoomCommands['roomResolve'][0]) {
    const { t, g } = this.get(data.id, data.revision)
    if (t.status === 'accepted' || t.status === 'interrupted' || !g.revision || !g.buildHash)
      throw Error('仅可核对当前有效版本的复核意见。')
    const issue = g.issues.find((x) => x.id === data.issue)
    if (!issue || !['dismissed', 'verified'].includes(data.outcome)) throw Error('问题无效。')
    issue.outcome = data.outcome
    issue.resolution = plain(data.note, 1200, '复核依据')
    t.history.push({ time: Date.now(), message: issue.location + ' · ' + issue.resolution })
    const a = t.attempts.at(-1)!
    if (
      g.issues.every((x) => x.outcome === 'dismissed') &&
      a.checks.every((x) => x.status === 'info' || x.status === 'pass') &&
      g.buildHash &&
      g.revision
    ) {
      t.status = a.status = 'review'
      a.reason = g.waitFor = undefined
      const review = g.phases.find((x) => x.id === 'review')!
      review.state = 'ready'
      review.detail = '问题均已逐项核实，保留复核说明。'
    }
    g.version++
    this.meetings.save(t)
  }
  async judge(data: RoomCommands['roomJudge'][0]) {
    const problems = await this.verify(data.id, data.revision)
    if (problems.length) throw Error(problems.join('。'))
    const { t, g, a } = this.get(data.id, data.revision)
    if (t.status !== 'review' || typeof data.accept !== 'boolean') throw Error('只有待验收状态能提交结论。')
    const note = plain(data.note, 1200, '核验说明')
    if (data.accept) {
      if (g.choice.deviceRequired) g.deviceEvidence = this.deviceVerified(t)
      if (
        !a.previewedAt ||
        !Array.isArray(data.items) ||
        !g.choice.criteria.every((_, i) => data.items.includes(i))
      )
        throw Error('请打开预览并逐项核实。')
      if (
        g.issues.some((x) => x.outcome !== 'dismissed') ||
        a.checks.some((c) => c.status === 'missing' || c.status === 'fail') ||
        !a.checks.some((c) => c.kind === 'page' && c.status === 'pass')
      )
        throw Error('还有未完成的检查。')
    }
    if (data.accept && formal(t)) {
      const web = frontTask(t)
      const scoped = {
        ...a,
        changes: a.changes
          .filter((x) => x.path.startsWith('前端开发/'))
          .map((x) => ({ ...x, path: x.path.slice('前端开发/'.length) })),
      }
      await this.r.locked([t.project, this.r.db.project(g.plan.backendId)], async () => {
        await finishWithReview(web, scoped, note, this.r.lib, this.r.engine.node, (spec) =>
          this.r.executePlanning(spec, AbortSignal.timeout(120000)),
        )
        const pair = await versions(t.project, this.r.db.project(g.plan.backendId))
        if (
          pair.frontend.hash !== g.frontHash ||
          pair.backend.hash !== g.backHash ||
          (await viewFiles(web)).hash !== g.buildHash
        )
          throw Error('复核期间内容变化。')
      })
      a.reviewed = scoped.reviewed
    }
    a.status = t.status = data.accept ? 'accepted' : 'rejected'
    t.verdict = { time: Date.now(), type: t.status, note }
    t.history.push({ time: Date.now(), message: note })
    g.version++
    const final = g.phases.find((x) => x.id === 'accept')!
    final.state = data.accept ? 'ready' : 'failed'
    final.detail = note
    save(
      join(a.dir, '联合验收.json'),
      JSON.stringify(
        {
          task: t.id,
          revision: g.revision,
          verdict: t.verdict,
          criteria: g.choice.criteria,
          checks: a.checks,
          evidence: g.evidence.filter((x) => x.round === a.seq),
          issues: g.issues,
          traces: g.traces,
          deviceEvidence: g.deviceEvidence,
          rollback: '保留工作区原改动，按工程版本恢复。临时预览关闭后只停止本次服务。',
          deployment: false,
        },
        null,
        2,
      ),
    )
    this.meetings.save(t)
  }
  image(id: string, index: number) {
    const t = this.r.db.task(id),
      item = t.group?.evidence[index]
    if (!item || item.kind !== 'image') throw Error('该项不是图片。')
    const path = safeChild(t.attempts[item.round - 1].dir, item.file)
    if (noLink(path).size > 20 * 1024 * 1024) throw Error('文件过大。')
    const bytes = readFileSync(path)
    if (digest(bytes) !== item.sha) throw Error('文件内容已更改。')
    return 'data:image/png;base64,' + bytes.toString('base64')
  }
  async reconcile(id: string, note: string) {
    const t = this.r.db.task(id)
    if (t.status !== 'interrupted' || this.r.live.has(id) || (!t.group && !t.room))
      throw Error('仅核对协作中断现场。')
    if (
      t.attempts.some((a) => running(a.pid)) ||
      t.group?.calls.some((c) => c.state === 'unknown' && running(c.pid))
    )
      throw Error('上次执行进程仍在运行，请先确认其状态。')
    if (t.group) {
      const { front, back } = checkGroup(this.r, t.group.plan.group)
      const pair = await versions(front, back)
      if (pair.frontend.hash !== t.group.frontHash || pair.backend.hash !== t.group.backHash)
        throw Error('上次结果不明且文件已变化。请查看改动，另建计划。')
    }
    const decision = plain(note, 500, '核对回执与进程的说明')
    t.status = t.attempts.at(-1)!.status = 'paused'
    t.history.push({ time: Date.now(), message: '手工核对 · ' + decision })
    this.meetings.save(t)
  }
}
