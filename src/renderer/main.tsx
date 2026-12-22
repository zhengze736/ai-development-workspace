import { MemoryPage } from './memory'
import { AssetBank } from './asset-bank'
import { lazy, Suspense } from 'react'
const OrcaPage = lazy(() => import('./orca').then((m) => ({ default: m.OrcaPage })))
import { Brain, Layers3, LibraryBig, GitBranch } from 'lucide-react'
import { UpdateButton } from './updates'
import { CapabilityCenter } from './catalog'
import type { Catalog } from '../shared/catalog'
import appMark from '../brand/AI-Development-Workspace-Icon.svg'
import { Network, NotebookText, Inbox, PackageCheck } from 'lucide-react'
import { draftFor, Settings } from './settings'
import { providers } from '../shared/workspace'
import { KnowledgePage, TicketsPage, DeliveryPage } from './team'
import { createRoot } from 'react-dom/client'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  SquareTerminal,
  FolderKanban,
  LayoutDashboard,
  ClipboardList,
  ListChecks,
  Boxes,
  BookOpen,
  PanelLeft,
  Workflow,
  Package,
  PanelLeftClose,
  Settings2,
  FolderOpen,
  Search,
  Plus,
  ChevronRight,
  CheckCircle2,
  AlertCircle,
  X,
  CornerDownLeft,
  Command,
  LoaderCircle,
} from 'lucide-react'
import { active, labels, type State, type Input, type Kind } from '../shared/model'
import {
  AppContext,
  stamp,
  summaryClientLabel,
  Dialog,
  call,
  useApp,
  type Nav,
  type Screen,
  type WorkspaceContext,
  type Icon,
} from './ui'
import { Home, Projects, ProjectView, TaskList } from './workspace'
import { Library, ResourceDetail, Help } from './library'
const TaskView = lazy(() => import('./task').then((m) => ({ default: m.TaskView })))
import './theme.css'
import './screens.css'
import './workspace-v2.css'
import './memory.css'
import './task-center.css'
import './catalog.css'
import './asset-bank.css'
import './experience.css'
import './quality.css'
import { clientBadge } from '../shared/health'
import { ChevronDown, Ellipsis } from 'lucide-react'

const screens: Record<Screen, string> = {
  home: '工作台',
  assets: '研发资产库',
  orca: 'Orca 协作',
  catalog: '能力中心',
  projects: '项目',
  project: '项目详情',
  tasks: '任务',
  review: '验收',
  task: '任务详情',
  library: '资源库',
  file: '资料详情',
  settings: 'AI 与设置',
  help: '使用指南',
  knowledge: '项目知识',
  memory: '个人记忆',
  tickets: '协作收单',
  delivery: '交付与回滚',
}
const menu: [Screen, string, Icon, Kind?][] = [
  ['home', '工作台', LayoutDashboard],
  ['assets', '研发资产库', LibraryBig],
  ['projects', '项目', FolderKanban],
  ['orca', 'Orca 协作', GitBranch],
  ['tasks', '全部任务', ClipboardList],
  ['review', '待验收', ListChecks],
  ['memory', '个人记忆', Brain],
  ['knowledge', '项目知识', NotebookText],
  ['tickets', '协作收单', Inbox],
  ['delivery', '交付与回滚', PackageCheck],
  ['catalog', '能力中心', Layers3],
  ['library', '工作流', Workflow, 'workflow'],
  ['library', '组件库', Package, 'components'],
  ['library', '样式与素材', Boxes, 'styles'],
  ['library', 'Skills', SquareTerminal, 'skill'],
  ['library', '插件', Command, 'plugin'],
  ['library', 'MCP 服务', Network, 'mcp'],
]
function findDraft(s: State) {
  return draftFor(s, s.projects[0])
}
function Confirm({ value }: { value: Parameters<WorkspaceContext['ask']>[0] }) {
  const { modal, toast } = useApp()
  const [busy, set] = useState(false)
  const close = () => {
    if (!busy) modal(null)
  }
  return (
    <Dialog
      title={value.title}
      onClose={close}
      footer={
        <>
          <button className="btn" disabled={busy} onClick={close}>
            取消
          </button>
          <button
            className={'btn ' + (value.danger ? 'danger' : 'primary')}
            disabled={busy}
            onClick={async () => {
              set(true)
              try {
                await value.accept()
                modal(null)
              } catch (e) {
                toast((e as Error).message, true)
                set(false)
                modal(null)
              }
            }}
          >
            {busy ? '处理中…' : value.confirm}
          </button>
        </>
      }
    >
      {value.body}
    </Dialog>
  )
}
function Finder() {
  const { go, state, modal, catalog } = useApp()
  const [search, set] = useState('')
  const hits: { text: string; desc: string; target: Nav }[] = [
    ...state.projects.map((p) => ({
      text: p.name,
      desc: '项目 · ' + p.path,
      target: { screen: 'project' as const, id: p.id },
    })),
    ...state.tasks.map((t) => ({
      text: t.title,
      desc: ['任务', summaryClientLabel(t), t.project, stamp(t.updated, true)].join(' · '),
      target: { screen: 'task' as const, id: t.id },
    })),
    ...(catalog
      ? catalog.items.map((g) => ({
          text: g.name,
          desc: labels[g.kind] + ' · ' + g.entries.length + ' 个来源',
          target:
            g.entries.length === 1 && g.entries[0].resourceId
              ? { screen: 'file' as const, kind: g.kind, id: g.entries[0].resourceId }
              : { screen: 'catalog' as const, id: g.id },
        }))
      : state.resources.map((r) => ({
          text: r.name,
          desc: labels[r.kind] + ' · ' + r.version,
          target: { screen: 'file' as const, kind: r.kind, id: r.id },
        }))),
    ...menu.map(([screen, text, , kind]) => ({ text, desc: '导航', target: { screen, kind } })),
  ]
    .filter((x) => (x.text + x.desc).toLowerCase().includes(search.trim().toLowerCase()))
    .slice(0, 25)
  return (
    <Dialog title="搜索工作区" onClose={() => modal(null)}>
      <input
        autoFocus
        className="input"
        value={search}
        placeholder="搜索项目、任务或资料"
        aria-label="搜索工作区"
        onChange={(e) => set(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && hits[0] && !e.nativeEvent.isComposing) go(hits[0].target)
        }}
      />
      <div className="search-results">
        {hits.map((x, i) => (
          <button key={i} onClick={() => go(x.target)}>
            <span>
              <b>{x.text}</b>
              <small>{x.desc}</small>
            </span>
            <CornerDownLeft size={15} />
          </button>
        ))}
        {!hits.length && <p>没有匹配的项目、任务或资料。</p>}
      </div>
    </Dialog>
  )
}
function Shell({ collapse, setCollapse }: { collapse: boolean; setCollapse: (b: boolean) => void }) {
  const { nav, state, go, modal, tryRun, draft } = useApp()
  const currentTask = nav.screen === 'task' ? state.tasks.find((t) => t.id === nav.id) : undefined
  const provider = currentTask?.provider || draft.provider || state.options.provider
  const connection = state.connections[provider]
  const [expanded, expand] = useState(() => localStorage.getItem('workspace-navigation') === 'full')
  const [, refreshBadge] = useState(0)
  useEffect(() => {
    const id = setInterval(() => refreshBadge(Date.now()), 30000)
    return () => clearInterval(id)
  }, [])
  const label = clientBadge(
    provider,
    connection,
    !!(currentTask?.desktop || (!currentTask && draft.destination === 'desktop')),
  )
  const desktopError =
    (provider === 'deepseek' || provider === 'codex') &&
    (currentTask?.desktop || (nav.screen === 'home' && draft.destination === 'desktop'))
      ? connection.desktopIssue
      : undefined
  const isAgyDraft = nav.screen === 'home' && provider === 'antigravity' && draft.destination === 'desktop'
  const counter = state.tasks.filter((t) => t.status === 'review').length
  const page = nav.screen
  const parent =
    page === 'file'
      ? { screen: 'library' as const, kind: nav.kind }
      : page === 'task'
        ? { screen: 'tasks' as const }
        : page === 'project'
          ? { screen: 'projects' as const }
          : null
  const entry = (item: (typeof menu)[number]) => {
    const [screen, label, Symbol, kind] = item
    const on = (parent?.screen || page) === screen && kind === nav.kind
    return (
      <button
        className={'nav-link' + (on ? ' on' : '')}
        aria-current={on ? 'page' : undefined}
        key={label}
        title={label}
        aria-label={screen === 'review' && counter > 0 ? label + ' ' + counter : label}
        onClick={() => go({ screen, kind })}
      >
        <Symbol size={18} />
        <span>{label}</span>
        {screen === 'review' && counter > 0 && <b>{counter}</b>}
      </button>
    )
  }
  const view = () => {
    switch (nav.screen) {
      case 'tickets':
        return <TicketsPage />
      case 'memory':
        return <MemoryPage />
      case 'knowledge':
        return <KnowledgePage />
      case 'delivery':
        return <DeliveryPage />
      case 'orca':
        return (
          <Suspense fallback={<div className="loading">正在打开 Orca 协作…</div>}>
            <OrcaPage />
          </Suspense>
        )
      case 'assets':
        return <AssetBank key={(nav.id || 'list') + (nav.role || 'all') + (nav.projectId || '')} />
      case 'home':
        return <Home simple={!expanded} />
      case 'projects':
        return <Projects />
      case 'project':
        return <ProjectView />
      case 'tasks':
      case 'review':
        return <TaskList review={nav.screen === 'review'} />
      case 'catalog':
        return <CapabilityCenter />
      case 'library':
        return <Library key={nav.kind + (nav.role || '')} />
      case 'file':
        return <ResourceDetail key={nav.id} />
      case 'settings':
        return <Settings key={nav.id || 'providers'} />
      case 'help':
        return <Help />
      case 'task':
        return (
          <Suspense fallback={<div className="loading">正在读取任务…</div>}>
            <TaskView key={nav.id} />
          </Suspense>
        )
    }
  }
  const running = state.tasks.filter((t) => active(t.status)).length
  return (
    <div
      className={'shell ' + state.options.density + (collapse ? ' narrow' : '')}
      style={{ '--adw-scale': state.options.scale / 100 } as React.CSSProperties}
    >
      <aside>
        <div className="brand">
          <img width="39" height="39" src={appMark} alt="" />
          <strong>AI Workspace</strong>
        </div>
        <nav aria-label="主菜单">
          <div className="nav-group">
            {[menu[0], menu[2], menu[4], menu[1]].map(entry)}
            {!!counter && entry(menu[5])}
            <button
              className="nav-link"
              aria-label={expanded ? '收起更多功能' : '展开更多功能'}
              title={expanded ? '收起更多功能' : '展开更多功能'}
              aria-expanded={expanded}
              onClick={() => {
                expand(!expanded)
                localStorage.setItem('workspace-navigation', expanded ? 'simple' : 'full')
              }}
            >
              <Ellipsis size={18} />
              <span>{expanded ? '收起更多功能' : '更多功能'}</span>
              <ChevronDown className="disclose" size={14} />
            </button>
          </div>
          {expanded && (
            <>
              <div className="nav-group nav-shortcuts">
                {menu
                  .slice(3, 10)
                  .filter(([s]) => s !== 'tasks' && !(counter && s === 'review'))
                  .map(entry)}
              </div>
              <div className="nav-hint">能力与分类</div>
              <div className="nav-group">{menu.slice(10).map(entry)}</div>
            </>
          )}
        </nav>
        <div className="nav-bottom">
          {expanded && (
            <button
              className="nav-link"
              title="打开资料目录"
              aria-label="打开资料目录"
              onClick={() => tryRun(() => call('open', { kind: 'home' }))}
            >
              <FolderOpen size={18} />
              <span>资料目录</span>
            </button>
          )}
          {expanded && entry(['help', '使用指南', BookOpen])}
          {entry(['settings', 'AI 与设置', Settings2])}
        </div>
      </aside>
      <div className="surface">
        <header>
          <button className="icon" onClick={() => setCollapse(!collapse)} aria-label="切换侧栏">
            {collapse ? <PanelLeft size={18} /> : <PanelLeftClose size={18} />}
          </button>
          <div className="crumb">
            <span>个人空间</span>
            <ChevronRight size={13} />
            {parent && (
              <>
                <button className="bare" onClick={() => go(parent)}>
                  {nav.kind ? labels[nav.kind] : screens[parent.screen]}
                </button>
                <ChevronRight size={13} />
              </>
            )}
            <b>{nav.kind && !parent ? labels[nav.kind] : screens[page]}</b>
          </div>
          <div className="spacer" />
          {page !== 'settings' && state.approvals.length === 0 && !running && <UpdateButton compact />}
          {state.approvals.length > 0 ? (
            <button
              className="bare approval-link"
              onClick={() => {
                const target = state.approvals[0].taskId
                if (nav.screen === 'task' && nav.id === target)
                  document.getElementById('pending-tool')?.scrollIntoView({ block: 'center' })
                else go(state.approvals.length === 1 ? { screen: 'task', id: target } : { screen: 'tasks' })
              }}
            >
              <AlertCircle size={15} />
              {state.approvals.length} 项待确认
            </button>
          ) : (
            running > 0 && (
              <button className="bare accent" onClick={() => go({ screen: 'tasks' })}>
                <LoaderCircle className="spin" size={15} />
                {running} 项运行中
              </button>
            )
          )}
          <button className="search-btn" title="搜索" onClick={() => modal(<Finder />)}>
            <Search size={15} />
            搜索 <kbd>Ctrl K</kbd>
          </button>
          <button
            className={isAgyDraft ? 'connection draft-mode' : 'connection'}
            onClick={() => go({ screen: 'settings', id: provider })}
            title={
              isAgyDraft
                ? '在反重力应用内确认发送，CLI 状态见设置'
                : desktopError || connection.error || connection.info
            }
          >
            <i className={['已登录', '已验证', '桌面已验证', '扩展已连接'].includes(label) ? 'online' : ''} />
            {providers[provider]} {label}
          </button>
          {page !== 'home' && (
            <button className="btn primary compact" onClick={() => go({ screen: 'home', focus: true })}>
              <Plus size={16} />
              新任务
            </button>
          )}
        </header>
        <main key={nav.screen + nav.id + nav.kind}>
          <div className="content">
            {state.alerts.map((text) => (
              <div className="notice warn" key={text}>
                {text}
              </div>
            ))}
            {view()}
          </div>
        </main>
      </div>
    </div>
  )
}
function App() {
  const [state, setState] = useState<State>()
  const [catalog, inventory] = useState<Catalog>()
  const [scanPending, pending] = useState(false),
    [scanIssue, issue] = useState('')
  const scanSerial = useRef(0)
  const scanCatalog = useCallback(async (force = false) => {
    const n = ++scanSerial.current
    pending(true)
    issue('')
    try {
      const next = await call('capabilities', { force })
      if (n === scanSerial.current) inventory(next)
    } catch (e) {
      if (n === scanSerial.current) issue((e as Error).message)
    } finally {
      if (n === scanSerial.current) pending(false)
    }
  }, [])
  const signature =
    state &&
    JSON.stringify([
      state.projects.map((p) => [p.id, p.path]),
      state.resources.map((r) => [r.id, r.role, r.enabled, r.digest]),
    ])
  useEffect(() => {
    if (signature) void scanCatalog()
  }, [signature, scanCatalog])
  useEffect(() => {
    const update = () => {
      if (catalog && Date.now() - catalog.updated > 60000) void scanCatalog()
    }
    window.addEventListener('focus', update)
    return () => window.removeEventListener('focus', update)
  }, [catalog, scanCatalog])
  const [nav, navigate] = useState<Nav>({ screen: 'home' })
  const [draft, updateDraft] = useState<Input>()
  const [popup, modal] = useState<ReactNode>(null)
  const [note, setNote] = useState<{ message: string; error: boolean }>()
  const [collapse, setCollapse] = useState(localStorage.getItem('nav') === 'closed')
  const timer = useRef<number>(0)
  const refresh = useCallback(async () => {
    const s = await call('state')
    setState(s)
    updateDraft((d) => d || findDraft(s))
  }, [])
  const toast = useCallback((message: string, error = false) => {
    setNote({ message, error })
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setNote(undefined), error ? 9000 : 3600)
  }, [])
  useEffect(() => {
    let delay = 0
    void refresh().catch((e) => toast(e.message, true))
    const off = window.workspace.listen(() => {
      if (!delay)
        delay = window.setTimeout(() => {
          delay = 0
          void refresh().catch((e) => toast(e.message, true))
        }, 220)
    })
    const key = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.key.toLowerCase() === 'k' && !document.querySelector('dialog')) {
        event.preventDefault()
        modal(<Finder />)
      }
    }
    window.addEventListener('keydown', key)
    return () => {
      off()
      clearTimeout(delay)
      window.removeEventListener('keydown', key)
    }
  }, [refresh, toast])
  if (!state || !draft) return <div className="loading">{note?.message || '正在打开工作区…'}</div>
  async function tryRun<T>(op: () => Promise<T>, success?: (v: T) => void) {
    try {
      const value = await op()
      success?.(value)
      return value
    } catch (e) {
      toast((e as Error).message, true)
      return undefined
    }
  }
  function go(target: Nav) {
    modal(null)
    navigate(target)
  }
  function add() {
    void tryRun(async () => {
      const path = await call('choose', { kind: 'dir' })
      if (!path) return
      const p = await call('project', path)
      await refresh()
      updateDraft((d) => ({
        ...draftFor(state!, p),
        ...(!p.provider && d?.provider
          ? { provider: d.provider, destination: d.destination, mode: d.mode, plain: d.plain }
          : {}),
        request: d?.ticketId ? '' : d?.request || '',
        acceptance: d?.ticketId ? [] : d?.acceptance || [],
        resourceIds:
          p.preferred || state!.kits.some((k) => k.role === (p.role || state!.options.role))
            ? draftFor(state!, p).resourceIds
            : d!.resourceIds,
        script: undefined,
        approval: undefined,
        page: undefined,
      }))
      if (nav.screen !== 'home') go({ screen: 'project', id: p.id })
      toast('已添加 ' + p.name)
    })
  }
  const value: WorkspaceContext = {
    catalog,
    scanPending,
    scanIssue,
    scanCatalog,
    state,
    nav,
    go,
    refresh,
    tryRun,
    toast,
    draft,
    updateDraft: (d) =>
      updateDraft({
        ...d,
        requiredComponents:
          d.mode === 'develop'
            ? d.requiredComponents?.filter((r) => d.resourceIds.includes(r.resourceId))
            : undefined,
      }),
    clearDraft: () => {
      void call('state').then((s) => updateDraft(findDraft(s)))
    },
    ask: (v) => modal(<Confirm value={v} />),
    modal,
    add,
  }
  return (
    <AppContext.Provider value={value}>
      <Shell
        collapse={collapse}
        setCollapse={(v) => {
          setCollapse(v)
          localStorage.setItem('nav', v ? 'closed' : 'open')
        }}
      />
      {popup}
      {note && (
        <div className={'toast' + (note.error ? ' error' : '')} role={note.error ? 'alert' : 'status'}>
          {note.error ? <AlertCircle size={17} /> : <CheckCircle2 size={17} />}
          <span>{note.message}</span>
          <button className="icon sm" aria-label="关闭提示" onClick={() => setNote(undefined)}>
            <X size={14} />
          </button>
        </div>
      )}
    </AppContext.Provider>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
