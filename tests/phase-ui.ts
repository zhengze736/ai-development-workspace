import { openApp, profile, noOverflow } from './app'
import { join, resolve } from 'node:path'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
const live = process.env.ADW_REAL_PROVIDER
if (live && !['deepseek', 'antigravity', 'codex'].includes(live)) throw Error('Unknown real provider')
const dir = profile(live ? 'verify' : 'test')
const { win, app, button, errors, resize, nextChoice, checkA11y, screenshot } = await openApp(dir, true)
console.log('Workspace E2E', live || 'simulated', dir)
const issues: string[] = []
const shots: string[] = []
const checks: string[] = []
const shot = async (name: string, scan = true) => {
  if (!process.env.ADW_DEMO_SHOTS) {
    await noOverflow(win)
    if (scan) {
      const failures = await checkA11y(name)
      if (failures.length) issues.push(name + ' ' + failures.map((x) => x.rule).join(' '))
    }
    await screenshot(name)
    shots.push(name)
    return
  }
  await win.waitForTimeout(310)
  await noOverflow(win)
  const style = await win.addStyleTag({
    content:
      '.toast{display:none!important}.path>span,.project-select select,.dialog-body .flex>small,.dialog-body>.note,.task-side .path,.ticket .path,.dir-line .path,.confirm-card small{color:transparent!important;text-shadow:none!important;background:#e5e8f3!important;border-radius:5px} .path>span{min-width:88px} .dialog-body .starter-options small{color:var(--hint)!important;background:none!important}',
  })
  try {
    await win.evaluate(() => document.fonts.ready)
    await win.waitForTimeout(220)
    await win.screenshot({
      path: join(dir, name + '.png'),
      animations: 'disabled',
      scale: 'css',
      timeout: 32000,
    })
  } finally {
    await style.evaluate((el) => el.parentNode?.removeChild(el))
  }
  shots.push(name)
}
const nav = (name: string) => win.locator('aside').getByRole('button', { name, exact: true })
const dialog = win.locator('dialog')
const dialogButton = (name: string) => dialog.getByRole('button', { name, exact: true })
const state = () => win.evaluate(() => window.workspace.call('state'))
const wait = async (text: string) => {
  await win.getByText(text, { exact: true }).first().waitFor({ timeout: 25000 })
}
const done = (s: string) => {
  checks.push(s)
  console.log('通过', s)
}
const getTask = (id: string) => win.evaluate((id) => window.workspace.call('task', id), id)
try {
  await shot('01-home')
  await nav('AI 与设置').click()
  await shot('02-settings')
  await win.locator('.provider-card').filter({ hasText: 'DeepSeek Harness' }).click()
  await shot('03-deepseek')
  await win.locator('.provider-card').filter({ hasText: 'Antigravity' }).click()
  await shot('04-antigravity')
  await button('工作偏好').click()
  await win.getByLabel('每轮时限（分钟）').fill('25')
  await button('保存设置').click()
  await wait('设置已保存')
  await shot('05-preferences')
  await button('文件位置').click()
  await shot('06-locations')
  await button('模型连接').click()
  await win
    .locator('.provider-card')
    .filter({
      hasText: live === 'antigravity' ? 'Antigravity' : live === 'deepseek' ? 'DeepSeek Harness' : 'Codex',
    })
    .click()
  if (!live) {
    await nextChoice(resolve('tests/fixture/codex.js'))
    await button('指定路径').click()
    await dialogButton('使用并检测').click()
    await wait('codex-cli SIMULATION')
  } else {
    await button('测试连接').click()
    await dialogButton('发送测试请求').click()
    await dialog.waitFor({ state: 'hidden', timeout: 100000 })
    const current = (await state()).connections[live as 'deepseek' | 'antigravity' | 'codex']
    assert.ok(current.verifiedAt, current.error || current.info)
    await button('设为默认并选用').click()
    await wait('设置已保存')
  }
  done('执行器选择与设置保存')
  await nav('项目').click()
  await button('新建项目').click()
  await dialog.getByPlaceholder('例如 港区设备管理').fill('港区运营门户')
  const parent = join(dir, '工程')
  mkdirSync(parent)
  await nextChoice(parent)
  await dialogButton('选择父目录').click()
  await shot('07-create')
  await dialogButton('创建项目').click()
  await button('在此开发').waitFor({ timeout: 65000 })
  await shot('08-project')
  const previewPage = app.waitForEvent('window', { timeout: 16000 })
  await button('预览页面').click()
  const peek = await previewPage
  await peek.getByRole('heading', { name: '港区运营门户' }).waitFor()
  await peek.close()
  done('验收前预览项目首页')
  const p = (await state()).projects[0]
  assert.equal(p.starter, 'html')
  assert.equal(p.name, '港区运营门户')
  done('通过独立目录创建中文静态工程')
  await nav('工作流').click()
  await shot('09-workflows')
  await button('岗位索引').click()
  await shot('09-roles')
  await dialog.locator('tbody tr').filter({ hasText: 'UE' }).locator('button').first().click()
  await win.getByLabel('筛选岗位').selectOption('ue')
  assert.equal(await win.locator('main .asset').count(), 1)
  await shot('10-ue')
  await nav('Skills').click()
  await button('导入').click()
  await dialog.getByLabel('所属岗位').selectOption('ui')
  await shot('11-skill-import')
  await dialogButton('取消').click()
  await nav('MCP 服务').click()
  await shot('12-mcp')
  done('岗位筛选与导入入口')
  await nav('项目知识').click()
  await button('新增知识').click()
  await dialog.getByPlaceholder('例如 设备编号规则').fill('首页展示口径')
  await dialog
    .locator('textarea')
    .fill('首页 h1 标题应显示“港区设备运营中心”。浏览器标签页继续显示“港区运营门户”。')
  await dialogButton('保存条目').click()
  await wait('首页展示口径')
  await shot('13-knowledge')
  await nav('协作收单').click()
  await button('新增协作单').click()
  await dialog.getByPlaceholder('如 FE-001').fill('FE-001')
  await dialog.getByLabel('任务名称').fill('调整首页标题')
  const req = live
    ? '根据项目知识中的首页展示口径，仅更新 site/index.html 的 h1 文本，保留其他内容。无需启动浏览器或额外子进程，桌面端负责运行测试。'
    : '模拟前端开发流程，核对原始标题'
  await dialog.getByLabel('原始需求').fill(req)
  await dialog
    .getByPlaceholder('每行一条')
    .fill(live ? '首页标题为港区设备运营中心，浏览器标签页仍为港区运营门户。' : '练习工程标题保留。')
  await shot('14-ticket')
  await dialogButton('保存任务单').click()
  await button('带入工作台').waitFor()
  await shot('15-inbox')
  await button('带入工作台').click()
  await win
    .getByRole('button', { name: /^项目知识/ })
    .last()
    .click()
  await dialog.locator('label.checkrow').first().click()
  await dialogButton('确定选择').click()
  await win.getByRole('button', { name: /验收设置/ }).click()
  await dialog.locator('select').selectOption('test')
  await dialogButton('使用项目首页').click()
  await dialog.getByPlaceholder('例如 设备编号').fill(live ? '港区设备运营中心' : '港区运营门户')
  await shot('16-check')
  await dialogButton('保存设置').click()
  if (await win.getByLabel('执行位置').count()) await win.getByLabel('执行位置').selectOption('managed')
  await shot('17-compose')
  assert.equal(await win.getByLabel('执行 AI', { exact: true }).inputValue(), live || 'codex')
  await button(live === 'antigravity' ? '反重力自动执行' : '开始执行').click()
  await dialogButton('确认并执行').click()
  await button('暂停').waitFor({ timeout: 15000 })
  const id = (await state()).tasks[0].id
  const t0 = Date.now()
  while (true) {
    const row = await getTask(id)
    if (!['preparing', 'running', 'checking', 'stopping'].includes(row.status)) break
    if (Date.now() - t0 > 480000) throw Error('任务超时')
    await win.waitForTimeout(2100)
  }
  const task = await getTask(id)
  const a = task.attempts[0]
  console.log(
    '执行结果',
    task.status,
    a.provider,
    a.reason,
    a.checks.map((c) => [c.kind, c.status]),
  )
  assert.equal(task.status, 'review')
  assert.equal(task.knowledge?.length, 1)
  assert.ok(task.input.ticketId)
  assert.equal(a.provider, live || 'codex')
  assert.equal(a.checks.find((c) => c.kind === 'script')?.status, 'pass')
  assert.equal(a.checks.find((c) => c.kind === 'page')?.status, 'pass')
  if (live) {
    const body = readFileSync(join(p.path, 'site/index.html'), 'utf8')
    assert.ok(body.includes('<h1>港区设备运营中心</h1>'))
    assert.ok(body.includes('<title>港区运营门户</title>'))
    assert.deepEqual(
      a.changes.map((c) => c.path),
      ['site/index.html'],
    )
  }
  await wait('待复核')
  await win.getByRole('button', { name: /^改动/ }).click()
  await shot('18-changes')
  await button('验收').click()
  await shot('19-review')
  await button('逐项验收').click()
  await dialog.locator('label.checkrow').click()
  await dialog.locator('textarea').fill('独立测试程序已核对文件内容、标题和真实 npm 检查结果。')
  await dialogButton('确认已验收').click()
  await wait('已验收')
  assert.ok((await getTask(id)).attempts[0].reviewed)
  done('项目知识、协作收单、原工作流、脚本和验收复查')
  await nav('协作收单').click()
  await button('导出回执').click()
  await win.locator('.ticket>.path').first().waitFor({ timeout: 20000 })
  const receipt = JSON.parse(readFileSync((await state()).tickets[0].resultPath!, 'utf8'))
  assert.equal(receipt.status, 'accepted')
  assert.equal(receipt.deployment, false)
  done('验收后导出本地回执')
  await nav('交付与回滚').click()
  await button('生成交付包').click()
  await dialog.getByPlaceholder('例如 1.0.0').fill('1.0.0')
  await dialog.locator('textarea').fill('首次本机验收版本')
  await shot('20-package')
  await dialogButton('核验并打包').click()
  await button('启动本机站点').waitFor({ timeout: 20000 })
  await button('启动本机站点').click()
  await dialogButton('确认启用').click()
  await button('打开网页').waitFor()
  await shot('21-release')
  const preview = (await state()).previews[0]
  assert.ok(preview.url.startsWith('http://127.0.0.1:'))
  const browser = await chromium.launch({ channel: 'msedge', headless: true })
  try {
    const page = await browser.newPage()
    await page.goto(preview.url)
    assert.equal(await page.title(), p.name)
    assert.equal(await page.locator('h1').innerText(), live ? '港区设备运营中心' : p.name)
    await page.screenshot({ path: join(dir, '22-browser.png') })
  } finally {
    await browser.close()
  }
  await button('停止站点').click()
  await button('启动本机站点').waitFor()
  done('真实生成静态包、回环地址访问、Edge 验证和停止站点')
  await resize(960, 660)
  for (const name of ['工作台', '项目', '工作流', '项目知识', '协作收单', '交付与回滚', 'AI 与设置']) {
    await nav(name).click()
    await win.waitForTimeout(160)
    await noOverflow(win)
  }
  done('窄窗口七个主页面布局')
  assert.deepEqual(errors, [])
  writeFileSync(
    join(dir, 'phase-report.json'),
    JSON.stringify(
      {
        provider: live || 'fixture',
        checks,
        shots,
        errors,
        issues,
        task: id,
        receipt,
        hash: (await state()).releases[0].hash,
      },
      null,
      2,
    ),
  )
  assert.deepEqual(issues, [])
} catch (e) {
  console.log('页面末尾', (await win.locator('body').innerText()).slice(-510), errors)
  await screenshot('problem')
  throw e
} finally {
  const t = (await state()).tasks.find((t) =>
    ['running', 'checking', 'preparing', 'stopping'].includes(t.status),
  )
  if (t) {
    await win.evaluate((id) => window.workspace.call('pause', id), t.id)
    await win.waitForTimeout(1700)
  }
  await app.close()
}
