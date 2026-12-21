import type { Project } from '../shared/model'
import { BrowserWindow, session } from 'electron'
import { join, extname } from 'node:path'
import { createServer } from 'node:http'
import { promises as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { pageURL, type Capture } from './checks'
import { safeChild, sensitive, excluded } from './files'

function projectEntry(project: Project) {
  if (!['html', 'react', 'vue'].includes(project.starter || '')) throw Error('请使用已有项目的开发服务。')
  return safeChild(project.path, project.starter === 'html' ? 'site' : 'dist')
}
async function pageServer(root: string) {
  const mime: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.json': 'application/json',
    '.mjs': 'text/javascript; charset=utf-8',
    '.woff2': 'font/woff2',
    '.webp': 'image/webp',
  }
  const server = createServer(async (req, res) => {
    try {
      const address = server.address()
      if (
        !address ||
        typeof address === 'string' ||
        req.headers.host !== '127.0.0.1:' + address.port ||
        req.method !== 'GET'
      )
        throw Error()
      const name =
        decodeURIComponent(new URL(req.url || '/', 'http://localhost').pathname.slice(1)) || 'index.html'
      const type = mime[extname(name)]
      if (!type || name.split('/').some((x) => sensitive(x) || excluded(x))) throw Error()
      const file = safeChild(root, name)
      if ((await fs.stat(file)).size > 3000000) throw Error()
      const data = await fs.readFile(file)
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
export const browserCheck: Capture = async (task, a, signal) => {
  const { url, text } = task.input.page!
  const local = url === '项目首页' ? await pageServer(projectEntry(task.project)) : undefined
  const entry = local?.url || pageURL(url)
  const origin = new URL(entry).origin
  const part = session.fromPartition('page-check-' + randomUUID(), { cache: false })
  part.setPermissionRequestHandler((_wc, _perm, callback) => callback(false))
  part.setPermissionCheckHandler(() => false)
  part.on('will-download', (e) => e.preventDefault())
  let code = 0
  part.webRequest.onBeforeRequest((d, cb) => {
    const u = new URL(d.url)
    cb({ cancel: u.origin !== origin && !(d.resourceType === 'image' && u.protocol === 'data:') })
  })
  part.webRequest.onCompleted((d) => {
    if (d.resourceType === 'mainFrame') code = d.statusCode
  })
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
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
  const timer = setTimeout(close, 16000)
  signal.addEventListener('abort', close, { once: true })
  try {
    signal.throwIfAborted()
    await wc.loadURL(entry)
    let matched = false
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
    await fs.writeFile(safeChild(a.dir, '网页检查.png'), screenshot.toPNG())
    const passed = matched && code >= 200 && code < 300 && new URL(wc.getURL()).origin === origin
    return {
      kind: 'page',
      name: '网页可见文字',
      status: passed ? 'pass' : 'fail',
      detail:
        'HTTP ' +
        code +
        ' · ' +
        url +
        ' · ' +
        (matched ? '找到' : '未找到') +
        '「' +
        text +
        '」。仅核对本机页面文字与截图。',
      image: join(a.dir, '网页检查.png'),
    }
  } finally {
    signal.removeEventListener('abort', close)
    clearTimeout(timer)
    close()
    local?.close()
    await part.closeAllConnections()
  }
}

export async function previewProject(project: Project, parent: BrowserWindow, isolated: boolean) {
  const root = projectEntry(project)
  const path = safeChild(root, 'index.html')
  if (
    !(await fs
      .stat(path)
      .then((s) => s.isFile())
      .catch(() => false))
  )
    throw Error('未找到首页。React、Vue 工程请先运行 build 检查生成 dist。')
  const source = await pageServer(root)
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
    void part.closeAllConnections()
  })
  try {
    await page.loadURL(source.url)
    if (!isolated) page.show()
  } catch (e) {
    page.destroy()
    throw e
  }
}
