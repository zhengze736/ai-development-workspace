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
  type Recall,
  type NewMemory,
  type SearchResult,
  type SourceMode,
  type Selection,
  type SymbolHit,
  type AgentContext,
} from '../shared/knowledge'
import type { Project } from '../shared/model'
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
                      ? '可写'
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
        “检索开发规则”使用通用规则、共享经验、当前岗位和匹配工程。“规则和同词笔记”还会推荐普通笔记中的相关摘录。外部库只读，执行前可取消引用。
      </p>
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
        await call('scanTools')
        await refresh()
        toast('工具检测已完成')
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
                    <small>请自行安装后连接</small>
                    <button
                      className="bare accent"
                      onClick={() => tryRun(() => call('appSite', obs ? 'obsidian' : 'codegraph'))}
                    >
                      去官网安装
                    </button>
                    <button className="btn" disabled={pending} onClick={check}>
                      一键连接
                    </button>
                  </>
                )}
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
function WriteNote({ projectId }: { projectId: string }) {
  const { state, modal, toast } = useApp()
  const [d, set] = useState<NewMemory>({
    title: '',
    text: '',
    tags: '',
    kind: projectId ? 'project' : 'shared',
    projectId,
    role: state.options.role,
  })
  const [error, fail] = useState(''),
    [busy, work] = useState(false)
  const submit = async () => {
    work(true)
    try {
      await call('memoryNote', d)
      modal(null)
      toast('已保存到工作台个人记忆。')
    } catch (e) {
      fail((e as Error).message)
      work(false)
    }
  }
  return (
    <Dialog
      title="新增个人记忆"
      onClose={() => modal(null)}
      footer={
        <>
          <button className="btn" onClick={() => modal(null)}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={!d.title.trim() || !d.text.trim() || busy}
            onClick={submit}
          >
            保存记忆
          </button>
        </>
      }
    >
      <label>
        适用范围
        <select
          className="input"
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
      <small>仅新建 Markdown 文件，不改已有笔记和全局配置。请勿输入凭据、身份信息或客户机密。</small>
      {error && (
        <div role="alert" className="notice warn">
          {error}
        </div>
      )}
    </Dialog>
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
    g = setup?.index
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
        <button className="bare accent" onClick={initialize}>
          {setup ? '补齐文档' : '初始化工程'}
        </button>
      </div>
      {setup ? (
        <>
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
        <p className="muted">现有工程仍保持原样。初始化后可检索代码和查看项目文档。</p>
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
