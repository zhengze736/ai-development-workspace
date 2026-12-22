import { lazy as lazyJourney, Suspense as JourneyBoundary } from 'react'
const CrewEntry = lazyJourney(() => import('./coordination').then((m) => ({ default: m.CrewEntry })))
const LinkTeam = lazyJourney(() => import('./coordination').then((m) => ({ default: m.LinkTeam })))
const ToolAccess = lazyJourney(() => import('./station').then((m) => ({ default: m.ToolAccess })))
import { Layers } from 'lucide-react'
const JourneyButton = lazyJourney(() => import('./journey').then((m) => ({ default: m.JourneyButton })))
import { MatchPanel } from './matching'
import { uniqueChoices } from '../shared/catalog'
import { ClientButton } from './client-access'
import { DeleteTask, RestoreTask, LinkCodex, TrackButton } from './task-actions'
import { AntigravityDraft } from './antigravity-draft'
import { RecallPreview, GraphPanel, StartupStatus } from './memory'
import { providers, roleLabel, isMessage, isGreeting, supportsDesktop } from '../shared/workspace'
import { AddProjectButton, TaskSelectors, InstallDeps, draftFor } from './settings'
import { useState, useEffect, useRef } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  ArrowUp,
  ChevronDown,
  Plus,
  Search,
  FolderOpen,
  FolderPlus,
  FileCheck2,
  MessagesSquare,
  Play,
  BookOpen,
  Workflow,
  Paperclip,
  CheckSquare2,
  SquareTerminal,
  PencilLine,
  Code2,
  GitBranch,
  Rows3,
  Inbox,
  RefreshCw,
  Trash2,
  ChevronRight,
  Check,
  ClipboardList,
  ShieldCheck,
  Clock3,
  TriangleAlert,
} from 'lucide-react'
import {
  labels,
  active,
  primaryId,
  type Project,
  type Resource,
  type Input,
  type Summary,
  type Script,
} from '../shared/model'
import {
  useApp,
  stamp,
  call,
  StatusTag,
  SummaryClient,
  summaryClientLabel,
  Open,
  Path,
  Title,
  Empty,
  Section,
  CheckBox,
  Dialog,
} from './ui'

import { FollowLabel } from './follow-panel'
import { Activity } from 'lucide-react'
export function TaskRows({ items }: { items: Summary[] }) {
  const { go, state } = useApp()
  return (
    <div className="rows">
      {items.map((t) => (
        <div className="task-entry" key={t.id}>
          <button
            className="row task-row"
            disabled={!!t.deletedAt}
            onClick={() => go({ screen: 'task', id: t.id })}
          >
            <span className="tile">
              {t.tracked ? (
                <MessagesSquare size={17} />
              ) : t.mode === 'analyze' ? (
                <Search size={17} />
              ) : (
                <Code2 size={18} />
              )}
            </span>
            <span className="col cut">
              <span className="task-heading">
                <strong className="truncate" title={t.title}>
                  {t.title}
                </strong>
                {t.flow && <small className="muted">{t.flow === 'room' ? '讨论' : '联合任务'}</small>}
                <SummaryClient task={t} />
              </span>
              <small>
                {t.project} · {t.deletedAt ? '删除于 ' + stamp(t.deletedAt, true) : stamp(t.updated, true)}
                {t.tracked ? ' · 已关联' : t.checks ? ' · ' + t.passed + '/' + t.checks + ' 检查' : ''}
                <FollowLabel task={t} />
              </small>
            </span>
            {state.approvals.some((p) => p.taskId === t.id) ? (
              <span className="tag s-blocked">等待确认</span>
            ) : t.replyPending ? (
              <span className="tag s-blocked">待核对回复</span>
            ) : (
              <StatusTag value={t.status} />
            )}
            {!t.deletedAt && <ChevronRight size={15} className="muted" />}
          </button>
          {t.deletedAt ? <RestoreTask id={t.id} /> : <DeleteTask task={t} compact />}
        </div>
      ))}
    </div>
  )
}
function ProjectRows({ items }: { items: Project[] }) {
  const { go } = useApp()
  return (
    <div className="rows">
      {items.map((p) => (
        <button className="row" key={p.id} onClick={() => go({ screen: 'project', id: p.id })}>
          <span className="tile violet">
            <FolderOpen size={18} />
          </span>
          <span className="col cut">
            <strong>{p.name}</strong>
            <small>
              {p.stack} · {p.vcs}
            </small>
          </span>
          <ChevronRight size={15} className="muted" />
        </button>
      ))}
    </div>
  )
}
function TitleLink({ onClick, text = '查看全部' }: { onClick: () => void; text?: string }) {
  return (
    <button className="bare muted" onClick={onClick}>
      {text}
      <ChevronRight size={13} />
    </button>
  )
}
function AssetsPicker({
  items,
  input,
  save,
}: {
  items: Resource[]
  input: Input
  save: (ids: string[]) => void
}) {
  const { modal } = useApp()
  const [ids, set] = useState(input.resourceIds)
  const [q, query] = useState('')
  const list = items.filter(
    (r) =>
      r.enabled &&
      r.kind !== 'workflow' &&
      (roleLabel(r.role) + labels[r.kind] + r.name + r.description).toLowerCase().includes(q.toLowerCase()),
  )
  return (
    <Dialog
      title="本次任务使用的资料"
      onClose={() => modal(null)}
      footer={
        <>
          <button
            className="bare muted"
            onClick={() => set(ids.filter((id) => items.find((r) => r.id === id)?.kind === 'workflow'))}
          >
            清空附加资料
          </button>
          <div className="spacer" />
          <button
            className="btn primary"
            onClick={() => {
              save(ids)
              modal(null)
            }}
          >
            确定选择
          </button>
        </>
      }
    >
      <input
        className="input"
        placeholder="搜索已启用的资料"
        aria-label="搜索资料"
        value={q}
        onChange={(e) => query(e.target.value)}
      />
      <div className="picker">
        {list.map((r) => (
          <CheckBox
            key={r.id}
            value={ids.includes(r.id)}
            onChange={(v) => set(v ? [...ids, r.id] : ids.filter((i) => i !== r.id))}
          >
            <span className="col">
              <b>
                {r.name}{' '}
                <small>
                  {roleLabel(r.role)} · {labels[r.kind]} · {r.version}
                </small>
              </b>
              <small>{r.description}</small>
            </span>
          </CheckBox>
        ))}
        {!list.length && <p>没有匹配的已启用资料。</p>}
      </div>
    </Dialog>
  )
}
function CheckSetup({
  input,
  project,
  scripts,
  onSave,
}: {
  input: Input
  project: Project
  scripts: Script[]
  onSave: (d: Input) => void
}) {
  const { modal } = useApp()
  const [criteria, c] = useState(input.acceptance.join('\n'))
  const [script, s] = useState(input.script || '')
  const [url, u] = useState(input.page?.url || '')
  const [value, v] = useState(input.page?.text || '')
  const current = scripts.find((t) => t.name === script)
  const dev = input.mode === 'develop'
  return (
    <Dialog
      title="验收设置"
      onClose={() => modal(null)}
      footer={
        <>
          <button className="btn" onClick={() => modal(null)}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={
              (!!url.trim() && !value.trim()) || (!url.trim() && !!value.trim()) || (!!script && !current)
            }
            onClick={() => {
              onSave({
                ...input,
                plain: undefined,
                acceptance: criteria
                  .split('\n')
                  .map((l) => l.trim())
                  .filter(Boolean),
                script: script || undefined,
                approval: current?.fingerprint,
                page: url.trim() ? { url: url.trim(), text: value.trim() } : undefined,
              })
              modal(null)
            }}
          >
            保存设置
          </button>
        </>
      }
    >
      <label>
        验收条件 <small>每行一条，留空时使用原始需求</small>
        <textarea
          className="input"
          rows={4}
          value={criteria}
          onChange={(e) => c(e.target.value)}
          placeholder="例如 输入无匹配的设备名，显示空结果提示"
        />
      </label>
      {dev && (
        <>
          <label>
            本地 npm 检查
            <select className="input" value={script} onChange={(e) => s(e.target.value)}>
              <option value="">不额外运行项目脚本</option>
              {scripts.map((t) => (
                <option key={t.name} value={t.name}>
                  npm run {t.name}
                </option>
              ))}
            </select>
          </label>
          {current && (
            <div className="notice warn">
              脚本以当前系统用户身份在 AI 沙箱外运行，仅选择可信工程。<code>{current.body}</code>
            </div>
          )}
          <label>
            网页检查 <small>可选，使用独立的浏览器会话</small>
            <input
              className="input"
              value={url}
              placeholder="http://127.0.0.1:5173/"
              onChange={(e) => u(e.target.value)}
            />
          </label>
          {['react', 'vue', 'html'].includes(project.starter || '') && (
            <button
              className="bare accent"
              onClick={() => {
                u('项目首页')
                if (project.starter !== 'html') s('build')
              }}
            >
              使用项目首页{project.starter !== 'html' ? '并选择 build' : ''}
            </button>
          )}
          <label>
            网页上必须出现的文字
            <input
              className="input"
              placeholder="例如 设备编号"
              value={value}
              onChange={(e) => v(e.target.value)}
            />
          </label>
          <small>
            会保存截图。仅访问同一来源的本机 HTTP 页面，需自行确保服务已运行。工作台生成的项目首页可自动预览。
          </small>
        </>
      )}
    </Dialog>
  )
}
import { WriteNote, declaredHabit } from './memory'
function Composer() {
  const { state, draft, updateDraft, nav, modal, ask, add, toast, go, refresh, clearDraft, catalog } =
    useApp()
  const choices = uniqueChoices(
    state.resources.filter((r) => r.enabled),
    catalog,
    draft.resourceIds,
  )
  const ref = useRef<HTMLTextAreaElement>(null)
  const project = state.projects.find((p) => p.id === draft.projectId)
  const [scripts, setScripts] = useState<Script[]>([])
  const [menu, setMenu] = useState<'project' | 'workflow' | null>(null)
  const menuRoot = useRef<HTMLDivElement>(null)
  const workflows = choices.filter((r) => r.enabled && r.kind === 'workflow')
  const selected = state.resources.filter((r) => r.enabled && draft.resourceIds.includes(r.id))
  const chosen = selected.find((r) => r.kind === 'workflow')
  const attached = selected.filter((r) => r.kind !== 'workflow')
  const dev = draft.mode === 'develop'
  const checkCount = draft.acceptance.length + Number(!!draft.script) + Number(!!draft.page)
  const provider = draft.provider || state.options.provider
  const habit = declaredHabit(draft.request)
  const ready = state.connections[provider].ready
  const agent = providers[provider]
  const native = draft.destination === 'desktop' && supportsDesktop(provider)
  const plain = isMessage(draft)
  const guided =
    !!project &&
    dev &&
    !plain &&
    !draft.ticketId &&
    provider === 'codex' &&
    (draft.role || 'frontend') === 'frontend'
  const agyDraft = provider === 'antigravity' && draft.destination === 'desktop'
  const [extension, setExtension] = useState('')
  const requiresExtension = native && provider === 'deepseek'
  useEffect(() => {
    let mounted = true
    setExtension('')
    if (requiresExtension)
      void call('deepseekExtension', 'status')
        .then((result) => {
          if (mounted) setExtension(result)
        })
        .catch(() => {
          if (mounted) setExtension('unknown')
        })
    return () => {
      mounted = false
    }
  }, [requiresExtension, nav])
  const missingExtension = requiresExtension && !!extension && extension !== 'installed'
  const appName = provider === 'deepseek' ? 'DeepSeek' : agent
  const sending = useRef(false)
  useEffect(() => {
    let current = true
    setScripts([])
    if (project)
      void call('scripts', project.id)
        .then((list) => {
          if (current) setScripts(list)
        })
        .catch((e) => toast(e.message, true))
    return () => {
      current = false
    }
  }, [project?.id, toast])
  useEffect(() => {
    if (nav.focus) ref.current?.focus()
  }, [nav])
  useEffect(() => {
    const hide = (e: MouseEvent) => {
      if (!menuRoot.current?.contains(e.target as Node)) setMenu(null)
    }
    document.addEventListener('mousedown', hide)
    return () => document.removeEventListener('mousedown', hide)
  }, [])
  async function submit() {
    if (sending.current) return
    sending.current = true
    try {
      await prepareSubmit()
    } finally {
      sending.current = false
    }
  }
  async function prepareSubmit() {
    if (!project) {
      add()
      return
    }
    if (agyDraft) {
      if (!draft.request.trim()) {
        ref.current?.focus()
        toast('请先输入需要带入反重力的内容。', true)
        return
      }
      modal(<AntigravityDraft project={project} data={{ input: { ...draft, plain }, resources: selected }} />)
      return
    }
    if (!ready || missingExtension) {
      go({ screen: 'settings', id: provider })
      return
    }
    if (!draft.request.trim()) {
      ref.current?.focus()
      toast('请先写下需要完成的工作。', true)
      return
    }
    let autoOpenCodex = localStorage.getItem('codexAfter') === 'open'
    const rememberChoice = () => {
      if (native && provider === 'codex') localStorage.setItem('codexAfter', autoOpenCodex ? 'open' : 'stay')
    }
    const codexChoice =
      native && provider === 'codex' ? (
        <label className="codex-after">
          收到回复后
          <select
            className="input"
            aria-label="收到回复后"
            defaultValue={autoOpenCodex ? 'open' : 'stay'}
            onChange={(e) => {
              autoOpenCodex = e.target.value === 'open'
            }}
          >
            <option value="open">自动打开原对话，在 Codex 里继续</option>
            <option value="stay">留在工作台追问，稍后手动打开</option>
          </select>
        </label>
      ) : null
    if (plain) {
      ask({
        title: native
          ? '在 ' + appName + ' 新建对话'
          : provider === 'antigravity'
            ? '新建 Antigravity 本机对话'
            : '发送普通消息',
        body: (
          <>
            <div className="confirm-card">
              <b>{project.name}</b>
              <small>{project.path}</small>
              <p>{draft.request}</p>
            </div>
            <small>
              只发送原文，不附带工作流、记忆或验收条件。
              {native
                ? '会话会保留在 ' + appName + ' 中。'
                : provider === 'antigravity'
                  ? '由本机 CLI 执行，可在工作台继续追问。'
                  : ''}
            </small>
            {codexChoice}
          </>
        ),
        confirm: native ? '新建并发送' : '发送消息',
        accept: async () => {
          const id = await call('start', { ...draft, autoOpenCodex, plain: true })
          rememberChoice()
          clearDraft()
          await refresh()
          go({ screen: 'task', id })
        },
      })
      return
    }
    if (selected.length !== draft.resourceIds.length) {
      updateDraft({ ...draft, resourceIds: selected.map((r) => r.id) })
      toast('已移除不可用的资料，请核对选择后再执行。', true)
      return
    }
    const recall = await call('recall', {
      projectId: project.id,
      request: draft.request,
      role: draft.role,
      manual: draft.personalIds,
    }).catch((e: Error) => {
      toast(e.message, true)
      return undefined
    })
    if (!recall) return
    const selection = { token: recall.token, ids: recall.hits.map((h) => h.id) }
    const kit =
      (native && provider === 'codex') ||
      (provider === 'antigravity' && dev && state.connections.antigravity.acp)
        ? await call('access', { projectId: project.id, role: draft.role || 'frontend' }).catch(
            () => undefined,
          )
        : undefined
    let clientRevision: number | undefined
    let remember = false
    ask({
      title: native ? '在 ' + appName + ' 新建对话' : dev ? '确认开发范围' : '确认只读分析',
      body: (
        <>
          <div className="confirm-card">
            <b>{project.name}</b>
            <small>{project.path}</small>
            <p>{draft.request}</p>
          </div>
          <div className="facts">
            <div>
              <small>岗位</small>
              {roleLabel(draft.role)}
            </div>
            <div>
              <small>项目知识</small>
              {state.notes
                .filter((n) => n.projectId === draft.projectId && draft.knowledgeIds?.includes(n.id))
                .map((n) => n.title + ' v' + n.rev)
                .join('、') || '无'}
            </div>
            <div>
              <small>主流程</small>
              {chosen?.name || '通用任务'}
            </div>
            <div>
              <small>附加资料</small>
              {attached.map((r) => r.name).join('、') || '无'}
            </div>
            {!!draft.requiredComponents?.length && (
              <div>
                <small>必用组件</small>
                {draft.requiredComponents.map((c) => c.component + ' · ' + c.module).join('、')}
              </div>
            )}
            <div>
              <small>执行方式</small>
              {agent} · {native ? '桌面应用' : '工作台后台'} · {dev ? '在项目目录内开发' : '只读分析'}
            </div>
          </div>
          {codexChoice}
          {kit?.enabled && !kit.issue && kit.node && (
            <label className="remember">
              <input
                type="checkbox"
                onChange={(e) => {
                  clientRevision = e.target.checked ? kit.revision : undefined
                }}
              />
              允许本任务查询已授权的岗位工具（{kit.resourceIds.length} 份资料 · {kit.sources.length}{' '}
              个记忆来源）
            </label>
          )}
          {native && recall.hits.length > 0 && <small>勾选的记忆会随消息保存在 {appName} 原对话中。</small>}
          <RecallPreview data={recall} selection={selection} />
          {draft.script && (
            <div className="notice warn">
              同时授权在本机运行 npm run {draft.script}（在 AI 沙箱外）。
              <code>{scripts.find((s) => s.name === draft.script)?.body || '脚本变化后会阻止执行'}</code>
            </div>
          )}
          <label className="remember">
            <input
              type="checkbox"
              onChange={(e) => {
                remember = e.target.checked
              }}
            />
            将这套工作流和资料设为该项目的默认选择
          </label>
          <p className="muted">将由 {agent} 处理。请核对授权范围与可能消耗的账号额度，平台不会自动发布。</p>
        </>
      ),
      confirm: native ? '新建并发送' : dev ? '确认并执行' : '开始分析',
      accept: async () => {
        const id = await call('start', {
          ...draft,
          autoOpenCodex,
          remember,
          recall: selection,
          clientRevision,
        })
        rememberChoice()
        clearDraft()
        await refresh()
        go({ screen: 'task', id })
      },
    })
  }
  return (
    <div
      className="composer"
      ref={menuRoot}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setMenu(null)
      }}
    >
      <div className="compose-top">
        <div className="seg">
          {!draft.ticketId && (
            <button
              type="button"
              className={plain ? 'selected' : ''}
              aria-pressed={plain}
              disabled={checkCount > 0}
              title={checkCount ? '请先移除验收条件与检查' : '只发送本轮原文'}
              onClick={() => updateDraft({ ...draft, plain: true })}
            >
              普通对话
            </button>
          )}
          {(['develop', 'analyze'] as const).map((m) => (
            <button
              key={m}
              disabled={provider === 'local' && m === 'develop'}
              className={!plain && draft.mode === m ? 'selected' : ''}
              aria-pressed={!plain && draft.mode === m}
              onClick={() => {
                if (plain && isGreeting(draft.request))
                  toast('单独的问候按普通对话发送。补充具体需求后即可开发或分析。')
                if (m !== draft.mode || plain)
                  updateDraft({
                    ...draft,
                    plain: undefined,
                    mode: m,
                    script: undefined,
                    page: undefined,
                    approval: undefined,
                  })
              }}
            >
              {m === 'develop' ? <Code2 size={16} /> : <Search size={15} />}
              {m === 'develop' ? '开发任务' : '只读分析'}
            </button>
          ))}
        </div>
        <div className="spacer" />
        <button
          className="bare"
          disabled={!project || agyDraft || (plain && !isGreeting(draft.request))}
          title={
            agyDraft ? '切换到工作台自动执行可设置检查' : project ? '配置验收条件与自动检查' : '先选择项目'
          }
          onClick={() =>
            project &&
            modal(<CheckSetup input={draft} project={project} scripts={scripts} onSave={updateDraft} />)
          }
        >
          <CheckSquare2 size={16} />
          验收设置{checkCount > 0 && <b className="count">{checkCount}</b>}
        </button>
      </div>
      <textarea
        ref={ref}
        aria-label="任务需求"
        maxLength={11000}
        placeholder={
          plain
            ? '发送一条消息…'
            : dev
              ? '描述这次要完成的需求，或粘贴一条任务…'
              : '描述你想了解的代码、流程或问题…'
        }
        value={draft.request}
        onChange={(e) => updateDraft({ ...draft, request: e.target.value })}
        onKeyDown={(e) => {
          if (e.ctrlKey && e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault()
            submit()
          }
        }}
      />
      <TaskSelectors />
      {project && (
        <JourneyBoundary fallback={null}>
          <CrewEntry input={draft} project={project} />
        </JourneyBoundary>
      )}
      {!plain && (
        <MatchPanel
          project={project}
          input={draft}
          change={(v) => updateDraft({ ...draft, ...v })}
          canRequire={!agyDraft}
        />
      )}
      {project?.orca && (
        <div className="orca-context">
          <GitBranch size={14} />
          Orca · {project.orca.repo} / {project.orca.branch} · {project.orca.scope || '根目录'}
        </div>
      )}
      {provider === 'antigravity' && (
        <div className="agy-mode">
          <small>
            {agyDraft
              ? '在反重力里核对项目并发送。工作台不会重复执行或自动验收。'
              : '由本机 CLI 执行，工作台记录结果。需确认时在任务页处理。'}
          </small>
          <button
            className="bare accent"
            onClick={() => updateDraft({ ...draft, destination: agyDraft ? 'managed' : 'desktop' })}
          >
            {agyDraft ? '切换为自动执行' : '改用反重力应用'} <ArrowRight size={13} />
          </button>
        </div>
      )}
      {missingExtension && (
        <div className="mini-hint">
          <button className="bare accent" onClick={() => go({ screen: 'settings', id: 'deepseek' })}>
            请先配置 DeepSeek 桌面对话扩展
          </button>
        </div>
      )}
      <div className="compose-bottom">
        <div className="dropdown">
          <button
            className="selector"
            aria-label={project ? project.name + '，选择项目' : '选择项目'}
            aria-expanded={menu === 'project'}
            onClick={() => setMenu(menu === 'project' ? null : 'project')}
          >
            <FolderOpen size={16} />
            <span>{project?.name || '选择项目'}</span>
            <ChevronDown size={13} />
          </button>
          {menu === 'project' && (
            <div className="pop">
              {state.projects.map((p) => (
                <button
                  key={p.id}
                  onClick={() => {
                    updateDraft({
                      ...draftFor(state, p),
                      ...(!p.provider && draft.provider
                        ? { provider: draft.provider, destination: draft.destination, mode: draft.mode }
                        : {}),
                      plain: draft.plain,
                      request: draft.ticketId ? '' : draft.request,
                      acceptance: draft.ticketId ? [] : draft.acceptance,
                      script: undefined,
                      page: undefined,
                      approval: undefined,
                    })
                    setMenu(null)
                  }}
                >
                  <span className="col cut">
                    <b>{p.name}</b>
                    <small>{p.path}</small>
                  </span>
                  {p.id === project?.id && <Check size={16} />}
                </button>
              ))}
              <button
                className="accent"
                onClick={() => {
                  setMenu(null)
                  add()
                }}
              >
                <Plus size={16} />
                添加项目
              </button>
            </div>
          )}
        </div>
        {!plain && (
          <>
            <div className="dropdown">
              <button
                className="selector"
                aria-label={(chosen?.name || '通用任务') + '，选择工作流'}
                aria-expanded={menu === 'workflow'}
                onClick={() => setMenu(menu === 'workflow' ? null : 'workflow')}
              >
                <Workflow size={16} />
                <span>{chosen?.name || '通用任务'}</span>
                <ChevronDown size={13} />
              </button>
              {menu === 'workflow' && (
                <div className="pop">
                  {[undefined, ...workflows].map((w) => (
                    <button
                      key={w?.id || 'general'}
                      onClick={() => {
                        updateDraft({
                          ...draft,
                          resourceIds: [...attached.map((r) => r.id), ...(w ? [w.id] : [])],
                        })
                        setMenu(null)
                      }}
                    >
                      <span className="col">
                        <b>{w?.name || '通用任务'}</b>
                        <small>
                          {w?.id === primaryId && dev
                            ? '包含自动验收复查'
                            : w
                              ? roleLabel(w.role) + (w.starter ? ' · 起步模板' : ' · 参考资料与步骤')
                              : '只按项目规则和需求执行'}
                        </small>
                      </span>
                      {chosen?.id === w?.id && <Check size={16} />}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button
              className="selector"
              data-action="resources"
              title={attached.map((r) => r.name).join('、') || '工作流附加资料'}
              onClick={() => {
                setMenu(null)
                modal(
                  <AssetsPicker
                    input={draft}
                    items={choices}
                    save={(ids) => updateDraft({ ...draft, resourceIds: ids })}
                  />,
                )
              }}
            >
              <Paperclip size={15} />
              资料{attached.length > 0 && <b className="count">{attached.length}</b>}
            </button>
          </>
        )}
        <div className="spacer" />
        {habit && (
          <button
            className="btn"
            onClick={() => modal(<WriteNote projectId={project?.id} initial={habit} />)}
          >
            记为开发习惯
          </button>
        )}
        {!guided && !habit && <small className="hotkey">Ctrl + Enter</small>}
        <button
          className={guided ? 'btn execute' : 'btn primary execute'}
          onClick={submit}
          title="直接执行 · Ctrl + Enter"
        >
          {!project
            ? '添加项目'
            : agyDraft
              ? '打开反重力桌面草稿'
              : !ready
                ? '配置 AI'
                : missingExtension
                  ? '配置扩展'
                  : native
                    ? '在 ' + appName + ' 新建对话'
                    : provider === 'antigravity'
                      ? '反重力自动执行'
                      : plain
                        ? '发送消息'
                        : dev
                          ? '开始执行'
                          : '开始分析'}
          {!project ? <Plus size={16} /> : <ArrowUp size={16} />}
        </button>
        {guided && project && (
          <JourneyBoundary fallback={null}>
            <JourneyButton project={project} input={draft} />
          </JourneyBoundary>
        )}
      </div>
    </div>
  )
}
export function Home({ simple = false }: { simple?: boolean }) {
  const { state, go, add } = useApp()
  const first = !state.projects.length
  const recent = state.tasks.slice(0, 5)
  const todo = state.tasks.filter((t) => t.status === 'review')
  const approval = state.tasks.find((t) => t.id === state.approvals[0]?.taskId)
  const focus = approval || todo[0] || state.tasks.find((t) => active(t.status))
  return (
    <>
      <Title text="工作台">
        {simple ? (
          <button className="btn" onClick={() => go({ screen: 'settings', id: 'health' })}>
            <Activity size={16} />
            连接检查
          </button>
        ) : (
          <>
            <ClientButton />
            <JourneyBoundary fallback={null}>
              <ToolAccess />
            </JourneyBoundary>
            <LinkCodex />
          </>
        )}
        <AddProjectButton />
      </Title>
      {focus && (
        <button
          className="focus-task"
          onClick={() =>
            go(!approval && todo.length > 1 ? { screen: 'review' } : { screen: 'task', id: focus.id })
          }
        >
          <span>
            <ShieldCheck size={16} />
            {approval ? '等你确认操作' : todo.length ? todo.length + ' 项待验收' : '进行中'}
          </span>
          <span className="truncate">
            {focus.project} · {focus.title}
          </span>
          <span className="spacer" />
          <SummaryClient task={focus} />
          <ChevronRight size={16} />
        </button>
      )}
      <Composer />
      <div className="bank-launch">
        <button onClick={() => go({ screen: 'assets' })}>
          <BookOpen size={17} />
          <b>研发资产库</b>
          <small>
            {state.collector?.inbox.length
              ? state.collector.inbox.length + ' 条经验待查看'
              : '业务经验与技术规范'}
          </small>
          <ChevronRight size={15} />
        </button>
        <button onClick={() => go({ screen: 'assets', id: 'kits' })}>
          <Workflow size={17} />
          <b>岗位方案</b>
          <small>配置常用资料</small>
          <ChevronRight size={15} />
        </button>
        <button onClick={() => go({ screen: 'orca' })}>
          <GitBranch size={17} />
          <b>Orca 协作</b>
          <small>关联工作树与任务</small>
          <ChevronRight size={15} />
        </button>
      </div>
      <div className="home-grid">
        <Section
          title="最近任务"
          action={recent.length > 0 && <TitleLink onClick={() => go({ screen: 'tasks' })} />}
        >
          {recent.length ? (
            <TaskRows items={recent} />
          ) : (
            <Empty icon={Inbox} title="还没有任务" detail="开始执行后，在这里查看改动和验收结果。" />
          )}
        </Section>
        <Section
          title={first ? '开发环境' : '我的项目'}
          action={first ? undefined : <TitleLink onClick={() => go({ screen: 'projects' })} text="管理" />}
        >
          {!first && <ProjectRows items={state.projects.slice(0, 4)} />}
          {first ? (
            <StartupStatus />
          ) : (
            <button className="row add-inline" onClick={() => add()}>
              <Plus size={15} />
              添加本地项目
            </button>
          )}
        </Section>
      </div>
      <div className="quick">
        <span>常用入口</span>
        <button onClick={() => go({ screen: 'library', kind: 'workflow' })}>
          <Workflow size={16} />
          工作流 <ArrowUpRight size={13} />
        </button>
        <button onClick={() => go({ screen: 'library', kind: 'components' })}>
          <Rows3 size={16} />
          组件库 <ArrowUpRight size={13} />
        </button>
        <button onClick={() => go({ screen: 'help' })}>
          <BookOpen size={16} />
          使用指南 <ArrowUpRight size={13} />
        </button>
      </div>
    </>
  )
}
export function Projects() {
  const { state, add, go } = useApp()
  const [q, set] = useState('')
  const list = state.projects.filter((p) =>
    (p.path + p.stack + p.vcs).toLowerCase().includes(q.trim().toLowerCase()),
  )
  return (
    <>
      <Title text="项目" description="本机工作目录">
        <button className="btn" onClick={() => add()}>
          <FolderPlus size={16} />
          添加项目
        </button>
        <AddProjectButton />
      </Title>
      <input
        className="input filter"
        placeholder="搜索文件夹、路径或技术栈"
        aria-label="搜索项目"
        value={q}
        onChange={(e) => set(e.target.value)}
      />
      <div className="cards">
        {list.map((p) => (
          <button className="panel asset" key={p.id} onClick={() => go({ screen: 'project', id: p.id })}>
            <div className="flex">
              <span className="tile violet">
                <FolderOpen size={21} />
              </span>
              <b>{p.name}</b>
              <div className="spacer" />
              <ChevronRight size={16} />
            </div>
            <p className="truncate" title={p.path}>
              {p.path}
            </p>
            <div className="flex">
              <span className="tag">
                <GitBranch size={13} />
                {p.vcs}
              </span>
              <small>{p.stack}</small>
            </div>
          </button>
        ))}
      </div>
      {!list.length && (
        <div className="panel">
          <Empty
            icon={FolderOpen}
            title={q ? '没有匹配的工程' : '从本机打开一个项目'}
            detail="支持 Git、SVN 和普通目录。添加时只读取项目信息。"
          />
        </div>
      )}
    </>
  )
}
export function ProjectView() {
  const { state, nav, ask, go, refresh, updateDraft, tryRun, toast, modal } = useApp()
  const p = state.projects.find((x) => x.id === nav.id)
  const [scripts, set] = useState<Script[]>([])
  useEffect(() => {
    if (p) void tryRun(() => call('scripts', p.id), set)
  }, [p?.id, p?.updated])
  if (!p) return <Empty icon={FolderOpen} title="请重新添加工程" />
  const tasks = state.tasks.filter((t) => t.projectId === p.id)
  return (
    <>
      <Title text={p.name} description={<Path path={p.path} />}>
        <Open target={{ kind: 'project', id: p.id }} />
        <button
          className="btn"
          onClick={() =>
            modal(
              <JourneyBoundary fallback={<span>正在打开…</span>}>
                <LinkTeam p={p} />
              </JourneyBoundary>,
            )
          }
        >
          <Layers size={15} />
          关联工程
        </button>
        <button
          className="btn primary"
          onClick={() => {
            updateDraft({
              ...draftFor(state, p),
              script: undefined,
              page: undefined,
              approval: undefined,
            })
            go({ screen: 'home', focus: true })
          }}
        >
          <PencilLine size={16} />
          在此开发
        </button>
      </Title>
      {p.orca && (
        <div className="orca-context">
          <GitBranch size={16} />
          Orca · {p.orca.repo} / {p.orca.branch} · {p.orca.scope || '工程根目录'}
          <button className="bare accent" onClick={() => go({ screen: 'orca' })}>
            查看协作
          </button>
        </div>
      )}
      <InstallDeps project={p} />
      <div className="actions project-shortcuts wrap">
        <ClientButton project={p} />
        <button className="btn" onClick={() => go({ screen: 'assets', id: 'extract', projectId: p.id })}>
          <BookOpen size={15} />
          项目提炼
        </button>
        <button className="btn" onClick={() => go({ screen: 'knowledge', id: p.id })}>
          项目知识
        </button>
        <button className="btn" onClick={() => go({ screen: 'tickets', id: p.id })}>
          协作收单
        </button>
        <button className="btn" onClick={() => go({ screen: 'delivery', id: p.id })}>
          交付与回滚
        </button>
      </div>
      <section className="panel padded">
        <div className="flex">
          <span className="tag">
            {p.vcs} {p.branch}
          </span>
          <span>{p.stack}</span>
          <div className="spacer" />
          {['react', 'vue', 'html'].includes(p.starter || '') && (
            <button className="btn" onClick={() => tryRun(() => call('previewProject', p.id))}>
              预览页面
            </button>
          )}
          <button
            className="icon"
            aria-label="刷新项目"
            title="刷新项目"
            onClick={() =>
              tryRun(async () => {
                await call('project', p.path)
                await refresh()
                toast('项目已更新')
              })
            }
          >
            <RefreshCw size={16} />
          </button>
          <button
            className="icon"
            title="移除项目"
            aria-label="移除项目"
            onClick={() =>
              ask({
                title: '移除项目记录？',
                confirm: '移除',
                danger: true,
                body: <p>保留磁盘文件和任务历史。再次添加同一路径可以继续使用。</p>,
                accept: async () => {
                  await call('forgetProject', p.id)
                  await refresh()
                  go({ screen: 'projects' })
                },
              })
            }
          >
            <Trash2 size={16} />
          </button>
        </div>
        <div className="label-line">
          <SquareTerminal size={16} />
          可选检查
        </div>
        {scripts.length ? (
          scripts.map((s) => (
            <div className="script" key={s.name}>
              <code>npm run {s.name}</code>
              <span>{s.body}</span>
            </div>
          ))
        ) : (
          <small>未发现可用的 npm 检查脚本。</small>
        )}
      </section>
      {!p.orca && <GraphPanel p={p} />}
      <Section
        title="项目任务"
        action={
          <div className="actions wrap">
            <TrackButton project={p} />
            <LinkCodex project={p} />
          </div>
        }
      >
        {tasks.length ? <TaskRows items={tasks} /> : <Empty icon={ClipboardList} title="还没有任务" />}
      </Section>
    </>
  )
}
export function TaskList({ review = false }: { review?: boolean }) {
  const { state, go } = useApp()
  const [trash, bin] = useState(false)
  const [filter, set] = useState('全部'),
    [q, query] = useState('')
  const options: [string, typeof Play, (row: Summary) => boolean][] = [
    ['全部', Rows3, () => true],
    ['跟进中', MessagesSquare, (t) => t.status === 'tracking'],
    ['运行中', Play, (t) => active(t.status)],
    ['待验收', Clock3, (t) => t.status === 'review'],
    [
      '需处理',
      TriangleAlert,
      (t) => !active(t.status) && !['review', 'accepted', 'replied', 'tracking'].includes(t.status),
    ],
    ['已回复', FileCheck2, (t) => t.status === 'replied'],
    ['已验收', FileCheck2, (t) => t.status === 'accepted'],
  ]
  const matchesStatus = options.find((o) => o[0] === (review ? '待验收' : filter))![2]
  const terms = q.trim().toLowerCase().split(/\s+/)
  const hits = (trash ? state.trash : state.tasks).filter((t) => {
    if (!trash && !matchesStatus(t)) return false
    if (!terms[0]) return true
    const channels = t.localChecksOnly ? [] : t.members?.length ? t.members : t.provider ? [t.provider] : []
    const searchable = [
      t.title,
      t.project,
      summaryClientLabel(t),
      ...channels.map((p) => providers[p]),
      channels.includes('antigravity') ? '反重力' : '',
      t.flow === 'group' ? '跨工程协作 联合任务' : t.flow === 'room' ? '多人讨论' : '',
    ]
      .join(' ')
      .toLowerCase()
    return terms.every((term) => searchable.includes(term))
  })
  return (
    <>
      <Title
        text={trash ? '任务回收站' : review ? '待验收' : '全部任务'}
        description={
          trash
            ? '恢复后保留原来的进度、对话关联和验收记录。'
            : review
              ? '核对实际改动和测试证据后，记录人工结论。'
              : undefined
        }
      >
        {!review && (
          <>
            {!trash && <LinkCodex />}
            <button
              className="btn"
              onClick={() => {
                bin(!trash)
                query('')
                set('全部')
              }}
            >
              {trash ? (
                <>
                  <Rows3 size={16} />
                  返回全部任务
                </>
              ) : (
                <>
                  <Trash2 size={16} />
                  回收站{state.trash.length ? ' · ' + state.trash.length : ''}
                </>
              )}
            </button>
          </>
        )}
      </Title>
      <div className="filters task-filters">
        {!review && !trash && (
          <div className="seg">
            {options.map(([n]) => (
              <button
                key={n}
                aria-pressed={filter === n}
                className={filter === n ? 'selected' : ''}
                onClick={() => set(n)}
              >
                {n}
              </button>
            ))}
          </div>
        )}
        <div className="spacer" />
        <input
          className="input filter"
          value={q}
          onChange={(e) => query(e.target.value)}
          placeholder="搜索任务、项目或客户端"
          aria-label="搜索任务"
        />
      </div>
      <section className="panel">
        {hits.length ? (
          <TaskRows items={hits} />
        ) : trash ? (
          <Empty icon={Trash2} title={q ? '没有符合条件的任务' : '回收站为空'} />
        ) : (
          <Empty icon={review ? ShieldCheck : Inbox} title={review ? '暂无待验收任务' : '没有符合条件的任务'}>
            <button className="bare accent" onClick={() => go({ screen: 'home', focus: true })}>
              新建任务
              <ArrowRight size={14} />
            </button>
          </Empty>
        )}
      </section>
    </>
  )
}
