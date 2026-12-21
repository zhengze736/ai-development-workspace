import type { ComponentProps } from 'react'
import { Sparkles } from 'lucide-react'
import { useEffect, useState } from 'react'
import {
  ArrowRight,
  BookOpen,
  Boxes,
  Check,
  ChevronRight,
  ClipboardList,
  Download,
  FolderInput,
  History,
  LibraryBig,
  Network,
  PenLine,
  Plus,
  Search,
  SlidersHorizontal,
  Upload,
} from 'lucide-react'
import { groups, labels, type Kind, type Resource } from '../shared/model'
import { formatPractice, kitIds, mergeAssets, practiceKinds, type Practice } from '../shared/assets'
import { roleLabel, roles, type Role } from '../shared/workspace'
import { uniqueChoices } from '../shared/catalog'
import { CheckBox, Dialog, Empty, Open, Path, Section, Title, call, stamp, useApp } from './ui'
import { RoleOptions } from './settings'
import { ExportSelection, UseSelection } from './catalog'
import { ImportForm } from './library'
import { ClientButton, ClientPanel } from './client-access'
const ExtractPanel = lazy(() => import('./experience').then((m) => ({ default: m.ExtractPanel })))
const DecisionPanel = lazy(() => import('./experience').then((m) => ({ default: m.DecisionPanel })))
const OriginInfo = lazy(() => import('./experience').then((m) => ({ default: m.OriginInfo })))
import { lazy, Suspense } from 'react'
const CollectForm = lazy(() => import('./organize').then((m) => ({ default: m.QuickCollect })))
function QuickCollect(props: ComponentProps<typeof CollectForm>) {
  return (
    <Suspense fallback={<small role="status">加载收录工具…</small>}>
      <CollectForm {...props} />
    </Suspense>
  )
}
const Inbox = lazy(() => import('./organize').then((m) => ({ default: m.Inbox })))
const TeamPanel = lazy(() => import('./team-sync').then((m) => ({ default: m.TeamPanel })))
import { FileSearch, Lightbulb, FolderSync } from 'lucide-react'
import type { OriginRef } from '../shared/experience'
import { Reply } from './conversation'

export function WritePractice({
  initial = {},
  revision = false,
  origin,
}: {
  origin?: OriginRef
  initial?: Partial<Practice>
  revision?: boolean
}) {
  const { state, modal, go, refresh, toast } = useApp()
  const [p, set] = useState<Practice>({
    category: '业务经验',
    name: '',
    role: state.options.role,
    tags: '',
    content: '',
    criteria: '',
    version: '1.0.0',
    ...initial,
  })
  const [error, fail] = useState(''),
    [busy, wait] = useState(false),
    [preview, show] = useState(false)
  const change = (patch: Partial<Practice>) => {
    set({ ...p, ...patch })
    fail('')
  }
  const close = () => {
    if (!busy) modal(null)
  }
  const submit = async () => {
    wait(true)
    try {
      const r = origin ? await call('acceptSuggestion', { origin, draft: p }) : await call('newPractice', p)
      await refresh()
      go({ screen: 'file', id: r.id, kind: 'practice' })
      toast('已保存到本机。核对后启用，才能用于任务或授权给 AI。')
    } catch (e) {
      fail((e as Error).message)
      wait(false)
    }
  }
  return (
    <Dialog
      title={
        revision
          ? '另存经验版本'
          : origin
            ? '整理收录'
            : initial.category === '技术方案'
              ? '新增技术方案'
              : '写经验'
      }
      wide
      onClose={close}
      footer={
        <>
          <button className="btn" disabled={busy} onClick={() => show(!preview)}>
            {preview ? '返回编辑' : '预览原文'}
          </button>
          <div className="spacer" />
          {p.content.trim() && (
            <button
              className="bare accent"
              disabled={busy}
              onClick={() =>
                modal(
                  <QuickCollect
                    origin={origin}
                    source={p}
                    text={[p.name, p.tags, p.context, p.tradeoffs, p.content, p.criteria]
                      .filter(Boolean)
                      .join('\n')}
                  />,
                )
              }
            >
              <Sparkles size={15} />
              交给 AI 整理
            </button>
          )}
          <button className="btn" disabled={busy} onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={
              busy ||
              ![p.name, p.tags, p.content, p.version].every((x) => x.trim()) ||
              (p.category === '技术方案' && (!p.context?.trim() || !p.tradeoffs?.trim())) ||
              (p.category === '工作流改进' && !p.workflowDigest)
            }
            onClick={submit}
          >
            {busy ? '保存中…' : '保存到资产库'}
          </button>
        </>
      }
    >
      {preview ? (
        <Reply text={formatPractice(p)} />
      ) : (
        <>
          <div className="bank-fields">
            <label>
              标题
              <input
                className="input"
                placeholder="如 设备列表分页时保留筛选"
                maxLength={54}
                value={p.name}
                onChange={(e) => change({ name: e.target.value })}
              />
            </label>
            <label>
              版本
              <input
                className="input"
                maxLength={28}
                value={p.version}
                onChange={(e) => change({ version: e.target.value })}
              />
            </label>
          </div>
          <div className="bank-fields split">
            <label>
              分类
              <select
                className="input"
                disabled={!!initial.workflowDigest}
                value={p.category}
                onChange={(e) => change({ category: e.target.value as Practice['category'] })}
              >
                {practiceKinds.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <label>
              所属岗位
              <select
                className="input"
                value={p.role}
                onChange={(e) => change({ role: e.target.value as Role })}
              >
                <RoleOptions />
              </select>
            </label>
          </div>
          <label>
            匹配关键词
            <input
              className="input"
              placeholder="设备管理、表格、分页"
              value={p.tags}
              maxLength={120}
              onChange={(e) => change({ tags: e.target.value })}
            />
          </label>
          {p.category === '技术方案' && (
            <div className="bank-fields split">
              <label>
                问题与适用范围
                <textarea
                  className="input"
                  rows={3}
                  value={p.context || ''}
                  maxLength={1600}
                  onChange={(e) => change({ context: e.target.value })}
                  placeholder="问题出现的条件、涉及系统和版本"
                />
              </label>
              <label>
                选型依据与限制
                <textarea
                  className="input"
                  rows={3}
                  value={p.tradeoffs || ''}
                  maxLength={1600}
                  onChange={(e) => change({ tradeoffs: e.target.value })}
                  placeholder="选择的原因、其他方案的取舍和已知限制"
                />
              </label>
            </div>
          )}
          {p.category === '工作流改进' && (
            <label>
              适用工作流
              <select
                className="input"
                disabled={!!initial.workflowDigest}
                value={p.workflowDigest || ''}
                onChange={(e) => change({ workflowDigest: e.target.value })}
              >
                <option value="">选择具体版本</option>
                {state.resources
                  .filter((r) => r.kind === 'workflow')
                  .map((r) => (
                    <option key={r.id} value={r.digest}>
                      {r.name} · {r.version}
                    </option>
                  ))}
                {p.workflowDigest && !state.resources.some((r) => r.digest === p.workflowDigest) && (
                  <option value={p.workflowDigest}>旧版本 · {p.workflowDigest.slice(0, 10)}</option>
                )}
              </select>
              <small>只与这个流程版本匹配。启用后可在需求匹配中选用，保留原工作流。</small>
            </label>
          )}
          <label>
            {p.category === '技术方案'
              ? '方案与实施步骤'
              : p.category === '组件用法'
                ? '组件与用法示例'
                : p.category === '工作流改进'
                  ? '改进步骤'
                  : '经验与做法'}
            <textarea
              className="input"
              rows={6}
              maxLength={12000}
              placeholder="在什么条件下遇到什么问题？验证过的做法是什么？适用范围有哪些限制？"
              value={p.content}
              onChange={(e) => change({ content: e.target.value })}
            />
          </label>
          <label>
            验收要点（每行一项，选填）
            <textarea
              className="input"
              rows={3}
              maxLength={3000}
              placeholder="如 翻到下一页后，设备类型筛选保持不变"
              value={p.criteria}
              onChange={(e) => change({ criteria: e.target.value })}
            />
          </label>
        </>
      )}
      <small>
        保存为 {groups.practice} / {p.name || '标题'} / {p.version || '版本'} /
        README.md。请去除客户隐私和凭据。保存后默认停用。
      </small>
      {error && (
        <p className="notice warn" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  )
}

function ResourceUses({ asset: r }: { asset: Resource }) {
  const { modal, go } = useApp()
  const [items, list] = useState<import('../shared/assets').AssetCommands['assetUse'][1]>()
  const [receipts, report] = useState<import('../shared/assets').AssetCommands['assetReceipts'][1]>()
  const [error, fail] = useState('')
  useEffect(() => {
    let alive = true
    void call('assetReceipts', r.id)
      .then((v) => {
        if (alive) report(v)
      })
      .catch(() => {
        if (alive) fail('暂时无法读取本机工具记录。')
      })
    void call('assetUse', r.id)
      .then((v) => {
        if (alive) list(v)
      })
      .catch((e) => {
        if (alive) fail(e.message)
      })
    return () => {
      alive = false
    }
  }, [r.id])
  return (
    <Dialog title="使用记录" onClose={() => modal(null)}>
      <b>
        {r.name} · {r.version}
      </b>
      <h3>本机工具读取</h3>
      {receipts?.length ? (
        receipts.map((x, i) => (
          <div key={i} className="col">
            <b>
              {x.project} · {x.role}
            </b>
            <small>
              {x.kind} · {x.count} 次 · 最近 {stamp(x.updated, true)}
            </small>
          </div>
        ))
      ) : (
        <small>暂无工具返回内容的记录。直接从文件系统读取的内容不会计入。</small>
      )}
      <h3>选用任务和组件证据</h3>
      <small>最近 100 项工作台记录。选用和工具读取均不能证明已按要求实现。</small>
      {error ? (
        <p role="alert">{error}</p>
      ) : !items ? (
        <small>正在查询…</small>
      ) : !items.length ? (
        <Empty icon={History} title="还没有任务选用此版本" />
      ) : (
        items.map((t) => (
          <button className="use-row" key={t.id} onClick={() => go({ screen: 'task', id: t.id })}>
            <span>
              <b>{t.title}</b>
              <small>
                {t.project} · {stamp(t.updated, true)} · {t.status}
              </small>
              {t.evidence.map((x) => (
                <small key={x}>{x}</small>
              ))}
            </span>
            <ChevronRight size={16} />
          </button>
        ))
      )}
    </Dialog>
  )
}

export function AssetActions({ item: r }: { item: Resource }) {
  const { state, modal, tryRun, go } = useApp()
  const versions = state.resources.filter((x) => x.name === r.name && x.kind === r.kind)
  async function revise() {
    const data = await call('readPractice', r.id)
    const version = /^\d+\.\d+\.\d+$/.test(r.version)
      ? r.version.replace(/\d+$/, (x) => String(Number(x) + 1))
      : ''
    modal(<WritePractice initial={{ ...data, version }} revision />)
  }
  return (
    <>
      <div className="bank-tools">
        {versions.length > 1 && (
          <select
            className="input"
            aria-label="切换资产版本"
            value={r.id}
            onChange={(e) => go({ screen: 'file', kind: r.kind, id: e.target.value })}
          >
            {versions.map((v) => (
              <option value={v.id} key={v.id}>
                {v.version}
                {v.enabled ? ' · 已启用' : ''}
              </option>
            ))}
          </select>
        )}
        {r.kind === 'practice' && (
          <button className="bare accent" onClick={() => tryRun(revise)}>
            <PenLine size={15} />
            另存新版本
          </button>
        )}
        <button className="bare" onClick={() => modal(<ResourceUses asset={r} />)}>
          <History size={15} />
          使用记录
        </button>
        {r.enabled && (
          <button
            className="bare"
            onClick={() => modal(<ExportSelection initialRole={r.role} initial={[r.id]} />)}
          >
            <Upload size={15} />
            分享此版本
          </button>
        )}
        <button className="bare" onClick={() => go({ screen: 'assets', role: r.role })}>
          <LibraryBig size={15} />
          研发资产库
        </button>
      </div>
      {(r.kind === 'practice' || r.kind === 'workflow') && (
        <Suspense fallback={null}>
          <OriginInfo asset={r} />
        </Suspense>
      )}
    </>
  )
}

function KitEditor({ role }: { role: Role }) {
  const { state, catalog, refresh, draft, updateDraft, go, toast, modal, ask } = useApp()
  const kit = state.kits.find((k) => k.role === role)
  const [ids, choose] = useState(() => kitIds(state, role))
  const [q, search] = useState(''),
    [busy, wait] = useState(false),
    [error, fail] = useState('')
  const active = uniqueChoices(
    state.resources.filter((r) => r.enabled),
    catalog,
    ids,
  )
  const selected = active.filter((r) => ids.includes(r.id))
  const rows = active
    .filter((r) =>
      (r.name + labels[r.kind] + roleLabel(r.role) + r.description)
        .toLowerCase()
        .includes(q.trim().toLowerCase()),
    )
    .sort((a, b) => Number(b.role === role) - Number(a.role === role))
  const stale = kit?.resourceIds.filter((id) => !active.some((r) => r.id === id)) || []
  const save = async () => {
    wait(true)
    fail('')
    try {
      await call('roleKit', { role, resourceIds: ids })
      await refresh()
      toast('已保存岗位方案。新任务选中该岗位时生效。')
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  function use() {
    const next = () => {
      updateDraft({ ...draft, role, resourceIds: ids, requiredComponents: undefined, plain: undefined })
      go({ screen: 'home', focus: true })
    }
    if (draft.request || draft.requiredComponents?.length)
      ask({
        title: '替换本次岗位资料？',
        body: '保留需求与验收文字，清除原组件引用要求。',
        confirm: '替换资料',
        accept: async () => next(),
      })
    else next()
  }
  return (
    <section className="panel bank-kit">
      <div className="kit-pick">
        <input
          className="input"
          aria-label="查找岗位资产"
          placeholder="按名称、用途、岗位查找已启用资产"
          value={q}
          onChange={(e) => search(e.target.value)}
        />
        <div className="picker">
          {rows.map((r) => (
            <CheckBox
              key={r.id}
              value={ids.includes(r.id)}
              disabled={busy || (!ids.includes(r.id) && ids.length >= 16)}
              onChange={(value) =>
                choose(value ? mergeAssets(active, ids, [r.id]) : ids.filter((x) => x !== r.id))
              }
            >
              <span className="col">
                <b>{r.name}</b>
                <small>
                  {roleLabel(r.role)} · {labels[r.kind]} · {r.version}
                  {r.starter ? ' · 起步模板' : ''}
                </small>
              </span>
            </CheckBox>
          ))}
          {!rows.length && <small>没有匹配的可用资产</small>}
        </div>
      </div>
      <div className="kit-preview">
        <h2>
          {roles[role]} · {ids.length} / 16
        </h2>
        {stale.length > 0 && <p className="notice warn">{stale.length} 份资料已停用或移除。保存前请补选。</p>}
        <div className="kit-items">
          {selected.map((r) => (
            <div key={r.id}>
              <Check size={14} />
              <span>
                {r.name} <small>{r.version}</small>
              </span>
            </div>
          ))}
        </div>
        <small>保存为这个岗位的新任务默认选项。外部 AI 需在「客户端接入」中单独授权。</small>
        <div className="actions wrap">
          <button className="btn primary" disabled={!ids.length || busy} onClick={() => save()}>
            保存岗位方案
          </button>
          <button className="btn" onClick={use} disabled={!ids.length || busy || !!draft.ticketId}>
            用于当前草稿
          </button>
          <button
            className="bare accent"
            disabled={!ids.length || busy}
            onClick={() => modal(<ExportSelection initial={ids} initialRole={role} />)}
          >
            导出此方案
          </button>
          {kit && (
            <button
              className="bare"
              disabled={busy}
              onClick={() =>
                ask({
                  title: '恢复岗位默认选择？',
                  body: '清除这个岗位的自定义组合，保留资料和已有授权。',
                  confirm: '恢复默认',
                  accept: async () => {
                    await call('roleKit', { role, resourceIds: [], reset: true })
                    await refresh()
                    choose(kitIds({ ...state, kits: [] }, role))
                  },
                })
              }
            >
              恢复默认
            </button>
          )}
        </div>
        {error && (
          <p role="alert" className="notice warn">
            {error}
          </p>
        )}
      </div>
    </section>
  )
}

function GrantList() {
  const { state, modal, ask, refresh } = useApp()
  const [items, list] = useState<import('../shared/assets').GrantView[]>()
  const [error, fail] = useState('')
  useEffect(() => {
    let ok = true
    void call('grantOverview')
      .then((x) => {
        if (ok) list(x)
      })
      .catch((e) => {
        if (ok) fail(e.message)
      })
    return () => {
      ok = false
    }
  }, [state])
  return (
    <Dialog wide title="本机 AI 授权" onClose={() => modal(null)}>
      <small>
        按工程、岗位授权。此处列出工作台允许读取的内容。客户端是否已配置，可在新会话中调用 adw_list 核对。
      </small>
      {error && <p className="notice warn">{error}</p>}
      {items && !items.length && (
        <Empty title="还没有岗位授权" icon={Network}>
          <ClientButton />
        </Empty>
      )}
      {items?.map((g) => {
        const p = state.projects.find((x) => x.id === g.projectId)
        return (
          <section className="panel padded" key={g.projectId + g.role}>
            <div className="flex wrap">
              <b>
                {p?.name || '已移除工程'} · {roleLabel(g.role)}
              </b>
              <small>
                {g.workspaceOnly ? '仅 MCP' : '项目 Skill 与 MCP'} · {g.memory} 个记忆来源
              </small>
              <div className="spacer" />
              {p && (
                <button
                  className="bare accent"
                  onClick={() => modal(<ClientPanel project={p} initialRole={g.role} />)}
                >
                  查看与调整
                </button>
              )}
              <button
                className="bare"
                onClick={() =>
                  ask({
                    title: '撤销岗位授权？',
                    confirm: '撤销授权',
                    danger: true,
                    body: '该岗位的新查询将无法读取资料。保留其它岗位授权、会话和资产。工程不可用时只撤销权限，不处理原工程文件。',
                    accept: async () => {
                      await call('revokeAccess', { projectId: g.projectId, role: g.role })
                      await refresh()
                    },
                  })
                }
              >
                撤销授权
              </button>
            </div>
            {p && <Path path={p.path} />}
            <p>
              {g.resourceIds
                .map((id) => state.resources.find((r) => r.id === id))
                .map((r) => (r ? r.name + ' ' + r.version : '已移除资料'))
                .join('、') || '未选择资料'}
            </p>
            {g.issue && <small className="scope-warning">{g.issue}</small>}
          </section>
        )
      })}
    </Dialog>
  )
}

function AddAsset({ role }: { role: Role }) {
  const { modal } = useApp()
  return (
    <Dialog title="导入资产" onClose={() => modal(null)}>
      <button className="btn primary" onClick={() => modal(<QuickCollect initialRole={role} />)}>
        <Sparkles size={15} />用 AI 分析并导入
      </button>
      <small>需要保留原样时，选择分类导入副本。</small>
      <div className="bank-import">
        {Object.entries(labels).map(([id, label]) => (
          <button
            key={id}
            className="btn"
            onClick={() => modal(<ImportForm kind={id as Kind} role={role} />)}
          >
            {label}
            <ChevronRight size={14} />
          </button>
        ))}
      </div>
    </Dialog>
  )
}

export function AssetBank() {
  const { state, nav, go, draft, modal, tryRun } = useApp()
  const [view, switchTo] = useState(
    nav.id === 'kits'
      ? '岗位方案'
      : nav.id === 'extract' || nav.id === 'flow'
        ? '项目提炼'
        : nav.id === 'examples'
          ? '方案库'
          : '资产目录',
  )
  const [role, pick] = useState<Role | 'all'>(nav.role || 'all')
  const current = role === 'all' ? draft.role || state.options.role : role
  const [q, search] = useState(''),
    [kind, select] = useState<Kind | 'all'>('all'),
    [active, toggle] = useState('all')
  const [matches, hit] = useState<string[]>([]),
    [skipped, skip] = useState(0),
    [pending, wait] = useState(false),
    [limit, more] = useState(60)
  useEffect(() => {
    hit([])
    skip(0)
    wait(false)
    more(60)
    if (!q.trim() || view !== '资产目录' || !state.resources.some((r) => r.kind === 'practice')) return
    let current = true
    wait(true)
    const timer = setTimeout(() => {
      void call('findPractice', q.trim())
        .then((result) => {
          if (current) {
            hit(result.ids)
            skip(result.skipped)
          }
        })
        .catch(() => {
          if (current) skip(-1)
        })
        .finally(() => {
          if (current) wait(false)
        })
    }, 220)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [q, view, state.resources])
  const rows = state.resources
    .filter(
      (r) =>
        (kind === 'all' || r.kind === kind) &&
        (role === 'all' || (r.role || 'common') === role) &&
        (active === 'all' || (active === 'enabled') === r.enabled) &&
        (matches.includes(r.id) ||
          [r.name, r.version, r.description, roleLabel(r.role), labels[r.kind]]
            .join(' ')
            .toLowerCase()
            .includes(q.trim().toLowerCase())),
    )
    .sort(
      (a, b) =>
        Number(b.kind === 'practice') - Number(a.kind === 'practice') ||
        Number(b.enabled) - Number(a.enabled) ||
        Number(b.role === current) - Number(a.role === current) ||
        Number(!!a.starter) - Number(!!b.starter) ||
        b.added - a.added ||
        a.name.localeCompare(b.name, 'zh-CN'),
    )
  const kit = view === '岗位方案'
  const separate = ['项目提炼', '方案库', '团队同步'].includes(view)
  return (
    <div className="bank">
      <Title text="研发资产库" description="业务经验、技术规范与可复用的开发资料">
        <button className="btn" onClick={() => modal(<AddAsset role={current} />)}>
          <FolderInput size={16} />
          导入资产
        </button>
        <button className="btn" onClick={() => modal(<WritePractice initial={{ role: current }} />)}>
          <PenLine size={15} />
          写经验
        </button>
        <button className="btn primary" onClick={() => modal(<QuickCollect initialRole={current} />)}>
          <Sparkles size={16} />
          AI 收录
        </button>
      </Title>
      {!!(state.collector?.inbox.length || state.collector?.policies.length) && (
        <Suspense fallback={null}>
          <Inbox />
        </Suspense>
      )}
      <div className="bank-tabs">
        {(['资产目录', '岗位方案', '项目提炼', '方案库', '团队同步'] as const).map((k, i) => {
          const Icon = [LibraryBig, SlidersHorizontal, FileSearch, Lightbulb, FolderSync][i]
          return (
            <button key={k} aria-pressed={view === k} onClick={() => switchTo(k)}>
              <Icon size={16} />
              {k}
            </button>
          )
        })}
        {!separate && (
          <>
            <div className="spacer" />
            <button className="bare" onClick={() => modal(<ExportSelection />)}>
              <Upload size={15} />
              导出组合
            </button>
            <button
              className="bare"
              onClick={() =>
                tryRun(async () => {
                  const result = await call('matchPreset')
                  if (result) modal(<UseSelection result={result} />)
                })
              }
            >
              <Download size={15} />
              导入组合
            </button>
          </>
        )}
      </div>
      {view === '项目提炼' ? (
        <Suspense fallback={<p role="status">加载提炼工具…</p>}>
          <ExtractPanel projectId={nav.projectId} />
        </Suspense>
      ) : view === '方案库' ? (
        <Suspense fallback={<p role="status">加载方案库…</p>}>
          <DecisionPanel examples={nav.id === 'examples'} />
        </Suspense>
      ) : view === '团队同步' ? (
        <Suspense fallback={<p role="status">加载团队同步…</p>}>
          <TeamPanel />
        </Suspense>
      ) : (
        <>
          <div className="bank-filters">
            {!kit && (
              <label className="bank-search">
                <Search size={16} />
                <input
                  aria-label="搜索研发资产"
                  placeholder="名称、关键词或经验正文"
                  maxLength={120}
                  value={q}
                  onChange={(e) => search(e.target.value)}
                />
              </label>
            )}
            <select
              className="input"
              aria-label="资产岗位"
              value={kit ? current : role}
              onChange={(e) => pick(e.target.value as Role | 'all')}
            >
              {!kit && <option value="all">全部岗位</option>}
              <RoleOptions />
            </select>
            {!kit ? (
              <>
                <select
                  className="input"
                  aria-label="资产类型"
                  value={kind}
                  onChange={(e) => select(e.target.value as Kind | 'all')}
                >
                  <option value="all">全部类型</option>
                  {Object.entries(labels).map(([k, l]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
                </select>
                <select
                  className="input"
                  aria-label="资产状态"
                  value={active}
                  onChange={(e) => toggle(e.target.value)}
                >
                  <option value="all">全部状态</option>
                  <option value="enabled">已启用</option>
                  <option value="off">已停用</option>
                </select>
              </>
            ) : (
              <>
                <small>一个主工作流，可搭配多份资料</small>
                <div className="spacer" />
                <ClientButton initialRole={current} />
              </>
            )}
          </div>
          {kit ? (
            <KitEditor role={current} key={current} />
          ) : (
            <>
              <div className="bank-layout">
                <Section
                  title={pending ? '检索中…' : rows.length + ' 份资产'}
                  action={
                    <button
                      className="bare accent"
                      onClick={() => {
                        select(kind === 'practice' ? 'all' : 'practice')
                      }}
                    >
                      {kind === 'practice' ? '全部类型' : '只看经验与规范'}
                    </button>
                  }
                >
                  {!!skipped && (
                    <p role="alert" className="notice warn">
                      {skipped > 0
                        ? skipped + ' 份经验正文未核对，请检查版本或缩小资料量。'
                        : '正文检索失败，当前仅匹配摘要。'}
                    </p>
                  )}
                  {rows.slice(0, limit).map((r) => {
                    const Icon =
                      r.kind === 'practice'
                        ? BookOpen
                        : r.kind === 'workflow'
                          ? ClipboardList
                          : r.kind === 'mcp'
                            ? Network
                            : Boxes
                    return (
                      <button
                        className="bank-row"
                        key={r.id}
                        onClick={() => go({ screen: 'file', kind: r.kind, id: r.id })}
                      >
                        <span className={'tile bank-' + r.kind}>
                          <Icon size={18} />
                        </span>
                        <span className="bank-info">
                          <span>
                            <b>{r.name}</b> <small>{r.version}</small>
                          </span>
                          <small className="truncate">{r.description}</small>
                          <small>
                            {roleLabel(r.role)} · {labels[r.kind]} ·{' '}
                            {r.starter ? '起步模板' : r.builtin ? '内置' : '本机收录'}
                          </small>
                        </span>
                        <span className={'bank-state' + (r.enabled ? ' enabled' : '')}>
                          {r.enabled ? '已启用' : '已停用'}
                        </span>
                        <ChevronRight size={15} />
                      </button>
                    )
                  })}
                  {!rows.length && !pending && (
                    <Empty title="未找到对应资产" icon={BookOpen}>
                      <button
                        className="btn"
                        onClick={() => modal(<WritePractice initial={{ role: current }} />)}
                      >
                        <Plus size={15} />
                        写经验
                      </button>
                    </Empty>
                  )}
                  {rows.length > limit && (
                    <button className="btn" onClick={() => more(limit + 60)}>
                      显示更多
                    </button>
                  )}
                </Section>
                <div className="bank-side">
                  <section className="panel padded">
                    <h2>本机资料目录</h2>
                    <Path path={state.home} />
                    <Open target={{ kind: 'home' }} label="打开资料目录" />
                    <button
                      className="bare accent"
                      onClick={() => go({ screen: 'library', kind: 'practice' })}
                    >
                      经验与规范 <ArrowRight size={14} />
                    </button>
                    <button className="bare" onClick={() => go({ screen: 'knowledge' })}>
                      按项目查看知识 <ArrowRight size={14} />
                    </button>
                    <button className="bare" onClick={() => go({ screen: 'catalog' })}>
                      查看客户端发现的能力 <ArrowRight size={14} />
                    </button>
                  </section>
                  <section className="panel padded">
                    <h2>本地 AI 怎么用</h2>
                    <button className="bare accent" onClick={() => switchTo('岗位方案')}>
                      配置岗位方案 <ArrowRight size={14} />
                    </button>
                    {state.projects.length ? (
                      <ClientButton initialRole={current} />
                    ) : (
                      <button className="btn" onClick={() => go({ screen: 'projects' })}>
                        选择工程
                      </button>
                    )}
                    <button className="bare" onClick={() => modal(<GrantList />)}>
                      查看本机 AI 授权 <ArrowRight size={14} />
                    </button>
                    <details>
                      <summary>授权和分享范围</summary>
                      <small>
                        工程与岗位分别授权。外部 AI
                        只能通过服务查询获准内容。导出默认仅含组合清单，附带自定义文件需另行勾选。个人记忆和项目知识留在本机。
                      </small>
                    </details>
                  </section>
                </div>
              </div>
            </>
          )}
        </>
      )}
    </div>
  )
}
