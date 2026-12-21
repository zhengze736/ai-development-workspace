import { readCard, practiceSummary } from './assets'
import { guidanceFile, parseGuidance, guidanceText } from '../shared/organize'
import type { Practice } from '../shared/assets'
import { community } from '../shared/release'
import { roles, roleOf, roleLabel, type Role } from '../shared/workspace'
import { mcpSpec, discover } from './local-http'
import { digest as fileHash } from './files'
import { join, basename, dirname, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, writeFileSync, rmSync, realpathSync } from 'node:fs'
import { copyFolder, entries, exportArchive, fingerprint, stageImport, readPreview } from './archives'
import {
  save,
  readSmall,
  ensure,
  validPart,
  safeChild,
  redact,
  field,
  within,
  errorText,
  noLink,
  localFolder,
} from './files'
import {
  dirs,
  groups,
  labels,
  primaryId,
  widgetId,
  type ImportInput,
  type Kind,
  type Resource,
  type ResourceAction,
} from '../shared/model'
import type { Store } from './store'
import { finishStagedFolder } from './files'
export { finishStagedFolder as finishBuiltinCopy } from './files'

import { publicIds } from '../shared/catalog'
export const seeds: [Kind, string, string, string, string, string][] = [
  [
    'skill',
    'frontend-design',
    '1.0.0',
    publicIds[0],
    'SKILL.md',
    '前端界面设计 · 布局、视觉层级与交互细节。来自 Anthropic，Apache-2.0。',
  ],
  [
    'skill',
    'webapp-testing',
    '1.0.0',
    publicIds[1],
    'SKILL.md',
    '网页自动化测试 · 使用 Playwright 检查页面与交互。示例需 Python 环境。',
  ],
  [
    'skill',
    'mcp-builder',
    '1.0.0',
    publicIds[2],
    'SKILL.md',
    'MCP 服务开发 · 工具定义、调试和评估。附 TypeScript 与 Python 参考。',
  ],
  [
    'plugin',
    '项目体检',
    '1.0.0',
    publicIds[3],
    'README.md',
    '查看项目入口、包管理器、测试脚本和规则缺口。不会运行项目命令。',
  ],
  [
    'mcp',
    '工作台资料服务',
    '1.1.0',
    publicIds[4],
    'README.md',
    '按工程和岗位提供需求匹配、经验与规范、验收要点、文件、记忆检索和项目体检。',
  ],
  [
    'workflow',
    '前端自动化开发',
    '0.5.0',
    primaryId,
    'SKILL.md',
    '分析需求、复用项目和公共组件、开发测试、审查交付证据。',
  ],
  [
    'components',
    '公共可视化组件库',
    '0.3.0',
    widgetId,
    'README.md',
    'React 与 Vue 组件、数据表格、指标卡、趋势图、筛选表单、文本及状态容器。',
  ],
  ['styles', '巡检主题', '1.0.0', 'theme-1.0.0', 'README.md', '巡检主题的颜色、字体与间距变量。'],
  [
    'skill',
    '列表交互验收',
    '1.0.0',
    'list-review-1.0.0',
    'SKILL.md',
    '检查搜索、清空、空结果、同名行和键盘操作。',
  ],
  [
    'plugin',
    '交付摘要',
    '1.0.0',
    'handoff-1.0.0',
    'README.md',
    '声明式输出模板，按改动、检查和缺口组织交付说明。',
  ],
  [
    'workflow',
    '产品需求与验收',
    '1.0.0',
    'starter-product',
    'WORKFLOW.md',
    '将客户需求拆成功能范围、依赖、验收和待确认项。',
  ],
  ['workflow', 'UI 设计与交接', '1.0.0', 'starter-ui', 'WORKFLOW.md', '整理设计、资源和多尺寸交接要求。'],
  [
    'workflow',
    'UE 场景联调',
    '1.0.0',
    'starter-ue',
    'WORKFLOW.md',
    '整理 UE 场景、工具协议、交互回执和实机验证步骤。',
  ],
  [
    'workflow',
    '后端接口协作',
    '1.0.0',
    'starter-backend',
    'WORKFLOW.md',
    '核对服务契约、数据权限和接口联调。',
  ],
  ['workflow', '测试与回归', '1.0.0', 'starter-qa', 'WORKFLOW.md', '按需求与风险建立可复现的测试证据。'],
  ['workflow', '模型与 MCP 联调', '1.0.0', 'starter-ai', 'WORKFLOW.md', '区分模型结果、工具执行和业务效果。'],
  [
    'workflow',
    '本机交付与回滚',
    '1.0.0',
    'starter-ops',
    'WORKFLOW.md',
    '为已通过验收的本地静态站点整理发布资料。',
  ],
]
export const builtinDigest: Record<string, string> = {
  [publicIds[0]]: 'cb74e886cd7ac20bdb144e20fa392342f2be71e9261faa9ff6bed42bb23e4480',
  [publicIds[1]]: '36417ae798383c971ed925f3a3bf56fdd89397b1cf013c23eff3bcdf81de137a',
  [publicIds[2]]: '78aa8aa788be958b446b64087138c4d1e7e805f49d6a6615280966d52db90a92',
  [publicIds[3]]: '544f30dec0571baaeb2aa0d2bcc9d1700946cb4e35a4b82e6e45e3ed3d2973c7',
  [publicIds[4]]: '2ba8c0d41c7b3c03099183882b6572379fc02b34f0c62e368d465adc687a5d15',
  ...{
    'starter-product': 'de18b352f73c8a2ca8d62662624104d5516d5eaf27c3dbfcbffa16826597e1a8',
    'starter-ui': '861da022e445db22acd8e647bb7ec71a08cf00ed32a81bfb610ab624d5eecf99',
    'starter-ue': '19ef9a6163f4fdf5d28ca863713846374b2dd518787ad893150918da74bdeb90',
    'starter-backend': '41cb37d4db53bd81da89e5655f3374840ddec6a1f51933498fd46441451552f1',
    'starter-qa': 'e510d28042ecf934300c29cbe341164abe59e6a79d210a01de306ac85f070d7a',
    'starter-ai': '486c49994796fadd73e1743104f4f384afc252bf62d6c5cf8e60266365c78fcb',
    'starter-ops': '8ec0db44b2f4515bf3810e5caa888ac4ef1857698c7f00e8d72c9d510764d07c',
  },
  [primaryId]: '6d1589d606ddf9f4b66369a7e843cc20fa403fd8baec30a481a4025dccdc06d2',
  [widgetId]: 'a73e30398dffeba005c55f47aa8e2952061cdfe3057e8f794f85797fe2eaf26e',
  'theme-1.0.0': '640f984ede279f644d4dee8ef508c39ae38d0e670156f5973452f54c18738d86',
  'list-review-1.0.0': '2655a8903d8f9fee166bba2037b7d39f6ebf8789f4530ea29ac186e6b605d52d',
  'handoff-1.0.0': '6c569659e18a10551993b1950cae9c23ca30e64cfd31755770ee436e1a5dc34f',
}
export const builtPath = (source: string, row: (typeof seeds)[number]) =>
  join(source, groups[row[0]], row[1], row[2])
function guide(path: string, content: string) {
  if (!existsSync(path)) {
    writeFileSync(path, content + '\n', { flag: 'wx' })
    return
  }
  // Update only previously shipped navigation files, never a user-edited copy.
  const roleGuide = basename(path) === '目录说明.md' && basename(dirname(path)) === dirs.roles
  if (!roleGuide && !['从这里开始.md', '00 工作区导航.md'].includes(basename(path))) return
  const old = roleGuide
    ? ['79cda16da9bddc81ce9cf12717fe652ff8b105a63597824dbd3d0dd7b7984252']
    : [
        '22528f6aa6c4f43f2cd64bac9994f2ccd88e383cd483541b6a33fe89c870876c',
        'be0d4a23e2abb2c62bb0cf884a617cb7d6bd3b3309894ceda67313eb5abb5b7d',
        '3fe0cb506c4f541d4f88e346e6a72286981a54043a637de06f9ca8e85ff28ad9',
        'ad4138c0b69db2e9e2a5c36d661674c8a814f96d6b0e932296036ce14e228a99',
        '9abdb429ed80c7118852c95c8f3363928ca9b55a214ca1d1e1a4a9d5f982d4bd',
        '1451dde4de81d92d30d97f33f66d0303f79fc4e05b03e3aece63f9dcfe7f605d',
        'f97a69bf511669750c4d0a791417f4b422dac9e64530d935fc7cecb17bc9205d',
      ]
  if (noLink(path).isFile() && noLink(path).size < 128 * 1024 && old.includes(fileHash(readSmall(path))))
    save(path, content + '\n')
}
export class Library {
  alerts: string[] = []
  constructor(
    public db: Store,
    public home: string,
    public source: string,
  ) {}
  folder(key: keyof typeof dirs) {
    if (!Object.hasOwn(dirs, key)) throw Error('分类不存在。')
    return safeChild(this.home, dirs[key])
  }
  async init() {
    ensure(this.home)
    const types: Record<keyof typeof dirs, string> = {
      workflow: '每份工作流写明输入、处理步骤、输出与验收。入口为 SKILL.md、WORKFLOW.md 或 README.md。',
      components: '查看 README.md 和 examples。内置公共可视化组件可独立导出给同事。',
      styles: '存放样式文件、视觉规范、图标和素材，建议用 README.md 写明适用项目及授权。',
      skill: '每个技能有自己的 SKILL.md。此处只供平台按任务选用，不会修改个人全局技能。',
      roles: '选择岗位目录查看各类资料的入口，未收到的内容将明确标出。',
      practice:
        '跨项目的业务经验、技术规范与验收规则。按名称和版本保存 README.md，修改时请在研发资产库另存版本。',
      mcp: '仅登记本机 Streamable HTTP 服务说明，检测时读取工具清单。',
      notes: '按项目存放知识的每次修订。',
      tickets: '收件箱存放待导入 JSON。任务回执经复核后手动导出。',
      delivery: '按项目和版本归档本地站点、交付 ZIP、发布和回滚记录。',
      clients: '按工程、岗位查看客户端的 Skill 入口和可选 MCP 配置。这里的路径仅供本机使用，勿上传。',
      plugin: '仅将说明、模板和资料作为上下文。不会自动执行插件代码或安装 MCP。',
      memory: '工作台自带的个人 Markdown 记忆库，可在 Obsidian 中作为本地仓库打开。外部资料库原地读取。',
      tasks: '先按项目找任务，再按轮次查看提示、日志、改动、截图和验收结果。分享前请核对业务信息。',
      exports: '由资源中心导出的 ZIP，导入时选择对应分类。',
    }
    for (const k of Object.keys(dirs) as (keyof typeof dirs)[]) {
      const p = ensure(this.folder(k))
      guide(
        join(p, '目录说明.md'),
        '# ' +
          dirs[k] +
          '\n\n' +
          types[k] +
          '\n\n' +
          (Object.hasOwn(groups, k)
            ? '目录顺序为分类、名称、版本。要更新资料，请另存新版本并在工作台导入。已登记版本的内容变化会阻止新任务使用。'
            : ''),
      )
    }
    guide(
      join(this.home, '从这里开始.md'),
      '# AI Development Workspace\n\n从「项目」选择已有业务目录或新建工程。选好资料后输入需求，执行前核对写入与检查范围。\n\n' +
        Object.entries(dirs)
          .map(([k, v]) => '## ' + v + '\n\n' + types[k as keyof typeof dirs])
          .join('\n\n'),
    )
    ensure(safeChild(this.folder('tickets'), '收件箱'))
    ensure(safeChild(this.folder('tickets'), '回执'))
    for (const r of this.db.resources())
      if (!r.role) this.db.set('resource', r.id, { ...r, role: roleOf(r.id) })
    for (const row of seeds.filter((s) => !community || publicIds.includes(s[3]))) {
      const [kind, name, version, id, entry, description] = row
      try {
        const src = builtPath(this.source, row)
        const dest = safeChild(this.folder(kind), name + '/' + version)
        const origin = await fingerprint(src)
        if (origin.digest !== builtinDigest[id]) throw Error('安装文件与发布版不符，请重新安装。')
        if (!existsSync(dest)) {
          ensure(dirname(dest))
          const staging = mkdtempSync(join(dirname(dest), '.初始化-'))
          await copyFolder(src, staging)
          await finishStagedFolder(staging, dest)
        }
        const verified = (await fingerprint(dest)).digest === origin.digest
        const existing = this.db.get<Resource>('resource', id)
        if (!verified) this.alerts.push(name + ' 已变更，请核对原文件并恢复，或以新版本导入。')
        this.db.set('resource', id, {
          id,
          name,
          version,
          entry,
          description,
          kind,
          path: dest,
          role: existing?.role || roleOf(id),
          starter: id.startsWith('starter-'),
          builtin: true,
          enabled: verified && (existing?.enabled ?? true),
          count: origin.count,
          digest: origin.digest,
          added: existing?.added ?? 0,
        })
      } catch (error) {
        this.alerts.push(name + ' 初始化失败。' + errorText(error))
      }
    }
    guide(
      join(this.home, '00 工作区导航.md'),
      [
        '# 工作区导航',
        '资料分类可从 [本机资料清单](本机资料清单.md) 查看。日常操作请打开工作台「使用指南」里的图文手册。',
        '## 按用途查找',
        ...Object.entries(dirs)
          .sort((a, b) => a[1].localeCompare(b[1]))
          .map(
            ([k, v]) =>
              '- [' + v + '](./' + encodeURIComponent(v) + '/目录说明.md) ' + types[k as keyof typeof dirs],
          ),
        '## 按岗位查找',
        ...Object.values(roles).map(
          (name) => '- [' + name + '](./09%20岗位索引/' + encodeURIComponent(name) + '/资源索引.md)',
        ),
      ].join('\n\n'),
    )
    this.refreshIndex()
  }
  refreshIndex() {
    const file = safeChild(this.home, '本机资料清单.md')
    const intro = '<!-- adw-index-v1 -->'
    try {
      if (existsSync(file) && !readSmall(file, 2 * 1024 * 1024).startsWith(intro)) return
      const list = this.db.resources()
      const clean = (v: string) => v.replace(/[\r\n[\]()*<>\x60#]/g, ' ').trim()
      const rows = [
        intro,
        '# 本机资料清单',
        '平台自动生成。需要修改内容时，请导入新版本。点击名称查看入口文件。',
      ]
      for (const k of Object.keys(groups) as Kind[]) {
        rows.push('## ' + groups[k])
        for (const r of list.filter((x) => x.kind === k)) {
          const link = [groups[k], r.name, r.version, ...r.entry.split('/')].map(encodeURIComponent).join('/')
          rows.push(
            '- [' +
              clean(r.name) +
              '](./' +
              link +
              ') ' +
              r.version +
              ' · ' +
              (r.enabled ? '已启用' : '已停用') +
              ' · ' +
              roleLabel(r.role) +
              ' · ' +
              (r.starter ? '起步模板' : r.builtin ? '内置' : '本机导入') +
              '\n  ' +
              clean(r.description),
          )
        }
      }
      const byRole = ensure(this.folder('roles'))
      for (const [key, name] of Object.entries(roles)) {
        const folder = ensure(safeChild(byRole, name))
        const dest = safeChild(folder, '资源索引.md')
        if (existsSync(dest) && !readSmall(dest, 2000000).startsWith(intro)) continue
        const group = [
          intro,
          '# ' + name + ' · 资源索引',
          '由本机资料库生成。要更新岗位，请在资料详情中调整分类。',
        ]
        const kit = this.db.get<import('../shared/assets').RoleKit>('roleKit', key)
        if (kit) {
          group.push('**常用岗位方案**  ·  客户端读取权限另行配置')
          for (const id of kit.resourceIds) {
            const row = list.find((item) => item.id === id)
            if (!row) {
              group.push('- 已移除的资料，请重新选择。')
              continue
            }
            const href = [groups[row.kind], row.name, row.version, ...row.entry.split('/')]
              .map(encodeURIComponent)
              .join('/')
            group.push(
              '- [' +
                clean(row.name) +
                '](../../' +
                href +
                ') · ' +
                row.version +
                ' · ' +
                (row.enabled ? '已启用' : '已停用，请重新选择'),
            )
          }
        }
        for (const k of Object.keys(groups) as Kind[]) {
          const found = list.filter((r) => r.kind === k && (r.role || roleOf(r.id)) === key)
          group.push('## ' + labels[k])
          if (!found.length) group.push('此岗位暂无登记。可查看通用资料或导入自己的版本。')
          for (const r of found) {
            const href = [groups[k], r.name, r.version, ...r.entry.split('/')]
              .map(encodeURIComponent)
              .join('/')
            group.push(
              '- [' +
                clean(r.name) +
                '](../../' +
                href +
                ') · ' +
                r.version +
                ' · ' +
                (r.starter ? '起步模板' : r.builtin ? '内置' : '导入') +
                ' · ' +
                (r.enabled ? '已启用' : '已停用') +
                '\n  ' +
                clean(r.description),
            )
          }
        }
        save(dest, group.join('\n\n') + '\n')
      }
      save(file, rows.join('\n\n') + '\n')
    } catch (error) {
      const note = '资料索引暂时无法写入。' + errorText(error)
      if (!this.alerts.includes(note)) this.alerts.push(note)
    }
  }
  async import(data: ImportInput, expectedDigest?: string, guide?: Practice) {
    const kind = data.kind
    const role = data.role ?? 'common'
    if (!Object.hasOwn(roles, role)) throw Error('未知岗位。')
    if (!Object.hasOwn(groups, kind)) throw Error('未知的资料类型。')
    const name = field(data.name, 54, '名称'),
      version = field(data.version, 28, '版本')
    if (
      !validPart(name) ||
      name.startsWith('.') ||
      !validPart(version) ||
      !/^[A-Za-z0-9][.\w+-]*$/.test(version)
    )
      throw Error('名称不能含路径分隔符，版本请用数字、字母、点或短横线。')
    const description = field(data.description, 300, '说明', true)
    const path = safeChild(this.folder(kind), name + '/' + version)
    if (existsSync(path) && resolve(data.path) !== resolve(path))
      throw Error('同名版本已存在，请换用新版本。')
    if (!data.path || !existsSync(data.path)) throw Error('找不到来源目录或 ZIP。')
    const src = realpathSync.native(data.path)
    if (noLink(src).isDirectory()) localFolder(src)
    const registerExisting = src === path && !this.db.resources().some((r) => r.path === path)
    if (within(src, this.home) || (!registerExisting && within(src, path)))
      throw Error('请选择具体的资源文件夹。')
    const temp = mkdtempSync(join(this.folder(kind), '.导入-'))
    try {
      const staged = await stageImport(src, temp)
      const raw = await fingerprint(staged)
      if (expectedDigest && raw.digest !== expectedDigest) throw Error('来源已变化，请重新确认。')
      if (guide) {
        if (
          kind === 'practice' ||
          registerExisting ||
          raw.paths.some((f) => f.toLowerCase() === guidanceFile.toLowerCase())
        )
          throw Error('已有资料说明，请使用原样导入。')
        writeFileSync(safeChild(staged, guidanceFile), guidanceText(guide), { flag: 'wx' })
      }
      const { digest, count, paths } = guide ? await fingerprint(staged) : raw
      const entry = (
        kind === 'mcp'
          ? ['mcp.json']
          : kind === 'skill'
            ? ['SKILL.md']
            : ['SKILL.md', 'WORKFLOW.md', 'README.md', 'plugin.json', 'components.json']
      )
        .map((n) => paths.find((p) => p.toLowerCase() === n.toLowerCase()))
        .find(Boolean)
      if (kind === 'mcp') {
        if (!entry) throw Error('MCP 服务需在根目录提供 mcp.json。')
        mcpSpec(readSmall(safeChild(staged, entry), 16384))
      }
      if (!entry && kind === 'skill') throw Error('Skill 根目录需要 SKILL.md。')
      if (!entry && kind === 'workflow') throw Error('工作流根目录需要 SKILL.md、WORKFLOW.md 或 README.md。')
      if (!entry && kind === 'plugin') throw Error('声明式插件需要 README.md 或 plugin.json。')
      let summary = description
      const meta: Pick<Resource, 'practiceKind' | 'workflowDigest'> = {}
      if (kind === 'practice') {
        if (paths.length !== 1 || paths[0] !== 'README.md') throw Error('每条经验只允许一个 README.md。')
        const card = readCard(staged, { name, role, version })
        meta.practiceKind = card.category
        if (card.workflowDigest) meta.workflowDigest = card.workflowDigest
        summary = practiceSummary(card)
      }
      const id = randomUUID()
      const r: Resource = {
        ...meta,
        id,
        kind,
        name,
        version,
        ...(paths.includes(guidanceFile)
          ? { guide: parseGuidance(redact(readSmall(safeChild(staged, guidanceFile), 64000))) }
          : {}),
        ...(guide ? { sourceDigest: raw.digest } : {}),
        entry: entry || raw.paths.find((f) => f !== guidanceFile) || paths[0],
        description: summary || labels[kind] + ' · ' + count + ' 个文件',
        path,
        count,
        digest,
        role,
        builtin: false,
        enabled: false,
        added: Date.now(),
      }
      ensure(dirname(path))
      if (!registerExisting) {
        if (existsSync(path)) throw Error('同名版本已存在。')
        await finishStagedFolder(staged, path)
      }
      this.db.set('resource', id, r)
      this.refreshIndex()
      return r
    } finally {
      if (existsSync(temp) && dirname(temp) === this.folder(kind) && basename(temp).startsWith('.导入-'))
        rmSync(temp, { recursive: true, force: true })
    }
  }
  reclassify(id: string, role: Role) {
    if (!Object.hasOwn(roles, role)) throw Error('无效岗位。')
    const r = this.db.resource(id)
    this.db.set('resource', id, { ...r, role })
    this.refreshIndex()
  }
  async inspectMcp(id: string) {
    const r = this.db.resource(id)
    if (r.id === publicIds[4]) throw Error('请从客户端接入中检测已授权岗位的本机工具。')
    if (r.kind !== 'mcp' || !r.enabled) throw Error('请先启用对应的 MCP 服务资料。')
    await this.verify(r)
    return discover(readSmall(safeChild(r.path, r.entry), 16384))
  }
  async verify(r: Resource) {
    if (r.builtin) {
      const row = seeds.find((s) => s[3] === r.id)
      if (
        !row ||
        builtinDigest[r.id] !== r.digest ||
        r.kind !== row[0] ||
        r.entry !== row[4] ||
        (await fingerprint(builtPath(this.source, row))).digest !== r.digest
      )
        throw Error('内置资料与发布版不符。')
    }
    if (
      !within(this.folder(r.kind), r.path) ||
      localFolder(r.path).toLowerCase() !== resolve(r.path).toLowerCase() ||
      (await fingerprint(r.path)).digest !== r.digest
    )
      throw Error('资料已变更，请核对后导入新版本。' + r.name)
  }
  async action(id: string, action: ResourceAction) {
    const r = this.db.resource(id)
    if (r.id === publicIds[4] && action === 'export')
      throw Error('本机工具随应用分发。请到客户端接入复制配置。')
    if (action === 'export') {
      await this.verify(r)
      const base = this.folder('exports')
      const name = r.name + '-' + r.version + '.zip'
      const file = existsSync(safeChild(base, name))
        ? safeChild(ensure(safeChild(base, new Date().toISOString().replace(/[:.]/g, '-'))), name)
        : safeChild(base, name)
      await exportArchive(r.path, file)
      return file
    }
    if (action === 'forget') {
      if (r.builtin) throw Error('内置资料可停用。')
      this.db.remove('resource', id)
      this.refreshIndex()
      return '已取消登记，文件仍保留在原目录。'
    }
    if (!['enable', 'disable'].includes(action)) throw Error('未知操作。')
    if (action === 'enable') {
      await this.verify(r)
      for (const old of this.db.resources())
        if (old.enabled && old.kind === r.kind && old.name === r.name && old.id !== r.id)
          this.db.set('resource', old.id, { ...old, enabled: false })
    }
    this.db.set('resource', id, { ...r, enabled: action === 'enable' })
    this.refreshIndex()
    return action === 'enable' ? '已启用' : '已停用'
  }
  async list(id: string) {
    const r = this.db.resource(id)
    return { paths: (await entries(r.path)).map((f) => f.path), entry: r.entry }
  }
  async read(id: string, path: string) {
    const r = this.db.resource(id)
    if (!(await this.list(id)).paths.includes(path)) throw Error('未找到文件。')
    const preview = readPreview(r.path, path)
    return preview.startsWith('data:image/') ? preview : redact(preview)
  }
}
