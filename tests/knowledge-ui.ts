import { openApp, profile, noOverflow } from './app'
import { join, resolve } from 'node:path'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import assert from 'node:assert/strict'
import { guideFiles } from '../src/shared/knowledge'
const root = profile('verify')
const live = process.env.ADW_V3_LIVE === '1'
const docs = process.env.ADW_GUIDE === '1'
console.log('Knowledge UI', live ? 'real Codex' : 'fixture', root)
const vault = join(root, '外部仓库')
mkdirSync(join(vault, '.obsidian'), { recursive: true })
writeFileSync(join(vault, '变更说明.md'), '# 变更说明\n调度看板统一核对采集基线。')
const { app, win, button, errors, nextChoice, screenshot, checkA11y, resize } = await openApp(root, true)
const nav = (name: string) => win.locator('aside').getByRole('button', { name, exact: true })
const dialog = win.locator('dialog')
const dButton = (name: string) => dialog.getByRole('button', { name, exact: true })
const state = () => win.evaluate(() => window.workspace.call('state'))
const screenshots: string[] = [],
  checks: string[] = [],
  violations: string[] = []
const shot = async (name: string) => {
  await win.waitForTimeout(260)
  await noOverflow(win)
  const problems = await checkA11y(name)
  if (problems.length) violations.push(name + ' ' + problems.map((p) => p.rule).join(' '))
  if (docs) {
    const style = await win.addStyleTag({
      content:
        '.toast{display:none!important}.path>span,.project-select select,.dialog-body .flex>small,.dialog-body>.note,.task-side .path,.dir-line .path,.confirm-card small,.reply code{color:transparent!important;text-shadow:none!important;background:#e7e9f2!important;border-radius:5px}.project-select select{width:190px!important}.dialog-body .starter-options small{color:var(--hint)!important;background:none!important}',
    })
    try {
      await win.waitForTimeout(330)
      await win.screenshot({
        path: join(root, name + '.png'),
        animations: 'disabled',
        scale: 'css',
        timeout: 36000,
      })
    } finally {
      await style.evaluate((el) => el.parentNode?.removeChild(el))
    }
  } else await screenshot(name)
  screenshots.push(name)
}
function done(s: string) {
  checks.push(s)
  console.log(s)
}
async function until(test: () => Promise<boolean>, timeout = 50000) {
  const start = Date.now()
  while (!(await test())) {
    if (Date.now() - start > timeout) throw Error('等待结果超时')
    await win.waitForTimeout(300)
  }
}
try {
  await until(async () => !!(await state()).intelligence.tools.graphVersion)
  await shot('01-home')
  assert.equal(await win.getByText(/创建示例|示例工程|试用设备/).count(), 0)
  assert.equal((await state()).projects.length, 0)
  await nav('AI 与设置').click()
  await button('记忆与图谱').click()
  await shot('23-tools')
  await button('安装 Obsidian').click()
  await shot('24-install')
  await nextChoice(root)
  await dButton('更改位置').click()
  assert.ok((await dialog.innerText()).includes(root))
  await dButton('取消').click()
  if (!live) {
    await button('模型连接').click()
    await nextChoice(resolve('tests/fixture/codex.js'))
    await button('指定路径').click()
    await dButton('使用并检测').click()
    await win.getByText('codex-cli SIMULATION', { exact: true }).waitFor()
  }
  await nav('个人记忆').click()
  await nextChoice(vault)
  await button('连接已有库').click()
  await win.locator('.vault-row strong').filter({ hasText: '外部仓库' }).waitFor()
  await win.getByLabel('记忆关键词').fill('采集基线')
  await button('搜索笔记').click()
  await win.getByText('变更说明', { exact: true }).waitFor()
  await shot('25-vault')
  assert.equal(readFileSync(join(vault, '变更说明.md'), 'utf8'), '# 变更说明\n调度看板统一核对采集基线。')
  done('已验证外部库只读搜索、安装位置选择与工具检测')
  await nav('项目').click()
  await button('新建项目').click()
  await dialog.getByPlaceholder('例如 港区设备管理').fill('数据服务')
  const parent = join(root, '业务工程')
  mkdirSync(parent)
  await nextChoice(parent)
  await dButton('选择父目录').click()
  await dialog.getByRole('button', { name: /后端 · Node/ }).click()
  await shot('07-create')
  await dButton('创建项目').click()
  await button('在此开发').waitFor({ timeout: 65000 })
  const project = (await state()).projects[0]
  assert.equal(project.role, 'backend')
  for (const path of guideFiles) assert.ok(existsSync(join(project.path, path)))
  const setup = (await state()).intelligence.setups[project.id]
  assert.equal(setup.index?.state, 'ready', setup.index?.info)
  await win.getByLabel('代码符号').fill('healthStatus')
  await button('查找符号').click()
  await win
    .getByText(/src\/health.mjs:/)
    .first()
    .waitFor({ timeout: 30000 })
  await shot('26-graph')
  await button('查看工程文档').click()
  await dialog.getByText(/通用开发规则/).waitFor()
  await shot('27-rules')
  await win.keyboard.press('Escape')
  done('已验证新建后端、自动初始化、图谱搜索和项目规则预览')
  await nav('个人记忆').click()
  await button('新增记忆').click()
  await dialog.getByLabel('适用范围').selectOption('project')
  await dialog.getByPlaceholder('一句话说明适用条件').fill('服务核验口径')
  await dialog.getByPlaceholder('以空格或逗号分隔').fill('healthStatus 健康检查')
  await dialog.locator('textarea').fill('健康检查核对代号是 PORT-618，说明调用链时需标注这个代号。')
  await shot('28-note')
  await dButton('保存记忆').click()
  await dialog.waitFor({ state: 'hidden' })
  await win.getByLabel('记忆关键词').fill('healthStatus')
  await button('搜索笔记').click()
  await win.getByText('服务核验口径', { exact: true }).waitFor()
  await nav('项目').click()
  await win.locator('main .asset').first().click()
  await button('在此开发').click()
  await button('只读分析').click()
  const title =
    '找出 healthStatus 在哪里定义、在哪里调用。按本次记忆中的口径写出核对代号，保留相对路径。仅做简短只读分析，禁止修改文件或连接外部服务。'
  await win.getByLabel('任务需求').fill(title)
  await win.getByLabel('执行位置').selectOption('managed')
  await button('开始分析').click()
  await dialog.locator('.recall b').filter({ hasText: '服务核验口径' }).waitFor()
  assert.match(await dialog.innerText(), /PORT-618/)
  await shot('29-recall')
  await dButton('开始分析').click()
  await until(async () => !!(await state()).tasks.length)
  const id = (await state()).tasks[0].id
  await until(
    async () => !['preparing', 'running', 'checking', 'stopping'].includes((await state()).tasks[0].status),
    600000,
  )
  const task = await win.evaluate((key) => window.workspace.call('task', key), id)
  const a = task.attempts[0]
  assert.equal(task.status, 'review', a.reason)
  assert.equal(a.changes.length, 0)
  assert.ok(a.context?.snippets.some((s) => s.title === '服务核验口径'))
  assert.ok(
    a.context?.symbols.some((s) => s.file === 'src/health.mjs'),
    JSON.stringify(a.context?.symbols),
  )
  assert.doesNotMatch(readFileSync(join(a.dir, '执行提示词.md'), 'utf8'), /PORT-618/)
  if (live) {
    assert.match(a.reply, /PORT-618/)
    assert.match(a.reply, /health\.mjs/)
    assert.match(a.reply, /server\.mjs/)
  }
  await win.locator('summary').filter({ hasText: '检索来源' }).click()
  await shot('30-context')
  done('执行前展示记忆，传递所选摘录并定位源码，保留引用记录')
  await nav('使用指南').click()
  assert.equal(await win.getByText(/创建示例|示例项目/).count(), 0)
  await resize(960, 660)
  for (const name of ['工作台', '项目', '个人记忆', 'AI 与设置']) {
    await nav(name).click()
    if (name === 'AI 与设置') await button('记忆与图谱').click()
    await win.waitForTimeout(200)
    await noOverflow(win)
  }
  done('通过窄窗口和移除旧入口检查')
  const report = {
    live,
    version: (await state()).version,
    checks,
    errors,
    violations,
    screenshots,
    graph: setup.index,
    agentContext: a.context?.symbols,
    selected: a.context?.snippets.length,
    success: task.status === 'review',
    replyVerified: live,
  }
  writeFileSync(join(root, 'knowledge.json'), JSON.stringify(report, null, 2))
  assert.deepEqual(errors, [])
  assert.deepEqual(violations, [])
} catch (e) {
  await screenshot('error')
  console.log('末尾内容', (await win.locator('body').innerText()).slice(-370), errors)
  throw e
} finally {
  const t = (await state()).tasks.find((t) => ['running', 'checking', 'preparing'].includes(t.status))
  if (t) {
    await win.evaluate((id) => window.workspace.call('pause', id), t.id)
    await win.waitForTimeout(1400)
  }
  await app.close()
}
