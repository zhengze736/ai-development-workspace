import { AssetActions, WritePractice } from './asset-bank'
import { roles, type Role, roleLabel, type McpReport } from '../shared/workspace'
import { RoleOptions, AddProjectButton } from './settings'
import { useEffect, useState } from 'react'
import { Reply } from './conversation'
import { CapabilityTile, InspectorButton, ServiceEntry, ScanButton } from './catalog'
import { matches, representative, projectInspectorId, toolServiceId } from '../shared/catalog'
import { primaryId, widgetId } from '../shared/model'
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  ClipboardCopy,
  Command,
  Download,
  FileText,
  Folder,
  FolderArchive,
  FolderOpen,
  Layers,
  Package,
  Palette,
  Plus,
  Power,
  ScrollText,
  Search,
  SquareTerminal,
  Trash2,
  Workflow,
} from 'lucide-react'
import { groups, labels, type Kind, type Resource, type ResourceAction, type FileList } from '../shared/model'
import { useApp, call, Open, Path, Title, Empty, Section, Dialog, type Icon } from './ui'
const icons: Record<Kind, Icon> = {
  workflow: Workflow,
  practice: BookOpen,
  components: Package,
  styles: Palette,
  skill: SquareTerminal,
  plugin: Command,
  mcp: SquareTerminal,
}
const hints: Record<Kind, string> = {
  practice: '按岗位保存可复用的业务经验、技术规范和验收规则。',
  workflow: '为任务选择一个主流程。内置前端工作流支持检查和交付复核。',
  components: '按工程选用组件、示例和接入说明。',
  styles: '管理项目主题、视觉规范和可复用素材。',
  skill: '按任务选用独立技能，保留本机全局配置。',
  mcp: '查看本机配置和已登记的服务。只对明确选中的服务检测连接。',
  plugin: '可直接使用内置项目体检。外部插件按来源显示，执行权限保留在原客户端。',
}
export function ImportForm({ kind, role }: { kind: Kind; role: Role }) {
  const { modal, refresh, go } = useApp()
  const [info, set] = useState({ path: '', name: '', version: '1.0.0', description: '', kind, role })
  const [error, fail] = useState(''),
    [busy, work] = useState(false)
  const choose = async (type: 'dir' | 'zip') => {
    try {
      const path = await call('choose', { kind: type })
      if (!path) return
      const stem = path
        .split(/[\\/]/)
        .pop()!
        .replace(/\.zip$/i, '')
      const match = stem.match(/^(.+?)[-_ ]v?(\d+\.\d+\.\d+(?:[-.]\w+)?)$/)
      set({ ...info, path, name: match?.[1] || stem, version: match?.[2] || info.version })
      fail('')
    } catch (e) {
      fail((e as Error).message)
    }
  }
  async function submit() {
    work(true)
    try {
      const r = await call('import', info)
      await refresh()
      go({ screen: 'file', id: r.id, kind })
    } catch (e) {
      work(false)
      fail((e as Error).message)
    }
  }
  return (
    <Dialog
      title={'导入' + (kind === 'skill' ? ' Skill' : labels[kind])}
      onClose={() => {
        if (!busy) modal(null)
      }}
      footer={
        <>
          <button className="btn" disabled={busy} onClick={() => modal(null)}>
            取消
          </button>
          {kind!=='practice'&&<button className="btn" disabled={busy||!info.path} onClick={async()=>{
            work(true);fail('')
            try{
              const [file,{QuickCollect}]=await Promise.all([call('selectedMaterial',info.path),import('./organize')])
              modal(<QuickCollect file={{...file,kind,version:info.version}} initialRole={info.role}/>)
            }catch(e){fail((e as Error).message);work(false)}
          }}>AI 分析导入</button>}
          <button
            className="btn primary"
            onClick={submit}
            disabled={!info.path || !info.name.trim() || !info.version.trim() || busy}
          >
            {busy ? '正在导入…' : '导入副本'}
          </button>
        </>
      }
    >
      <label>
        所属岗位
        <select
          className="input"
          value={info.role}
          onChange={(e) => set({ ...info, role: e.target.value as Role })}
        >
          <RoleOptions />
        </select>
      </label>
      {kind === 'mcp' && (
        <div className="note">
          选择含有 mcp.json 的目录，使用本机 Streamable HTTP 地址，不要携带登录凭据。
        </div>
      )}
      <div className="actions">
        <button className="btn" onClick={() => choose('dir')}>
          <Folder size={16} />
          选择文件夹
        </button>
        <button className="btn" onClick={() => choose('zip')}>
          <FolderArchive size={16} />
          选择 ZIP
        </button>
      </div>
      {info.path && <div className="note">{info.path}</div>}
      <label>
        名称
        <input
          maxLength={54}
          className="input"
          value={info.name}
          placeholder="例如 设备管理组件"
          onChange={(e) => set({ ...info, name: e.target.value })}
        />
      </label>
      <label>
        版本
        <input
          maxLength={28}
          className="input"
          value={info.version}
          onChange={(e) => set({ ...info, version: e.target.value })}
        />
      </label>
      <label>
        用途说明
        <textarea
          className="input"
          rows={2}
          maxLength={300}
          value={info.description}
          placeholder="适合哪些需求，提供哪些能力"
          onChange={(e) => set({ ...info, description: e.target.value })}
        />
      </label>
      <small>
        将复制到「{groups[kind]}」下的名称和版本目录。导入后默认停用，请先查看说明，确认来源可信。
      </small>
      {error && (
        <div className="notice warn" role="alert">
          {error}
        </div>
      )}
    </Dialog>
  )
}
function ResourceTile({ item: r }: { item: Resource }) {
  const { go } = useApp()
  const Symbol = icons[r.kind]
  return (
    <button className="panel asset" onClick={() => go({ screen: 'file', kind: r.kind, id: r.id })}>
      <div className="flex">
        <span className="tile violet">
          <Symbol size={20} />
        </span>
        <b>{r.name}</b>
        <div className="spacer" />
        <span className={'tag ' + (r.enabled ? 's-accepted' : '')}>{r.enabled ? '已启用' : '已停用'}</span>
      </div>
      <p>{r.description}</p>
      <div className="flex">
        <small>
          {roleLabel(r.role)} · {r.starter ? '起步模板' : r.builtin ? '内置' : '已导入'} · v{r.version} ·{' '}
          {r.count} 个文件
        </small>
        <div className="spacer" />
        <ChevronRight size={15} />
      </div>
    </button>
  )
}
function RoleIndex() {
  const { state, go, modal, tryRun, catalog } = useApp()
  return (
    <Dialog
      title="岗位与资源"
      wide
      onClose={() => modal(null)}
      footer={
        <>
          <button className="btn" onClick={() => tryRun(() => call('openMore', { kind: 'roles' }))}>
            <FolderOpen size={15} />
            打开岗位索引
          </button>
          <button className="btn primary" onClick={() => modal(null)}>
            完成
          </button>
        </>
      }
    >
      <p>按岗位合并同一能力，包含已停用和本机发现的来源。</p>
      <div className="resource-matrix">
        <table>
          <thead>
            <tr>
              <th scope="col">岗位</th>
              {(Object.keys(labels) as Kind[]).map((k) => (
                <th scope="col" key={k}>
                  {labels[k]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(Object.keys(roles) as Role[]).map((role) => (
              <tr key={role}>
                <th scope="row">{roles[role]}</th>
                {(Object.keys(labels) as Kind[]).map((kind) => {
                  const items = catalog
                    ? catalog.items
                        .filter((g) => g.roles.includes(role) && g.kind === kind)
                        .map((g) => ({ name: g.name, starter: representative(g, state.resources)?.starter }))
                    : state.resources.filter((r) => r.role === role && r.kind === kind)
                  return (
                    <td key={kind}>
                      <button
                        className={items.length ? 'filled' : ''}
                        title={items.length ? items.map((r) => r.name).join('、') : '暂无登记，点击前往导入'}
                        onClick={() => go({ screen: 'library', kind, role })}
                      >
                        {items.length || '—'}
                        {items.some((r) => r.starter) && <small>模板</small>}
                      </button>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Dialog>
  )
}
export function Library() {
  const { state, nav, modal, catalog, scanPending, scanIssue, go } = useApp()
  const [role, filterRole] = useState<Role | 'all'>(nav.role || 'all')
  const kind = nav.kind || 'workflow'
  const [q, set] = useState('')
  const found = catalog?.items.filter(
    (g) => g.kind === kind && (role === 'all' || g.roles.includes(role)) && matches(g, q),
  )
  const items = state.resources.filter(
    (r) =>
      (role === 'all' || r.role === role) &&
      r.kind === kind &&
      (roleLabel(r.role) + r.name + r.version + r.description).toLowerCase().includes(q.trim().toLowerCase()),
  )
  return (
    <>
      <Title text={labels[kind]} description={hints[kind]}>
        {['skill', 'plugin', 'mcp'].includes(kind) && <ScanButton />}
        {kind === 'components' && (
          <button className="btn" onClick={() => go({ screen: 'assets', id: 'examples' })}>
            用法示例
          </button>
        )}
        <button className="btn" onClick={() => modal(<RoleIndex />)}>
          岗位索引
        </button>
        <Open target={{ kind: 'group', id: kind }} />
        {kind === 'practice' && (
          <button className="btn" onClick={() => modal(<WritePractice />)}>
            写经验
          </button>
        )}
        <button
          className="btn primary"
          onClick={() => modal(<ImportForm kind={kind} role={role === 'all' ? state.options.role : role} />)}
        >
          <Plus size={16} />
          导入
        </button>
      </Title>
      <div className="filters">
        <label className="project-select">
          所属岗位
          <select
            aria-label="筛选岗位"
            className="input"
            value={role}
            onChange={(e) => filterRole(e.target.value as Role | 'all')}
          >
            <option value="all">全部岗位</option>
            <RoleOptions />
          </select>
        </label>
        <input
          className="input filter"
          placeholder="搜索名称、用途或版本"
          aria-label="搜索当前分类"
          value={q}
          onChange={(e) => set(e.target.value)}
        />
      </div>
      {scanIssue && (
        <p className="notice warn" role="alert">
          {scanIssue}
        </p>
      )}
      <div className="cards">
        {found
          ? found.map((g) => {
              const top = representative(g, state.resources)
              return top && g.entries.length === 1 ? (
                <ResourceTile key={top.id} item={top} />
              ) : (
                <CapabilityTile key={g.id} group={g} />
              )
            })
          : items.map((r) => <ResourceTile key={r.id} item={r} />)}
      </div>
      {!scanPending && !(found || items).length && (
        <div className="panel">
          <Empty icon={Search} title="没有匹配的资料" />
        </div>
      )}
      <div className="dir-line">
        <FolderOpen size={15} />
        <Path path={state.home + '\\' + groups[kind]} />
      </div>
    </>
  )
}
function Display({ r, file, text }: { r: Resource; file: string; text: string }) {
  if (/\.(png|jpe?g|webp|gif)$/i.test(file) && /^data:image\/(png|jpeg|webp|gif);base64,/.test(text))
    return <img className="fullshot" src={text} alt={file} />
  if (r.id === widgetId && file === 'components.json') {
    try {
      type Widget = {
        name: string
        label: string
        inputs: string[]
        supports: string
        host: string
        checks: string[]
      }
      const widgets: Widget[] = JSON.parse(text).components
      return (
        <>
          {widgets.map((w) => (
            <details key={w.name} open>
              <summary>
                <b>{w.label}</b> · {w.name}
              </summary>
              <p>{w.supports}</p>
              <p>参数 {w.inputs.join('、')}</p>
              <p>项目提供 {w.host}</p>
              <p>建议核对 {w.checks.join('、')}</p>
            </details>
          ))}
        </>
      )
    } catch {
      /* preview original */
    }
  }
  if (file.toLowerCase().endsWith('.md')) return <Reply text={text.replace(/^---[\s\S]*?\n---\s*/, '')} />
  return <pre>{text}</pre>
}
function McpInspect({ r }: { r: Resource }) {
  const { ask } = useApp()
  const [result, set] = useState<McpReport>()
  return (
    <div className="panel padded mcp-result">
      <div className="flex wrap">
        <b>MCP 服务</b>
        <small>只握手并列出工具，不执行工具。</small>
        <div className="spacer" />
        <button
          className="btn"
          disabled={!r.enabled}
          onClick={() =>
            ask({
              title: '连接本机 MCP 服务？',
              confirm: '检测工具',
              body: (
                <p>核对 mcp.json 中的本机服务地址。只进行初始化和 tools/list 检查，结束后关闭检测会话。</p>
              ),
              accept: async () => {
                set(undefined)
                set(await call('inspectMcp', r.id))
              },
            })
          }
        >
          检测工具清单
        </button>
      </div>
      {result && (
        <>
          <p>
            {result.url} · {result.version} · {result.tools.length} 个工具
          </p>
          {result.tools.map((t, i) => (
            <div className="script" key={i}>
              <code>{t.name}</code>
              <span>{t.summary}</span>
            </div>
          ))}
        </>
      )}
    </div>
  )
}
export function ResourceDetail() {
  const { state, nav, refresh, ask, go, tryRun, toast, draft, updateDraft } = useApp()
  const r = state.resources.find((x) => x.id === nav.id)
  const [files, list] = useState<FileList>(),
    [file, pick] = useState(''),
    [text, read] = useState(''),
    [q, search] = useState('')
  useEffect(() => {
    if (r)
      void tryRun(
        () => call('files', r.id),
        (f) => {
          list(f)
          pick(f.entry)
        },
      )
  }, [r?.id])
  useEffect(() => {
    let open = true
    if (file && r) {
      read('正在读取…')
      void call('read', { id: r.id, path: file })
        .then((t) => {
          if (open) read(t)
        })
        .catch((e) => {
          if (open) read(e.message)
        })
    }
    return () => {
      open = false
    }
  }, [file, r?.id])
  if (!r) return <Empty icon={BookOpen} title="资料已移除" />
  const perform = async (action: ResourceAction) => {
    const result = await call('resource', { id: r.id, action })
    await refresh()
    toast(result)
    if (action === 'forget') go({ screen: 'library', kind: r.kind })
    if (action === 'disable' || action === 'forget')
      updateDraft({ ...draft, resourceIds: draft.resourceIds.filter((id) => id !== r.id) })
  }
  function useResource(r: Resource) {
    const ids = draft.resourceIds.filter((id) =>
      state.resources.some(
        (x) => x.id === id && x.enabled && (r.kind !== 'workflow' || x.kind !== 'workflow'),
      ),
    )
    updateDraft({
      ...draft,
      ...(r.kind === 'workflow' && !draft.ticketId ? { role: r.role } : {}),
      resourceIds: [...new Set([...ids, r.id])],
    })
    go({ screen: 'home', focus: true })
  }
  const paths = (files?.paths || [])
    .filter((s) => s.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => (a === r.entry ? -1 : b === r.entry ? 1 : 0))
  return (
    <>
      <button className="bare muted back" onClick={() => go({ screen: 'library', kind: r.kind })}>
        <ArrowLeft size={15} />
        返回{labels[r.kind]}
      </button>
      <Title text={r.name} description={labels[r.kind] + ' · ' + r.version + ' · ' + r.count + ' 个文件'}>
        {!r.builtin && (
          <button
            className="icon"
            title="移除登记"
            aria-label="移除登记"
            onClick={() =>
              ask({
                title: '取消资料登记？',
                body: '磁盘上的资料和历史记录会保留。',
                confirm: '取消登记',
                danger: true,
                accept: () => perform('forget'),
              })
            }
          >
            <Trash2 size={16} />
          </button>
        )}
        {r.id !== toolServiceId && (
          <button
            className="btn"
            onClick={() =>
              tryRun(async () => {
                await perform('export')
                await call('open', { kind: 'group', id: 'exports' })
              })
            }
          >
            <Download size={15} />
            导出
          </button>
        )}
        <button
          className="btn"
          onClick={() =>
            ask({
              title: r.enabled ? '停用此版本？' : '启用此版本？',
              body: r.enabled
                ? '已有记录保留，新任务不能选择它。'
                : '使用前请核对文件与来源。任务选中后 AI 会读取该资料。已启用的同名版本将停用。',
              confirm: r.enabled ? '停用' : '确认启用',
              accept: () => perform(r.enabled ? 'disable' : 'enable'),
            })
          }
        >
          <Power size={15} />
          {r.enabled ? '停用' : '启用'}
        </button>
        <button className="btn primary" disabled={!r.enabled} onClick={() => useResource(r)}>
          用于新任务
        </button>
      </Title>
      <div className="flex wrap">
        <label className="project-select">
          资料岗位
          <select
            className="input"
            aria-label="资料岗位"
            value={r.role || 'common'}
            onChange={(e) => {
              const role = e.target.value as Role
              void tryRun(async () => {
                await call('reclassify', { id: r.id, role })
                await refresh()
                toast('已更新岗位索引')
              })
            }}
          >
            <RoleOptions />
          </select>
        </label>
        {r.starter && <small>平台起步模板，待岗位负责人补充实际规范。</small>}
      </div>
      <AssetActions item={r} />
      {r.id === projectInspectorId && r.enabled && <InspectorButton />}
      {r.kind === 'mcp' && (r.id === toolServiceId ? <ServiceEntry /> : <McpInspect r={r} />)}
      <div className="dir-line">
        <Open small target={{ kind: 'resource', id: r.id }} />
        <Path path={r.path} />
      </div>
      {r.id === primaryId && (
        <div className="reader-label">
          <span>已内置，可直接选用。在窗口外使用 Codex 时才需要单独安装 Skill。</span>
          <button className="bare accent" onClick={() => pick('docs/CAPABILITIES.md')}>
            查看能力清单
          </button>
        </div>
      )}
      {r.id === widgetId && (
        <div className="reader-label">
          <span>支持 React 和 Vue，按需参考示例接入业务项目。</span>
          <button className="bare accent" onClick={() => pick('components.json')}>
            查看 6 个组件
          </button>
        </div>
      )}
      <div className="panel explorer">
        <div className="file-list">
          <input
            className="input"
            value={q}
            aria-label="查找文件"
            placeholder="查找文件"
            onChange={(e) => search(e.target.value)}
          />
          <div>
            {paths.map((path) => (
              <button
                className={path === file ? 'current' : ''}
                title={path}
                key={path}
                onClick={() => pick(path)}
              >
                <FileText size={14} />
                <span>{path}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="reader">
          <div className="reader-head">
            <b>{file || '资料内容'}</b>
            <div className="spacer" />
            <button
              className="icon sm"
              title="复制文件路径"
              aria-label="复制文件路径"
              onClick={() =>
                tryRun(
                  () => call('copy', r.path + '\\' + file.replaceAll('/', '\\')),
                  () => toast('文件路径已复制'),
                )
              }
            >
              <ClipboardCopy size={15} />
            </button>
          </div>
          <div className="reader-content" key={file} tabIndex={0}>
            <Display r={r} file={file} text={text} />
          </div>
        </div>
      </div>
      <details className="metadata">
        <summary>文件校验值</summary>
        <code>{r.digest}</code>
      </details>
    </>
  )
}
export function Help() {
  const { go, tryRun } = useApp()
  const steps: [Icon, string, string, () => void][] = [
    [
      BookOpen,
      '收录和分享研发经验',
      '在研发资产库写经验或导入资料，启用所需版本。用岗位方案保存组合，按需导出给同事。',
      () => go({ screen: 'assets' }),
    ],
    [
      Layers,
      '在 Orca 中使用',
      '选择本机工作树和岗位目录，关联工程。配置只读 MCP，先记录当前版本，再到客户端开发。',
      () => go({ screen: 'orca' }),
    ],
    [
      SquareTerminal,
      '检查本机 AI',
      'Codex 需要桌面应用和 CLI。DeepSeek Harness 需在设置页安装桌面扩展。',
      () => go({ screen: 'settings' }),
    ],
    [
      FolderOpen,
      '打开项目',
      '添加现有工程的真实目录，已有规则和索引可直接使用。新建项目时自动生成规则与代码索引。',
      () => go({ screen: 'projects' }),
    ],
    [
      ScrollText,
      '使用客户端接入',
      '按工程与岗位授权资料，选择项目 Skill 或仅用 MCP。在客户端核对清单，使用记录可在资料详情查看。',
      () => go({ screen: 'home', focus: true }),
    ],
    [
      BookOpen,
      '连接个人记忆',
      '检索个人笔记或开发规则，执行前只勾选可以随任务发送的摘录。',
      () => go({ screen: 'memory' }),
    ],
    [
      Layers,
      '能力中心与换机',
      '查看自动发现的本机技能、插件和 MCP。可以检查同名来源，导出或导入岗位组合。',
      () => go({ screen: 'catalog' }),
    ],
    [
      ScrollText,
      '从需求开始',
      '选择前端工程和 Codex。核对计划后执行开发、网页检查和修复，打开预览逐项验收。也可只检查当前工程。',
      () => go({ screen: 'home', focus: true }),
    ],
    [
      CheckCircle2,
      '验收任务',
      '查看回复、差异、截图和检查。实际验证后逐项确认，遇到问题可补充要求继续。',
      () => go({ screen: 'review' }),
    ],
    [
      Package,
      '生成本机交付包',
      '从已验收的开发任务生成静态包，启动本机站点并验证版本切换。',
      () => go({ screen: 'delivery' }),
    ],
  ]
  return (
    <>
      <Title text="使用指南" description="从项目创建到本地交付">
        <button className="btn primary" onClick={()=>tryRun(()=>call('openFeatures','open'))}>功能清单 Excel</button>
        <button className="btn" onClick={() => tryRun(() => call('openMore', { kind: 'manual' }))}>
          图文操作手册
        </button>
        <Open label="定位使用手册" target={{ kind: 'guide' }} />
        <AddProjectButton />
      </Title>
      <div className="panel rows">
        {steps.map(([Symbol, label, desc, action], i) => (
          <button className="row guide-row" key={label} onClick={action}>
            <span className="tile violet">
              <Symbol size={19} />
            </span>
            <span className="col">
              <strong>
                {i + 1}. {label}
              </strong>
              <small>{desc}</small>
            </span>
            <div className="spacer" />
            <ChevronRight size={15} />
          </button>
        ))}
      </div>
      <Section title="文件在哪里" action={<div className="flex">
        <button className="btn" onClick={()=>tryRun(()=>call('openFeatures','locate'))}>定位功能清单</button>
        <Open target={{ kind: 'home' }} />
      </div>}>
        <div className="settings">
          <p>
            在「资料目录」按分类、名称和版本查找。点击左栏分类可查看说明、文件列表和路径。自定义资料通过界面导入，源文件保持不变。导入新版本后，旧版本可随时重新启用。
          </p>
          <p>
            在「07
            任务记录」按项目、任务、执行轮次查阅。桌面对话保留原会话编号。在应用中直接发送的后续消息由应用保存。遇到超时或中断，先在原对话核对进度。
          </p>
        </div>
      </Section>
    </>
  )
}
