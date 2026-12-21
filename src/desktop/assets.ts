import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import {
  verifyLinks,
  formatPractice,
  parsePractice,
  practiceKinds,
  type Practice,
  type RoleKit,
} from '../shared/assets'
import { roles, type Role } from '../shared/workspace'
import { statuses, type Resource, type Status } from '../shared/model'
import { field, readSmall, redact, safeChild, localFolder } from './files'
import type { Library } from './library'
import type { Store } from './store'

export function checkedPractice(d: Practice): Practice {
  const clean: Practice = {
    name: field(d.name, 54, '标题'),
    role: d.role,
    version: field(d.version, 28, '版本'),
    tags: field(d.tags, 120, '关键词')
      .split(/[\s,，、;；]+/)
      .filter(Boolean)
      .join('、'),
    category: d.category,
    content: field(d.content, 12000, '做法'),
    criteria: field(d.criteria, 3000, '验收要点', true),
  }
  if (typeof d.role !== 'string' || !Object.hasOwn(roles, d.role) || !practiceKinds.includes(d.category))
    throw Error('请选择岗位与分类。')
  if (
    !clean.tags ||
    /[\r\n]/.test(clean.name) ||
    clean.content.includes('\n## 验收要点') ||
    clean.criteria.split('\n').some((line) => line.length > 1000)
  )
    throw Error('请填写关键词，标题用单行文字，每项验收要点最多 1000 字，正文请保留独立的验收区。')
  if (clean.category === '技术方案') {
    clean.context = field(d.context, 1600, '问题与适用范围')
    clean.tradeoffs = field(d.tradeoffs, 1600, '选型依据与限制')
    if ([clean.context, clean.tradeoffs].some((x) => /\n## (?:经验与做法|选型依据与限制|验收要点)/.test(x)))
      throw Error('方案字段包含重复分区标题。')
  }
  if (clean.category === '工作流改进') {
    if (typeof d.workflowDigest !== 'string' || !/^[a-f0-9]{64}$/.test(d.workflowDigest))
      throw Error('请选择改进适用的工作流版本。')
    clean.workflowDigest = d.workflowDigest
  }
  const text = formatPractice(clean)
  if (redact(text) !== text || /[\u202a-\u202e\u2066-\u2069]/u.test(text))
    throw Error('内容疑似含凭据或隐形控制字符，请先移除。')
  return clean
}
export function readCard(path: string, identity: Pick<Practice, 'name' | 'role' | 'version'>) {
  return checkedPractice(parsePractice(readSmall(safeChild(path, 'README.md'), 64000), identity))
}
export function practiceSummary(d: Practice) {
  return (
    d.category +
    ' · ' +
    d.tags +
    ' · ' +
    [d.context, d.content, d.tradeoffs].filter(Boolean).join(' ').replace(/\s+/g, ' ')
  ).slice(0, 300)
}
export class Assets {
  constructor(
    private lib: Library,
    private db: Store,
  ) {}
  async create(data: Practice) {
    const p = checkedPractice(data)
    const root = this.lib.folder('practice')
    const staged = mkdtempSync(join(root, '.编写-'))
    try {
      writeFileSync(join(staged, 'README.md'), formatPractice(p), { flag: 'wx' })
      return await this.lib.import({
        name: p.name,
        role: p.role,
        kind: 'practice',
        version: p.version,
        path: staged,
        description: practiceSummary(p),
      })
    } finally {
      if (dirname(staged) === root && basename(staged).startsWith('.编写-') && localFolder(staged) === staged)
        rmSync(staged, { recursive: true, force: true })
    }
  }
  async read(id: string) {
    const r = this.db.resource(id)
    if (r.kind !== 'practice') throw Error('请选择经验与规范。')
    await this.lib.verify(r)
    return readCard(r.path, { name: r.name, version: r.version, role: r.role || 'common' })
  }
  async find(query: string) {
    const term = field(query, 120, '关键词').normalize('NFKC').toLowerCase()
    const ids: string[] = []
    let skipped = 0
    const items = this.db.resources().filter((r) => r.kind === 'practice')
    for (const r of items.slice(0, 500)) {
      try {
        const p = await this.read(r.id)
        if (formatPractice(p).normalize('NFKC').toLowerCase().includes(term)) ids.push(r.id)
      } catch {
        skipped++
      }
    }
    return { ids, skipped: skipped + Math.max(0, items.length - 500) }
  }
  async kit({ role, resourceIds, reset }: RoleKit & { reset?: boolean }) {
    if (typeof role !== 'string' || !Object.hasOwn(roles, role)) throw Error('请选择岗位。')
    if (reset === true) {
      this.db.remove('roleKit', role)
      this.lib.refreshIndex()
      return
    }
    if (!Array.isArray(resourceIds) || resourceIds.length > 16 || !resourceIds.length)
      throw Error('请选择 1 至 16 份资料。')
    const items = resourceIds.map((id) => this.db.resource(field(id, 160, '资料编号')))
    if (
      items.filter((r) => r.kind === 'workflow').length > 1 ||
      new Set(items.map((r) => r.kind + '/' + r.digest)).size !== items.length
    )
      throw Error('请勿选择多条工作流或重复资料。')
    verifyLinks(items)
    for (const item of items) await this.lib.verify(item)
    if (items.some((r) => !this.db.resource(r.id).enabled)) throw Error('包含已停用的资料，请重新选择。')
    this.db.set('roleKit', role, { role, resourceIds })
    this.lib.refreshIndex()
  }
  usage(id: string) {
    const r = this.db.resource(id)
    const rows = this.db.db
      .prepare(
        `SELECT t.id,
      json_extract(t.body,'$.title') AS title, json_extract(t.body,'$.status') AS status,
      json_extract(t.body,'$.project.name') AS project,json_extract(t.body,'$.updated') AS updated,
      (SELECT json_group_array(json_extract(c.value,'$.detail')) FROM json_each(t.body,'$.attempts[#-1].checks') c
        WHERE json_extract(c.value,'$.kind')='reuse' AND json_extract(c.value,'$.resourceId')=? AND json_extract(c.value,'$.status')='pass') AS evidence
      FROM items t WHERE t.category='task' AND NOT EXISTS (SELECT 1 FROM items b WHERE b.category='trash' AND b.id=t.id)
      AND EXISTS (SELECT 1 FROM json_each(t.body,'$.resources') x WHERE json_extract(x.value,'$.id')=? AND json_extract(x.value,'$.digest')=?)
      ORDER BY updated DESC LIMIT 100`,
      )
      .all(id, id, r.digest)
    return rows.map((x) => ({
      id: String(x.id),
      title: String(x.title),
      project: String(x.project),
      status: statuses[x.status as Status],
      updated: Number(x.updated),
      evidence: JSON.parse(String(x.evidence)) as string[],
    }))
  }
}
export function currentKit(db: Store, role: Role, resources: Resource[]) {
  const defaults = db.get<RoleKit>('roleKit', role)
  return defaults?.resourceIds.filter((id) => resources.some((r) => r.id === id)) || []
}
