import { lazy, Suspense, useEffect, useState } from 'react'
import { Copy, RefreshCw, MessagesSquare } from 'lucide-react'
import type { Attempt, CodexHistory, Task } from '../shared/model'
import { call, stamp, useApp, Dialog } from './ui'

const MarkdownContent = lazy(() => import('./MarkdownContent'))
export function Reply({ text }: { text: string }) {
  return (
    <Suspense fallback={<small>正在读取内容…</small>}>
      <MarkdownContent text={text} />
    </Suspense>
  )
}

export function Transcript({ task, attempt }: { task: Task; attempt?: Attempt }) {
  const { tryRun, toast } = useApp()
  const [data, setData] = useState<CodexHistory>()
  const [error, fail] = useState('')
  const [loading, wait] = useState(true)
  const [revision, bump] = useState(0)
  const threadId = task.tracking?.threadId || attempt?.conversation?.id
  const deep = attempt?.conversation?.provider === 'deepseek'
  const client = deep ? 'DeepSeek' : 'Codex'
  const turnId = attempt?.conversation?.turn
  const seq = attempt?.seq || 0
  useEffect(() => {
    let current = true,
      busy = false,
      last = 0
    const refresh = () => {
      if (busy || Date.now() - last < 10000) return
      busy = true
      wait(true)
      fail('')
      void call(deep ? 'deepseekHistory' : 'codexHistory', { id: task.id, seq })
        .then((x) => {
          if (current) setData(x)
        })
        .catch((e) => {
          if (current) fail(e.message)
        })
        .finally(() => {
          last = Date.now()
          busy = false
          if (current) wait(false)
        })
    }
    refresh()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && document.hasFocus()) refresh()
    }, 45000)
    window.addEventListener('focus', refresh)
    return () => {
      current = false
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [revision, task.id, seq, threadId, deep])
  const found = turnId && data?.turns.find((t) => t.id === turnId)
  const recovered = found && !attempt?.reply && found.reply ? found : undefined
  const known = new Set(task.attempts.map((a) => a.conversation?.turn).filter(Boolean))
  const other = data?.turns.filter((t) => !known.has(t.id)) || []
  return (
    <section className="codex-transcript" aria-label={client + ' 对话记录'}>
      <div className="flex wrap">
        <b className="flex">
          <MessagesSquare size={16} />
          {task.tracking ? 'Codex 对话' : recovered ? '已从 ' + client + ' 读回回复' : '客户端记录'}
        </b>
        <div className="spacer" />
        <button className="bare accent" disabled={loading} onClick={() => bump((x) => x + 1)}>
          <RefreshCw className={loading ? 'spin' : ''} size={14} />
          {loading ? '正在读取…' : '刷新对话'}
        </button>
        {!deep && (
          <button
            className="icon"
            aria-label="复制对话链接"
            title="复制对话链接"
            onClick={() =>
              tryRun(async () => {
                await call('copy', 'codex://threads/' + threadId)
                toast('已复制原对话链接。')
              })
            }
          >
            <Copy size={15} />
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="notice warn">
          {error}
          {data ? ' 以下为上一次读到的记录。' : ''}
        </p>
      )}
      {recovered && (
        <div className="recovered-answer">
          <small>与本轮编号一致。保留原执行状态，请另行核对工程和验收结果。</small>
          <Reply text={recovered.reply} />
        </div>
      )}
      {!loading && !error && data && !other.length && !recovered && (
        <small>
          {task.tracking
            ? '暂未读到消息，请稍后刷新。'
            : found && attempt?.reply
              ? '已核对本轮，近期没有其他客户端消息。'
              : '尚未读到本轮完整回复，可打开原对话核对。'}
        </small>
      )}
      {!!other.length && (
        <>
          {!task.tracking && <small>在客户端直接发送的消息 · 不计入本轮改动和验收</small>}
          {other.map((t, i) => (
            <details className="client-turn" key={t.id} open={i === 0}>
              <summary>
                <span className="truncate">{t.prompt || '查看此轮回复'}</span>
                <small>{t.time ? stamp(t.time, true) : ''}</small>
              </summary>
              {t.prompt && <div className="user-bubble">{t.prompt}</div>}
              {t.reply ? <Reply text={t.reply} /> : <p className="muted">暂未读到最终回复。</p>}
              {!t.completed && <small>本机未确认此轮完成，请在 {client} 核对。</small>}
            </details>
          ))}
        </>
      )}
      {data?.more && <small>显示最近 8 轮中的记录，更早内容请在原对话查看。</small>}
    </section>
  )
}

export function PrepareReview({ task, onReady }: { task: Task; onReady: () => void }) {
  const { modal, refresh } = useApp()
  const [text, write] = useState(task.input.acceptance.join('\n'))
  const [busy, setBusy] = useState(false),
    [error, fail] = useState('')
  async function submit() {
    setBusy(true)
    try {
      await call('reviewLocal', {
        id: task.id,
        acceptance: text
          .split('\n')
          .map((t) => t.trim())
          .filter(Boolean),
      })
      await refresh()
      onReady()
      modal(null)
    } catch (e) {
      fail((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Dialog
      title="发起本地复核"
      onClose={() => {
        if (!busy) modal(null)
      }}
      footer={
        <>
          <button className="btn" disabled={busy} onClick={() => modal(null)}>
            取消
          </button>
          <button className="btn primary" disabled={!text.trim() || busy} onClick={submit}>
            {busy ? '正在比对…' : '比对并送验'}
          </button>
        </>
      }
    >
      <div className="confirm-card">
        <b>{task.project.name}</b>
        <small>{task.project.path}</small>
      </div>
      <label>
        验收条件 · 每行一项
        <textarea
          className="input"
          rows={5}
          value={text}
          maxLength={12000}
          disabled={busy}
          onChange={(e) => write(e.target.value)}
          placeholder="请填写可实际核实的结果"
        />
      </label>
      <small>
        请先在客户端完成修改。只与关联时的工程比对，不调用模型或执行测试。
        {task.attempts.length ? '本次复核将替换当前验收状态，原结论保留在历史中。' : ''}
      </small>
      {error && (
        <div className="notice warn" role="alert">
          {error}
        </div>
      )}
    </Dialog>
  )
}
