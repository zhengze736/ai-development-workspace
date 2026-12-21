import { useEffect, useState, useRef } from 'react'
import {
  ArrowRight,
  ChevronRight,
  ClipboardCheck,
  Command,
  Copy,
  Download,
  FileCheck2,
  FolderInput,
  Network,
  Package,
  Palette,
  RefreshCw,
  Search,
  SquareTerminal,
  Upload,
  Workflow,
} from 'lucide-react'
import {
  clients,
  sourceStatus,
  uniqueChoices,
  matches,
  type Capability,
  type MatchResult,
  type OriginRecord,
  type ProjectCheck,
} from '../shared/catalog'
import { labels } from '../shared/model'
import { kitIds } from '../shared/assets'
import { roleLabel, roles, providers, type Role, type Provider } from '../shared/workspace'
import { call, CheckBox, Dialog, Empty, Open, Path, stamp, Title, useApp } from './ui'
import { draftFor, RoleOptions } from './settings'
import { ClientButton } from './client-access'

const icons = {
  skill: SquareTerminal,
  plugin: Command,
  mcp: Network,
  workflow: Workflow,
  practice: FileCheck2,
  components: Package,
  styles: Palette,
}
export function SourceLabels({ group: g }: { group: Capability }) {
  const values = [...new Set(g.entries.map((e) => e.client))]
  return (
    <span className="origin-badges">
      {values.map((c) => (
        <span key={c} data-origin={c}>
          {clients[c]}
        </span>
      ))}
    </span>
  )
}
function Indicator({ group: g }: { group: Capability }) {
  const available = g.entries.some((s) => s.status === 'enabled')
  if (g.variantCount > 1) return <span className="tag s-blocked">有差异</span>
  if (available) return <span className="tag s-accepted">已启用</span>
  if (g.entries.every((s) => s.status === 'disabled')) return <span className="tag">已停用</span>
  if (g.entries.every((s) => s.status === 'cached')) return <span className="tag">仅副本</span>
  return (
    <span className="tag">
      {g.entries.length > 1 ? g.entries.length + ' 个来源' : sourceStatus[g.entries[0].status]}
    </span>
  )
}
export function SourceDialog({ group: g }: { group: Capability }) {
  const { modal, go, toast, tryRun, ask, refresh } = useApp()
  const adw = g.entries.filter((e) => e.resourceId)
  const open = (src: OriginRecord) => go({ screen: 'file', id: src.resourceId, kind: g.kind })
  function register(e: OriginRecord) {
    ask({
      title: '将这个技能登记到工作台？',
      body: (
        <>
          <div className="confirm-card">
            <b>{e.name}</b>
            <small>{e.place}</small>
          </div>
          <p>
            将复制技能目录中的文件到本机 Skills
            库，保留原目录。副本默认停用，不执行脚本。请先确认目录不含私密文件。
          </p>
        </>
      ),
      confirm: '登记副本',
      accept: async () => {
        const r = await call('adoptSkill', { id: e.id })
        await refresh()
        go({ screen: 'file', kind: 'skill', id: r.id })
      },
    })
  }
  return (
    <Dialog
      title={g.name}
      onClose={() => modal(null)}
      footer={
        <>
          <button className="btn" onClick={() => modal(null)}>
            关闭
          </button>
          {adw.length > 0 && (
            <button
              className="btn primary"
              onClick={() => open(adw.find((s) => s.status === 'enabled') || adw[0])}
            >
              查看工作台资料
              <ArrowRight size={15} />
            </button>
          )}
        </>
      }
    >
      <div className="flex wrap">
        <span>{labels[g.kind]}</span>
        <small>
          {g.entries.length} 个来源 · {g.roles.map(roleLabel).join('、')}
        </small>
      </div>
      {g.variantCount > 1 && (
        <p className="notice warn">
          同名来源的版本、入口内容或服务配置有差异。各自的授权和启用状态保持独立。
        </p>
      )}
      {g.summary && <p>{g.summary}</p>}
      <div className="source-list">
        {g.entries.map((e) => (
          <div className="source-detail" key={e.id}>
            <div className="flex wrap">
              <b>{clients[e.client]}</b>
              {e.project && <small>{e.project}</small>}
              {e.version && <small>{e.version}</small>}
              {g.variantCount > 1 && e.variant && <small>版本组 {e.variant}</small>}
              <span className="spacer" />
              <span className="tag">{sourceStatus[e.status]}</span>
            </div>
            {g.name !== e.name && <small>{e.name}</small>}
            <code>{e.place}</code>
            <div className="actions wrap">
              {e.resourceId ? (
                <button className="bare accent" onClick={() => open(e)}>
                  查看此版本 <ChevronRight size={14} />
                </button>
              ) : (
                <button
                  className="bare accent"
                  onClick={() =>
                    tryRun(async () => {
                      await call('copy', e.name)
                      toast('已复制名称')
                    })
                  }
                >
                  <Copy size={14} />
                  复制名称
                </button>
              )}
              {!e.resourceId && (
                <button className="bare accent" onClick={() => tryRun(() => call('revealOrigin', e.id))}>
                  定位文件
                </button>
              )}
              {e.canImport && !e.resourceId && (
                <button className="bare accent" onClick={() => register(e)}>
                  <FolderInput size={15} />
                  登记副本
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
      {!adw.length && <small>本机发现仅表示存在入口或配置。要运行时仍需在来源客户端核对权限和连接。</small>}
    </Dialog>
  )
}
export function CapabilityTile({ group: g }: { group: Capability }) {
  const { modal } = useApp()
  const Icon = icons[g.kind]
  return (
    <button className="panel asset discovered" onClick={() => modal(<SourceDialog group={g} />)}>
      <div className="flex">
        <span className="tile violet">
          <Icon size={19} />
        </span>
        <b className="truncate" title={g.name}>
          {g.name}
        </b>
        <span className="spacer" />
        <Indicator group={g} />
      </div>
      <SourceLabels group={g} />
      <div className="flex">
        <small>
          {roleLabel(g.role)} · {g.entries.length} 个来源
        </small>
        <span className="spacer" />
        <ChevronRight size={15} />
      </div>
    </button>
  )
}
export function ScanButton() {
  const { scanCatalog, scanPending } = useApp()
  return (
    <button className="btn" disabled={scanPending} onClick={() => void scanCatalog(true)}>
      <RefreshCw size={15} className={scanPending ? 'spin' : ''} />
      {scanPending ? '检测中…' : '重新检测'}
    </button>
  )
}
import { lazy as lazyCo, Suspense as CoBoundary } from 'react'
const ToolAccess = lazyCo(() => import('./station').then((m) => ({ default: m.ToolAccess })))
export function CapabilityCenter() {
  const { catalog, scanPending, scanIssue, modal, nav, tryRun } = useApp()
  const [query, set] = useState(''),
    [kind, select] = useState('all'),
    [origin, choose] = useState('all'),
    [role, pick] = useState('all'),
    [status, show] = useState('all')
  const [limit, more] = useState(50)
  const opened = useRef('')
  useEffect(() => {
    if (nav.id && catalog && opened.current !== nav.id) {
      const item = catalog.items.find((x) => x.id === nav.id)
      if (item) {
        opened.current = nav.id
        modal(<SourceDialog group={item} />)
      }
    }
  }, [nav.id, catalog])
  useEffect(() => {
    more(50)
  }, [kind, role, query, status, origin])
  const categories = [
    ['all', '全部'],
    ['skill', 'Skills'],
    ['plugin', '插件'],
    ['mcp', 'MCP 服务'],
    ['material', '工作流与资料'],
  ]
  const all = catalog?.items || []
  const filtered = all.filter(
    (g) =>
      matches(g, query) &&
      (kind === 'all' ||
        g.kind === kind ||
        (kind === 'material' && !['plugin', 'skill', 'mcp'].includes(g.kind))) &&
      (role === 'all' || g.roles.includes(role as Role)) &&
      (origin === 'all' || g.entries.some((x) => x.client === origin)) &&
      (status === 'all' ||
        (status === 'multiple' && g.entries.length > 1) ||
        (status === 'diff' && g.variantCount > 1) ||
        (status === 'only' && !g.entries.some((x) => x.resourceId))),
  )
  return (
    <>
      <Title
        text="能力中心"
        description={
          catalog
            ? all.length +
              ' 项能力 · ' +
              catalog.inspected +
              ' 条来源记录 · ' +
              stamp(catalog.updated) +
              ' 检测'
            : undefined
        }
      >
        <CoBoundary fallback={null}>
          <ToolAccess />
        </CoBoundary>
        <ScanButton />
        <button className="btn" onClick={() => modal(<ExportSelection />)}>
          <Upload size={15} />
          导出组合
        </button>
        <button
          className="btn primary"
          onClick={() =>
            tryRun(async () => {
              const result = await call('matchPreset')
              if (result) modal(<UseSelection result={result} />)
            })
          }
        >
          <Download size={15} />
          导入组合
        </button>
      </Title>
      {scanIssue && (
        <p className="notice warn" role="alert">
          {scanIssue}
        </p>
      )}
      {!!catalog?.notices.length && (
        <details className="notice warn catalog-note">
          <summary>{catalog.notices.length} 项来源需检查</summary>
          {catalog.notices.map((note) => (
            <p key={note}>{note}</p>
          ))}
        </details>
      )}
      <div className="filters cap-top">
        <div className="seg">
          {categories.map(([id, label]) => (
            <button
              key={id}
              aria-pressed={kind === id}
              className={kind === id ? 'selected' : ''}
              onClick={() => select(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="spacer" />
        <input
          type="search"
          className="input filter"
          aria-label="搜索能力"
          placeholder="搜索能力或用途"
          value={query}
          onChange={(e) => set(e.target.value)}
        />
      </div>
      <section className="panel cap-table" aria-busy={scanPending}>
        <div className="cap-toolbar">
          <b>{filtered.length} 项</b>
          <select
            aria-label="按来源筛选"
            className="input"
            value={origin}
            onChange={(e) => choose(e.target.value)}
          >
            <option value="all">全部来源</option>
            {Object.entries(clients).map(([id, text]) => (
              <option key={id} value={id}>
                {text}
              </option>
            ))}
          </select>
          <select
            aria-label="按岗位筛选"
            className="input"
            value={role}
            onChange={(e) => pick(e.target.value)}
          >
            <option value="all">全部岗位</option>
            <RoleOptions />
          </select>
          <select
            aria-label="重复与差异"
            className="input"
            value={status}
            onChange={(e) => show(e.target.value)}
          >
            <option value="all">全部记录</option>
            <option value="multiple">多个来源</option>
            <option value="diff">来源有差异</option>
            <option value="only">仅本机发现</option>
          </select>
        </div>
        {filtered.slice(0, limit).map((g) => {
          const Icon = icons[g.kind]
          return (
            <button className="cap-row" key={g.id} onClick={() => modal(<SourceDialog group={g} />)}>
              <span className="tile violet">
                <Icon size={17} />
              </span>
              <span className="col cut">
                <strong title={g.name} className="truncate">
                  {g.name}
                </strong>
                <small className="truncate">
                  {labels[g.kind]} · {g.roles.map(roleLabel).join(' / ')}
                </small>
              </span>
              <SourceLabels group={g} />
              <Indicator group={g} />
              <ChevronRight size={15} className="muted" />
            </button>
          )
        })}
        {filtered.length > limit && (
          <button className="bare accent cap-next" onClick={() => more(limit + 50)}>
            显示更多 · 还剩 {filtered.length - limit} 项
          </button>
        )}
        {!filtered.length && (
          <Empty
            icon={scanPending ? RefreshCw : Search}
            title={scanPending ? '正在检查标准目录…' : '没有匹配的能力'}
          >
            {!scanPending && (
              <button
                className="bare accent"
                onClick={() => {
                  set('')
                  select('all')
                  choose('all')
                  pick('all')
                  show('all')
                }}
              >
                清除筛选
              </button>
            )}
          </Empty>
        )}
      </section>
    </>
  )
}

export function ExportSelection({ initial, initialRole }: { initial?: string[]; initialRole?: Role } = {}) {
  const { state, catalog, modal, draft } = useApp()
  const [role, pick] = useState<Role>(initialRole || draft.role || state.options.role)
  const [ids, select] = useState(initial ?? draft.resourceIds)
  const [client, choose] = useState<Provider>(draft.provider || state.options.provider)
  const [include, pack] = useState(false)
  const [path, set] = useState(''),
    [error, fail] = useState(''),
    [busy, wait] = useState(false)
  const available = uniqueChoices(
    state.resources.filter((r) => r.enabled),
    catalog,
    ids,
  )
  const custom = available.filter(
    (r) => ids.includes(r.id) && !r.builtin && !['plugin', 'mcp'].includes(r.kind),
  )
  const rows = [...available].sort((a, b) => Number(b.role === role) - Number(a.role === role))
  async function save() {
    wait(true)
    fail('')
    try {
      set(
        await call('exportPreset', {
          role,
          resourceIds: ids,
          client,
          includeCustom: include && custom.length > 0,
        }),
      )
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  if (path)
    return (
      <Dialog
        title="组合已导出"
        onClose={() => modal(null)}
        footer={
          <>
            <Open target={{ kind: 'group', id: 'exports' }} label="打开导出目录" />
            <button className="btn primary" onClick={() => modal(null)}>
              完成
            </button>
          </>
        }
      >
        <Path path={path} />
        <small>
          {include && custom.length
            ? '请检查附件并复制整个组合目录到另一台电脑，再导入其中的 JSON。'
            : '到另一台电脑的能力中心导入此 JSON。若缺少自定义资料，请先从资料详情单独导出并核对分享范围。'}
        </small>
      </Dialog>
    )
  return (
    <Dialog
      title="导出岗位组合"
      onClose={() => {
        if (!busy) modal(null)
      }}
      footer={
        <>
          <small>已选 {ids.length} / 16</small>
          <span className="spacer" />
          <button className="btn" disabled={busy} onClick={() => modal(null)}>
            取消
          </button>
          <button className="btn primary" disabled={busy || !ids.length} onClick={save}>
            导出清单
          </button>
        </>
      }
    >
      <div className="flex wrap">
        <label>
          岗位
          <select
            className="input"
            value={role}
            onChange={(e) => {
              const r = e.target.value as Role
              pick(r)
              select(kitIds(state, r))
            }}
          >
            <RoleOptions />
          </select>
        </label>
        <label>
          推荐客户端
          <select className="input" value={client} onChange={(e) => choose(e.target.value as Provider)}>
            {Object.entries(providers).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="picker">
        {rows.map((r) => (
          <CheckBox
            key={r.id}
            value={ids.includes(r.id)}
            disabled={busy || (!ids.includes(r.id) && ids.length >= 16)}
            onChange={(yes) => {
              const prev = ids.filter(
                (i) =>
                  i !== r.id &&
                  (r.kind !== 'workflow' || !rows.some((x) => x.id === i && x.kind === 'workflow')),
              )
              select(yes ? [...prev, r.id] : prev)
            }}
          >
            {r.name}{' '}
            <small>
              {labels[r.kind]} · {r.version}
            </small>
          </CheckBox>
        ))}
      </div>
      {custom.length > 0 && (
        <div className="picker">
          <CheckBox value={include} disabled={busy} onChange={pack}>
            另附已选自定义资料 · {custom.length} 份
          </CheckBox>
        </div>
      )}
      {include && custom.length ? (
        <p className="notice warn">
          将额外复制 {custom.map((r) => r.name).join('、')}{' '}
          的完整资料目录。分享前请核对内容、隐私和许可。内置资源、插件和 MCP 不附带文件。
        </p>
      ) : (
        <small>只包含岗位、客户端、资料名称、版本和内容指纹，不含资料文件、记忆、对话和授权。</small>
      )}
      {error && (
        <p className="notice warn" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  )
}
const matchLabels = {
  ready: '可以复用',
  off: '未启用',
  other: '版本不符',
  native: '仅本机同名',
  missing: '缺少资料',
}
export function UseSelection({ result }: { result: MatchResult }) {
  const { state, modal, draft, go, updateDraft, ask, refresh, toast } = useApp()
  const [pid, choose] = useState(
    state.projects.find((p) => p.id === draft.projectId)?.id || state.projects[0]?.id || '',
  )
  const [client, select] = useState<Provider>(result.client as Provider)
  const project = state.projects.find((p) => p.id === pid)
  const ids = result.entries.filter((r) => r.state === 'ready').map((r) => r.resourceId!)
  function apply() {
    if (!project) return
    const fill = () => {
      updateDraft({
        ...draftFor(state, project),
        provider: client,
        role: result.role,
        resourceIds: ids,
        request: '',
        acceptance: [],
        mode: client === 'local' ? 'analyze' : state.options.mode,
        destination:
          client === 'local'
            ? 'managed'
            : client === 'antigravity'
              ? state.options.antigravityDestination || 'desktop'
              : state.options.destination || 'desktop',
      })
      go({ screen: 'home', focus: true })
    }
    if (draft.request.trim() || draft.ticketId)
      ask({
        title: '替换当前草稿？',
        body: <p>未发送的内容不会带入新任务。</p>,
        confirm: '替换草稿',
        accept: async () => fill(),
      })
    else fill()
  }
  return (
    <Dialog
      title="匹配本机资料"
      onClose={() => modal(null)}
      footer={
        <>
          <button className="btn" onClick={() => modal(null)}>
            关闭
          </button>
          <button
            className="btn"
            disabled={!ids.length || ids.length !== result.entries.length}
            onClick={() =>
              ask({
                title: '将组合保存为本机岗位方案？',
                body: (
                  <p>
                    更新{roleLabel(result.role)}的默认选择，共 {ids.length} 份。保留项目偏好和现有授权。
                  </p>
                ),
                confirm: '确认保存方案',
                accept: async () => {
                  await call('roleKit', { role: result.role, resourceIds: ids })
                  await refresh()
                  toast('已保存本机岗位方案，未新增客户端授权。')
                  go({ screen: 'assets', id: 'kits', role: result.role })
                },
              })
            }
          >
            保存为岗位方案
          </button>
          <button className="btn primary" disabled={!project || !ids.length} onClick={apply}>
            带入草稿 · {ids.length} 项
          </button>
        </>
      }
    >
      <div className="flex wrap">
        <b>{roles[result.role]}</b>
        <small>
          {ids.length} / {result.entries.length} 项内容一致
        </small>
      </div>
      <label>
        本机项目
        <select className="input" value={pid} onChange={(e) => choose(e.target.value)}>
          {state.projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        执行客户端
        <select className="input" value={client} onChange={(e) => select(e.target.value as Provider)}>
          {Object.entries(providers).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
      <div className="source-list">
        {result.entries.map((x) => (
          <div className="source-detail flex" key={x.kind + x.digest}>
            <b>{x.name}</b>
            <small>{x.version}</small>
            {x.attachment && (
              <button
                className="bare accent"
                onClick={() =>
                  ask({
                    title: '登记随附资料？',
                    confirm: '登记并检查',
                    body: <p>将核对 {x.name} 的文件内容并登记为停用版本。请检查通过后启用。不会运行附件。</p>,
                    accept: async () => {
                      const r = await call('importSupplement', {
                        source: result.source,
                        kind: x.kind,
                        digest: x.digest,
                      })
                      await refresh()
                      go({ screen: 'file', kind: r.kind, id: r.id })
                    },
                  })
                }
              >
                登记附件
              </button>
            )}
            <span className="spacer" />
            <span className={'tag ' + (x.state === 'ready' ? 's-accepted' : 's-blocked')}>
              {matchLabels[x.state]}
            </span>
          </div>
        ))}
      </div>
      {!project && <small>无需工程即可保存方案。要带入任务草稿，请先添加本机项目。</small>}
      {ids.length !== result.entries.length && (
        <small>只带入已启用且内容一致的资料。请先核对未匹配项，按需导入对应版本。</small>
      )}
    </Dialog>
  )
}

export function ProjectInspector() {
  const { state, draft, modal } = useApp()
  const [pid, pick] = useState(
    state.projects.find((p) => p.id === draft.projectId)?.id || state.projects[0]?.id || '',
  )
  const [data, set] = useState<ProjectCheck>(),
    [error, fail] = useState('')
  const [busy, wait] = useState(false)
  async function check() {
    wait(true)
    fail('')
    set(undefined)
    try {
      set(await call('projectCheck', pid))
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  return (
    <Dialog
      title="项目体检"
      onClose={() => modal(null)}
      footer={
        <>
          <button className="btn" onClick={() => modal(null)}>
            关闭
          </button>
          <button className="btn primary" disabled={busy || !pid} onClick={check}>
            <ClipboardCheck size={16} />
            {busy ? '检查中…' : '开始检查'}
          </button>
        </>
      }
    >
      <label>
        选择项目
        <select
          className="input"
          disabled={busy}
          value={pid}
          onChange={(e) => {
            pick(e.target.value)
            set(undefined)
            fail('')
          }}
        >
          {state.projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      {!pid && <small>请先添加工程。</small>}
      {data && (
        <>
          <div className="source-list">
            {[
              ['工程', data.stack + ' · ' + data.vcs],
              ['包管理器', data.manager],
              ['入口文件', data.files.join('、')],
              ['规则', data.rules.join('、')],
              ['脚本', data.scripts.join('、')],
            ].map(([k, v]) => (
              <div className="source-detail flex" key={k}>
                <small>{k}</small>
                <span className="spacer" />
                <b>{v || '未发现'}</b>
              </div>
            ))}
          </div>
          {data.warnings.map((s) => (
            <p key={s} className="notice warn">
              {s}
            </p>
          ))}
        </>
      )}
      <small>仅检查根目录文件及脚本名称，不运行工程命令。</small>
      {error && (
        <p className="notice warn" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  )
}
export function InspectorButton() {
  const { modal } = useApp()
  return (
    <button className="btn" onClick={() => modal(<ProjectInspector />)}>
      <FileCheck2 size={16} />
      检查项目
    </button>
  )
}
export function ServiceEntry() {
  return (
    <div className="flex wrap">
      <ClientButton />
      <small>选择工程和岗位，在接入窗口里检测本机工具。</small>
    </div>
  )
}
