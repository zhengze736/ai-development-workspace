import { randomUUID } from 'node:crypto'
import { existsSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Store } from './store'
import type { Library } from './library'
import type { Input, Project, Task } from '../shared/model'
import {
  categories,
  roles,
  roleLabel,
  type Knowledge,
  type TicketInput,
  type Ticket,
  type ExtraCommands,
} from '../shared/workspace'
import {
  digest,
  ensure,
  field,
  errorText,
  noLink,
  readSmall,
  redact,
  safeChild,
  save,
  titleDir,
  validPart,
} from './files'

export const projectFolder = (p: Project) => titleDir(p.name) + '-' + p.id.slice(0, 6)
const safeText = (v: unknown, max: number, name: string, empty = false) => {
  const value = field(v, max, name, empty)
  if (redact(value) !== value) throw Error(name + '疑似包含敏感内容，请先脱敏。')
  return value
}
function ticketCode(s: string) {
  const v = field(s, 50, '任务编号')
  if (!validPart(v) || !/^[-\w.]+$/.test(v) || v === '.' || v === '..')
    throw Error('任务编号请用英文字母、数字、短横线或点。')
  return v.toUpperCase()
}
export class Collaboration {
  constructor(
    private db: Store,
    private lib: Library,
  ) {}
  notes() {
    return this.db.list<Knowledge>('knowledge').sort((a, b) => b.updated - a.updated)
  }
  note(data: ExtraCommands['note'][0]) {
    const project = this.db.project(data.projectId)
    const existing = data.id ? this.getNote(data.id) : undefined
    if (existing && (existing.projectId !== project.id || existing.rev !== data.rev))
      throw Error('条目已更新，请重新打开。')
    const id = existing?.id || randomUUID()
    if (!Object.hasOwn(categories, data.category)) throw Error('请选择知识分类。')
    const title = safeText(data.title, 80, '标题')
    const body = safeText(data.body, 10000, '正文')
    const rev = (existing?.rev || 0) + 1
    const folder = ensure(
      safeChild(
        this.lib.folder('notes'),
        projectFolder(project) + '/' + titleDir(title) + '-' + id.slice(0, 8),
      ),
    )
    const path = safeChild(folder, '第' + rev + '版.md')
    const content =
      '# ' + title + '\n\n' + categories[data.category] + ' · 第 ' + rev + ' 版\n\n' + body + '\n'
    const note: Knowledge = {
      id,
      projectId: project.id,
      title,
      category: data.category,
      body,
      rev,
      updated: Date.now(),
      path,
      hash: digest(content),
      enabled: existing?.enabled ?? true,
    }
    writeFileSync(path, content, { flag: 'wx' })
    this.db.set('knowledge', id, note)
    return note
  }
  getNote(id: string) {
    const item = this.db.get<Knowledge>('knowledge', id)
    if (!item) throw Error('知识条目不存在。')
    return item
  }
  toggle(id: string, enabled: boolean) {
    this.db.set('knowledge', id, { ...this.getNote(id), enabled: enabled === true })
  }
  selected(p: Project, ids?: string[]) {
    if (!ids) return []
    if (!Array.isArray(ids) || ids.length > 8) throw Error('单次最多选择八份知识。')
    const items = [...new Set(ids)].map((id) => this.getNote(id))
    for (const k of items) {
      if (k.projectId !== p.id || !k.enabled) throw Error('所选知识不属于当前项目或已停用。')
      if (k.hash !== digest(readSmall(k.path))) throw Error('知识文件内容发生变化，请在知识库另存新版本。')
    }
    if (items.reduce((n, k) => n + k.body.length, 0) > 22000)
      throw Error('所选知识超过 22000 字，请精简后再执行。')
    return items
  }
  tickets() {
    return this.db.list<Ticket>('ticket').sort((a, b) => b.created - a.created)
  }
  ticket(data: TicketInput) {
    const project = this.db.project(data.projectId)
    const code = ticketCode(data.code)
    const id = digest(project.id + '|' + code).slice(0, 32)
    if (this.db.get('ticket', id)) throw Error('该项目已存在此编号，不重复导入。')
    if (!Object.hasOwn(roles, data.role) || !['local', 'file', 'github', 'feishu'].includes(data.source))
      throw Error('岗位或来源无效。')
    const title = safeText(data.title, 100, '标题'),
      request = safeText(data.request, 11000, '需求')
    if (!Array.isArray(data.criteria) || !data.criteria.length || data.criteria.length > 30)
      throw Error('请给出 1 至 30 条验收条件。')
    const criteria = data.criteria.map((c) => safeText(c, 1000, '验收条件'))
    const link = safeText(data.link || '', 400, '来源链接', true)
    if (link) {
      const u = new URL(link)
      if (
        u.protocol !== 'https:' ||
        u.username ||
        u.password ||
        u.search ||
        !/(^|\.)(github\.com|feishu\.cn|larksuite\.com)$/.test(u.hostname)
      )
        throw Error('仅保留不含参数的飞书或 GitHub HTTPS 来源链接。')
    }
    if (!Array.isArray(data.depends) || data.depends.length > 30) throw Error('前置任务无效。')
    const depends = [...new Set(data.depends.map(ticketCode))]
    const local = this.tickets().filter((t) => t.projectId === project.id)
    const predecessors = new Map(local.map((t) => [t.code, t.depends]))
    const seen = new Set<string>()
    function check(next: string) {
      if (next === code) throw Error('检测到循环依赖，不能接收。')
      if (seen.has(next)) return
      seen.add(next)
      for (const parent of predecessors.get(next) || []) check(parent)
    }
    for (const parent of depends) check(parent)
    const dir = ensure(
      safeChild(this.lib.folder('tickets'), projectFolder(project) + '/' + code + ' ' + titleDir(title)),
    )
    const item: Ticket = {
      id,
      projectId: project.id,
      code,
      request,
      criteria,
      role: data.role,
      depends,
      link,
      source: data.source,
      title,
      dir,
      created: Date.now(),
    }
    const packet = { schemaVersion: 1, code, title, role: item.role, request, criteria, depends, link }
    writeFileSync(join(dir, '任务单.json'), JSON.stringify(packet, null, 2), { flag: 'wx' })
    this.db.set('ticket', id, item)
    return item
  }
  byId(id: string) {
    const ticket = this.db.get<Ticket>('ticket', id)
    if (!ticket) throw Error('协作任务不存在。')
    return ticket
  }
  importTickets(projectId: string) {
    this.db.project(projectId)
    const source = safeChild(this.lib.folder('tickets'), '收件箱')
    const report = { added: 0, errors: [] as string[] }
    for (const name of readdirSync(source)
      .filter((x) => x.toLowerCase().endsWith('.json'))
      .sort()
      .slice(0, 100)) {
      try {
        const file = safeChild(source, name)
        if (!noLink(file).isFile()) throw Error('请选择 JSON 文件。')
        const item = JSON.parse(readSmall(file, 196608))
        if (
          item.schemaVersion !== 1 ||
          Object.keys(item).some(
            (k) =>
              !['schemaVersion', 'code', 'title', 'role', 'request', 'criteria', 'depends', 'link'].includes(
                k,
              ),
          )
        )
          throw Error('字段或版本不支持，不能从文件传入路径、命令或权限。')
        const hash = digest(file + '|' + JSON.stringify(item))
        if (this.db.get('incoming', hash)) continue
        this.ticket({ ...item, depends: item.depends || [], source: 'file', projectId })
        this.db.set('incoming', hash, { projectId, date: Date.now() })
        report.added++
      } catch (e) {
        report.errors.push(name + ' · ' + errorText(e))
      }
    }
    return report
  }
  validate(input: Input, ownId?: string) {
    if (!input.ticketId) return
    const item = this.byId(input.ticketId)
    if (
      item.projectId !== input.projectId ||
      item.role !== input.role ||
      !input.request.includes(item.request) ||
      item.criteria.some((c) => !input.acceptance.includes(c))
    )
      throw Error('任务单的项目、岗位、原始需求和验收条件必须保留。')
    if (item.taskId && item.taskId !== ownId) throw Error('此单已有执行记录，请进入对应任务继续。')
    const all = this.tickets().filter((t) => t.projectId === item.projectId)
    for (const code of item.depends) {
      const previous = all.find((t) => t.code === code)
      if (!previous?.taskId || this.db.task(previous.taskId).status !== 'accepted')
        throw Error('前置任务 ' + code + ' 尚未验收。')
    }
  }
  bind(input: Input, id: string) {
    if (!input.ticketId) return
    const ticket = this.byId(input.ticketId)
    this.db.set('ticket', ticket.id, { ...ticket, taskId: id })
  }
  receipt(task: Task) {
    if (!task.input.ticketId) throw Error('该任务没有绑定协作单。')
    const item = this.byId(task.input.ticketId)
    if (item.taskId !== task.id) throw Error('任务关联已变化。')
    const a = task.attempts.at(-1)!
    const folder = safeChild(this.lib.folder('tickets'), '回执')
    const path = safeChild(
      folder,
      item.code + '-' + item.id.slice(0, 6) + '-R' + a.seq + '-' + Date.now() + '.json',
    )
    const body = {
      schemaVersion: 1,
      code: item.code,
      title: item.title,
      role: item.role,
      roleName: roleLabel(item.role),
      taskId: task.id,
      round: a.seq,
      provider: a.provider || 'codex',
      status: task.status,
      finishedAt: a.end,
      accepted: task.verdict?.type === 'accepted',
      checks: a.checks.map((c) => ({ name: c.name, status: c.status })),
      changedFiles: a.changes.map((c) => c.path),
      localOnly: true,
      deployment: false,
    }
    save(path, JSON.stringify(body, null, 2))
    this.db.set('ticket', item.id, { ...item, resultPath: path })
    return { title: item.title, path }
  }
}
export function checkKnowledgeIntegrity(task: Task) {
  for (const k of task.knowledge || []) {
    if (!existsSync(k.path) || digest(readSmall(k.path)) !== k.hash)
      throw Error('所选项目知识的原版本已变化，无法核对。')
  }
}
