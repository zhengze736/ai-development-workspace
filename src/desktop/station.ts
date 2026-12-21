import { existsSync, readFileSync, writeFileSync, readdirSync, realpathSync } from 'node:fs'
import { basename, join, resolve, dirname, extname, isAbsolute } from 'node:path'
import { randomUUID } from 'node:crypto'
import { spawn, type ChildProcess } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import { homedir } from 'node:os'
import {
  software,
  clientSites,
  ueSteps,
  type LocalApp,
  type CameraBrief,
  type AppKind,
  type ToolResult,
  type ToolCommands,
  type ToolsOverview,
} from '../shared/station'
import {
  ensure,
  digest,
  redact,
  errorText,
  noLink,
  safeChild,
  save,
  readSmall,
  field,
  sensitive,
} from './files'
import { childEnv, terminate } from './processes'
import { integer, plain } from './meetings'
import type { Runner } from './runner'
import { sceneExchange } from './scene-bridge'
import { sampleScript } from './sketch-sample'
const allowed: Record<AppKind, string[]> = {
  comfy: ['ComfyUI.exe'],
  ue: ['UnrealEditor.exe'],
  sketch: ['SketchUp.exe'],
  cad: ['acad.exe'],
  photoshop: ['Photoshop.exe'],
  editing: ['JianyingPro.exe', 'CapCut.exe'],
  slicing: ['bambu-studio.exe', 'bambu_studio.exe'],
}
const program = (path: string) => {
  try {
    return (
      isAbsolute(path) &&
      !path.startsWith('\\\\') &&
      noLink(path).isFile() &&
      realpathSync.native(path).toLowerCase() === resolve(path).toLowerCase()
    )
  } catch {
    return false
  }
}
function subdirs(path: string, pattern: RegExp) {
  try {
    return readdirSync(path, { withFileTypes: true })
      .filter((x) => x.isDirectory() && !x.isSymbolicLink() && pattern.test(x.name))
      .slice(0, 20)
      .map((x) => join(path, x.name))
      .sort()
      .reverse()
  } catch {
    return []
  }
}
const portable = (root: string) =>
  program(join(root, 'python_embeded', 'python.exe')) && program(join(root, 'ComfyUI', 'main.py'))
export function appPath(kind: AppKind, base: string, chosen?: string) {
  if (!Object.hasOwn(software, kind)) throw Error('未登记此软件。')
  if (chosen) {
    if (kind === 'comfy' && portable(chosen)) return chosen
    if (
      allowed[kind].some((name) => name.toLowerCase() === basename(chosen).toLowerCase()) &&
      program(chosen)
    )
      return chosen
    throw Error('程序名或目录不匹配，请选择正确的安装位置。')
  }
  const pf = process.env.ProgramFiles || 'C:\\Program Files',
    local = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
  if (kind === 'comfy' && portable(join(base, 'ComfyUI_windows_portable')))
    return join(base, 'ComfyUI_windows_portable')
  const entries: Record<AppKind, string[]> = {
    sketch: subdirs(join(pf, 'SketchUp'), /^SketchUp 20\d\d$/i),
    ue: subdirs(join(pf, 'Epic Games'), /^UE_5\./i).map((p) => join(p, 'Engine', 'Binaries', 'Win64')),
    cad: subdirs(join(pf, 'Autodesk'), /^AutoCAD /i),
    photoshop: subdirs(join(pf, 'Adobe'), /^Adobe Photoshop/i),
    editing: [join(local, 'JianyingPro', 'Apps'), join(local, 'CapCut', 'Apps')],
    slicing: [join(pf, 'Bambu Studio')],
    comfy: [join(local, 'Programs', 'ComfyUI'), join(local, 'ComfyUI'), join(pf, 'ComfyUI')],
  }
  return entries[kind].flatMap((dir) => allowed[kind].map((name) => join(dir, name))).find(program)
}
async function api(port: number, path: string, data?: object, signal?: AbortSignal, file = false) {
  const abort = AbortSignal.timeout(file ? 20000 : 5500)
  const response = await fetch('http://127.0.0.1:' + integer(port, 1024, 65535) + path, {
    method: data ? 'POST' : 'GET',
    redirect: 'error',
    signal: signal ? AbortSignal.any([signal, abort]) : abort,
    headers: { 'Content-Type': 'application/json' },
    body: data ? JSON.stringify(data) : undefined,
  })
  if (!response.ok) throw Error('本机工具返回 HTTP ' + response.status)
  const chunks: Buffer[] = []
  let bytes = 0
  if (!response.body) throw Error('本机服务没有返回数据。')
  for await (const block of response.body as unknown as AsyncIterable<Uint8Array>) {
    bytes += block.length
    if (bytes > (file ? 16 * 1024 * 1024 : 3 * 1024 * 1024)) throw Error('工具结果过大。')
    chunks.push(Buffer.from(block))
  }
  const raw = Buffer.concat(chunks)
  return file ? raw : JSON.parse(raw.toString('utf8'))
}
export function makeWorkflow(prompt: string, model: string, key: string) {
  return {
    '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: model } },
    '2': { class_type: 'CLIPTextEncode', inputs: { text: prompt, clip: ['1', 1] } },
    '3': {
      class_type: 'CLIPTextEncode',
      inputs: { text: 'text, logo, watermark, noise, blurry', clip: ['1', 1] },
    },
    '4': { class_type: 'EmptyLatentImage', inputs: { width: 512, height: 512, batch_size: 1 } },
    '5': {
      class_type: 'KSampler',
      inputs: {
        seed: Math.floor(Math.random() * 100000000),
        steps: 12,
        cfg: 6.5,
        sampler_name: 'euler',
        scheduler: 'normal',
        denoise: 1,
        model: ['1', 0],
        positive: ['2', 0],
        negative: ['3', 0],
        latent_image: ['4', 0],
      },
    },
    '6': { class_type: 'VAEDecode', inputs: { samples: ['5', 0], vae: ['1', 2] } },
    '7': { class_type: 'SaveImage', inputs: { images: ['6', 0], filename_prefix: 'ADW_' + key } },
  }
}
const names = { comfy: '出图', sketch: '尺寸验证', file: '文件交接', ue: '场景验证' }
export function checkStationReceipt(item: ToolResult, packet: Record<string, unknown>) {
  if (packet.id !== item.id || packet.kind !== item.kind || packet.requestHash !== item.link)
    throw Error('回执与原投递不匹配。')
  if (!['received', 'running', 'completed'].includes(String(packet.status))) throw Error('回执状态无效。')
  if (packet.status !== 'completed')
    return {
      state: packet.status === 'received' ? ('received' as const) : ('running' as const),
      detail: '已接单，尚未交回成果。',
    }
  const name = field(packet.file, 180, '成果文件')
  if (
    name.includes('/') ||
    name.includes('\\') ||
    sensitive(name) ||
    name.startsWith('.') ||
    /^(?:request|receipt|现场核对|操作指引)\./i.test(name)
  )
    throw Error('成果需保存在本次目录内。')
  if (item.view) {
    const v = item.view
    if (
      name !== 'result.png' ||
      packet.stage !== v.stage ||
      packet.camera !== v.camera ||
      packet.units !== v.units ||
      packet.projection !== v.projection
    )
      throw Error('图片阶段、机位、投影或单位不一致，需按本次投递交回 result.png。')
  }
  if (item.kind === 'sketch') {
    const dims = packet.dimensions
    if (
      !Array.isArray(dims) ||
      dims.length !== 3 ||
      !dims.every((n, i) => Number.isFinite(n) && Math.abs(n - [100, 60, 20][i]) <= 0.1) ||
      packet.units !== 'mm' ||
      packet.reopened !== true ||
      name !== 'sample.skp'
    )
      throw Error('模型必须重开并按毫米核对三个轴向尺寸。')
  } else if (!/\.(?:json|txt|md|png|jpe?g|pdf|csv)$/i.test(name)) throw Error('不支持该类型的回执文件。')
  const file = safeChild(item.folder, name)
  const stat = noLink(file)
  if (!stat.isFile() || !stat.size || stat.size > 32 * 1024 * 1024 || stat.mtimeMs + 2000 < item.started)
    throw Error('文件为空、过期或体积过大。')
  const raw = readFileSync(file)
  if (digest(raw) !== packet.sha256) throw Error('文件摘要不匹配。')
  if (extname(name) === '.json') JSON.parse(raw.toString())
  if (item.kind === 'sketch') {
    const preview = safeChild(item.folder, 'preview.png')
    if (
      noLink(preview).size > 12 * 1024 * 1024 ||
      !readFileSync(preview).subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    )
      throw Error('缺少模型预览。')
  }
  return {
    state: 'verified' as const,
    file: name,
    hash: String(packet.sha256),
    detail:
      item.kind === 'sketch'
        ? '脚本回执、模型文件摘要和重开尺寸一致，需人工确认画面。'
        : '已核对任务号和文件摘要，内容仍需复核。',
  }
}

export class Station {
  private session = new Map<AppKind, LocalApp>()
  private queue = Promise.resolve()
  private pendingImages = new Set<string>()
  private currentImage?: string
  private active = new Map<string, AbortController>()
  private child?: ChildProcess
  private starting = false
  private closed = false
  private readonly generation = new Map<AppKind, number>()
  private savedPort() {
    return this.r.db.get<number>('setting', 'comfyPort') || 8188
  }
  get busy() {
    return !!this.active.size
  }
  get voiceProject() {
    const file = join(this.base, 'Pipecat-Unreal-Demo', 'PipecatDemo.uproject')
    return program(file) ? file : undefined
  }
  constructor(
    private r: Runner,
    private base: string,
    private notify: (id: string) => void,
    private imageCheck: (bytes: Buffer, general?: boolean) => boolean,
  ) {
    for (const row of this.r.db.list<ToolResult>('station'))
      if (['queued', 'running'].includes(row.state) && row.kind === 'comfy')
        this.update(row, 'unknown', '程序上次退出，先核对原队列，未重新提交。')
  }
  info(id: AppKind): LocalApp {
    let file: string | undefined
    try {
      file = appPath(id, this.base, this.r.db.get('software', id))
    } catch {
      file = appPath(id, this.base)
    }
    const prev = this.session.get(id)
    if (prev && prev.file === file) return { ...prev, running: id === 'comfy' && !!this.child }
    const origin = file ? (this.r.db.get('software', id) === file ? '指定位置' : '标准位置') : undefined
    return {
      id,
      file,
      origin,
      connected: false,
      detail: file ? '已找到，待连接' : '未检测到，安装后请一键连接。',
    }
  }
  status(): ToolsOverview {
    return {
      apps: (Object.keys(software) as AppKind[]).map((id) => this.info(id)),
      port: this.savedPort(),
      example: this.voiceProject,
      history: this.r.db
        .list<ToolResult>('station')
        .sort((a, b) => b.updated - a.updated)
        .slice(0, 80),
    }
  }
  async pick(id: AppKind, file: string) {
    const path = appPath(id, this.base, file)!
    this.r.db.set('software', id, path)
    this.session.delete(id)
    return this.connect(id)
  }
  async connect(id: AppKind, port = this.savedPort()) {
    integer(port, 1024, 65535)
    const generation = (this.generation.get(id) || 0) + 1
    this.generation.set(id, generation)
    this.session.delete(id)
    const item = this.info(id)
    item.time = Date.now()
    if (id === 'comfy') {
      try {
        const stats = await api(port, '/system_stats')
        if (typeof stats?.system?.comfyui_version !== 'string' || !Array.isArray(stats.devices))
          throw Error('非 ComfyUI 服务')
        const modelInfo = await api(port, '/object_info/CheckpointLoaderSimple')
        const models = modelInfo?.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0]
        if (!Array.isArray(models)) throw Error('缺少可用检查点列表。')
        item.models = models
          .filter(
            (x: unknown) => typeof x === 'string' && /^[^:]*\.safetensors$/i.test(x) && !x.includes('..'),
          )
          .slice(0, 60)
        item.version = plain(stats.system.comfyui_version, 60, '服务版本')
        item.connected = true
        item.detail = item.models?.length
          ? '已连接本机服务 · ' + item.version
          : '已连接，请先配置 safetensors 模型。'
        if (!this.closed && this.generation.get(id) === generation)
          this.r.db.set('setting', 'comfyPort', port)
      } catch {
        item.detail = item.file
          ? '已找到，请先启动本机 ComfyUI 并核对端口。'
          : '未连接。请先安装并启动本机服务。'
      }
    } else if (item.file) {
      item.connected = true
      item.detail = '已关联本机程序 · 手动启动，运行结果另验。'
      item.version = item.file.match(/(?:20\d\d|UE_5\.\d+)/)?.[0]
    }
    if (this.closed) throw Error('工作台正在退出。')
    if (this.generation.get(id) !== generation) return this.info(id)
    if (item.connected && !item.file) item.origin = '本机服务'
    this.session.set(id, item)
    this.notify('tools')
    return this.info(id)
  }
  async start(kind: AppKind, sample = false, port = this.savedPort()) {
    const info = this.info(kind)
    if (!info.file) throw Error('请先安装，再点一键连接或指定安装路径。')
    const exe = appPath(kind, this.base, info.file)!
    if (kind === 'comfy' && portable(exe)) {
      if (this.child || this.busy || this.starting) throw Error('本次启动的服务仍在运行。')
      integer(port, 1024, 65535)
      this.starting = true
      try {
        const active = await this.connect('comfy', port)
        if (active.connected) return active
        if (this.closed) throw Error('工作台正在退出。')
        const file = join(exe, 'python_embeded', 'python.exe')
        const child = spawn(
          file,
          [
            '-s',
            'ComfyUI/main.py',
            '--windows-standalone-build',
            '--listen',
            '127.0.0.1',
            '--port',
            String(port),
            '--disable-auto-launch',
            '--disable-all-custom-nodes',
            '--offline',
          ],
          { cwd: exe, env: childEnv(), stdio: 'ignore', windowsHide: true },
        )
        this.child = child
        const clear = () => {
          if (this.child === child) {
            this.child = undefined
            this.session.delete(kind)
            this.notify('tools')
          }
        }
        child.once('error', clear)
        child.once('exit', clear)
        for (let i = 0; i < 35 && this.child; i++) {
          await wait(1200)
          if (this.child !== child || this.closed) break
          const latest = await this.connect(kind, port)
          if (latest.connected) return latest
        }
        throw Error('服务启动未确认。请检查驱动或端口后重新连接。')
      } finally {
        this.starting = false
      }
    }
    if (sample && (!this.voiceProject || kind !== 'ue')) throw Error('缺少 UE 测试工程。')
    const child = spawn(exe, sample ? [this.voiceProject!] : [], {
      cwd: dirname(exe),
      stdio: 'ignore',
      shell: false,
      detached: true,
      windowsHide: false,
    })
    await new Promise<void>((ok, bad) => {
      child.once('spawn', ok)
      child.once('error', bad)
    })
    child.unref()
    return { ...info, detail: '已请求启动，请在对应应用中登录并操作。' }
  }
  stop() {
    if (this.busy) throw Error('工具任务执行中，请先取消或等待。')
    if (!this.child) throw Error('仅能关闭本工作台启动的服务。')
    this.generation.set('comfy', (this.generation.get('comfy') || 0) + 1)
    terminate(this.child)
    this.child = undefined
    this.session.delete('comfy')
  }
  close() {
    if (this.closed) return
    this.closed = true
    for (const c of this.active.values()) c.abort()
    if (this.child) terminate(this.child)
  }
  private update(row: ToolResult, state: ToolResult['state'], detail: string) {
    if (this.closed) return
    row.state = state
    row.detail = redact(detail).slice(0, 450)
    row.updated = Date.now()
    this.r.db.set('station', row.id, row)
    this.notify('tools')
  }
  get(id: string) {
    const row = this.r.db.get<ToolResult>('station', id)
    if (!row) throw Error('没有找到本次工具记录。')
    return row
  }
  private sceneInput(raw: CameraBrief, task?: string): CameraBrief {
    if (
      !['white', 'final'].includes(raw.stage) ||
      !['透视', '正交'].includes(raw.projection) ||
      !['mm', 'cm', 'm'].includes(raw.units)
    )
      throw Error('请核对交付阶段、投影和单位。')
    const view: CameraBrief = {
      stage: raw.stage,
      projection: raw.projection,
      units: raw.units,
      source: plain(raw.source, 160, '设计源文件及版本'),
      camera: plain(raw.camera, 340, '固定机位'),
      material: plain(raw.material, 300, '材质'),
      lighting: plain(raw.lighting, 300, '灯光'),
      structure: plain(raw.structure, 680, '结构清单'),
    }
    if (raw.stage === 'final') {
      if (!raw.reference) throw Error('请先选择已核验的白模图。')
      const ref = this.get(raw.reference)
      if (
        ref.kind !== 'file' ||
        ref.state !== 'verified' ||
        ref.task !== task ||
        ref.view?.stage !== 'white' ||
        ref.file !== 'result.png' ||
        !ref.hash
      )
        throw Error('请使用同一任务下已核验的白模图。')
      const path = safeChild(ref.folder, 'result.png')
      if (
        noLink(path).size > 16 * 1024 * 1024 ||
        digest(readFileSync(path)) !== ref.hash ||
        digest(readSmall(safeChild(ref.folder, 'request.json'))) !== ref.link ||
        digest(readSmall(safeChild(ref.folder, 'receipt.json'))) !== ref.receiptHash
      )
        throw Error('白模依据已改变，请先重新核对。')
      if (
        ref.view.camera !== view.camera ||
        ref.view.units !== view.units ||
        ref.view.projection !== view.projection
      )
        throw Error('请与白模使用相同机位、投影和单位。')
      view.reference = ref.id
    }
    return view
  }
  async run(data: ToolCommands['stationRun'][0]) {
    const kind = data.kind
    if (!Object.hasOwn(names, kind) || data.approved !== true) throw Error('请先核对本次操作。')
    if (data.task) this.r.db.task(data.task)
    const text = plain(data.content, 1500, '任务说明', kind === 'sketch')
    const view = kind === 'file' && data.view ? this.sceneInput(data.view, data.task) : undefined
    if (kind === 'comfy' && this.pendingImages.size >= 4)
      throw Error('本机出图最多保留 4 项在途任务。请等待或取消。')
    const id = randomUUID(),
      stamp = Date.now()
    const folder = ensure(safeChild(this.r.lib.home, '16 工具成果/' + names[kind] + '-' + id.slice(0, 12)))
    const row: ToolResult = {
      id,
      kind,
      started: stamp,
      updated: stamp,
      folder,
      state: 'queued',
      view,
      title: text.slice(0, 74) || '100 × 60 × 20 毫米长方体',
      task: data.task,
      detail: '',
    }
    if (kind === 'comfy') {
      const model = plain(data.model, 240, '模型文件')
      const port = integer(data.port, 1024, 65535)
      if (!this.info('comfy').models?.includes(model) || port !== this.savedPort())
        throw Error('请先一键连接并核对模型。')
      const controller = new AbortController()
      this.active.set(id, controller)
      row.link = String(port)
      row.model = model
      this.update(row, 'queued', this.pendingImages.size ? '等待上一项出图结束' : '等待本机工作流')
      this.pendingImages.add(id)
      this.queue = this.queue
        .then(async () => {
          if (controller.signal.aborted) return
          this.currentImage = id
          if (this.savedPort() !== port) throw Error('当前端口已改变，请重新确认目标。')
          await this.draw(row, text, model, port, controller.signal)
        })
        .catch((e) =>
          this.update(
            row,
            controller.signal.aborted ? 'cancelled' : 'error',
            controller.signal.aborted ? '已停止等待。运行中的外部作业可能仍在完成。' : errorText(e),
          ),
        )
        .finally(() => {
          this.active.delete(id)
          this.pendingImages.delete(id)
          if (this.currentImage === id) this.currentImage = undefined
        })
    } else {
      const req = {
        version: 1,
        id,
        kind,
        projectTask: data.task,
        view,
        request: text,
        scope: '本机交接，禁止自动发布或操作硬件',
        group: kind === 'ue' ? plain(data.group || 'adw-local', 64, '场景分组') : undefined,
        dimensions: kind === 'sketch' ? [100, 60, 20] : undefined,
        units: kind === 'sketch' ? 'mm' : undefined,
      }
      const raw = JSON.stringify(req, null, 2)
      row.link = digest(raw)
      save(join(folder, 'request.json'), raw)
      save(
        join(folder, '操作指引.md'),
        '# 本次交接\n\n接收方将 receipt.json 写到同一目录。保留 id、kind、requestHash，状态按 received、running、completed 更新。成果文件名使用当前目录下的文件名。下列为示例，不能当作实际回执。\n\n' +
          JSON.stringify(
            {
              id,
              kind,
              requestHash: row.link,
              status: 'completed',
              file: view ? 'result.png' : 'result.json',
              ...(view
                ? { stage: view.stage, camera: view.camera, projection: view.projection, units: view.units }
                : {}),
              sha256: '成果文件 SHA-256',
            },
            null,
            2,
          ),
      )
      if (kind === 'sketch')
        writeFileSync(join(folder, 'verify-box.rb'), sampleScript(id, row.link), { flag: 'wx' })
      this.update(
        row,
        'sent',
        kind === 'sketch'
          ? '验证脚本已生成。请在空白 SketchUp 工程中加载，完成后核对回执。'
          : '已生成本机投递单，未自动确认接单。',
      )
    }
    return id
  }
  private async draw(row: ToolResult, text: string, model: string, port: number, signal: AbortSignal) {
    const current = await this.connect('comfy', port)
    signal.throwIfAborted()
    if (!current.connected || !current.models?.includes(model))
      throw Error('服务或模型已变化，请重新连接并选择模型。')
    const workflow = makeWorkflow(text, model, row.id)
    save(join(row.folder, 'workflow.json'), JSON.stringify(workflow, null, 2))
    const result = await api(port, '/prompt', { client_id: row.id, prompt: workflow }, signal)
    if (!/^[a-z0-9-]{8,90}$/i.test(result.prompt_id)) throw Error('缺少作业编号。')
    row.job = result.prompt_id
    this.update(row, 'queued', '已取得本机作业编号。')
    for (let i = 0; i < 600; i++) {
      await wait(950, undefined, { signal })
      const receipt = await this.checkImage(row, port, signal)
      if (receipt) return
      if (row.state === 'queued' && i % 2 === 0) {
        const q = await api(port, '/queue', undefined, signal)
        if (q.queue_running?.some((x: unknown[]) => x[1] === row.job))
          this.update(row, 'running', '本机正在生成图片。')
      }
    }
    throw Error('等待超时，可凭原作业号重新核对。')
  }
  private async checkImage(row: ToolResult, port: number, signal?: AbortSignal) {
    const record = (await api(port, '/history/' + row.job, undefined, signal))[row.job!]
    if (!record) return false
    if (record.status?.status_str === 'error') throw Error('本机工作流执行失败，请核对模型和显存。')
    const image = record.outputs?.['7']?.images?.[0]
    if (
      !image ||
      !record.status?.completed ||
      image.type !== 'output' ||
      typeof image.filename !== 'string' ||
      !image.filename.startsWith('ADW_' + row.id + '_') ||
      !image.filename.endsWith('.png') ||
      /[\\/]/.test(image.filename) ||
      image.subfolder
    )
      throw Error('返回文件与本次输出不一致。')
    const buf: Buffer = await api(
      port,
      '/view?' + new URLSearchParams({ filename: image.filename, type: 'output' }),
      undefined,
      signal,
      true,
    )
    if (!Buffer.isBuffer(buf) || !this.imageCheck(buf)) throw Error('输出不是可解码的 512 像素 PNG。')
    row.file = 'result.png'
    row.hash = digest(buf)
    writeFileSync(safeChild(row.folder, row.file), buf, { flag: 'wx' })
    this.update(row, 'verified', '已核对本次作业、图片尺寸和可解码性，视觉质量请人工复核。')
    return true
  }
  async cancel(id: string) {
    const row = this.get(id)
    const c = this.active.get(id)
    if (!c) throw Error('当前任务已经结束。')
    if (row.kind !== 'comfy') throw Error('仅能取消本机出图。')
    c.abort()
    if (this.pendingImages.has(id) && this.currentImage !== id) {
      this.pendingImages.delete(id)
      this.active.delete(id)
      this.update(row, 'cancelled', '已从本机等待队列移除，没有提交给服务。')
      return
    }
    if (row.job && row.state === 'queued')
      await api(Number(row.link), '/queue', { delete: [row.job] }).catch(() => {})
  }
  bind(id: string, task: string) {
    const row = this.get(id)
    this.r.db.task(task)
    if (row.task || this.active.has(id)) throw Error('运行中或已经关联。')
    if (row.view) throw Error('固定机位交接请在创建时选定关联任务。')
    this.r.db.set('station', id, { ...row, task })
    this.notify(task)
  }
  async refresh(id: string) {
    const row = this.get(id)
    if (this.active.has(id)) return row
    if (row.file && row.hash) {
      const file = safeChild(row.folder, row.file)
      if (noLink(file).size > 32 * 1024 * 1024 || digest(readFileSync(file)) !== row.hash) {
        this.update(row, 'error', '成果已变化，请核对原版本。')
        return row
      }
    }
    if (row.kind === 'comfy') {
      if (row.job && !row.file && !(await this.checkImage(row, Number(row.link))))
        this.update(row, 'unknown', '尚未找到原作业结果，不重复提交。')
      return row
    }
    const raw = readSmall(safeChild(row.folder, 'request.json'))
    if (digest(raw) !== row.link) throw Error('原任务单已变化，请重新投递。')
    const receipt = safeChild(row.folder, 'receipt.json')
    if (!existsSync(receipt)) throw Error('尚未收到 receipt.json。')
    const rawReceipt = readSmall(receipt)
    const patch = checkStationReceipt(row, JSON.parse(rawReceipt))
    if (patch.state === 'verified' && row.view) {
      this.sceneInput(row.view, row.task)
      const picture = safeChild(row.folder, patch.file)
      if (noLink(picture).size > 16 * 1024 * 1024 || !this.imageCheck(readFileSync(picture), true))
        throw Error('需要可解码的 PNG 视图，最大 16 MB。')
      if (row.view.reference && this.get(row.view.reference).hash === patch.hash)
        throw Error('请交回本轮最终效果，不能重复使用白模文件。')
    }
    if (row.state === 'verified' && patch.state !== 'verified') throw Error('旧回执无法覆盖已核验结果。')
    if (row.state === 'running' && patch.state === 'received') throw Error('收到过期接单记录。')
    if (patch.state === 'verified' && row.file && row.hash !== patch.hash) throw Error('成果版本变更。')
    if (patch.state === 'verified') row.receiptHash = digest(rawReceipt)
    Object.assign(row, patch)
    this.update(
      row,
      patch.state,
      row.kind === 'ue' ? '技术回执已核对。实机画面和声音需现场复核。' : patch.detail,
    )
    return row
  }
  async scene(data: ToolCommands['stationScene'][0]) {
    const row = this.get(data.id)
    if (this.active.has(row.id)) throw Error('本次定位仍在等待回执，请勿重复发送。')
    const control = new AbortController()
    this.active.set(row.id, control)
    row.scene = undefined
    row.device = undefined
    const verified = row.state === 'verified'
    this.update(row, 'waiting', '正等待本次定位。上次现场核验不再适用。')
    try {
      const reply = await sceneExchange(row, {
        id: data.id,
        port: data.port,
        device: data.device,
        approved: data.approved,
        signal: control.signal,
      })
      row.scene = { request: reply.key, time: Date.now(), hash: reply.hash, simulated: reply.simulated }
      this.update(
        row,
        verified ? 'verified' : 'received',
        reply.simulated ? '仅模拟端回执，不作为实机验收。' : '已确认分组和执行回执，镜头画面仍需人工核实。',
      )
      return row
    } catch (e) {
      this.update(row, 'unknown', errorText(e))
      throw e
    } finally {
      this.active.delete(row.id)
    }
  }
  device(data: ToolCommands['stationDevice'][0]) {
    const row = this.get(data.id)
    if (this.active.has(row.id)) throw Error('请在收到本次回执后记录。')
    if (row.kind !== 'ue' || !Array.isArray(data.items) || data.items.length !== ueSteps.length)
      throw Error('请核对 UE 场景和语音清单。')
    const machine = plain(data.machine, 100, '测试环境与版本')
    const list = data.items.map((item, i) => {
      if (item.step !== ueSteps[i] || !['pass', 'fail', 'pending'].includes(item.result))
        throw Error('检查项不匹配。')
      return { ...item, note: plain(item.note, 340, '现场依据', item.result === 'pending') }
    })
    const count = list.filter((x) => x.result === 'pass').length
    const receipt = '现场核对-' + randomUUID().slice(0, 8) + '.json'
    const record = JSON.stringify(
      { machine, request: row.id, scene: row.scene?.request, manual: true, items: list },
      null,
      2,
    )
    save(safeChild(row.folder, receipt), record)
    row.device = { machine, items: list, receipt, time: Date.now(), hash: digest(record) }
    this.update(
      row,
      row.state,
      '人工记录 · ' +
        count +
        '/' +
        list.length +
        ' 项通过。' +
        (count === list.length ? '请连同本次任务回执核对。' : '实机尚未全部通过。'),
    )
    return row
  }
}
export { software, clientSites }
