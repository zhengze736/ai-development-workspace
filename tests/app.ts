import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { createRequire } from 'node:module'
import { _electron as electron, type Page } from 'playwright'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url)
const output = resolve('verification')
mkdirSync(output, { recursive: true })
export const profile = (prefix = 'test') => {
  const dir = mkdtempSync(join(output, 'adw-' + prefix + '-'))
  writeFileSync(join(dir, 'TEST_PROFILE'), 'Isolated local test data')
  return dir
}
export async function openApp(dir: string, axe = false, simple = false) {
  const executablePath = process.env.ADW_EXE
  const env = { ...process.env, ADW_TEST_PROFILE: dir }
  const app = await electron.launch({
    executablePath,
    args: executablePath ? [] : ['.'],
    env,
    timeout: 35000,
  })
  const errors: string[] = []
  const win = await app.firstWindow({ timeout: 25000 })
  win.on('pageerror', (e) => errors.push(e.message))
  win.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text().slice(0, 240))
  })
  win.setDefaultTimeout(12000)
  const button = (name: string) => win.getByRole('button', { name, exact: true })
  const screenshot = async (name: string) => {
    await win.evaluate(() => document.fonts.ready)
    await win.waitForTimeout(120)
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const host = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('file:'))
      if (!host) throw Error('主窗口不存在')
      // A hidden test window may still have the frame from before a state change.
      await host.webContents.capturePage()
      await host.webContents.executeJavaScriptInIsolatedWorld(631, [
        {
          code: 'new Promise(done => {requestAnimationFrame(() => requestAnimationFrame(() => done(true))); setTimeout(() => done(false), 1500)})',
        },
      ])
      await new Promise((done) => setTimeout(done, 220))
      const frame = await host.webContents.capturePage()
      return frame.toPNG().toString('base64')
    })
    const bytes = Buffer.from(png, 'base64')
    assert.ok(bytes.length > 1500, '未捕获到桌面窗口内容')
    writeFileSync(join(dir, name + '.png'), bytes)
  }
  const checkA11y = async (name: string) => {
    const violations = await win.evaluate(async () => {
      const w = window as unknown as {
        axe: {
          run: () => Promise<{ violations: { id: string; impact: string; nodes: { target: string[] }[] }[] }>
        }
      }
      const result = await w.axe.run()
      return result.violations.map((v) => ({
        rule: v.id,
        impact: v.impact,
        targets: v.nodes.map((n) => n.target).slice(0, 8),
      }))
    })
    writeFileSync(join(dir, 'axe-' + name + '.json'), JSON.stringify(violations, null, 2))
    if (violations.length) console.log(name, JSON.stringify(violations).slice(0, 850))
    return violations
  }
  const resize = async (width: number, height: number) => {
    await app.evaluate(
      ({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h),
      [width, height],
    )
    await win.waitForFunction((w) => Math.abs(window.innerWidth - w) < 45, width)
    await win.waitForTimeout(180)
  }
  const nextChoice = async (filename: string) => {
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
    }, filename)
  }
  try {
    // Electron can expose the initial blank window before loadFile has navigated.
    // A reload there interrupts startup and the hidden window cannot capture a frame.
    await win.waitForURL((url) => url.protocol === 'file:' && url.pathname.endsWith('/renderer/index.html'), {
      waitUntil: 'domcontentloaded',
      timeout: 25000,
    })
    if (axe) {
      await win.addInitScript({ path: require.resolve('axe-core/axe.min.js') })
      await win.reload()
    }
    await win.getByRole('heading', { name: '工作台', exact: true }).waitFor()
    await win.waitForFunction(() => !document.querySelector('.connection')?.textContent?.includes('检测中'))
    // Existing route tests exercise the expanded navigation. The first-run suite uses the default view.
    const more = button('展开更多功能')
    if (!simple && (await more.isVisible())) await more.click()
    assert.equal(
      await win.evaluate(() => typeof (window as unknown as { require?: unknown }).require),
      'undefined',
    )
    return { win, app, button, screenshot, checkA11y, resize, nextChoice, errors }
  } catch (err) {
    console.log('启动异常', win.url().split(':')[0], errors)
    try {
      if (win.url().startsWith('file:'))
        await Promise.race([screenshot('startup-error').catch(() => {}), win.waitForTimeout(4500)])
    } finally {
      await app.close()
    }
    throw err
  }
}
export const noOverflow = async (win: Page) => {
  const areas = await win.evaluate(() =>
    [
      ...document.querySelectorAll(
        'main,header,.compose-bottom,.title,.section-head,aside,.nav-bottom,.tab-body,.task-side,.dialog-body,.actions',
      ),
    ]
      .filter((el) => el.scrollWidth - el.clientWidth > 4)
      .map((el) => [el.className, el.scrollWidth, el.clientWidth]),
  )
  assert.deepEqual(areas, [])
}
