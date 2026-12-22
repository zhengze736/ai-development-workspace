import { useState, useEffect } from 'react'
import { RefreshCw, ChevronRight, Activity } from 'lucide-react'
import { healthNames, type HealthItem, type HealthKey } from '../shared/health'
import { providers, type Provider } from '../shared/workspace'
import { Section, stamp, call, useApp } from './ui'
import { ToolAccess } from './station'

export function HealthPanel({ configure }: { configure: (key: Provider | 'intelligence') => void }) {
  const { tryRun, refresh, go } = useApp()
  const [list, update] = useState<HealthItem[]>([])
  const [busy, setBusy] = useState<HealthKey | 'all'>()
  const [now, tick] = useState(Date.now())
  const [issue, report] = useState('')
  useEffect(() => {
    let live = true
    void call('healthList')
      .then((items) => {
        if (live) update(items)
      })
      .catch((e) => report(e.message))
    const off = window.workspace.listen((key) => {
      if (key === 'compatibility' && live)
        void call('healthList')
          .then((items) => {
            if (live) {
              update(items)
              tick(Date.now())
            }
          })
          .catch(() => {})
    })
    const timer = setInterval(() => tick(Date.now()), 15000)
    return () => {
      live = false
      off()
      clearInterval(timer)
    }
  }, [])
  async function scan(key: HealthKey | 'all', repair = false) {
    if (busy) return
    setBusy(key)
    report('')
    try {
      update(await call('healthCheck', { key, repair }))
      tick(Date.now())
      await refresh()
    } catch (e) {
      report((e as Error).message)
    } finally {
      setBusy(undefined)
    }
  }
  return (
    <Section
      title="本机连接"
      action={
        <button className="btn primary" disabled={!!busy} onClick={() => scan('all')}>
          <RefreshCw size={15} className={busy === 'all' ? 'spin' : ''} />
          {busy === 'all' ? '正在检查…' : '一键检查'}
        </button>
      }
    >
      <div className="connection-summary">
        <Activity size={16} />
        <span role="status">
          {busy
            ? '正在检查' + (busy === 'all' ? '本机服务' : healthNames[busy]) + '，未发送开发任务。'
            : '客户端更新后自动复检，不发送模型消息。'}
        </span>
      </div>
      {issue && (
        <p className="notice warn" role="alert">
          {issue}
        </p>
      )}
      {list.map((r) => {
        const id = r.key,
          name = healthNames[id],
          stale = !!r.checked && now - r.checked > 120000
        const reconnect =
          (id === 'deepseek' || id === 'orca' || id === 'memory') &&
          r.level !== 'ok' &&
          r.level !== 'missing' &&
          r.level !== 'unknown' &&
          r.title !== '缺少桌面扩展' &&
          r.title !== '已连接 · 回读待升级'
        const where =
          id === 'orca'
            ? () => go({ screen: 'orca' })
            : Object.hasOwn(providers, id)
              ? () => configure(id as Provider)
              : () => configure('intelligence')
        return (
          <div key={id} className="connection-row">
            <div>
              <b>{name}</b>
              {r.version && <small>{r.version}</small>}
            </div>
            <div>
              <span
                className={
                  'tag ' +
                  (stale ? '' : r.level === 'ok' ? 's-accepted' : r.level === 'unknown' ? '' : 's-blocked')
                }
              >
                {stale ? '上次 · ' : ''}
                {r.title}
              </span>
              {r.previous && <small className="health-change">版本变化 · 原版本 {r.previous}</small>}
              {r.checked > 0 && (
                <details>
                  <summary>上次检查 {stamp(r.checked)}</summary>
                  <small>{r.detail}</small>
                  {r.success && <small>上次通过 {stamp(r.success)}</small>}
                  {r.lastFailure && (
                    <small>
                      上次异常 {stamp(r.lastFailure)} · {r.lastError}
                    </small>
                  )}
                </details>
              )}
              {r.level !== 'ok' && r.level !== 'unknown' && <small>{r.detail}</small>}
            </div>
            <div className="actions wrap">
              {r.level === 'missing' && id !== 'orca' && (
                <button
                  className="bare accent"
                  onClick={() =>
                    tryRun(() =>
                      call('appSite', id === 'graph' ? 'codegraph' : id === 'memory' ? 'obsidian' : id),
                    )
                  }
                >
                  官网安装
                </button>
              )}
              {id === 'comfy' ? (
                <ToolAccess />
              ) : (
                <button className="bare accent" onClick={where}>
                  {id === 'orca' ? '协作' : '设置'}
                  <ChevronRight size={13} />
                </button>
              )}
              <button
                className="btn"
                disabled={!!busy}
                aria-label={name + ' ' + (reconnect ? '重新连接' : '检查')}
                onClick={() => scan(id, reconnect)}
              >
                {busy === id ? '检查中…' : reconnect ? '重新连接' : '检查'}
              </button>
            </div>
          </div>
        )
      })}
    </Section>
  )
}
