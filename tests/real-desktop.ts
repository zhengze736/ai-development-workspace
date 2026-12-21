import { openApp, profile, noOverflow } from './app'
import { join } from 'node:path'
import { cpSync, statSync, writeFileSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { strict as assert } from 'node:assert'
import { chromium } from 'playwright'
const dir = process.env.ADW_CONTINUE_TEST || profile('verify')
console.log('真实桌面验收', dir)
const { win, app, button, nextChoice, screenshot, errors, checkA11y, resize } = await openApp(dir, true)
try {
  if (!process.env.ADW_CONTINUE_TEST) {
    await screenshot('01-工作台')
    assert.ok(await button('Codex 已登录').isVisible())
    await button('新建项目').click()
    await win.getByPlaceholder('例如 港区设备管理').fill('设备巡检')
    await nextChoice(dir)
    await button('选择父目录').click()
    await button('创建项目').click()
    await button('在此开发').waitFor({ timeout: 65000 })
    await button('在此开发').click()
    cpSync('tests/fixture/inspection', join(dir, '设备巡检/site'), { recursive: true })
    await win
      .getByLabel('任务需求')
      .fill(
        '只修改 site/index.html，增加按设备名称搜索和清空，输入无结果时显示“暂无匹配设备”。保留原有四行数据。',
      )
    await win.locator('[data-action=resources]').click()
    await win.locator('dialog label').filter({ hasText: '列表交互验收' }).click()
    await button('确定选择').click()
    await win.getByRole('button', { name: /验收设置/ }).click()
    await win.locator('dialog textarea').fill('输入“岸桥”保留两台同名设备。\n无匹配可见空态，清空恢复四台。')
    await win.locator('dialog select').selectOption('test')
    await button('使用项目首页').click()
    await win.getByPlaceholder('例如 设备编号').fill('清空')
    await button('保存设置').click()
    await screenshot('02-任务内容')
    await win.getByLabel('执行位置').selectOption('managed')
    await button('开始执行').click()
    await button('确认并执行').click()
    await button('暂停').waitFor()
    await screenshot('03-执行中')
  } else {
    await win.locator('.task-row').first().click()
  }
  const id = (await win.evaluate(async () => (await window.workspace.call('state')).tasks))[0].id
  const started = Date.now()
  while (true) {
    const task = await win.evaluate((i) => window.workspace.call('task', i), id)
    const info = await win.evaluate((i) => window.workspace.call('logs', { id: i, seq: 1 }), id)
    console.log(task.status, info.at(-1)?.message.slice(0, 95))
    if (!['running', 'checking', 'preparing', 'stopping'].includes(task.status)) break
    if (Date.now() - started > 1200000) {
      await button('暂停').click()
      throw Error('真实任务等待超时')
    }
    await win.waitForTimeout(15000)
  }
  const t = await win.evaluate((i) => window.workspace.call('task', i), id)
  console.log(
    'checks',
    t.status,
    t.attempts[0].checks.map((c) => [c.name, c.status]),
    t.attempts[0].reason,
  )
  await win
    .locator('.detail-tabs')
    .waitFor({ timeout: 1000 })
    .catch(async () => {
      await button('全部任务').click()
      await win.locator('.task-row').first().click()
    })
  await screenshot('04-执行结果')
  assert.equal(t.status, 'review')
  assert.ok(
    t.attempts[0].checks.some(
      (c) => c.kind === 'page' && c.status === 'pass' && statSync(c.image!).size > 3000,
    ),
  )
  assert.ok(t.attempts[0].checks.some((c) => c.kind === 'script' && c.status === 'pass'))
  const browser = await chromium.launch({ channel: 'msedge', headless: true })
  const assertions: string[] = []
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    const pageErrors: string[] = []
    page.on('pageerror', (e) => pageErrors.push(e.message))
    await page.goto(pathToFileURL(join(t.project.path, 'site/index.html')).href)
    const input = page.locator('input:not([type=hidden])').first()
    const named = page.locator('tbody tr:visible').filter({ hasText: /CR-0|RTG-05|TR-07/ })
    assert.equal(await named.count(), 4)
    assertions.push('初始 4 条')
    await input.fill('岸桥')
    await page.waitForFunction(
      () =>
        Array.from(document.querySelectorAll('tbody tr')).filter((x) => x.getBoundingClientRect().height > 0)
          .length === 2,
    )
    assert.equal(await named.count(), 2)
    assert.match(await page.locator('body').innerText(), /CR-01/)
    assert.match(await page.locator('body').innerText(), /CR-02/)
    assertions.push('两条同名岸桥可见')
    await page.screenshot({ path: join(dir, '05-按名称筛选.png') })
    await input.fill('找不到该名称')
    await page.getByText('暂无匹配设备', { exact: true }).waitFor({ timeout: 4000 })
    assert.equal(await named.count(), 0)
    assertions.push('空结果提示')
    await page.screenshot({ path: join(dir, '06-空态.png') })
    await page.getByRole('button', { name: /清空/ }).click()
    assert.equal(await named.count(), 4)
    assert.equal(await input.inputValue(), '')
    assertions.push('清空恢复 4 条')
    await page.setViewportSize({ width: 390, height: 844 })
    await page.screenshot({ path: join(dir, '07-窄屏.png') })
    assert.deepEqual(pageErrors, [])
    assertions.push('浏览器无脚本异常')
  } finally {
    await browser.close()
  }
  if (!(await win.locator('.detail-tabs').isVisible())) {
    await button('全部任务').click()
    await win.locator('.task-row').first().click()
  }
  await win.getByRole('button', { name: /^改动/ }).click()
  await screenshot('08-文件差异')
  await button('验收').click()
  await screenshot('09-网页检查')
  const issues = await checkA11y('task')
  await resize(960, 660)
  await noOverflow(win)
  await resize(1360, 890)
  await button('逐项验收').click()
  const labels = win.locator('dialog label.checkrow')
  for (let i = 0; i < (await labels.count()); i++) await labels.nth(i).click()
  await win
    .locator('dialog textarea')
    .fill('自动化验收在独立 Edge 浏览器实际操作。' + assertions.join('，') + '。本次为本地练习数据。')
  await button('确认已验收').click()
  await win.getByText('已验收', { exact: true }).first().waitFor({ timeout: 24000 })
  const done = await win.evaluate((i) => window.workspace.call('task', i), id)
  assert.equal(done.status, 'accepted')
  const report = JSON.parse(readFileSync(join(done.attempts[0].dir, '工作流验收', 'result.json'), 'utf8'))
  assert.equal(report.status, 'completed')
  await button('核对版本').click()
  await win.getByText('当前工程与记录一致。', { exact: true }).waitFor()
  await screenshot('10-验收通过')
  writeFileSync(
    join(dir, 'real-report.json'),
    JSON.stringify(
      {
        id,
        version: (await win.evaluate(() => window.workspace.call('state'))).version,
        assertions,
        changes: done.attempts[0].changes.map((c) => c.path),
        checks: done.attempts[0].checks,
        status: done.status,
        workflow: report.status,
        errors,
        issues,
      },
      null,
      2,
    ),
  )
  assert.deepEqual(errors, [])
  console.log('真机结果', assertions, done.status, report.status)
} catch (error) {
  await screenshot('failure')
  throw error
} finally {
  const task = (await win.evaluate(() => window.workspace.call('state'))).tasks[0]
  if (task && ['running', 'checking', 'preparing', 'stopping'].includes(task.status)) {
    await win.evaluate((id) => window.workspace.call('pause', id), task.id)
    await win.waitForTimeout(1800)
  }
  await app.close()
}
