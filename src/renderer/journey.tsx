import { useRef, useState } from 'react'
import {
  ArrowRight,
  Check,
  ChevronDown,
  CircleAlert,
  FileCode2,
  ListChecks,
  MonitorPlay,
  Sparkles,
  LoaderCircle,
} from 'lucide-react'
import type { Input, Project, Task } from '../shared/model'
import type { JourneyDraft } from '../shared/journey'
import type { Recall } from '../shared/knowledge'
import { call, CheckBox, Dialog, useApp } from './ui'
import { RecallPreview } from './memory'
import './journey.css'

const lines = (input: string) =>
  input
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean)
export function JourneyButton({ project, input }: { project: Project; input: Input }) {
  const { modal, toast } = useApp()
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const create = async () => {
    if (pending.current) return
    if (!input.request.trim()) {
      document.querySelector<HTMLTextAreaElement>('.composer > textarea')?.focus()
      toast('先写下要实现的需求。')
      return
    }
    pending.current = true
    setBusy(true)
    let plan: JourneyDraft | undefined
    try {
      plan = await call('journeyPlan', { ...input, provider: 'codex', role: 'frontend' })
      const recall = await call('recall', {
        projectId: project.id,
        role: 'frontend',
        request: plan.request,
        manual: input.personalIds,
      })
      modal(<JourneyDialog project={project} input={input} plan={plan} recall={recall} />)
    } catch (e) {
      if (plan) void call('journeyDiscard', plan.token).catch(() => {})
      toast((e as Error).message, true)
    } finally {
      setBusy(false)
      pending.current = false
    }
  }
  return (
    <button
      className="btn primary journey-start"
      disabled={busy}
      onClick={create}
      title="拟定计划，确认后由本地 Codex 开发和检查"
    >
      {busy ? <LoaderCircle className="spin" size={16} /> : <ListChecks size={16} />}从需求开始
    </button>
  )
}

function JourneyDialog({
  project,
  input,
  plan,
  recall,
}: {
  project: Project
  input: Input
  plan: JourneyDraft
  recall: Recall
}) {
  const { state, modal, go, refresh, clearDraft } = useApp()
  const ready = state.connections.codex.ready
  const [manual, setManual] = useState(!ready)
  const [test, setTest] = useState(input.script === 'test' && !!plan.test)
  const [repair, setRepair] = useState(true)
  const [criteria, setCriteria] = useState(plan.criteria.join('\n'))
  const [scenario, setScenario] = useState(plan.scenario)
  const [scope, setScope] = useState(plan.scope.join(', '))
  const [busy, setBusy] = useState<'suggest' | 'start' | ''>('')
  const [error, setError] = useState('')
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState('')
  const [selection] = useState(() => ({ token: recall.token, ids: recall.hits.map((h) => h.id) }))
  const active = useRef(false),
    closed = useRef(false)
  const cancel = () => {
    if (busy === 'start') return
    closed.current = true
    void call('journeyDiscard', plan.token).catch(() => {})
    modal(null)
  }
  const run = async (action: 'suggest' | 'start') => {
    if (active.current || closed.current) return
    active.current = true
    setBusy(action)
    setError('')
    try {
      if (action === 'suggest') {
        const suggestion = await call('journeySuggest', plan.token)
        if (closed.current) return
        setQuestion(suggestion.question)
        setAnswer('')
        setCriteria(suggestion.criteria.join('\n'))
        setScenario(suggestion.scenario)
        return
      }
      const items = lines(criteria)
      if (question && answer.trim()) items.push(question + ' ' + answer.trim())
      const id = await call('journeyStart', {
        token: plan.token,
        manual,
        repair,
        runTests: test,
        criteria: items,
        scenario,
        scope: scope
          .split(/[,，\n]/)
          .map((s) => s.trim())
          .filter(Boolean),
        approval: plan.build?.fingerprint || (test ? plan.test?.fingerprint : undefined),
        recall: manual ? undefined : selection,
      })
      closed.current = true
      modal(null)
      clearDraft()
      await refresh()
      go({ screen: 'task', id })
    } catch (e) {
      if (!closed.current) setError((e as Error).message)
    } finally {
      active.current = false
      if (!closed.current) setBusy('')
    }
  }
  const notes = state.notes.filter((n) => n.projectId === project.id && input.knowledgeIds?.includes(n.id))
  return (
    <Dialog
      title="确认开发计划"
      wide
      onClose={cancel}
      footer={
        <>
          <button className="btn" disabled={busy === 'start'} onClick={cancel}>
            {busy === 'suggest' ? '停止分析' : '取消'}
          </button>
          <button
            className="btn primary"
            onClick={() => run('start')}
            disabled={!!busy || !criteria.trim() || !!(question && !answer.trim())}
          >
            {busy === 'start' ? <LoaderCircle size={15} className="spin" /> : <ArrowRight size={15} />}
            {manual ? '开始检查' : '确认并开发'}
          </button>
        </>
      }
    >
      <div className="journey-plan">
        <div className="journey-project">
          <FileCode2 size={19} />
          <div>
            <b>{project.name}</b>
            <small>
              {plan.stack} · {project.path}
            </small>
          </div>
          <select
            className="input"
            aria-label="执行方式"
            value={manual ? 'manual' : 'codex'}
            disabled={!!busy}
            onChange={(e) => setManual(e.target.value === 'manual')}
          >
            <option value="codex" disabled={!ready}>
              本机 Codex{ready ? '' : '（未就绪）'}
            </option>
            <option value="manual">仅检查现有工程</option>
          </select>
        </div>
        <div className="journey-route">
          <span>{manual ? '检查当前工程' : 'Codex 开发'}</span>
          {plan.build && (
            <>
              <ArrowRight size={14} />
              <span>构建{test ? '和测试' : ''}</span>
            </>
          )}
          <ArrowRight size={14} />
          <span>网页检查</span>
          <ArrowRight size={14} />
          <span>预览验收</span>
        </div>
        {criteria.trim() !== plan.request.trim() && (
          <details>
            <summary>查看原始需求</summary>
            <p className="journey-goal">{plan.request}</p>
          </details>
        )}
        <div className="journey-section">
          <div className="journey-heading">
            <b>验收条件（每行一条）</b>
            {!manual && (
              <button
                className="bare accent"
                title="用本机 Codex 只读分析一次，重新生成验收条件与操作建议"
                onClick={() => run('suggest')}
                disabled={!!busy}
              >
                {busy === 'suggest' ? <LoaderCircle size={15} className="spin" /> : <Sparkles size={15} />}
                {busy === 'suggest' ? '正在分析工程…' : '用 Codex 拟定检查'}
              </button>
            )}
          </div>
          <textarea
            aria-label="计划验收条件"
            className="input"
            value={criteria}
            rows={Math.min(5, Math.max(2, lines(criteria).length))}
            disabled={!!busy}
            onChange={(e) => setCriteria(e.target.value)}
            placeholder="每行一条可核对的结果"
          />
          {question && (
            <label className="journey-question">
              {question}
              <input
                className="input"
                value={answer}
                maxLength={180}
                onChange={(e) => setAnswer(e.target.value)}
                placeholder="补充业务条件"
              />
            </label>
          )}
        </div>
        <div className="journey-section">
          <div className="journey-heading">
            <b>网页操作</b>
            <small>{scenario.trim() ? '按顺序执行' : '默认检查首页加载和运行错误'}</small>
          </div>
          <textarea
            aria-label="网页操作步骤"
            className="input"
            value={scenario}
            rows={Math.min(6, Math.max(2, lines(scenario).length))}
            disabled={!!busy}
            onChange={(e) => setScenario(e.target.value)}
            placeholder={'点击 下一页\n看到 第 2 页'}
          />
          <details>
            <summary>支持的检查写法</summary>
            <small>每行一步，使用页面上的文字或控件名称。示例中的名称请换成实际内容。</small>
            <pre className="journey-syntax">
              {
                '填写 搜索 = 岸桥\n选择 区域 = 东区\n点击 查询\n看到 岸桥一号\n看不到 暂无数据\n已选中 设备一\n未选中 设备二\n值为 搜索 = 岸桥'
              }
            </pre>
          </details>
        </div>
        {!manual && (
          <label className="journey-section">
            {' '}
            <b>可修改的文件或目录</b>
            <input
              aria-label="可修改范围"
              className="input"
              value={scope}
              onChange={(e) => setScope(e.target.value)}
              placeholder="src, index.html"
              disabled={!!busy}
            />
          </label>
        )}
        {plan.protectedFiles.length > 0 && (
          <details className="notice warn">
            <summary>已保护 {plan.protectedFiles.length} 处 Git 本地改动</summary>
            <small>{plan.protectedFiles.slice(0, 12).join('、')}</small>
          </details>
        )}
        <details className="journey-fold">
          <summary>工程入口和资料 · {plan.resources.length + notes.length} 份</summary>
          <small>{plan.entries.join('、') || '请核实工程入口'}</small>
          <small>
            {[...plan.resources, ...notes.map((n) => n.title + ' v' + n.rev)].join('、') || '仅使用当前工程'}
          </small>
          {input.requiredComponents?.length ? (
            <small>必用组件 · {input.requiredComponents.map((r) => r.component).join('、')}</small>
          ) : null}
        </details>
        {!manual && recall.hits.length > 0 && <RecallPreview data={recall} selection={selection} />}
        <div className="journey-approval">
          {plan.build && (
            <div>
              <b>构建</b>
              <code>npm run build · {plan.build.body}</code>
            </div>
          )}
          {plan.test && (
            <CheckBox value={test} onChange={setTest}>
              运行项目测试 · {plan.test.body}
            </CheckBox>
          )}
          {!manual && (
            <CheckBox value={repair} onChange={setRepair}>
              检查失败后让 Codex 自动修复，最多 2 次
            </CheckBox>
          )}
          {(plan.build || test) && (
            <small>确认后将以当前用户权限运行所示项目脚本。仅在信任工程时继续。</small>
          )}
        </div>
        {error && (
          <div className="notice warn" role="alert">
            <CircleAlert size={16} />
            {error}
          </div>
        )}
      </div>
    </Dialog>
  )
}

export function JourneyStatus({
  task,
  onReview,
  onRefresh,
}: {
  task: Task
  onReview: () => void
  onRefresh: () => Promise<void>
}) {
  const { tryRun } = useApp()
  const a = task.attempts.at(-1)!
  const p = task.journey!
  const [loading, set] = useState(false)
  const done = task.status === 'accepted',
    pending = task.status === 'review'
  const checking = task.status === 'checking'
  const repairs = task.attempts.filter((x) => x.repair)
  const canPreview = !!a.previewHash && ['review', 'accepted', 'blocked', 'rejected'].includes(task.status)
  const latestIssue = a.checks.find((c) => c.status === 'fail' || c.status === 'missing')
  const open = () =>
    tryRun(async () => {
      set(true)
      try {
        await call('journeyPreview', task.id)
        await onRefresh()
      } finally {
        set(false)
      }
    })
  const current = done
    ? '已验收'
    : pending
      ? a.previewedAt
        ? '待逐项验收'
        : '待预览验收'
      : checking
        ? '正在检查'
        : task.status === 'running' || task.status === 'preparing'
          ? a.repair
            ? '正在修复'
            : '正在开发'
          : task.status === 'paused'
            ? '已暂停'
            : '需要处理'
  return (
    <section aria-label="需求进度" className="journey-status">
      <div className="journey-summary">
        {done ? <Check size={19} /> : <ListChecks size={19} />}
        <div>
          <b>{current}</b>
          <small>
            {p.manual ? '本机检查' : '本机 Codex'} · {p.build ? '构建 · ' : ''}
            {p.steps.length ? p.steps.length + ' 步网页操作' : '首页检查'}
            {repairs.length ? ' · 已发起 ' + repairs.length + ' 次修复' : ''}
          </small>
        </div>
        {canPreview && (
          <button className="btn primary" disabled={loading} onClick={open}>
            <MonitorPlay size={15} />
            打开预览
          </button>
        )}
        <button className="btn" onClick={onReview}>
          {pending ? '查看验收' : '检查记录'}{' '}
        </button>
      </div>
      {(a.stopReason || latestIssue) && (
        <div className="journey-issue">
          {a.stopReason || latestIssue?.detail.split('\n').at(-1)?.slice(0, 160)}
        </div>
      )}
      <details>
        <summary>
          <ChevronDown size={14} />
          计划与执行记录
        </summary>
        <small>验收条件 · {task.input.acceptance.join('、')}</small>
        {!p.manual && <small>可修改 · {p.scope.join('、')}</small>}
        {!!p.steps.length && (
          <small>
            网页操作 ·{' '}
            {p.steps.map((x) => [x.action, x.target, x.value].filter(Boolean).join(' ')).join(' → ')}
          </small>
        )}
        {task.attempts.map((r) => (
          <div key={r.seq} className="journey-round">
            <b>
              第 {r.seq} 轮 ·{' '}
              {r.repair ? '修复 ' + r.repair : r.prompt === '仅重新执行检查' || p.manual ? '检查' : '开发'}
            </b>
            <span>
              {r.checks
                .find((c) => c.status === 'fail' || c.status === 'missing')
                ?.detail.split('\n')
                .at(-1)
                ?.slice(0, 160) ||
                r.reason ||
                (r.end ? '检查通过' : '进行中')}
            </span>
          </div>
        ))}
      </details>
    </section>
  )
}
