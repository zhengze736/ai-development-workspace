import { useEffect, useState } from 'react'
import {
  Wrench,
  RefreshCw,
  ExternalLink,
  FolderOpen,
  Play,
  ImagePlus,
  Box,
  Radio,
  FileUp,
  Copy,
} from 'lucide-react'
import { call, CheckBox, Dialog, stamp, useApp } from './ui'
import {
  software,
  toolRoles,
  type CameraBrief,
  toolLabel,
  ueSteps,
  type ToolResult,
  type ToolsOverview,
  type DeviceResult,
} from '../shared/station'
import './coordination.css'

export function ToolAccess() {
  const { modal } = useApp()
  return (
    <button className="btn" onClick={() => modal(<StationDialog />)}>
      <Wrench size={15} />
      本机工具
    </button>
  )
}
function Device({ row, done }: { row: ToolResult; done: () => void }) {
  const { tryRun } = useApp()
  const [machine, set] = useState(row.device?.machine || '')
  const [port, changePort] = useState(''),
    [device, setDevice] = useState(''),
    [sending, send] = useState(false)
  const [items, change] = useState<DeviceResult[]>(
    row.device?.items || ueSteps.map((step) => ({ step, result: 'pending', note: '' })),
  )
  return (
    <>
      <details>
        <summary>本机 WebSocket 定位</summary>
        <div className="co-stack">
          <small>仅连接本机 /adw-test 测试桥，需由项目适配协议。回执只确认消息与执行，不证明画面到位。</small>
          <div className="co-line">
            <input
              className="input"
              aria-label="本机 WS 端口"
              type="number"
              value={port}
              onChange={(e) => changePort(e.target.value)}
              placeholder="本机端口"
            />
            <input
              className="input"
              aria-label="定位设备编号"
              value={device}
              onChange={(e) => setDevice(e.target.value)}
              placeholder="设备编号"
            />
            <button
              disabled={!port || !device || sending}
              className="btn"
              onClick={() =>
                tryRun(async () => {
                  send(true)
                  try {
                    await call('stationScene', { id: row.id, approved: true, port: Number(port), device })
                    done()
                  } finally {
                    send(false)
                  }
                })
              }
            >
              {sending ? '等待回执…' : '发送一次测试定位'}
            </button>
          </div>
          {row.scene && (
            <small>
              {row.scene.simulated ? '仅模拟回执，不能通过实机验收' : '已回执'} · {row.scene.request}
            </small>
          )}
        </div>
      </details>
      <details>
        <summary>记录 UE 与语音实机结果</summary>
        <div className="co-stack">
          <input
            className="input"
            value={machine}
            aria-label="设备与版本"
            placeholder="测试设备、版本和场景分组"
            onChange={(e) => set(e.target.value)}
          />
          {items.map((x, i) => (
            <div key={x.step} className="co-device">
              <span>{x.step}</span>
              <select
                className="input"
                aria-label={x.step + '结果'}
                value={x.result}
                onChange={(e) =>
                  change((prev) =>
                    prev.map((v, j) =>
                      j === i ? { ...v, result: e.target.value as DeviceResult['result'] } : v,
                    ),
                  )
                }
              >
                <option value="pending">待验</option>
                <option value="pass">通过</option>
                <option value="fail">失败</option>
              </select>
              <input
                className="input"
                aria-label={x.step + '依据'}
                value={x.note}
                placeholder="实测依据或证据文件名"
                onChange={(e) =>
                  change((prev) => prev.map((v, j) => (j === i ? { ...v, note: e.target.value } : v)))
                }
              />
            </div>
          ))}
          <button
            className="btn"
            onClick={() =>
              tryRun(async () => {
                await call('stationDevice', { id: row.id, machine, items })
                done()
              })
            }
          >
            保存现场记录
          </button>
        </div>
      </details>
    </>
  )
}
const blankView: CameraBrief = {
  stage: 'white',
  source: '',
  camera: '',
  projection: '透视',
  units: 'mm',
  material: '',
  lighting: '',
  structure: '',
}
function CameraInput({
  view,
  change,
  past,
}: {
  view?: CameraBrief
  change: (v?: CameraBrief) => void
  past: ToolResult[]
}) {
  const patch = (v: Partial<CameraBrief>) => change({ ...blankView, ...view, ...v })
  const mode = view?.stage || 'none'
  const linked = mode === 'final'
  const field = (
    key: 'source' | 'camera' | 'material' | 'lighting' | 'structure',
    name: string,
    hint: string,
  ) => (
    <label className="co-field">
      <span>{name}</span>
      <input
        className="input"
        aria-label={name}
        value={view?.[key] || ''}
        disabled={key === 'camera' && linked}
        placeholder={hint}
        onChange={(e) => patch({ [key]: e.target.value })}
      />
    </label>
  )
  return (
    <div className="co-stack">
      <label className="co-field">
        <span>交接类型</span>
        <select
          className="input"
          aria-label="交接类型"
          value={mode}
          onChange={(e) => {
            const v = e.target.value
            change(v === 'none' ? undefined : { ...blankView, stage: v === 'white' ? 'white' : 'final' })
          }}
        >
          <option value="none">普通文件</option>
          <option value="white">白模与固定机位</option>
          <option value="final">同机位最终效果</option>
        </select>
      </label>
      {view && (
        <>
          {linked && (
            <label className="co-field">
              <span>参照白模</span>
              <select
                className="input"
                value={view.reference || ''}
                onChange={(e) => {
                  const row = past.find((x) => x.id === e.target.value)
                  change({
                    ...blankView,
                    ...row?.view,
                    stage: 'final',
                    material: '',
                    lighting: '',
                    reference: row?.id,
                  })
                }}
              >
                <option value="">{past.length ? '选择已核验白模' : '当前任务没有已核验白模'}</option>
                {past.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.title} · {row.view?.camera}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="co-grid">
            {field('source', '设计源文件及版本', '源文件名与版本，不自动读取')}
            {field('camera', '固定机位', '编号、位置、目标、视角或比例')}
            <label className="co-field">
              <span>投影</span>
              <select
                className="input"
                disabled={linked}
                value={view.projection}
                onChange={(e) => patch({ projection: e.target.value as CameraBrief['projection'] })}
              >
                <option>透视</option>
                <option>正交</option>
              </select>
            </label>
            <label className="co-field">
              <span>场景单位</span>
              <select
                className="input"
                disabled={linked}
                value={view.units}
                onChange={(e) => patch({ units: e.target.value as CameraBrief['units'] })}
              >
                <option>mm</option>
                <option>cm</option>
                <option>m</option>
              </select>
            </label>
            {field('material', '材质', '白模可写统一素色')}
            {field('lighting', '灯光', '主光、环境与方向')}
          </div>
          {field('structure', '结构清单', '应保留的构件和空间关系')}
          <small>
            按机位交回 result.png 和回执。源文件手工交接，画面由本人确认。请在提交前选择关联任务。
          </small>
        </>
      )}
    </div>
  )
}
function StationDialog() {
  const { modal, toast, state } = useApp()
  const [snapshot, set] = useState<ToolsOverview>()
  const [tab, select] = useState('apps')
  const [port, change] = useState(8188)
  const [filter, filterApps] = useState('')
  const [view, editView] = useState<CameraBrief>()
  const [busy, mark] = useState(''),
    [warning, fail] = useState('')
  const [kind, choose] = useState<ToolResult['kind']>('comfy')
  const [model, pick] = useState(''),
    [prompt, write] = useState(''),
    [group, setGroup] = useState('adw-local')
  const [approved, approve] = useState(false),
    [task, setTask] = useState('')
  const [picture, show] = useState<{ id: string; source: string }>()
  async function sync(initial = false) {
    const data = await call('appsStatus')
    set(data)
    if (initial) change(data.port)
  }
  useEffect(() => {
    void sync(true).catch((e) => fail(e.message))
    return window.workspace.listen((key) => {
      if (key === 'tools') void sync().catch((e) => fail(e.message))
    })
  }, [])
  const run = async (name: string, fn: () => Promise<unknown>) => {
    if (busy) return
    fail('')
    mark(name)
    try {
      await fn()
      await sync()
    } catch (e) {
      fail((e as Error).message)
    } finally {
      mark('')
    }
  }
  const comfy = snapshot?.apps.find((x) => x.id === 'comfy')
  const ready = !!comfy?.connected && !!comfy.models?.length && snapshot?.port === port
  function reset() {
    approve(false)
    write('')
    editView(undefined)
    pick('')
    show(undefined)
  }
  const create = () =>
    run('run', async () => {
      await call('stationRun', {
        kind,
        approved,
        task: task || undefined,
        content: prompt,
        view: kind === 'file' ? view : undefined,
        port,
        model: model || comfy?.models?.[0],
        group,
      })
      reset()
      select('history')
    })
  const act = (r: ToolResult, how: 'copy' | 'preview' | 'folder') =>
    run('item', async () => {
      const value = await call('stationLocate', { id: r.id, how })
      if (how === 'copy') toast('已复制。仅在 SketchUp 空白测试模型的 Ruby 控制台中执行。')
      if (how === 'preview') show({ id: r.id, source: value })
    })
  return (
    <Dialog
      title="本机工具"
      wide
      onClose={() => modal(null)}
      footer={
        <>
          {warning && (
            <span role="alert" className="co-error">
              {warning}
            </span>
          )}
          <button className="btn" onClick={() => modal(null)}>
            关闭
          </button>
          {tab === 'work' && (
            <button
              disabled={
                !!busy || !approved || (kind === 'comfy' && !ready) || (kind !== 'sketch' && !prompt.trim())
              }
              className="btn primary"
              onClick={create}
            >
              {kind === 'comfy' ? '提交出图' : kind === 'sketch' ? '生成验证脚本' : '生成投递单'}
            </button>
          )}
        </>
      }
    >
      <div className="co-stack">
        <div className="co-flex">
          <div className="seg">
            {Object.entries({ apps: '软件连接', work: '新建工具任务', history: '成果与回执' }).map(
              ([id, s]) => (
                <button
                  key={id}
                  className={tab === id ? 'on' : ''}
                  onClick={() => {
                    select(id)
                    fail('')
                  }}
                >
                  {s}
                </button>
              ),
            )}
          </div>
          <span className="spacer" />
          {busy && <small>正在处理…</small>}
        </div>
        {tab === 'apps' && (
          <>
            <div className="co-flex">
              <select
                aria-label="按岗位筛选软件"
                value={filter}
                className="input co-auto"
                onChange={(e) => filterApps(e.target.value)}
              >
                <option value="">全部软件</option>
                {Object.keys(toolRoles).map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
              <span className="spacer" />
              {(!filter || toolRoles[filter]?.includes('comfy')) && (
                <>
                  <small>ComfyUI 本机端口</small>
                  <input
                    aria-label="ComfyUI 本机端口"
                    className="input co-port"
                    type="number"
                    min={1024}
                    max={65535}
                    value={port}
                    onChange={(e) => {
                      change(Number(e.target.value))
                      approve(false)
                    }}
                  />
                </>
              )}
            </div>
            <div className="co-grid">
              {snapshot?.apps
                .filter((row) => !filter || toolRoles[filter]?.includes(row.id))
                .map((row) => {
                  const id = row.id
                  const ping = () =>
                    run('connect', async () => {
                      const result = await call('appConnect', {
                        kind: id,
                        port: id === 'comfy' ? port : undefined,
                      })
                      if (!result.connected) fail(result.detail)
                    })
                  return (
                    <section key={id} aria-label={software[id].label} className="co-fold co-stack">
                      <div className="co-flex">
                        <b>{software[id].label}</b>
                        <span className="spacer" />
                        <small className={row.connected ? 'co-green' : 'muted'}>
                          {row.connected
                            ? id === 'comfy'
                              ? '服务已连接'
                              : '已关联'
                            : row.file
                              ? '待连接'
                              : '未检测到'}
                        </small>
                      </div>
                      <small>
                        {row.connected
                          ? row.detail
                          : row.file
                            ? software[id].hint
                            : '未安装时请先到官网安装，完成后点一键连接。'}
                      </small>
                      {row.connected && id === 'comfy' && snapshot.port !== port && (
                        <small>当前连接端口 {snapshot.port}。修改端口后请重新连接。</small>
                      )}
                      {row.file && (
                        <details>
                          <summary>
                            {row.origin || '程序位置'}
                            {row.version ? ' · ' + row.version : ''}
                          </summary>
                          <small>{row.file}</small>
                        </details>
                      )}
                      <div className="co-flex">
                        <button className="btn compact" onClick={ping} disabled={!!busy}>
                          <RefreshCw size={14} />
                          一键连接
                        </button>
                        {!row.file && !row.connected && (
                          <button
                            className="bare accent"
                            onClick={() => run('site', () => call('appSite', id))}
                          >
                            <ExternalLink size={14} />
                            去官网安装
                          </button>
                        )}
                        {row.file && (id !== 'comfy' || !row.connected) && (
                          <button
                            className="bare accent"
                            disabled={!!busy}
                            onClick={() =>
                              run('app', () =>
                                call('appStart', { kind: id, port: id === 'comfy' ? port : undefined }),
                              )
                            }
                          >
                            <Play size={13} />
                            {id === 'comfy' ? '按需启动' : '打开程序'}
                          </button>
                        )}
                        <button
                          className="bare"
                          disabled={!!busy}
                          onClick={() => run('locate', () => call('appPick', id))}
                        >
                          {id === 'comfy' ? '选便携目录' : '指定程序'}
                        </button>
                        {row.running && (
                          <button
                            className="bare"
                            disabled={!!busy}
                            onClick={() => run('stop', () => call('appStop'))}
                          >
                            停止本机服务
                          </button>
                        )}
                        {id === 'comfy' && ready && (
                          <button
                            className="bare accent"
                            onClick={() => {
                              choose('comfy')
                              select('work')
                            }}
                          >
                            新建出图
                          </button>
                        )}
                      </div>
                    </section>
                  )
                })}
            </div>
            {snapshot?.example && (!filter || toolRoles[filter]?.includes('ue')) && (
              <div className="co-box">
                <b>已找到 Pipecat 语音示例工程</b>
                <small>{snapshot.example}</small>
                <small>需要 UE 5.8、C++ 构建工具、Pipecat 依赖和相应服务。工程存在不代表已经运行。</small>
                {snapshot.apps.find((x) => x.id === 'ue')?.file && (
                  <button
                    className="bare accent"
                    onClick={() => run('ue', () => call('appStart', { kind: 'ue', sample: true }))}
                  >
                    用编辑器打开示例
                  </button>
                )}
              </div>
            )}
            <p className="muted">
              应用由你安装并登录。自动化只对明确支持的工作流开放。其他工具使用手动交接。
            </p>
          </>
        )}
        {tab === 'work' && (
          <>
            <div className="co-members">
              {(
                [
                  ['comfy', '本机出图', ImagePlus],
                  ['sketch', '建模验证', Box],
                  ['ue', 'UE 联调', Radio],
                  ['file', '文件交接', FileUp],
                ] as const
              ).map(([id, label, Icon]) => (
                <button
                  key={id}
                  className={'co-member' + (kind === id ? ' chosen' : '')}
                  onClick={() => {
                    choose(id)
                    reset()
                  }}
                >
                  <Icon size={16} /> {label}
                </button>
              ))}
            </div>
            {kind === 'comfy' && ready && (
              <small>本机按提交顺序出图，最多 4 项。排队时可在成果与回执中取消。</small>
            )}
            {kind === 'file' && (
              <CameraInput
                view={view}
                change={(v) => {
                  editView(v)
                  approve(false)
                }}
                past={
                  snapshot?.history.filter(
                    (x) =>
                      x.state === 'verified' && x.view?.stage === 'white' && x.task === (task || undefined),
                  ) || []
                }
              />
            )}
            {kind === 'comfy' &&
              (ready ? (
                <label className="co-field">
                  <span>检查点 · 固定 512 × 512 单张工作流</span>
                  <select
                    aria-label="出图模型"
                    value={model || comfy?.models?.[0]}
                    className="input"
                    onChange={(e) => {
                      pick(e.target.value)
                      approve(false)
                    }}
                  >
                    {comfy?.models?.map((m) => (
                      <option key={m}>{m}</option>
                    ))}
                  </select>
                </label>
              ) : (
                <div className="notice warn">
                  请在软件连接中先连接 ComfyUI 并确认本机模型。
                  <button className="bare accent" onClick={() => select('apps')}>
                    去连接
                  </button>
                </div>
              ))}
            {kind === 'sketch' ? (
              <p>
                生成 100 × 60 × 20 毫米测试脚本。在空白 SketchUp
                测试工程加载后，脚本另存模型、重读尺寸并生成预览与回执。不会切片或操作打印机。
              </p>
            ) : (
              <textarea
                rows={4}
                className="input"
                aria-label="工具任务内容"
                value={prompt}
                onChange={(e) => {
                  write(e.target.value)
                  approve(false)
                }}
                placeholder={kind === 'comfy' ? '描述希望生成的画面…' : '写明预期产物、操作与核验要求…'}
              />
            )}
            {kind === 'ue' && (
              <label className="co-field">
                <span>项目分组</span>
                <input
                  className="input"
                  value={group}
                  onChange={(e) => {
                    setGroup(e.target.value)
                    approve(false)
                  }}
                />
              </label>
            )}
            <label className="co-field">
              <span>关联已有任务</span>
              <select
                className="input"
                aria-label="关联已有任务"
                value={task}
                onChange={(e) => {
                  setTask(e.target.value)
                  if (view?.stage === 'final') editView({ ...blankView, stage: 'final' })
                  approve(false)
                }}
              >
                <option value="">不关联</option>
                {state.tasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.project} / {t.title}
                  </option>
                ))}
              </select>
            </label>
            <CheckBox value={approved} onChange={approve}>
              {kind === 'comfy'
                ? '只向已连接的本机 ComfyUI 提交一次固定工作流'
                : '仅在本机创建交接文件，由我手动交给对应软件或接收方'}
            </CheckBox>
          </>
        )}
        {tab === 'history' && (
          <>
            {!snapshot?.history.length && <p className="muted">暂无工具任务。</p>}
            {snapshot?.history.map((row) => (
              <div className="co-fold" key={row.id}>
                <div className="co-flex">
                  <b>{row.title}</b>
                  <span className="spacer" />
                  <span>{toolLabel[row.state]}</span>
                </div>
                <small>
                  {stamp(row.updated, true)} · {row.detail}
                </small>
                <details>
                  <summary>编号与位置</summary>
                  <small>
                    {row.job || row.id} · {row.folder}
                  </small>
                  <small>{row.hash}</small>
                  {row.model && <small>模型 · {row.model}</small>}
                  {row.view && (
                    <small>
                      {row.view.stage === 'white' ? '白模' : '最终效果'} · {row.view.source} ·{' '}
                      {row.view.camera} · {row.view.projection} · {row.view.units}
                    </small>
                  )}
                </details>
                <div className="co-flex">
                  <button className="bare accent" onClick={() => act(row, 'folder')}>
                    <FolderOpen size={15} />
                    成果目录
                  </button>
                  <button
                    className="bare accent"
                    onClick={() => run('receipt', () => call('stationRefresh', row.id))}
                  >
                    核对回执
                  </button>
                  {row.kind === 'comfy' && ['queued', 'running'].includes(row.state) && (
                    <button
                      className="bare"
                      onClick={() => run('cancel', () => call('stationCancel', row.id))}
                    >
                      取消等待
                    </button>
                  )}
                  {row.kind === 'sketch' && row.state !== 'verified' && (
                    <button className="bare" onClick={() => act(row, 'copy')}>
                      <Copy size={14} />
                      复制加载命令
                    </button>
                  )}
                  {row.view?.reference && row.state === 'verified' && (
                    <button
                      className="bare accent"
                      onClick={() => act({ ...row, id: row.view!.reference! }, 'preview')}
                    >
                      查看参照白模
                    </button>
                  )}
                  {(row.kind === 'comfy' || row.view) && row.state === 'verified' && (
                    <button className="bare accent" onClick={() => act(row, 'preview')}>
                      查看图片
                    </button>
                  )}
                  {row.task && (
                    <small>关联 · {state.tasks.find((t) => t.id === row.task)?.title || '历史任务'}</small>
                  )}
                </div>
                {picture?.id === row.id && (
                  <img className="co-picture" src={picture.source} alt={row.title} />
                )}
                {!row.task &&
                  !row.view &&
                  !['running', 'queued'].includes(row.state) &&
                  !!state.tasks.length && (
                    <label className="co-field">
                      <span>补充关联任务</span>
                      <select
                        className="input"
                        defaultValue=""
                        aria-label="补充关联任务"
                        onChange={(e) => {
                          const taskId = e.currentTarget.value
                          if (taskId)
                            void run('bind', () => call('stationBind', { id: row.id, task: taskId }))
                        }}
                      >
                        <option value="">选择当前工程的记录</option>
                        {state.tasks.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.project} / {t.title}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                {row.kind === 'ue' && (
                  <Device key={row.scene?.request || row.id} row={row} done={() => void sync()} />
                )}
              </div>
            ))}
          </>
        )}
      </div>
    </Dialog>
  )
}
