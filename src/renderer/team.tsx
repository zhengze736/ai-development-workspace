import { useEffect, useState } from 'react'
import {
  BookOpen,
  FilePlus2,
  FolderOpen,
  Plus,
  RefreshCw,
  ArrowRight,
  Box,
  Globe,
  Pause,
  ClipboardCheck,
  FileText,
  RotateCcw,
  CheckCircle2,
} from 'lucide-react'
import {
  categories,
  defaultResources,
  roleLabel,
  type TicketInput,
  type Knowledge,
  type Role,
  type Ticket,
  type PublishInput,
  type Release,
} from '../shared/workspace'
import { active, type Script, type Project } from '../shared/model'
import {
  Title,
  Dialog,
  Empty,
  Section,
  Open,
  Path,
  useApp,
  call,
  StatusTag,
  TaskClient,
  taskClientName,
  CheckBox,
  stamp,
} from './ui'
import { RestoreTask } from './task-actions'
import { AddProjectButton, draftFor, RoleOptions } from './settings'

function useProject() {
  const { state, nav } = useApp()
  const [id, set] = useState(state.projects.find((p) => p.id === nav.id)?.id || state.projects[0]?.id || '')
  const project = state.projects.find((p) => p.id === id)
  const select = project ? (
    <label className="project-select">
      当前项目
      <select aria-label="当前项目" className="input" value={id} onChange={(e) => set(e.target.value)}>
        {state.projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name} · {p.path}
          </option>
        ))}
      </select>
    </label>
  ) : (
    <div className="panel">
      <Empty icon={FolderOpen} title="先创建或添加一个项目">
        <AddProjectButton />
      </Empty>
    </div>
  )
  return { project, id, select }
}
function EditNote({ id, note }: { id: string; note?: Knowledge }) {
  const { refresh, modal } = useApp()
  const [title, rename] = useState(note?.title || ''),
    [body, write] = useState(note?.body || ''),
    [category, set] = useState<Knowledge['category']>(note?.category || 'domain')
  const [error, fail] = useState(''),
    [busy, work] = useState(false)
  async function submit() {
    work(true)
    try {
      await call('note', { projectId: id, id: note?.id, rev: note?.rev, title, body, category })
      await refresh()
      modal(null)
    } catch (e) {
      work(false)
      fail((e as Error).message)
    }
  }
  return (
    <Dialog
      title={note ? '修订项目知识' : '新增项目知识'}
      onClose={() => modal(null)}
      footer={
        <>
          <button className="btn" onClick={() => modal(null)}>
            取消
          </button>
          <button disabled={busy || !title.trim() || !body.trim()} className="btn primary" onClick={submit}>
            {note ? '保存新版' : '保存条目'}
          </button>
        </>
      }
    >
      <label>
        知识分类
        <select
          className="input"
          value={category}
          onChange={(e) => set(e.target.value as Knowledge['category'])}
        >
          {Object.entries(categories).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
      <label>
        标题
        <input
          className="input"
          value={title}
          maxLength={80}
          onChange={(e) => rename(e.target.value)}
          placeholder="例如 设备编号规则"
        />
      </label>
      <label>
        正文
        <textarea
          rows={7}
          className="input"
          value={body}
          maxLength={10000}
          onChange={(e) => write(e.target.value)}
          placeholder="写明适用范围、依据、字段含义以及验收要求。"
        />
      </label>
      <small>在新任务中选择后才会发给 AI。每次修订保留旧版。请勿填写密码或客户敏感数据。</small>
      {error && (
        <div className="notice warn" role="alert">
          {error}
        </div>
      )}
    </Dialog>
  )
}
import { WritePractice } from './asset-bank'
export function KnowledgePage() {
  const { state, tryRun, modal, refresh } = useApp()
  const { id, select, project } = useProject()
  const [query, set] = useState('')
  const list = state.notes.filter(
    (n) =>
      n.projectId === id &&
      (n.title + n.body + categories[n.category]).toLowerCase().includes(query.trim().toLowerCase()),
  )
  return (
    <>
      <Title text="项目知识" description="按项目维护业务事实和约定，任务中按需选择。">
        <Open target={{ kind: 'group', id: 'notes' }} />
        {project && (
          <button className="btn primary" onClick={() => modal(<EditNote id={id} />)}>
            <Plus size={15} />
            新增知识
          </button>
        )}
      </Title>
      {project ? (
        <>
          <div className="filters">
            {select}
            <input
              className="input filter"
              aria-label="搜索知识"
              value={query}
              placeholder="搜索标题、类别或正文"
              onChange={(e) => set(e.target.value)}
            />
          </div>
          {!list.length ? (
            <section className="panel">
              <Empty icon={BookOpen} title="暂无匹配的知识" detail="可以先记录一个项目规则或验收口径。" />
            </section>
          ) : (
            list.map((n) => (
              <section className="panel padded team-block" key={n.id}>
                <div className="flex wrap">
                  <h2>{n.title}</h2>
                  <span className="tag">{categories[n.category]}</span>
                  <small>
                    第 {n.rev} 版 · {stamp(n.updated, true)}
                  </small>
                  <div className="spacer" />
                  <button
                    className="bare"
                    onClick={() =>
                      modal(
                        <WritePractice
                          initial={{
                            name: n.title,
                            content: n.body,
                            category:
                              n.category === 'checks'
                                ? '验收规则'
                                : n.category === 'contract'
                                  ? '技术规范'
                                  : '业务经验',
                          }}
                        />,
                      )
                    }
                  >
                    整理为经验
                  </button>
                  <button className="bare" onClick={() => modal(<EditNote id={id} note={n} />)}>
                    修订
                  </button>
                  <button
                    className="bare"
                    onClick={() =>
                      tryRun(async () => {
                        await call('noteEnabled', { id: n.id, enabled: !n.enabled })
                        await refresh()
                      })
                    }
                  >
                    {n.enabled ? '停用' : '启用'}
                  </button>
                  <button
                    className="icon"
                    title="查看历次版本"
                    aria-label="查看历次版本"
                    onClick={() => tryRun(() => call('openMore', { kind: 'note', id: n.id }))}
                  >
                    <FolderOpen size={16} />
                  </button>
                </div>
                {!n.enabled && <span className="tag">已停用</span>}
                <pre tabIndex={0}>{n.body}</pre>
              </section>
            ))
          )}
        </>
      ) : (
        select
      )}
    </>
  )
}
function EditTicket({ id }: { id: string }) {
  const { state, modal, refresh } = useApp()
  const [value, set] = useState<TicketInput>({
    projectId: id,
    code: '',
    title: '',
    role: state.options.role,
    source: 'local',
    link: '',
    request: '',
    criteria: [],
    depends: [],
  })
  const [criteria, write] = useState(''),
    [error, fail] = useState(''),
    [busy, work] = useState(false)
  const other = state.tickets.filter((t) => t.projectId === id)
  async function submit() {
    work(true)
    try {
      await call('ticket', {
        ...value,
        criteria: criteria
          .split('\n')
          .map((x) => x.trim())
          .filter(Boolean),
      })
      await refresh()
      modal(null)
    } catch (e) {
      work(false)
      fail((e as Error).message)
    }
  }
  return (
    <Dialog
      title="新增协作单"
      onClose={() => modal(null)}
      footer={
        <>
          <button className="btn" onClick={() => modal(null)}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={busy || !value.code || !value.title || !value.request || !criteria.trim()}
            onClick={submit}
          >
            保存任务单
          </button>
        </>
      }
    >
      <div className="form-grid">
        <label>
          任务编号
          <input
            className="input"
            value={value.code}
            placeholder="如 FE-001"
            onChange={(e) => set({ ...value, code: e.target.value })}
          />
        </label>
        <label>
          岗位
          <select
            className="input"
            value={value.role}
            onChange={(e) => set({ ...value, role: e.target.value as Role })}
          >
            <RoleOptions />
          </select>
        </label>
      </div>
      <label>
        任务名称
        <input
          className="input"
          value={value.title}
          maxLength={100}
          onChange={(e) => set({ ...value, title: e.target.value })}
        />
      </label>
      <label>
        原始需求
        <textarea
          className="input"
          rows={3}
          value={value.request}
          onChange={(e) => set({ ...value, request: e.target.value })}
        />
      </label>
      <label>
        验收条件
        <textarea
          className="input"
          rows={3}
          value={criteria}
          placeholder="每行一条"
          onChange={(e) => write(e.target.value)}
        />
      </label>
      {!!other.length && (
        <>
          <small>前置任务</small>
          <div className="picker">
            {other.map((t) => (
              <CheckBox
                key={t.id}
                value={value.depends.includes(t.code)}
                onChange={(v) =>
                  set({
                    ...value,
                    depends: v ? [...value.depends, t.code] : value.depends.filter((k) => k !== t.code),
                  })
                }
              >
                {t.code} · {t.title}
              </CheckBox>
            ))}
          </div>
        </>
      )}
      <label>
        来源链接 <small>可选，仅作记录</small>
        <input
          className="input"
          placeholder="飞书或 GitHub HTTPS 链接"
          value={value.link}
          onChange={(e) =>
            set({
              ...value,
              link: e.target.value,
              source: e.target.value.includes('github.com') ? 'github' : e.target.value ? 'feishu' : 'local',
            })
          }
        />
      </label>
      {error && <div className="notice warn">{error}</div>}
    </Dialog>
  )
}
function TicketRow({ ticket, project }: { ticket: Ticket; project: Project }) {
  const { state, updateDraft, go, tryRun, toast, refresh } = useApp()
  const task = state.tasks.find((t) => t.id === ticket.taskId)
  const deleted = state.trash.find((t) => t.id === ticket.taskId)
  const waiting = ticket.depends.filter((code) => {
    const t = state.tickets.find((x) => x.projectId === project.id && x.code === code)
    return !state.tasks.some((s) => s.id === t?.taskId && s.status === 'accepted')
  })
  function use() {
    const input = draftFor(state, project)
    updateDraft({
      ...input,
      request: ticket.request,
      acceptance: ticket.criteria,
      role: ticket.role,
      ticketId: ticket.id,
      resourceIds:
        input.role === ticket.role ? input.resourceIds : defaultResources(state.resources, ticket.role),
    })
    go({ screen: 'home', focus: true })
  }
  return (
    <article className="ticket">
      <div className="flex wrap">
        <span className="tag">{ticket.code}</span>
        <h3>{ticket.title}</h3>
        <small>{roleLabel(ticket.role)}</small>
        <div className="spacer" />
        {task ? (
          <>
            <TaskClient provider={task.provider} />
            <StatusTag value={task.status} />
          </>
        ) : deleted ? (
          <span className="tag">任务在回收站</span>
        ) : waiting.length ? (
          <span className="tag s-blocked">等待 {waiting.join('、')}</span>
        ) : (
          <span className="tag s-accepted">可接单</span>
        )}
      </div>
      <p>{ticket.request}</p>
      <details>
        <summary>验收条件 · {ticket.criteria.length} 项</summary>
        <ul>
          {ticket.criteria.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
        {!!ticket.depends.length && <p>前置任务 {ticket.depends.join('、')}</p>}
        {ticket.link && <Path path={ticket.link} />}
      </details>
      <div className="actions wrap">
        <button
          className="bare"
          onClick={() => tryRun(() => call('openMore', { kind: 'ticket', id: ticket.id }))}
        >
          <FileText size={15} />
          任务文件
        </button>
        <div className="spacer" />
        {task && !active(task.status) && (
          <button
            className="btn compact"
            onClick={() =>
              tryRun(async () => {
                const result = await call('feedback', task.id)
                await refresh()
                toast('已导出到 ' + result.path)
              })
            }
          >
            导出回执
          </button>
        )}
        {task ? (
          <button className="btn compact" onClick={() => go({ screen: 'task', id: task.id })}>
            查看执行记录
          </button>
        ) : deleted ? (
          <RestoreTask id={deleted.id} />
        ) : (
          <button className="btn compact primary" onClick={use} disabled={!!waiting.length}>
            带入工作台
            <ArrowRight size={14} />
          </button>
        )}
      </div>
      {ticket.resultPath && <Path path={ticket.resultPath} />}
    </article>
  )
}
export function TicketsPage() {
  const { state, tryRun, refresh, modal, ask } = useApp()
  const { id, project, select } = useProject()
  const items = state.tickets.filter((t) => t.projectId === id)
  const [report, set] = useState('')
  const receive = () =>
    ask({
      title: '接收到 ' + project?.name + '？',
      body: (
        <p>
          只处理“12 协作任务 / 收件箱”中的 JSON，最多读取 100
          个文件。请确认这些任务属于当前项目。接收后需要手动选择执行，不自动发送消息。
        </p>
      ),
      confirm: '确认接收',
      accept: async () => {
        const data = await call('importTickets', id)
        await refresh()
        set(
          '已接收 ' +
            data.added +
            ' 条。' +
            (data.errors.length
              ? ' 发现 ' + data.errors.length + ' 个问题。\n' + data.errors.slice(0, 6).join('\n')
              : ''),
        )
      },
    })
  return (
    <>
      <Title text="协作收单" description="本机任务单与回执。飞书和 GitHub 链接仅作来源记录。">
        <button className="btn" onClick={() => tryRun(() => call('openMore', { kind: 'ticket' }))}>
          <FolderOpen size={15} />
          协作目录
        </button>
        {project && (
          <button className="btn primary" onClick={() => modal(<EditTicket id={id} />)}>
            <Plus size={16} />
            新增协作单
          </button>
        )}
      </Title>
      {project ? (
        <>
          <div className="filters">
            {select}
            <div className="spacer" />
            <button className="btn" onClick={receive}>
              <RefreshCw size={15} />
              从收件箱接收
            </button>
          </div>
          {report && <pre className="note">{report}</pre>}
          <Section
            title={'任务单 · ' + items.length}
            action={
              <small>
                已验收{' '}
                {
                  items.filter((t) => state.tasks.some((a) => a.id === t.taskId && a.status === 'accepted'))
                    .length
                }{' '}
                项
              </small>
            }
          >
            {items.length ? (
              items.map((t) => <TicketRow ticket={t} project={project} key={t.id} />)
            ) : (
              <Empty
                icon={ClipboardCheck}
                title="当前项目没有协作单"
                detail="可手动录入需求，或将同事提供的任务单放入收件箱。"
              />
            )}
          </Section>
        </>
      ) : (
        select
      )}
    </>
  )
}
function BuildRelease({ project }: { project: Project }) {
  const { state, refresh, modal, toast, nav } = useApp()
  const ready = state.tasks.filter(
    (t) => t.projectId === project.id && t.status === 'accepted' && !t.flow && t.mode === 'develop',
  )
  const [id, pick] = useState(ready.find((r) => r.id === nav.resources?.[0])?.id || ready[0]?.id || '')
  const [folder, dir] = useState<PublishInput['folder']>(project.starter === 'html' ? 'site' : 'dist')
  const [script, found] = useState<Script>()
  const [build, choose] = useState(false),
    [version, set] = useState(''),
    [notes, note] = useState(''),
    [error, fail] = useState(''),
    [busy, work] = useState(false)
  useEffect(() => {
    void call('scripts', project.id).then((items) => found(items.find((s) => s.name === 'build')))
  }, [project.id])
  async function submit() {
    work(true)
    try {
      const r = await call('release', {
        id,
        version,
        notes,
        folder,
        build: build ? 'build' : undefined,
        approval: build ? script?.fingerprint : undefined,
      })
      await refresh()
      modal(null)
      toast('已归档 ' + r.version + '，尚未启动站点。')
    } catch (e) {
      work(false)
      fail((e as Error).message)
    }
  }
  return (
    <Dialog
      title="生成本机交付包"
      onClose={() => {
        if (!busy) modal(null)
      }}
      footer={
        <>
          <button className="btn" disabled={busy} onClick={() => modal(null)}>
            取消
          </button>
          <button className="btn primary" disabled={busy || !id || !version.trim()} onClick={submit}>
            {busy ? '正在构建与核验…' : '核验并打包'}
          </button>
        </>
      }
    >
      <label>
        已验收的开发任务
        <select className="input" value={id} onChange={(e) => pick(e.target.value)}>
          {ready.map((t) => (
            <option value={t.id} key={t.id}>
              {t.title} · {taskClientName(t.provider)} · {stamp(t.updated, true)}
            </option>
          ))}
        </select>
      </label>
      <div className="form-grid">
        <label>
          交付版本
          <input
            className="input"
            value={version}
            placeholder="例如 1.0.0"
            onChange={(e) => set(e.target.value)}
          />
        </label>
        <label>
          站点目录
          <select
            className="input"
            value={folder}
            onChange={(e) => dir(e.target.value as PublishInput['folder'])}
          >
            {['dist', 'build', 'out', 'site', 'static'].map((d) => (
              <option key={d}>{d}</option>
            ))}
          </select>
        </label>
      </div>
      {script && (
        <div className="picker">
          <CheckBox value={build} onChange={choose}>
            重新运行 npm run build
          </CheckBox>
          {build && (
            <div className="notice warn">
              以当前用户身份在本机运行可信脚本。<code>{script.body}</code>
            </div>
          )}
        </div>
      )}
      <label>
        交付说明
        <textarea rows={3} value={notes} className="input" onChange={(e) => note(e.target.value)} />
      </label>
      <small>
        仅归档指定子目录的静态文件。请先核对其中的客户数据和素材许可，排除任何密钥、配置和内部资料。已有产物的来源由项目负责人确认。
      </small>
      {error && (
        <div className="notice warn" role="alert">
          {error}
        </div>
      )}
    </Dialog>
  )
}
function ReleaseRow({ r }: { r: Release }) {
  const { state, ask, refresh, toast, tryRun } = useApp()
  const current = state.previews.find((x) => x.projectId === r.projectId)
  const live = current?.releaseId === r.id
  const prev = state.releases.find((x) => x.id === current?.releaseId)
  const verb = prev && prev.created > r.created ? '回滚到此版' : prev ? '切换到此版' : '启动本机站点'
  function start() {
    ask({
      title: verb + ' · ' + r.version,
      body: (
        <p>
          将校验归档哈希和首页，在本机 127.0.0.1 上启用静态页面。
          {prev ? '当前版本 ' + prev.version + ' 会在新版本通过检查后停止，请使用新地址。' : ''}
          不会连接生产环境。
        </p>
      ),
      confirm: '确认启用',
      accept: async () => {
        const result = await call('publish', r.id)
        await refresh()
        toast('本机站点 ' + result.url)
      },
    })
  }
  return (
    <article className="ticket">
      <div className="flex wrap">
        <h3>v{r.version}</h3>
        {live && (
          <span className="tag s-accepted">
            <CheckCircle2 size={13} />
            本机运行中
          </span>
        )}
        <small>
          {r.files} 个文件 · {stamp(r.created, true)}
        </small>
      </div>
      <p>
        {r.taskTitle} · 第 {r.seq} 轮
      </p>
      {r.notes && <div className="note">{r.notes}</div>}
      <Path path={r.zip} />
      <details>
        <summary>SHA-256 校验值</summary>
        <code>{r.hash}</code>
      </details>
      {live && current && <Path path={current.url} />}
      <div className="actions wrap">
        <button
          className="bare"
          onClick={() => tryRun(() => call('openMore', { kind: 'release', id: r.id }))}
        >
          <FolderOpen size={15} />
          版本目录
        </button>
        <div className="spacer" />
        {live ? (
          <>
            <button
              className="btn compact"
              onClick={() =>
                tryRun(async () => {
                  await call('stopPreview', r.projectId)
                  await refresh()
                })
              }
            >
              <Pause size={13} />
              停止站点
            </button>
            <button className="btn compact primary" onClick={() => tryRun(() => call('viewPreview', r.id))}>
              <Globe size={15} />
              打开网页
            </button>
          </>
        ) : (
          <button className="btn compact" onClick={start}>
            <RotateCcw size={14} />
            {verb}
          </button>
        )}
      </div>
    </article>
  )
}
export function DeliveryPage() {
  const { id, project, select } = useProject()
  const { state, modal, go } = useApp()
  const ready = state.tasks.filter(
    (t) => t.projectId === id && !t.flow && t.mode === 'develop' && t.status === 'accepted',
  )
  const items = state.releases.filter((t) => t.projectId === id)
  return (
    <>
      <Title
        text="交付与回滚"
        description="只切换本机静态站点版本，退出工作台后停止。不会提交或还原工程源码。"
      >
        <Open target={{ kind: 'group', id: 'delivery' }} />
        {project && (
          <button
            className="btn primary"
            disabled={!ready.length}
            onClick={() => modal(<BuildRelease project={project} />)}
          >
            <FilePlus2 size={15} />
            生成交付包
          </button>
        )}
      </Title>
      {project ? (
        <>
          <div className="filters">
            {select}
            <small>可用验收记录 {ready.length} 项</small>
          </div>
          <Section title="本机版本">
            {items.length ? (
              items.map((r) => <ReleaseRow r={r} key={r.id} />)
            ) : (
              <Empty
                icon={Box}
                title={ready.length ? '还没有归档版本' : '需要先验收一个开发任务'}
                detail="支持以 index.html 为入口的独立静态产物。"
              >
                {!ready.length && (
                  <button className="bare accent" onClick={() => go({ screen: 'tasks' })}>
                    查看任务
                    <ArrowRight size={14} />
                  </button>
                )}
              </Empty>
            )}
          </Section>
        </>
      ) : (
        select
      )}
    </>
  )
}
