import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { openApp, profile, noOverflow } from './app'
import { active, primaryId, widgetId, type Task } from '../src/shared/model'
import { findNpm } from '../src/desktop/processes'

if (process.env.ADW_P21_LIVE !== '1')
  throw Error('请先阅读 P2.1 使用说明并显式设置 ADW_P21_LIVE=1。本项会使用真实 Codex。')
const dir = process.env.ADW_P21_RESUME || profile('verify')
if (!basename(dir).startsWith('adw-verify-') || !existsSync(join(dir, 'TEST_PROFILE')))
  throw Error('需要独立验证目录')
const project = process.env.ADW_P21_PROJECT || join(dir, '设备巡检')
const trial = resolve('tests/fixture/p21-react')
const paths: Record<string, string> = {
  'main.tsx': 'src/main.tsx',
  'App.tsx': 'src/App.tsx',
  'style.css': 'src/style.css',
  'records.ts': 'src/records.ts',
}
if (!process.env.ADW_P21_RESUME) {
  const fresh = !process.env.ADW_P21_PROJECT
  if (fresh) mkdirSync(join(project, 'src'), { recursive: true })
  for (const entry of readdirSync(trial)) {
    const name = entry.replace(/\.fixture$/, '')
    const to = join(project, paths[name] || name)
    const from = join(trial, entry)
    if (fresh) copyFileSync(from, to)
    assert.ok(readFileSync(from).equals(readFileSync(to)), '只允许使用未改动的专用验收工程 ' + name)
  }
  if (fresh) {
    const vendor = join(project, 'vendor')
    mkdirSync(vendor)
    const source = 'resources/02 组件库/公共可视化组件库/0.3.0'
    for (const f of readdirSync(source))
      if (f.endsWith('.tgz')) copyFileSync(join(source, f), join(vendor, f))
    execFileSync(
      process.execPath,
      [
        findNpm(process.execPath),
        'install',
        '--ignore-scripts',
        '--no-audit',
        '--no-fund',
        '--prefer-offline',
      ],
      { cwd: project, timeout: 240000, windowsHide: true },
    )
  }
}
console.log('P2.1 real Codex', dir)
const request =
  '在现有设备巡检页复用 DataTable。新增原生下拉框“区域”，选项为全部、东区和西区。每页 2 台，按钮为“上一页”“下一页”，增加“编号倒序”按钮。按 id 保留跨页和排序后的选择，切换区域清空并回到第一页。保留查看巡检日。页面简洁，适配桌面和窄屏。'
const criteria = [
  '选择区域和翻页后显示匹配设备，每页最多两台。',
  '跨页勾选、编号倒序不丢失选择，切换区域清空并回到第一页。',
  '点击查看巡检日，日期与原始数据一致。',
]
const scenario = [
  '看到 岸桥一号',
  '选择 区域 = 东区',
  '点击 选择记录 QC01',
  '点击 下一页',
  '看到 轮胎吊三号',
  '点击 选择记录 RT03',
  '点击 上一页',
  '已选中 选择记录 QC01',
  '点击 编号倒序',
  '已选中 选择记录 RT03',
  '选择 区域 = 西区',
  '看不到 岸桥一号',
  '选择 区域 = 东区',
  '未选中 选择记录 RT03',
  '点击 查看巡检日',
  '看到 巡检日 2026年10月19日',
].join('\n')
const { app, win, button, nextChoice, screenshot, errors, checkA11y, resize } = await openApp(dir, true)
const state = () => win.evaluate(() => window.workspace.call('state'))
const read = (id: string) => win.evaluate((key) => window.workspace.call('task', key), id)
const previewErrors: string[] = []
try {
  await win.waitForFunction(
    async () => (await window.workspace.call('state')).connections.codex.ready,
    null,
    { timeout: 35000 },
  )
  const engine = (await state()).engine
  assert.equal(engine.login, 'signed-in')
  assert.ok(!engine.codex.includes('fixture'))
  console.log('Real local Codex', engine.version, engine.login)
  if (!process.env.ADW_P21_RESUME) {
    await nextChoice(project)
    await win.locator('.compose-bottom .execute').click()
    await button('从需求开始').waitFor({ timeout: 25000 })
    await win.getByLabel('任务需求').fill(request)
    await button('从需求开始').click()
    const d = win.getByRole('dialog')
    await d.waitFor({ timeout: 30000 })
    await d.getByLabel('计划验收条件').fill(criteria.join('\n'))
    await d.getByLabel('网页操作步骤').fill(scenario)
    await noOverflow(win)
    await win.waitForTimeout(450)
    await screenshot('p21-plan')
    await checkA11y('p21-plan')
    await button('确认并开发').click()
    await d.waitFor({ state: 'hidden', timeout: 20000 })
  } else {
    await win.locator('.task-row').first().click()
    if (process.env.ADW_P21_RECHECK === '1') {
      const key = (await state()).tasks[0].id
      const t = await read(key)
      assert.equal(t.status, 'blocked')
      await win.evaluate(({ id, approval }) => window.workspace.call('recheck', { id, approval }), {
        id: key,
        approval: t.input.approval,
      })
    }
  }
  const id = (await state()).tasks[0].id
  let t: Task = await read(id)
  assert.ok(t.journey && t.input.provider === 'codex' && t.input.destination === 'managed')
  for (const rid of [primaryId, widgetId])
    assert(
      t.resources.some((r) => r.id === rid),
      'Missing resource ' + rid,
    )
  const started = Date.now()
  let prev = ''
  while (true) {
    t = await read(id)
    const a = t.attempts.at(-1)!
    const key = [a.seq, t.status, a.checks.length, a.repair || 0].join('/')
    if (key !== prev) {
      console.log(key, Math.round((Date.now() - started) / 1000) + 's')
      prev = key
    }
    if (!active(t.status)) {
      await win.waitForTimeout(1100)
      const next = await read(id)
      if (next.attempts.length === t.attempts.length && !active(next.status)) {
        t = next
        break
      }
    }
    if (Date.now() - started > 2400000) throw Error('Live test timeout')
    await win.waitForTimeout(1800)
  }
  console.log(
    JSON.stringify(
      t.attempts.map((a) => ({
        seq: a.seq,
        client: !!a.clientRunId,
        files: a.changes.map((c) => c.path),
        reason: a.reason?.slice(0, 180),
        status: a.status,
        checks: a.checks.map((c) => [c.name, c.status, c.status === 'pass' ? '' : c.detail.slice(-280)]),
      })),
    ),
  )
  await win.waitForTimeout(500)
  await screenshot('p21-result')
  assert(['review', 'accepted'].includes(t.status), 'Expected successful independent checks')
  assert.ok(t.attempts.some((a) => a.clientRunId))
  assert.ok(t.attempts.some((a) => a.changes.some((c) => c.path.startsWith('src/'))))
  assert.ok(t.attempts.at(-1)?.checks.some((c) => c.kind === 'page' && c.status === 'pass'))
  const open = win.locator('.journey-status').getByRole('button', { name: '打开预览', exact: true })
  await open.waitFor()
  const [page] = await Promise.all([app.waitForEvent('window', { timeout: 18000 }), open.click()])
  page.on('pageerror', (e) => previewErrors.push(e.message))
  await page.getByText('岸桥一号', { exact: true }).waitFor()
  const area = page.getByRole('combobox', { name: '区域', exact: true })
  const check = (code: string) => page.getByRole('checkbox', { name: '选择记录 ' + code, exact: true })
  const click = (text: string) => page.getByRole('button', { name: text, exact: true }).click()
  await area.selectOption({ label: '东区' })
  assert.equal(await page.locator('tbody tr').count(), 2)
  await check('QC01').check()
  await click('下一页')
  await check('RT03').check()
  await click('上一页')
  assert(await check('QC01').isChecked())
  await click('编号倒序')
  assert(await check('RT03').isChecked())
  await area.selectOption({ label: '西区' })
  assert.equal(await page.locator('tbody tr').count(), 2)
  assert.equal(await check('QC01').count(), 0)
  await area.selectOption({ label: '东区' })
  assert.equal(await check('RT03').isChecked(), false)
  await click('查看巡检日')
  await page.getByText('巡检日 2026年10月19日').waitFor()
  await page.screenshot({ path: join(dir, 'p21-preview.png'), fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: join(dir, 'p21-narrow.png'), fullPage: true })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true)
  assert.deepEqual(previewErrors, [])
  await page.close()
  await resize(1120, 790)
  await noOverflow(win)
  await checkA11y('p21-result')
  if (t.status === 'review') {
    await win.locator('.journey-status').getByRole('button', { name: '查看验收', exact: true }).click()
    await button('逐项验收').click()
    const dialog = win.getByRole('dialog')
    for (const c of await dialog.locator('.picker label').all()) await c.click()
    await dialog
      .locator('textarea')
      .fill('自动化验收演练。已在真实预览逐项操作，核对分页、选中、排序、区域切换和巡检日。')
    await button('确认已验收').click()
    await dialog.waitFor({ state: 'hidden', timeout: 45000 })
  }
  t = await read(id)
  assert.equal(t.status, 'accepted')
  assert.ok(t.attempts.at(-1)?.reviewed)
  assert.deepEqual(errors, [])
  await screenshot('p21-accepted')
  await win.evaluate((key) => window.workspace.call('verify', key), id)
  assert.equal((await read(id)).status, 'accepted')
  writeFileSync(
    join(dir, 'validated.json'),
    JSON.stringify(
      {
        version: (await state()).version,
        realCodex: engine.version,
        rounds: t.attempts.length,
        repair: t.attempts.some((a) => a.repair),
        verified: true,
        checks: t.attempts.at(-1)?.checks.map((c) => c.status),
        status: t.status,
      },
      null,
      2,
    ),
  )
  console.log('P2.1 desktop live successful', t.attempts.length, 'rounds')
} catch (e) {
  await screenshot('p21-problem').catch(() => {})
  console.log(
    'Alerts and errors',
    errors.slice(0, 2),
    (await win.locator('[role=alert],.toast').allTextContents()).join(' ').slice(0, 320),
  )
  throw e
} finally {
  await app.close()
}
