import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import type { Input, Project, Resource, Task } from '../shared/model'
import type {
  GroupChoice,
  GroupDraft,
  GroupLink,
  GroupRun,
  ReviewIssue,
  Stage,
  WorkPhase,
} from '../shared/coordination'
import type { Role, Provider } from '../shared/workspace'
import { isGreeting } from '../shared/workspace'
import { phaseTitles, isProvider } from '../shared/coordination'
import type { Runner } from './runner'
import { digest, redact, safeChild, within } from './files'
import { dirty, parseScenario } from './journey'
import { validateInput, checkScript } from './checks'
import { getScripts } from './projects'
import { integer, plain, statusOf, excerpt } from './meetings'
import { snapshot, type Snapshot } from './snapshot'
import { routePath, apiPrefix, serviceFile, responseRule } from './local-service'

export const maxPlanAge = 20 * 60 * 1000
export function checkGroup(r: Runner, data: GroupLink) {
  const front = r.db.project(data.projectId),
    back = r.db.project(data.backendId)
  for (const p of [front, back]) r.projects.verify(p)
  if (within(front.path, back.path) || within(back.path, front.path))
    throw Error('前后端请选择两个互不包含的工程目录。')
  const extra = (id?: string) => {
    if (id) {
      const p = r.db.project(id)
      r.projects.verify(p)
      return p.id
    }
  }
  return {
    front,
    back,
    link: {
      projectId: front.id,
      backendId: back.id,
      title: plain(data.title, 80, '项目名称'),
      designId: extra(data.designId),
      ueId: extra(data.ueId),
    },
  }
}
const fields = (lines: string[]) => {
  if (!Array.isArray(lines) || lines.length < 1 || lines.length > 20)
    throw Error('请设置 1 至 20 条验收条件。')
  return [...new Set(lines.map((t) => plain(t, 500, '验收条件')))]
}
export function checkScope(value: string, role: 'frontend' | 'backend') {
  const paths = plain(value, 600, '修改目录')
    .split(/[，,\n]/)
    .map((s) => s.trim().replace(/\/$/, ''))
  if (
    paths.length > 12 ||
    paths.some(
      (p) =>
        !/^([\p{L}\p{N}_-]+\/)*[\p{L}\p{N}_-]+(?:\.(?:[cm]?[jt]sx?|vue|svelte|css|scss|less|html))?$/u.test(
          p,
        ) ||
        /(?:^|\/)(?:tests?|spec|__tests__|scripts?|config|vendor|assets-private|node_modules|dist|build|credentials?|secrets?)(?:\/|$)/i.test(
          p,
        ) ||
        !(
          /^(src|site|pages|components|assets|styles|public|app|index\.html|main\.js|style\.css)(?:\/|$)/.test(
            p,
          ) ||
          (role === 'backend' &&
            /^(?:server|lib|api|routes|controllers|services|handlers|(?:server|main|app|index)\.[cm]?js)(?:\/|$)/.test(
              p,
            ))
        ),
    )
  )
    throw Error('请选择源码目录或具体文件，例如 src。不能批准测试、配置或依赖目录。')
  return [...new Set(paths)]
}
function intersection(a: string, b: string) {
  return a === b || a.startsWith(b + '/') || b.startsWith(a + '/')
}
export function changeAllowed(paths: string[], scope: string[], protectedFiles: string[]) {
  for (const path of paths)
    if (
      !scope.some((s) => path === s || path.startsWith(s + '/')) ||
      protectedFiles.some((f) => intersection(f, path)) ||
      /(?:^|\/)(?:tests?|scripts?|__tests__|config|vendor|AGENTS(?:\.override)?\.md|package(?:-lock)?\.json|[^/]*\.(?:test|spec|config)\.[^/]+)(?:\/|$)/i.test(
        path,
      )
    )
      throw Error('发现范围外或受保护文件变化，已保留现场并停止。' + path)
}
export function reliable(s: Snapshot) {
  if (s.incomplete || s.limited) throw Error('工程包含链接或无法完成比对。请缩小工程范围。')
  return s
}
export async function versions(f: Project, b: Project, signal?: AbortSignal) {
  const [a, c] = await Promise.all([snapshot(f.path, signal), snapshot(b.path, signal)])
  return { frontend: reliable(a), backend: reliable(c) }
}
export function pinProject(
  d: GroupDraft,
  choice: GroupChoice,
  web: string,
  server: string,
  output: string,
  regression?: string[],
) {
  return digest(
    JSON.stringify([
      web,
      server,
      output,
      d.token,
      d.assets,
      d.notes,
      d.request,
      choice,
      ...(regression || []),
    ]),
  )
}
export function boundAssets(r: Runner, role: Role, ids?: string[]) {
  const kit = r.db.get<{ resourceIds: string[] }>('roleKit', role)
  const chosen =
    ids ??
    kit?.resourceIds ??
    r.db
      .resources()
      .filter((a) => a.enabled && a.builtin && a.role === role && a.kind === 'workflow')
      .map((a) => a.id)
  return [...new Set(chosen)].slice(0, 16).map((id) => {
    const a = r.db.resource(id)
    if (!a.enabled) throw Error(a.name + ' 已停用。请更新岗位方案。')
    return { role, id: a.id, name: a.name, version: a.version, hash: a.digest }
  })
}
export async function verifyPlanAssets(r: Runner, d: GroupDraft) {
  const unique = new Map<string, Resource>()
  for (const x of d.assets) {
    const a = r.db.resource(x.id)
    if (!a.enabled || a.digest !== x.hash || a.version !== x.version)
      throw Error('岗位资源变更，请重新核对计划。')
    if (!unique.has(x.id)) await r.lib.verify(a)
    unique.set(x.id, a)
  }
  const notes = r.team.selected(r.db.project(d.projectId), d.input.knowledgeIds)
  if (JSON.stringify(notes.map((n) => n.title + ' #' + n.rev + ' ' + n.hash)) !== JSON.stringify(d.notes))
    throw Error('知识内容变化，请重新确认。')
  return [...unique.values()]
}
export async function forRole(r: Runner, d: GroupDraft, role: Role) {
  const material = await Promise.all(
    d.assets.filter((x) => x.role === role).map((x) => excerpt(r, r.db.resource(x.id))),
  )
  return material
}
export async function makeDraft(r: Runner, link: GroupLink, data: Input) {
  const { front, back } = checkGroup(r, link)
  if (data.projectId !== front.id || isGreeting(data.request) || data.plain)
    throw Error('请描述明确的跨工程需求。')
  const input = validateInput(front, {
    ...data,
    plain: false,
    mode: 'develop',
    provider: 'codex',
    destination: 'managed',
    script: undefined,
    approval: undefined,
    page: undefined,
  })
  r.team.validate(input)
  const [s, frontDirty, backDirty] = await Promise.all([versions(front, back), dirty(front), dirty(back)])
  const web = getScripts(front),
    api = getScripts(back)
  const build = web.find((x) => x.name === 'build')
  const root = build
    ? /(?:react-scripts|craco)\s+build/.test(build.body)
      ? 'build'
      : 'dist'
    : s.frontend.files.has('site/index.html')
      ? 'site'
      : s.frontend.files.has('index.html')
        ? '.'
        : undefined
  if (!root) throw Error('前端要有 build 脚本或静态首页。')
  const service =
    [
      'src/server.mjs',
      'src/server.js',
      'src/index.mjs',
      'src/index.js',
      'server.mjs',
      'server.js',
      'index.mjs',
      'app.js',
      'index.js',
    ].find((f) => s.backend.files.has(f)) || ''
  const synopsis = (p: Project) => ({ id: p.id, name: p.name, path: p.path, stack: p.stack, vcs: p.vcs })
  const ids = input.resourceIds
  if (ids.length > 16) throw Error('资料过多。')
  const assets = (['product', 'ui', 'frontend', 'backend', 'qa'] as Role[]).flatMap((role) =>
    boundAssets(r, role, role === 'frontend' && ids.length ? ids : undefined),
  )
  const splitting =
    input.acceptance.length === 1 && input.acceptance[0] === input.request
      ? input.request
          .split(/\n+|(?<=[。！？])/u)
          .map((v) => v.trim())
          .filter(Boolean)
      : input.acceptance
  let sourceTask: string | undefined
  if (data.discussionId) {
    const origin = r.db.task(data.discussionId)
    if (
      origin.project.id !== front.id ||
      !origin.room?.decisions.some((x) => x.action === 'adopt' && input.request.includes(x.note))
    )
      throw Error('讨论结论已变化，请重新采纳。')
    sourceTask = origin.id
  }
  const d: GroupDraft = {
    sourceTask,
    token: randomUUID(),
    expires: Date.now() + maxPlanAge,
    group: link,
    projectId: front.id,
    backendId: back.id,
    input,
    request: input.request,
    front: synopsis(front),
    back: synopsis(back),
    frontHash: s.frontend.hash,
    backHash: s.backend.hash,
    frontDirty,
    backDirty,
    scripts: { front: web, back: api },
    root,
    frontend: root === 'site' ? 'site' : existsSync(safeChild(front.path, 'src')) ? 'src' : 'index.html',
    backend: existsSync(safeChild(back.path, 'src')) ? 'src' : service || 'src',
    service,
    contract: '沿用本机接口的现有字段、权限与错误处理。未确认的业务口径须暂停核对。',
    ui: '复用现有组件和样式，核对加载、空白、失败和无权限状态。',
    criteria: fields(splitting),
    steps: data.page?.text ? '看到 ' + data.page.text : '',
    path: '/',
    prefix: '/api',
    assets,
    notes: r.team.selected(front, input.knowledgeIds).map((n) => n.title + ' #' + n.rev + ' ' + n.hash),
    evidence: [...s.frontend.files.keys()]
      .filter((f) => /^(src\/|site\/|index\.html)/.test(f))
      .slice(0, 12)
      .concat(
        [...s.backend.files.keys()]
          .filter((f) => /\.[cm]?[jt]s$/.test(f))
          .slice(0, 12)
          .map((x) => '服务/' + x),
      ),
    external: data.ticketId ? r.team.byId(data.ticketId).code : undefined,
  }
  await verifyPlanAssets(r, d)
  return d
}
export function assertLocalWriter(r: Runner, link: GroupLink) {
  const followed = r.db
    .summaries()
    .find(
      (s) =>
        s.tracked &&
        s.orcaKey &&
        s.status !== 'accepted' &&
        [link.projectId, link.backendId].includes(s.projectId),
    )
  if (followed)
    throw Error(
      '该工程已有 Orca 跟进任务「' + followed.title + '」。请使用仅联调或先完成原任务，避免重复开发。',
    )
}
export function validateGroup(r: Runner, d: GroupDraft, c: GroupChoice) {
  const { front, back } = checkGroup(r, d.group)
  if (d.token !== c.token || d.expires < Date.now() || c.approved !== true)
    throw Error('计划已过期或未核对。')
  if (
    [c.parallel, c.manual, c.writeApi, c.testFront, c.testBack, c.wide, c.allowRepair].some(
      (x) => typeof x !== 'boolean',
    )
  )
    throw Error('请核对本机执行选项。')
  const webScope = checkScope(c.frontend, 'frontend'),
    apiScope = checkScope(c.backend, 'backend')
  for (const [project, scope, original] of [
    [front, webScope, d.frontDirty],
    [back, apiScope, d.backDirty],
  ] as const) {
    for (const name of scope) safeChild(project.path, name)
    if (!c.manual && original.some((f) => scope.some((s) => intersection(s, f))))
      throw Error('允许目录存在尚未提交的本地修改。请缩小范围或只联调。')
  }
  if (
    !['codex', 'deepseek'].includes(c.writers?.frontend) ||
    !['codex', 'deepseek'].includes(c.writers?.backend)
  )
    throw Error('请选择支持工程写入的执行端。')
  if (
    !Array.isArray(c.reviewers) ||
    !Array.isArray(c.required) ||
    c.reviewers.length > 4 ||
    !c.reviewers.every(isProvider) ||
    !c.required.every((x) => c.reviewers.includes(x))
  )
    throw Error('请核对复核成员。')
  const reviewers = [...new Set(c.reviewers)],
    required = [...new Set(c.required)]
  if (!c.manual) {
    assertLocalWriter(r, d.group)
    for (const p of [c.writers.frontend, c.writers.backend, ...required])
      if (!statusOf(r, p).reply) throw Error('请先在 AI 与设置中测试所选的主开发和必需复核通道。')
    if (!required.length) throw Error('开发计划至少需要一个独立复核通道。')
    if (c.budget < 2 + reviewers.length) throw Error('预算不足以完成首次开发和复核。')
  }
  if (c.manual && c.reviewers.length) throw Error('仅联调不调用任何模型。')
  if (
    c.root !== d.root &&
    !(d.scripts.front.some((s) => s.name === 'build') && ['dist', 'build'].includes(c.root))
  )
    throw Error('请核对前端构建目录。')
  const entry = serviceFile(back, c.service)
  const criteria = fields(c.criteria)
  if (d.input.ticketId) r.team.validate({ ...d.input, acceptance: criteria })
  const steps = plain(c.steps, 2500, '联调操作')
  if (!parseScenario(steps).length) throw Error('需要明确的网页操作检查。')
  const test = (p: Project, scripts: GroupDraft['scripts']['front'], name: string) => {
    const s = scripts.find((x) => x.name === name)
    if (!s) throw Error('缺少已确认的 ' + name + ' 命令。')
    checkScript(p, name, s.fingerprint)
  }
  if (['build', 'dist'].includes(c.root)) test(front, d.scripts.front, 'build')
  if (c.testFront) test(front, d.scripts.front, 'test')
  if (c.testBack) test(back, d.scripts.back, 'test')
  const out: GroupChoice = {
    token: d.token,
    criteria,
    contract: plain(c.contract, 2600, '接口约定'),
    ui: plain(c.ui, 1900, '界面约定'),
    path: routePath(c.path),
    prefix: apiPrefix(c.prefix),
    responseCheck: responseRule(c.responseCheck, apiPrefix(c.prefix))?.raw,
    frontend: webScope.join(','),
    backend: apiScope.join(','),
    root: c.root,
    service: entry.name,
    steps,
    writers: { frontend: c.writers.frontend, backend: c.writers.backend },
    reviewers,
    required,
    manual: c.manual,
    parallel: c.parallel,
    writeApi: c.writeApi,
    allowRepair: !c.manual && c.allowRepair,
    testFront: c.testFront,
    testBack: c.testBack,
    wide: c.wide,
    budget: integer(c.budget, 1, 40),
    minutes: integer(c.minutes, 2, 120),
    approved: true,
    deviceRequired: c.deviceRequired === true,
  }
  return out
}
export function newStages(): Stage[] {
  return (Object.keys(phaseTitles) as WorkPhase[]).map((id) => ({
    id,
    state: 'pending',
    time: Date.now(),
    detail: '',
    round: 1,
  }))
}
export function toJourney(g: GroupRun): NonNullable<Task['journey']> {
  return {
    baseline: g.plan.frontHash,
    entries: g.plan.evidence,
    scope: checkScope(g.choice.frontend, 'frontend'),
    protectedFiles: g.plan.frontDirty,
    root: g.choice.root,
    manual: g.choice.manual,
    steps: parseScenario(g.choice.steps),
    limit: 0,
    confirmed: g.started,
    build: g.plan.scripts.front.find((s) => s.name === 'build'),
  }
}
export function problemReport(raw: string, provider: Provider) {
  const parsed = JSON.parse(
    raw
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, ''),
  ) as Record<string, unknown>
  if (
    !Array.isArray(parsed.issues) ||
    parsed.issues.length > 8 ||
    typeof parsed.summary !== 'string' ||
    !parsed.summary.trim()
  )
    throw Error('复核结果缺少明确结论或结构化问题。')
  return parsed.issues.map((x): ReviewIssue => ({
    id: randomUUID(),
    author: provider,
    location: plain(x?.location, 280, '位置'),
    steps: plain(x?.steps, 600, '步骤'),
    expected: plain(x?.expected, 600, '预期'),
    actual: plain(x?.actual, 600, '实际'),
    regression: plain(x?.regression, 600, '回归用例'),
    severity: x?.severity === 'high' ? 'high' : 'normal',
  }))
}
export function checksForRevision(s: Snapshot, delta: string[]) {
  const priority = [...new Set([...delta, ...s.files.keys()])]
  return priority
    .filter(
      (name) =>
        /^(src|site|app|pages|api|server|routes|services)\/[^.].*\.(?:[cm]?[jt]sx?|css|less|html|vue)$|^(?:server|index|main|app)\.(?:[cm]?js|html)$/.test(
          name,
        ) &&
        !/(?:^|\/)(?:credentials|secrets?|tokens?|auth|config)(?:[./]|$)/i.test(name) &&
        s.files.get(name)?.text,
    )
    .slice(0, 10)
    .map((f) => ({ file: f, text: redact(s.files.get(f)!.text!).slice(0, 4500) }))
}
