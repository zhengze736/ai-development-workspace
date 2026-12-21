import { openApp, profile, noOverflow } from './app'
import { join, resolve, basename } from 'node:path'
import { copyFileSync, existsSync, readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { active, primaryId, widgetId } from '../src/shared/model'
import { findNpm } from '../src/desktop/processes'
if (process.env.ADW_COOP_LIVE !== '1')
  throw Error('此测试调用真实 Codex。请在独立测试环境显式开启 ADW_COOP_LIVE=1。')
const resume = process.env.ADW_COOP_RESUME
const dir = resume || profile('verify')
if (!basename(dir).startsWith('adw-verify-') || !existsSync(join(dir, 'TEST_PROFILE')))
  throw Error('需要独立测试目录')
const web = join(dir, '设备清单前端'),
  server = join(dir, '隔离查询服务'),
  fixture = resolve('tests/fixture/coordination')
const request =
  '完善异常设备清单。按作业区筛选并分页，跨页选中，切区清空。允许删除末页唯一设备，成功后回到最后有效页，保留筛选和排序。删除明确失败时留在原页；超时或重复点击不应重复删除。仅使用本机测试数据。'
const contract =
  '沿用 GET /api/devices?area=东区或西区&page=1&sort=asc或desc，全部区域不传 area；每页固定 10，返回 {items:[{id,name,area,alarms}],total}，total 为筛选后去重设备总数。无刷新缓存。DELETE /api/devices/:id 成功返回 HTTP 200 JSON，未找到 404。D12 模拟受保护设备，返回 403 且不删除。保留原测试服务及启动握手。删除操作只保存在内存，服务重启恢复 13 条。'
const ui =
  '复用现有 DataTable。页面标题设备异常清单，保留本机验收示例数据。原生下拉框可访问名称为“区域”，选项“全部”“东区”“西区”。按钮为“下一页”“上一页”，排序可切换。显示“共 13 台”“第 1 页”等随实际数据变化的文字。每条设备有可见按钮如“删除 D11”，点击后页面内出现“确认删除”按钮，禁止原生弹窗。失败时出现“删除失败”文字。适配 1920 和 3840 大屏以及窄屏。'
const steps = [
  '看到 共 13 台',
  '选择 区域 = 东区',
  '看到 共 11 台',
  '点击 选择记录 D01',
  '点击 下一页',
  '看到 D11',
  '点击 删除 D11',
  '点击 确认删除',
  '看到 共 10 台',
  '看到 第 1 页',
  '已选中 选择记录 D01',
  '选择 区域 = 西区',
  '看到 D12',
  '点击 删除 D12',
  '点击 确认删除',
  '看到 删除失败',
  '看到 D12',
].join('\n')
console.log('Real P2.2', dir)
if (!resume) {
  for (const f of [web, server]) mkdirSync(join(f, 'src'), { recursive: true })
  const portal = 'tests/fixture/p21-react'
  for (const f of [
    'package.json',
    'index.html',
    'vite.config.ts',
    'tsconfig.json',
    'main.tsx',
    'style.css',
  ]) {
    copyFileSync(
      join(portal, f + '.fixture'),
      join(web, ['main.tsx', 'style.css'].includes(f) ? 'src' : '', f),
    )
  }
  copyFileSync(join(fixture, 'App.tsx.fixture'), join(web, 'src/App.tsx'))
  mkdirSync(join(web, 'vendor'))
  const sdk = 'resources/02 组件库/公共可视化组件库/0.3.0'
  for (const file of readdirSync(sdk))
    if (file.endsWith('.tgz')) copyFileSync(join(sdk, file), join(web, 'vendor', file))
  copyFileSync(join(fixture, 'server.mjs.fixture'), join(server, 'src/server.mjs'))
  copyFileSync(join(fixture, 'checks.mjs.fixture'), join(server, 'checks.mjs'))
  writeFileSync(
    join(server, 'package.json'),
    JSON.stringify({
      name: 'adw-fixture-local',
      private: true,
      type: 'module',
      scripts: { test: 'node --test checks.mjs' },
    }),
  )
  for (const f of [server, web])
    writeFileSync(
      join(f, 'README.md'),
      '隔离本机验收。禁止连接生产、读取凭据或其他工作目录。仅可修改 src，验收标准由工作台执行。',
    )
  execFileSync(
    process.execPath,
    [findNpm(process.execPath), 'install', '--prefer-offline', '--ignore-scripts', '--no-audit', '--no-fund'],
    { cwd: web, windowsHide: true, timeout: 220000 },
  )
}
const { app, win, button, errors, nextChoice, screenshot } = await openApp(dir, true)
const state = () => win.evaluate(() => window.workspace.call('state'))
try {
  for (let i = 0; i < 55 && !(await state()).connections.codex.ready; i++) await win.waitForTimeout(500)
  const initial = await state()
  assert.equal(initial.engine.login, 'signed-in')
  assert(!initial.engine.codex.includes('fixture'))
  console.log('Live CLI', initial.engine.version)
  const add = async (path: string) => {
    await nextChoice(path)
    return win.evaluate(async () =>
      window.workspace.call('project', await window.workspace.call('choose', { kind: 'dir' })),
    )
  }
  if (!resume) {
    const f = await add(web),
      b = await add(server)
    await win.evaluate(
      ([projectId, backendId]) =>
        window.workspace.call('saveTeam', { projectId, backendId, title: '港区设备管理' }),
      [f.id, b.id],
    )
    const draft = await win.evaluate((options) => window.workspace.call('roomPlan', options), {
      projectId: f.id,
      mode: 'develop' as const,
      role: 'frontend' as const,
      provider: 'codex' as const,
      resourceIds: [primaryId, widgetId],
      request,
      acceptance: [
        '前端分页和区域筛选、跨页选中，切区清空',
        '删除末页最后一条记录后保留筛选、排序和页码有效性',
        '明确拒绝时保持列表，支持确认、防重复及结果不明的核实',
      ],
    })
    assert.equal(draft.service, 'src/server.mjs')
    const key = await win.evaluate((choice) => window.workspace.call('roomStart', choice), {
      token: draft.token,
      approved: true,
      criteria: draft.criteria,
      contract,
      ui,
      steps,
      responseCheck: 'GET /api/devices total = 13',
      root: draft.root,
      path: '/',
      prefix: '/api',
      service: draft.service,
      frontend: 'src',
      backend: 'src',
      writers: { frontend: 'codex' as const, backend: 'codex' as const },
      reviewers: ['codex' as const],
      required: ['codex' as const],
      testFront: false,
      testBack: true,
      manual: false,
      writeApi: true,
      parallel: true,
      wide: true,
      allowRepair: true,
      budget: 9,
      minutes: 45,
    })
    console.log('Submitted', key)
  }
  await win.locator('aside').getByRole('button', { name: '全部任务', exact: true }).click()
  await win.locator('.task-row').first().click({ timeout: 25000 })
  const id = (await state()).tasks[0].id
  const read = () => win.evaluate((x) => window.workspace.call('task', x), id)
  let t = await read(),
    last = ''
  const start = Date.now()
  if (resume && process.env.ADW_COOP_NEXT) {
    const target = process.env.ADW_COOP_NEXT as 'frontend' | 'backend' | 'review' | 'both' | 'verify'
    await win.evaluate((x) => window.workspace.call('roomRecheck', x), {
      id,
      revision: t.group!.version,
      target,
      note: process.env.ADW_COOP_NOTE || '复核当前版本，解决已有验收信息指出的真实问题。',
    })
    t = await read()
  }
  while (active(t.status)) {
    const msg = [
      t.attempts.length,
      t.status,
      ...t.group!.phases.filter((s) => s.state === 'running').map((s) => s.id),
      t.group!.calls.map((c) => c.state).join('/'),
    ].join(' ')
    if (msg !== last) {
      console.log(msg)
      last = msg
    }
    if (Date.now() - start > 2700000) throw Error('time budget exhausted')
    await win.waitForTimeout(2000)
    t = await read()
    if (!active(t.status)) {
      await win.waitForTimeout(1400)
      t = await read()
    }
  }
  const g = t.group!
  console.log(
    'group',
    t.status,
    g.version,
    g.repairs,
    g.calls.map((x) => [x.role, x.state, !!x.session, x.inputTokens, x.outputTokens]),
    g.waitFor,
  )
  console.log(
    'checks',
    t.attempts.at(-1)?.checks.map((x) => [x.name, x.status, x.status !== 'pass' ? x.detail.slice(-420) : '']),
  )
  console.log(
    'issues',
    g.issues.map((x) => [x.location, x.actual.slice(0, 130)]),
  )
  await screenshot('group-result')
  assert.ok(['review', 'accepted'].includes(t.status))
  assert.ok(
    g.calls.some((x) => x.role === 'frontend' && x.session) &&
      g.calls.some((x) => x.role === 'backend' && x.session) &&
      g.calls.some((x) => x.role === 'qa' && x.session),
  )
  assert.equal(g.traces.filter((t) => t.method === 'DELETE' && t.status === 200).length, 2)
  assert.equal(g.traces.filter((t) => t.method === 'DELETE' && t.status === 403).length, 2)
  const [page] = await Promise.all([
    app.waitForEvent('window', { timeout: 26000 }),
    button('打开联调预览').click(),
  ])
  page.setDefaultTimeout(12500)
  const hiddenPreview = await app.browserWindow(page)
  await hiddenPreview.evaluate((window) => window.webContents.setBackgroundThrottling(false))
  await hiddenPreview.dispose()
  // The isolated preview can be off screen. Capture that window's native surface, not the desktop.
  const proof = async (file: string) => {
    await page.evaluate(() => document.fonts.ready)
    const preview = await app.browserWindow(page)
    try {
      const png = await preview.evaluate(async (window) => {
        const contents = window.webContents
        await contents.capturePage()
        await contents.executeJavaScriptInIsolatedWorld(631, [
          {
            code: 'new Promise(done => {requestAnimationFrame(() => requestAnimationFrame(() => done(true))); setTimeout(() => done(false), 1500)})',
          },
        ])
        await new Promise((done) => setTimeout(done, 450))
        return (await contents.capturePage()).toPNG().toString('base64')
      })
      const bytes = Buffer.from(png, 'base64')
      assert.ok(bytes.length > 2500 && bytes.readUInt32BE(16) > 400 && bytes.readUInt32BE(20) > 200)
      writeFileSync(join(dir, file), bytes)
    } finally {
      await preview.dispose()
    }
  }
  const find = (text: string) => page.getByText(text, { exact: false }).first().waitFor()
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await find('共 13 台')
  const area = page.getByRole('combobox', { name: '区域' })
  await area.selectOption({ label: '东区' })
  await find('共 11 台')
  await page.getByRole('checkbox', { name: '选择记录 D01', exact: true }).check()
  await click('下一页')
  await click('删除 D11')
  await click('确认删除')
  await find('共 10 台')
  await find('第 1 页')
  assert.equal(await page.getByRole('checkbox', { name: '选择记录 D01', exact: true }).isChecked(), true)
  await proof('east-success.png')
  await area.selectOption({ label: '西区' })
  await click('删除 D12')
  await click('确认删除')
  await find('删除失败')
  await find('D12')
  await proof('west-error.png')
  assert.notDeepEqual(readFileSync(join(dir, 'east-success.png')), readFileSync(join(dir, 'west-error.png')))
  await page.close()
  await noOverflow(win)
  if (t.status === 'review') {
    await win.waitForTimeout(700)
    const form = win.locator('.co-consent')
    for (const checkbox of await form.locator('label.checkrow').all()) await checkbox.click()
    await win
      .getByLabel('联调核验说明')
      .fill('独立本机自动化验收，已实测两种分辨率、真实请求、分页保留和删除失败。')
    await button('确认联合验收').click()
    for (let i = 0; i < 60 && (await read()).status !== 'accepted'; i++) await win.waitForTimeout(500)
  }
  t = await read()
  assert.equal(t.status, 'accepted')
  assert.deepEqual(errors, [])
  const problems = await win.evaluate((v) => window.workspace.call('roomStages', v), {
    id,
    revision: t.group!.version,
  })
  assert.deepEqual(problems, [])
  await screenshot('group-accepted')
  writeFileSync(
    join(dir, 'accepted.json'),
    JSON.stringify(
      {
        version: initial.version,
        rounds: t.attempts.length,
        real: g.calls.map((c) => [c.role, c.state, !!c.session]),
        requests: g.traces.length,
        pass: true,
      },
      null,
      2,
    ),
  )
  console.log('Real front/back/review accepted', t.attempts.length, g.traces.length)
} catch (e) {
  console.log('UI errors', errors.slice(0, 3), await win.locator('.toast,[role=alert]').allTextContents())
  await screenshot('group-error').catch(() => {})
  throw e
} finally {
  if ((await state()).tasks.some((x) => active(x.status)))
    for (const x of (await state()).tasks.filter((x) => active(x.status)))
      await win.evaluate((id) => window.workspace.call('pause', id), x.id)
  await app.close()
}
