import type { Kind, Resource } from './model'
import type { Role, Provider } from './workspace'
import type { Practice } from './assets'
export type Brain = Extract<Provider, 'codex' | 'deepseek' | 'local'>
export const brains: Brain[] = ['codex', 'deepseek', 'local']
export type LessonMode = Brain | 'offline'
export type Material = {
  text: string
  title: string
  token?: string
  kind?: Kind
  count?: number
  entry?: string
  version?: string
  limited?: boolean
  duplicate?: string
}
export type Lesson = {
  taskId: string
  projectId: string
  checkedAt: number
  provider: LessonMode
  offline?: boolean
  state: 'working' | 'pending' | 'retry'
  draft?: Practice
}
export type CollectorState = {
  policies: { projectId: string; provider: LessonMode }[]
  inbox: (Pick<Lesson, 'state' | 'taskId' | 'projectId' | 'provider' | 'offline'> & { copies?: number })[]
}
export type OrganizeCommands = {
  selectedMaterial: [string, Material]
  pickMaterial: [{ folder: boolean }, Material | null]
  analyzeMaterial: [{ text: string; provider: Brain; role: Role; kind?: Kind; requestId: string }, Practice]
  cancelMaterial: [string, void]
  importMaterial: [{ token: string; kind: Kind; draft: Practice }, Resource]
  taskLesson: [string, Lesson]
  dismissLesson: [string, void]
  autoLesson: [{ projectId: string; provider: LessonMode | null }, void]
}
export const guidanceFile = 'ADW-使用说明.md'
export function guidanceText(p: Practice) {
  return (
    ['# 资料使用说明', '适用关键词 · ' + p.tags, '## 应用方法', p.content, '## 验收要点', p.criteria].join(
      '\n\n',
    ) + '\n'
  )
}
export type UsageGuide = { tags: string; content: string; criteria: string }
export function parseGuidance(text: string): UsageGuide {
  const m =
    /^# 资料使用说明\n\n适用关键词 · ([^\n]+)\n\n## 应用方法\n\n([\s\S]+?)\n\n## 验收要点\n\n([\s\S]*)$/.exec(
      text.replace(/\r\n/g, '\n'),
    )
  if (!m || m[1].length > 120 || m[2].length > 12000 || m[3].trim().length > 3000)
    throw Error('使用说明已损坏，请更换版本。')
  return { tags: m[1], content: m[2].trim(), criteria: m[3].trim() }
}
export function reviewSource(title: string, note: string, criteria: string[], checks: string[]) {
  return ['已验收 · ' + title, '人工结论', note, '验收要求', ...criteria, '已通过的检查', ...checks]
    .filter(Boolean)
    .join('\n')
    .slice(0, 5200)
}
export function similarAssets(d: Practice, resources: Resource[]) {
  const clean = (text: string) =>
    text
      .toLowerCase()
      .normalize('NFKC')
      .replace(/[^\p{L}\d]/gu, '')
  const words = (v: string) =>
    new Set(
      v
        .toLowerCase()
        .normalize('NFKC')
        .split(/[、，,\s；;·]+/)
        .filter((x) => x.length >= 2),
    )
  const tags = words(d.tags),
    title = clean(d.name)
  return resources
    .filter((r) => r.kind === 'practice' && (!r.workflowDigest || r.workflowDigest === d.workflowDigest))
    .map((r) => {
      const existing = clean(r.name)
      const common = [...tags].filter((t) => words(r.description).has(t))
      const same = existing === title
      const close =
        existing.length >= 4 && title.length >= 4 && (existing.includes(title) || title.includes(existing))
      return { r, common, same, score: (same ? 100 : close ? 30 : 0) + common.length * 9 + Number(r.enabled) }
    })
    .filter((x) => x.score >= 18)
    .sort((a, b) => b.score - a.score || b.r.added - a.r.added)
    .slice(0, 3)
}
