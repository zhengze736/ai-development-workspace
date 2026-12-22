import { useState, useRef, useEffect } from 'react'
import { ArrowRight, Check, FilePlus2, FolderOpen, LoaderCircle, Sparkles, X } from 'lucide-react'
import { call, useApp, Dialog } from './ui'
import { providers, roles, type Role } from '../shared/workspace'
import { labels, type Resource, type Kind, type Task } from '../shared/model'
import { mergeAssets, kitIds, practiceKinds, type Practice } from '../shared/assets'
import { nextVersion, suggestedTags, type OriginRef } from '../shared/experience'
import {
  similarAssets,
  brains,
  reviewSource,
  type Brain,
  type LessonMode,
  type Material,
  type Lesson,
} from '../shared/organize'

export function BrainPicker({
  value,
  onChange,
  disabled = false,
}: {
  value: Brain
  onChange: (v: Brain) => void
  disabled?: boolean
}) {
  const { state } = useApp()
  return (
    <select
      className="input"
      aria-label="整理模型"
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value as Brain)}
    >
      {brains.map((p) => (
        <option key={p} value={p}>
          {providers[p]}
          {!state.connections[p].ready ? ' · 未验证' : ''}
        </option>
      ))}
    </select>
  )
}
export function AcceptedOption({
  task,
  value,
  change,
}: {
  task: Task
  value: LessonMode | null
  change: (v: LessonMode | null) => void
}) {
  const { state } = useApp()
  const previous = state.collector?.policies.find((p) => p.projectId === task.project.id)?.provider
  const fallback = previous || brains.find((x) => x === task.input.provider) || 'codex'
  return (
    <div className="collect-option">
      <label className="plan-choice">
        <input
          type="checkbox"
          checked={!!value}
          onChange={(e) => change(e.target.checked ? fallback : null)}
        />
        本项目验收后自动整理经验
      </label>
      {value && (
        <>
          <select
            className="input"
            aria-label="整理模型"
            value={value}
            onChange={(e) => change(e.target.value as LessonMode)}
          >
            {brains.map((p) => (
              <option key={p} value={p}>
                {providers[p]}
              </option>
            ))}
            <option value="offline">只在本机提炼 · 不调用模型</option>
          </select>
          <small>
            {value === 'offline'
              ? '从验收记录生成本机草稿，确认后才加入研发资产。'
              : '只把标题、验收说明、条件和通过的检查名称交给所选模型。失败时尝试本机提炼，结果待确认。'}{' '}
            可在研发资产库关闭。
          </small>
        </>
      )}
    </div>
  )
}
function taskText(t: Task) {
  return reviewSource(
    t.title,
    t.verdict?.note || '',
    t.input.acceptance,
    t.attempts
      .at(-1)
      ?.checks.filter((c) => c.status === 'pass')
      .map((c) => c.name) || [],
  )
}
type Props = {
  text?: string
  source?: Practice
  origin?: OriginRef
  initialRole?: Role
  lesson?: Lesson
  task?: Task
  file?: Material
}
export function QuickCollect({ text = '', source, initialRole, origin, lesson, task, file }: Props) {
  const { state, draft, updateDraft, refresh, modal, go, toast } = useApp()
  const [material, pick] = useState<Material | undefined>(file)
  const [input, write] = useState(file?.text ?? (task ? taskText(task) : text))
  const [guide, show] = useState<Practice | undefined>(lesson?.draft)
  const [merging, merge] = useState<Resource>()
  const [kind, setKind] = useState<Kind | undefined>(file?.kind)
  const [role, pickRole] = useState<Role>(
    initialRole || source?.role || task?.input.role || draft.role || state.options.role,
  )
  const [engine, choose] = useState<Brain>(
    (lesson?.provider !== 'offline' && lesson?.provider) ||
      brains.find((x) => x === state.options.provider) ||
      'codex',
  )
  const [error, fail] = useState(''),
    [working, wait] = useState(''),
    [remember, pin] = useState(false)
  const job = useRef('')
  const [stored, saveId] = useState<Resource>()
  const duplicate = state.resources.find((r) => r.id === material?.duplicate)
  const editing = !!guide
  const similar = guide && !material?.token ? similarAssets(guide, state.resources) : []
  const formatted = !!material?.token
  const exact =
    guide &&
    state.resources.find(
      (r) =>
        r.name.toLowerCase() === guide.name.trim().toLowerCase() &&
        r.kind === (kind || 'practice') &&
        r.version.toLowerCase() === guide.version.trim().toLowerCase(),
    )
  const replaced =
    !exact &&
    guide &&
    state.resources.find(
      (r) =>
        r.name.toLowerCase() === guide.name.trim().toLowerCase() &&
        r.kind === (kind || 'practice') &&
        r.enabled,
    )
  const close = () => {
    if (!working) modal(null)
  }
  const stop = () => {
    if (job.current) void call('cancelMaterial', job.current)
  }
  useEffect(
    () => () => {
      if (job.current) void call('cancelMaterial', job.current)
    },
    [],
  )
  function patch(values: Partial<Practice>) {
    if (guide) {
      show({ ...guide, ...values })
      fail('')
    }
  }
  async function load(folder: boolean, dropped?: File) {
    wait('读取中')
    fail('')
    try {
      const data = dropped
        ? await window.workspace.dropMaterial(dropped)
        : await call('pickMaterial', { folder })
      if (!data) return
      pick(data)
      write(data.text)
      setKind(data.kind)
      merge(undefined)
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait('')
    }
  }
  async function analyze() {
    const id = crypto.randomUUID()
    job.current = id
    wait('AI 正在整理')
    fail('')
    try {
      const result = await call('analyzeMaterial', {
        text: input,
        provider: engine,
        role,
        kind,
        requestId: id,
      })
      if (job.current !== id) return
      const draft: Practice = {
        ...result,
        ...(source?.workflowDigest
          ? { category: '工作流改进' as const, workflowDigest: source.workflowDigest, role: source.role }
          : {}),
        ...(source?.category === '组件用法'
          ? { category: '组件用法' as const, content: result.content + '\n\n' + source.content }
          : {}),
        ...(merging
          ? {
              name: merging.name,
              version: nextVersion(merging.version) || '1.0.1',
              role: merging.role || role,
            }
          : {}),
        ...(formatted ? { category: '技术规范' as const, version: material.version || '1.0.0' } : {}),
      }
      show(draft)
    } catch (e) {
      fail((e as Error).message)
    } finally {
      job.current = ''
      wait('')
    }
  }
  function manual() {
    const name = (material?.title || source?.name || input.split('\n')[0] || '')
      .replace(/[\\/:*?"<>|]/g, '')
      .trim()
      .slice(0, 45)
    show({
      ...source,
      name: merging?.name || name,
      version: merging ? nextVersion(merging.version) || '1.0.1' : source?.version || '1.0.0',
      role,
      category: source?.category || '业务经验',
      tags: source?.tags || suggestedTags(input) || '通用',
      content: input,
      criteria: source?.criteria || '',
    })
    fail('')
  }
  async function combine(r: Resource) {
    wait('读取已有版本')
    fail('')
    try {
      const old = await call('readPractice', r.id)
      const body = [old, guide!]
        .map((v, i) =>
          [
            (i ? '新资料' : '已有版本') + ' · ' + v.name,
            v.tags,
            v.context,
            v.tradeoffs,
            v.content,
            v.criteria,
          ]
            .filter(Boolean)
            .join('\n'),
        )
        .join('\n\n')
      if (body.length > 12000) throw Error('两份资料合计超过 12000 字，请先精简。')
      write(body)
      merge(r)
      show(undefined)
      pickRole(old.role)
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait('')
    }
  }
  function use(item: Resource) {
    const wf = item.workflowDigest
      ? state.resources.find((v) => v.kind === 'workflow' && v.enabled && v.digest === item.workflowDigest)
      : undefined
    const pool = [
      ...state.resources.filter((r) => r.id !== item.id && !(r.name === item.name && r.kind === item.kind)),
      item,
    ]
    const selected = (
      draft.role === item.role || item.role === 'common'
        ? draft.resourceIds
        : kitIds(state, item.role || role)
    ).filter((id) => pool.some((r) => r.id === id && r.enabled))
    const ids = mergeAssets(pool, selected, [...(wf ? [wf.id] : []), item.id])
    if (ids.length > 16 || draft.ticketId || (!!item.workflowDigest && !wf)) {
      toast('已保存。请在资料详情核对岗位或工作流后选用。')
      return go({ screen: 'file', kind: item.kind, id: item.id })
    }
    updateDraft({
      ...draft,
      plain: undefined,
      role: item.role === 'common' ? draft.role : item.role || draft.role,
      resourceIds: ids,
    })
    go({ screen: 'home', focus: true })
    toast('已启用并带入任务草稿，尚未发送给开发客户端。')
  }
  async function finish(activate: boolean) {
    if (!guide || working) return
    wait('保存中')
    fail('')
    try {
      if (lesson && !stored) await call('taskLesson', lesson.taskId)
      let r = stored
      if (!r) {
        r = formatted
          ? await call('importMaterial', { token: material.token!, kind: kind!, draft: guide })
          : origin
            ? await call('acceptSuggestion', { origin, draft: guide })
            : await call('newPractice', guide)
        saveId(r)
      }
      if (lesson) await call('dismissLesson', lesson.taskId)
      if (activate) {
        if (!r.enabled) await call('resource', { id: r.id, action: 'enable' })
        r = { ...r, enabled: true }
        saveId(r)
        if (remember) {
          const local = await call('state')
          const prefs = kitIds(local, guide.role)
          const workflow = local.resources.find(
            (w) => w.kind === 'workflow' && w.digest === guide.workflowDigest && w.enabled,
          )
          const ids = mergeAssets(local.resources, prefs, [...(workflow ? [workflow.id] : []), r.id])
          await call('roleKit', { role: guide.role, resourceIds: ids })
        }
      }
      await refresh()
      if (activate) use(r)
      else go({ screen: 'file', kind: r.kind, id: r.id })
    } catch (e) {
      fail((e as Error).message)
      await refresh()
    } finally {
      wait('')
    }
  }
  const inactive =
    !!working ||
    !guide ||
    (!stored && !!exact) ||
    (!!guide &&
      (!guide.tags.trim() ||
        !guide.name.trim() ||
        !guide.content.trim() ||
        !guide.version.trim() ||
        (guide.category === '技术方案' && (!guide.context?.trim() || !guide.tradeoffs?.trim()))))
  return (
    <Dialog
      title={editing ? '确认整理结果' : merging ? '核对合并内容' : 'AI 收录'}
      wide
      onClose={close}
      footer={
        <>
          {working ? (
            <>
              <LoaderCircle className="spin" size={16} />
              <span role="status">{working}…</span>
              {job.current && (
                <button className="btn" onClick={stop}>
                  取消整理
                </button>
              )}
            </>
          ) : guide ? (
            <>
              <button
                className="bare"
                disabled={!!stored}
                onClick={() => {
                  show(undefined)
                  fail('')
                }}
              >
                返回原文
              </button>
              <span className="spacer" />
              <button className="btn" disabled={inactive} onClick={() => finish(false)}>
                {stored ? '查看资料' : '仅保存'}
              </button>
              <button className="btn primary" disabled={inactive} onClick={() => finish(true)}>
                <Check size={15} />
                {replaced && !stored ? '启用新版并使用' : '保存并使用'}
              </button>
            </>
          ) : duplicate ? (
            <button
              className="btn primary"
              onClick={() => go({ screen: 'file', kind: duplicate.kind, id: duplicate.id })}
            >
              查看已有资料
            </button>
          ) : (
            <>
              <button className="bare" disabled={!input.trim()} onClick={manual}>
                手动整理
              </button>
              <div className="spacer" />
              <BrainPicker value={engine} onChange={choose} />
              <button
                className="btn primary"
                disabled={!input.trim() || input.length > 12000}
                onClick={analyze}
              >
                <Sparkles size={16} />
                {merging ? 'AI 合并为新版本' : 'AI 整理'}
              </button>
            </>
          )}
        </>
      }
    >
      {!guide ? (
        <>
          {!origin && !task && !merging && (
            <div className="actions wrap">
              <button className="btn" disabled={!!working} onClick={() => load(false)}>
                <FilePlus2 size={15} />
                文件或 ZIP
              </button>
              <button className="btn" disabled={!!working} onClick={() => load(true)}>
                <FolderOpen size={15} />
                资料文件夹
              </button>
              {material && (
                <button
                  disabled={!!working}
                  className="bare"
                  onClick={() => {
                    pick(undefined)
                    write('')
                    setKind(undefined)
                  }}
                >
                  <X size={15} />
                  清空
                </button>
              )}
            </div>
          )}
          {material && (
            <div className="collect-file">
              <span>
                <b>{material.title}</b>
                <small>
                  {formatted ? material.count + ' 个文件 · ' + (material.entry || '需填写用途') : '文本资料'}
                </small>
              </span>
              {formatted && (
                <select
                  aria-label="导入资产类型"
                  className="input"
                  value={kind}
                  onChange={(e) => setKind(e.target.value as Kind)}
                  disabled={!!working}
                >
                  {Object.entries(labels)
                    .filter(([k]) => k !== 'practice')
                    .map(([k, n]) => (
                      <option key={k} value={k}>
                        {n}
                      </option>
                    ))}
                </select>
              )}
            </div>
          )}
          {duplicate ? (
            <p className="note">
              相同文件已收录为 {duplicate.name} · {duplicate.version}，无需重复导入。
            </p>
          ) : (
            <>
              <label>
                待整理内容
                <textarea
                  onDragOver={(e) => {
                    if (e.dataTransfer.types.includes('Files')) e.preventDefault()
                  }}
                  onDrop={(e) => {
                    if (!e.dataTransfer.files.length) return
                    e.preventDefault()
                    if (origin || task || merging || working) return
                    if (e.dataTransfer.files.length !== 1) {
                      fail('一次请拖入一份资料。')
                      return
                    }
                    void load(false, e.dataTransfer.files[0])
                  }}
                  className="input"
                  rows={8}
                  maxLength={12000}
                  disabled={!!working}
                  value={input}
                  onChange={(e) => write(e.target.value)}
                  placeholder="直接说说这次解决了什么问题，或拖入 Word、Markdown、文本、文件夹或 ZIP。"
                />
              </label>
              {material?.limited && (
                <small className="scope-warning">内容较长，仅使用上方可见部分。请先核对关键段落。</small>
              )}
              {formatted && <small>资料包保留原文件，另附 ADW-使用说明.md。只有上方的文字用于整理。</small>}
              <small>
                点击后把上方内容交给 {providers[engine]}
                。请先去掉敏感信息。模型只提出建议，保存和共享由你决定。
              </small>
            </>
          )}
        </>
      ) : (
        <>
          <div className="collect-file compact-guide">
            <label>
              资料名称
              <input
                className="input"
                disabled={!!stored}
                maxLength={54}
                value={guide.name}
                onChange={(e) => patch({ name: e.target.value })}
              />
            </label>
            <label>
              适用岗位
              <select
                className="input"
                disabled={!!stored}
                value={guide.role}
                onChange={(e) => patch({ role: e.target.value as Role })}
              >
                {Object.entries(roles).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <details className="collect-advanced" open={!!exact || !!merging}>
            <summary>
              {formatted && kind ? labels[kind] : guide.category} · {guide.version} · {guide.tags} ·{' '}
              <span>调整</span>
            </summary>
            <div className="bank-fields split">
              <label>
                资料版本
                <input
                  className="input"
                  maxLength={28}
                  disabled={!!stored}
                  value={guide.version}
                  onChange={(e) => patch({ version: e.target.value })}
                />
              </label>

              {!formatted && !source?.workflowDigest && (
                <label>
                  知识分类
                  <select
                    className="input"
                    disabled={!!stored}
                    value={guide.category}
                    onChange={(e) => patch({ category: e.target.value as Practice['category'] })}
                  >
                    {practiceKinds
                      .filter((x) => x !== '工作流改进')
                      .map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                  </select>
                </label>
              )}
            </div>
            <label>
              推荐关键词
              <input
                disabled={!!stored}
                className="input"
                value={guide.tags}
                maxLength={120}
                onChange={(e) => patch({ tags: e.target.value })}
              />
            </label>
          </details>
          {guide.category === '技术方案' && (
            <div className="bank-fields split">
              <label>
                适用范围
                <textarea
                  disabled={!!stored}
                  className="input"
                  value={guide.context || ''}
                  onChange={(e) => patch({ context: e.target.value })}
                />
              </label>
              <label>
                选型依据
                <textarea
                  disabled={!!stored}
                  className="input"
                  value={guide.tradeoffs || ''}
                  onChange={(e) => patch({ tradeoffs: e.target.value })}
                />
              </label>
            </div>
          )}
          <label>
            实际用法
            <textarea
              className="input"
              rows={4}
              maxLength={12000}
              disabled={!!stored}
              value={guide.content}
              onChange={(e) => patch({ content: e.target.value })}
            />
          </label>
          <label>
            怎么验收
            <textarea
              className="input"
              rows={3}
              maxLength={3000}
              disabled={!!stored}
              value={guide.criteria}
              onChange={(e) => patch({ criteria: e.target.value })}
            />
          </label>
          {exact && !stored && (
            <p className="notice warn">这个名称和版本已存在，请调整版本号或查看相似资料。</p>
          )}
          {!!similar.length && !merging && !stored && (
            <div className="similar-cards">
              <b>已有相似资料</b>
              {similar.map(({ r }) => (
                <div className="exp-title" key={r.id}>
                  <span>
                    {r.name} · {r.version}
                  </span>
                  <button className="bare accent" onClick={() => combine(r)}>
                    合并为新版本 <ArrowRight size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
          {replaced && !stored && (
            <p className="notice warn">
              启用后会停用同名的 {replaced.version}，原文件保留。请核对原岗位方案与授权。
            </p>
          )}
          <label className="plan-choice">
            <input type="checkbox" checked={remember} onChange={(e) => pin(e.target.checked)} />
            使用时同时加入{roles[guide.role]}岗位常用资料
          </label>
          <small>保存并使用会启用本版本，放进当前任务草稿。外部 AI 授权和团队共享保持原样。</small>
        </>
      )}
      {error && (
        <p className="notice warn" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  )
}

export function Inbox() {
  const { state, go, modal, tryRun, refresh } = useApp()
  const pending = state.collector?.inbox || [],
    policies = state.collector?.policies || []
  if (!pending.length && !policies.length) return null
  return (
    <details className="panel padded experience-inbox" open={pending.length > 0}>
      <summary>
        <Sparkles size={16} /> 经验整理 · {pending.length} 条记录 · {policies.length} 个项目已开启
      </summary>
      {pending.map((i) => {
        const task = state.tasks.find((t) => t.id === i.taskId)
        return (
          <div className="exp-title" key={i.taskId}>
            <span>
              {task?.title} ·{' '}
              {i.provider === 'offline'
                ? '本机提炼'
                : i.offline
                  ? 'AI 未完成 · 本机草稿'
                  : providers[i.provider]}
              {i.copies ? ' · ' + i.copies + ' 条相同经验，一起处理' : ''}
            </span>
            <div className="actions">
              <button
                className="bare accent"
                disabled={i.state === 'working'}
                onClick={() =>
                  tryRun(async () => {
                    const result = await call('taskLesson', i.taskId)
                    const t = await call('task', i.taskId)
                    modal(<QuickCollect lesson={result} task={t} />)
                  })
                }
              >
                {i.state === 'working' ? '整理中…' : i.state === 'pending' ? '确认使用' : '重新整理'}
              </button>
              <button
                className="bare"
                onClick={() =>
                  tryRun(async () => {
                    await call('dismissLesson', i.taskId)
                    await refresh()
                  })
                }
              >
                {i.state === 'working' ? '取消' : '忽略'}
              </button>
            </div>
          </div>
        )
      })}
      {policies.map((p) => (
        <div className="exp-title" key={p.projectId}>
          <button className="bare" onClick={() => go({ screen: 'project', id: p.projectId })}>
            {state.projects.find((t) => t.id === p.projectId)?.name} ·{' '}
            {p.provider === 'offline' ? '本机提炼' : providers[p.provider]}
          </button>
          <button
            className="bare"
            onClick={() =>
              tryRun(async () => {
                await call('autoLesson', { projectId: p.projectId, provider: null })
                await refresh()
              })
            }
          >
            关闭自动整理
          </button>
        </div>
      ))}
    </details>
  )
}
