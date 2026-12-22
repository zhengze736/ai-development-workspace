import { KnowledgeSettings } from './memory'
import { Brain } from 'lucide-react'
import { useState, useEffect } from 'react'
import { product } from '../shared/release'
import { UpdateButton } from './updates'
import {
  FolderOpen,
  Monitor,
  SlidersHorizontal,
  RefreshCw,
  BookOpen,
  Plug,
  CheckCircle2,
  SquareTerminal,
  FilePlus2,
  Check,
  Server,
  TriangleAlert,
  ClipboardList,
} from 'lucide-react'
import {
  providers,
  roles,
  starters,
  supportsDesktop,
  isMessage,
  type Options,
  type Role,
  type Provider,
  type Starter,
  type Knowledge,
} from '../shared/workspace'
import { dirs, type Input, type Project, type State } from '../shared/model'
import { call, Title, Path, Open, Section, useApp, Dialog, CheckBox } from './ui'

import { kitIds } from '../shared/assets'
export function draftFor(s: State, project?: Project): Input {
  const p = project
  const role = p?.role || s.options.role
  const provider = p?.provider || s.options.provider
  const ids =
    p?.preferred?.filter((id) => s.resources.some((r) => r.id === id && r.enabled)) ?? kitIds(s, role)
  return {
    projectId: p?.id || '',
    role,
    provider,
    destination:
      provider === 'antigravity'
        ? s.options.antigravityDestination || 'desktop'
        : supportsDesktop(provider)
          ? s.options.destination || 'desktop'
          : 'managed',
    mode: provider === 'local' ? 'analyze' : s.options.mode,
    request: '',
    acceptance: [],
    resourceIds: ids,
    knowledgeIds: [],
  }
}
export function RoleOptions() {
  return (
    <>
      {Object.entries(roles).map(([id, label]) => (
        <option value={id} key={id}>
          {label}
        </option>
      ))}
    </>
  )
}
export function ProviderOptions() {
  return (
    <>
      {Object.entries(providers).map(([id, label]) => (
        <option value={id} key={id}>
          {label}
        </option>
      ))}
    </>
  )
}

export function CreateProject() {
  const { go, modal, refresh, state, updateDraft } = useApp()
  const [name, setName] = useState(''),
    [parent, setParent] = useState(''),
    [type, setType] = useState<Starter>('html')
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const help: Record<Starter, string> = {
    html: '免装依赖 · 含首页和基础测试',
    react: 'Vite · 组件与类型检查',
    vue: 'Vite · 单文件组件与类型检查',
    backend: 'Node.js 服务 · 健康检查',
    ue: 'UE 5 C++ 模块与联调目录',
    ui: '设计稿、切图、组件与交接',
    product: '需求、原型与变更管理',
    blank: '公共规则、工程文档和索引',
  }
  async function create() {
    setBusy(true)
    try {
      const p = await call('newProject', { name, parent, type })
      updateDraft(draftFor(state, p))
      await refresh()
      go({ screen: 'project', id: p.id })
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Dialog
      title="新建项目"
      onClose={() => modal(null)}
      footer={
        <>
          <button className="btn" onClick={() => modal(null)}>
            取消
          </button>
          <button className="btn primary" onClick={create} disabled={busy || !name.trim() || !parent}>
            {busy ? '正在创建…' : '创建项目'}
          </button>
        </>
      }
    >
      <label>
        项目名称
        <input
          className="input"
          placeholder="例如 港区设备管理"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <div className="flex">
        <button
          className="btn"
          onClick={async () => {
            const path = await call('choose', { kind: 'dir' })
            if (path) setParent(path)
          }}
        >
          <FolderOpen size={16} />
          选择父目录
        </button>
        <small>{parent || '工程将在所选文件夹中单独创建'}</small>
      </div>
      <div className="starter-options">
        {Object.entries(starters).map(([id, title]) => (
          <button
            key={id}
            className={type === id ? 'active' : ''}
            aria-pressed={type === id}
            onClick={() => setType(id as Starter)}
          >
            <b>{title}</b>
            <small>{help[id as Starter]}</small>
          </button>
        ))}
      </div>
      <small>自动生成工程说明、AGENTS.md、维护和验收文档，并按设置建立 CodeGraph。</small>
      {name && parent && (
        <div className="note">
          {parent}\\{name}
        </div>
      )}
      {error && (
        <div className="notice warn" role="alert">
          {error}
        </div>
      )}
    </Dialog>
  )
}
export function AddProjectButton() {
  const { modal } = useApp()
  return (
    <button className="btn primary" onClick={() => modal(<CreateProject />)}>
      <FilePlus2 size={16} />
      新建项目
    </button>
  )
}
export function InstallDeps({ project: p }: { project: Project }) {
  const { ask, refresh, toast } = useApp()
  if (!p.installable) return null
  return (
    <div className="reader-label">
      <span>新建工程需要先安装 npm 依赖，才能执行构建检查。</span>
      <button
        className="btn"
        onClick={() =>
          ask({
            title: '安装新项目依赖？',
            body: (
              <>
                <Path path={p.path} />
                <p>联网下载当前模板依赖。使用本机 npm，关闭安装脚本，不启动服务。</p>
                <code>npm install --ignore-scripts --no-audit --no-fund</code>
              </>
            ),
            confirm: '确认安装',
            accept: async () => {
              const result = await call('installDependencies', p.id)
              await refresh()
              toast(result)
            },
          })
        }
      >
        安装依赖
      </button>
    </div>
  )
}
function KnowledgeSelect({ items, input }: { items: Knowledge[]; input: Input }) {
  const { modal, go, updateDraft } = useApp()
  const [ids, set] = useState(input.knowledgeIds || [])
  return (
    <Dialog
      title="本次使用的项目知识"
      onClose={() => modal(null)}
      footer={
        <>
          <button className="bare accent" onClick={() => go({ screen: 'knowledge', id: input.projectId })}>
            管理项目知识
          </button>
          <div className="spacer" />
          <button
            className="btn primary"
            onClick={() => {
              updateDraft({ ...input, knowledgeIds: ids.filter((id) => items.some((k) => k.id === id)) })
              modal(null)
            }}
          >
            确定选择
          </button>
        </>
      }
    >
      {!items.length && <p>该项目还没有启用的知识条目。</p>}
      <div className="picker">
        {items.map((n) => (
          <CheckBox
            key={n.id}
            value={ids.includes(n.id)}
            onChange={(v) => set(v ? [...ids, n.id] : ids.filter((id) => id !== n.id))}
          >
            <span className="col">
              <b>
                {n.title} · 第 {n.rev} 版
              </b>
              <small>{n.body.slice(0, 135)}</small>
            </span>
          </CheckBox>
        ))}
      </div>
      <small>只有所选条目的正文会进入这次模型请求。照片、口令和客户敏感数据请勿写入。</small>
    </Dialog>
  )
}
export function TaskSelectors() {
  const { draft: d, updateDraft: set, state: s, modal, go } = useApp()
  const p = d.provider || s.options.provider,
    role = d.role || s.options.role
  const notes = s.notes.filter((n) => n.projectId === d.projectId && n.enabled)
  const ticket = s.tickets.find((x) => x.id === d.ticketId)
  const status = s.connections[p]
  const plain = isMessage(d)
  const draftOnly = p === 'antigravity' && d.destination === 'desktop'
  return (
    <>
      <div className="task-selects">
        <label>
          执行 AI
          <select
            aria-label="执行 AI"
            value={p}
            onChange={(e) => {
              const provider = e.target.value as Provider
              set({
                ...d,
                provider,
                destination:
                  provider === 'antigravity'
                    ? s.options.antigravityDestination || 'desktop'
                    : supportsDesktop(provider)
                      ? (supportsDesktop(p) ? d.destination : s.options.destination) || 'desktop'
                      : 'managed',
                ...(provider === 'local'
                  ? { mode: 'analyze', page: undefined, script: undefined, approval: undefined }
                  : {}),
              })
            }}
          >
            <ProviderOptions />
          </select>
        </label>
        {(supportsDesktop(p) || p === 'antigravity') && (
          <label>
            执行位置
            <select
              aria-label="执行位置"
              value={d.destination || 'desktop'}
              onChange={(e) => set({ ...d, destination: e.target.value as Input['destination'] })}
            >
              <option value="desktop">{p === 'antigravity' ? '反重力应用' : '桌面应用'}</option>
              <option value="managed">{p === 'antigravity' ? '工作台自动执行' : '工作台后台'}</option>
            </select>
          </label>
        )}
        {!plain && (
          <>
            <label>
              岗位
              <select
                aria-label="任务岗位"
                value={role}
                disabled={!!ticket}
                onChange={(e) => {
                  const role = e.target.value as Role
                  set({ ...d, role, resourceIds: kitIds(s, role), requiredComponents: undefined })
                }}
              >
                <RoleOptions />
              </select>
            </label>
            {!draftOnly && (
              <>
                <button
                  className="bare"
                  disabled={!d.projectId}
                  onClick={() => modal(<KnowledgeSelect items={notes} input={d} />)}
                >
                  <BookOpen size={15} />
                  项目知识 {d.knowledgeIds?.length || 0}
                </button>
                <button className="bare" onClick={() => go({ screen: 'memory', id: d.projectId })}>
                  <Brain size={15} />
                  个人记忆 {d.personalIds?.length || ''}
                </button>
              </>
            )}
          </>
        )}
        {plain && !draftOnly && <small>原文发送 · 只读，不带资料与验收</small>}
        {ticket && (
          <button className="bare accent" onClick={() => go({ screen: 'tickets', id: ticket.projectId })}>
            <ClipboardList size={14} />
            {ticket.code}
          </button>
        )}
      </div>
      {p === 'local' && <div className="mini-hint">仅分析输入的文字、资料与项目知识，不直接读写工程。</div>}
      {!draftOnly && (!status.ready || status.error) && (
        <div className="mini-hint">
          <button className="bare accent" onClick={() => go({ screen: 'settings', id: p })}>
            {providers[p]} · {status.error || status.info} · 前往设置
          </button>
        </div>
      )}
      {ticket && (
        <div className="mini-hint">
          当前绑定任务单 {ticket.code}。
          <button className="bare accent" onClick={() => set({ ...d, ticketId: undefined })}>
            解除本次关联
          </button>
        </div>
      )}
    </>
  )
}
const guides: Record<Provider, string> = {
  codex:
    '桌面对话需要已登录的 Codex 桌面应用和支持 app、app-server 的 Codex CLI。请保持两者使用相同的本机账号及配置。仅后台执行时可只装 CLI。',
  deepseek:
    '桌面对话使用 DeepSeek Harness 中的登录和模型，需要安装本地扩展。下方的身份和模型设置用于工作台后台执行。',
  antigravity:
    '桌面应用可预填草稿，需在反重力内核对项目并发送。下方为自动执行使用的 CLI 配置。模型测试只检测 CLI，桌面入口可在工作台单独使用。',
  local:
    '支持本机 OpenAI 兼容 HTTP 服务，如 Ollama。先启动服务，输入 /v1 地址后保存并检测，再选择模型。此入口只分析文字，不安装模型。',
}
const tabs = [
  ['health', '连接检查', CheckCircle2],
  ['providers', '模型连接', Plug],
  ['intelligence', '记忆与图谱', Brain],
  ['defaults', '工作偏好', SlidersHorizontal],
  ['folders', '文件位置', FolderOpen],
] as const
function DeepSeekExtension() {
  const { ask, toast, tryRun } = useApp()
  const [status, setStatus] = useState('loading')
  const [probing, probe] = useState(false)
  const [health, report] = useState('')
  const inspect = async () => setStatus(await call('deepseekExtension', 'status'))
  useEffect(() => {
    void tryRun(inspect)
  }, [])
  const change = (action: 'install' | 'remove') =>
    ask({
      title: action === 'install' ? '安装 DeepSeek 桌面扩展？' : '移除桌面扩展？',
      body: (
        <>
          <p>
            请先从系统托盘完全退出 DeepSeek
            Harness。工作台将通过官方插件命令更新当前用户的桌面配置，保留已有项目和会话。
          </p>
          {action === 'install' && (
            <p>
              允许本机工作台通过本地管道，在 DeepSeek
              中打开工程、发送需求并接收对应回复。请只在受信任的个人账号上启用。
            </p>
          )}
        </>
      ),
      confirm: action === 'install' ? '安装扩展' : '确认移除',
      accept: async () => {
        toast(await call('deepseekExtension', action))
        report('')
        await inspect()
      },
    })
  return (
    <div className="desktop-extension">
      <div className="flex">
        <b>桌面对话扩展</b>
        <span className="tag">
          {status === 'installed'
            ? '已登记'
            : status === 'uninitialized'
              ? '请先启动一次'
              : status === 'missing'
                ? '未安装'
                : '检测中'}
        </span>
        <button className="bare" onClick={() => tryRun(inspect)} aria-label="刷新扩展状态">
          <RefreshCw size={14} />
        </button>
      </div>
      <small>
        {health ||
          (status === 'installed'
            ? '检查桌面连接只验证本机扩展，不发送任务。'
            : '安装或移除前请从系统托盘退出 DeepSeek，完成后重新打开。')}
      </small>
      <div className="actions">
        <button
          className="btn"
          onClick={() => tryRun(async () => toast(await call('deepseekExtension', 'launch')))}
        >
          打开 DeepSeek
        </button>
        {status === 'installed' && (
          <button
            className="btn"
            disabled={probing}
            onClick={() =>
              tryRun(async () => {
                probe(true)
                report('正在等待桌面扩展…')
                try {
                  report(await call('deepseekExtension', 'connect'))
                } catch (e) {
                  report((e as Error).message)
                } finally {
                  probe(false)
                }
              })
            }
          >
            {probing ? '连接中…' : '检查桌面连接'}
          </button>
        )}
        <button className="btn" disabled={probing} onClick={() => change('install')}>
          {status === 'installed' ? '更新扩展' : '安装桌面扩展'}
        </button>
        {status === 'installed' && (
          <button className="bare" onClick={() => change('remove')}>
            移除扩展
          </button>
        )}
      </div>
    </div>
  )
}
import { lazy as lazyCo, Suspense as CoBoundary } from 'react'
const Quota = lazyCo(() => import('./coordination').then((m) => ({ default: m.Quota })))
const OneClick = lazyCo(() => import('./coordination').then((m) => ({ default: m.OneClick })))
const ProfilePanel = lazyCo(() => import('./profile-panel').then((m) => ({ default: m.ProfilePanel })))
const HealthPanel = lazyCo(() => import('./health-panel').then((m) => ({ default: m.HealthPanel })))
export function Settings() {
  const co = useApp()
  const { state: s, refresh, toast, ask, tryRun, nav, draft, updateDraft } = useApp()
  const [tab, setTab] = useState<string>(tabs.find(([key]) => key === nav.id)?.[0] || 'providers'),
    [p, choose] = useState<Provider>(
      nav.id && Object.hasOwn(providers, nav.id) ? (nav.id as Provider) : s.options.provider,
    )
  const [o, set] = useState<Options>(s.options)
  const [pending, working] = useState('')
  const busy = !!pending
  const change = (value: Partial<Options>) => set((prev) => ({ ...prev, ...value }))
  const dirty = JSON.stringify(o) !== JSON.stringify(s.options)
  const info = s.connections[p]
  const key =
    p === 'antigravity'
      ? 'antigravityModel'
      : p === 'codex'
        ? 'codexModel'
        : p === 'deepseek'
          ? 'deepseekModel'
          : 'localModel'
  useEffect(() => {
    if (!dirty) set(s.options)
  }, [s.options])
  const run = async (label: string, op: () => Promise<void>) => {
    if (busy) return
    working(label)
    try {
      await op()
      await refresh()
    } catch (e) {
      toast((e as Error).message, true)
    } finally {
      working('')
    }
  }
  const save = async (value = o, use = false) => {
    const saved = await call('options', value)
    set(saved)
    const switched = use || saved.provider !== s.options.provider
    const changedRole = saved.role !== s.options.role && !draft.ticketId
    if (
      switched ||
      changedRole ||
      saved.mode !== s.options.mode ||
      saved.destination !== s.options.destination ||
      saved.antigravityDestination !== s.options.antigravityDestination
    ) {
      const provider = switched ? saved.provider : draft.provider
      const mode = provider === 'local' ? 'analyze' : saved.mode
      updateDraft({
        ...draft,
        provider,
        destination:
          provider === 'antigravity'
            ? saved.antigravityDestination || 'desktop'
            : supportsDesktop(provider)
              ? saved.destination
              : 'managed',
        mode,
        ...(mode === 'analyze' ? { script: undefined, approval: undefined, page: undefined } : {}),
        ...(changedRole
          ? { role: saved.role, resourceIds: kitIds(s, saved.role), requiredComponents: undefined }
          : {}),
      })
    }
    toast('设置已保存')
  }
  const locate = async () => {
    if (p === 'local') return
    const path = await call('choose', { kind: p })
    if (!path) return
    ask({
      title: '使用这个本机程序？',
      body: (
        <>
          <Path path={path} />
          <p>程序会以当前用户身份运行。请确认它来自可信的客户端安装目录。</p>
        </>
      ),
      confirm: '使用并检测',
      accept: async () => {
        if (p === 'codex') await call('setCodex', path)
        else await save({ ...o, [p]: path })
        await refresh()
      },
    })
  }
  const probe = () =>
    ask({
      title: '测试 ' + providers[p] + ' 连接？',
      body: (
        <p>
          仅验证后台模型连接，不会创建桌面对话。向当前模型发送不含项目资料的短请求。客户端可能使用当前账号额度，最长等待约
          95 秒。
        </p>
      ),
      confirm: '发送测试请求',
      accept: async () => {
        const result = await call('probe', p)
        await refresh()
        toast(result.verifiedAt ? '真实连接成功' : result.error || result.info, !result.verifiedAt)
      },
    })
  return (
    <>
      <Title text="AI 与设置" description={product + '  ·  v' + s.version}>
        <UpdateButton />
        <button
          className="btn"
          onClick={() =>
            co.modal(
              <CoBoundary fallback={null}>
                <Quota />
              </CoBoundary>,
            )
          }
        >
          协作用量
        </button>
        <button className="btn" onClick={() => tryRun(() => call('openMore', { kind: 'manual' }))}>
          <BookOpen size={15} />
          操作手册
        </button>
      </Title>
      <div className="flex pref-tabs">
        {tabs.map(([value, label, Icon]) => (
          <button className={tab === value ? 'on' : ''} key={value} onClick={() => setTab(value)}>
            <Icon size={16} />
            {label}
          </button>
        ))}
      </div>
      {tab === 'health' && (
        <CoBoundary fallback={<p role="status">打开连接检查…</p>}>
          <HealthPanel
            configure={(id) => {
              if (id === 'intelligence') setTab('intelligence')
              else {
                choose(id)
                setTab('providers')
              }
            }}
          />
        </CoBoundary>
      )}
      {tab === 'intelligence' && <KnowledgeSettings />}
      {tab === 'providers' && (
        <>
          <div className="provider-grid">
            {(Object.keys(providers) as Provider[]).map((id) => {
              const Icon =
                id === 'local' ? Server : id === 'codex' ? SquareTerminal : id === 'deepseek' ? Monitor : Plug
              const state = s.connections[id]
              return (
                <button
                  key={id}
                  disabled={busy}
                  className={'provider-card' + (id === p ? ' on' : '')}
                  aria-pressed={id === p}
                  onClick={() => choose(id)}
                >
                  <span className="flex">
                    <Icon size={17} />
                    <b>{providers[id]}</b>
                    {s.options.provider === id && <Check size={14} />}
                  </span>
                  <small>
                    {state.verifiedAt
                      ? '实测通过'
                      : state.error
                        ? '需检查'
                        : state.ready
                          ? id === 'codex'
                            ? '已登录'
                            : '已检测'
                          : '待配置'}
                  </small>
                </button>
              )
            })}
          </div>
          <Section title={providers[p]} action={<span className="tag">{info.version || '本机接口'}</span>}>
            <div className="settings engine-form">
              <CoBoundary fallback={null}>
                <OneClick provider={p} />
              </CoBoundary>
              <div className="flex">
                <span
                  className={
                    'tag ' +
                    (info.verifiedAt ? 's-accepted' : info.error || !info.ready ? 's-blocked' : 's-review')
                  }
                >
                  {info.verifiedAt ? (
                    <CheckCircle2 size={14} />
                  ) : !info.ready ? (
                    <TriangleAlert size={14} />
                  ) : (
                    <Monitor size={14} />
                  )}
                  {info.verifiedAt ? '实测通过' : info.ready ? '已检测' : '待配置'}
                </span>
                <small>
                  {info.error || info.info}
                  {info.verifiedAt ? ' · ' + new Date(info.verifiedAt).toLocaleString('zh-CN') : ''}
                </small>
              </div>
              {info.desktopAt && (
                <small>桌面对话已回传 · {new Date(info.desktopAt).toLocaleString('zh-CN')}</small>
              )}
              <div className="note">{guides[p]}</div>
              {p === 'deepseek' && <DeepSeekExtension />}
              {p !== 'local' ? (
                <>
                  <div className="facts">
                    <div>
                      <small>程序路径</small>
                      {info.path ? <Path path={info.path} /> : <b>等待选择</b>}
                    </div>
                    <div>
                      <small>Node.js</small>
                      {s.engine.node ? <Path path={s.engine.node} /> : <small>未检测到</small>}
                    </div>
                  </div>
                  <div className="actions">
                    <button className="btn" disabled={busy} onClick={() => tryRun(locate)}>
                      指定路径
                    </button>
                    <button
                      className="bare muted"
                      disabled={busy}
                      onClick={() =>
                        run('detect', async () => {
                          if (p === 'codex') await call('setCodex', '')
                          else await save({ ...o, [p]: '' })
                          await call('detectProvider', p)
                        })
                      }
                    >
                      恢复自动查找
                    </button>
                  </div>
                </>
              ) : (
                <label>
                  服务地址
                  <input
                    className="input"
                    value={o.local}
                    onChange={(e) => change({ local: e.target.value })}
                  />
                </label>
              )}
              <div className="form-grid">
                {p === 'deepseek' && (
                  <label>
                    认证方式
                    <select
                      className="input"
                      value={o.deepseekAuth}
                      onChange={(e) => change({ deepseekAuth: e.target.value as Options['deepseekAuth'] })}
                    >
                      <option value="desktop">复用桌面账号</option>
                      <option value="api">DeepSeek 官方 API</option>
                    </select>
                  </label>
                )}
                <label>
                  模型 ID
                  <input
                    className="input"
                    value={o[key]}
                    placeholder={p === 'local' ? '选择已部署的模型' : '使用客户端默认模型'}
                    onChange={(e) => change({ [key]: e.target.value })}
                    list="provider-models"
                  />
                </label>
                <datalist id="provider-models">
                  {info.models.map((model) => (
                    <option value={model} key={model} />
                  ))}
                </datalist>
              </div>
              {p === 'local' && !!info.models.length && (
                <div className="flex wrap">
                  {info.models.map((m) => (
                    <button className="btn compact" key={m} onClick={() => change({ localModel: m })}>
                      {m}
                    </button>
                  ))}
                </div>
              )}
              <div className="actions wrap">
                <button className="btn primary" disabled={busy} onClick={() => run('save', () => save())}>
                  保存设置
                </button>
                <button
                  className="btn"
                  disabled={busy || dirty}
                  onClick={() =>
                    run('detect', async () => {
                      await call('detectProvider', p)
                    })
                  }
                >
                  <RefreshCw size={15} className={pending === 'detect' ? 'spin' : ''} />
                  重新检测
                </button>
                <button className="btn" disabled={busy || dirty || !info.ready} onClick={probe}>
                  测试连接
                </button>
                <button
                  className="bare accent"
                  disabled={busy || dirty || !info.ready}
                  onClick={() => run('default', () => save({ ...o, provider: p }, true))}
                >
                  设为默认并选用
                </button>
              </div>
              {dirty && <small>请先保存设置，再测试连接。</small>}
            </div>
          </Section>
        </>
      )}
      {tab === 'defaults' && (
        <Section title="新任务与界面">
          <div className="settings engine-form">
            <div className="form-grid">
              <label>
                默认执行 AI
                <select
                  className="input"
                  value={o.provider}
                  onChange={(e) => change({ provider: e.target.value as Provider })}
                >
                  <ProviderOptions />
                </select>
              </label>
              <label>
                Codex 和 DeepSeek 默认执行位置
                <select
                  className="input"
                  value={o.destination || 'desktop'}
                  onChange={(e) => change({ destination: e.target.value as Options['destination'] })}
                >
                  <option value="desktop">桌面应用 · 新建对话</option>
                  <option value="managed">工作台后台</option>
                </select>
              </label>
              <label>
                反重力默认执行位置
                <select
                  className="input"
                  value={o.antigravityDestination || 'desktop'}
                  onChange={(e) =>
                    change({ antigravityDestination: e.target.value as Options['antigravityDestination'] })
                  }
                >
                  <option value="desktop">反重力应用 · 手动发送</option>
                  <option value="managed">工作台自动执行</option>
                </select>
              </label>
              <label>
                默认岗位
                <select
                  className="input"
                  value={o.role}
                  onChange={(e) => change({ role: e.target.value as Role })}
                >
                  <RoleOptions />
                </select>
              </label>
              <label>
                默认模式
                <select
                  className="input"
                  value={o.mode}
                  onChange={(e) => change({ mode: e.target.value as Options['mode'] })}
                >
                  <option value="develop">开发任务</option>
                  <option value="analyze">只读分析</option>
                </select>
              </label>
              <label>
                每轮时限（分钟）
                <input
                  className="input"
                  type="number"
                  min={2}
                  max={180}
                  value={o.minutes}
                  onChange={(e) => change({ minutes: Number(e.target.value) })}
                />
              </label>
              <label>
                文字大小
                <select
                  className="input"
                  value={o.scale}
                  onChange={(e) => change({ scale: Number(e.target.value) })}
                >
                  {[90, 100, 110, 120].map((n) => (
                    <option key={n} value={n}>
                      {n}%
                    </option>
                  ))}
                </select>
              </label>
              <label>
                列表密度
                <select
                  className="input"
                  value={o.density}
                  onChange={(e) => change({ density: e.target.value as Options['density'] })}
                >
                  <option value="normal">标准</option>
                  <option value="compact">紧凑</option>
                </select>
              </label>
            </div>
            <button className="btn primary" disabled={busy} onClick={() => run('save', () => save())}>
              保存设置
            </button>
          </div>
        </Section>
      )}
      {tab === 'folders' && (
        <CoBoundary fallback={null}>
          <ProfilePanel />
        </CoBoundary>
      )}
      {tab === 'folders' && (
        <Section title="个人资料" action={<Open target={{ kind: 'home' }} />}>
          <div className="settings">
            <Path path={s.home} />
            <div className="dir-buttons">
              {(Object.keys(dirs) as (keyof typeof dirs)[]).map((k) => (
                <Open key={k} target={{ kind: 'group', id: k }} label={dirs[k]} />
              ))}
            </div>
          </div>
        </Section>
      )}
    </>
  )
}
