import type { Project } from '../shared/model'
import type { Bridge } from './local-service'
import { BrowserWindow, session } from 'electron'
import { join, extname } from 'node:path'
import { createServer } from 'node:http'
import { promises as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { pageURL, type Capture } from './checks'
import { safeChild, sensitive, excluded, digest } from './files'
import { viewTypes, viewFiles } from './journey-preview'
import { operate } from './page-step'
import type { BrowserStep } from '../shared/journey'

function projectEntry(project: Project) {
  if (!['html', 'react', 'vue'].includes(project.starter || '')) throw Error('请使用已有项目的开发服务。')
  return safeChild(project.path, project.starter === 'html' ? 'site' : 'dist')
}
async function pageServer(root: string, allowed?: Map<string, string>, bridge?: Bridge) {
  const mime = viewTypes
  const server = createServer(async (req, res) => {
    try {
      const address = server.address()
      if (
        !address ||
        typeof address === 'string' ||
        req.headers.host !== '127.0.0.1:' + address.port ||
        !req.url?.startsWith('/') ||
        req.url.startsWith('//')
      )
        throw Error()
      if (bridge?.matches(req.url)) {
        await bridge.forward(req, res)
        return
      }
      if (req.method !== 'GET') throw Error()
      let name =
        decodeURIComponent(new URL(req.url || '/', 'http://localhost').pathname.slice(1)) || 'index.html'
      if (
        bridge &&
        allowed &&
        !allowed.has(name) &&
        req.headers['sec-fetch-dest'] === 'document' &&
        !extname(name)
      )
        name = 'index.html'
      if (allowed && !allowed.has(name)) throw Error()
      const type = mime[extname(name).toLowerCase()]
      if (!type || name.split('/').some((x) => sensitive(x) || excluded(x))) throw Error()
      const file = safeChild(root, name)
      if ((await fs.stat(file)).size > (allowed ? 16 * 1024 * 1024 : 3000000)) throw Error()
      const data = await fs.readFile(file)
      if (allowed && digest(data) !== allowed.get(name)) throw Error()
      res.writeHead(200, {
        'Content-Type': type,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy':
          "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-src 'none'",
      })
      res.end(data)
    } catch {
      res.writeHead(404)
      res.end()
    }
  })
  await new Promise<void>((yes, no) => {
    server.on('error', no)
    server.listen(0, '127.0.0.1', yes)
  })
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw Error('无法启动项目页面。')
  return {
    url: 'http://127.0.0.1:' + addr.port + '/',
    close() {
      server.close()
      server.closeAllConnections()
    },
  }
}
function bindBridge(part: Electron.Session, origin: string, bridge?: Bridge) {
  if (!bridge) return
  part.webRequest.onBeforeSendHeaders((d, cb) => {
    const u = new URL(d.url)
    if (u.origin === origin && bridge.matches(u.pathname)) d.requestHeaders['X-ADW-Preview'] = bridge.token
    cb({ requestHeaders: d.requestHeaders })
  })
}
export const browserCheck: Capture = (task, a, signal) => inspectPage(task, a, signal)
export async function inspectPage(
  task: Parameters<Capture>[0],
  a: Parameters<Capture>[1],
  signal: AbortSignal,
  bridge?: Bridge,
  dimensions = [1440, 900],
  captureName = '网页检查.png',
): ReturnType<Capture> {
  const { url, text } = task.input.page || { url: '项目首页', text: '' }
  const bundle = task.journey ? await viewFiles(task, signal) : undefined
  const local = bundle
    ? await pageServer(bundle.root, bundle.hashes, bridge)
    : url === '项目首页'
      ? await pageServer(projectEntry(task.project))
      : undefined
  const entry = local ? new URL(bridge?.path || '/', local.url).href : pageURL(url)
  const origin = new URL(entry).origin
  const part = session.fromPartition('page-check-' + randomUUID(), { cache: false })
  part.setPermissionRequestHandler((_wc, _perm, callback) => callback(false))
  part.setPermissionCheckHandler(() => false)
  part.on('will-download', (e) => e.preventDefault())
  bindBridge(part, origin, bridge)
  let code = 0
  part.webRequest.onBeforeRequest((d, cb) => {
    const u = new URL(d.url)
    cb({ cancel: u.origin !== origin && !(d.resourceType === 'image' && u.protocol === 'data:') })
  })
  part.webRequest.onCompleted((d) => {
    if (d.resourceType === 'mainFrame') code = d.statusCode
  })
  const win = new BrowserWindow({
    width: dimensions[0],
    height: dimensions[1],
    useContentSize: true,
    show: false,
    webPreferences: {
      session: part,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      backgroundThrottling: false,
      devTools: false,
    },
  })
  const wc = win.webContents
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  wc.on('will-navigate', (e) => e.preventDefault())
  wc.on('will-attach-webview', (e) => e.preventDefault())
  const close = () => {
    if (!win.isDestroyed()) win.destroy()
  }
  let runtimeErrors = 0
  wc.on('console-message', (event) => {
    if (event.level === 'error') runtimeErrors++
  })
  const timer = setTimeout(close, task.journey ? 65000 : 16000)
  signal.addEventListener('abort', close, { once: true })
  try {
    signal.throwIfAborted()
    await wc.loadURL(entry)
    let matched = false
    const details: string[] = []
    if (task.journey && bundle) {
      const evaluateStep = async (step: BrowserStep | null) => {
        let result = '未取得页面结果'
        for (let i = 0; i < 18; i++) {
          await wait(i ? 125 : 200, undefined, { signal })
          const source = '(' + operate.toString() + ')(' + JSON.stringify(step) + ')'
          const message: unknown = await wc.executeJavaScriptInIsolatedWorld(631, [{ code: source }])
          if (typeof message !== 'string') throw Error('页面检查结果格式无效。')
          result = message
          if (result === 'ok') break
        }
        return result
      }
      const initial = await evaluateStep(null)
      matched = initial === 'ok'
      details.push(matched ? '首页有可见内容' : initial)
      for (const [index, step] of task.journey.steps.entries()) {
        if (!matched) break
        const result = await evaluateStep(step)
        matched = result === 'ok'
        details.push(
          index +
            1 +
            '. ' +
            step.action +
            ' ' +
            step.target +
            (step.value === undefined ? '' : ' = ' + step.value) +
            ' · ' +
            (matched ? '通过' : result),
        )
      }
      await wait(200, undefined, { signal })
      if (runtimeErrors) {
        matched = false
        details.push('页面控制台有 ' + runtimeErrors + ' 条错误，请检查运行时与资源。')
      }
      const end = await viewFiles(task, signal)
      if (end.hash !== bundle.hash) throw Error('检查期间预览文件已变化，请重新检查。')
      a.previewHash = bundle.hash
    } else
      for (let i = 0; i < 20; i++) {
        await wait(220, undefined, { signal })
        const value = await wc.executeJavaScript('document.body?.innerText?.slice(0, 200000) ?? ""')
        if (typeof value === 'string' && value.includes(text)) {
          matched = true
          break
        }
      }
    const screenshot = await wc.capturePage()
    if (screenshot.isEmpty()) throw Error('未获取到页面截图。')
    if (bridge) {
      const overflow = await wc.executeJavaScript(
        'document.documentElement.scrollWidth > window.innerWidth + 2',
      )
      if (overflow) {
        matched = false
        details.push('显示区域存在横向溢出')
      }
      const calls = bridge.traces.filter((t) => t.status >= 200 && t.status < 300)
      if (!calls.length || bridge.traces.some((t) => t.status === 502)) {
        matched = false
        details.push('未验证实际本机接口请求或转发失败。')
      }
      details.push('本机服务回执 ' + calls.length + ' 次')
    }
    await fs.writeFile(safeChild(a.dir, captureName), screenshot.toPNG())
    const passed = matched && code >= 200 && code < 300 && new URL(wc.getURL()).origin === origin
    return {
      kind: 'page',
      name: task.journey ? (task.journey.steps.length ? '页面交互' : '首页加载') : '网页可见文字',
      status: passed ? 'pass' : 'fail',
      detail: task.journey
        ? ['HTTP ' + code, ...details].join('\n')
        : 'HTTP ' +
          code +
          ' · ' +
          url +
          ' · ' +
          (matched ? '找到' : '未找到') +
          '「' +
          text +
          '」。仅核对本机页面文字与截图。',
      image: join(a.dir, captureName),
    }
  } finally {
    signal.removeEventListener('abort', close)
    clearTimeout(timer)
    close()
    local?.close()
    await part.closeAllConnections()
  }
}

export async function previewProject(
  project: Project,
  parent: BrowserWindow,
  isolated: boolean,
  bundle?: Awaited<ReturnType<typeof viewFiles>>,
  bridge?: Bridge,
) {
  const root = bundle?.root || projectEntry(project)
  const path = safeChild(root, 'index.html')
  if (
    !(await fs
      .stat(path)
      .then((s) => s.isFile())
      .catch(() => false))
  )
    throw Error('未找到首页。React、Vue 工程请先运行 build 检查生成 dist。')
  const source = await pageServer(root, bundle?.hashes, bridge)
  const part = session.fromPartition('preview-' + randomUUID(), { cache: false })
  part.setPermissionRequestHandler((_wc, _perm, cb) => cb(false))
  part.setPermissionCheckHandler(() => false)
  part.on('will-download', (e) => e.preventDefault())
  part.webRequest.onBeforeRequest((d, cb) =>
    cb({
      cancel:
        !d.url.startsWith(source.url) && !(d.resourceType === 'image' && d.url.startsWith('data:image/')),
    }),
  )
  bindBridge(part, new URL(source.url).origin, bridge)
  const page = new BrowserWindow({
    parent,
    width: 1210,
    height: 795,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      session: part,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      devTools: false,
    },
  })
  page.setMenu(null)
  page.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  page.webContents.on('will-attach-webview', (e) => e.preventDefault())
  page.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(source.url)) e.preventDefault()
  })
  page.once('closed', () => {
    source.close()
    bridge?.stop()
    void part.closeAllConnections()
  })
  try {
    await page.loadURL(new URL(bridge?.path || '/', source.url).href)
    if (!isolated) page.show()
  } catch (e) {
    page.destroy()
    throw e
  }
}
