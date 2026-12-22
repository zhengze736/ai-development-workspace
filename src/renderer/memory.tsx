import { useState, useEffect } from 'react'
import {
  Database,
  FolderOpen,
  Plus,
  Network,
  RefreshCw,
  Search,
  Settings2,
  Download,
  FileText,
  ArrowRight,
  BookMarked,
} from 'lucide-react'
import { roles, type Role } from '../shared/workspace'
import {
  guideFiles,
  type MemoryHit,
  type MemoryChannel,
  type Recall,
  type NewMemory,
  type SearchResult,
  type SourceMode,
  type Selection,
  type SymbolHit,
  type AgentContext,
} from '../shared/knowledge'
import type { Project, Task } from '../shared/model'
import { call, Title, useApp, Dialog, Path, Empty, Section, CheckBox, stamp } from './ui'

function RoleList() {
  return (
    <>
      {Object.entries(roles).map(([key, v]) => (
        <option key={key} value={key}>
          {v}
        </option>
      ))}
    </>
  )
}
function Install({ tool }: { tool: 'graph' | 'obsidian' }) {
  const { modal, state, refresh, toast } = useApp()
  const obs = tool === 'obsidian'
  const [parent, set] = useState(''),
    [local, choose] = useState(''),
    [busy, work] = useState(false),
    [error, fail] = useState('')
  const close = () => {
    if (!busy) modal(null)
  }
  async function start() {
    work(true)
    try {
      await call('installTool', { tool, parent, installer: local || undefined })
      await refresh()
      modal(null)
      toast('工具就绪')
    } catch (err) {
      fail((err as Error).message)
      work(false)
    }
  }
  return (
    <Dialog
      title={obs ? '安装 Obsidian' : '安装独立 CodeGraph'}
      onClose={close}
      footer={
        <>
          <button className="btn" disabled={busy} onClick={close}>
            取消
          </button>
          <button disabled={busy} className="btn primary" onClick={start}>
            {busy ? '安装中…' : '一键安装'}
          </button>
        </>
      }
    >
      <p>
        {obs
          ? '从官方发行地址获取 Obsidian 1.15.1，核对文件摘要和发布者签名后为当前用户安装。也可直接选择同版官方安装包。'
          : '将已校验的 CodeGraph 1.6.7 复制到独立目录并在工作台中使用。无需修改全局 PATH 或 AI 配置。'}
      </p>
      <b>安装位置</b>
      <Path
        path={
          (parent || state.intelligence.tools.defaultBase) + '\\' + (obs ? 'Obsidian' : 'CodeGraph-1.6.7')
        }
      />
      <div className="actions">
        <button
          disabled={busy}
          className="btn"
          onClick={async () => {
            const path = await call('choose', { kind: 'dir' })
            if (path) set(path)
          }}
        >
          更改位置
        </button>
        <button disabled={busy} className="bare" onClick={() => set('')}>
          使用默认目录
        </button>
      </div>
      {obs && (
        <>
          <button
            disabled={busy}
            className="bare accent"
            onClick={async () => {
              const path = await call('choose', { kind: 'setup' })
              if (path) choose(path)
            }}
          >
            从本机选择安装包
          </button>
          {local && <Path path={local} />}
        </>
      )}
      {error && (
        <div className="notice warn" role="alert">
          {error}
        </div>
      )}
    </Dialog>
  )
}
export function VaultSources() {
  const { state, refresh, tryRun, toast } = useApp()
  const { sources } = state.intelligence
  return (
    <Section
      title="笔记库"
      action={
        <button
          className="btn"
          onClick={() =>
            tryRun(async () => {
              const path = await call('choose', { kind: 'dir' })
              if (!path) return
              await call('linkVault', path)
              await refresh()
              toast('已连接，只在本机搜索。')
            })
          }
        >
          <Plus size={15} />
          连接已有库
        </button>
      }
    >
      <div className="vaults">
        {sources.map((item) => (
          <div className="vault-row" key={item.id}>
            <div className="col">
              <div className="flex wrap">
                <strong>{item.name}</strong>
                <span className={'tag ' + (!item.available ? 's-blocked' : '')}>
                  {!item.available
                    ? '不可用'
                    : item.type === 'private'
                      ? '可新建'
                      : item.type === 'codex' && state.intelligence.memoryConnection.codex
                        ? 'MCP 确认后新建'
                        : item.registered
                          ? 'Obsidian · 只读'
                          : '只读'}
                </span>
              </div>
              <Path path={item.path} />
            </div>
            <select
              className="input"
              aria-label={item.name + ' 检索方式'}
              value={item.mode}
              onChange={(e) => {
                const mode = e.target.value as SourceMode
                void tryRun(async () => {
                  await call('sourceMode', { id: item.id, mode })
                  await refresh()
                })
              }}
            >
              <option value="rules">检索开发规则</option>
              <option value="matches">规则和同词笔记</option>
              <option value="search">仅手动搜索</option>
              <option value="off">停用</option>
            </select>
            <button
              className="icon"
              disabled={!item.available}
              title="打开库目录"
              aria-label={'打开' + item.name + '目录'}
              onClick={() => tryRun(() => call('memoryFolder', item.id))}
            >
              <FolderOpen size={17} />
            </button>
          </div>
        ))}
      </div>
      <p className="memory-home-hint">
        “检索开发规则”使用通用规则、共享经验、当前岗位和匹配工程。“规则和同词笔记”还会推荐普通笔记中的相关摘录。普通外部库只读，执行前可取消引用。
      </p>
    </Section>
  )
}
const mcpLabels = { builtin: '工作台个人记忆 · 内置 MCP', codex: 'Codex 开发记忆 · Obsidian MCP' }
function MemoryService() {
  const { state, refresh, toast } = useApp()
  const { memoryConnection: info, sources } = state.intelligence
  const [selected, select] = useState<MemoryChannel>(info.target)
  const [pending, lock] = useState(false),
    [error, fail] = useState('')
  const source = sources.find((s) => s.type === (selected === 'codex' ? 'codex' : 'private'))
  const linked = info.linked === selected
  const connect = async () => {
    lock(true)
    fail('')
    try {
      await call('connectMemory', selected)
      toast('记忆服务已连接，笔记校验通过，未写入内容。')
    } catch (e) {
      fail((e as Error).message)
    } finally {
      await refresh()
      lock(false)
    }
  }
  return (
    <Section title="Obsidian MCP">
      <div className="tool-line">
        <div className="flex wrap">
          <select
            className="input memo-target"
            aria-label="记忆服务"
            disabled={pending}
            value={selected}
            onChange={(e) => {
              select(e.target.value as MemoryChannel)
              fail('')
            }}
          >
            <option value="builtin">{mcpLabels.builtin}</option>
            <option value="codex" disabled={!info.codex}>
              {mcpLabels.codex}
            </option>
          </select>
          <span className={'tag ' + (linked ? 's-accepted' : '')}>
            {pending ? '正在校验' : linked ? '连接已验证' : info[selected] ? '可连接' : '待配置'}
          </span>
          <div className="spacer" />
          <button className="btn" disabled={pending} onClick={connect}>
            <RefreshCw className={pending ? 'spin' : ''} size={15} />
            {linked ? '重新连接' : '一键连接'}
          </button>
        </div>
        {source && <Path path={source.path} />}
        <small>只保存本人确认的规则和经验。写前校验，写后回读。不会收集其他应用的对话。</small>
        {error && (
          <div className="notice warn" role="alert">
            {error}
          </div>
        )}
        {!info.codex && <small>没有检测到本机 Codex 的 obsidian_memory 配置，可直接使用内置服务。</small>}
      </div>
    </Section>
  )
}
export function KnowledgeSettings() {
  const { state, tryRun, refresh, ask, modal, toast } = useApp()
  const { tools, preferences } = state.intelligence
  const [pending, work] = useState(false)
  const set = (value: Partial<typeof preferences>) =>
    tryRun(async () => {
      await call('memoryOptions', { ...preferences, ...value })
      await refresh()
    })
  const check = () =>
    tryRun(async () => {
      work(true)
      try {
        const latest = await call('scanTools')
        await refresh()
        toast(
          'Obsidian ' +
            (latest.obsidian ? '已检测' : '未找到') +
            ' · CodeGraph ' +
            (latest.graph ? '已检测' : '未找到'),
        )
      } finally {
        work(false)
      }
    })
  return (
    <>
      <Section
        title="本机工具"
        action={
          <button disabled={pending} className="btn" onClick={check}>
            <RefreshCw size={15} className={pending ? 'spin' : ''} />
            重新检测
          </button>
        }
      >
        {(['obsidian', 'graph'] as const).map((key) => {
          const obs = key === 'obsidian',
            title = obs ? 'Obsidian' : 'CodeGraph',
            path = tools[key],
            version = obs ? tools.obsidianVersion : tools.graphVersion
          const Icon = obs ? BookMarked : Network
          return (
            <div className="tool-line" key={key}>
              <div className="flex wrap">
                <span className="tile violet">
                  <Icon size={18} />
                </span>
                <strong>{title}</strong>
                <small>{version && 'v' + version}</small>
                <span className={'tag ' + (path ? 's-accepted' : 's-blocked')}>
                  {path ? (key === 'graph' && tools.bundled ? '随应用提供' : '已检测') : '未找到'}
                </span>
                <div className="spacer" />
                <button
                  className="bare"
                  onClick={() =>
                    tryRun(async () => {
                      const selected = await call('choose', { kind: key })
                      if (!selected) return
                      ask({
                        title: '选用已安装的 ' + title + '？',
                        body: (
                          <>
                            <Path path={selected} />
                            <p>请选择可信的官方应用程序。CodeGraph 支持官方命令入口和独立运行目录。</p>
                          </>
                        ),
                        confirm: '确认使用',
                        accept: async () => {
                          await call('toolPath', { tool: key, path: selected })
                          await refresh()
                        },
                      })
                    })
                  }
                >
                  指定路径
                </button>
                <button
                  className="bare muted"
                  onClick={() =>
                    tryRun(async () => {
                      await call('toolPath', { tool: key, path: '' })
                      await refresh()
                    })
                  }
                >
                  自动查找
                </button>
                {!path && (
                  <>
                    <small>安装后连接</small>
                    <button
                      className="bare accent"
                      onClick={() => tryRun(() => call('appSite', obs ? 'obsidian' : 'codegraph'))}
                    >
                      去官网安装
                    </button>
                  </>
                )}
                <button className="btn" aria-label={title + ' 一键连接'} disabled={pending} onClick={check}>
                  一键连接
                </button>
                {(!path || !obs) && (
                  <button className="bare muted" onClick={() => modal(<Install tool={key} />)}>
                    <Download size={15} />
                    {!obs && path ? '另装独立版' : '安装 ' + title}
                  </button>
                )}
              </div>
              {path ? (
                <Path path={path} />
              ) : (
                <small>
                  {obs ? '即使尚未安装，也可使用本机 Markdown 记忆。' : '检查程序路径或重新安装工作台。'}
                </small>
              )}
            </div>
          )
        })}
      </Section>
      <MemoryService />
      <Section title="开发时自动处理">
        <div className="picker pref-memory">
          <CheckBox value={preferences.autoRecall} onChange={(v) => set({ autoRecall: v })}>
            <span className="col">
              <b>按任务检索个人记忆</b>
              <small>执行前显示相关规则和摘录，可在确认窗口逐条取消。</small>
            </span>
          </CheckBox>
          <label className="inline-setting">
            自动引用上限
            <select
              className="input"
              aria-label="自动引用上限"
              value={preferences.limit}
              onChange={(e) => set({ limit: Number(e.target.value) })}
            >
              {Array.from({ length: 8 }, (_, i) => (
                <option value={i + 1} key={i}>
                  {i + 1} 条
                </option>
              ))}
            </select>
          </label>
          <CheckBox value={preferences.autoGraph} onChange={(v) => set({ autoGraph: v })}>
            <span className="col">
              <b>自动建立和同步 CodeGraph</b>
              <small>新建工程时初始化图谱，开发前后同步源代码。分析任务仅查询已有图谱。</small>
            </span>
          </CheckBox>
        </div>
      </Section>
      <VaultSources />
    </>
  )
}
export function WriteNote({ projectId, initial }: { projectId?: string; initial?: Partial<NewMemory> }) {
  const { state, modal, toast, refresh } = useApp()
  const { memoryConnection: info, sources } = state.intelligence
  const [target, pickTarget] = useState<MemoryChannel | 'local'>(
    info.target === 'codex' || info.builtin ? info.target : 'local',
  )
  const source = sources.find((r) => r.type === (target === 'codex' ? 'codex' : 'private'))
  const [d, set] = useState<NewMemory>({
    title: '',
    text: '',
    tags: '',
    kind: projectId ? 'project' : 'shared',
    projectId,
    role: state.options.role,
    ...initial,
  })
  const [error, fail] = useState(''),
    [busy, work] = useState(false)
  const submit = async () => {
    work(true)
    try {
      if (!source || source.mode === 'off' || !source.available)
        throw Error('记忆库未启用，请先在记忆与图谱核对。')
      const result =
        target === 'local'
          ? { hit: await call('memoryNote', d), duplicate: false }
          : await call('saveMemory', { note: d, target, sourceId: source.id, confirmed: true })
      await refresh()
      modal(null)
      toast(result.duplicate ? '这条记忆已存在，已核对原文。' : '已保存到' + result.hit.source + '。')
    } catch (e) {
      fail((e as Error).message)
      work(false)
    }
  }
  return (
    <Dialog
      title="新增个人记忆"
      onClose={() => {
        if (!busy) modal(null)
      }}
      footer={
        <>
          <button className="btn" disabled={busy} onClick={() => modal(null)}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={!d.title.trim() || !d.text.trim() || busy}
            onClick={submit}
          >
            {busy ? '校验并保存中…' : '保存记忆'}
          </button>
        </>
      }
    >
      <label>
        保存位置
        <select
          aria-label="保存位置"
          value={target}
          className="input"
          disabled={busy}
          onChange={(e) => pickTarget(e.target.value as typeof target)}
        >
          {(info.codex || target === 'codex') && <option value="codex">{mcpLabels.codex}</option>}
          {info.builtin && <option value="builtin">{mcpLabels.builtin}</option>}
          <option value="local">工作台个人记忆 · 直接写入 Markdown</option>
        </select>
      </label>
      {source && <Path path={source.path} />}
      <label>
        适用范围
        <select
          className="input"
          aria-label="适用范围"
          value={d.kind}
          onChange={(e) => set({ ...d, kind: e.target.value as NewMemory['kind'] })}
        >
          <option value="shared">跨项目经验 · 关键词匹配</option>
          <option value="rule">通用规则</option>
          <option value="role">岗位规则</option>
          <option value="project" disabled={!state.projects.length}>
            指定项目
          </option>
        </select>
      </label>
      {d.kind === 'role' && (
        <label>
          岗位
          <select
            className="input"
            aria-label="岗位"
            value={d.role}
            onChange={(e) => set({ ...d, role: e.target.value as Role })}
          >
            <RoleList />
          </select>
        </label>
      )}
      {d.kind === 'project' && (
        <label>
          关联项目
          <select
            className="input"
            value={d.projectId}
            onChange={(e) => set({ ...d, projectId: e.target.value })}
          >
            <option value="">请选择项目</option>
            {state.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        标题
        <input
          className="input"
          placeholder="一句话说明适用条件"
          value={d.title}
          onChange={(e) => set({ ...d, title: e.target.value })}
          maxLength={75}
        />
      </label>
      <label>
        关键词
        <input
          className="input"
          placeholder="以空格或逗号分隔"
          value={d.tags}
          onChange={(e) => set({ ...d, tags: e.target.value })}
        />
      </label>
      <label>
        正文
        <textarea
          rows={5}
          className="input"
          placeholder="记录已确认的规则、经验和依据"
          value={d.text}
          onChange={(e) => set({ ...d, text: e.target.value })}
        />
      </label>
      <small>
        只新建笔记，不改已有规则和应用配置。请勿保存个人信息、凭据、客户机密或完整对话。
        {target !== 'local' ? '正文最多 1800 字。' : ''}
      </small>
      {error && (
        <div role="alert" className="notice warn">
          {error}
        </div>
      )}
    </Dialog>
  )
}
export function declaredHabit(text: string) {
  const match =
    /^\s*(?:请|麻烦)?(?:帮我)?(?:记住|记下|保存为(?:个人)?(?:习惯|规则|记忆)|\/记住)(?:以下(?:规则|内容))?[：:\s，,]+([^\r\n]{2,360})\s*$/u.exec(
      text,
    )
  if (!match) return
  return {
    title: '个人习惯 · ' + match[1].slice(0, 32),
    text: match[1],
    tags: '开发习惯',
    kind: 'rule' as const,
  }
}
export function RememberTask({ task }: { task: Task }) {
  const { state, modal, tryRun } = useApp()
  const pending = state.collector?.inbox.find((item) => item.taskId === task.id && item.state === 'pending')
  const habit = declaredHabit(task.attempts.at(-1)?.prompt || '')
  if (!habit && task.status !== 'accepted') return null
  return (
    <button
      className="btn"
      onClick={() =>
        tryRun(async () => {
          const draft = pending ? (await call('taskLesson', task.id)).draft : undefined
          const initial =
            habit ||
            (draft
              ? {
                  title: draft.name.slice(0, 75),
                  text: draft.content.slice(0, 1800),
                  tags: draft.tags,
                  role: draft.role,
                }
              : undefined)
          modal(<WriteNote projectId={task.project.id} initial={initial} />)
        })
      }
    >
      <BookMarked size={15} />
      {habit ? '记为开发习惯' : pending ? '核对并保存个人经验' : '记录个人经验'}
    </button>
  )
}
export function MemoryPage() {
  const { state, nav, draft, updateDraft, go, tryRun, modal, toast } = useApp()
  const [q, query] = useState(''),
    [source, select] = useState(''),
    [list, result] = useState<SearchResult>(),
    [busy, work] = useState(false)
  const selected = draft.personalIds || []
  const projectId = state.projects.find((p) => p.id === nav.id)?.id || draft.projectId
  const find = () =>
    tryRun(async () => {
      work(true)
      try {
        result(
          await call('memorySearch', {
            text: q,
            sourceId: source || undefined,
            projectId: projectId || undefined,
            role: draft.role,
          }),
        )
      } finally {
        work(false)
      }
    })
  function use(hit: MemoryHit) {
    if (!selected.includes(hit.id) && selected.length >= 8) {
      toast('最多选用 8 条摘录。', true)
      return
    }
    updateDraft({
      ...draft,
      personalIds: selected.includes(hit.id) ? selected.filter((id) => id !== hit.id) : [...selected, hit.id],
    })
  }
  return (
    <>
      <Title text="个人记忆" description="在本机查找笔记、经验和规则。">
        <button className="btn" onClick={() => go({ screen: 'settings', id: 'intelligence' })}>
          <Settings2 size={15} />
          记忆与图谱
        </button>
        <button className="btn primary" onClick={() => modal(<WriteNote projectId={projectId} />)}>
          <Plus size={15} />
          新增记忆
        </button>
      </Title>
      <div className="panel padded memory-search">
        <div className="flex">
          <select
            value={source}
            onChange={(e) => {
              select(e.target.value)
              result(undefined)
            }}
            aria-label="选择笔记库"
            className="input"
          >
            <option value="">所有已启用的库</option>
            {state.intelligence.sources
              .filter((x) => x.mode !== 'off')
              .map((x) => (
                <option value={x.id} key={x.id}>
                  {x.name}
                </option>
              ))}
          </select>
          <input
            className="input"
            aria-label="记忆关键词"
            value={q}
            onChange={(e) => query(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) void find()
            }}
            placeholder="输入关键词、笔记标题或 #标签"
          />
          <button className="btn primary" disabled={busy} onClick={find}>
            <Search size={15} />
            {busy ? '检索中…' : '搜索笔记'}
          </button>
        </div>
        <div className="flex wrap">
          <small>
            {list
              ? '已检查 ' + list.scanned + ' 份笔记，显示 ' + list.hits.length + ' 条'
              : '自动检索' +
                (state.intelligence.preferences.autoRecall ? '已开启' : '已关闭') +
                ' · 执行时可核对引用'}
          </small>
          <div className="spacer" />
          {!!selected.length && (
            <button className="bare" onClick={() => updateDraft({ ...draft, personalIds: [] })}>
              清空选择
            </button>
          )}
          <button className="bare accent" onClick={() => go({ screen: 'home', focus: true })}>
            返回工作台 · 已选 {selected.length} 条<ArrowRight size={14} />
          </button>
        </div>
      </div>
      {list?.warnings.map((w) => (
        <div className="notice warn" key={w}>
          {w}
        </div>
      ))}
      {list && (
        <div className="panel memory-list">
          {!list.hits.length && (
            <Empty icon={Search} title="未找到匹配的记忆" detail="试试更短的关键词，或连接已有笔记库。" />
          )}
          {list.hits.map((hit) => (
            <article className="ticket" key={hit.id}>
              <div className="flex wrap">
                <b>{hit.title}</b>
                <span className="tag">{hit.kind}</span>
                <small>
                  {hit.source} · 第 {hit.line} 行
                </small>
              </div>
              <p>{hit.text}</p>
              <small>{hit.path}</small>
              <div className="actions wrap">
                <button
                  className="bare"
                  onClick={() => tryRun(() => call('memoryOpen', { id: hit.id, how: 'locate' }))}
                >
                  定位笔记
                </button>
                {!!state.intelligence.tools.obsidian &&
                  state.intelligence.sources.find((x) => x.id === hit.sourceId)?.registered && (
                    <button
                      className="bare"
                      onClick={() => tryRun(() => call('memoryOpen', { id: hit.id, how: 'obsidian' }))}
                    >
                      在 Obsidian 打开
                    </button>
                  )}
                <div className="spacer" />
                <button
                  className="btn compact"
                  aria-pressed={selected.includes(hit.id)}
                  onClick={() => use(hit)}
                >
                  {selected.includes(hit.id) ? '取消选用' : '用于本次任务'}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
      <VaultSources />
    </>
  )
}

export function RecallPreview({ data, selection }: { data: Recall; selection: Selection }) {
  const [ids, set] = useState([...selection.ids])
  const apply = (next: string[]) => {
    selection.ids = next
    set(next)
  }
  if (!data.hits.length && !data.warnings.length) return null
  return (
    <div className="recall">
      <div className="flex">
        <b>本轮个人记忆 · {ids.length} 条</b>
        <div className="spacer" />
        <button className="bare" onClick={() => apply(ids.length ? [] : data.hits.map((x) => x.id))}>
          {ids.length ? '全部取消' : '全选'}
        </button>
      </div>
      <small>仅下方勾选的文字会随需求发送，取消后不引用。</small>
      {data.warnings.map((w) => (
        <small key={w}>{w}</small>
      ))}
      <div className="picker">
        {data.hits.map((h) => (
          <CheckBox
            key={h.id}
            value={ids.includes(h.id)}
            onChange={(v) => apply(v ? [...ids, h.id] : ids.filter((i) => i !== h.id))}
          >
            <span className="col">
              <b>{h.title}</b>
              <small>
                {h.source} · {h.kind} · L{h.line}
              </small>
              <span>{h.text}</span>
            </span>
          </CheckBox>
        ))}
      </div>
    </div>
  )
}
export function ContextResult({ info }: { info: AgentContext }) {
  return (
    <details className="context-used">
      <summary>
        检索来源 · {info.snippets.length} 条记忆，{info.symbols.length} 个符号
      </summary>
      {info.snippets.map((s) => (
        <p key={s.id}>
          {s.title} · {s.source} · {s.path} #L{s.line}
        </p>
      ))}
      {info.graph && <p>CodeGraph · {info.graph.info}</p>}
      {info.symbols.map((s, i) => (
        <p key={i}>
          {s.name} · {s.file} #L{s.line}
          {s.links?.map((link, i) => (
            <span className="graph-edge" key={i}>
              {link.relation} · {link.file}:{link.line}
            </span>
          ))}
        </p>
      ))}
      {info.warnings.map((w) => (
        <p key={w}>{w}</p>
      ))}
    </details>
  )
}
function GuideDialog({ p, id }: { p: Project; id: string }) {
  const { modal } = useApp()
  const [index, set] = useState(id),
    [content, read] = useState('')
  useEffect(() => {
    let valid = true
    void call('projectDocument', { id: p.id, file: index })
      .then((t) => {
        if (valid) read(t)
      })
      .catch((e) => {
        if (valid) read(e.message)
      })
    return () => {
      valid = false
    }
  }, [index, p.id])
  return (
    <Dialog title={p.name + ' · 工程文档'} wide onClose={() => modal(null)}>
      <div className="flex wrap">
        {guideFiles.map((file) => (
          <button
            className={'btn compact ' + (index === file ? 'primary' : '')}
            key={file}
            onClick={() => {
              set(file)
            }}
          >
            {file.replace('docs/', '')}
          </button>
        ))}
      </div>
      <pre className="guide-text">{content}</pre>
    </Dialog>
  )
}
export function GraphPanel({ p }: { p: Project }) {
  const { state, refresh, modal, ask, tryRun, toast } = useApp()
  const setup = state.intelligence.setups[p.id],
    g = setup?.index || state.intelligence.linkedGraphs[p.id]
  const [q, set] = useState(''),
    [hits, found] = useState<SymbolHit[]>(),
    [busy, work] = useState(false)
  const search = () =>
    tryRun(async () => {
      work(true)
      try {
        found(await call('queryGraph', { id: p.id, query: q }))
      } finally {
        work(false)
      }
    })
  function initialize() {
    let role = setup?.role || p.role || state.options.role
    ask({
      title: setup ? '检查并补齐文档' : '初始化现有工程',
      confirm: '执行初始化',
      body: (
        <>
          <Path path={p.path} />
          <p>
            会新建缺失的规则、工程说明、验收清单等文件，补充 .gitignore 并建立 CodeGraph
            索引。保留现有文档原文。
          </p>
          <label>
            工程岗位
            <select
              className="input"
              defaultValue={role}
              disabled={!!setup}
              onChange={(e) => {
                role = e.target.value as Role
              }}
            >
              <RoleList />
            </select>
          </label>
        </>
      ),
      accept: async () => {
        await call('initProject', { id: p.id, role })
        await refresh()
        toast('工程资料已核对')
      },
    })
  }
  return (
    <section className="panel padded graph-panel">
      <div className="flex wrap">
        <Network size={18} />
        <h2>工程初始化与图谱</h2>
        {setup && <span className="tag">{roles[setup.role]}</span>}
        <div className="spacer" />
        {!setup && (
          <button
            className="btn compact"
            disabled={busy}
            onClick={() =>
              tryRun(async () => {
                work(true)
                try {
                  await call('linkGraph', p.id)
                  found(undefined)
                  await refresh()
                  toast('已检查已有索引，未修改工程文档。')
                } finally {
                  work(false)
                }
              })
            }
          >
            {g ? '刷新已有图谱' : '连接已有图谱'}
          </button>
        )}
        <button className="bare accent" onClick={initialize}>
          {setup ? '补齐文档' : '初始化工程'}
        </button>
      </div>
      {setup || g ? (
        <>
          {setup && (
            <div className="actions wrap">
              <button className="btn compact" onClick={() => modal(<GuideDialog p={p} id="AGENTS.md" />)}>
                <FileText size={15} />
                查看工程文档
              </button>
              <button className="bare" onClick={() => tryRun(() => call('graphDocumentFolder', p.id))}>
                <FolderOpen size={15} />
                打开文档目录
              </button>
              <small>
                已生成 {setup.created.length} 项 · 保留 {setup.kept.length} 项
              </small>
            </div>
          )}
          <div className="graph-meta">
            <div className="flex wrap">
              <strong>CodeGraph {g?.version}</strong>
              <span
                className={
                  'tag ' +
                  (g?.state === 'ready'
                    ? 's-accepted'
                    : g?.state === 'error' || g?.state === 'missing'
                      ? 's-blocked'
                      : '')
                }
              >
                {g?.state === 'ready'
                  ? '索引可用'
                  : g?.state === 'empty'
                    ? '等待源码'
                    : g?.state === 'off'
                      ? '手动同步'
                      : '待处理'}
              </span>
              <small>
                {g?.files || 0} 文件 · {g?.nodes || 0} 节点 · {g?.edges || 0} 关系
              </small>
              <div className="spacer" />
              {setup && (
                <button
                  className="bare accent"
                  disabled={busy}
                  onClick={() =>
                    tryRun(async () => {
                      work(true)
                      try {
                        await call('syncGraph', p.id)
                        found(undefined)
                        await refresh()
                      } finally {
                        work(false)
                      }
                    })
                  }
                >
                  <RefreshCw size={14} className={busy ? 'spin' : ''} />
                  同步图谱
                </button>
              )}
            </div>
            <small>
              {g?.info} {g && stamp(g.at, true)} {g?.languages.join(' / ')}
            </small>
          </div>
          {g?.state === 'ready' && (
            <div className="flex">
              <input
                className="input"
                aria-label="代码符号"
                placeholder="按函数、类或模块名定位源码"
                value={q}
                onChange={(e) => set(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && q.trim()) void search()
                }}
              />
              <button className="btn" disabled={busy || !q.trim()} onClick={search}>
                <Search size={16} />
                查找符号
              </button>
            </div>
          )}
          {hits && (
            <div className="symbols">
              {hits.length === 0 ? (
                <small>未找到匹配符号，请尝试同步后搜索。</small>
              ) : (
                hits.map((v, i) => (
                  <div key={i} className="script">
                    <code>{v.name}</code>
                    <span>
                      {v.kind} · {v.file}:{v.line}
                      {v.links?.map((r, n) => (
                        <span className="graph-edge" key={n}>
                          {r.relation} · {r.name} · {r.file}:{r.line}
                        </span>
                      ))}
                    </span>
                  </div>
                ))
              )}
            </div>
          )}
        </>
      ) : (
        <p className="muted">已有图谱可以直接连接和查询，无需重新初始化。</p>
      )}
    </section>
  )
}
export function StartupStatus() {
  const { state, go } = useApp()
  const { tools, preferences } = state.intelligence
  return (
    <div className="start-card">
      <div className="flex">
        <Database size={17} />
        个人记忆
        <div className="spacer" />
        <span className="tag">{preferences.autoRecall ? '自动检索' : '手动检索'}</span>
      </div>
      <div className="flex">
        <Network size={17} />
        CodeGraph
        <div className="spacer" />
        <span className="tag">{tools.graphVersion || '待检测'}</span>
      </div>
      <button className="bare accent" onClick={() => go({ screen: 'settings', id: 'intelligence' })}>
        管理工具
        <ArrowRight size={14} />
      </button>
    </div>
  )
}
