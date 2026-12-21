import { chromium } from 'playwright'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { mkdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const out = resolve('verification/manual')
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({ channel: 'msedge', headless: true })
const page = await browser.newPage({ viewport: { width: 1390, height: 900 } })
const remote: string[] = []
const errors: string[] = []
page.on('request', (req) => {
  if (/^https?:/.test(req.url())) remote.push(req.url())
})
page.on('pageerror', (e) => errors.push(e.message))
try {
  await page.context().setOffline(true)
  await page.goto(pathToFileURL(resolve(process.env.ADW_MANUAL || 'docs/操作手册.html')).href)
  assert.equal(await page.locator('nav a').count(), 14)
  await page.evaluate(() => document.querySelectorAll('img').forEach((img) => (img.loading = 'eager')))
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll('main img')).every(
      (i) => (i as HTMLImageElement).naturalWidth > 200,
    ),
  )
  const count = await page.locator('main img').count()
  assert.equal(count, 61)
  await page.screenshot({ path: join(out, '首页.png') })
  for (let i = 0; i < 14; i++) {
    const link = page.locator('nav a').nth(i)
    await link.click()
    assert.ok(page.url().endsWith('#s' + String(i + 1).padStart(2, '0')))
  }
  await page.locator('nav a').nth(3).click()
  await page.screenshot({ path: join(out, '新建项目.png') })
  await page.locator('#s04 .zoom').click()
  await page.locator('dialog').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('dialog').waitFor({ state: 'hidden' })
  await page.locator('nav a').nth(7).click()
  // Verify copy interaction without overwriting the user's clipboard.
  await page.evaluate(
    "Object.defineProperty(navigator,'clipboard',{value:{writeText(s){document.body.dataset.copied=s;return Promise.resolve()}}}); void 0",
  )
  await page.locator('#s08 .copy').first().click()
  assert.ok((await page.locator('body').getAttribute('data-copied'))?.includes('site/index.html'))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: join(out, '手机.png') })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  await page.emulateMedia({ media: 'print' })
  assert.equal(await page.locator('nav').isVisible(), false)
  assert.deepEqual(errors, [])
  assert.deepEqual(remote, [])
  const report = {
    chapters: 14,
    images: count,
    offline: true,
    links: true,
    zoom: true,
    copyControl: 'isolated clipboard',
    mobile: true,
    printStyles: true,
    remote,
    errors,
  }
  writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2))
  console.log(report)
} finally {
  await browser.close()
}
