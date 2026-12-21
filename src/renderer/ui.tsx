import {
  useContext,
  createContext,
  useEffect,
  useId,
  useRef,
  type ReactNode,
  type ComponentType,
} from 'react'
import {
  X,
  Check,
  Copy,
  FolderOpen,
  AlertTriangle,
  CheckCheck,
  Clock3,
  CircleDashed,
  Pause,
  LoaderCircle,
  ChevronRight,
} from 'lucide-react'
import {
  primaryId,
  widgetId,
  active,
  statuses,
  type Status,
  type State,
  type Summary,
  type OpenTarget,
  type Kind,
  type Resource,
  type Input,
} from '../shared/model'
import { providers, type Provider } from '../shared/workspace'

export const taskClientName = (provider?: Provider) =>
  provider === 'deepseek' ? 'DeepSeek' : provider ? providers[provider] : '客户端未记录'

export function summaryClientLabel(t: Summary) {
  if (t.localChecksOnly) return '仅本机'
  return t.members?.length ? t.members.map(taskClientName).join(' / ') : taskClientName(t.provider)
}
export function SummaryClient({ task: t }: { task: Summary }) {
  if (!t.localChecksOnly && !t.members?.length) return <TaskClient provider={t.provider} />
  const label = summaryClientLabel(t)
  return (
    <span className="task-client co-member-summary" title={label}>
      {label}
    </span>
  )
}
export function TaskClient({ provider }: { provider?: Provider }) {
  return (
    <span
      className="task-client"
      data-client={provider || 'unknown'}
      title={provider ? '最近执行客户端 · ' + providers[provider] : '历史记录中没有客户端信息'}
    >
      {taskClientName(provider)}
    </span>
  )
}

export type Screen =
  | 'home'
  | 'projects'
  | 'tasks'
  | 'review'
  | 'settings'
  | 'memory'
  | 'knowledge'
  | 'tickets'
  | 'delivery'
  | 'task'
  | 'project'
  | 'assets'
  | 'orca'
  | 'catalog'
  | 'library'
  | 'file'
  | 'help'
export type Nav = {
  projectId?: string
  screen: Screen
  id?: string
  kind?: Kind
  focus?: boolean
  resources?: string[]
  role?: import('../shared/workspace').Role
}
export type WorkspaceContext = {
  catalog?: import('../shared/catalog').Catalog
  scanPending: boolean
  scanIssue: string
  scanCatalog: (force?: boolean) => Promise<void>
  state: State
  nav: Nav
  go: (nav: Nav) => void
  refresh: () => Promise<void>
  add: () => void
  toast: (message: string, error?: boolean) => void
  tryRun: <T>(op: () => Promise<T>, success?: (value: T) => void) => Promise<T | undefined>
  ask: (question: {
    title: string
    body: ReactNode
    confirm: string
    accept: () => Promise<void>
    danger?: boolean
  }) => void
  modal: (view: ReactNode) => void
  draft: Input
  updateDraft: (d: Input) => void
  clearDraft: () => void
}
export const AppContext = createContext<WorkspaceContext>(null!)
export const useApp = () => useContext(AppContext)
export const call = window.workspace.call
export function preferences(s: State, projectId: string) {
  const project = s.projects.find((p) => p.id === projectId)
  const preset = project?.preferred ?? [primaryId, widgetId]
  return preset.filter((id) => s.resources.some((r) => r.id === id && r.enabled))
}
export type Icon = ComponentType<{ size?: number; strokeWidth?: number; className?: string }>
export function stamp(ts: number, full = false) {
  const d = new Date(ts),
    now = new Date()
  return (
    (full || d.toDateString() !== now.toDateString()
      ? d.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' }) + ' '
      : '') + d.toTimeString().slice(0, 5)
  )
}
export function Path({ path }: { path: string }) {
  const { tryRun, toast } = useApp()
  return (
    <span className="path">
      <span title={path}>{path}</span>
      <button
        className="icon sm"
        title="复制路径"
        aria-label="复制路径"
        onClick={() =>
          tryRun(
            () => call('copy', path),
            () => toast('已复制路径'),
          )
        }
      >
        <Copy size={14} />
      </button>
    </span>
  )
}
export function Open({
  target,
  label = '打开目录',
  small = false,
}: {
  target: OpenTarget
  label?: string
  small?: boolean
}) {
  const { tryRun } = useApp()
  return (
    <button
      className={small ? 'icon' : 'btn'}
      title={label}
      aria-label={label}
      onClick={() => tryRun(() => call('open', target))}
    >
      <FolderOpen size={16} />
      {!small && label}
    </button>
  )
}
export function Title({
  text,
  description,
  children,
}: {
  text: string
  description?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="title">
      <div>
        <h1>{text}</h1>
        {description && <div className="subtitle">{description}</div>}
      </div>
      <div className="actions">{children}</div>
    </div>
  )
}
export function Section({
  title,
  children,
  action,
  styleName = '',
}: {
  title: string
  action?: ReactNode
  children: ReactNode
  styleName?: string
}) {
  return (
    <section className={'panel ' + styleName}>
      <div className="section-head">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}
export function Empty({
  icon: Symbol,
  title,
  detail,
  children,
}: {
  icon: Icon
  title: string
  detail?: string
  children?: ReactNode
}) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Symbol size={24} />
      </div>
      <b>{title}</b>
      {detail && <span>{detail}</span>}
      {children}
    </div>
  )
}
export function StatusTag({ value }: { value: Status }) {
  const Symbol = active(value)
    ? LoaderCircle
    : value === 'accepted' || value === 'replied'
      ? CheckCheck
      : value === 'review'
        ? Clock3
        : value === 'paused'
          ? Pause
          : ['blocked', 'failed', 'interrupted', 'rejected'].includes(value)
            ? AlertTriangle
            : CircleDashed
  return (
    <span className={'tag s-' + value}>
      <Symbol size={13} className={active(value) ? 'spin' : ''} />
      {statuses[value]}
    </span>
  )
}
export function Dialog({
  title,
  children,
  footer,
  onClose,
  wide = false,
}: {
  title: string
  children: ReactNode
  footer?: ReactNode
  onClose: () => void
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null),
    id = useId()
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={wide ? 'wide' : ''}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onMouseDown={(e) => {
        if (e.currentTarget === e.target) {
          const rect = e.currentTarget.getBoundingClientRect()
          if (e.clientX < rect.x || e.clientX > rect.right || e.clientY < rect.y || e.clientY > rect.bottom)
            onClose()
        }
      }}
    >
      <div className="dialog-head">
        <h2 id={id}>{title}</h2>
        <button className="icon" aria-label="关闭" onClick={onClose}>
          <X size={18} />
        </button>
      </div>
      <div className="dialog-body">{children}</div>
      {footer && <div className="dialog-footer">{footer}</div>}
    </dialog>
  )
}
export function CheckBox({
  value,
  onChange,
  children,
  disabled = false,
}: {
  value: boolean
  onChange: (v: boolean) => void
  children: ReactNode
  disabled?: boolean
}) {
  return (
    <label className="checkrow">
      <input
        type="checkbox"
        checked={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="box">{value && <Check size={12} strokeWidth={3} />}</span>
      {children}
    </label>
  )
}
export function OpenResource({ item }: { item: Resource }) {
  const { go } = useApp()
  return (
    <button className="resource-link" onClick={() => go({ screen: 'file', id: item.id, kind: item.kind })}>
      <span>{item.name}</span>
      <small>v{item.version}</small>
      <ChevronRight size={14} />
    </button>
  )
}
