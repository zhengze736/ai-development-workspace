import { uniqueChoices, publicIds, projectInspectorId, toolServiceId } from '../shared/catalog'
import { useEffect, useState } from 'react'
import { ArrowUpRight, Check, Copy, FolderOpen, Plug, RefreshCw } from 'lucide-react'
import { labels, type Project } from '../shared/model'
import { kitIds } from '../shared/assets'
import { providers, roles, type Role, roleLabel } from '../shared/workspace'
import type { AccessInfo, ClientTarget } from '../shared/client'
import { call, CheckBox, Dialog, useApp } from './ui'

type Launch = { project?: Project; initialRole?: Role; orca?: boolean; initialIds?: string[] }
export function ClientButton({ project, initialRole, orca }: Launch) {
  const { modal, state } = useApp()
  if (!state.projects.length) return null
  return (
    <button
      className="btn"
      onClick={() => modal(<ClientPanel project={project} initialRole={initialRole} orca={orca} />)}
    >
      <Plug size={16} />
      客户端接入
    </button>
  )
}

export function ClientPanel({ project, initialRole, orca, initialIds }: Launch) {
  const { modal, draft, state } = useApp()
  const initial = project || state.projects.find((p) => p.id === draft.projectId) || state.projects[0]
  const [pid, select] = useState(initial.id)
  const [role, pick] = useState<Role>(
    initialRole || (!project && draft.role) || initial.role || state.options.role,
  )
  const [busy, setBusy] = useState(false)
  const [client, choose] = useState<ClientTarget | 'orca'>(
    orca || initial.orca
      ? 'orca'
      : draft.provider === 'antigravity' || draft.provider === 'deepseek'
        ? draft.provider
        : 'codex',
  )
  const p = state.projects.find((p) => p.id === pid)
  const close = () => {
    if (!busy) modal(null)
  }
  return (
    <Dialog title="客户端接入" wide onClose={close}>
      <div className="access-controls">
        <label>
          工程
          <select
            aria-label="接入工程"
            className="input"
            disabled={busy || !!project}
            value={pid}
            onChange={(e) => select(e.target.value)}
          >
            {state.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          使用岗位
          <select
            aria-label="接入岗位"
            className="input"
            disabled={busy || !!initialIds}
            value={role}
            onChange={(e) => pick(e.target.value as Role)}
          >
            {Object.entries(roles).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          客户端
          <select
            aria-label="接入客户端"
            className="input"
            disabled={busy}
            value={client}
            onChange={(e) => choose(e.target.value as ClientTarget | 'orca')}
          >
            <option value="orca">Orca</option>
            {(['codex', 'antigravity', 'deepseek'] as const).map((c) => (
              <option key={c} value={c}>
                {providers[c]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {p ? (
        <AccessForm
          initialIds={initialIds}
          key={p.id + role}
          project={p}
          role={role}
          busy={busy}
          setBusy={setBusy}
          client={client}
        />
      ) : (
        <p>请重新选择工程。</p>
      )}
    </Dialog>
  )
}

function AccessForm({
  initialIds,
  project,
  role,
  client,
  busy,
  setBusy,
}: {
  initialIds?: string[]
  project: Project
  role: Role
  client: ClientTarget | 'orca'
  busy: boolean
  setBusy: (busy: boolean) => void
}) {
  const { state, draft, ask, modal, go, refresh, catalog } = useApp()
  const [info, set] = useState<AccessInfo>()
  const [ids, select] = useState<string[]>([])
  const [sources, allow] = useState<string[]>([])
  const [notice, show] = useState(''),
    [error, fail] = useState('')
  const [text, write] = useState(!initialIds && project.id === draft.projectId ? draft.request : '')
  const [q, search] = useState('')
  const [extension, detect] = useState(false)
  const [noWrite, keepLocal] = useState(false)
  const [editing, edit] = useState(false)
  const args = { projectId: project.id, role }
  const available = uniqueChoices(
    state.resources.filter((r) => r.enabled),
    catalog,
    ids,
  )
  const eligible = state.intelligence.sources.filter(
    (s) => s.available && ['rules', 'matches'].includes(s.mode) && state.intelligence.preferences.autoRecall,
  )
  const recommended = () => {
    if (state.kits.some((k) => k.role === role)) return kitIds(state, role)
    const extras =
      role === 'frontend'
        ? [publicIds[0], publicIds[1]]
        : role === 'ui'
          ? [publicIds[0]]
          : role === 'qa'
            ? [publicIds[1]]
            : role === 'ai' || role === 'backend'
              ? [publicIds[2]]
              : []
    return [...new Set([...kitIds(state, role), ...extras, projectInspectorId])].filter((id) =>
      available.some((r) => r.id === id),
    )
  }
  const service = state.resources.find((r) => r.id === toolServiceId)
  const assigned = available.filter((r) => ids.includes(r.id))
  const docs = available
    .filter((r) =>
      (r.name + labels[r.kind] + roleLabel(r.role)).toLowerCase().includes(q.trim().toLowerCase()),
    )
    .sort((a, b) => Number(b.role === role) - Number(a.role === role))
  useEffect(() => {
    let on = true
    void call('access', { projectId: project.id, role })
      .then((s) => {
        if (!on) return
        set(s)
        keepLocal(!!s.workspaceOnly)
        edit(!s.enabled || !!s.issue || !!initialIds?.some((id) => !s.resourceIds.includes(id)))
        const saved =
          !s.enabled && initialIds?.length
            ? initialIds
            : s.enabled
              ? s.resourceIds
              : state.kits.some((k) => k.role === role)
                ? kitIds(state, role)
                : project.id === draft.projectId && role === draft.role
                  ? draft.resourceIds
                  : kitIds(state, role)
        select(
          (!s.enabled && !saved.length ? recommended() : saved).filter((id) =>
            state.resources.some((r) => r.enabled && r.id === id),
          ),
        )
        allow(s.sources.filter((id) => eligible.some((x) => x.id === id)))
      })
      .catch((e) => {
        if (on) fail(e.message)
      })
    return () => {
      on = false
    }
  }, [project.id, role])
  useEffect(() => {
    let on = true
    detect(false)
    show('')
    if (client === 'deepseek')
      void call('deepseekExtension', 'status')
        .then((x) => {
          if (on) detect(x === 'installed')
        })
        .catch(() => {})
    return () => {
      on = false
    }
  }, [client])
  if (!info)
    return error ? (
      <p className="notice warn" role="alert">
        {error}
      </p>
    ) : (
      <small>正在检查本机资料…</small>
    )
  async function run(fn: () => Promise<string>) {
    if (busy) return
    setBusy(true)
    fail('')
    show('')
    try {
      show(await fn())
    } catch (e) {
      fail((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  function apply() {
    void run(async () => {
      const result = await call('setAccess', {
        ...args,
        resourceIds: ids,
        sources,
        workspaceOnly: noWrite || !!project.orca || (!info?.enabled && client === 'orca'),
      })
      set(result)
      await refresh()
      edit(false)
      return await call('accessProbe', args)
    })
  }
  function change(id: string, enabled: boolean, workflow: boolean) {
    const next =
      workflow && enabled
        ? ids.filter((x) => !available.some((r) => r.id === x && r.kind === 'workflow'))
        : ids
    select(enabled ? [...new Set([...next, id])] : next.filter((x) => x !== id))
  }
  const serviceName = 'adw_' + role + '_' + project.id.slice(0, 6)
  const prompt =
    info.workspaceOnly || client === 'orca'
      ? '请核对工作目录 ' +
        project.path +
        '。使用 ' +
        serviceName +
        ' 的 adw_list 和 adw_recommend 查询本需求的岗位资料，按需用 adw_read 读取原文，用 adw_acceptance 核对验收要点。缺少授权请说明，不要扩大权限。' +
        (text.trim() ? '\n\n' + text.trim() : '')
      : '请在 ' +
        project.path +
        ' 使用 adw-' +
        role +
        '（' +
        roleLabel(role) +
        '）处理以下需求。请先核对当前项目目录和可用资料。' +
        (text.trim() ? '\n\n' + text.trim() : '')
  const open = () => client !== 'orca' && run(() => call('clientDraft', { ...args, client, text }))
  const copy = (value: string) =>
    run(async () => {
      await call('copy', value)
      return '已复制。'
    })
  const launchDeepSeek = () => {
    ask({
      title: '在 DeepSeek 新建并发送？',
      body: (
        <>
          <div className="confirm-card">
            <b>
              {project.name} · {roles[role]}
            </b>
            <p>{text}</p>
          </div>
          <small>
            将通过桌面扩展新建开发任务，允许在本地工程内修改。包含已选岗位资料和工程规则，个人记忆仅按本岗位授权检索。
          </small>
        </>
      ),
      confirm: '新建并发送',
      accept: async () => {
        const id = await call('start', {
          projectId: project.id,
          provider: 'deepseek',
          role,
          destination: 'desktop',
          mode: 'develop',
          request: prompt,
          resourceIds: info.resourceIds,
          acceptance: [text.trim().slice(0, 1000)],
        })
        await refresh()
        go({ screen: 'task', id })
      },
    })
  }
  const only = !!project.orca || (!info.enabled && client === 'orca') || noWrite
  return (
    <>
      {service && !service.enabled && (
        <p className="notice warn">工作台资料服务已停用，请到 MCP 服务中启用。</p>
      )}
      {info.issue && <p className="notice warn">{info.issue}</p>}
      {!info.node && <p className="notice warn">需要 Node.js 22.16 或更新版本。</p>}
      {editing ? (
        <div className="access-editor">
          <div className="flex wrap">
            <b>选择岗位资料 · {ids.length}</b>
            {!!initialIds?.length && (
              <button
                className="bare accent"
                onClick={() => {
                  search('')
                  select(initialIds.filter((id) => available.some((r) => r.id === id)))
                }}
              >
                仅选本次任务资料
              </button>
            )}
            <button
              type="button"
              className="bare accent"
              disabled={busy}
              onClick={() => {
                search('')
                select(recommended())
              }}
            >
              使用岗位推荐
            </button>
            <div className="spacer" />
            <input
              className="input"
              aria-label="筛选岗位资料"
              value={q}
              placeholder="名称、类型或岗位"
              onChange={(e) => search(e.target.value)}
            />
          </div>
          <div className="picker">
            {docs.map((r) => (
              <CheckBox
                key={r.id}
                disabled={busy}
                value={ids.includes(r.id)}
                onChange={(v) => change(r.id, v, r.kind === 'workflow')}
              >
                <b>{r.name}</b>{' '}
                <small>
                  {labels[r.kind]} · {roleLabel(r.role)} · {r.version}
                  {r.starter ? ' · 模板' : ''}
                </small>
              </CheckBox>
            ))}
            {!docs.length && <small>没有符合条件的资料。</small>}
          </div>
          <details open={sources.length > 0}>
            <summary>记忆检索 · 已选 {sources.length} 个来源</summary>
            {eligible.map((s) => (
              <CheckBox
                key={s.id}
                disabled={busy}
                value={sources.includes(s.id)}
                onChange={(v) => allow(v ? [...sources, s.id] : sources.filter((x) => x !== s.id))}
              >
                {s.name}
              </CheckBox>
            ))}
            {!eligible.length && <small>请先在个人记忆中启用规则检索。</small>}
            <p>
              <small>
                只返回勾选来源的通用规则、岗位和当前项目规则及相关共享摘要。开启后客户端可按需读取，直至停用。
              </small>
            </p>
          </details>
          <div className="access-preview">
            <CheckBox
              value={only}
              disabled={busy || info.enabled || !!project.orca || client === 'orca'}
              onChange={keepLocal}
            >
              仅通过 MCP 接入，工程内不写文件
            </CheckBox>
            <code>{only ? info.folder : info.skill}</code>
            <small>
              {only
                ? '在本机资料目录生成接入说明。请在客户端配置对应的只读服务。'
                : '会在工程内写入岗位 Skill。保留已有的个人配置。'}
            </small>
          </div>
          <small>
            工具返回文件、经验摘录或验收要点时，本机按工程、岗位和版本记录次数与最近时间。不会保存提问和正文。
          </small>
          <div className="actions wrap">
            {info.enabled && (
              <button className="btn" disabled={busy} onClick={() => modal(null)}>
                取消
              </button>
            )}
            <div className="spacer" />
            <button
              className="btn primary"
              onClick={apply}
              disabled={busy || !info.node || service?.enabled === false || (!ids.length && !sources.length)}
            >
              <Check size={16} />
              {busy ? '正在检查…' : info.enabled ? '更新岗位授权' : '启用本项目岗位'}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="access-preview">
            <div className="flex wrap">
              <b>{info.workspaceOnly ? serviceName : 'adw-' + role}</b>
              <small>
                {assigned.length} 份资料 · {sources.length} 个记忆来源
              </small>
              <div className="spacer" />
              <button
                className="bare accent"
                disabled={busy}
                onClick={() => {
                  edit(true)
                  show('')
                  fail('')
                }}
              >
                调整资料
              </button>
            </div>
            <small>{assigned.map((r) => r.name).join('、')}</small>
            <code>{info.workspaceOnly ? info.folder : info.skill}</code>
          </div>
          <label>
            在 {client === 'orca' ? 'Orca' : providers[client]} 中继续
            <textarea
              rows={3}
              maxLength={2000}
              className="input"
              aria-label="客户端草稿"
              value={text}
              disabled={busy}
              placeholder="输入需求，或只打开岗位入口"
              onChange={(e) => write(e.target.value)}
            />
          </label>
          <small>
            {client === 'orca'
              ? '先配置下方 MCP，将草稿粘贴到对应工作树的对话。'
              : client === 'codex'
                ? '按工程路径预填草稿，发送前可在 Codex 编辑。'
                : client === 'antigravity'
                  ? '反重力可预填草稿，请在客户端核对所选工程。'
                  : extension
                    ? '已登记桌面扩展。发送前会检查连接，收到回执后才确认送达。'
                    : '未检测到扩展，复制草稿后在 DeepSeek 选择项目并粘贴。'}
          </small>
          <div className="actions wrap">
            <button className="btn" disabled={busy} onClick={() => copy(prompt)}>
              <Copy size={15} />
              复制草稿
            </button>
            <div className="spacer" />
            {client !== 'orca' && (
              <button className="btn primary" disabled={busy} onClick={open}>
                <ArrowUpRight size={16} />
                {client === 'deepseek' ? '复制并打开 DeepSeek' : '打开 ' + providers[client] + ' 草稿'}
              </button>
            )}
            {client === 'deepseek' && extension && (
              <button
                className="btn primary"
                disabled={busy || !text.trim() || text.length > 950 || ids.length > 16}
                onClick={launchDeepSeek}
              >
                在 DeepSeek 新建并发送
              </button>
            )}
          </div>
          <details className="access-config" open={client === 'orca' || !!info.workspaceOnly}>
            <summary>本机工具与 MCP 配置</summary>
            <small>
              {client === 'orca'
                ? '在 Orca 设置 → MCP servers → Custom server 粘贴此配置。仅保留目标工作区和 AI，关闭跨代理共享进程。新对话需在对应工程或工作树根目录启动。'
                : client === 'deepseek'
                  ? '在 DeepSeek 的 MCP 设置中按下方字段添加 stdio 服务。'
                  : info.workspaceOnly
                    ? '将条目加入客户端本机 MCP 设置，仅对目标工程启用。'
                    : client === 'antigravity'
                      ? '将条目合并到受信项目的 .agents/mcp_config.json。'
                      : '将条目合并到受信项目的 .codex/config.toml。'}{' '}
              保留已有配置，不要提交本机路径。
            </small>
            <pre tabIndex={0} aria-label="本机 MCP 配置内容">
              {info.configs[client]}
            </pre>
            <small>检测只验证本机服务。请在客户端发一条消息核实能否看到授权清单。</small>
            <button
              className="bare accent"
              onClick={() =>
                copy('仅调用 ' + serviceName + ' 的 adw_list，列出项目、岗位和授权的资料版本。不要修改文件。')
              }
            >
              复制客户端验证语句
            </button>
            <div className="actions wrap">
              <button className="btn" disabled={busy} onClick={() => run(() => call('accessProbe', args))}>
                <RefreshCw size={15} />
                检测本机工具
              </button>
              <button className="btn" disabled={busy} onClick={() => copy(info.configs[client])}>
                复制配置
              </button>
              <button
                className="btn"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await call('accessFolder', args)
                    return ''
                  })
                }
              >
                <FolderOpen size={15} />
                接入目录
              </button>
            </div>
          </details>
        </>
      )}
      {info.enabled && (
        <button
          className="bare muted access-stop"
          disabled={busy}
          onClick={() =>
            ask({
              title: '停用此岗位的客户端接入？',
              confirm: '停用接入',
              danger: true,
              body: (
                <p>
                  撤销 {project.name} 的 {roleLabel(role)}{' '}
                  资料权限，仅移除工作台创建且未被修改的岗位入口和本机说明。保留其他岗位和客户端已有对话。
                </p>
              ),
              accept: async () => {
                await call('revokeAccess', args)
                await refresh()
              },
            })
          }
        >
          停用接入
        </button>
      )}
      {notice && (
        <div className="note" role="status">
          {notice}
        </div>
      )}
      {error && (
        <div role="alert" className="notice warn">
          {error}
        </div>
      )}
    </>
  )
}
