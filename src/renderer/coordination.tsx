import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  AtSign,
  Check,
  Clock3,
  Layers,
  Maximize2,
  Minimize2,
  Pause,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  UsersRound,
  MessageSquareReply,
  ShieldCheck,
} from 'lucide-react'
import { call, CheckBox, Dialog, Open, stamp, Title, useApp, StatusTag } from './ui'
import type { Input, Task, Project } from '../shared/model'
import { active } from '../shared/model'
import { roles, type Provider, type Role } from '../shared/workspace'
import {
  callState,
  channels,
  mentions,
  phaseState,
  phaseTitles,
  routeTopic,
  type ChannelInfo,
  type Answer,
  type Decision,
  type GroupDraft,
  type GroupLink,
  type GroupChoice,
  type RoomSetup,
  type Invited,
} from '../shared/coordination'
import { DeleteTask } from './task-actions'
import { RememberTask } from './memory'
import { draftFor } from './settings'
import { kitIds } from '../shared/assets'
import { relayGoals, type RelayRole } from '../shared/coordination'
import './coordination.css'

const problem = (e: unknown) => (e instanceof Error ? e.message : String(e))
const split = (s: string) =>
  s
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean)
function useSetup(pid: string) {
  const { tryRun } = useApp()
  const [setup, set] = useState<RoomSetup>()
  const refresh = () => tryRun(() => call('roomSetup', pid), set)
  useEffect(() => {
    let live = true
    void tryRun(
      () => call('roomSetup', pid),
      (d) => {
        if (live) set(d)
      },
    )
    return () => {
      live = false
    }
  }, [pid, tryRun])
  return { setup, refresh }
}
function Box({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="co-field">
      <span>{label}</span>
      {children}
    </label>
  )
}
export function OneClick({ provider: p }: { provider: Provider }) {
  const { state, tryRun, refresh, toast } = useApp()
  const [busy, set] = useState(false)
  const info = state.connections[p]
  return (
    <div className="co-flex">
      {!info.ready && (
        <>
          <small>
            {info.path ? '请在客户端完成登录，再重新连接。' : '未连接。未安装时请先到官网自行安装。'}
          </small>
          <button className="btn" onClick={() => tryRun(() => call('appSite', p))}>
            去官网安装
          </button>
        </>
      )}
      <button
        className="btn"
        disabled={busy}
        onClick={() =>
          tryRun(async () => {
            set(true)
            try {
              const latest = await call('detectProvider', p)
              await refresh()
              if (p === 'deepseek' && latest.ready && state.options.destination === 'desktop') {
                if ((await call('deepseekExtension', 'status')) !== 'installed') {
                  toast('已检测到 DeepSeek，请先安装桌面对话扩展。', true)
                  return
                }
                try {
                  toast(await call('deepseekExtension', 'connect'))
                } finally {
                  await refresh()
                }
                return
              }
              toast(
                latest.ready ? '检测到本机通道，可继续测试真实回复。' : latest.info || '请核对安装位置。',
                !latest.ready,
              )
            } finally {
              set(false)
            }
          })
        }
      >
        <RefreshCw className={busy ? 'spin' : ''} size={15} />
        一键连接
      </button>
    </div>
  )
}

function UsageDetails() {
  const { state, tryRun } = useApp()
  const [list, rows] = useState<Answer[]>([])
  const [projectId, project] = useState(''),
    [taskId, task] = useState(''),
    [role, choose] = useState(''),
    [days, period] = useState(0)
  useEffect(() => {
    let here = true
    void tryRun(
      () => call('roomUsage', { projectId, taskId, role, days }),
      (data) => {
        if (here) rows(data)
      },
    )
    return () => {
      here = false
    }
  }, [projectId, taskId, role, days, tryRun])
  const valid = list.filter((x) => x.inputTokens !== undefined && x.outputTokens !== undefined)
  const count = valid.reduce((n, x) => n + x.inputTokens! + x.outputTokens!, 0)
  return (
    <details className="co-fold">
      <summary>按工程、任务、岗位和时间查看请求</summary>
      <div className="co-stack">
        <div className="co-grid">
          <select
            className="input"
            aria-label="用量项目"
            value={projectId}
            onChange={(e) => {
              project(e.target.value)
              task('')
            }}
          >
            <option value="">全部工程</option>
            {state.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <select
            className="input"
            aria-label="用量任务"
            value={taskId}
            onChange={(e) => task(e.target.value)}
          >
            <option value="">全部协作任务</option>
            {state.tasks
              .filter((x) => x.flow && (!projectId || x.projectId === projectId))
              .map((x) => (
                <option key={x.id} value={x.id}>
                  {x.title}
                </option>
              ))}
          </select>
          <select
            className="input"
            aria-label="用量岗位"
            value={role}
            onChange={(e) => choose(e.target.value)}
          >
            <option value="">全部岗位</option>
            {Object.entries(roles).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <select
            className="input"
            aria-label="用量时间"
            value={days}
            onChange={(e) => period(Number(e.target.value))}
          >
            <option value={0}>全部时间</option>
            <option value={1}>最近 24 小时</option>
            <option value={7}>最近 7 天</option>
            <option value={30}>最近 30 天</option>
          </select>
        </div>
        <div className="co-box">
          共 {list.length} 次工作台请求，{valid.length} 次报告用量。
          {valid.length ? '已知 ' + count.toLocaleString() + ' tokens' : '用量未知'}
        </div>
        <div className="co-picks">
          {list.slice(0, 150).map((x) => (
            <div key={x.id} className="co-log">
              <b>
                {stamp(x.start!, true)} · {mentions[x.provider]} / {roles[x.role]}
              </b>
              <small>
                {state.tasks.find((t) => t.id === x.taskId)?.title || '规划或历史记录'} · {callState[x.state]}{' '}
                · {x.actualModel || '实际模型未知'}
              </small>
              <small>
                本轮{' '}
                {x.inputTokens !== undefined && x.outputTokens !== undefined
                  ? (x.inputTokens + x.outputTokens).toLocaleString() + ' tokens'
                  : '未知'}{' '}
                ·{' '}
                {x.first
                  ? '首条消息 ' + Math.max(0, (x.first - x.start!) / 1000).toFixed(1) + ' 秒'
                  : '未返回首条时间'}
              </small>
            </div>
          ))}
        </div>
        {list.length > 150 && <small>只展开最近 150 条，汇总包含全部筛选结果。</small>}
      </div>
    </details>
  )
}
function MaterialPeek({ row }: { row: Invited }) {
  const [items, set] = useState<string[]>([])
  useEffect(() => {
    let open = true
    void Promise.all(row.materialIds.map((id) => call('roomContext', { id, role: row.role })))
      .then((values) => {
        if (open) set(values)
      })
      .catch((e) => {
        if (open) set([problem(e)])
      })
    return () => {
      open = false
    }
  }, [row])
  if (!row.materialIds.length) return null
  return (
    <details>
      <summary>预览将发送的资料摘录</summary>
      {items.map((s, i) => (
        <pre key={i}>{s}</pre>
      ))}
    </details>
  )
}

export function Quota() {
  const { modal, tryRun } = useApp()
  const { setup, refresh } = useSetup('')
  const [p, choose] = useState<Provider>('codex')
  const [label, setLabel] = useState('订阅'),
    [value, setValue] = useState('')
  useEffect(() => {
    const info = setup?.members.find((x) => x.id === p)?.quota
    setLabel(info?.label || '订阅')
    setValue(info?.value || '')
  }, [p, setup])
  return (
    <Dialog
      wide
      title="协作用量与额度"
      onClose={() => modal(null)}
      footer={
        <button className="btn" onClick={() => modal(null)}>
          关闭
        </button>
      }
    >
      <div className="co-grid">
        <UsageDetails />
        <p className="muted">仅统计工作台发起的协作与讨论请求。缺失用量不按零计，未统计外部客户端账单。</p>
        {setup?.usages.map((u) => {
          const m = setup.members.find((x) => x.id === u.id)!
          return (
            <div key={u.id} className="co-fold">
              <b>{mentions[u.id]}</b>
              <div>
                {u.requests} 次请求{' '}
                {u.reported ? '已知 ' + u.tokens.toLocaleString() + ' tokens' : '用量未知'}{' '}
                {u.unknown ? u.unknown + ' 次未报告' : ''}
              </div>
              <small>
                {m.source} · {m.model}
              </small>
              {m.quota && (
                <small>
                  手动记录 · {m.quota.label} {m.quota.value} · {stamp(m.quota.time, true)}
                </small>
              )}
            </div>
          )
        })}
      </div>
      <div className="co-line">
        <select
          className="input"
          aria-label="额度归属"
          value={p}
          onChange={(e) => choose(e.target.value as Provider)}
        >
          {channels.map((x) => (
            <option key={x} value={x}>
              {mentions[x]}
            </option>
          ))}
        </select>
        <select
          className="input"
          aria-label="额度类型"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
        >
          {['订阅', '接口余额', '应用积分'].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        <input
          className="input"
          aria-label="手动记录"
          placeholder="注明单位，留空清除"
          maxLength={60}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <button
          className="btn"
          onClick={() =>
            tryRun(async () => {
              await call('roomQuota', { provider: p, label, value })
              await refresh()
            })
          }
        >
          保存记录
        </button>
      </div>
    </Dialog>
  )
}
export function LinkTeam({ p, onDone }: { p: Project; onDone?: () => void }) {
  const { state, modal, toast, refresh, tryRun } = useApp()
  const [link, change] = useState<GroupLink>({ projectId: p.id, title: p.name, backendId: '' })
  const [err, setError] = useState('')
  useEffect(() => {
    void tryRun(
      () => call('roomSetup', p.id),
      (s) => {
        if (s.team) change(s.team)
      },
    )
  }, [p.id, tryRun])
  const [projects, setProjects] = useState(state.projects)
  const add = async () => {
    const file = await call('choose', { kind: 'dir' })
    if (file) {
      const q = await call('project', file)
      setProjects((old) => [...old.filter((x) => x.id !== q.id), q])
      change((s) => ({ ...s, backendId: q.id }))
      await refresh()
    }
  }
  const select = (id: 'backendId' | 'designId' | 'ueId', label: string) => (
    <Box label={label}>
      <select
        className="input"
        aria-label={label}
        value={link[id] || ''}
        onChange={(e) => change({ ...link, [id]: e.target.value })}
      >
        <option value="">请选择</option>
        {projects
          .filter((x) => x.id !== p.id)
          .map((x) => (
            <option key={x.id} value={x.id}>
              {x.name} · {x.path}
            </option>
          ))}
      </select>
    </Box>
  )
  return (
    <Dialog
      title="关联工程"
      onClose={() => modal(null)}
      footer={
        <>
          <button className="btn" onClick={() => modal(null)}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={!link.backendId || !link.title.trim()}
            onClick={async () => {
              try {
                await call('saveTeam', link)
                toast('已保存关联')
                modal(null)
                onDone?.()
              } catch (e) {
                setError(problem(e))
              }
            }}
          >
            保存关联
          </button>
        </>
      }
    >
      <div className="co-stack">
        <div className="co-box">
          <b>前端 · {p.name}</b>
          <small>{p.path}</small>
        </div>
        <Box label="业务项目名称">
          <input
            value={link.title}
            className="input"
            maxLength={80}
            onChange={(e) => change({ ...link, title: e.target.value })}
          />
        </Box>
        {select('backendId', '后端工程')}
        <button className="bare accent" onClick={() => tryRun(add)}>
          <Plus size={14} />
          添加已有后端目录
        </button>
        <details>
          <summary>设计与 UE 关联（可选）</summary>
          <div className="co-stack">
            {select('designId', '设计资料工程')}
            {select('ueId', 'UE 工程')}
            <small>仅登记位置，不会自动向模型发送文件。</small>
          </div>
        </details>
        {err && (
          <div role="alert" className="notice warn">
            {err}
          </div>
        )}
      </div>
    </Dialog>
  )
}
function RelayDialog({ project, input }: { project: Project; input: Input }) {
  const { state, go, modal, refresh } = useApp()
  const { setup } = useSetup(project.id)
  const [provider, pick] = useState<Provider>(input.provider || state.options.provider)
  const [rolesOn, setRoles] = useState<RelayRole[]>(() => [
    'product',
    'ui',
    ...(/接口|服务端|后端|api\b/i.test(input.request) ? ['backend' as const] : []),
    ...(/蓝图|虚幻|场景|\bue5?\b/i.test(input.request) ? ['ue' as const] : []),
    'qa',
  ])
  const [include, check] = useState(true)
  const [sending, send] = useState(false)
  const [error, fail] = useState('')
  const nonce = useRef(crypto.randomUUID())
  const capable = setup?.members.find((m) => m.id === provider && m.reply)
  const slots = (Object.keys(relayGoals) as RelayRole[]).map((role) => {
    const ids = kitIds(state, role)
    const pool = state.resources.filter(
      (r) =>
        ids.includes(r.id) &&
        r.enabled &&
        (!r.role || r.role === role || r.role === 'common') &&
        ['workflow', 'styles', 'components', 'practice'].includes(r.kind),
    )
    return { role, pool: include ? pool.slice(0, 4) : [], enabled: rolesOn.includes(role) }
  })
  async function start() {
    if (sending || !capable) return
    send(true)
    fail('')
    try {
      const id = await call('runRelay', {
        nonce: nonce.current,
        projectId: project.id,
        approved: true,
        text: input.request,
        provider,
        minutes: Math.min(30, state.options.minutes),
        stages: slots
          .filter((x) => x.enabled)
          .map((x) => ({ role: x.role, assets: x.pool.map((r) => ({ id: r.id, digest: r.digest })) })),
      })
      await refresh()
      go({ screen: 'task', id })
    } catch (e) {
      fail(problem(e))
    } finally {
      send(false)
    }
  }
  return (
    <Dialog
      title="岗位接力"
      onClose={() => {
        if (!sending) modal(null)
      }}
      footer={
        <>
          <button className="btn" disabled={sending} onClick={() => modal(null)}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={sending || rolesOn.length < 2 || !capable}
            onClick={start}
          >
            {sending ? '提交中…' : '开始接力 · ' + rolesOn.length + ' 次请求'}
          </button>
        </>
      }
    >
      <div className="co-stack">
        <p>{input.request}</p>
        <label className="field">
          执行客户端
          <select className="input" value={provider} onChange={(e) => pick(e.target.value as Provider)}>
            {channels.map((p) => (
              <option key={p} value={p}>
                {mentions[p]}
                {setup && !setup.members.some((m) => m.id === p && m.reply) ? '（待验证）' : ''}
              </option>
            ))}
          </select>
        </label>
        {!capable && setup && <small>请在「AI 与设置」验证答复通道，或选择其他客户端。</small>}
        <label className="plan-choice">
          <input type="checkbox" checked={include} onChange={(e) => check(e.target.checked)} />
          带入各岗位已启用的常用资料摘要
        </label>
        {slots.map(({ role, pool, enabled }) => (
          <label className="relay-step" key={role}>
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) =>
                setRoles((old) => (e.target.checked ? [...old, role] : old.filter((r) => r !== role)))
              }
            />
            <span>
              <b>{roles[role]}</b>
              <small>{relayGoals[role]}</small>
              {enabled && include && (
                <small>
                  {pool.length ? pool.map((x) => x.name + ' ' + x.version).join('、') : '未选用资料'}
                </small>
              )}
            </span>
          </label>
        ))}
        <small>
          按上方顺序交接。只发送需求、技术栈、已选摘要和上游意见，遇到失败即停。回复是供核对的建议，不会自动改代码或上线。
        </small>
        {error && (
          <p className="notice warn" role="alert">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  )
}

function RelayProgress({ task: t }: { task: Task }) {
  const { state, ask, refresh, updateDraft, go } = useApp()
  const thread = t.room!,
    relay = thread.relay!
  const calls = thread.rounds.flatMap((x) => x.calls)
  const count = relay.stages.length - relay.cursor
  const used = calls.filter((x) => x.start).length
  const done = count === 0
  const role =
    relay.stages.find((x) => x.role === 'frontend' || x.role === 'backend' || x.role === 'ue')?.role ||
    'frontend'
  const [editing, setEditing] = useState(false)
  const [message, compose] = useState('')
  const write = () => {
    const input = draftFor(state, t.project)
    const ai = relay.provider === 'local' ? 'codex' : relay.provider
    updateDraft({
      ...input,
      provider: ai,
      discussionId: t.id,
      mode: 'develop',
      role,
      resourceIds: kitIds(state, role),
      destination: ai === 'antigravity' ? state.options.antigravityDestination : state.options.destination,
      plain: false,
      request: message,
      acceptance: [relay.text.slice(0, 700)],
    })
    go({ screen: 'home', focus: true })
  }
  const proposal = () => {
    const output = relay.completed.flatMap((id) => {
      const c = calls.find((x) => x.id === id)
      const d = thread.decisions.find((x) => x.id === id)
      return c && (!d || d.action === 'adopt')
        ? [roles[c.role] + '建议\n' + (d?.note || c.text).slice(0, 1350)]
        : []
    })
    compose(
      [relay.text, '以下是待核实的岗位建议，请结合原工程确认，不扩大执行权限。', ...output]
        .join('\n\n')
        .slice(0, 10900),
    )
    setEditing(true)
  }
  return (
    <section className="co-panel co-stack">
      <div className="co-flex">
        <b>
          岗位接力 · 已完成 {relay.cursor}/{relay.stages.length}
        </b>
        <span className="spacer" />
        {!active(t.status) &&
          (done ? (
            <button className="btn primary" onClick={proposal}>
              核对开发草稿
            </button>
          ) : (
            <button
              className="btn primary"
              disabled={used + count > thread.budget}
              onClick={() =>
                ask({
                  title: '从' + roles[relay.stages[relay.cursor].role] + '继续？',
                  body: <p>请先核对原客户端已停止。按原计划最多请求 {count} 次，已完成的岗位不会重跑。</p>,
                  confirm: '确认继续接力',
                  accept: async () => {
                    await call('runRelay', {
                      approved: true,
                      nonce: crypto.randomUUID(),
                      id: t.id,
                      revision: t.updated,
                      retryConfirmed: true,
                    })
                    await refresh()
                  },
                })
              }
            >
              继续未完成岗位
            </button>
          ))}
      </div>
      <div className="co-flex">
        {relay.stages.map((s, i) => (
          <span
            className={'tag ' + (i < relay.cursor ? 's-accepted' : i === relay.cursor ? 's-review' : '')}
            key={s.role}
          >
            {i + 1} · {roles[s.role]}{' '}
            {i < relay.cursor
              ? '已交接'
              : i === relay.cursor
                ? active(t.status)
                  ? '处理中'
                  : '待核对'
                : '等待'}
          </span>
        ))}
      </div>
      {!active(t.status) && !done && (
        <small>
          {used + count > thread.budget
            ? '已到本次请求上限，请核对已完成的答复。'
            : t.attempts.at(-1)?.reason || '请先核对原执行状态。'}
        </small>
      )}
      {editing && (
        <>
          <label>
            开发草稿
            <textarea
              aria-label="开发草稿"
              className="input"
              rows={7}
              maxLength={11000}
              value={message}
              onChange={(e) => compose(e.target.value)}
            />
          </label>
          <div className="actions wrap">
            <small>仅替换工作台输入框内容。验收条件及实际发送需另行确认。</small>
            <span className="spacer" />
            <button className="bare" onClick={() => setEditing(false)}>
              取消
            </button>
            <button className="btn primary" disabled={!message.trim()} onClick={write}>
              带回工作台
            </button>
          </div>
        </>
      )}
    </section>
  )
}

export function CrewEntry({ project, input }: { project: Project; input: Input }) {
  const { modal, tryRun, toast } = useApp()
  const [busy, set] = useState(false)
  const begin = () =>
    tryRun(async () => {
      if (!input.request.trim()) {
        toast('请先写下需要前后端配合的需求。', true)
        return
      }
      set(true)
      try {
        const info = await call('roomSetup', project.id)
        if (!info.team) {
          modal(<LinkTeam p={project} onDone={() => void begin()} />)
          return
        }
        const plan = await call('roomPlan', input)
        modal(<CombinedPlan draft={plan} setup={info} />)
      } finally {
        set(false)
      }
    })
  return (
    <div className="co-shortcuts">
      <button
        className="bare accent"
        onClick={() => modal(<TopicDialog project={project} initial={input.request} />)}
      >
        <UsersRound size={15} />
        多人讨论
      </button>
      {!input.plain && (
        <button
          className="bare accent"
          onClick={() => {
            if (!input.request.trim()) return toast('请先写下需求。', true)
            modal(<RelayDialog project={project} input={input} />)
          }}
        >
          <ArrowRight size={15} />
          岗位接力
        </button>
      )}
      {!input.plain && input.mode === 'develop' && (
        <button disabled={busy} className="bare accent" onClick={begin}>
          <Layers size={15} />
          {busy ? '读取工程…' : '跨工程协作'}
        </button>
      )}
    </div>
  )
}
function ChannelPicker({
  members,
  selected,
  onChange,
}: {
  members: ChannelInfo[]
  selected: Provider[]
  onChange: (xs: Provider[]) => void
}) {
  return (
    <div className="co-members">
      {members.map((m) => {
        const chosen = selected.includes(m.id)
        return (
          <button
            key={m.id}
            className={'co-member' + (chosen ? ' chosen' : '')}
            disabled={!m.reply}
            aria-pressed={chosen}
            onClick={() => onChange(chosen ? selected.filter((x) => x !== m.id) : [...selected, m.id])}
          >
            <span className="co-flex">
              <b>{mentions[m.id]}</b>
              {chosen && <Check size={15} />}
            </span>
            <small>{m.reply ? (m.verified ? '已回传' : '可尝试') : m.ready ? '待测试' : '待连接'}</small>
            <small>{m.model}</small>
          </button>
        )
      })}
    </div>
  )
}
function TopicDialog({
  project,
  initial,
  task,
  referral,
  retry,
}: {
  project: Project
  initial?: string
  task?: Task
  referral?: Answer
  retry?: Answer
}) {
  const { state, modal, refresh, go, clearDraft } = useApp()
  const { setup } = useSetup(project.id)
  const [selected, choose] = useState<Provider[]>(task?.room?.rounds.at(-1)?.selected || ['codex'])
  const [target, point] = useState<Provider | undefined>(retry?.provider)
  const [quoted, quote] = useState<Answer | undefined>(referral)
  const [text, write] = useState(retry?.request || initial || '')
  const [budget, cap] = useState(task?.room?.budget || 12),
    [minutes, limit] = useState(task?.room?.minutes || 8)
  const [error, fail] = useState(''),
    [busy, setBusy] = useState(false)
  const lock = useRef(false),
    nonce = useRef(crypto.randomUUID())
  const route = useMemo(() => {
    try {
      return routeTopic(text, selected, target, quoted?.provider)
    } catch (e) {
      return problem(e)
    }
  }, [text, selected, target, quoted])
  const dest = typeof route === 'string' ? [] : route.dest
  const [rows, update] = useState<Invited[]>(
    channels.map((p, i) => ({
      provider: p,
      role:
        retry?.provider === p
          ? retry.role
          : referral?.provider === p
            ? referral.role
            : (['frontend', 'product', 'qa', 'common'] as Role[])[i],
      context: '',
      materialIds: [],
    })),
  )
  const patch = (p: Provider, v: Partial<Invited>) =>
    update((old) => old.map((x) => (x.provider === p ? { ...x, ...v } : x)))
  const send = async () => {
    if (lock.current || typeof route === 'string') return
    lock.current = true
    setBusy(true)
    fail('')
    try {
      const id = await call('roomSend', {
        id: task?.id,
        nonce: nonce.current,
        text,
        selected,
        target,
        projectId: project.id,
        replyTo: quoted?.id,
        retry: retry?.id,
        minutes,
        budget,
        recipients: rows.filter((r) => dest.includes(r.provider)),
      })
      if (!task) clearDraft()
      modal(null)
      await refresh()
      go({ screen: 'task', id })
    } catch (e) {
      fail(problem(e))
      lock.current = false
      setBusy(false)
    }
  }
  return (
    <Dialog
      title={retry ? '单独重试' : quoted ? '接着这条回复问' : '多人讨论'}
      wide
      onClose={() => {
        if (!busy) modal(null)
      }}
      footer={
        <>
          <button className="btn" onClick={() => modal(null)} disabled={busy}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={
              busy ||
              !dest.length ||
              !setup ||
              dest.some((p) => !setup.members.find((m) => m.id === p)?.reply)
            }
            onClick={send}
          >
            <Send size={14} />
            发送本轮
          </button>
        </>
      }
    >
      <div className="co-stack">
        <div className="co-flex">
          <b>{project.name}</b>
          <span className="spacer" />
          <span>常用 {selected.length} 人</span>
          <button
            className="bare accent"
            onClick={() => choose(setup?.members.filter((x) => x.reply).map((x) => x.id) || [])}
          >
            全选可用
          </button>
          <button className="bare" onClick={() => choose([])}>
            清空
          </button>
        </div>
        <ChannelPicker members={setup?.members || []} selected={selected} onChange={choose} />
        {setup?.members.some((x) => !x.reply) && (
          <small>未就绪的成员请在「AI 与设置」一键连接并测试。桌面草稿不能自动回复。</small>
        )}
        {quoted && (
          <div className="co-box">
            <b>追问 {mentions[quoted.provider]}</b>{' '}
            <button className="bare" onClick={() => quote(undefined)}>
              取消引用
            </button>
            <p>{quoted.text.slice(-420)}</p>
          </div>
        )}
        <textarea
          className="input"
          aria-label="讨论议题"
          rows={4}
          value={text}
          readOnly={!!retry}
          placeholder="希望成员各自分析什么？可用 @ 点名"
          onChange={(e) => write(e.target.value)}
        />
        {!retry && (
          <div className="co-flex">
            {setup?.members
              .filter((x) => x.reply)
              .map((m) => (
                <button
                  aria-pressed={target === m.id}
                  key={m.id}
                  className={'btn compact' + (target === m.id ? ' primary' : '')}
                  onClick={() => point(target === m.id ? undefined : m.id)}
                >
                  <AtSign size={13} />
                  {mentions[m.id]}
                </button>
              ))}
            {target && (
              <button className="bare" onClick={() => point(undefined)}>
                取消点名
              </button>
            )}
          </div>
        )}
        <div className="co-box" aria-live="polite">
          {typeof route === 'string' ? (
            route
          ) : (
            <>
              <b>本轮发给 {dest.map((id) => mentions[id]).join('、')}</b>
              <small>
                {route.greeting ? '问候不附带资料。' : '只发送议题、当前引用和下方明确选择的资料。'}{' '}
                独立答复，不自动汇总。
              </small>
            </>
          )}
        </div>
        {rows
          .filter((x) => dest.includes(x.provider))
          .map((row) => (
            <details className="co-fold" key={row.provider}>
              <summary>
                {mentions[row.provider]} · {roles[row.role]} · {row.materialIds.length} 份资料
                {row.context ? '和摘录' : ''}
              </summary>
              <div className="co-stack">
                <Box label="本轮职责">
                  <select
                    className="input"
                    aria-label={mentions[row.provider] + ' 岗位'}
                    value={row.role}
                    onChange={(e) => patch(row.provider, { role: e.target.value as Role, materialIds: [] })}
                  >
                    {Object.entries(roles).map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                </Box>
                <Box label="允许发送的摘录">
                  <textarea
                    className="input"
                    rows={2}
                    maxLength={2400}
                    value={row.context}
                    onChange={(e) => patch(row.provider, { context: e.target.value })}
                  />
                </Box>
                <MaterialPeek row={row} />
                <div className="co-picks">
                  {state.resources
                    .filter((r) => r.enabled && (!r.role || r.role === row.role || r.role === 'common'))
                    .map((r) => (
                      <CheckBox
                        key={r.id}
                        value={row.materialIds.includes(r.id)}
                        onChange={(on) =>
                          patch(row.provider, {
                            materialIds: on
                              ? [...row.materialIds, r.id]
                              : row.materialIds.filter((id) => id !== r.id),
                          })
                        }
                      >
                        {r.name} {r.version}
                      </CheckBox>
                    ))}
                </div>
              </div>
            </details>
          ))}
        <details>
          <summary>
            本次讨论上限 · {budget} 次请求，每轮 {minutes} 分钟
          </summary>
          <div className="co-grid">
            <Box label="请求上限">
              <input
                className="input"
                type="number"
                min="1"
                max="100"
                value={budget}
                onChange={(e) => cap(Number(e.target.value))}
              />
            </Box>
            <Box label="每轮分钟">
              <input
                className="input"
                type="number"
                min="1"
                max="60"
                value={minutes}
                onChange={(e) => limit(Number(e.target.value))}
              />
            </Box>
          </div>
        </details>
        {error && (
          <p className="notice warn" role="alert">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  )
}

function AnswerRow({
  task: t,
  answer: a,
  readOnly = false,
}: {
  task: Task
  answer: Answer
  readOnly?: boolean
}) {
  const { modal, tryRun } = useApp()
  const working = active(t.status)
  const [note, write] = useState('')
  const [show, expand] = useState(false)
  const mark = (action: Decision['action']) =>
    tryRun(async () => {
      await call('roomDecision', {
        id: t.id,
        choice: { id: a.id, action, note: note || a.text.slice(0, 1400), time: Date.now() },
      })
      expand(false)
    })
  const d = t.room?.decisions.find((x) => x.id === a.id)
  return (
    <div className="co-answer">
      <div className="co-flex">
        <b>{mentions[a.provider]}</b>
        <small>
          {roles[a.role]} {callState[a.state]}
          {a.arrival ? ' · 第 ' + a.arrival + ' 条返回' : ''}
        </small>
        <span className="spacer" />
        {!readOnly && a.state === 'working' && (
          <button className="bare" onClick={() => tryRun(() => call('roomStop', { id: t.id, callId: a.id }))}>
            仅停止此人
          </button>
        )}
        {!readOnly && !working && a.state === 'done' && (
          <>
            {!t.room?.relay && (
              <button
                className="bare accent"
                onClick={() => modal(<TopicDialog task={t} project={t.project} referral={a} />)}
              >
                <MessageSquareReply size={14} />
                追问
              </button>
            )}
            <button className="bare" onClick={() => expand(!show)}>
              记录决定
            </button>
          </>
        )}
        {!t.room?.relay && !readOnly && !working && ['failed', 'cancelled', 'unknown'].includes(a.state) && (
          <button
            className="bare"
            onClick={() => modal(<TopicDialog task={t} project={t.project} retry={a} />)}
          >
            单独重试
          </button>
        )}
      </div>
      {a.identity && <p className="notice warn">{a.identity}</p>}
      {a.text && <div className="co-text">{a.text}</div>}
      {a.error && <p className="co-error">{a.error}</p>}
      {d && (
        <div className="co-box">
          <b>{{ adopt: '已采纳', reject: '不采用', question: '待核实' }[d.action]}</b> {d.note}
        </div>
      )}
      {show && (
        <div className="co-stack">
          <textarea
            aria-label="决定说明"
            className="input"
            rows={2}
            placeholder="填写决定，留空采用本条答复的前 1400 字"
            value={note}
            onChange={(e) => write(e.target.value)}
          />
          <div className="co-flex">
            <button className="btn" onClick={() => mark('adopt')}>
              采纳
            </button>
            <button className="btn" onClick={() => mark('question')}>
              待核实
            </button>
            <button className="btn" onClick={() => mark('reject')}>
              不采用
            </button>
          </div>
        </div>
      )}
      <details>
        <summary>
          调用详情 ·{' '}
          {a.inputTokens !== undefined && a.outputTokens !== undefined
            ? (a.inputTokens + a.outputTokens).toLocaleString() + ' tokens'
            : '用量未知'}
        </summary>
        <div className="co-detail">
          请求编号 {a.id}
          {a.retryOf && <small>重试来源 {a.retryOf}</small>}
          <small>
            配置 {a.requestedModel} 实际模型 {a.actualModel || '通道未报告'}
          </small>
          <small>
            {a.start ? '开始 ' + stamp(a.start, true) : '尚未开始'}{' '}
            {a.end && a.start ? '耗时 ' + Math.round((a.end - a.start) / 1000) + ' 秒' : ''}
          </small>
          <small>
            输入 {a.inputTokens ?? '未知'} 输出 {a.outputTokens ?? '未知'} 缓存 {a.cachedTokens ?? '未知'}
          </small>
          {a.source && <small>账号来源 {a.source}</small>}
          {a.session && <small>运行编号 {a.session}</small>}
          {a.revision && <small>版本 {a.revision}</small>}
          <small>附加资料 {a.captions.join('、') || '无'}</small>
        </div>
      </details>
    </div>
  )
}
function Discussion({ task: t }: { task: Task }) {
  const { updateDraft, go, modal, state } = useApp()
  const [focus, setFocus] = useState(false)
  const thread = t.room!,
    adopted = thread.decisions.filter((d) => d.action === 'adopt')
  function plan() {
    const info = draftFor(state, t.project)
    updateDraft({
      ...info,
      discussionId: t.id,
      provider: 'codex',
      mode: 'develop',
      role: 'frontend',
      request: adopted
        .map((x) => x.note)
        .join('\n')
        .slice(0, 10800),
      plain: false,
    })
    go({ screen: 'home', focus: true })
  }
  return (
    <div className={'co-stack ' + (focus ? 'co-focus' : '')}>
      <div className="co-flex">
        <b>{thread.rounds.length} 轮讨论</b>
        <small>
          {thread.rounds.flatMap((x) => x.calls).filter((x) => x.start).length} / {thread.budget} 次请求
        </small>
        <span className="spacer" />
        <button className="bare" onClick={() => setFocus((x) => !x)}>
          {focus ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          {focus ? '恢复工作台' : '专注讨论'}
        </button>
        <button className="btn" onClick={() => modal(<Quota />)}>
          用量
        </button>
        {!thread.relay && (
          <>
            <button className="btn" disabled={!adopted.length || active(t.status)} onClick={plan}>
              采纳项转计划
            </button>
            <button
              className="btn primary"
              disabled={active(t.status) || t.status === 'interrupted'}
              onClick={() => modal(<TopicDialog project={t.project} task={t} />)}
            >
              继续讨论
            </button>
          </>
        )}
      </div>
      {thread.relay && <RelayProgress task={t} />}
      {[...thread.rounds].reverse().map((round) => (
        <section className="co-panel" key={round.id}>
          <small>
            第 {round.seq} 轮 发给 {round.destination}
            {round.replyTo ? ' · 定向追问' : ''}
          </small>
          <h2>{round.text}</h2>
          {[...round.calls]
            .sort((a, b) => (a.arrival || 99) - (b.arrival || 99))
            .map((answer) => (
              <AnswerRow key={answer.id} task={t} answer={answer} />
            ))}
        </section>
      ))}
    </div>
  )
}

function CombinedPlan({ draft: d, setup }: { draft: GroupDraft; setup: RoomSetup }) {
  const { modal, clearDraft, refresh, go } = useApp()
  const [form, set] = useState<GroupChoice>({
    token: d.token,
    criteria: d.criteria,
    contract: d.contract,
    ui: d.ui,
    steps: d.steps,
    path: d.path,
    prefix: d.prefix,
    service: d.service,
    frontend: d.frontend,
    backend: d.backend,
    root: d.root,
    writers: { frontend: 'codex', backend: 'codex' },
    reviewers: ['codex'],
    required: ['codex'],
    manual: false,
    parallel: false,
    writeApi: false,
    allowRepair: true,
    testFront: d.scripts.front.some((s) => s.name === 'test'),
    testBack: d.scripts.back.some((s) => s.name === 'test'),
    wide: false,
    budget: 10,
    minutes: 45,
    approved: false,
  })
  const [criteria, setCriteria] = useState(d.criteria.join('\n'))
  const [issue, setIssue] = useState(''),
    [question, setQuestion] = useState(''),
    [answer, setAnswer] = useState(''),
    [busy, mark] = useState('')
  const stopped = useRef(false),
    lock = useRef(false)
  function patch(change: Partial<GroupChoice>) {
    set((s) => ({ ...s, ...change }))
  }
  const textfield = (
    k: 'steps' | 'contract' | 'ui' | 'prefix' | 'frontend' | 'backend' | 'service' | 'path',
    name: string,
    n = 0,
    hint = '',
  ) => (
    <Box label={name}>
      {n ? (
        <textarea
          aria-label={name}
          className="input"
          rows={n}
          value={form[k]}
          disabled={!!busy}
          placeholder={hint}
          onChange={(e) => patch({ [k]: e.target.value })}
        />
      ) : (
        <input
          className="input"
          aria-label={name}
          value={form[k]}
          placeholder={hint}
          onChange={(e) => patch({ [k]: e.target.value })}
        />
      )}
    </Box>
  )
  const writers = (k: 'backend' | 'frontend') => (
    <Box label={k === 'frontend' ? '前端主开发' : '后端主开发'}>
      <select
        className="input"
        value={form.writers[k]}
        onChange={(e) => patch({ writers: { ...form.writers, [k]: e.target.value as Provider } })}
      >
        {setup.members
          .filter((m) => ['codex', 'deepseek'].includes(m.id))
          .map((x) => (
            <option key={x.id} value={x.id} disabled={!x.reply}>
              {mentions[x.id]}
              {x.reply ? '' : '（请先测试连接）'}
            </option>
          ))}
      </select>
    </Box>
  )
  const close = () => {
    if (busy === 'start') return
    stopped.current = true
    void call('roomDiscard', d.token)
    modal(null)
  }
  const submit = async (action: string) => {
    if (lock.current) return
    lock.current = true
    mark(action)
    setIssue('')
    try {
      if (action === 'suggest') {
        const v = await call('roomAdvice', d.token)
        if (stopped.current) return
        setQuestion(v.question)
        setCriteria([...new Set([...(d.input.ticketId ? d.criteria : []), ...v.criteria])].join('\n'))
        patch({ ui: v.ui, contract: v.contract, steps: v.steps || form.steps })
        setAnswer('')
      } else {
        const lines = split(criteria)
        if (question && answer.trim()) lines.push(question + ' ' + answer.trim())
        const id = await call('roomStart', {
          ...form,
          criteria: lines,
          approved: true,
          reviewers: form.manual ? [] : form.reviewers,
          required: form.manual ? [] : form.required,
        })
        modal(null)
        clearDraft()
        await refresh()
        go({ screen: 'task', id })
      }
    } catch (e) {
      setIssue(problem(e))
    } finally {
      lock.current = false
      mark('')
    }
  }
  const test = (k: 'front' | 'back') => {
    const s = d.scripts[k].find((x) => x.name === 'test')
    return (
      s && (
        <CheckBox
          value={k === 'front' ? form.testFront : form.testBack}
          onChange={(checked) => patch(k === 'front' ? { testFront: checked } : { testBack: checked })}
        >
          {k === 'front' ? '前端' : '后端'}测试 · {s.body}
        </CheckBox>
      )
    )
  }
  return (
    <Dialog
      wide
      title="确认跨工程计划"
      onClose={close}
      footer={
        <>
          {issue && (
            <small className="co-error" role="alert">
              {issue}
            </small>
          )}
          <button className="btn" disabled={busy === 'start'} onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={!!busy || !form.steps.trim() || !form.service.trim() || !!(question && !answer.trim())}
            onClick={() => submit('start')}
          >
            <ArrowRight size={15} />
            {form.manual ? '确认并联调' : '确认协作开发'}
          </button>
        </>
      }
    >
      <div className="co-stack">
        <div className="co-flex">
          <b>{d.group.title}</b>
          <span className="spacer" />
          <select
            aria-label="协作方式"
            className="input co-auto"
            value={form.manual ? 'verify' : 'build'}
            onChange={(e) => patch({ manual: e.target.value === 'verify' })}
          >
            <option value="build">开发、联调与复核</option>
            <option value="verify">仅联调现有工程</option>
          </select>
        </div>
        <div className="co-grid">
          <div className="co-box">
            <b>前端 · {d.front.name}</b>
            <small>{d.front.path}</small>
          </div>
          <div className="co-box">
            <b>后端 · {d.back.name}</b>
            <small>{d.back.path}</small>
          </div>
        </div>
        <div className="co-flex">
          <b>产品与设计交接</b>
          <span className="spacer" />
          {!form.manual && (
            <button className="bare accent" disabled={!!busy} onClick={() => submit('suggest')}>
              <Sparkles size={15} />
              {busy === 'suggest' ? '分析中…' : '用 Codex 拟定交接'}
            </button>
          )}
        </div>
        <details>
          <summary>原始需求与授权资料 · {d.assets.length} 份</summary>
          <div className="co-detail">
            <p>{d.request}</p>
            {d.assets.map((x) => (
              <small key={x.id + x.role}>
                {roles[x.role]} · {x.name} {x.version}
              </small>
            ))}
            {d.notes.map((x) => (
              <small key={x}>{x}</small>
            ))}
          </div>
        </details>
        <Box label="验收条件">
          <textarea
            className="input"
            aria-label="协作验收条件"
            rows={3}
            value={criteria}
            onChange={(e) => setCriteria(e.target.value)}
          />
        </Box>
        {question && (
          <Box label={question}>
            <input className="input" value={answer} onChange={(e) => setAnswer(e.target.value)} />
          </Box>
        )}
        <div className="co-grid">
          {textfield('contract', '接口与业务口径', 3)}
          {textfield('ui', '界面和状态', 3)}
        </div>
        {textfield('steps', '网页操作与预期', 4, '点击 下一页\n看到 第 2 页')}
        <small>每行一步。支持点击、填写、选择、看到、看不到、已选中、未选中、值为。末行写检查结果。</small>
        <div className="co-line">
          {textfield('service', '后端入口', 0, 'src/server.mjs')}
          {textfield('prefix', '接口前缀')}
          {textfield('path', '页面路径')}
        </div>
        <details>
          <summary>核对首条查询结果（可选）</summary>
          <Box label="接口数值检查">
            <input
              aria-label="接口数值检查"
              className="input"
              placeholder="GET /api/devices total = 13"
              maxLength={300}
              value={form.responseCheck || ''}
              onChange={(e) => patch({ responseCheck: e.target.value.trimStart() })}
            />
          </Box>
          <small>每个屏幕核对首次匹配的 GET 响应。需要限定查询时带完整参数，勿填凭据。</small>
        </details>
        <details>
          <summary>本机服务接入条件</summary>
          <p className="muted">
            本机 Node.js 入口仅监听 127.0.0.1 和环境变量 PORT，{form.prefix}/health 返回 test 为
            true、adwServiceId 为环境变量 ADW_SERVICE_ID 的 JSON。仅转发选定前缀的 JSON
            请求。测试结束停止本次进程。
          </p>
        </details>
        {d.scripts.front.find((s) => s.name === 'build') && (
          <div className="co-flex">
            <b>前端构建</b>
            <code>{d.scripts.front.find((s) => s.name === 'build')?.body}</code>
            <select
              className="input co-auto"
              aria-label="构建目录"
              value={form.root}
              onChange={(e) => patch({ root: e.target.value as GroupChoice['root'] })}
            >
              <option>dist</option>
              <option>build</option>
            </select>
          </div>
        )}
        {test('front')}
        {test('back')}
        <CheckBox value={form.wide} onChange={(wide) => patch({ wide })}>
          标准屏与宽屏都检查（1920 × 1080 和 3840 × 1080）
        </CheckBox>
        {(d.group.ueId || d.group.designId) && (
          <small>
            设计 · {setup.team?.designId ? '已登记资料工程' : '未关联'} UE ·{' '}
            {setup.team?.ueId ? '已登记场景工程' : '未关联'}
          </small>
        )}
        <CheckBox value={!!form.deviceRequired} onChange={(deviceRequired) => patch({ deviceRequired })}>
          要求 UE 和语音实机回执（需本轮定位、文件和现场核对）
        </CheckBox>
        <CheckBox value={form.writeApi} onChange={(writeApi) => patch({ writeApi })}>
          允许对隔离测试数据执行新增、修改和删除
        </CheckBox>
        {form.writeApi && (
          <div className="notice warn">
            只在可重置的独立测试服务使用，操作会实际写入。不得连接生产或客户数据。
          </div>
        )}
        {!form.manual && (
          <>
            <div className="co-grid">
              {textfield('frontend', '前端可改目录')}
              {textfield('backend', '后端可改目录')}
            </div>
            {!!(d.frontDirty.length + d.backDirty.length) && (
              <small className="co-error">
                存在 Git 本地改动，请避开 {d.frontDirty.concat(d.backDirty).slice(0, 8).join('、')}
              </small>
            )}
            <div className="co-heading">独立复核</div>
            <ChannelPicker
              members={setup.members}
              selected={form.reviewers}
              onChange={(v) => patch({ reviewers: v, required: v })}
            />
            {form.reviewers.map((id) => (
              <CheckBox
                key={id}
                value={form.required.includes(id)}
                onChange={(on) =>
                  patch({ required: on ? [...form.required, id] : form.required.filter((x) => x !== id) })
                }
              >
                {mentions[id]} 为必需复核
              </CheckBox>
            ))}
            <details>
              <summary>主开发、运行上限与并行</summary>
              <div className="co-stack">
                <div className="co-grid">
                  {writers('frontend')}
                  {writers('backend')}
                </div>
                <div className="co-grid">
                  <Box label="总请求上限">
                    <input
                      className="input"
                      type="number"
                      min={1}
                      max={40}
                      value={form.budget}
                      onChange={(e) => patch({ budget: Number(e.target.value) })}
                    />
                  </Box>
                  <Box label="本轮最长分钟">
                    <input
                      className="input"
                      type="number"
                      min={2}
                      max={120}
                      value={form.minutes}
                      onChange={(e) => patch({ minutes: Number(e.target.value) })}
                    />
                  </Box>
                </div>
                <CheckBox value={form.parallel} onChange={(parallel) => patch({ parallel })}>
                  允许两个独立目录同时开发、不同成员并行复核
                </CheckBox>
              </div>
            </details>
            <CheckBox value={form.allowRepair} onChange={(allowRepair) => patch({ allowRepair })}>
              自动修复可复现的失败，前后端合计最多 2 次
            </CheckBox>
            <small>
              主开发只进入各自工程。复核成员收到需求、设计、测试规则和两端脱敏源码摘录，最多 {form.budget}{' '}
              次协作请求。不同会话可能使用同一模型。
            </small>
          </>
        )}
        <div className="notice warn">
          确认后会执行所列脚本和本机服务。请核对工程、脚本、资料权限和测试环境。
        </div>
      </div>
    </Dialog>
  )
}
function Evidence({ id, index, title }: { id: string; index: number; title: string }) {
  const { tryRun } = useApp()
  const [picture, set] = useState('')
  return (
    <div>
      <button
        className="bare accent"
        onClick={() => (picture ? set('') : tryRun(() => call('roomImage', { id, index }), set))}
      >
        {picture ? '收起' : title}
      </button>
      {picture && <img className="co-picture" src={picture} alt={title} />}
    </div>
  )
}
function AppendCase({ task, reload }: { task: Task; reload: () => Promise<void> }) {
  const [value, write] = useState('')
  const { tryRun } = useApp()
  return (
    <details>
      <summary>追加独立回归用例</summary>
      <div className="co-stack">
        <small>在原操作之后执行，不覆盖已有断言。追加后须重新复核。</small>
        <textarea
          className="input"
          aria-label="补充网页操作"
          placeholder="看到 预期结果"
          rows={3}
          value={value}
          onChange={(e) => write(e.target.value)}
        />
        <button
          className="btn"
          disabled={!value.trim()}
          onClick={() =>
            tryRun(async () => {
              await call('roomRegression', { id: task.id, revision: task.group!.version, steps: value })
              write('')
              await reload()
            })
          }
        >
          另存用例
        </button>
      </div>
    </details>
  )
}
function Board({ task: t, load }: { task: Task; load: () => Promise<void> }) {
  const { tryRun, refresh, toast, ask } = useApp()
  const g = t.group!,
    a = t.attempts.at(-1)!,
    [note, setNote] = useState(''),
    [checked, tick] = useState<number[]>([])
  const working = active(t.status)
  const id = t.id,
    revision = g.version
  const review = t.status === 'review'
  const [busy, set] = useState(false)
  const refreshAfter = async (f: () => Promise<unknown>) => {
    if (busy) return
    set(true)
    try {
      await f()
      setNote('')
      tick([])
      await refresh()
      await load()
    } finally {
      set(false)
    }
  }
  const next = (target: 'verify' | 'review' | 'frontend' | 'backend' | 'both') =>
    ask({
      title: target === 'verify' ? '仅重新联调？' : '核对继续范围',
      body: (
        <div className="co-stack">
          <p>
            {target === 'verify'
              ? '仅执行本地命令和网页操作，不调用模型。'
              : target === 'review'
                ? '将重新检查并邀请已选复核成员。'
                : '将调用对应主开发并复测受影响的结果。'}
          </p>
          <small>
            {g.choice.writeApi ? '测试服务允许写入。' : '仅转发读取请求。'} {g.choice.service} ·{' '}
            {g.choice.prefix}
          </small>
          <p>{note}</p>
        </div>
      ),
      confirm: '确认继续',
      accept: () => refreshAfter(() => call('roomRecheck', { id, revision, note, target })),
    })
  const judge = (accept: boolean) =>
    refreshAfter(() => call('roomJudge', { id, revision, accept, note, items: checked }))
  const counts = g.phases.filter((s) => s.state === 'ready').length
  return (
    <div className="co-stack">
      <section className="co-panel">
        <div className="co-flex">
          <b>{g.plan.group.title}</b>
          <small>
            第 {a.seq} 轮 已交接 {counts} 项 自动修复 {g.repairs}/2
          </small>
          <span className="spacer" />
          {!working && (
            <button
              className="btn"
              onClick={() =>
                tryRun(async () => {
                  const v = await call('roomStages', { id, revision })
                  toast(v.join('。') || '当前工程与检查版本一致。', !!v.length)
                  await load()
                })
              }
            >
              <ShieldCheck size={15} />
              核对版本
            </button>
          )}
          {g.buildHash && !working && (
            <button
              className="btn primary"
              disabled={busy}
              onClick={() =>
                tryRun(async () => {
                  await call('roomPreview', id)
                  await load()
                })
              }
            >
              打开联调预览 <ArrowRight size={15} />
            </button>
          )}
        </div>
        <div className="co-phases">
          {g.phases.map((s) => (
            <div key={s.id} data-status={s.state} title={s.detail}>
              <small>{phaseState[s.state]}</small>
              <b>{phaseTitles[s.id]}</b>
            </div>
          ))}
        </div>
        {working && (
          <div className="co-flex">
            <Clock3 size={15} />
            {g.phases
              .filter((s) => s.state === 'running')
              .map((s) => phaseTitles[s.id] + ' · ' + s.detail)
              .join(' / ') || '正在检查当前版本'}
          </div>
        )}
        {(g.waitFor || a.reason) && <div className="notice warn">{g.waitFor || a.reason}</div>}
        {g.choice.deviceRequired && (
          <p className="notice warn">
            {g.deviceEvidence
              ? '已关联本轮实机记录'
              : '请在本机工具中选择 UE 联调并关联本任务。回执与十项现场结果须齐全。'}
          </p>
        )}
        <details>
          <summary>查看各岗位的交接要求和版本</summary>
          <div className="co-detail">
            <b>前端 · {t.project.path}</b>
            <small>后端 · {g.plan.back.path}</small>
            <p>{g.plan.request}</p>
            <b>设计</b>
            <p>{g.choice.ui}</p>
            <b>接口</b>
            <p>{g.choice.contract}</p>
            <small>{g.plan.assets.map((x) => x.name + ' ' + x.version).join('、')}</small>
            <pre>{[g.choice.steps, ...(g.regression || [])].join('\n')}</pre>
            <small>联调版本 {g.revision || '尚未完成'}</small>
            {g.phases.map((s) => (
              <small key={s.id}>
                {phaseTitles[s.id]} · {s.detail || phaseState[s.state]}
              </small>
            ))}
          </div>
        </details>
      </section>
      <div className="co-boards">
        <div className="co-stack">
          <section className="co-panel">
            <h2>本轮验证</h2>
            {a.checks.map((v, i) => (
              <details className="co-result" key={i} open={v.status === 'fail' || v.status === 'missing'}>
                <summary>
                  <b>{v.name}</b>{' '}
                  <span
                    className={v.status === 'pass' ? 'co-green' : v.status === 'info' ? 'muted' : 'co-error'}
                  >
                    {{ pass: '通过', fail: '未通过', missing: '缺少证据', info: '说明' }[v.status]}
                  </span>
                </summary>
                <pre>{v.detail}</pre>
              </details>
            ))}
            {!a.checks.length && <p className="muted">等待检查结果</p>}
            {g.evidence.map((e, index) =>
              e.round === a.seq && e.kind === 'image' ? (
                <Evidence key={index} id={id} index={index} title={e.title} />
              ) : null,
            )}
            <details>
              <summary>本机请求记录 · {g.traces.length}</summary>
              {g.traces.map((tr, i) => (
                <div className="co-log" key={i}>
                  {tr.method} {tr.path} · {tr.status} · {tr.duration} ms
                  {tr.blocked === 'duplicate'
                    ? ' · 已拦截重复写入'
                    : tr.blocked === 'uncertain'
                      ? ' · 写入结果未知'
                      : ''}
                  {tr.observation && (
                    <>
                      {' '}
                      · {tr.observation.field} 预期 {tr.observation.expected}，实际{' '}
                      {tr.observation.actual ?? '无数值'}
                    </>
                  )}
                </div>
              ))}
            </details>
            <details>
              <summary>文件改动 · {a.changes.length}</summary>
              {a.changes.map((v, i) => (
                <details key={i}>
                  <summary>
                    {v.type} · {v.path}
                  </summary>
                  <pre>{v.patch || '请在工程中复核。'}</pre>
                </details>
              ))}
            </details>
          </section>
          {!!g.issues.length && (
            <section className="co-panel">
              <h2>需要核实的意见</h2>
              {g.issues.map((x) => (
                <div className="co-answer" key={x.id}>
                  <b>
                    {x.location} · {x.author}
                  </b>
                  <p>{x.steps}</p>
                  <small>预期 · {x.expected}</small>
                  <small>疑点 · {x.actual}</small>
                  <small>回归 · {x.regression}</small>
                  {x.resolution && <p>{x.resolution}</p>}
                  {!working && !x.outcome && (
                    <div className="co-flex">
                      {(['verified', 'dismissed'] as const).map((outcome) => (
                        <button
                          key={outcome}
                          className="btn"
                          disabled={!note.trim()}
                          onClick={() =>
                            tryRun(() =>
                              refreshAfter(() =>
                                call('roomResolve', { id, revision, issue: x.id, note, outcome }),
                              ),
                            )
                          }
                        >
                          {outcome === 'verified' ? '确认问题，待修复' : '已有反证，排除'}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </section>
          )}
          <section className="co-panel">
            <details>
              <summary>独立调用与复核意见 · {g.calls.length}</summary>
              {g.calls.map((x) => (
                <AnswerRow key={x.id} task={t} answer={x} readOnly />
              ))}
            </details>
            <details>
              <summary>历史记录 · {t.attempts.length} 轮</summary>
              {t.attempts.map((x) => (
                <details key={x.seq}>
                  <summary>
                    第 {x.seq} 轮 {x.reason || stamp(x.start, true)}
                  </summary>
                  <pre>{x.checks.map((c) => c.name + ' ' + c.detail).join('\n')}</pre>
                </details>
              ))}
              {t.history.map((x, n) => (
                <p key={n}>{x.message}</p>
              ))}
            </details>
          </section>
        </div>
        <section className="co-panel co-consent">
          <h2>{t.status === 'accepted' ? '本次已验收' : '逐项核对'}</h2>
          {g.choice.criteria.map((s, i) => (
            <CheckBox
              key={i}
              disabled={!review || !a.previewedAt}
              value={t.status === 'accepted' || checked.includes(i)}
              onChange={(yes) => tick((old) => (yes ? [...old, i] : old.filter((n) => n !== i)))}
            >
              {s}
            </CheckBox>
          ))}
          {review && !a.previewedAt && <small>请先打开联调预览，确认实际效果。</small>}
          {t.verdict && <div className="co-box">{t.verdict.note}</div>}
          {!working && t.status !== 'accepted' && t.status !== 'interrupted' && (
            <>
              <textarea
                aria-label="联调核验说明"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={4}
                className="input"
                placeholder="写下实际核验结果、复现依据或修改意见…"
              />
              {review && (
                <div className="co-flex">
                  <button
                    className="btn"
                    disabled={!note.trim() || busy}
                    onClick={() => tryRun(() => judge(false))}
                  >
                    退回
                  </button>
                  <button
                    className="btn primary"
                    disabled={
                      busy || !note.trim() || !a.previewedAt || checked.length !== g.choice.criteria.length
                    }
                    onClick={() => tryRun(() => judge(true))}
                  >
                    确认联合验收
                  </button>
                </div>
              )}
              <AppendCase task={t} reload={load} />
              <div className="co-flex">
                <button className="bare accent" onClick={() => next('verify')}>
                  仅本机复查
                </button>
                {!g.choice.manual && (
                  <button className="bare accent" onClick={() => next('review')}>
                    重新独立复核
                  </button>
                )}
              </div>
              {!g.choice.manual && (
                <div className="co-flex">
                  {(['frontend', 'backend', 'both'] as const).map((side) => (
                    <button
                      key={side}
                      className="btn compact"
                      disabled={busy || !note.trim()}
                      onClick={() => next(side)}
                    >
                      {{ frontend: '只改前端', backend: '只改后端', both: '两端修改' }[side]}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
          {t.status === 'accepted' && <small>任务目录内有联合验收记录，未自动提交代码或部署。</small>}
        </section>
      </div>
    </div>
  )
}
export function Coordination({ task: t, load }: { task: Task; load: () => Promise<void> }) {
  const { tryRun, go, refresh, state } = useApp()
  const [note, set] = useState('')
  return (
    <>
      <button className="bare muted back" onClick={() => go({ screen: 'tasks' })}>
        <ArrowLeft size={15} />
        全部任务
      </button>
      <Title
        text={t.title}
        description={
          <span className="co-flex">
            <StatusTag value={t.status} />
            {t.project.name} · {t.group ? '跨工程协作' : '多人讨论'}
          </span>
        }
      >
        {t.group && t.status === 'accepted' && <RememberTask task={t} />}
        <Open target={{ kind: 'task', id: t.id }} label="任务目录" />
        {active(t.status) ? (
          <button className="btn" onClick={() => tryRun(() => call('pause', t.id))}>
            <Pause size={15} />
            暂停
          </button>
        ) : (
          <DeleteTask task={t} />
        )}
      </Title>
      {t.status === 'interrupted' && (
        <div className="co-panel co-stack">
          <small>本轮意外停止，未重新派发。请先核对本机进程、外部回执与实际文件。</small>
          <input className="input" aria-label="核对说明" value={note} onChange={(e) => set(e.target.value)} />
          <button
            className="btn"
            disabled={!note.trim()}
            onClick={() =>
              tryRun(async () => {
                await call('roomReconcile', { id: t.id, note })
                await refresh()
                await load()
              })
            }
          >
            确认已核对
          </button>
        </div>
      )}
      {t.originId && state.tasks.some((x) => x.id === t.originId) && (
        <button className="bare accent" onClick={() => go({ screen: 'task', id: t.originId })}>
          查看原讨论
        </button>
      )}
      {t.room ? <Discussion task={t} /> : <Board task={t} load={load} />}
    </>
  )
}
