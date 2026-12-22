import { useEffect, useState } from 'react'
import type { UpgradeCommands } from '../shared/upgrade'
import { ArrowUpRight, RefreshCw, ShieldCheck } from 'lucide-react'
import { product, type Update, type Candidate } from '../shared/release'
import { call, Dialog, useApp, CheckBox } from './ui'

export function UpdateButton({ compact = false }: { compact?: boolean }) {
  const { modal } = useApp()
  const [newer, mark] = useState(false)
  useEffect(() => {
    let on = true
    const sync = () =>
      void call('releaseState')
        .then((s) => {
          if (on) mark(!!s.latest?.newer)
        })
        .catch(() => {})
    sync()
    const off = window.workspace.listen((k) => {
      if (k === 'updates') sync()
    })
    return () => {
      on = false
      off()
    }
  }, [])
  if (compact)
    return newer ? (
      <button className="btn compact release-available" onClick={() => modal(<Updates />)}>
        <RefreshCw size={14} />
        有可用更新
      </button>
    ) : null
  return (
    <button className="btn" onClick={() => modal(<Updates />)}>
      <RefreshCw size={15} />
      版本更新{newer && <span className="tag s-accepted">新版</span>}
    </button>
  )
}
function Updates() {
  const { modal, state, ask, draft, tryRun, toast } = useApp()
  const [details, detail] = useState<UpgradeCommands['installRecord'][1]>()
  const reg = details?.registration
  const [auto, enable] = useState(false)
  const [candidate, ready] = useState<Candidate>()
  const [trusted, trust] = useState(false)
  const [step, progress] = useState('')
  const [repo, change] = useState('')
  const [saved, save] = useState<string>()
  const [update, set] = useState<Update>()
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [notice, show] = useState('')
  useEffect(() => {
    void call('installRecord')
      .then(detail)
      .catch(() => detail(undefined))
    void call('releaseState')
      .then((s) => {
        enable(s.checkAtLaunch)
        set(s.latest)
        ready(s.pending)
        if (s.error) fail(s.error)
      })
      .catch((e) => fail(e.message))
    void call('repository')
      .then((value) => {
        save(value)
        change(value)
      })
      .catch((e) => fail(e.message))
  }, [])
  function install() {
    if (!candidate || !trusted || busy) return
    ask({
      title: '备份后退出并安装？',
      confirm: '退出并安装',
      body: (
        <>
          <p>
            {product} · {state.version} → {candidate.version}
          </p>
          <p>
            确认已保存工作。工作台将备份本机数据库，重新核对文件，再启动 Windows
            安装程序。安装完成后请重新打开。
          </p>
          {draft.request.trim() && <p className="notice warn">还有未发送的需求，退出后将丢失草稿。</p>}
        </>
      ),
      accept: async () => {
        await call('installUpdate', candidate.token)
      },
    })
  }
  async function run(action: 'check' | 'save' | 'open' | 'verify' | 'local' | 'fetch' | 'toggle') {
    wait(true)
    progress(action === 'fetch' ? '正在下载并核验安装包…' : action === 'local' ? '正在核对本机安装包…' : '')
    show('')
    fail('')
    try {
      if (action === 'toggle') {
        await call('checkAtLaunch', !auto)
        enable(!auto)
      } else if (action === 'local' || action === 'fetch') {
        trust(false)
        ready(undefined)
        const next = action === 'local' ? await call('localUpdate') : await call('fetchUpdate')
        if (next) ready(next)
      } else if (action === 'open') await call('viewRelease')
      else if (action === 'verify') show(await call('checkInstaller'))
      else {
        set(undefined)
        const value = await call('setRepository', repo)
        if (saved !== value) {
          enable(false)
          ready(undefined)
          trust(false)
        }
        change(value)
        save(value)
        if (action === 'check') set(await call('checkUpdate'))
        else show(value ? '已保存更新来源。' : '已关闭更新检查。')
      }
    } catch (e) {
      fail((e as Error).message)
    } finally {
      progress('')
      wait(false)
    }
  }
  return (
    <Dialog
      title="版本更新"
      onClose={() => {
        if (!busy) modal(null)
      }}
    >
      <div className="confirm-card">
        <b>{product}</b>
        <small>本机版本 v{state.version} · Windows x64</small>
        {details?.history?.result === 'incomplete' && (
          <p className="notice warn">
            未完成升级到 v{details.history.expected}，请核对上次安装或重新选择更新包。
          </p>
        )}
        {details?.history?.result === 'upgraded' && (
          <small>上次从 v{details.history.from} 升级，数据库已通过启动检查。</small>
        )}
        {reg?.state === 'current' && <small>Windows 安装登记与程序一致</small>}
        {reg?.state === 'different' && (
          <div className="notice warn">
            <p>
              Windows 安装列表为 v{reg.version}，实际运行 v{state.version}。
            </p>
            <button
              disabled={busy}
              className="btn"
              onClick={() =>
                ask({
                  title: '校准 Windows 版本登记？',
                  body: (
                    <p>
                      只校准当前发行版的显示名称与版本，不会重装或更改工作数据。
                      {reg.machine ? '全机登记需由你确认 Windows 管理员提示。' : ''}
                    </p>
                  ),
                  confirm: '校准版本登记',
                  accept: async () => {
                    await call('repairRegistration', { approved: true, observed: reg.version! })
                    toast('已核对 Windows 版本登记。')
                  },
                })
              }
            >
              校准版本登记
            </button>
          </div>
        )}
        {reg?.state === 'multiple' && <small>检测到多个安装登记，请先核对实际安装位置。</small>}
        <button
          className="bare accent"
          disabled={busy}
          onClick={() => tryRun(() => call('openProfile', 'backups'))}
        >
          查看升级备份
        </button>
      </div>
      <div className="flex wrap">
        <button disabled={busy} className="btn" onClick={() => run('local')}>
          <ShieldCheck size={15} />
          选择本机更新包
        </button>
        <small>请把 .exe 和 .exe.sha256 放在一起。</small>
      </div>
      <label>
        GitHub 公开仓库
        <input
          className="input"
          placeholder="用户名/仓库名"
          value={repo}
          maxLength={200}
          disabled={saved === undefined || busy}
          onChange={(e) => {
            change(e.target.value)
            set(undefined)
            show('')
            fail('')
          }}
        />
      </label>
      <small>只查询指定仓库，不上传工程。下载和安装均需确认。</small>
      <div className="actions wrap">
        <button className="btn" disabled={busy || repo === saved} onClick={() => run('save')}>
          {repo.trim() ? '保存来源' : '清除来源'}
        </button>
        <button className="btn primary" disabled={busy || !repo.trim()} onClick={() => run('check')}>
          <RefreshCw size={15} className={busy ? 'spin' : ''} />
          {busy ? '处理中…' : '保存并检查'}
        </button>
      </div>
      {saved && saved === repo && (
        <CheckBox disabled={busy} value={auto} onChange={() => void run('toggle')}>
          每次启动时检查此仓库的稳定版本
        </CheckBox>
      )}
      {update && (
        <div className="release-result">
          <b>{update.newer ? '可更新至 v' + update.version : '当前已是同版或更新版本'}</b>
          <small>
            {update.repository} · {update.file} · {(update.size / 1024 / 1024).toFixed(1)} MB
          </small>
          {update.digest ? (
            <pre>
              SHA-256{'\n'}
              {update.digest}
            </pre>
          ) : (
            <p className="notice warn">发布记录未提供文件摘要，请先向发布者核对。</p>
          )}
          <div className="actions wrap">
            <button className="btn" onClick={() => run('open')} disabled={busy}>
              <ArrowUpRight size={15} />
              查看发布页
            </button>
            {update.newer && update.digest && (
              <button className="btn primary" onClick={() => run('fetch')} disabled={busy}>
                下载安装包
              </button>
            )}
            {update.digest && (
              <button className="btn" onClick={() => run('verify')} disabled={busy}>
                <ShieldCheck size={15} />
                核对安装文件
              </button>
            )}
          </div>
        </div>
      )}
      {step && (
        <p className="note" role="status">
          {step}
        </p>
      )}
      {candidate && (
        <section className="release-result">
          <b>
            待安装 v{candidate.version} · {candidate.source === 'local' ? '本机文件' : candidate.repository}
          </b>
          <small>
            {candidate.name} · {(candidate.size / 1048576).toFixed(1)} MB
          </small>
          <pre>
            SHA-256{'\n'}
            {candidate.digest}
          </pre>
          <p className="notice warn">
            {candidate.signature}。文件摘要匹配不代表发布者身份已验证，请通过可信渠道核对来源。
          </p>
          <CheckBox disabled={busy} value={trusted} onChange={trust}>
            我已核实来源和摘要，并信任此安装包
          </CheckBox>
          <button className="btn primary" disabled={!trusted || busy} onClick={install}>
            准备安装
          </button>
        </section>
      )}
      {notice && (
        <p role="status" className="note">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="notice warn">
          {error}
        </p>
      )}
    </Dialog>
  )
}
