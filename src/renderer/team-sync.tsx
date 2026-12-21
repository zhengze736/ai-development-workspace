import { useEffect, useState, useRef } from 'react'
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  CloudOff,
  FolderOpen,
  FolderSync,
  RefreshCw,
} from 'lucide-react'
import { type SharePreview, type TeamOverview } from '../shared/experience'
import { labels } from '../shared/model'
import { roleLabel } from '../shared/workspace'
import { call, Dialog, Empty, Path, stamp, useApp } from './ui'

function ConfirmSync({ view, send, reload }: { view: SharePreview; send: boolean; reload: () => void }) {
  const { modal, go, toast, refresh } = useApp()
  const [agreed, check] = useState(false),
    [working, wait] = useState(false),
    [error, fail] = useState('')
  const row = view.entry
  async function apply() {
    wait(true)
    try {
      if (send) {
        await call('teamPublish', view.token)
        reload()
        modal(null)
        toast('已写入团队目录。其他电脑同步后可核对这个版本。')
      } else {
        const r = await call('teamReceive', view.token)
        await refresh()
        go({ screen: 'file', kind: r.kind, id: r.id })
        toast('已接收为停用版本。核对后再启用。')
      }
    } catch (e) {
      fail((e as Error).message)
      wait(false)
    }
  }
  return (
    <Dialog
      wide
      title={send ? '核对要共享的文件' : '核对要接收的版本'}
      onClose={() => {
        if (!working) modal(null)
      }}
      footer={
        <>
          <button className="btn" disabled={working} onClick={() => modal(null)}>
            取消
          </button>
          <button className="btn primary" disabled={!agreed || working || !!error} onClick={apply}>
            {working ? '传输中…' : send ? '确认写入团队目录' : '接收到本机'}
          </button>
        </>
      }
    >
      <div className="exp-title">
        <b>
          {row.name} · {row.version}
        </b>
        <small>
          {roleLabel(row.role)} · {row.count} 个文件 · {Math.max(1, Math.ceil(row.bytes / 1024))} KB
        </small>
      </div>
      <p>{row.description}</p>
      {view.other && <small>当前启用版本 {view.other}。接收后保留它的文件和现有授权。</small>}
      <div className="sync-files">
        <div>
          <h3>同步文件</h3>
          <ul tabIndex={0}>
            {view.paths.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
        <div>
          <h3>入口预览</h3>
          <pre tabIndex={0}>{view.preview}</pre>
        </div>
      </div>
      <small className="sync-hash">SHA-256 · {row.digest}</small>
      <label className="plan-choice">
        <input type="checkbox" checked={agreed} onChange={(e) => check(e.target.checked)} />
        {send
          ? '我已核实全部文件的分享权限和隐私，允许向此目录写入。'
          : '我已核对来源。仅登记到本机，不自动启用或授权。'}
      </label>
      {error && (
        <p className="notice warn" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  )
}
export function TeamPanel() {
  const { state, modal, ask, tryRun, go } = useApp()
  const [data, set] = useState<TeamOverview>(),
    [error, fail] = useState(''),
    [busy, wait] = useState(false)
  const [q, filter] = useState(''),
    [id, select] = useState('')
  const [updatesOnly, hide] = useState(false)
  const alive = useRef(false),
    lock = useRef(false)
  const available = state.resources.filter(
    (r) => r.enabled && !r.builtin && !['plugin', 'mcp'].includes(r.kind),
  )
  const chosen = available.find((r) => r.id === id) || available[0]
  async function run(fn: () => Promise<void>) {
    if (lock.current) return
    lock.current = true
    wait(true)
    fail('')
    try {
      await fn()
    } catch (e) {
      if (alive.current) fail((e as Error).message)
    } finally {
      lock.current = false
      if (alive.current) wait(false)
    }
  }
  const reload = () =>
    void run(async () => {
      const items = await call('teamStatus')
      if (alive.current) set(items)
    })
  useEffect(() => {
    alive.current = true
    reload()
    const focus = () => {
      if (!document.querySelector('dialog') && document.visibilityState === 'visible') reload()
    }
    const timer = setInterval(focus, 60000)
    window.addEventListener('focus', focus)
    return () => {
      alive.current = false
      window.removeEventListener('focus', focus)
      clearInterval(timer)
    }
  }, [])
  function choose() {
    void run(async () => {
      const path = await call('choose', { kind: 'dir' })
      if (!path || !alive.current) return
      const next = await call('teamConnect', path)
      if (alive.current) set(next)
    })
  }
  function preview(direction: 'send' | 'receive', key: string) {
    void run(async () => {
      const view = await call('teamPreview', { direction, id: key })
      if (alive.current) modal(<ConfirmSync view={view} send={direction === 'send'} reload={reload} />)
    })
  }
  const rows = (data?.entries || []).filter(
    (r) =>
      (!updatesOnly || ['可接收', '有新版', '同版冲突', '本机文件变化'].includes(r.status)) &&
      (r.name + r.description + labels[r.kind] + roleLabel(r.role) + r.version)
        .toLowerCase()
        .includes(q.trim().toLowerCase()),
  )
  const connect = (
    <button className="btn" disabled={busy} onClick={choose}>
      <FolderOpen size={16} />
      {data?.folder ? '更换目录' : '选择共享目录'}
    </button>
  )
  return (
    <>
      {error && (
        <p role="alert" className="notice warn">
          {error}
        </p>
      )}
      {data?.warnings.map((w) => (
        <p className="notice warn" key={w}>
          {w}
        </p>
      ))}
      {!data && busy ? (
        <p role="status">读取本机设置…</p>
      ) : !data?.folder ? (
        <section className="panel">
          <Empty
            icon={FolderSync}
            title="用团队已有的同步文件夹共享版本"
            detail="双方选择同一共享盘或同步盘上的目录。只在确认发送后写入所选资料。"
          >
            {connect}
          </Empty>
        </section>
      ) : (
        <>
          <section className="panel padded sync-top">
            <div className="exp-title">
              <h2>团队目录</h2>
              <div className="actions wrap">
                {connect}
                <button
                  className="bare"
                  disabled={busy}
                  onClick={() =>
                    ask({
                      title: '断开团队目录？',
                      body: '保留共享文件、本机资料和授权。',
                      confirm: '断开连接',
                      accept: async () => set(await call('teamConnect', '')),
                    })
                  }
                >
                  <CloudOff size={15} />
                  断开
                </button>
              </div>
            </div>
            <div className="exp-tools">
              <Path path={data.folder} />
              <button className="bare accent" onClick={() => tryRun(() => call('openTeam'))}>
                打开目录
              </button>
            </div>
            {chosen ? (
              <div className="exp-tools">
                <select
                  className="input"
                  value={chosen.id}
                  onChange={(e) => select(e.target.value)}
                  aria-label="准备共享的资料"
                >
                  {available.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} · {r.version} · {labels[r.kind]}
                    </option>
                  ))}
                </select>
                <button className="btn primary" disabled={busy} onClick={() => preview('send', chosen.id)}>
                  <ArrowUpFromLine size={15} />
                  预览并共享
                </button>
              </div>
            ) : (
              <small>
                可以共享已启用的自定义经验、组件、工作流、样式与 Skill。内置资料、插件和 MCP 请使用组合清单。
              </small>
            )}
          </section>
          <div className="exp-tools">
            <input
              className="input"
              placeholder="搜索团队资料"
              aria-label="搜索团队资料"
              value={q}
              onChange={(e) => filter(e.target.value)}
            />
            <label className="plan-choice">
              <input type="checkbox" checked={updatesOnly} onChange={(e) => hide(e.target.checked)} />
              只看新版本与冲突
            </label>
            <div className="spacer" />
            <small>{stamp(data.at)} · 每分钟检查</small>
            <button className="btn" onClick={reload} disabled={busy}>
              <RefreshCw size={15} className={busy ? 'spin' : ''} />
              检查更新
            </button>
          </div>
          <section className="panel">
            {!rows.length ? (
              <Empty
                icon={FolderSync}
                title={q || updatesOnly ? '没有匹配的版本' : '暂时没有团队资料'}
                detail="此处仅显示已发到所选共享目录的版本。"
              />
            ) : (
              rows.map((r) => (
                <div key={r.token} className="sync-item">
                  <div>
                    <b>{r.name}</b>{' '}
                    <small>
                      {r.version} · {roleLabel(r.role)} · {r.count} 个文件
                    </small>
                    <p className="truncate muted">{r.description}</p>
                    {r.status === '同版冲突' && (
                      <small className="scope-warning">
                        版本号相同但内容不同。请与作者核对并另存新版本。
                      </small>
                    )}
                    {r.status === '本机文件变化' && (
                      <small className="scope-warning">本机文件已变更，请保留并核对原文件。</small>
                    )}
                  </div>
                  <span
                    className={
                      'tag ' +
                      (r.status === '已接收' ? 's-accepted' : r.status === '同版冲突' ? 's-blocked' : '')
                    }
                  >
                    {r.status}
                  </span>
                  {r.localId ? (
                    <button
                      className="bare accent"
                      onClick={() => go({ screen: 'file', kind: r.kind, id: r.localId })}
                    >
                      <Check size={14} />
                      查看本机
                    </button>
                  ) : (
                    <button className="btn" disabled={busy} onClick={() => preview('receive', r.token)}>
                      <ArrowDownToLine size={15} />
                      预览接收
                    </button>
                  )}
                </div>
              ))
            )}
          </section>
        </>
      )}
    </>
  )
}
