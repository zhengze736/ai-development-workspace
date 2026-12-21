import { opendir } from 'node:fs/promises'
import { setImmediate as yieldIO } from 'node:timers/promises'
import { basename } from 'node:path'
import type { Runner } from './runner'
import type { Assets } from './assets'
import type { Practice } from '../shared/assets'
import type { ExperienceCommands, LibraryScan, OriginLink, OriginRef, Suggestion } from '../shared/experience'
import { nextVersion, suggestedTags } from '../shared/experience'
import { roles, categories, isGreeting, type Role } from '../shared/workspace'
import { active, type Project, type Task, type Check } from '../shared/model'
import {
  sensitive,
  excluded,
  noLink,
  safeChild,
  readSmall,
  redact,
  digest,
  validPart,
  titleDir,
} from './files'
import { analyzeComponentFile, componentSamples } from './component-discovery'
type Mode = ExperienceCommands['extract'][0]['mode']
type Draft = Omit<Suggestion, 'signature' | 'savedId' | 'skipped'>
const sourceMode = (key: string): Mode =>
  key.startsWith('component:') ? 'components' : key.startsWith('flow:') ? 'workflow' : 'history'
const compact = (s: string, max = 1000) =>
  s
    .trim()
    .replace(/[\r\n\t ]+/g, ' ')
    .slice(0, max)
const privateText = (s: string) =>
  redact(s) !== s ||
  /[\0\u202a-\u202e\u2066-\u2069]|(?:(?:^|[\s"'\x60])[A-Z]:[\\/]|\\\\[^\\ ]+\\|\/(?:home|Users)\/)|(?:https?:\/\/[^\s]*(?:token|signature|key)=)/i.test(
    s,
  )
function tidy(text: string) {
  return text
    .split(/\r?\n/)
    .filter(
      (line) => !privateText(line) && !/(?:^|\s)(?:token|credentials?|密码|密钥|口令)\s*[:=：]/i.test(line),
    )
    .join('\n')
    .trim()
}
function defaults(
  name: string,
  role: Role,
  content: string,
  criteria: string,
  category: Practice['category'],
  tags: string[],
): Practice {
  return {
    name: titleDir(compact(name)),
    role,
    category,
    version: '1.0.0',
    content: tidy(content).slice(0, 9500),
    tags: suggestedTags(name + ' ' + content, tags) || category,
    criteria: tidy(criteria)
      .split('\n')
      .map((line) => compact(line, 500))
      .slice(0, 5)
      .join('\n'),
  }
}
function safeDoc(text: string, file: string) {
  const raw = tidy(text.replace(/^(?:```|~~~)[\s\S]*?^(?:```|~~~).*$/gm, '').replace(/<!--[\s\S]*?-->/g, ''))
  const lines = raw
    .split('\n')
    .map((s) => s.trim())
    .filter(
      (s) =>
        s &&
        !s.startsWith('![') &&
        !s.startsWith('|') &&
        !s.includes('](') &&
        !s.startsWith('<') &&
        !/^--+$/.test(s),
    )
  const title = lines.find((s) => /^#\s+/.test(s))?.slice(2) || basename(file, '.md')
  const meaningful = lines.filter(
    (s) => !s.startsWith('#') && s.length >= 6 && s.length <= 500 && !/^https?:\/\//.test(s),
  )
  if (!meaningful.length) return
  const relevant = meaningful.filter((s) =>
    /约定|规范|方案|禁止|原因|必须|采用|负责|要求|接口|注意|建议|限制|依赖|支持|should|must|decision/i.test(
      s,
    ),
  )
  const excerpt = [...new Set([...relevant, ...meaningful])].slice(0, 7).join('\n')
  const criteria = meaningful
    .filter((s) => /验收|验证|检查|通过|测试|check|test/i.test(s))
    .slice(0, 4)
    .join('\n')
  return { title, excerpt, criteria }
}
const skip =
  /^(?:tmp|temp|artifacts|verification|logs?|sessions?|history|secrets?|private|fixtures?|__tests__|tests?|vendor|generated|\.well-known|binaries|saved|intermediate|deriveddatacache|缓存|个人记忆|私密|日志)$/i
async function readSources(p: Project, component: boolean, report: LibraryScan) {
  const collected: { file: string; text: string; hash: string }[] = []
  const queue = ['']
  let count = 0,
    bytes = 0
  const cap = component ? 1000 : 65,
    byteLimit = component ? 12 * 1024 * 1024 : 1600 * 1024
  while (queue.length) {
    const folder = queue.shift()!
    try {
      const dir = await opendir(folder ? safeChild(p.path, folder) : p.path)
      for await (const item of dir) {
        if (++count > 16000 || collected.length >= cap || bytes > byteLimit) {
          report.partial = true
          return collected
        }
        const name = item.name
        if (
          name.startsWith('.') ||
          excluded(name) ||
          sensitive(name) ||
          skip.test(name) ||
          !validPart(name) ||
          /^codegraph\.db/i.test(name) ||
          item.isSymbolicLink()
        )
          continue
        const file = folder ? folder + '/' + name : name
        if (file.length > 330 || privateText(file)) continue
        if (item.isDirectory()) {
          if (!folder && !component && !/^(docs?|documentation|manual|规范|方案|文档)$/i.test(name)) continue
          if (
            !folder &&
            component &&
            !/^(?:src|app|components?|widgets?|shared|ui|lib|packages|apps|client|frontend|web|views?|pages?|modules|features|common)$/i.test(
              name,
            )
          )
            continue
          if (file.split('/').length <= (component ? 12 : 4)) {
            if (queue.length < 2200) queue.push(file)
            else report.partial = true
          } else report.partial = true
          continue
        }
        if (
          !item.isFile() ||
          !(component
            ? /\.(vue|[jt]sx?|mjs)$/i.test(name) &&
              !/\.(?:d|spec|test|stories|config|min)\.[^.]+$/i.test(name)
            : /\.md$/i.test(name) &&
              (!folder
                ? /^(?:README(?:\.[a-z-]+)?|CHANGELOG|ARCHITECTURE|CONTRIBUTING|设计说明|项目说明)\.md$/i.test(
                    name,
                  )
                : !/^(?:agents(?:\.override)?|skill|changelog|.*(?:secret|credential|私密|密码|账号).*)\.md$/i.test(
                    name,
                  )))
        )
          continue
        try {
          const full = safeChild(p.path, file)
          const stat = noLink(full)
          if (stat.nlink > 1 || stat.size > (component ? 260000 : 98000)) {
            report.ignored++
            continue
          }
          const source = readSmall(full, 260000)
          if (source.includes('\0')) {
            report.ignored++
            continue
          }
          bytes += stat.size
          collected.push({ file, text: source, hash: digest(source) })
          report.visited++
          if (collected.length % 20 === 0) await yieldIO()
        } catch {
          report.ignored++
        }
      }
    } catch {
      report.ignored++
    }
  }
  return collected.sort((a, b) => a.file.localeCompare(b.file))
}
const advice: Record<Check['kind'], [string, string]> = {
  reuse: [
    '组件引用',
    '实施前确认组件包名、具名导出和项目框架。在实际业务文件中使用组件，并核对引用行和目标页面。',
  ],
  script: [
    '工程脚本',
    '开始修改前核对包管理器、脚本名称和依赖。先记录基线，再运行获准的检查，区分已有问题与本轮问题。',
  ],
  page: [
    '页面验证',
    '先确认启动方式、页面路径和测试数据。补充可判断的页面文字或交互结果，并保留可复核截图。',
  ],
  workflow: ['工作流证据', '执行前核对任务范围，提交复核前检查计划、实际文件和测试证据是否一致。'],
  agent: ['执行条件', '确认需求、岗位、客户端权限和可操作范围。需要补充信息时记录具体问题，避免重复执行。'],
  snapshot: ['版本核对', '记录修改前的项目状态，在同一工作树核对最终文件。版本发生变化后重新复核。'],
}
function lessons(items: Task[], p: Project, add: (row: Draft, hash: string) => void) {
  type Group = { name: string; hash: string; role: Role; records: Task[] }
  const grouped = new Map<string, Group>()
  for (const t of items) {
    const wf = t.resources.find((x) => x.kind === 'workflow')
    if (!wf || privateText(wf.name) || t.tracking) continue
    const group = grouped.get(wf.digest) || {
      name: wf.name + ' ' + wf.version,
      hash: wf.digest,
      role: t.input.role || p.role || 'common',
      records: [],
    }
    group.records.push(t)
    grouped.set(wf.digest, group)
  }
  for (const g of grouped.values()) {
    const byKind = new Map<Check['kind'], { failed: Set<string>; passed: Set<string> }>()
    for (const t of g.records) {
      for (const a of t.attempts)
        for (const c of a.checks) {
          if (!Object.hasOwn(advice, c.kind) || c.status === 'info') continue
          const bucket = byKind.get(c.kind) || { failed: new Set<string>(), passed: new Set<string>() }
          if (c.status === 'fail' || c.status === 'missing') bucket.failed.add(t.id)
          else if (c.status === 'pass' && t.status === 'accepted' && a.seq === t.attempts.at(-1)?.seq)
            bucket.passed.add(t.id)
          byKind.set(c.kind, bucket)
        }
      if (
        ['failed', 'blocked', 'rejected', 'interrupted'].includes(t.status) &&
        !t.attempts.some((a) => a.checks.some((c) => ['fail', 'missing'].includes(c.status)))
      ) {
        const kind = t.status === 'rejected' ? 'workflow' : 'agent'
        const bucket = byKind.get(kind) || { failed: new Set<string>(), passed: new Set<string>() }
        bucket.failed.add(t.id)
        byKind.set(kind, bucket)
      }
    }
    for (const [kind, bucket] of byKind) {
      if (!bucket.failed.size && (!bucket.passed.size || kind === 'agent')) continue
      const [name, proposal] = advice[kind]
      const taskIds = Array.from(new Set([...bucket.failed, ...bucket.passed]))
      const recovered = Array.from(bucket.failed).filter((k) => bucket.passed.has(k)).length
      const label = g.name + ' · ' + name
      const evidence =
        bucket.failed.size +
        ' 项曾未通过，' +
        bucket.passed.size +
        ' 项最终通过并验收，其中 ' +
        recovered +
        ' 项经过修正'
      const d = defaults(
        label,
        g.role,
        '适用流程 · ' + g.name + '\n\n' + proposal,
        '核对' + name + '的实际结果，并附可复查的依据。',
        '工作流改进',
        [name, '复核'],
      )
      d.workflowDigest = g.hash
      add(
        { key: 'flow:' + g.hash + ':' + kind, source: '工作流改进', label, evidence, taskIds, draft: d },
        digest(JSON.stringify(taskIds.map((id) => [id, items.find((t) => t.id === id)?.updated]))),
      )
    }
  }
}
export class Experience {
  constructor(
    private r: Runner,
    private bank: Assets,
  ) {}
  private get db() {
    return this.r.db
  }
  private originKey(projectId: string, key: string) {
    return digest(projectId + '|' + key)
  }
  origin(resourceId: string) {
    this.db.resource(resourceId)
    return this.db.get<OriginLink>('originLink', resourceId) || null
  }
  async scan({ projectId, mode }: ExperienceCommands['extract'][0]) {
    if (!['history', 'components', 'workflow'].includes(mode)) throw Error('请选择提炼来源。')
    const p = this.db.project(projectId)
    this.r.projects.verify(p)
    const role = p.role || this.r.providers.options.role
    const view: LibraryScan = {
      projectId,
      at: Date.now(),
      ignored: 0,
      visited: 0,
      components: 0,
      documents: 0,
      tasks: 0,
      partial: false,
      rows: [],
      warnings: [],
    }
    const resources = this.db.resources()
    const add = (row: Draft, hash: string) => {
      const d = row.draft
      if (
        !d.content ||
        privateText(row.evidence) ||
        privateText(row.label) ||
        privateText(d.name) ||
        privateText(d.tags) ||
        privateText(d.content)
      )
        return
      if (view.rows.length >= 240) {
        view.partial = true
        return
      }
      const signature = digest(JSON.stringify([row.key, hash, d]))
      const key = this.originKey(projectId, row.key)
      const mark = this.db.get<{ signature: string; id?: string; skip?: boolean }>('harvest', key)
      const prior = resources.filter((x) => x.kind === 'practice' && x.name === d.name)
      const last = prior[0]
      if (last) d.version = nextVersion(last.version) || '1.0.1'
      const current = mark?.signature === signature
      view.rows.push({
        ...row,
        signature,
        savedId: current && resources.some((r) => r.id === mark?.id) ? mark?.id : undefined,
        skipped: current && !!mark?.skip,
      })
    }
    if (mode === 'components') {
      const files = await readSources(p, true, view)
      const inspected: ReturnType<typeof analyzeComponentFile>[] = []
      for (const item of files) {
        if (inspected.length % 14 === 0) await yieldIO()
        try {
          inspected.push(analyzeComponentFile(item.file, item.text, item.hash))
        } catch {
          view.ignored++
        }
      }
      const samples = componentSamples(inspected)
      const counts = new Map<string, number>()
      for (const { sample: s } of samples) counts.set(s.exportName, (counts.get(s.exportName) || 0) + 1)
      const chosenNames = new Set<string>()
      const usedTitles = new Set<string>()
      for (const { file, line, sample: s, hash } of samples) {
        const scope = file
          .split('/')
          .slice(0, -1)
          .filter((q) => !/^(?:src|components?|shared|views?|pages?|ui|widgets?|lib)$/i.test(q))
          .slice(-2)
          .join(' / ')
        const prefix =
          (counts.get(s.exportName) || 0) > 1 ? (scope || basename(file).split('.')[0]) + ' · ' : ''
        const label = prefix + s.exportName + ' · ' + s.framework
        const evidence = file + ':' + line + ' · ' + s.uses.length + ' 处可定位的引用'
        const example = [
          '定义文件 · ' + file + ':' + line,
          s.props.length ? '已识别属性 · ' + s.props.join('、') : '属性需对照组件定义确认。',
          s.uses.length
            ? '参考位置 · ' + s.uses.map((u) => u.file + ':' + u.line).join('、')
            : '未定位到直接引用，导入路径按同目录示意。',
          '以下为静态推导示例，请按目标文件位置调整路径，并提供实际的 values。未执行工程代码。',
          '```' + (s.framework === 'Vue' ? 'vue' : 'jsx') + '\n' + s.code + '\n```',
        ].join('\n\n')
        const draft = defaults(
          prefix + s.exportName + ' ' + s.framework + ' 用法',
          'frontend',
          example,
          '核对导入路径、必填属性、事件与空数据状态。',
          '组件用法',
          [s.exportName, s.framework, ...s.props.slice(0, 3)],
        )
        if (chosenNames.has(draft.name.toLowerCase())) {
          draft.name = draft.name.slice(0, 36) + ' · ' + digest(file + '#' + s.exportName).slice(0, 7)
        }
        chosenNames.add(draft.name.toLowerCase())
        const display = usedTitles.has(label) ? draft.name : label
        usedTitles.add(display)
        add(
          {
            key: 'component:' + digest(file + '#' + s.exportName),
            source: '组件用法',
            label: display,
            evidence,
            draft,
            sample: s,
          },
          hash,
        )
      }
      view.components = view.rows.length
    } else {
      const summaries = this.db
        .summaries()
        .filter(
          (s) =>
            s.projectId === p.id && !active(s.status) && !['tracking', 'replied', 'draft'].includes(s.status),
        )
      if (summaries.length > 150) view.partial = true
      const tasks: Task[] = []
      for (const s of summaries.slice(0, 150)) {
        if (mode === 'history' && s.status !== 'accepted') continue
        const t = this.db.task(s.id)
        if (t.input.plain || isGreeting(t.input.request) || t.project.path !== p.path) continue
        tasks.push(t)
        if (mode === 'history' && t.verdict?.type === 'accepted') {
          const facts =
            t.attempts
              .at(-1)
              ?.checks?.filter((c) => c.status === 'pass' && c.kind !== 'agent')
              .map((c) => compact(c.name, 60)) || []
          const title = compact(t.title, 65)
          const d = defaults(
            title,
            t.input.role || role,
            [t.verdict.note, ...(facts.length ? ['已核对 · ' + facts.join('、')] : [])].join('\n\n'),
            t.input.acceptance.join('\n'),
            '业务经验',
            ['验收'],
          )
          add(
            {
              key: 'task:' + s.id,
              source: '已验收任务',
              label: title,
              evidence: '第 ' + t.attempts.length + ' 轮 · ' + facts.length + ' 项独立检查通过',
              taskIds: [s.id],
              draft: d,
            },
            String(s.updated),
          )
        }
      }
      view.tasks = tasks.length
      if (mode === 'workflow') lessons(tasks, p, add)
      else {
        for (const k of this.r.team.notes().filter((k) => k.enabled && k.projectId === p.id)) {
          try {
            this.r.team.selected(p, [k.id])
          } catch {
            view.ignored++
            continue
          }
          const d = defaults(
            k.title,
            role,
            k.body,
            k.category === 'checks' ? k.body : '',
            k.category === 'checks' ? '验收规则' : k.category === 'contract' ? '技术规范' : '业务经验',
            [categories[k.category]],
          )
          add(
            {
              key: 'note:' + k.id,
              source: '项目知识',
              label: k.title,
              evidence: categories[k.category] + ' · 第 ' + k.rev + ' 版',
              draft: d,
            },
            k.hash,
          )
        }
        for (const item of await readSources(p, false, view)) {
          const excerpt = safeDoc(item.text, item.file)
          if (!excerpt) continue
          const d = defaults(excerpt.title, role, excerpt.excerpt, excerpt.criteria, '技术规范', ['项目约定'])
          add(
            {
              key: 'doc:' + digest(item.file),
              source: '项目文档',
              label: excerpt.title,
              evidence: item.file,
              draft: d,
            },
            item.hash,
          )
          view.documents++
        }
      }
    }
    if (view.partial) view.warnings.push('达到数量、大小或层级上限，结果为部分匹配。')
    if (view.ignored) view.warnings.push('已跳过 ' + view.ignored + ' 项超限、变更或无法解析的内容。')
    this.r.projects.verify(p)
    return view
  }
  private async recheck(origin: OriginRef) {
    const mode = sourceMode(origin.key)
    const batch = await this.scan({ projectId: origin.projectId, mode })
    const match = batch.rows.find((r) => r.key === origin.key && r.signature === origin.signature)
    if (!match) throw Error('项目来源已变更，请重新提炼并核对。')
    if (match.savedId) throw Error('此条来源已收录，请到资料详情另存新版本。')
    return match
  }
  async skip(data: OriginRef & { skip: boolean }) {
    await this.recheck(data)
    this.db.set('harvest', this.originKey(data.projectId, data.key), {
      signature: data.signature,
      skip: data.skip === true,
    })
  }
  async accept({ origin, draft }: ExperienceCommands['acceptSuggestion'][0]) {
    const row = await this.recheck(origin)
    if (row.source === '工作流改进' && draft.workflowDigest !== row.draft.workflowDigest)
      throw Error('改进适用的工作流发生变化。')
    if (!Object.hasOwn(roles, draft.role)) throw Error('岗位无效。')
    const resource = await this.bank.create(draft)
    const link: OriginLink = {
      projectId: origin.projectId,
      key: row.key,
      signature: row.signature,
      source: row.source,
      label: row.evidence,
      resourceId: resource.id,
      created: Date.now(),
    }
    this.db.set('originLink', resource.id, link)
    this.db.set('harvest', this.originKey(origin.projectId, row.key), {
      signature: origin.signature,
      id: resource.id,
    })
    return resource
  }
}
