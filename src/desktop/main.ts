import {
  openAntigravityDraft,
  isAntigravityDesktop,
  findAntigravityDesktop,
  draftProjectChoices,
} from './antigravity'
import { changeExtension, extensionStatus } from './extension'
import { readGuide } from './initialize'
import { homedir } from 'node:os'
import { validateSettings } from './providers'
import { app, net, BrowserWindow, clipboard, dialog, ipcMain, session, shell, nativeImage } from 'electron'
import { Station, software, clientSites } from './station'
import type { AppKind } from '../shared/station'
import { sampleScript } from './sketch-sample'
import { join, resolve, dirname, basename } from 'node:path'
import { pathToFileURL } from 'node:url'
import { existsSync, readFileSync } from 'node:fs'
import { Organizer } from './organizer'
import { Installer } from './installer'
import { Store } from './store'
import { monitorClients, checkKeys } from './compatibility'
import { noteLaunch, installRecord } from './upgrade'
import { projectEvidence } from './project-evidence'
import { FileWatch } from './follow'
import { liveHealth } from './health'
import { profileRoot } from './profile-location'
import { openProfile, Profiles } from './profiles'
import { LocalCatalog } from './catalog'
import { exportPreset, matchPreset } from './presets'
import { inspectProject } from './project-inspector'
import { projectInspectorId } from '../shared/catalog'
import { ClientAccess, codexDraftLink, draftText } from './client-access'
import { Library } from './library'
import { community, product } from '../shared/release'
import { Updates, verifyInstaller } from './updates'
import { assetReceipts } from './asset-receipts'
import { OrcaBridge } from './orca'
import { TeamSync } from './team-sync'
import { Experience } from './experience'
import { Assets } from './assets'
import { Projects } from './projects'
import { Runner } from './runner'
import { detectEngine, validateCodex } from './processes'
import { browserCheck, previewProject, inspectPage } from './browser-check'
import { Portfolio } from './portfolio'
import { errorText, safeChild, noLink, ensure, field, digest, readSmall } from './files'
import type { Commands, OpenTarget, EngineInfo } from '../shared/model'
import { active } from '../shared/model'

const base = resolve(__dirname, '..')
const entry = join(base, 'renderer/index.html')
const packaged = app.isPackaged
const assets = packaged ? process.resourcesPath : join(base, '..')
const libraryRoot = join(assets, packaged ? (community ? 'public-library' : 'library') : 'resources')
const test = process.env.ADW_TEST_PROFILE
const isolated =
  test && /^adw-(test|verify)-/.test(basename(test)) && existsSync(join(test, 'TEST_PROFILE'))
    ? resolve(test)
    : ''
if (isolated) app.setPath('userData', ensure(join(isolated, 'state')))
else app.setPath('userData', ensure(join(app.getPath('appData'), product)))
const documents = join(isolated || app.getPath('documents'), product)
const legacyDir = app.getPath('userData')
const stable = !isolated && process.platform === 'win32'
const stateDir = stable ? profileRoot() : legacyDir
// Lock on the same profile regardless of which Windows process launched the application.
if (stable) app.setPath('userData', ensure(safeChild(stateDir, 'window')))
const previousData = {
  desktop: stable ? legacyDir : join(stateDir, 'old-desktop'),
  codex:
    stable && process.env.LOCALAPPDATA
      ? join(
          process.env.LOCALAPPDATA,
          'Packages',
          'OpenAI.Codex_2p2nqsd0c76g0',
          'LocalCache',
          'Roaming',
          product,
        )
      : join(stateDir, 'old-codex'),
}
let profiles: Profiles
app.setAppUserModelId(
  community ? 'com.localdev.aidevelopmentworkspace.community' : 'com.localdev.aidevelopmentworkspace.open',
)
const instance = app.requestSingleInstanceLock()
let win: BrowserWindow
let busy = false,
  exiting = false
let runner: Runner
let store: Store
let changingVersion = false
let teamSync: TeamSync
let organizer: Organizer
let installer: Installer
let station: Station
const selected = new Set<string>()
function notify(id: string) {
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed())
    win.webContents.send('workspace:update', id)
}
async function openPath(target: OpenTarget) {
  const id = target.id || ''
  let path = ''
  switch (target.kind) {
    case 'home':
      path = documents
      break
    case 'guide':
      path = join(assets, 'docs', '使用手册.md')
      break
    case 'project':
      path = store.project(id).path
      break
    case 'resource':
      path = store.resource(id).path
      break
    case 'group':
      path = runner.lib.folder(id as Parameters<Library['folder']>[0])
      break
    case 'task':
      path = store.task(id).dir
      break
    case 'changes': {
      const task = store.task(id)
      const name = target.relative || ''
      if (!task.attempts.some((a) => a.changes.some((c) => c.path === name))) throw Error('未找到对应改动。')
      const file = safeChild(task.project.path, name)
      if (existsSync(file)) {
        shell.showItemInFolder(file)
        return
      }
      path = existsSync(dirname(file)) ? dirname(file) : task.project.path
      break
    }
    default:
      throw Error('未知的打开位置。')
  }
  if (!existsSync(path)) throw Error('位置已不存在，请重新添加。')
  if (target.kind !== 'guide' && !noLink(path).isDirectory()) throw Error('只允许打开目录。')
  if (target.kind === 'guide') {
    shell.showItemInFolder(path)
    return
  }
  const err = await shell.openPath(path)
  if (err) throw Error(err)
}
function checkChoice(path: string) {
  if (!selected.has(path)) throw Error('请通过系统选择器选取文件。')
}
function register() {
  const catalog = new LocalCatalog(store, runner.lib, {
    home: isolated || homedir(),
    codex: isolated ? undefined : process.env.CODEX_HOME,
    dsh: isolated ? undefined : process.env.DSH_HOME,
  })
  const clients = new ClientAccess(
    runner,
    legacyDir,
    join(__dirname, 'client-tools.cjs'),
    isolated || homedir(),
    isolated || app.getPath('appData'),
    packaged ? join(process.resourcesPath, 'codegraph/runtime/node.exe') : undefined,
  )
  try {
    clients.syncTool()
    runner.clientTools = (data, revision) => clients.endpoint(data, revision)
  } catch (e) {
    runner.lib.alerts.push(errorText(e))
  }
  let installingExtension = false
  installer = new Installer(stateDir, app.getVersion())
  const updates = new Updates(store, app.getVersion(), (url, options) =>
    net.fetch(url, { ...options, bypassCustomProtocolHandlers: true }),
  )
  organizer = new Organizer(runner, () => notify('organizer'))
  teamSync = new TeamSync(runner.lib, stateDir, () => runner.knowledge.memory.sources.map((s) => s.path))
  station = new Station(
    runner,
    join(dirname(process.execPath), '..', 'Workspace-Tools'),
    notify,
    (bytes, general = false) => {
      if (
        bytes.length < 30 ||
        !bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ||
        (general
          ? bytes.readUInt32BE(16) > 8192 ||
            bytes.readUInt32BE(20) > 8192 ||
            bytes.readUInt32BE(16) * bytes.readUInt32BE(20) > 24000000
          : bytes.readUInt32BE(16) !== 512 || bytes.readUInt32BE(20) !== 512)
      )
        return false
      const img = nativeImage.createFromBuffer(bytes)
      return (
        !img.isEmpty() &&
        img.getSize().width === bytes.readUInt32BE(16) &&
        img.getSize().height === bytes.readUInt32BE(20)
      )
    },
  )
  const orca = new OrcaBridge(isolated && process.env.ADW_ORCA_READ !== '1' ? '' : undefined)
  const health = liveHealth(
    runner,
    station,
    orca,
    async () => {
      runner.engine = await detectEngine(store.get<string>('setting', 'codex'))
    },
    !!isolated,
  )
  const fileWatch = new FileWatch(runner, notify)
  const canMoveData = () =>
    !fileWatch.busy &&
    !health.busy &&
    !station.busy &&
    !runner.knowledge.memory.busy &&
    !organizer.busy &&
    !teamSync.busy &&
    !runner.live.size &&
    !runner.inspecting.size &&
    !runner.other.size &&
    !installingExtension &&
    !runner.knowledge.tools.busy &&
    !runner.delivery.previews().length
  profiles = new Profiles(
    store,
    stateDir,
    previousData,
    runner.lib.folder('tasks'),
    runner.projects,
    canMoveData,
  )
  const idle = () => canMoveData() && !profiles.busy
  const watch = !isolated || process.env.ADW_TEST_CLIENT_MONITOR === '1'
  const clientWatch = monitorClients(
    runner,
    health,
    () => !exiting && !changingVersion && idle(),
    () => {
      notify('compatibility')
    },
  )
  let monitoring = false
  const inspectChange = () => {
    if (monitoring && watch && !exiting && idle())
      void clientWatch.refresh().catch(() => notify('compatibility'))
  }
  if (updates.checkAtLaunch && !isolated) {
    void updates
      .check()
      .then(() => notify('updates'))
      .catch(() => notify('updates'))
  }
  const portfolio = new Portfolio(runner, notify, inspectPage)
  const assetBank = new Assets(runner.lib, store)
  const experience = new Experience(runner, assetBank)
  let selectedPreset: { path: string; hash: string } | undefined
  const api: { [K in keyof Commands]: (data: Commands[K][0]) => Commands[K][1] | Promise<Commands[K][1]> } = {
    healthList: () => health.list(),
    async healthCheck(data) {
      if (installingExtension || runner.live.size || runner.other.size || changingVersion || installer.busy)
        throw Error('请等待当前执行或安装结束后再检查。')
      try {
        return await health.scan(data)
      } finally {
        notify('')
      }
    },
    profileOverview: () => profiles.overview(),
    profilePreview: (source) => profiles.preview(source),
    profileBackup: () => profiles.backup(),
    async profileMerge({ source, token }) {
      const merged = await profiles.apply(source, token)
      notify('')
      return merged
    },
    async openProfile(key) {
      if (key !== 'data' && key !== 'backups') throw Error('位置不正确。')
      const error = await shell.openPath(key === 'data' ? profiles.root : ensure(profiles.backups))
      if (error) throw Error('未能打开数据目录。')
    },
    selectedMaterial(path) {
      checkChoice(path)
      return organizer.material(path)
    },
    async pickMaterial({ folder }) {
      const result = await dialog.showOpenDialog(win, {
        title: folder ? '选择资料文件夹' : '选择资料文件或 ZIP',
        properties: folder ? ['openDirectory'] : ['openFile'],
        filters: folder
          ? []
          : [{ name: '资料文件', extensions: ['md', 'txt', 'rst', 'csv', 'json', 'docx', 'zip'] }],
      })
      if (result.canceled) return null
      return organizer.material(result.filePaths[0])
    },
    analyzeMaterial: (d) => organizer.analyze(d),
    cancelMaterial: (id) => organizer.cancel(id),
    importMaterial: (d) => organizer.save(d),
    taskLesson: (id) => organizer.lesson(id),
    dismissLesson: (id) => organizer.dismiss(id),
    autoLesson: (d) => organizer.policy(d.projectId, d.provider),
    extract: (data) => experience.scan(data),
    acceptSuggestion: (data) => experience.accept(data),
    dismissSuggestion: (data) => experience.skip(data),
    assetOrigin: (id) => experience.origin(id),
    teamStatus: () => teamSync.status(),
    teamConnect: (path) => {
      if (path) checkChoice(path)
      return teamSync.connect(path)
    },
    teamPreview: (data) => teamSync.preview(data.direction, data.id),
    teamPublish: (token) => teamSync.publish(token),
    teamReceive: (token) => teamSync.receive(token),
    openTeam: async () => {
      const err = await shell.openPath(teamSync.open())
      if (err) throw Error(err)
    },
    orcaList: (mode) =>
      orca.workspaces({ connect: mode === 'enter' || mode === 'refresh', force: mode === 'refresh' }),
    orcaTasks: (at) => orca.tasks(at),
    orcaAttach: (data) => orca.attach(data, runner.projects, store),
    newPractice: (data) => assetBank.create(data),
    readPractice: (id) => assetBank.read(id),
    roleKit: (data) => assetBank.kit(data),
    assetUse: (id) => assetBank.usage(id),
    projectEvidence: (id) => projectEvidence(store, id),
    assetReceipts: (id) => assetReceipts(legacyDir, store, id),
    grantOverview: () => clients.overview(),
    findPractice: (query) => assetBank.find(query),
    capabilities: ({ force }) => catalog.read(force === true),
    adoptSkill: ({ id }) => catalog.adopt(id),
    revealOrigin: (id) => shell.showItemInFolder(catalog.locate(id)),
    async projectCheck(id) {
      const p = store.project(id)
      runner.projects.verify(p)
      const plugin = store.resource(projectInspectorId)
      if (!plugin.enabled) throw Error('请先启用项目体检插件。')
      await runner.lib.verify(plugin)
      runner.projects.verify(p)
      return inspectProject(p)
    },
    exportPreset: (data) => exportPreset(runner.lib, data),
    async matchPreset() {
      const result = await dialog.showOpenDialog(win, {
        title: '选择岗位组合',
        properties: ['openFile'],
        filters: [{ name: '工作台岗位组合', extensions: ['json'] }],
      })
      selectedPreset = undefined
      if (result.canceled) return null
      const path = result.filePaths[0]
      const hash = digest(readSmall(path, 32768))
      const preset = await matchPreset(runner.lib, catalog, path)
      selectedPreset = { path, hash }
      return preset
    },
    async importSupplement(data) {
      const selected = selectedPreset
      if (
        !selected ||
        selected.path !== data.source ||
        digest(readSmall(selected.path, 32768)) !== selected.hash
      )
        throw Error('清单已更改，请重新选择。')
      const p = await matchPreset(runner.lib, catalog, selected.path)
      const row = p.entries.find((x) => x.kind === data.kind && x.digest === data.digest)
      if (
        !row?.attachment ||
        selected !== selectedPreset ||
        digest(readSmall(selected.path, 32768)) !== selected.hash
      )
        throw Error('附件状态已更改，请重新核对。')
      const path = safeChild(dirname(selected.path), row.digest + '-' + row.kind + '.zip')
      return runner.lib.import(
        {
          path,
          kind: row.kind,
          name: row.name,
          version: row.version,
          role: p.role,
          description: '来自岗位组合，使用前请确认内容与许可。',
        },
        row.digest,
      )
    },
    repository: () => updates.repository,
    setRepository: (text) => {
      if (installer.busy) throw Error('请等安装包处理完毕。')
      const before = updates.repository
      const next = updates.setRepository(text)
      if (before !== next) installer.reset()
      notify('updates')
      return next
    },
    checkUpdate: async () => {
      const value = await updates.check()
      notify('updates')
      return value
    },
    releaseState: () => ({ ...updates.status(), pending: installer.pending }),
    async installRecord() {
      return {
        registration: await installRecord(packaged && !isolated),
        history: store.get('setting', 'launchRecord'),
      }
    },
    async repairRegistration(data) {
      if (!data || !idle() || changingVersion || installer.busy) throw Error('请等当前任务结束后再校准。')
      changingVersion = true
      try {
        return await installRecord(packaged && !isolated, data)
      } finally {
        changingVersion = false
      }
    },
    checkAtLaunch: (on) => updates.setCheckAtLaunch(on),
    async localUpdate() {
      if (installer.busy) throw Error('正在核对安装包。')
      const result = await dialog.showOpenDialog(win, {
        title: '选择同一发行版的新版安装程序',
        properties: ['openFile'],
        filters: [{ name: 'Windows 安装程序', extensions: ['exe'] }],
      })
      if (result.canceled) return null
      return installer.local(result.filePaths[0])
    },
    fetchUpdate: () =>
      installer.online(updates.release(), (url, options) =>
        net.fetch(url, { ...options, bypassCustomProtocolHandlers: true }),
      ),
    async installUpdate(token) {
      if (!packaged || isolated) throw Error('开发或隔离环境不会运行安装程序。')
      if (!idle() || changingVersion) throw Error('请先结束任务、检查和本机站点。')
      changingVersion = true
      try {
        await installer.launch(
          token,
          store,
          async (path) => {
            if (installer.pending) store.set('setting', 'expectedVersion', installer.pending.version)
            const err = await shell.openPath(path)
            if (err) throw Error('安装程序未启动，请检查 Windows 提示。')
          },
          idle,
        )
        exiting = true
        app.quit()
      } finally {
        changingVersion = false
      }
    },
    viewRelease: () => shell.openExternal(updates.release().url),
    async checkInstaller() {
      const release = updates.release()
      const result = await dialog.showOpenDialog(win, {
        title: '核对已下载的安装程序',
        properties: ['openFile'],
        filters: [{ name: 'Windows 安装程序', extensions: ['exe'] }],
      })
      return result.canceled ? '' : verifyInstaller(result.filePaths[0], release)
    },
    access: (data) => clients.info(data),
    setAccess: (data) => clients.enable(data),
    revokeAccess: (data) => clients.revoke(data),
    accessProbe: (data) => clients.probe(data),
    async accessFolder(data) {
      const { folder, enabled } = clients.info(data)
      if (!enabled || !existsSync(folder) || !noLink(folder).isDirectory())
        throw Error('请先启用本工程岗位入口。')
      const error = await shell.openPath(folder)
      if (error) throw Error(error)
    },
    async clientDraft(data) {
      const p = store.project(data.projectId)
      const access = clients.info(data)
      if (!access.enabled || access.issue) throw Error(access.issue || '请先启用该岗位的资料。')
      const text = draftText(
        p.path,
        data.role,
        data.text,
        access.workspaceOnly ? 'adw_' + data.role + '_' + p.id.slice(0, 6) : undefined,
      )
      if (data.client === 'codex') {
        await shell.openExternal(codexDraftLink(p.path, text))
        return '已请求打开 Codex 项目草稿。请核对后在客户端发送。'
      }
      if (data.client === 'antigravity')
        return openAntigravityDraft(text, store.get<string>('setting', 'antigravityApp'))
      if (data.client === 'deepseek') {
        await clipboard.writeText(text)
        await runner.openApplication('dsh://open')
        return '已复制草稿并请求打开 DeepSeek。请选择对应工程，粘贴后发送。'
      }
      throw Error('请选择支持的桌面客户端。')
    },
    async options(value) {
      if (runner.live.size || health.busy) throw Error('请等待检测或运行中的任务结束后再调整 AI。')
      const next = validateSettings(value),
        old = runner.providers.options
      for (const p of ['deepseek', 'antigravity'] as const)
        if (next[p] && next[p] !== old[p]) checkChoice(next[p])
      store.set('setting', 'options', next)
      const check: Promise<unknown>[] = []
      if (
        next.deepseek !== old.deepseek ||
        next.deepseekAuth !== old.deepseekAuth ||
        next.deepseekModel !== old.deepseekModel
      )
        check.push(runner.providers.detect('deepseek', true))
      if (next.antigravity !== old.antigravity || next.antigravityModel !== old.antigravityModel)
        check.push(runner.providers.detect('antigravity', true))
      if (next.local !== old.local || next.localModel !== old.localModel)
        check.push(runner.providers.detect('local', true))
      if (next.codexModel !== old.codexModel) runner.providers.connections.codex.verifiedAt = undefined
      await Promise.all(check)
      notify('')
      return next
    },
    async deepseekExtension(action) {
      if (action === 'connect') {
        if (installingExtension || extensionStatus() !== 'installed')
          throw Error('请先安装 DeepSeek 桌面扩展，然后重新打开 DeepSeek。')
        if (!runner.providers.state.deepseek.ready) await runner.providers.detect('deepseek')
        return runner.probeDesktop()
      }
      if (action === 'status') return extensionStatus()
      if (action === 'launch') {
        await shell.openExternal('dsh://open')
        return '已请求打开 DeepSeek Harness。'
      }
      if (isolated) throw Error('隔离工作台不会更改真实的 DeepSeek 插件配置。')
      if (runner.live.size || installingExtension) throw Error('请等待正在运行的任务结束。')
      installingExtension = true
      try {
        return await changeExtension(
          action,
          assets,
          runner.providers.currentPath('deepseek'),
          runner.engine.node,
        )
      } finally {
        installingExtension = false
      }
    },
    async detectProvider(p) {
      if (p === 'codex') await api.detect(undefined)
      const result = await runner.providers.detect(p)
      notify('')
      return result
    },
    async probe(p) {
      if (p === 'codex') await api.detect(undefined)
      const result = await runner.providers.probe(p)
      notify('')
      return result
    },
    async previewProject(id) {
      const p = store.project(id)
      runner.projects.verify(p)
      await previewProject(p, win, !!isolated)
    },
    async newProject(data) {
      checkChoice(data.parent)
      const p = runner.factory.create(data)
      await runner.exclusive(p, () => runner.knowledge.sync(p))
      return p
    },
    async initProject({ id, role }) {
      const p = store.project(id)
      return runner.exclusive(p, async () => {
        const updated = runner.knowledge.setup(p, role)
        await runner.knowledge.sync(updated)
        return updated
      })
    },
    async linkGraph(id) {
      const p = store.project(id)
      return runner.exclusive(p, () => runner.knowledge.linkGraph(p))
    },
    async syncGraph(id) {
      const p = store.project(id)
      return runner.exclusive(p, () => runner.knowledge.sync(p, undefined, true))
    },
    async queryGraph({ id, query }) {
      const p = store.project(id)
      return runner.exclusive(p, () => runner.knowledge.query(p, query))
    },
    projectDocument({ id, file }) {
      const p = store.project(id)
      runner.projects.verify(p)
      return readGuide(p, file)
    },
    async graphDocumentFolder(id) {
      const p = store.project(id)
      runner.projects.verify(p)
      const path = safeChild(p.path, 'docs')
      if (!noLink(path).isDirectory()) throw Error('没有工程文档目录。')
      const err = await shell.openPath(path)
      if (err) throw Error(err)
    },
    scanTools: () => runner.knowledge.detect(),
    toolPath: ({ tool, path }) => {
      if (path) checkChoice(path)
      return runner.knowledge.tools.bind(tool, path)
    },
    async installTool({ tool, parent, installer }) {
      if (parent) checkChoice(parent)
      if (installer) checkChoice(installer)
      const result = await runner.knowledge.tools.install(
        tool,
        parent,
        installer,
        (url, options) => net.fetch(String(url), options),
        runner.lib.folder('memory'),
      )
      runner.knowledge.memory.reload()
      return result
    },
    memoryOptions: (p) => runner.knowledge.memory.preferences(p),
    linkVault: (path) => {
      checkChoice(path)
      return runner.knowledge.memory.link(path)
    },
    sourceMode: ({ id, mode }) => runner.knowledge.memory.setMode(id, mode),
    memorySearch: ({ text, sourceId, projectId, role }) =>
      runner.knowledge.memory.search(text, sourceId, projectId ? store.project(projectId) : undefined, role),
    memoryNote: (data) => runner.knowledge.memory.write(data),
    async connectMemory(target) {
      try {
        return await runner.knowledge.memory.connect(target)
      } finally {
        notify('memory')
      }
    },
    async saveMemory(data) {
      try {
        return await runner.knowledge.memory.writeMcp(data)
      } finally {
        notify('memory')
      }
    },
    async memoryOpen({ id, how }) {
      const path = runner.knowledge.memory.open(id)
      if (how === 'obsidian') await shell.openExternal('obsidian://open?path=' + encodeURIComponent(path))
      else shell.showItemInFolder(path)
    },
    async memoryFolder(id) {
      const path = runner.knowledge.memory.source(id).path
      if (!noLink(path).isDirectory()) throw Error('库目录不可用。')
      const err = await shell.openPath(path)
      if (err) throw Error(err)
    },
    recall: (q) => runner.knowledge.memory.preview(q),
    installDependencies(id) {
      return runner.exclusive(store.project(id), () => runner.factory.install(id, runner.engine.node))
    },
    note: (data) => runner.team.note(data),
    noteEnabled: ({ id, enabled }) => runner.team.toggle(id, enabled),
    ticket: (data) => runner.team.ticket(data),
    importTickets: (id) => runner.team.importTickets(id),
    async feedback(id) {
      const task = store.task(id)
      if (active(task.status)) throw Error('请等待任务结束。')
      if (task.status === 'accepted' && task.group) {
        const problems = await portfolio.verify(id, task.group.version)
        if (problems.length) throw Error(problems.join('。'))
      } else if (task.status === 'accepted') await runner.requireAccepted(id)
      return runner.team.receipt(store.task(id))
    },
    release: (data) => runner.delivery.build(data),
    publish: (id) => runner.delivery.publish(id),
    stopPreview: (id) => runner.delivery.stop(id),
    async viewPreview(id) {
      const info = runner.delivery.previews().find((p) => p.releaseId === id)
      if (!info || !/^http:\/\/127\.0\.0\.1:\d+\/$/.test(info.url)) throw Error('请先启动本机版本。')
      await shell.openExternal(info.url)
    },
    reclassify: ({ id, role }) => runner.lib.reclassify(id, role),
    inspectMcp: (id) => runner.lib.inspectMcp(id),
    async openMore(data) {
      const id = data.id || ''
      let path = ''
      switch (data.kind) {
        case 'note':
          path = dirname(runner.team.getNote(id).path)
          break
        case 'ticket':
          path = id ? runner.team.byId(id).dir : runner.lib.folder('tickets')
          break
        case 'release':
          path = runner.delivery.get(id).dir
          break
        case 'roles':
          path = runner.lib.folder('roles')
          break
        case 'engine': {
          const file =
            id === 'codex'
              ? runner.engine.codex
              : id === 'antigravity' || id === 'deepseek'
                ? runner.providers.state[id].path
                : ''
          if (!file || !existsSync(file)) throw Error('未找到程序。')
          shell.showItemInFolder(file)
          return
        }
        case 'manual':
          path = join(assets, 'docs', '操作手册.html')
          break
      }
      if (!path || !existsSync(path) || (data.kind !== 'manual' && !noLink(path).isDirectory()))
        throw Error('找不到对应目录。')
      const error = await shell.openPath(path)
      if (error) throw Error(error)
    },
    async openFeatures(mode) {
      if (mode !== 'open' && mode !== 'locate') throw Error('请选择打开或定位表格。')
      const path = join(packaged ? dirname(process.execPath) : join(assets, 'docs'), '工作台功能清单.xlsx')
      if (!existsSync(path) || !noLink(path).isFile())
        throw Error('未找到随程序安装的功能清单，请检查安装文件。')
      if (mode === 'locate') {
        shell.showItemInFolder(path)
        return
      }
      const error = await shell.openPath(path)
      if (error) {
        shell.showItemInFolder(path)
        throw Error('没有成功打开表格，已为你定位文件。')
      }
    },
    state: () => ({ ...runner.state(app.getVersion()), collector: organizer.state() }),
    async detect() {
      const info = await detectEngine(store.get<string>('setting', 'codex'))
      runner.engine = info
      notify('')
      return info
    },
    async choose({ kind }) {
      const dir = kind === 'dir'
      const result = await dialog.showOpenDialog(win, {
        title: dir ? '选择文件夹' : kind === 'zip' ? '选择 ZIP 资料包' : '选择可信的本机程序',
        properties: dir ? ['openDirectory'] : ['openFile'],
        filters: dir
          ? []
          : kind === 'zip'
            ? [{ name: '资料包', extensions: ['zip'] }]
            : [{ name: '本机程序', extensions: kind === 'graph' ? ['cmd', 'js', 'exe'] : ['exe', 'js'] }],
      })
      if (result.canceled) return ''
      const path = result.filePaths[0]
      selected.add(path)
      return path
    },
    async setCodex(path) {
      if (path) {
        checkChoice(path)
        validateCodex(path)
      }
      store.set('setting', 'codex', path)
      return api.detect(undefined)
    },
    project(path) {
      if (!store.projects().some((p) => p.path === path)) checkChoice(path)
      return runner.projects.add(path)
    },

    forgetProject: (id) => runner.projects.forget(id),
    scripts: (id) => getScripts(store.project(id)),
    import: (data) => {
      checkChoice(data.path)
      return runner.lib.import(data)
    },
    resource: ({ id, action }) => runner.lib.action(id, action),
    files: (id) => runner.lib.list(id),
    read: ({ id, path }) => runner.lib.read(id, path),
    task: (id) => store.task(id),
    trashTask: (id) => runner.center.trashTask(id),
    restoreTask: (id) => runner.center.restoreTask(id),
    codexList: (projectId) => runner.center.codexList(projectId),
    codexHistory: ({ id, seq }) => runner.center.codexHistory(id, seq),
    deepseekHistory: ({ id, seq }) => runner.center.codexHistory(id, seq, 'deepseek'),
    compareWorkspace: ({ id, force }) => fileWatch.read(id, force),
    trackCodex: (data) => runner.center.trackCodex(data),
    trackProject: (data) =>
      runner.center.trackProject(
        data,
        data.orcaKey ? orca.task(data.orcaKey, store.project(data.projectId)) : undefined,
      ),
    newCodexTask: (data) => runner.center.newCodexTask(data),
    reviewLocal: ({ id, acceptance }) => runner.center.reviewLocal(id, acceptance),
    logs: ({ id, seq }) => store.logs(id, seq),
    open: openPath,
    async copy(text) {
      await clipboard.writeText(field(text, 100000, '内容'))
    },
    antigravityApp: (id) => {
      let folders: string[] = []
      if (id) {
        const project = store.project(id)
        runner.projects.verify(project)
        folders = draftProjectChoices(project.path)
      }
      return { file: findAntigravityDesktop(store.get<string>('setting', 'antigravityApp')), folders }
    },
    setAntigravityApp: (path) => {
      if (path) {
        checkChoice(path)
        if (!isAntigravityDesktop(path))
          throw Error('请选择正式安装目录中的 Antigravity.exe，不能使用命令行程序。')
      }
      store.set('setting', 'antigravityApp', path)
      return findAntigravityDesktop(path)
    },
    antigravityDraft: ({ projectId, text }) => {
      const p = store.project(projectId)
      runner.projects.verify(p)
      return openAntigravityDraft(text, store.get<string>('setting', 'antigravityApp'))
    },
    openConversation: ({ id, seq }) => runner.openConversation(id, seq),
    appsStatus: () => station.status(),
    appSite: async (kind) => {
      const url = Object.hasOwn(software, kind)
        ? software[kind as AppKind].url
        : Object.hasOwn(clientSites, kind)
          ? clientSites[kind as keyof typeof clientSites]
          : null
      if (!url) throw Error('未知安装入口。')
      if (!isolated) await shell.openExternal(url)
    },
    async appPick(kind) {
      const dir = kind === 'comfy'
      const dialogResult = await dialog.showOpenDialog(win, {
        title: dir ? '选择含 python_embeded 和 ComfyUI 的便携目录' : '选择本机应用程序',
        properties: [dir ? 'openDirectory' : 'openFile'],
        filters: dir ? [] : [{ name: '应用程序', extensions: ['exe'] }],
      })
      if (dialogResult.canceled || !dialogResult.filePaths[0]) return null
      return station.pick(kind, dialogResult.filePaths[0])
    },
    appConnect: ({ kind, port }) => station.connect(kind, port),
    appStart: ({ kind, sample, port }) => station.start(kind, sample, port),
    appStop: () => station.stop(),
    stationRun: (input) => station.run(input),
    stationCancel: (id) => station.cancel(id),
    stationRefresh: (id) => station.refresh(id),
    async stationLocate({ id, how }) {
      const row = station.get(id)
      if (how === 'folder') {
        if (!noLink(row.folder).isDirectory()) throw Error('成果目录已移动。')
        if (!isolated) {
          const err = await shell.openPath(row.folder)
          if (err) throw Error(err)
        }
        return row.folder
      }
      if (how === 'copy' && row.kind === 'sketch') {
        const script = safeChild(row.folder, 'verify-box.rb')
        if (!row.link || digest(readSmall(script)) !== digest(sampleScript(id, row.link)))
          throw Error('验证脚本已变化，请重新生成。')
        const value = "load '" + script.replaceAll('\\', '/').replaceAll("'", "\\'") + "'"
        clipboard.writeText(value)
        return value
      }
      if (how === 'preview' && row.state === 'verified' && row.file === 'result.png') {
        const file = safeChild(row.folder, row.file)
        if (noLink(file).size > 16 * 1024 * 1024) throw Error('结果过大。')
        const bytes = readFileSync(file)
        if (digest(bytes) !== row.hash) throw Error('图片已变化。')
        return 'data:image/png;base64,' + bytes.toString('base64')
      }
      throw Error('该成果暂不支持此操作。')
    },
    stationBind: ({ id, task }) => station.bind(id, task),
    stationDevice: (data) => station.device(data),
    stationScene: (data) => station.scene(data),
    roomUsage: (q) => portfolio.meetings.usage(q),
    roomContext: ({ id, role }) => portfolio.meetings.context(id, role),
    roomRegression: (data) => portfolio.regression(data),
    roomSetup: (id) => portfolio.meetings.setup(id),
    saveTeam: (data) => portfolio.link(data),
    roomQuota: (data) => portfolio.meetings.quota(data),
    roomSend: (data) => portfolio.meetings.send(data),
    runRelay: (data) => portfolio.meetings.relay(data),
    roomStop: ({ id, callId }) => portfolio.meetings.stop(id, callId),
    roomDecision: ({ id, choice }) => portfolio.meetings.decide(id, choice),
    roomPlan: (input) => portfolio.plan(input),
    roomAdvice: (token) => portfolio.advice(token),
    roomDiscard: (token) => portfolio.discard(token),
    roomStart: (c) => portfolio.start(c),
    roomRecheck: (data) => portfolio.recheck(data),
    roomPreview: (id) =>
      portfolio.preview(id, (p, bundle, bridge) => previewProject(p, win, !!isolated, bundle, bridge)),
    roomResolve: (data) => portfolio.resolve(data),
    roomImage: ({ id, index }) => portfolio.image(id, index),
    async roomJudge(data) {
      await portfolio.judge(data)
      if (data.accept && !store.task(data.id).group?.choice.manual) organizer.capture(data.id)
    },
    roomStages: ({ id, revision }) => portfolio.verify(id, revision),
    roomReconcile: ({ id, note }) => portfolio.reconcile(id, note),
    journeyPlan: (data) => runner.journeys.prepare(data),
    journeySuggest: (token) => runner.journeys.suggest(token),
    journeyDiscard: (token) => runner.journeys.discard(token),
    journeyStart: (data) => runner.journeys.start(data),
    async journeyPreview(id) {
      await runner.journeys.preview(id, (p, bundle) => previewProject(p, win, !!isolated, bundle))
      notify(id)
    },
    start: (input) => {
      if (
        input.destination === 'desktop' &&
        input.provider === 'deepseek' &&
        (installingExtension || extensionStatus() !== 'installed')
      )
        throw Error('请先在「AI 与设置 → DeepSeek Harness」安装桌面扩展。')
      return runner.start(input)
    },
    retryTask: (data) => {
      const t = store.task(data.id)
      if (
        t.input.destination === 'desktop' &&
        t.input.provider === 'deepseek' &&
        (installingExtension || extensionStatus() !== 'installed')
      )
        throw Error('请在「AI 与设置」中连接 DeepSeek 桌面扩展。')
      return runner.retryTask(data)
    },
    continue: ({ id, prompt, approval, provider, recall }) =>
      runner.continue(id, prompt, approval, false, provider, recall),
    recheck: ({ id, approval }) => runner.continue(id, '', approval, true),
    answerApproval: (input) => runner.approvals.answer(input),
    pause: (id) => runner.pause(id),
    verify: (id) => runner.verify(id),
    async review({ id, accept, note, capture }) {
      if (typeof accept !== 'boolean') throw Error('复核结果不明确。')
      await runner.verify(id, { accept, note })
      if (accept) {
        if (capture !== undefined) organizer.policy(store.task(id).project.id, capture)
        organizer.capture(id)
      }
    },
    image: ({ id, seq }) => {
      const a = store.task(id).attempts.find((v) => v.seq === seq)
      if (!a?.imageHash) throw Error('该轮没有截图。')
      const file = safeChild(a.dir, '网页检查.png')
      if (noLink(file).size > 12 * 1024 * 1024) throw Error('截图过大。')
      const img = readFileSync(file)
      if (digest(img) !== a.imageHash) throw Error('截图内容已变化，请重新检查。')
      return 'data:image/png;base64,' + img.toString('base64')
    },
  }
  ipcMain.handle('workspace:material-drop', async (event, path) => {
    try {
      if (
        !win ||
        win.isDestroyed() ||
        event.sender !== win.webContents ||
        event.senderFrame !== win.webContents.mainFrame ||
        event.senderFrame?.url.split('#')[0] !== pathToFileURL(entry).href ||
        changingVersion ||
        profiles.busy ||
        exiting
      )
        throw Error('请在工作台中选择资料。')
      return { ok: true, data: await organizer.material(path) }
    } catch (e) {
      return { ok: false, error: errorText(e) }
    }
  })
  ipcMain.handle('workspace:request', async (event, key: keyof Commands, body: unknown) => {
    try {
      if (
        !win ||
        win.isDestroyed() ||
        event.sender !== win.webContents ||
        event.senderFrame !== win.webContents.mainFrame ||
        event.senderFrame?.url.split('#')[0] !== pathToFileURL(entry).href ||
        !Object.hasOwn(api, key)
      )
        throw Error('不允许此请求。')
      if (exiting || changingVersion) throw Error('正在升级或退出工作台。')
      if (profiles.busy && key !== 'state') throw Error('正在处理本机数据，请稍后重试。')
      if (watch && monitoring) {
        const channels = checkKeys(key, body, store)
        if (channels.length) await clientWatch.refresh(channels, true)
        if (exiting || changingVersion || profiles.busy) throw Error('窗口或数据状态已变化，请稍后重试。')
      }
      const data = await api[key](body as never)
      return { ok: true, data }
    } catch (e) {
      return { ok: false, error: errorText(e) }
    }
  })
  return () => {
    if (!watch) return
    monitoring = true
    win.on('focus', inspectChange)
    inspectChange()
  }
}
async function createWindow() {
  win = new BrowserWindow({
    width: 1370,
    height: 900,
    minWidth: 960,
    minHeight: 660,
    show: false,
    title: product,
    autoHideMenuBar: true,
    backgroundColor: '#f8f9fc',
    icon: join(base, 'icons/app.ico'),
    webPreferences: {
      backgroundThrottling: !isolated,
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      devTools: !packaged,
    },
  })
  win.setMenu(null)
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.on('will-attach-webview', (e) => e.preventDefault())
  win.once('ready-to-show', () => {
    if (!isolated) win.show()
  })
  win.on('close', (e) => {
    if (exiting) return
    if (organizer?.busy || teamSync?.busy || profiles?.busy) {
      e.preventDefault()
      void dialog.showMessageBox(win, { message: '正在整理或同步资料，请等待完成或取消后退出。' })
      return
    }
    if (changingVersion || installer?.busy) {
      e.preventDefault()
      void dialog.showMessageBox(win, { message: '正在处理更新，请稍后退出。' })
      return
    }
    if (
      runner.other.size ||
      runner.inspecting.size ||
      runner.knowledge.tools.busy ||
      runner.knowledge.memory.busy
    ) {
      e.preventDefault()
      void dialog.showMessageBox(win, { message: '正在安装依赖、复核或生成交付，请完成后再退出。' })
      return
    }
    if (!runner.live.size && !station.busy) return
    e.preventDefault()
    if (busy) return
    busy = true
    void dialog
      .showMessageBox(win, {
        type: 'question',
        buttons: ['继续工作', '暂停并退出'],
        defaultId: 0,
        cancelId: 0,
        message: '仍有任务正在运行',
        detail: station.busy
          ? '将停止等待本机工具结果。外部应用可能仍在工作，请先核对队列，避免重复提交。'
          : '暂停会中止当前进程，保留文件和记录。下次打开可继续核对。',
      })
      .then(async ({ response }) => {
        if (response === 1) {
          exiting = true
          station.close()
          await runner.shutdown()
          win.close()
        }
        busy = false
      })
  })
  await win.loadFile(entry)
}
import { getScripts } from './projects'
async function main() {
  ensure(stateDir)
  session.defaultSession.setPermissionRequestHandler((_wc, _p, cb) => cb(false))
  session.defaultSession.setPermissionCheckHandler(() => false)
  store = await openProfile(stateDir, previousData)
  const launch = noteLaunch(store, app.getVersion())
  store.recover()
  const lib = new Library(store, documents, libraryRoot)
  await lib.init()
  if (launch.result === 'incomplete')
    lib.alerts.push(
      '上次升级未完成，当前运行 v' + launch.current + '。请在版本更新中重新选择已核验的安装包。',
    )
  const projects = new Projects(store, lib)
  const initial: EngineInfo = {
    version: '',
    node: '',
    codex: '',
    login: 'unknown',
    issue: '正在检测本机 Codex…',
  }
  runner = new Runner(store, lib, projects, initial, notify, browserCheck, undefined, {
    home: isolated || homedir(),
    appData: isolated || app.getPath('appData'),
    isolated: !!isolated,
    source: packaged
      ? join(process.resourcesPath, 'codegraph/runtime')
      : join(assets, '.local/codegraph-1.6.7/runtime'),
  })
  runner.codexProtocol = () => /ChatGPT|Codex/i.test(app.getApplicationNameForProtocol('codex://threads/new'))
  runner.launchDeepSeek = async () => {
    if (isolated && process.env.ADW_NATIVE_LIVE !== 'deepseek') return false
    try {
      const file = runner.providers.currentPath('deepseek')
      if (
        !file ||
        basename(file).toLowerCase() !== 'deepseek harness.exe' ||
        !noLink(file).isFile() ||
        !existsSync(join(dirname(file), 'resources/app.asar'))
      )
        return false
      return !(await shell.openPath(file))
    } catch {
      return false
    }
  }
  runner.openApplication = async (url) => {
    if (url !== 'dsh://open' && !/^codex:\/\/threads\/[a-f0-9-]{36}$/i.test(url))
      throw Error('无效的应用对话链接。')
    await shell.openExternal(url)
  }
  void runner.knowledge
    .detect()
    .then(() => notify(''))
    .catch(() => notify(''))
  const inspectChange = register()
  await createWindow()
  const checks = (['deepseek', 'antigravity'] as const).map((key) =>
    runner.providers.detect(key).then(() => notify('')),
  )
  if (runner.providers.options.provider === 'local')
    void runner.providers.detect('local').then(() => notify(''))
  const engine = await detectEngine(store.get<string>('setting', 'codex'))
  if (runner.engine === initial) {
    runner.engine = engine
    notify('')
  }
  await Promise.allSettled(checks)
  if (!exiting && !win.isDestroyed()) inspectChange()
  for (const t of store.summaries().filter((t) => active(t.status))) notify(t.id)
}
if (!instance) app.quit()
else {
  app.on('second-instance', () => {
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })
  app
    .whenReady()
    .then(main)
    .catch((err) => {
      dialog.showErrorBox('启动失败', errorText(err))
      app.quit()
    })
  app.on('window-all-closed', () => app.quit())
  app.on('will-quit', () => {
    station?.close()
    runner?.delivery.close()
    if (store) store.close()
  })
}
