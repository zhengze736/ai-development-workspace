import { lazy as lazyJourney } from 'react'
const Coordination = lazyJourney(() => import('./coordination').then((m) => ({ default: m.Coordination })))
const JourneyStatus = lazyJourney(() => import('./journey').then((m) => ({ default: m.JourneyStatus })))
import { Transcript, PrepareReview, Reply } from './conversation'
import { FollowPanel } from './follow-panel'
import { lazy, Suspense } from 'react'
const AcceptedOption = lazy(() => import('./organize').then((m) => ({ default: m.AcceptedOption })))
import type { LessonMode } from '../shared/organize'
import { TaskHandoff } from './handoff'
import { WritePractice } from './asset-bank'
import { DeleteTask, LegacyCodex, TrackButton } from './task-actions'
import { retryPolicy, connectionTitle } from '../shared/retry'
import { AntigravityDraft } from './antigravity-draft'
import { RecallPreview, ContextResult, RememberTask } from './memory'
import { draftFor } from './settings'
import appMark from '../brand/AI-Development-Workspace-Icon.svg'
import { roleLabel, providers, supportsDesktop, isGreeting, type Provider } from '../shared/workspace'
import { useCallback, useState, useEffect, useRef } from 'react'
import {
  Pause,
  Play,
  Clock3,
  RefreshCw,
  ArrowUpRight,
  CheckCircle2,
  Info,
  TriangleAlert,
  ChevronRight,
  ChevronsUpDown,
  FileCode2,
  Terminal,
  ArrowLeft,
  ChevronDown,
  ArrowUp,
  Eye,
  ClipboardCheck,
  ShieldCheck,
  FolderOpen,
  Maximize2,
} from 'lucide-react'
import {
  active,
  statuses,
  type Task,
  type Attempt,
  type Log,
  type Check,
  type Approval,
} from '../shared/model'
import { useApp, call, stamp, StatusTag, Open, Path, Title, Empty, CheckBox, Dialog } from './ui'
function Gallery({ id, seq }: { id: string; seq: number }) {
  const { modal } = useApp()
  const [src, set] = useState(''),
    [warning, fail] = useState('')
  useEffect(() => {
    void call('image', { id, seq })
      .then(set)
      .catch((e) => fail(e.message))
  }, [id, seq])
  return src ? (
    <button
      className="screenshot"
      aria-label="放大网页截图"
      onClick={() =>
        modal(
          <Dialog title="网页验收截图" wide onClose={() => modal(null)}>
            <img className="fullshot" src={src} alt="网页检查原图" />
          </Dialog>,
        )
      }
    >
      <img src={src} alt="网页验收截图" />
      <Maximize2 size={16} />
    </button>
  ) : (
    <small>{warning || '读取中…'}</small>
  )
}
function CheckLine({ value: c, id, seq }: { value: Check; id: string; seq: number }) {
  const Icon = c.status === 'pass' ? CheckCircle2 : c.status === 'info' ? Info : TriangleAlert
  return (
    <div className={'check-line ' + c.status}>
      <div className="flex">
        <Icon size={17} />
        <b>{c.name}</b>
        <div className="spacer" />
        <span>{{ pass: '通过', fail: '失败', missing: '未通过', info: '说明' }[c.status]}</span>
      </div>
      <pre tabIndex={0}>{c.detail}</pre>
      {c.image && <Gallery id={id} seq={seq} />}
    </div>
  )
}
function CaptureExperience({ task }: { task: Task }) {
  const { modal } = useApp()
  if (task.status !== 'accepted') return null
  return (
    <button
      className="btn"
      onClick={() =>
        modal(
          <WritePractice
            initial={{
              name: task.title.slice(0, 54),
              role: task.input.role || 'common',
              criteria: task.input.acceptance.join('\n'),
              content: task.verdict?.note || '',
            }}
          />,
        )
      }
    >
      整理为经验
    </button>
  )
}
function Review({ task, accept }: { task: Task; accept: boolean }) {
  const { modal, refresh, toast, state } = useApp()
  const [capture, chooseCapture] = useState<LessonMode | null>(
    state.collector?.policies.find((k) => k.projectId === task.project.id)?.provider || null,
  )
  const [flags, setFlags] = useState<boolean[]>(task.input.acceptance.map(() => false))
  const [text, write] = useState(''),
    [busy, set] = useState(false),
    [error, fail] = useState('')
  async function save() {
    set(true)
    try {
      await call('review', { id: task.id, accept, note: text, capture: accept ? capture : undefined })
      await refresh()
      modal(null)
      toast(accept ? (capture ? '已验收，整理结果可在研发资产库确认。' : '已记录本轮验收') : '已退回修改')
    } catch (e) {
      fail((e as Error).message)
      set(false)
    }
  }
  return (
    <Dialog
      title={accept ? '确认实际验收结果' : '退回修改'}
      onClose={() => {
        if (!busy) modal(null)
      }}
      footer={
        <>
          <button className="btn" disabled={busy} onClick={() => modal(null)}>
            取消
          </button>
          <button
            className={'btn ' + (accept ? 'primary' : 'danger')}
            disabled={!text.trim() || busy || (accept && !flags.every(Boolean))}
            onClick={save}
          >
            {busy ? '复查中…' : accept ? '确认已验收' : '确认退回'}
          </button>
        </>
      }
    >
      {accept && (
        <>
          <p className="muted">下面的勾选会作为本轮人工证据保存。请只确认你已经核实的条件。</p>
          <div className="picker">
            {task.input.acceptance.map((c, i) => (
              <CheckBox
                key={i}
                value={flags[i]}
                onChange={(v) => setFlags((old) => old.map((f, n) => (n === i ? v : f)))}
              >
                {c}
              </CheckBox>
            ))}
          </div>
        </>
      )}
      {accept && (
        <Suspense fallback={null}>
          <AcceptedOption task={task} value={capture} change={chooseCapture} />
        </Suspense>
      )}
      <label>
        {accept ? '核验说明' : '需要修改的内容'}
        <textarea
          value={text}
          maxLength={1400}
          onChange={(e) => write(e.target.value)}
          rows={4}
          className="input"
          placeholder={accept ? '记录验证环境、实际操作和结果' : '写明未达到的要求'}
        />
      </label>
      {error && (
        <div className="notice warn" role="alert">
          {error}
        </div>
      )}
    </Dialog>
  )
}
function Timeline({ logs, working }: { logs: Log[]; working: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (ref.current && working) ref.current.scrollTop = ref.current.scrollHeight
  }, [logs, working])
  return (
    <div className="timeline" tabIndex={0} ref={ref}>
      {logs.map((item, i) => (
        <div key={i}>
          <time>{new Date(item.time).toTimeString().slice(0, 8)}</time>
          <span>{item.message}</span>
        </div>
      ))}
      {!logs.length && <p>本轮还没有记录。</p>}
    </div>
  )
}
function History({ task, attempt: a, logs }: { task: Task; attempt: Attempt; logs: Log[] }) {
  const working = active(a.status)
  return (
    <>
      <div className="user-bubble">
        {a.repair ? '自动修复 ' + a.repair + ' · 复测上轮未通过的检查' : a.prompt}
      </div>
      <div className="speaker">
        <img width="26" height="26" src={appMark} alt="" />
        {task.journey?.manual ? '本机检查' : providers[a.provider || 'codex']}{' '}
        <small>
          第 {a.seq} 轮 · {stamp(a.start, true)}
        </small>
      </div>
      {working ? (
        <Timeline logs={logs} working />
      ) : (
        <>
          {a.reply ? <Reply text={a.reply} /> : !a.reason && <p>本轮未返回完整答复。</p>}
          {a.conversation?.id &&
            (a.conversation.provider === 'codex' ||
              (a.conversation.provider === 'deepseek' && a.conversation.sent && a.conversation.workspace)) &&
            !active(task.status) && <Transcript task={task} attempt={a} key={a.seq} />}

          <details className="log-details">
            <summary>执行记录 · {logs.length} 条</summary>
            <Timeline logs={logs} working={false} />
          </details>
        </>
      )}
      {!!task.history.length && (
        <details className="log-details">
          <summary>历史复核意见</summary>
          {task.history.map((i) => (
            <p key={i.time}>
              {stamp(i.time, true)} {i.message}
            </p>
          ))}
        </details>
      )}
    </>
  )
}
function Changes({ task, attempt: a }: { task: Task; attempt: Attempt }) {
  const { tryRun } = useApp()
  return (
    <>
      <p className="muted">
        {task.tracking
          ? '关联以来的文件变化，包含其他来源的改动。这里只显示路径和变化类型。'
          : '本轮期间的目录变化，可能包含其他编辑者的改动。依赖、构建输出和敏感路径已跳过。'}
      </p>
      {!a.changes.length && (
        <Empty icon={FileCode2} title={active(a.status) ? '本轮结束后生成差异' : '未检测到文件变化'} />
      )}
      {a.changes.map((c, i) => (
        <details className="change" key={c.path} open={i === 0}>
          <summary>
            <ChevronDown size={14} />
            <b>{c.path}</b>
            <span>{c.type}</span>
          </summary>
          <div className="diff" tabIndex={0}>
            {c.patch?.split('\n').map((line, i) => (
              <code
                key={i}
                className={line.startsWith('+') ? 'added' : line.startsWith('-') ? 'removed' : ''}
              >
                {line || ' '}
              </code>
            )) || <p>请在项目目录中核对文件。</p>}
          </div>
          <button
            className="bare accent"
            onClick={() => tryRun(() => call('open', { kind: 'changes', id: task.id, relative: c.path }))}
          >
            定位文件
            <ArrowUpRight size={14} />
          </button>
        </details>
      ))}
    </>
  )
}
function ToolApproval({ request, client }: { request: Approval; client: string }) {
  const { refresh, toast } = useApp()
  const [pending, setPending] = useState(false)
  const ref = useRef<HTMLElement>(null)
  const skill = request.scope === 'skill'
  useEffect(() => {
    ref.current?.scrollIntoView({ block: 'nearest' })
  }, [request.token])
  async function answer(allow: boolean) {
    if (pending) return
    setPending(true)
    try {
      await call('answerApproval', { taskId: request.taskId, seq: request.seq, token: request.token, allow })
    } catch (e) {
      toast((e as Error).message, true)
      setPending(false)
    } finally {
      await refresh().catch(() => {})
    }
  }
  return (
    <section ref={ref} id="pending-tool" className="tool-approval" aria-labelledby="tool-title">
      <div className="flex wrap">
        <ShieldCheck size={20} aria-hidden="true" />
        <h2 id="tool-title" aria-live="polite">
          {request.title}
          {skill ? ' · ' + request.skill : ''}
        </h2>
        <span className="spacer" />
        <small>
          {client} · 第 {request.seq} 轮
        </small>
      </div>
      <p>
        {skill
          ? '这是项目外的技能说明。本次仅可读取下方文件，不授权修改或运行脚本。'
          : '当前项目　' + request.project}
      </p>
      <pre tabIndex={0} aria-label={request.kind === 'execute' ? '待确认命令' : '操作目标'}>
        {request.details}
      </pre>
      <div className="flex wrap">
        <small>
          {client === 'Codex' ? '该命令可能超出沙箱权限，请核对完整内容。' : '只对这一次操作生效'}
        </small>
        <span className="spacer" />
        <button type="button" className="btn" disabled={pending} onClick={() => answer(false)}>
          拒绝
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={pending}
          onClick={(event) => {
            if (event.detail < 2) void answer(true)
          }}
        >
          仅允许本次
        </button>
      </div>
    </section>
  )
}
function TrackedTask({ task: t }: { task: Task }) {
  const { go, state, tryRun, modal, toast, refresh } = useApp()
  const linked = !!t.tracking?.threadId
  const [tab, pick] = useState(linked ? '对话' : '改动')
  const a = t.attempts.at(-1)
  const available = state.projects.some((p) => p.id === t.project.id)
  return (
    <>
      <button className="bare muted back" onClick={() => go({ screen: 'tasks' })}>
        <ArrowLeft size={15} />
        全部任务
      </button>
      <Title
        text={t.title}
        description={
          <span className="flex">
            <StatusTag value={t.status} />
            {t.project.name} · {providers[t.input.provider || 'codex']}
          </span>
        }
      >
        <CaptureExperience task={t} />
        <DeleteTask task={t} />
        {!linked && available && t.status !== 'accepted' && (
          <button className="btn" onClick={() => modal(<TaskHandoff task={t} />)}>
            交给本地 AI
          </button>
        )}
        {linked && (
          <button
            className="btn primary"
            onClick={() => tryRun(async () => toast(await call('openConversation', { id: t.id, seq: 0 })))}
          >
            <ArrowUpRight size={16} />
            打开原对话
          </button>
        )}
      </Title>
      {!available && <div className="notice warn">请重新添加原项目目录，以便读取对话和复核文件。</div>}
      {available && !active(t.status) && <FollowPanel task={t} />}
      <div className="task-layout">
        <section className="panel detail">
          <div className="detail-tabs">
            {(linked ? ['对话', '改动', '验收'] : ['改动', '验收']).map((name) => (
              <button
                key={name}
                aria-pressed={tab === name}
                className={tab === name ? 'chosen' : ''}
                onClick={() => pick(name)}
              >
                {name}
                {name === '改动' && a ? ' ' + a.changes.length : ''}
              </button>
            ))}
          </div>
          <div className="tab-body">
            {tab === '对话' && <Transcript task={t} />}
            {tab !== '对话' && !a && (
              <Empty
                icon={ClipboardCheck}
                title="尚未发起本地复核"
                detail="完成修改后，发起本地复核可查看关联以来的文件变化。"
              />
            )}
            {tab === '改动' && a && <Changes task={t} attempt={a} />}
            {tab === '验收' && a && (
              <>
                <h2>本地复核 · 第 {a.seq} 次</h2>
                <ol>
                  {t.input.acceptance.map((text, i) => (
                    <li key={i}>{text}</li>
                  ))}
                </ol>
                {a.checks.map((c, i) => (
                  <CheckLine key={i} value={c} id={t.id} seq={a.seq} />
                ))}
                {t.status === 'review' && available && (
                  <div className="actions review-bar">
                    <button className="btn" onClick={() => modal(<Review task={t} accept={false} />)}>
                      退回修改
                    </button>
                    <button className="btn primary" onClick={() => modal(<Review task={t} accept />)}>
                      <ClipboardCheck size={16} />
                      逐项验收
                    </button>
                  </div>
                )}
                {t.verdict && (
                  <div className="note">
                    {statuses[t.verdict.type]} · {t.verdict.note}
                  </div>
                )}
                <details className="log-details">
                  <summary>历史复核意见</summary>
                  {t.history.map((x, i) => (
                    <p key={i}>
                      {stamp(x.time, true)} {x.message}
                    </p>
                  ))}
                </details>
              </>
            )}
          </div>
        </section>
        <div className="task-side">
          <section className="panel padded col">
            <h2>本地版本</h2>
            {t.project.orca && (
              <small>
                Orca · {t.project.orca.repo} / {t.project.orca.branch}
                {t.tracking?.orcaTask ? ' · ' + t.tracking.orcaTask.id : ''}
              </small>
            )}
            {!!t.resources.length && (
              <small>计划选用 · {t.resources.map((r) => r.name + ' ' + r.version).join('、')}</small>
            )}
            <small>记录于 {stamp(t.created, true)}</small>
            {t.originId && state.tasks.some((s) => s.id === t.originId) && (
              <button className="bare accent" onClick={() => go({ screen: 'task', id: t.originId })}>
                查看原任务
              </button>
            )}
            <Path path={t.project.path} />
            {a && (
              <small>
                上次比对 {stamp(a.start, true)} · {a.changes.length} 个文件变化
              </small>
            )}
            {a?.reason && <small>{a.reason}</small>}
            {a && t.status === 'review' && tab !== '验收' && (
              <button className="btn primary" onClick={() => pick('验收')}>
                查看验收条件
              </button>
            )}
            <button
              className={'btn' + (a ? '' : ' primary')}
              disabled={!available}
              onClick={() => modal(<PrepareReview task={t} onReady={() => pick('验收')} />)}
            >
              <ClipboardCheck size={16} />
              {a ? '重新发起复核' : '发起本地复核'}
            </button>
            {a && (
              <button
                className="btn"
                disabled={!available}
                onClick={() =>
                  tryRun(async () => {
                    const message = await call('verify', t.id)
                    await refresh()
                    toast(message, message !== '当前工程与记录一致。')
                  })
                }
              >
                <RefreshCw size={16} />
                核对版本
              </button>
            )}
            {t.status === 'accepted' && (
              <button className="btn" onClick={() => go({ screen: 'delivery', id: t.project.id })}>
                交付与回滚
              </button>
            )}
            <Open target={{ kind: 'task', id: t.id }} label="任务目录" />
          </section>
        </div>
      </div>
    </>
  )
}

export function TaskView() {
  const { nav, go, tryRun, refresh, ask, modal, toast, state, updateDraft, draft } = useApp()
  const id = nav.id!
  const [task, set] = useState<Task>()
  const [round, pick] = useState(0),
    [tab, show] = useState('对话')
  const [logs, record] = useState<Log[]>([])
  const [input, write] = useState('')
  const [executor, chooseAI] = useState<Provider>()
  const [checking, check] = useState(false)
  const [reconnecting, connecting] = useState(false)
  const load = useCallback(async () => {
    const data = await call('task', id)
    const seq = round || data.attempts.length
    const next = data.tracking ? [] : await call('logs', { id, seq })
    set(data)
    record(next)
  }, [id, round])
  useEffect(() => {
    void tryRun(load)
    let delay = 0
    const off = window.workspace.listen((changed) => {
      if (changed === id && !delay)
        delay = window.setTimeout(() => {
          delay = 0
          void tryRun(load)
        }, 250)
    })
    return () => {
      off()
      clearTimeout(delay)
    }
  }, [load])
  if (!task) return <div className="loading">正在读取任务…</div>
  if (task.tracking) return <TrackedTask task={task} />
  if (task.group || task.room)
    return (
      <Suspense fallback={<div className="loading">读取协作记录…</div>}>
        <Coordination task={task} load={load} />
      </Suspense>
    )
  const t = task
  const a = t.attempts[(round || t.attempts.length) - 1]
  const working = active(t.status)
  const approval = state.approvals.find((item) => item.taskId === id)
  const latest = a.seq === t.attempts.length
  const pending = t.status === 'review'
  const provider = executor || t.input.provider || 'codex'
  const native = t.input.destination === 'desktop'
  const conversation = a.conversation
  const pendingReply =
    !working &&
    !a.reply &&
    conversation?.provider === 'codex' &&
    conversation.sent &&
    ['failed', 'interrupted'].includes(a.status)
  const codexBusy = working && t.input.provider === 'codex'
  const handingOff = codexBusy && latest && !!conversation?.verified
  const appName = provider === 'deepseek' ? 'DeepSeek' : providers[provider]
  const plain = !!t.input.plain
  const stayHere = provider === 'codex' && t.input.autoOpenCodex === false
  const linkedCodex = native && provider === 'codex' && !!conversation?.id && !stayHere
  const agySession = provider === 'antigravity' && !!a.cliSession?.id
  const script = t.input.script
  const settings = state.projects.find((p) => p.id === t.project.id)
  const canRetry =
    settings && latest && provider === (a.provider || t.input.provider || 'codex')
      ? retryPolicy(t, a)
      : undefined
  const receiptTitle = connectionTitle(conversation, working && latest, canRetry)
  const needsConnection =
    native &&
    provider === 'deepseek' &&
    latest &&
    !working &&
    ['failed', 'paused', 'interrupted'].includes(a.status)
  const reconnect = () =>
    tryRun(async () => {
      connecting(true)
      try {
        toast(await call('deepseekExtension', 'connect'))
        await refresh()
      } finally {
        connecting(false)
      }
    })
  const canCheck =
    !working &&
    ['review', 'blocked', 'accepted', 'rejected'].includes(t.status) &&
    a.checks.some((c) => c.kind === 'agent' && c.status === 'pass') &&
    !a.checks.some((c) => c.kind === 'agent' && c.status !== 'pass')
  async function next(recheck: boolean, retry = false) {
    const check = script ? (await call('scripts', t.project.id)).find((s) => s.name === script) : undefined
    if (script && !check) throw Error('项目脚本缺失，请恢复后继续或新建任务。')
    const followup = retry ? a.prompt : input || (t.verdict?.type === 'rejected' ? t.verdict.note : '')
    const recall =
      recheck || plain
        ? null
        : await call('recall', {
            projectId: t.project.id,
            request: (t.input.request + '\n' + followup).trim(),
            role: t.input.role,
          })
    const priorIds = retry && a.context ? new Set(a.context.snippets.map((h) => h.id)) : null
    const selection = recall
      ? {
          token: recall.token,
          ids: recall.hits.filter((h) => !priorIds || priorIds.has(h.id)).map((h) => h.id),
        }
      : undefined
    ask({
      title: retry
        ? '将第 ' + a.seq + ' 轮原文重新发送给 ' + providers[a.provider || t.input.provider || 'codex'] + '？'
        : recheck
          ? '重新执行检查？'
          : (native && conversation?.id) || agySession
            ? '发送到 ' + appName + ' 原对话？'
            : plain
              ? '发送消息？'
              : '继续这条任务？',
      body: (
        <>
          <p>
            {retry
              ? canRetry === 'verify'
                ? '上次发送结果不确定。请先在客户端确认没有执行这条消息，再重发。'
                : '沿用原项目和本轮原文，重新核对资料后发送一次。保留原失败记录。'
              : recheck
                ? '只复查当前版本，不调用模型。将保存为新一轮，原记录继续保留。'
                : linkedCodex
                  ? '如果 Codex 仍在使用原对话，工作台将保留这条补充，不会新建分支。也可直接在 Codex 中输入。'
                  : (native && conversation?.id) || agySession
                    ? plain
                      ? '仅把补充消息发到原对话，保持只读。'
                      : '使用相同的项目目录和会话编号发送本轮补充。请先确认应用中没有正在执行的操作。'
                    : plain
                      ? '将发送本轮原文，不带工作流或验收条件。'
                      : '将沿用项目、原需求和资料版本，并结合现有文件及最近几轮记录，使用 ' +
                        providers[provider] +
                        ' 重新执行。请核对当前资料可用于该模型。'}
          </p>
          {native && !!recall?.hits.length && <small>勾选的记忆会保存在 {appName} 原对话中。</small>}
          {recall && selection && <RecallPreview data={recall} selection={selection} />}
          {retry ? (
            <>
              <b>{t.project.name}</b>
              <div className="note">{a.prompt}</div>
            </>
          ) : (
            input && !recheck && <div className="note">{input}</div>
          )}
          {check && (
            <div className="notice warn">
              将以本机用户身份执行项目脚本 npm run {check.name}。<code>{check.body}</code>
            </div>
          )}
        </>
      ),
      confirm: retry
        ? canRetry === 'verify'
          ? '确认未执行并重发'
          : '确认重新发送'
        : recheck
          ? '执行检查'
          : '确认继续',
      accept: async () => {
        if (retry)
          await call('retryTask', {
            id,
            seq: a.seq,
            approval: check?.fingerprint,
            recall: selection,
            confirmedUnsent: canRetry === 'verify',
          })
        else if (recheck) await call('recheck', { id, approval: check?.fingerprint })
        else
          await call('continue', {
            id,
            provider,
            prompt: followup,
            recall: selection,
            approval: check?.fingerprint,
          })
        if (!retry) write('')
        pick(0)
        show(recheck ? '验收' : '对话')
        await refresh()
        await load()
      },
    })
  }
  return (
    <>
      <button className="bare muted back" onClick={() => go({ screen: 'tasks' })}>
        <ArrowLeft size={15} />
        全部任务
      </button>
      <Title
        text={t.title}
        description={
          <span className="flex">
            {approval ? (
              <span className="tag s-blocked">等待确认</span>
            ) : latest && pendingReply ? (
              <span className="tag s-blocked">待核对回复</span>
            ) : (
              <StatusTag value={t.status} />
            )}
            <span>{t.project.name}</span> ·{' '}
            {t.journey
              ? '需求计划'
              : plain
                ? '普通对话'
                : t.input.mode === 'develop'
                  ? '开发任务'
                  : '只读分析'}
          </span>
        }
      >
        <CaptureExperience task={t} />
        <DeleteTask task={t} />
        <Open target={{ kind: 'task', id }} label="任务目录" />
        {working ? (
          <button
            className="btn"
            disabled={t.status === 'stopping'}
            onClick={() => tryRun(() => call('pause', id))}
          >
            <Pause size={15} />
            暂停
          </button>
        ) : (
          !plain && (
            <button
              className="btn"
              disabled={!settings || checking}
              title="比对工程与证据是否变化"
              onClick={() =>
                tryRun(async () => {
                  check(true)
                  try {
                    const msg = await call('verify', id)
                    await load()
                    toast(msg, !msg.includes('一致。') || msg.includes('不一致'))
                  } finally {
                    check(false)
                  }
                })
              }
            >
              <RefreshCw className={checking ? 'spin' : ''} size={15} />
              核对版本
            </button>
          )
        )}
      </Title>
      {t.journey && settings && (
        <Suspense fallback={null}>
          <JourneyStatus
            task={t}
            onRefresh={load}
            onReview={() => {
              pick(0)
              show('验收')
            }}
          />
        </Suspense>
      )}
      {!settings && <div className="notice warn">项目已移除，重新添加原目录后可继续。</div>}
      {settings && latest && !working && !plain && !!(conversation?.id || a.cliSession?.id) && (
        <FollowPanel task={t} />
      )}
      {approval && (
        <ToolApproval
          key={approval.token}
          request={approval}
          client={providers[approval.taskId === id ? t.input.provider || 'codex' : provider]}
        />
      )}
      {!working &&
        settings &&
        !native &&
        (a.provider || t.input.provider || 'codex') === 'codex' &&
        !t.attempts.some((x) => x.conversation?.id) && <LegacyCodex task={t} />}
      {t.originId && state.tasks.some((s) => s.id === t.originId) && (
        <button className="bare accent" onClick={() => go({ screen: 'task', id: t.originId })}>
          查看原任务
        </button>
      )}
      {native && (
        <div className="native-conversation" role="status">
          <div className="col">
            <b>
              {appName} ·{' '}
              {receiptTitle ||
                (pendingReply
                  ? '原执行未完整交接'
                  : codexBusy && !latest
                    ? '当前轮次执行中'
                    : handingOff
                      ? conversation?.linked
                        ? '已请求打开对话'
                        : '正在交接对话'
                      : conversation?.occupied
                        ? '本轮未发送'
                        : conversation?.sent
                          ? a.reply
                            ? '已收到回复'
                            : '消息已发送'
                          : conversation?.id
                            ? '已关联对话'
                            : conversation?.opened
                              ? '正在连接应用'
                              : working
                                ? '正在准备项目'
                                : '尚未关联对话')}
            </b>
            <small>
              {canRetry === 'verify'
                ? '请先在客户端核对是否执行。确认没有执行后，可重发本轮原文。'
                : canRetry === 'unsent'
                  ? '本轮没有投递。可直接重发，无需重新输入。'
                  : working && latest && conversation?.delivery === 'reconnecting'
                    ? '只恢复本轮消息回执，不会重复提交。'
                    : working &&
                        latest &&
                        conversation?.delivery === 'connecting' &&
                        conversation.connectAttempt
                      ? '正在等待应用就绪，尚未发送消息。'
                      : conversation?.warning ||
                        (codexBusy
                          ? conversation?.linked
                            ? '已释放会话，工作台正在核对结果。'
                            : t.status === 'stopping'
                              ? '正在停止本轮并释放会话。'
                              : stayHere
                                ? '正在等待 Codex 回复，本轮结束后留在工作台。'
                                : '本轮由工作台执行，收到回复并释放会话后自动打开 Codex。'
                          : conversation?.occupied
                            ? '请在 Codex 中继续这段对话，或离开占用它的窗口后再试。'
                            : conversation?.id
                              ? conversation?.sent && !a.reply && !working
                                ? '请先在应用中核实结果，避免重复发送。'
                                : linkedCodex
                                  ? '可在 Codex 继续，回来后点“刷新对话”查看最新消息。'
                                  : stayHere
                                    ? '可在这里追问，也可进入 Codex 继续。'
                                    : '可直接在应用中继续对话。这里只记录通过工作台发起的轮次。'
                              : '同一项目目录，使用应用中的登录和会话。')}
            </small>
          </div>
          <div className="spacer" />
          {canRetry && (
            <button
              className="btn primary"
              disabled={reconnecting}
              onClick={() => tryRun(() => next(false, true))}
            >
              <RefreshCw size={15} />
              重新发送
            </button>
          )}
          {needsConnection && (
            <button className="btn" disabled={reconnecting} onClick={reconnect}>
              {reconnecting ? '连接中…' : '重新连接'}
            </button>
          )}
          {conversation?.occupied && !working && (
            <button
              className="btn"
              onClick={() =>
                tryRun(async () => {
                  await call('copy', a.prompt)
                  toast('已复制本轮未发送内容。')
                })
              }
            >
              复制未发送内容
            </button>
          )}
          {conversation?.id && (
            <button
              disabled={codexBusy || reconnecting}
              className={canRetry ? 'btn' : 'btn primary'}
              onClick={() => tryRun(async () => toast(await call('openConversation', { id, seq: a.seq })))}
            >
              <ArrowUpRight size={16} />
              {codexBusy ? '等待本轮结束' : '打开原对话'}
            </button>
          )}
          {!conversation?.id && !working && (
            <button className="btn" onClick={() => go({ screen: 'settings', id: provider })}>
              检查应用设置
            </button>
          )}
        </div>
      )}
      {!approval && a.provider === 'antigravity' && (
        <div className="native-conversation" role="status">
          <div className="col">
            <b>
              Antigravity ·{' '}
              {a.cliSession?.verified
                ? '已收到回复'
                : a.cliSession?.sent
                  ? working
                    ? '已接收消息'
                    : '未确认完成'
                  : a.cliSession?.id
                    ? '本机会话已建立'
                    : working
                      ? '正在建立会话'
                      : '未确认会话编号'}
            </b>
            <small>
              {a.cliSession?.id
                ? '工作台追问沿用 CLI 会话。转到桌面应用将新建独立草稿。'
                : '可将当前需求带入桌面应用，经确认后手动发送。'}
            </small>
          </div>
          {!working && settings && (
            <button
              className="btn primary"
              onClick={() =>
                modal(
                  <AntigravityDraft
                    project={t.project}
                    fromTask
                    data={{
                      input: t.input,
                      resources: t.resources,
                      followup: latest && input.trim() ? input : a.seq > 1 ? a.prompt : undefined,
                    }}
                  />,
                )
              }
            >
              <ArrowUpRight size={16} />
              转到反重力应用
            </button>
          )}
        </div>
      )}
      {!native && canRetry && (
        <div className="native-conversation" role="status">
          <div className="col">
            <b>
              {providers[a.provider || t.input.provider || 'codex']} · {receiptTitle}
            </b>
            <small>请先核对执行记录，确认没有执行后再重发。</small>
          </div>
          <button className="btn primary" onClick={() => tryRun(() => next(false, true))}>
            <RefreshCw size={15} />
            重新发送
          </button>
        </div>
      )}
      {a.reason && a.reason !== conversation?.warning && (
        <div className="notice warn">
          <TriangleAlert size={16} />
          {a.reason}
        </div>
      )}
      <div className="task-layout">
        <div className="panel detail">
          <div className="detail-tabs">
            {(plain ? ['对话'] : ['对话', '改动', '验收']).map((title) => (
              <button key={title} className={title === tab ? 'chosen' : ''} onClick={() => show(title)}>
                {title}
                {title === '改动' && ' ' + a.changes.length}
              </button>
            ))}
            <div className="spacer" />
            <ChevronsUpDown size={14} className="muted" />
            <select
              aria-label="执行轮次"
              value={a.seq}
              onChange={(e) =>
                pick(Number(e.target.value) === t.attempts.length ? 0 : Number(e.target.value))
              }
            >
              {[...t.attempts].reverse().map((item) => (
                <option key={item.seq} value={item.seq}>
                  第 {item.seq} 轮 · {item.seq === t.attempts.length ? '最新' : statuses[item.status]}
                </option>
              ))}
            </select>
          </div>
          <div className="tab-body">
            {tab === '对话' && <History task={t} attempt={a} logs={logs} />}
            {tab === '改动' && <Changes task={t} attempt={a} />}
            {tab === '验收' && (
              <>
                <h2>原始验收条件</h2>
                <ol>
                  {t.input.acceptance.map((text, i) => (
                    <li key={i}>{text}</li>
                  ))}
                </ol>
                <div className="flex">
                  <h2>检查结果</h2>
                  <div className="spacer" />
                  {canCheck && latest && settings && (
                    <button className="bare accent" onClick={() => tryRun(() => next(true))}>
                      <RefreshCw size={14} />
                      重新检查
                    </button>
                  )}
                </div>
                {a.checks.map((c, i) => (
                  <CheckLine key={i} value={c} id={id} seq={a.seq} />
                ))}
                {!a.checks.length && <Empty icon={Terminal} title="本轮暂无检查结果" />}
                {pending && latest && settings && (
                  <div className="actions review-bar">
                    <button className="btn" onClick={() => modal(<Review task={t} accept={false} />)}>
                      退回修改
                    </button>
                    <button
                      className="btn primary"
                      disabled={!!t.journey && !a.previewedAt}
                      title={t.journey && !a.previewedAt ? '请先打开本轮预览' : undefined}
                      onClick={() => modal(<Review task={t} accept />)}
                    >
                      <ClipboardCheck size={16} />
                      逐项验收
                    </button>
                  </div>
                )}
              </>
            )}
            {t.verdict && latest && (
              <div className="note">
                {statuses[t.verdict.type]} · {t.verdict.note}
              </div>
            )}
          </div>
          {!working && latest && settings && !t.journey?.manual && (
            <div className="follow">
              {!native && !t.journey && (
                <select
                  className="input executor-next"
                  value={provider}
                  aria-label="继续时使用的 AI"
                  onChange={(e) => chooseAI(e.target.value as Provider)}
                >
                  {(Object.keys(providers) as Provider[])
                    .filter((p) => p !== 'local' || t.input.mode === 'analyze')
                    .map((p) => (
                      <option value={p} key={p}>
                        {providers[p]}
                      </option>
                    ))}
                </select>
              )}
              <textarea
                rows={2}
                aria-label="补充需求"
                placeholder={
                  (native && conversation?.id) || agySession
                    ? '发到 ' + appName + ' 原对话…'
                    : plain
                      ? '输入消息…'
                      : t.status === 'paused'
                        ? '补充要求，或直接从现有文件继续…'
                        : '补充需求、说明问题或继续上轮任务…'
                }
                value={input}
                onChange={(e) => write(e.target.value)}
              />
              {linkedCodex && input.trim() && (
                <button
                  className="btn compact"
                  onClick={() =>
                    tryRun(async () => {
                      await call('copy', input)
                      await call('openConversation', { id, seq: a.seq })
                      toast('补充内容已复制。请在 Codex 原对话粘贴并发送。')
                    })
                  }
                >
                  复制并打开 Codex
                </button>
              )}
              <button
                className="btn primary compact"
                disabled={(plain || native || agySession) && !input.trim()}
                onClick={() => tryRun(() => next(false))}
              >
                {t.status === 'paused' ? <Play size={15} /> : <ArrowUp size={15} />}
                {(native && conversation?.id) || agySession
                  ? '发到原对话'
                  : canRetry && native
                    ? '发送补充'
                    : plain
                      ? '发送消息'
                      : '继续执行'}
              </button>
            </div>
          )}
        </div>
        <div className="task-side">
          {!working && latest && settings && <RememberTask task={t} />}
          {pending && latest && tab !== '验收' && (
            <button className="go-review" onClick={() => show('验收')}>
              <ShieldCheck size={18} />
              查看结果并验收
              <ChevronRight size={15} />
            </button>
          )}
          {t.status === 'accepted' && t.input.mode === 'develop' && latest && (
            <button
              className="go-review"
              onClick={() => go({ screen: 'delivery', id: t.project.id, resources: [t.id] })}
            >
              交付此版本
              <ChevronRight size={15} />
            </button>
          )}
          <section className="panel padded">
            <h2>执行信息</h2>
            {a.context && <ContextResult info={a.context} />}
            <small>{plain ? '执行 AI' : '执行 AI / 岗位'}</small>
            <span>
              {providers[a.provider || 'codex']}
              {!plain && ' · ' + roleLabel(t.input.role || 'frontend')}
            </span>
            {conversation?.id && (
              <>
                <small>应用会话编号</small>
                <Path path={conversation.id} />
              </>
            )}
            {a.cliSession?.id && (
              <>
                <small>反重力 CLI 会话编号</small>
                <Path path={a.cliSession.id} />
              </>
            )}
            {!working &&
              settings &&
              provider !== 'codex' &&
              ((!native && supportsDesktop(provider)) ||
                (native && !plain && isGreeting(t.input.request))) && (
                <button
                  className="btn"
                  onClick={() => {
                    const fill = () => {
                      const initial = draftFor(state, settings)
                      updateDraft({
                        ...initial,
                        provider,
                        destination: supportsDesktop(provider) ? 'desktop' : 'managed',
                        request: t.input.request,
                        mode: t.input.mode,
                        role: t.input.role || initial.role,
                        acceptance:
                          t.input.acceptance.length === 1 && t.input.acceptance[0] === t.input.request
                            ? []
                            : t.input.acceptance,
                        resourceIds: t.resources
                          .filter((x) => state.resources.some((r) => r.id === x.id && r.enabled))
                          .map((r) => r.id),
                      })
                      go({ screen: 'home', focus: true })
                    }
                    if (draft.request.trim())
                      ask({
                        title: '替换当前草稿？',
                        body: <p>将原需求带到新对话，核对后再发送。</p>,
                        confirm: '带入需求',
                        accept: async () => fill(),
                      })
                    else fill()
                  }}
                >
                  <ArrowUpRight size={15} />
                  带入 {appName} 任务草稿
                </button>
              )}
            {!working && settings && latest && (conversation?.id || a.cliSession?.id) && (
              <TrackButton project={t.project} source={t} />
            )}
            {a.clientTool && <small>已配置岗位工具 · {a.clientTool}</small>}
            {a.model && <small>{a.model}</small>}
            {!!t.knowledge?.length && (
              <>
                <small>项目知识</small>
                {t.knowledge.map((k) => (
                  <span key={k.id}>
                    {k.title} · 第 {k.rev} 版
                  </span>
                ))}
              </>
            )}
            <small>项目</small>
            <div className="flex">
              <FolderOpen size={16} />
              <b>{t.project.name}</b>
              <div className="spacer" />
              {settings && <Open small target={{ kind: 'project', id: t.project.id }} />}
            </div>
            <Path path={t.project.path} />
            {!t.journey && ['html', 'vue', 'react'].includes(t.project.starter || '') && settings && (
              <button className="btn" onClick={() => tryRun(() => call('previewProject', t.project.id))}>
                预览页面
              </button>
            )}
            <small>本轮时间</small>
            <div className="flex">
              <Clock3 size={15} />
              {stamp(a.start, true)} — {a.end ? stamp(a.end) : '进行中'}
            </div>
            {!plain && (
              <>
                <small>选用的资料</small>
                {!t.resources.length && <span>通用任务</span>}
                {t.resources.map((r) => (
                  <button
                    className="resource-link"
                    key={r.id}
                    title={r.path}
                    onClick={() => go({ screen: 'file', kind: r.kind, id: r.id })}
                  >
                    <span>{r.name}</span>
                    <small>{r.version}</small>
                    <ArrowUpRight size={13} />
                  </button>
                ))}
                <small>额外检查</small>
                <div className="col">
                  {script && <span>npm run {script}</span>}
                  {t.input.page && (
                    <span className="flex">
                      <Eye size={14} />
                      {t.input.page.text}
                    </span>
                  )}
                  {!script && !t.input.page && '未选择'}
                </div>
              </>
            )}
          </section>
          {!plain && (
            <section className="panel padded">
              <h2>原始需求</h2>
              <p>{t.input.request}</p>
              <button className="bare accent" onClick={() => show('验收')}>
                查看验收条件
                <ChevronRight size={14} />
              </button>
            </section>
          )}
        </div>
      </div>
    </>
  )
}
