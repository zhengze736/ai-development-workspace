import { useEffect, useRef, useState } from 'react'
import {
  BookOpen,
  ChevronRight,
  Copy,
  FileSearch,
  FolderSearch,
  Layers3,
  Lightbulb,
  Plus,
  RefreshCw,
  RotateCcw,
  Workflow,
} from 'lucide-react'
import { call, Empty, Path, stamp, useApp } from './ui'
import { Reply } from './conversation'
import { QuickCollect } from './organize'
import { WritePractice } from './asset-bank'
import { roleLabel, roles, type Role } from '../shared/workspace'
import { widgetId, type Resource } from '../shared/model'
import { mergeAssets, type Practice } from '../shared/assets'
import type { ExperienceCommands, LibraryScan, OriginLink, Suggestion } from '../shared/experience'

type Mode = ExperienceCommands['extract'][0]['mode']
const choices = {
  history: { title: '提炼经验', detail: '已验收任务、项目知识与说明文档', icon: FileSearch },
  components: { title: '发现组件', detail: 'Vue、React 的定义、属性和引用位置', icon: Layers3 },
  workflow: { title: '复盘工作流', detail: '根据检查失败和验收结果提出改进', icon: Workflow },
}

export function ExtractPanel({ projectId }: { projectId?: string }) {
  const { state, draft, modal, go, tryRun, toast } = useApp()
  const [id, pick] = useState(projectId || draft.projectId || state.projects[0]?.id || '')
  const [mode, choose] = useState<Mode>('history')
  const [data, set] = useState<LibraryScan>()
  const [busy, wait] = useState(false),
    [error, fail] = useState(''),
    [filter, search] = useState(''),
    [selected, select] = useState(''),
    [all, include] = useState(false)
  const current = useRef(0)
  useEffect(
    () => () => {
      current.current++
    },
    [],
  )
  const project = state.projects.find((p) => p.id === id)
  const rows = (data?.rows || []).filter(
    (r) =>
      (all || !r.skipped) &&
      [r.label, r.source, r.evidence, r.draft.tags, r.draft.content]
        .join(' ')
        .toLowerCase()
        .includes(filter.toLowerCase().trim()),
  )
  const item = rows.find((r) => r.key === selected) || rows[0]
  const scan = async (next: Mode) => {
    if (!project || busy) return
    const token = ++current.current
    choose(next)
    fail('')
    wait(true)
    select('')
    set(undefined)
    search('')
    include(false)
    try {
      const result = await call('extract', { projectId: id, mode: next })
      if (token === current.current) set(result)
    } catch (e) {
      if (token === current.current) fail((e as Error).message)
    } finally {
      if (token === current.current) wait(false)
    }
  }
  if (!state.projects.length)
    return (
      <section className="panel">
        <Empty icon={FolderSearch} title="先选择要提炼的本机工程">
          <button className="btn primary" onClick={() => go({ screen: 'projects' })}>
            管理项目
          </button>
        </Empty>
      </section>
    )
  function origin(r: Suggestion) {
    return { projectId: id, key: r.key, signature: r.signature }
  }
  async function skip(r: Suggestion) {
    wait(true)
    fail('')
    try {
      await call('dismissSuggestion', { ...origin(r), skip: !r.skipped })
      set(
        (old) =>
          old && {
            ...old,
            rows: old.rows.map((row) => (row.key === r.key ? { ...row, skipped: !r.skipped } : row)),
          },
      )
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  function review(r: Suggestion) {
    modal(<WritePractice initial={r.draft} origin={origin(r)} />)
  }
  return (
    <>
      <div className="exp-project">
        <select
          className="input"
          aria-label="提炼来源工程"
          value={id}
          disabled={busy}
          onChange={(e) => {
            pick(e.target.value)
            set(undefined)
            fail('')
            select('')
          }}
        >
          {state.projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        {project && <Path path={project.path} />}
      </div>
      <div className="exp-modes">
        {(Object.keys(choices) as Mode[]).map((k) => {
          const { title, detail, icon: Icon } = choices[k]
          return (
            <button
              key={k}
              disabled={busy || !project}
              aria-pressed={!!(busy || data) && mode === k}
              onClick={() => scan(k)}
            >
              <Icon size={18} />
              <span>
                <b>{title}</b>
                <small>{detail}</small>
              </span>
            </button>
          )
        })}
      </div>
      {error && (
        <p role="alert" className="notice warn">
          {error}
        </p>
      )}
      {busy && (
        <p className="panel padded" role="status">
          正在核对项目来源…
        </p>
      )}
      {!data && !busy && !error && (
        <section className="panel">
          <Empty
            icon={FolderSearch}
            title="选择上方操作，查看可复用的内容"
            detail="仅在本机读取所选工程。不会执行脚本、发送给模型或自动收录。"
          />
        </section>
      )}
      {data && !busy && (
        <>
          <div className="exp-tools">
            <input
              className="input"
              aria-label="搜索提炼结果"
              placeholder="搜索标题、属性或正文"
              value={filter}
              onChange={(e) => search(e.target.value)}
            />
            <small>
              {rows.length} 个候选 ·{' '}
              {mode === 'components' ? data.visited + ' 份源文件' : data.tasks + ' 个任务'} · {stamp(data.at)}
            </small>
            <label className="plan-choice">
              <input type="checkbox" checked={all} onChange={(e) => include(e.target.checked)} />
              显示已忽略
            </label>
            <button className="bare accent" onClick={() => scan(mode)}>
              <RefreshCw size={15} />
              重新提炼
            </button>
          </div>
          {data.warnings.map((w) => (
            <p key={w} className="notice warn">
              {w}
            </p>
          ))}
          {item ? (
            <section className="panel exp-grid">
              <div className="exp-list" aria-label="候选列表">
                {rows.map((r) => (
                  <button
                    className="exp-select"
                    key={r.key}
                    aria-pressed={item.key === r.key}
                    onClick={() => select(r.key)}
                  >
                    <span>
                      <small>
                        {r.source}
                        {r.savedId ? ' · 已收录' : r.skipped ? ' · 已忽略' : ''}
                      </small>
                      <b>{r.label}</b>
                      <small>{r.evidence}</small>
                    </span>
                    <ChevronRight size={16} />
                  </button>
                ))}
              </div>
              <div className="exp-reading" tabIndex={0} aria-label="预览候选内容">
                <div className="exp-title">
                  <div>
                    <small>
                      {item.source} · {roleLabel(item.draft.role)}
                    </small>
                    <h2>{item.label}</h2>
                  </div>
                  {item.savedId ? (
                    <button
                      className="btn"
                      onClick={() => go({ screen: 'file', kind: 'practice', id: item.savedId })}
                    >
                      查看已收录版本
                    </button>
                  ) : (
                    <div className="actions wrap">
                      <button className="bare" onClick={() => skip(item)}>
                        {item.skipped ? '恢复候选' : '忽略'}
                      </button>
                      <button className="btn" onClick={() => review(item)}>
                        整理收录
                      </button>
                      <button
                        className="btn primary"
                        onClick={() =>
                          modal(
                            <QuickCollect
                              origin={origin(item)}
                              source={item.draft}
                              text={[item.draft.name, item.draft.content, item.draft.criteria]
                                .filter(Boolean)
                                .join('\n')}
                            />,
                          )
                        }
                      >
                        AI 整理
                      </button>
                    </div>
                  )}
                </div>
                <small>{item.evidence}</small>
                {item.sample && (
                  <>
                    <div className="exp-tools">
                      <b>调用示例</b>
                      <div className="spacer" />
                      <button
                        className="bare accent"
                        onClick={() =>
                          tryRun(
                            () => call('copy', item.sample!.code),
                            () => toast('已复制静态示例'),
                          )
                        }
                      >
                        <Copy size={15} />
                        复制示例
                      </button>
                    </div>
                    <small>根据代码结构推导，values 为示例数据占位。请对照工程核实类型和实际运行效果。</small>
                    <pre tabIndex={0}>{item.sample.code}</pre>
                    <p>属性 · {item.sample.props.join('、') || '需核对源码'}</p>
                    <div>
                      <b>实际引用</b>
                      {item.sample.uses.length ? (
                        item.sample.uses.map((s, i) => (
                          <p key={i}>
                            {s.file} · 第 {s.line} 行
                          </p>
                        ))
                      ) : (
                        <p>未发现可直接定位的调用。</p>
                      )}
                    </div>
                  </>
                )}
                {!item.sample && <div className="exp-snippet">{item.draft.content}</div>}
                {item.draft.criteria && (
                  <div>
                    <b>验收建议</b>
                    <p className="exp-snippet">{item.draft.criteria}</p>
                  </div>
                )}
                {!!item.taskIds?.length && (
                  <details>
                    <summary>关联任务 · {item.taskIds.length}</summary>
                    {item.taskIds.map((key) => (
                      <button
                        className="bare accent"
                        key={key}
                        onClick={() => go({ screen: 'task', id: key })}
                      >
                        {state.tasks.find((t) => t.id === key)?.title || '查看任务'}
                      </button>
                    ))}
                  </details>
                )}
              </div>
            </section>
          ) : (
            <section className="panel">
              <Empty
                icon={FileSearch}
                title="未找到符合条件的候选"
                detail={
                  filter
                    ? '请更换关键词。'
                    : mode === 'components'
                      ? '当前支持本地 Vue 单文件和 React JSX、TSX 组件。'
                      : mode === 'history'
                        ? '可从已验收任务、已启用项目知识和常见 Markdown 文档提炼。'
                        : '只统计有主工作流和可复核记录的工作台开发任务。'
                }
              />
            </section>
          )}
        </>
      )}
    </>
  )
}
function BuiltinExample() {
  const { state, tryRun, toast } = useApp()
  const r = state.resources.find((r) => r.id === widgetId && r.builtin)
  const [name, pick] = useState('Overview.vue'),
    [script, load] = useState(''),
    [open, show] = useState(false)
  useEffect(() => {
    if (!open || !r) return
    let live = true
    load('')
    void call('read', { id: r.id, path: 'examples/' + name })
      .then((s) => {
        if (live) load(s)
      })
      .catch(() => {
        if (live) load('示例暂时不可用，请在组件库详情核对版本。')
      })
    return () => {
      live = false
    }
  }, [name, r?.id, open])
  if (!r || !r.enabled) return null
  return (
    <details className="panel padded builtin-examples" onToggle={(e) => show(e.currentTarget.open)}>
      <summary>公共可视化组件库 · 随包示例</summary>
      {open && (
        <>
          <div className="exp-tools">
            {['Overview.vue', 'Overview.tsx'].map((n) => (
              <button className="btn" key={n} aria-pressed={name === n} onClick={() => pick(n)}>
                {n}
              </button>
            ))}
            <div className="spacer" />
            <button
              className="bare accent"
              disabled={!script || script.startsWith('示例暂时')}
              onClick={() =>
                tryRun(
                  () => call('copy', script),
                  () => toast('已复制示例代码'),
                )
              }
            >
              复制代码
            </button>
          </div>
          <pre tabIndex={0}>{script || '正在读取…'}</pre>
        </>
      )}
    </details>
  )
}
export function DecisionPanel({ examples = false }: { examples?: boolean }) {
  const { state, modal, go, draft, updateDraft, toast } = useApp()
  const [filter, search] = useState(''),
    [selected, select] = useState(''),
    [kind, choose] = useState<string>(examples ? '组件用法' : '全部'),
    [role, pick] = useState<Role | 'all'>('all')
  const [text, read] = useState<Practice>(),
    [issue, fail] = useState(''),
    [bodyHits, hits] = useState<string[]>([])
  const versionKey = state.resources.map((r) => r.id).join(',')
  useEffect(() => {
    let live = true
    hits([])
    if (!filter.trim()) return
    const timer = setTimeout(() => {
      void call('findPractice', filter)
        .then((v) => {
          if (live) hits(v.ids)
        })
        .catch((e) => {
          if (live) fail(e.message)
        })
    }, 220)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [filter, versionKey])
  const list = state.resources.filter(
    (r) =>
      r.kind === 'practice' &&
      (role === 'all' || r.role === role) &&
      (kind === '全部' ||
        r.practiceKind === kind ||
        (!r.practiceKind && r.description.startsWith(kind + ' · '))) &&
      (bodyHits.includes(r.id) ||
        (r.name + r.description).toLowerCase().includes(filter.trim().toLowerCase())),
  )
  const item = list.find((r) => r.id === selected) || list[0]
  useEffect(() => {
    let live = true
    read(undefined)
    fail('')
    if (item)
      void call('readPractice', item.id)
        .then((v) => {
          if (live) read(v)
        })
        .catch((e) => {
          if (live) fail(e.message)
        })
    return () => {
      live = false
    }
  }, [item?.id])
  const flow = state.resources.find((r) => r.kind === 'workflow' && r.digest === item?.workflowDigest)
  function use(item: Resource) {
    if (item.workflowDigest && (!flow || !flow.enabled))
      return toast('请先启用该改进对应的工作流版本。', true)
    if (
      flow &&
      draft.resourceIds.some((id) =>
        state.resources.some((r) => r.id === id && r.kind === 'workflow' && id !== flow.id),
      )
    )
      return toast('请先在草稿中切换到对应的主流程。', true)
    const ids = mergeAssets(state.resources, draft.resourceIds, [...(flow ? [flow.id] : []), item.id])
    if (ids.length > 16) return toast('请先减少当前草稿中的资料。', true)
    updateDraft({ ...draft, plain: undefined, resourceIds: ids })
    go({ screen: 'home', focus: true })
  }
  return (
    <>
      <div className="exp-tools">
        <input
          className="input"
          aria-label="搜索方案"
          placeholder="搜索技术决策、示例、规则"
          value={filter}
          onChange={(e) => search(e.target.value)}
          maxLength={120}
        />
        <select className="input" value={kind} aria-label="方案类别" onChange={(e) => choose(e.target.value)}>
          {['全部', '技术方案', '组件用法', '工作流改进', '业务经验', '技术规范', '验收规则', '协作约定'].map(
            (k) => (
              <option value={k} key={k}>
                {k === '全部' ? '全部分类' : k}
              </option>
            ),
          )}
        </select>
        <select
          className="input"
          value={role}
          aria-label="方案岗位"
          onChange={(e) => pick(e.target.value as Role | 'all')}
        >
          <option value="all">全部岗位</option>
          {Object.entries(roles).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        <div className="spacer" />
        <button
          className="btn primary"
          onClick={() =>
            modal(
              <WritePractice
                initial={{ category: '技术方案', role: role === 'all' ? state.options.role : role }}
              />,
            )
          }
        >
          <Plus size={16} />
          新增技术方案
        </button>
      </div>
      {kind === '组件用法' && <BuiltinExample />}
      {!item ? (
        <section className="panel">
          <Empty
            icon={Lightbulb}
            title="暂无匹配方案"
            detail="可以直接写一份技术决策，或从已登记的项目中提炼。"
          >
            <button className="btn" onClick={() => go({ screen: 'assets', id: 'extract' })}>
              从项目提炼
            </button>
          </Empty>
        </section>
      ) : (
        <section className="panel exp-grid">
          <div className="exp-list">
            {list.map((r) => (
              <button
                key={r.id}
                className="exp-select"
                aria-pressed={item.id === r.id}
                onClick={() => select(r.id)}
              >
                <span>
                  <small>
                    {r.practiceKind || r.description.split(' · ')[0]} · {roleLabel(r.role)}
                  </small>
                  <b>{r.name}</b>
                  <small>
                    {r.version} · {r.enabled ? '已启用' : '待启用'}
                  </small>
                </span>
                <ChevronRight size={15} />
              </button>
            ))}
          </div>
          <div className="exp-reading" tabIndex={0} aria-label="方案正文">
            <div className="exp-title">
              <span>
                <BookOpen size={16} /> {roleLabel(item.role)} · {item.version}
              </span>
              <div className="actions wrap">
                <button className="btn" onClick={() => go({ screen: 'file', id: item.id, kind: 'practice' })}>
                  版本与使用记录
                </button>
                <button
                  className="btn primary"
                  disabled={!text || !!issue || draft.ticketId !== undefined}
                  onClick={() =>
                    item.enabled ? use(item) : go({ screen: 'file', id: item.id, kind: 'practice' })
                  }
                >
                  {item.enabled ? '加入当前草稿' : '核对并启用'}
                </button>
              </div>
            </div>
            {issue ? (
              <p className="notice warn">{issue}</p>
            ) : !text ? (
              <p role="status">正在核对内容…</p>
            ) : (
              <>
                <h2>{text.name}</h2>
                <small>
                  {text.category} · {text.tags}
                </small>
                {text.workflowDigest && (
                  <p>适用工作流 · {flow ? flow.name + ' ' + flow.version : '本机未找到对应版本'}</p>
                )}
                {text.context && (
                  <>
                    <h3>问题与适用范围</h3>
                    <p className="exp-snippet">{text.context}</p>
                  </>
                )}
                {text.tradeoffs && (
                  <>
                    <h3>选型依据与限制</h3>
                    <p className="exp-snippet">{text.tradeoffs}</p>
                  </>
                )}
                <Reply text={text.content} />
                {text.criteria && (
                  <>
                    <h3>验收要点</h3>
                    <p className="exp-snippet">{text.criteria}</p>
                  </>
                )}
              </>
            )}
          </div>
        </section>
      )}
    </>
  )
}

export function OriginInfo({ asset }: { asset: Resource }) {
  const { state, go } = useApp()
  const [link, save] = useState<OriginLink | null>(null)
  useEffect(() => {
    let live = true
    void call('assetOrigin', asset.id)
      .then((data) => {
        if (live) save(data)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [asset.id])
  const p = state.projects.find((x) => x.id === link?.projectId)
  const linked = state.resources.filter((r) => r.workflowDigest === asset.digest)
  if (asset.kind === 'workflow')
    return (
      <div className="exp-tools">
        <Workflow size={16} />
        <button className="bare accent" onClick={() => go({ screen: 'assets', id: 'flow' })}>
          复盘工作流
        </button>
        {linked.map((r) => (
          <button
            className="bare"
            key={r.id}
            onClick={() => go({ screen: 'file', kind: 'practice', id: r.id })}
          >
            {r.name} · {r.version}
          </button>
        ))}
      </div>
    )
  if (!link) return null
  return (
    <div className="exp-tools">
      <small>
        {link.source} · {p?.name || '原工程已移除'} · {link.label}
      </small>
      {p && (
        <button
          className="bare accent"
          onClick={() => go({ screen: 'assets', id: 'extract', projectId: p.id })}
        >
          <RotateCcw size={14} />
          回到来源工程
        </button>
      )}
    </div>
  )
}
