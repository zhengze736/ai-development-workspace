import type { Kind, Resource, State } from './model'
import { widgetId, primaryId, labels } from './model'
import { defaultResources, roleOf, type Role } from './workspace'

import { newCategories } from './experience'
export const practiceKinds = ['业务经验', '技术规范', '验收规则', '协作约定', ...newCategories] as const
export type Practice = {
  workflowDigest?: string
  context?: string
  tradeoffs?: string
  name: string
  version: string
  category: (typeof practiceKinds)[number]
  role: Role
  tags: string
  content: string
  criteria: string
}
export type RoleKit = { role: Role; resourceIds: string[] }
export type Requirement = { resourceId: string; module: string; component: string }
export type ReceiptKind = 'content' | 'excerpt' | 'criteria'
export type GrantView = {
  projectId: string
  role: Role
  resourceIds: string[]
  memory: number
  updated: number
  issue: string
  workspaceOnly: boolean
}
export type AssetSignal = { id: string; digest: string; chosen: number; verified: number }
export type AssetCommands = {
  projectEvidence: [string, AssetSignal[]]
  assetReceipts: [string, { project: string; role: string; kind: string; count: number; updated: number }[]]
  grantOverview: [undefined, GrantView[]]
  newPractice: [Practice, Resource]
  readPractice: [string, Practice]
  roleKit: [RoleKit & { reset?: boolean }, void]
  assetUse: [
    string,
    { id: string; title: string; project: string; updated: number; status: string; evidence: string[] }[],
  ]
  findPractice: [string, { ids: string[]; skipped: number }]
}
export const kitIds = (s: Pick<State, 'resources' | 'kits'>, role: Role) => {
  const kit = s.kits?.find((k) => k.role === role)
  return kit
    ? kit.resourceIds.filter((id) => s.resources.some((r) => r.enabled && r.id === id))
    : defaultResources(s.resources, role)
}

export function formatPractice(p: Practice) {
  return (
    [
      '# ' + p.name,
      '分类 · ' + p.category,
      '关键词 · ' + p.tags,
      ...(p.category === '技术方案'
        ? ['## 问题与适用范围', p.context || '', '## 选型依据与限制', p.tradeoffs || '']
        : []),
      ...(p.category === '工作流改进' && p.workflowDigest
        ? ['对应工作流 SHA-256 · ' + p.workflowDigest]
        : []),
      '## 经验与做法',
      p.content,
      '## 验收要点',
      p.criteria,
    ].join('\n\n') + '\n'
  )
}
export function parsePractice(text: string, identity: Pick<Practice, 'name' | 'version' | 'role'>): Practice {
  const m =
    /^# ([^\n]+)\n\n分类 · ([^\n]+)\n\n关键词 · ([^\n]*)\n\n(?:## 问题与适用范围\n\n([\s\S]*?)\n\n## 选型依据与限制\n\n([\s\S]*?)\n\n)?(?:对应工作流 SHA-256 · ([a-f0-9]{64})\n\n)?## 经验与做法\n\n([\s\S]+?)\n\n## 验收要点\n\n([\s\S]*)$/.exec(
      text.replace(/\r\n/g, '\n'),
    )
  if (!m || m[1] !== identity.name || !practiceKinds.some((c) => c === m[2]))
    throw Error('请导入工作台导出的经验文件，或使用「写经验」录入。')
  return {
    ...identity,
    category: m[2] as Practice['category'],
    tags: m[3],
    ...(m[4] !== undefined ? { context: m[4].trim(), tradeoffs: m[5].trim() } : {}),
    ...(m[6] ? { workflowDigest: m[6] } : {}),
    content: m[7].trim(),
    criteria: m[8].trim(),
  }
}
export const widgets: Record<string, string[]> = {
  DataTable: ['表格', '列表', '数据表', '明细', '表头', '列显隐', 'datatable'],
  FilterForm: ['表单', '筛选', '查询条件', 'filterform'],
  MetricCard: ['指标', '总量', '总数', '统计卡', 'metriccard'],
  TrendChart: ['折线', '柱状', '图表', '趋势', 'trendchart'],
  WidgetFrame: ['重试', '空状态', '加载状态', 'widgetframe'],
  TextBlock: ['文本块', '文本区域', 'textblock'],
}
export const widgetModules = ['@visual-customizer/widgets-react', '@visual-customizer/widgets-vue']
const families = [
  ['前端', '网页', '页面', '界面', 'react', 'vue', 'web', '大屏', '看板', '可视化', '仪表盘'],
  ['语音', '数字人', '对话', '播报', '口型', '语音识别', '语音合成', 'asr', 'tts', '唤醒', '麦克风'],
  ['ue', 'ue5', '虚幻', '三维', '场景', '镜头', '蓝图', '像素流', 'unreal'],
  ['港口', '码头', '船舶', '岸桥', '堆场', '泊位', '集装箱', '港区'],
  ['设计', 'ui', '样式', '布局', '主题', '配色', '交互', '原型'],
  ['接口', '通信', 'websocket', '协议', 'ws', 'api', '后端'],
  ['需求', '产品', '用户故事', '业务规则'],
  ['测试', '检查', '回归', '验收', 'playwright'],
  ['mcp', '工具服务', '大模型', 'ai', '智能体'],
  ['部署', '发布', '交付', '运维', '回滚'],
  ...Object.values(widgets),
]
const normalized = (s: string) => s.toLowerCase().normalize('NFKC')
function contains(text: string, term: string) {
  if (!/^[a-z0-9]+$/.test(term)) return text.includes(term)
  return text.split(/[^a-z0-9]+/).includes(term)
}
export type Recommendation = { id: string; reason: string; score: number; components: string[] }
export function recommend(
  resources: Resource[],
  role: Role,
  request: string,
  defaults: string[] = [],
  selectedIds?: string[],
  evidence?: { stack: string; history: AssetSignal[] },
) {
  const q = normalized(request.trim()).slice(0, 11000)
  if (!q) return []
  const context = families
    .map((terms) => ({ terms, word: terms.find((t) => contains(q, t)) }))
    .filter((f) => f.word)
  const components = Object.keys(widgets).filter((k) => widgets[k].some((w) => contains(q, w)))
  const ranked: Recommendation[] = []
  const workflows = new Set(
    resources
      .filter((r) => r.enabled && r.kind === 'workflow' && (!selectedIds || selectedIds.includes(r.id)))
      .map((r) => r.digest),
  )
  for (const r of resources) {
    if (!r.enabled) continue
    const own = (r.role || roleOf(r.id)) === role
    const shared = (r.role || roleOf(r.id)) === 'common'
    const home = defaults.includes(r.id)
    if (!own && !shared && !home && r.kind === 'workflow') continue
    const linked = !!r.workflowDigest && workflows.has(r.workflowDigest)
    if (r.workflowDigest && !linked) continue
    const title = normalized(r.name)
    const desc = normalized([r.name, r.description, r.guide?.tags].filter(Boolean).join(' '))
    const exact = title.length >= 2 && q.includes(title)
    const words = [
      ...new Set(
        (desc.match(/[a-z][a-z0-9_-]{2,}|[\u3400-\u9fff]{2,}/g) || []).filter(
          (t) =>
            !['经验', '验收规则', '技术规范', '业务经验', '协作约定', '使用', '版本', '说明'].includes(t) &&
            t.length <= 24 &&
            contains(q, t),
        ),
      ),
    ]
    const hits = context.filter((g) => g.terms.some((t) => contains(desc, t))).map((g) => g.word!)
    const names = r.id === widgetId ? components : []
    const reason = [...new Set([...(exact ? [r.name] : []), ...words, ...hits])].slice(0, 4)
    const primary = r.kind === 'workflow' && (home || own)
    if (!primary && !reason.length && !names.length && !linked) continue
    const history = evidence?.history.find((h) => h.id === r.id && h.digest === r.digest)
    const stack = normalized(evidence?.stack || '')
    const match = /\b(react|vue|angular|svelte|next\.js|electron|vite|typescript|python|node\.js)\b/g
    const familiesForStack = [...new Set(desc.match(match) || [])]
    const frameworks: string[] = stack.match(match) || []
    const compatible = familiesForStack.filter((name) => frameworks.includes(name))
    const specific = ['react', 'vue', 'angular', 'svelte']
    const mismatch =
      frameworks.some((f) => specific.includes(f)) &&
      familiesForStack.some((f) => specific.includes(f)) &&
      !compatible.some((f) => specific.includes(f))
    if (mismatch && !exact && !home && !q.match(match)?.some((x) => familiesForStack.includes(x))) continue
    const score =
      (history ? Math.min(history.chosen, 3) * 2 + Math.min(history.verified, 3) * 7 : 0) +
      (compatible.length ? 10 : 0) +
      (linked ? 54 : 0) +
      (exact ? 80 : 0) +
      names.length * 19 +
      Math.min(words.length, 4) * 12 +
      Math.min(hits.length, 4) * 6 +
      (own ? 5 : 0) +
      (home ? 5 : 0) +
      (r.id === primaryId && own ? 4 : 0)
    const why = [
      linked ? '当前流程改进' : '',
      history?.verified
        ? '本项目已验证复用 ' + history.verified + ' 次'
        : history?.chosen
          ? '本项目已验收任务曾选用'
          : '',
      compatible.length ? '适配 ' + compatible.join(' / ') : '',
      reason.length ? '匹配 ' + reason.join('、') : '',
      names.join('、'),
      home ? '岗位常用' : own ? '本岗位' : '',
      r.starter ? '起步模板' : '',
    ]
      .filter(Boolean)
      .join(' · ')
    ranked.push({ id: r.id, reason: why || labels[r.kind], score, components: names })
  }
  ranked.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
  const seen = new Set<string>()
  return ranked
    .filter((hit) => {
      const r = resources.find((x) => x.id === hit.id)!
      const k = r.kind === 'workflow' ? 'workflow' : r.kind + '/' + r.digest
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
    .slice(0, 8)
}

// Bulk adoption can only add passive material from this role. Keep a manually selected
// workflow, component requirements and all execution permissions unchanged.
export function passiveChoices(pool: Resource[], ranked: Recommendation[], role: Role, selected: string[]) {
  const chosen = pool.filter((r) => selected.includes(r.id))
  const picks: Resource[] = []
  for (const item of ranked) {
    if (selected.length + picks.length >= 16 || picks.length >= 4) break
    const r = pool.find((x) => x.id === item.id && x.enabled)
    if (
      !r ||
      selected.includes(r.id) ||
      item.score < 12 ||
      !['practice', 'styles', 'components'].includes(r.kind)
    )
      continue
    const actual = r.role || roleOf(r.id)
    if (actual !== 'common' && actual !== role) continue
    if (r.workflowDigest && !chosen.some((x) => x.kind === 'workflow' && x.digest === r.workflowDigest))
      continue
    if ([...chosen, ...picks].some((x) => x.digest === r.digest || (x.kind === r.kind && x.name === r.name)))
      continue
    picks.push(r)
  }
  return picks
}
export function verifyLinks(items: Resource[]) {
  const active = items.find((r) => r.kind === 'workflow')
  const invalid = items.find((r) => r.workflowDigest && r.workflowDigest !== active?.digest)
  if (invalid) throw Error('“' + invalid.name + '”适用于另一工作流版本，请核对主流程或移除此项。')
}
export function mergeAssets(resources: Pick<Resource, 'id' | 'kind'>[], ids: string[], adding: string[]) {
  const map = new Map<string, Kind>(resources.map((r) => [r.id, r.kind]))
  const next = new Set(ids)
  for (const id of adding) {
    if (!map.has(id)) continue
    if (map.get(id) === 'workflow') for (const key of next) if (map.get(key) === 'workflow') next.delete(key)
    next.add(id)
  }
  return [...next]
}
export function cleanRequirements(ids: string[], rules?: Requirement[]) {
  return rules?.filter((r) => ids.includes(r.resourceId))
}
