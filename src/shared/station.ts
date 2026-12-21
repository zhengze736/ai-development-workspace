export const software = {
  comfy: {
    label: 'ComfyUI',
    url: 'https://www.comfy.org/download',
    hint: '本机出图 · 连接已启动的服务或选择便携目录',
  },
  sketch: {
    label: 'SketchUp',
    url: 'https://help.sketchup.com/en/downloading-sketchup',
    hint: '建模 · 需要桌面版和可用许可',
  },
  ue: {
    label: 'Unreal Engine',
    url: 'https://dev.epicgames.com/documentation/unreal-engine/install-unreal-engine',
    hint: '场景和语音 · 需要对应编辑器和工程环境',
  },
  cad: {
    label: 'AutoCAD',
    url: 'https://www.autodesk.com/products/autocad/overview',
    hint: '图纸 · 手工交接',
  },
  photoshop: {
    label: 'Photoshop',
    url: 'https://www.adobe.com/products/photoshop.html',
    hint: '设计文件 · 手工交接',
  },
  editing: { label: '剪映', url: 'https://www.capcut.cn/', hint: '视频 · 手工交接' },
  slicing: {
    label: 'Bambu Studio',
    url: 'https://bambulab.com/en/download/studio',
    hint: '切片预览 · 不会发起打印',
  },
} as const
export const clientSites = {
  codex: 'https://developers.openai.com/codex/cli/',
  deepseek: 'https://www.deepseek.com/harness/',
  antigravity: 'https://antigravity.google/download',
  local: 'https://ollama.com/download/windows',
  obsidian: 'https://obsidian.md/download',
  codegraph: 'https://github.com/colbymchenry/codegraph/releases',
} as const
export type AppKind = keyof typeof software
export const toolRoles: Record<string, AppKind[]> = {
  'UI 设计': ['comfy', 'photoshop', 'editing', 'sketch'],
  'UE 场景': ['ue', 'sketch', 'comfy'],
  建模与图纸: ['sketch', 'cad', 'slicing'],
  视频与素材: ['editing', 'photoshop', 'comfy'],
}
export type CameraBrief = {
  stage: 'white' | 'final'
  source: string
  camera: string
  projection: '透视' | '正交'
  units: 'mm' | 'cm' | 'm'
  material: string
  lighting: string
  structure: string
  reference?: string
}
export type LocalApp = {
  id: AppKind
  file?: string
  version?: string
  connected: boolean
  detail: string
  origin?: '指定位置' | '标准位置' | '本机服务'
  models?: string[]
  running?: boolean
  time?: number
}
export type ToolResult = {
  id: string
  kind: 'comfy' | 'sketch' | 'ue' | 'file'
  state:
    | 'queued'
    | 'running'
    | 'waiting'
    | 'delivered'
    | 'verified'
    | 'error'
    | 'cancelled'
    | 'sent'
    | 'received'
    | 'unknown'
  device?: { machine: string; items: DeviceResult[]; receipt: string; time: number; hash?: string }
  scene?: { request: string; time: number; hash?: string; simulated?: boolean }
  receiptHash?: string
  view?: CameraBrief
  model?: string
  title: string
  folder: string
  started: number
  updated: number
  detail: string
  task?: string
  job?: string
  file?: string
  hash?: string
  link?: string
  sample?: boolean
}
export type DeviceResult = { step: string; result: 'pass' | 'fail' | 'pending'; note: string }
export type ToolsOverview = { apps: LocalApp[]; history: ToolResult[]; example?: string; port: number }
export type ToolCommands = {
  appsStatus: [undefined, ToolsOverview]
  appSite: [AppKind | keyof typeof clientSites, void]
  appPick: [AppKind, LocalApp | null]
  appConnect: [{ kind: AppKind; port?: number }, LocalApp]
  appStart: [{ kind: AppKind; sample?: boolean; port?: number }, LocalApp]
  appStop: [undefined, void]
  stationRun: [
    {
      kind: ToolResult['kind']
      task?: string
      content: string
      view?: CameraBrief
      approved: boolean
      model?: string
      sample?: boolean
      port?: number
      group?: string
    },
    string,
  ]
  stationCancel: [string, void]
  stationRefresh: [string, ToolResult]
  stationLocate: [{ id: string; how: 'folder' | 'copy' | 'preview' }, string]
  stationScene: [{ id: string; port: number; device: string; approved: boolean }, ToolResult]
  stationDevice: [{ id: string; items: DeviceResult[]; machine: string }, ToolResult]
  stationBind: [{ id: string; task: string }, void]
}
export const toolLabel: Record<ToolResult['state'], string> = {
  queued: '排队中',
  running: '运行中',
  waiting: '等待回执',
  delivered: '待核验',
  verified: '已核验',
  error: '失败',
  cancelled: '已取消',
  sent: '已投递',
  received: '已接收',
  unknown: '待核对',
}
export const ueSteps = [
  '消息分组与接收',
  '指令执行回执',
  '镜头到位',
  '超时、重连与重复消息',
  '麦克风拾音',
  '语音转写',
  '意图和回复',
  '播报首声',
  '打断与回声',
  '口型与画面',
] as const
