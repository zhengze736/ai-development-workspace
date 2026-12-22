import { RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Summary, Task } from '../shared/model'
import { latestOnly, type ChangeProbe } from '../shared/follow'
import { call, stamp, useApp } from './ui'

export function FollowLabel({ task }: { task: Summary }) {
  const { state } = useApp()
  const report = latestOnly(task, state.follow?.[task.id])
  if (!report || task.deletedAt) return null
  const messages = report.messages
  const name =
    report.files?.state === 'changed'
      ? '工程有新改动'
      : messages?.pending
        ? '客户端处理中'
        : messages?.extra
          ? '客户端 ' + messages.extra + ' 轮'
          : ''
  return name ? <small className="follow-flag"> · {name}</small> : null
}
export function FollowPanel({ task }: { task: Task }) {
  const { state } = useApp()
  const [record, show] = useState<ChangeProbe>()
  const [notice, warn] = useState('')
  const [pending, set] = useState(false)
  const [version, bump] = useState(0)
  const latest = task.attempts.at(-1)
  const allow = !!task.tracking || !!latest?.fingerprint
  useEffect(() => {
    if (!allow) return
    let disposed = false,
      loading = false
    const update = async (force = false) => {
      if (disposed || loading) return
      loading = true
      set(true)
      try {
        const item = await call('compareWorkspace', { id: task.id, force })
        if (!disposed) {
          show(item)
          warn('')
        }
      } catch {
        if (!disposed) warn('暂时无法比对，请确认当前工程可访问。')
      } finally {
        loading = false
        if (!disposed) set(false)
      }
    }
    void update(version > 0)
    const focus = () => void update()
    window.addEventListener('focus', focus)
    return () => {
      disposed = true
      window.removeEventListener('focus', focus)
    }
  }, [version, task.id, task.updated, allow])
  const data = record || latestOnly(task, state.follow?.[task.id])?.files
  if (!allow || data?.state === 'unavailable') return null
  const changed = data?.state === 'changed'
  return (
    <div className={'follow-panel' + (changed || notice ? ' changed' : '')}>
      <div role="status">
        <b>
          {notice ||
            (pending
              ? '正在比对本机工程…'
              : !data
                ? '准备比对'
                : data.state === 'partial'
                  ? '部分文件未能读取，需核对'
                  : changed
                    ? '工程出现新改动'
                    : '未发现后续改动')}
        </b>
        {data && !pending && !notice && (
          <small>
            {' '}
            · {stamp(data.at, true)} · {latest?.fingerprint ? '与上轮检查相比' : '与开始跟进时相比'}
          </small>
        )}
        {changed && !notice && (
          <small className="follow-warning">可能包含其他人或工具的改动，验收前请重新核对。</small>
        )}
        {!notice && !!data?.paths?.length && (
          <details>
            <summary>查看改动范围 · {data.delta} 项</summary>
            {data.paths.map((p, i) => (
              <small key={i}>{p}</small>
            ))}
          </details>
        )}
      </div>
      <button className="bare accent" disabled={pending} onClick={() => bump((x) => x + 1)}>
        <RefreshCw size={14} />
        同步文件状态
      </button>
    </div>
  )
}
