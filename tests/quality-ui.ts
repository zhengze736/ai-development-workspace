import { strict as assert } from 'node:assert'
import { writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { openApp, profile, noOverflow } from './app'
import { Store } from '../src/desktop/store'
import { detectProject } from '../src/desktop/projects'
import { active } from '../src/shared/model'

const live = process.env.ADW_RELAY_LIVE === 'codex'
const dir = profile('verify')
console.log('Quality UI', live ? 'live Codex, read-only role proposals' : 'fixture Codex', dir)
const web = join(dir, '看板前端')
const secondary = join(dir, '本机项目')
for (const p of [web, secondary]) {
  mkdirSync(p)
  writeFileSync(
    join(p, 'index.html'),
    '<!doctype html><html lang="zh-CN"><title>设备筛选</title><body>设备筛选</body></html>',
  )
}
const old = join(dir, 'state/old-codex')
mkdirSync(old, { recursive: true })
const d = new Store(join(old, 'workspace.sqlite'))
const p = detectProject(secondary)
d.set('project', p.id, p)
d.close()
process.env.DSH_HOME = join(dir, 'fixture-dsh')
const { app, win, button, resize, checkA11y, screenshot, nextChoice, errors } = await openApp(dir, true, true)
const state = () => win.evaluate(() => window.workspace.call('state'))
const dialog = win.getByRole('dialog')
const nav = (name: string) => win.locator('aside').getByRole('button', { name, exact: true })
const check = async (name: string) => {
  await win.waitForTimeout(360)
  await noOverflow(win)
  const issues = await checkA11y(name)
  await screenshot(name)
  assert.deepEqual(issues, [])
}
try {
  await nav('展开更多功能').waitFor()
  assert.equal(await nav('个人记忆').count(), 0)
  await nav('展开更多功能').click()
  await nav('个人记忆').waitFor()
  await nav('收起更多功能').click()
  if (!live) {
    await nextChoice(resolve('tests/fixture/codex.js'))
    await win.evaluate(async () => {
      const f = await window.workspace.call('choose', { kind: 'codex' })
      await window.workspace.call('setCodex', f)
    })
  }
  await nextChoice(web)
  await win.locator('.compose-bottom .execute').click()
  await button('岗位接力').waitFor()
  await win
    .getByLabel('任务需求')
    .fill(
      live
        ? '本地测试。请为一页设备列表规划按名称筛选、清空和空状态。每个岗位只输出一条能交接给下游的中文建议，最多四十字。不使用工具，不读取文件。'
        : '设备列表需要按名称筛选并保留选择',
    )
  await check('quality-home')
  await button('连接检查').click()
  await button('一键检查').click()
  await button('一键检查').waitFor({ timeout: 85000 })
  await win.locator('.connection-row').filter({ hasText: 'Orca' }).getByText('未找到程序').first().waitFor()
  const result = await win.evaluate(() => window.workspace.call('healthList'))
  assert.equal(result.length, 8)
  assert.ok(result.every((h) => h.checked))
  console.log(
    'diagnostics',
    result.map((s) => s.key + '=' + s.level),
  )
  assert.equal((await state()).tasks.length, 0)
  await check('quality-connections')
  await resize(980, 730)
  await check('quality-connections-small')
  await button('文件位置').click()
  await button('预览合并').click()
  await dialog.getByText(/新增 1 个项目/).waitFor()
  await check('quality-preview')
  await button('取消').click()
  assert.equal((await state()).projects.length, 1)
  await button('预览合并').click()
  await button('备份并合并').click()
  await win.getByText(/上次合并 .*新增 1 个项目/).waitFor()
  await check('quality-data')
  const again = await win.evaluate(() => window.workspace.call('profilePreview', 'codex'))
  assert.equal(again.projects.length + again.tasks, 0)
  await nav('工作台').click()
  await button('岗位接力').click()
  if (live) await dialog.getByRole('checkbox', { name: /带入各岗位/ }).uncheck()
  await dialog.getByText(/按上方顺序交接/).waitFor()
  await check('quality-relay')
  await dialog.getByRole('button', { name: '开始接力 · 3 次请求' }).click()
  const end = Date.now() + (live ? 380000 : 50000)
  while (Date.now() < end) {
    const current = await state()
    if (current.tasks.length === 1 && !active(current.tasks[0].status)) break
    await win.waitForTimeout(350)
  }
  const s = await state()
  const task = await win.evaluate((id) => window.workspace.call('task', id), s.tasks[0].id)
  console.log(
    'relay',
    task.status,
    task.room?.rounds[0].calls.map((c) => [c.role, c.state, c.text.length]),
  )
  assert.equal(task.status, 'replied')
  assert.equal(task.room?.relay?.completed.length, 3)
  assert.equal(task.room?.rounds.length, 1)
  await button('核对开发草稿').click()
  await win.getByLabel('开发草稿', { exact: true }).waitFor()
  await check('quality-handoff')
  await button('带回工作台').click()
  await win.getByLabel('任务需求').waitFor()
  assert.match(await win.getByLabel('任务需求').inputValue(), /产品建议[\s\S]*UI 设计建议[\s\S]*测试建议/)
  assert.equal((await state()).tasks.length, 1)
  const tracked = await win.evaluate(
    async (p) =>
      window.workspace.call('trackProject', { projectId: p, provider: 'antigravity', title: '项目跟进校验' }),
    p.id,
  )
  writeFileSync(join(secondary, 'list.js'), '// local follow')
  await nav('全部任务').click()
  await win.getByText('项目跟进校验', { exact: true }).first().click()
  await win.getByText('工程出现新改动', { exact: true }).first().waitFor()
  assert.equal((await state()).follow?.[tracked]?.files?.delta, 1)
  await resize(1370, 900)
  await check('quality-follow')
  assert.equal(
    (await state()).tasks.some((t) => active(t.status)),
    false,
  )
  assert.deepEqual(errors, [])
} finally {
  await app.close()
}
const again = await openApp(dir, false, true)
try {
  const s = await again.win.evaluate(() => window.workspace.call('state'))
  assert.equal(s.tasks.length, 2)
  assert.equal(s.projects.length, 2)
  assert.equal(s.tasks.filter((t) => t.flow === 'room').length, 1)
  console.log(
    'PASS first-use navigation, checks, preview, backup merge, 3-role handoff, local changes, restart, no duplicate send',
  )
} finally {
  await again.app.close()
}
