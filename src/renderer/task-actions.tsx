import { MatchPanel, type Plan } from './matching'
import { kitIds } from '../shared/assets'
import type { OrcaTask } from '../shared/orca'
import { RoleOptions } from './settings'
import { providers, type Provider } from '../shared/workspace'
import { ClipboardCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { ArrowRight, Link2, MessageSquarePlus, RefreshCw, Trash2, Undo2 } from 'lucide-react'
import { active, type CodexEntry, type Mode, type Project, type Summary, type Task } from '../shared/model'
import { useApp, call, stamp, taskClientName, Dialog } from './ui'

export function DeleteTask({
  task,
  compact = false,
}: {
  task: Pick<Summary, 'id' | 'title' | 'updated' | 'status'>
  compact?: boolean
}) {
  const { state, nav, go, ask, refresh, toast } = useApp()
  const current = state.tasks.find((s) => s.id === task.id)
  const busy = !current || active(current.status) || active(task.status)
  return (
    <button
      type="button"
      className={compact ? 'icon delete-task' : 'btn delete-task'}
      disabled={busy}
      aria-label="删除任务"
      title={busy ? '执行中的任务请先暂停' : '删除任务'}
      onClick={() =>
        ask({
          title: '删除任务？',
          danger: true,
          confirm: '移入回收站',
          body: (
            <>
              <div className="confirm-card">
                <b>{task.title}</b>
                <small>
                  {current?.project} · {taskClientName(current?.provider)} · {stamp(task.updated, true)}
                </small>
              </div>
              <p>只移到工作台回收站。项目文件、客户端对话和已归档的版本都会保留。</p>
              {state.tickets.some((t) => t.taskId === task.id) && (
                <p className="notice warn">关联的协作单要等任务恢复后才能继续使用。</p>
              )}
            </>
          ),
          accept: async () => {
            await call('trashTask', task.id)
            if (nav.screen === 'task') go({ screen: 'tasks' })
            await refresh()
            toast('已移入回收站，可在全部任务中恢复。')
          },
        })
      }
    >
      <Trash2 size={16} />
      {!compact && '删除任务'}
    </button>
  )
}

export function RestoreTask({ id }: { id: string }) {
  const { tryRun, refresh, toast } = useApp()
  const [busy, setBusy] = useState(false)
  return (
    <button
      type="button"
      className="btn compact"
      disabled={busy}
      onClick={() => {
        setBusy(true)
        void tryRun(async () => {
          await call('restoreTask', id)
          await refresh()
          toast('已恢复任务和原有记录。')
        }).finally(() => setBusy(false))
      }}
    >
      <Undo2 size={15} />
      恢复任务
    </button>
  )
}

type LinkOptions = { project?: Project; originId?: string }
export function LinkCodex({ project, originId }: LinkOptions) {
  const { modal, state } = useApp()
  if (!state.projects.length) return null
  return (
    <button className="btn" onClick={() => modal(<LinkDialog project={project} originId={originId} />)}>
      <Link2 size={16} />
      {originId ? '关联已有对话' : '关联 Codex 对话'}
    </button>
  )
}

function LinkDialog({ project, originId }: LinkOptions) {
  const { modal, state, go, refresh, draft } = useApp()
  const [pid, select] = useState(
    project?.id || state.projects.find((p) => p.id === draft.projectId)?.id || state.projects[0].id,
  )
  const [text, write] = useState('')
  const [entries, setEntries] = useState<CodexEntry[]>([])
  const [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false)
  const [version, reload] = useState(0)
  const [error, fail] = useState('')
  const p = state.projects.find((x) => x.id === pid)
  useEffect(() => {
    let current = true
    setLoading(true)
    setEntries([])
    fail('')
    void call('codexList', pid)
      .then((items) => {
        if (current) setEntries(items)
      })
      .catch((e) => {
        if (current) fail(e.message)
      })
      .finally(() => {
        if (current) setLoading(false)
      })
    return () => {
      current = false
    }
  }, [pid, version])
  async function submit() {
    if (busy || !text.trim()) return
    setBusy(true)
    try {
      const id = await call('trackCodex', { projectId: pid, threadId: text, originId })
      await refresh()
      go({ screen: 'task', id })
    } catch (e) {
      fail((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Dialog
      title="关联 Codex 对话"
      onClose={() => {
        if (!busy) modal(null)
      }}
      footer={
        <>
          <button className="btn" disabled={busy} onClick={() => modal(null)}>
            取消
          </button>
          <button className="btn primary" disabled={!text.trim() || !p || busy} onClick={submit}>
            {busy ? '正在关联…' : '确认关联'}
          </button>
        </>
      }
    >
      <label>
        本地项目
        <select
          aria-label="关联项目"
          className="input"
          value={pid}
          disabled={busy || !!project}
          onChange={(e) => {
            select(e.target.value)
            write('')
          }}
        >
          {state.projects.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        <small className="wrap-anywhere">{p?.path}</small>
      </label>
      <div className="flex">
        <b>最近的对话</b>
        <div className="spacer" />
        <button className="bare accent" disabled={loading || busy} onClick={() => reload((x) => x + 1)}>
          <RefreshCw size={14} />
          刷新列表
        </button>
      </div>
      <div className="thread-picker" aria-busy={loading}>
        {loading ? (
          <small>正在读取此项目的本机记录…</small>
        ) : entries.length ? (
          entries.map((item) => (
            <button
              type="button"
              key={item.id}
              aria-pressed={text === item.id}
              disabled={busy}
              onClick={() => {
                write(item.id)
                fail('')
              }}
            >
              <span className="truncate">{item.title}</span>
              <small>
                {item.updated ? stamp(item.updated, true) : ''} · {item.id.slice(-6)}
              </small>
            </button>
          ))
        ) : (
          <small>没有查到对话。可以粘贴此项目的会话链接或编号。</small>
        )}
      </div>
      <label>
        会话链接或编号
        <input
          className="input"
          value={text}
          disabled={busy}
          placeholder="codex://threads/…"
          maxLength={100}
          onChange={(e) => {
            write(e.target.value)
            fail('')
          }}
        />
      </label>
      <small>只查看指定项目的对话，不发送消息。首次关联会记录当前文件版本，供日后比对。</small>
      {error && (
        <div role="alert" className="notice warn">
          {error}
        </div>
      )}
    </Dialog>
  )
}

export function LegacyCodex({ task }: { task: Task }) {
  const { state, go, modal } = useApp()
  const child = state.tasks.find((s) => s.originId === task.id)
  return (
    <section className="native-conversation legacy-codex">
      <div className="col">
        <b>后台任务 · 未关联 Codex 对话</b>
        <small>这次执行没有保存会话编号。原回复保留在工作台。</small>
      </div>
      <div className="spacer" />
      {child ? (
        <button className="btn" onClick={() => go({ screen: 'task', id: child.id })}>
          查看关联任务 <ArrowRight size={15} />
        </button>
      ) : (
        <>
          <LinkCodex project={task.project} originId={task.id} />
          <button className="btn primary" onClick={() => modal(<NewCodex task={task} />)}>
            <MessageSquarePlus size={15} />在 Codex 新建对话
          </button>
        </>
      )}
    </section>
  )
}

function NewCodex({ task }: { task: Task }) {
  const { go, refresh, modal } = useApp()
  const [request, write] = useState(task.input.request)
  const [mode, pick] = useState<Mode>('analyze')
  const [busy, setBusy] = useState(false),
    [error, fail] = useState('')
  async function send() {
    setBusy(true)
    try {
      const id = await call('newCodexTask', { originId: task.id, request, mode })
      await refresh()
      go({ screen: 'task', id })
    } catch (e) {
      fail((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Dialog
      title="在 Codex 新建对话"
      onClose={() => {
        if (!busy) modal(null)
      }}
      footer={
        <>
          <button className="btn" disabled={busy} onClick={() => modal(null)}>
            取消
          </button>
          <button className="btn primary" disabled={busy || !request.trim()} onClick={send}>
            {busy ? '正在创建…' : '新建并发送'}
          </button>
        </>
      }
    >
      <div className="confirm-card">
        <b>{task.project.name}</b>
        <small>{task.project.path}</small>
      </div>
      <label>
        发送内容
        <textarea
          className="input"
          rows={5}
          maxLength={11000}
          value={request}
          disabled={busy}
          onChange={(e) => write(e.target.value)}
        />
      </label>
      <label>
        本轮操作
        <select className="input" value={mode} disabled={busy} onChange={(e) => pick(e.target.value as Mode)}>
          <option value="analyze">只读对话</option>
          <option value="develop">开发任务 · 允许修改工程</option>
        </select>
      </label>
      <small>
        这会新建任务并发送一次。原记录保留，不会转发历史对话、脚本和旧授权。
        {mode === 'develop' ? '将带入项目规则和工程图谱检索结果。' : '只发送上方原文。'}完成后打开新对话。
      </small>
      {error && (
        <div role="alert" className="notice warn">
          {error}
        </div>
      )}
    </Dialog>
  )
}

export function TrackButton({ project, source }: { project: Project; source?: Task }) {
  const { modal, state, go } = useApp()
  const existing = source && state.tasks.find((t) => t.tracked && t.originId === source.id)
  return (
    <button
      className="btn"
      onClick={() =>
        existing
          ? go({ screen: 'task', id: existing.id })
          : modal(<StartTracking project={project} source={source} />)
      }
    >
      <ClipboardCheck size={16} />
      {existing ? '查看后续改动' : source ? '跟进后续改动' : '跟进本地开发'}
    </button>
  )
}

export function StartTracking({
  project,
  source,
  orcaTask,
}: {
  project: Project
  source?: Task
  orcaTask?: OrcaTask
}) {
  const { modal, state, go, refresh } = useApp()
  const [title, write] = useState(
    orcaTask?.title || (source ? source.title.slice(0, 80) + ' · 后续改动' : ''),
  )
  const role = source?.input.role || project.role || state.options.role
  const [requirement, describe] = useState('')
  const [withPlan, enablePlan] = useState(!!project.orca)
  const [plan, setPlan] = useState<Plan>({
    role,
    resourceIds: kitIds(state, role),
    request: '',
    mode: 'develop',
    acceptance: [],
  })
  const [client, choose] = useState<Provider>(
    source?.input.provider || project.provider || state.options.provider,
  )
  const [busy, setBusy] = useState(false),
    [error, fail] = useState('')
  async function start() {
    setBusy(true)
    try {
      const id = await call('trackProject', {
        projectId: project.id,
        title,
        provider: client,
        plan: withPlan
          ? {
              request: requirement.trim() ? title + '\n' + requirement.trim() : title,
              role: plan.role,
              resourceIds: plan.resourceIds,
              acceptance: plan.acceptance,
              requiredComponents: plan.requiredComponents,
            }
          : undefined,
        orcaKey: orcaTask?.key,
        originId: source?.id,
      })
      await refresh()
      go({ screen: 'task', id })
    } catch (e) {
      fail((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Dialog
      title="跟进本地开发"
      wide={withPlan}
      onClose={() => {
        if (!busy) modal(null)
      }}
      footer={
        <>
          <button className="btn" disabled={busy} onClick={() => modal(null)}>
            取消
          </button>
          <button className="btn primary" disabled={busy || !title.trim()} onClick={start}>
            {busy ? '正在记录…' : '记录当前版本'}
          </button>
        </>
      }
    >
      <div className="confirm-card">
        <b>{project.name}</b>
        <small>{project.path}</small>
      </div>
      <label>
        跟进标题
        <input
          className="input"
          maxLength={100}
          disabled={busy}
          value={title}
          onChange={(e) => write(e.target.value)}
          placeholder="如 优化设备列表的筛选体验"
        />
      </label>
      <label>
        开发客户端
        <select
          className="input"
          disabled={!!source || busy}
          value={client}
          onChange={(e) => choose(e.target.value as Provider)}
        >
          {Object.entries(providers).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {orcaTask && (
        <small>
          关联 Orca 任务 {orcaTask.id} · {orcaTask.status}。请确认所选工作树对应此任务。
        </small>
      )}
      <label className="plan-choice">
        <input type="checkbox" checked={withPlan} onChange={(e) => enablePlan(e.target.checked)} />
        记录岗位资料与组件要求
      </label>
      {withPlan && (
        <>
          <label>
            跟进岗位
            <select
              className="input"
              value={plan.role}
              onChange={(e) => {
                const role = e.target.value as typeof state.options.role
                setPlan({
                  ...plan,
                  role,
                  resourceIds: kitIds(state, role),
                  requiredComponents: undefined,
                  acceptance: [],
                })
              }}
            >
              <RoleOptions />
            </select>
          </label>
          <label>
            详细需求（选填）
            <textarea
              className="input"
              rows={3}
              value={requirement}
              onChange={(e) => describe(e.target.value)}
              maxLength={10000}
              placeholder="写明改动范围、业务规则和期望结果"
            />
          </label>
          <MatchPanel
            project={project}
            input={{ ...plan, request: title + ' ' + requirement }}
            change={setPlan}
          />
          <small>此处只记录计划。需要 AI 读取资料时，在客户端接入中核对并授权。</small>
        </>
      )}
      <small>
        记录当前文件版本，不调用模型。之后在客户端继续开发，回来比对改动。
        {source ? '原任务的执行与验收记录保持不变。' : '此入口不导入聊天记录。'}
      </small>
      {error && (
        <p className="notice warn" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  )
}
