import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openApp, profile, noOverflow } from './app'
import { Store } from '../src/desktop/store'
import { defaults } from '../src/shared/workspace'

const dir = profile('verify')
console.log('反重力桌面草稿测试 · 隔离任务', dir)
const root = join(dir, 'test-001')
const nested = join(root, '测试项目-001')
mkdirSync(nested, { recursive: true })
writeFileSync(join(nested, 'package.json'), '{"name":"fixture"}')
mkdirSync(join(dir, 'state'))
const db = new Store(join(dir, 'state/workspace.sqlite'))
const project = {
  id: 'example',
  path: root,
  name: 'test-001',
  vcs: '文件夹',
  stack: '本地工程',
  updated: 1,
  branch: '',
}
const request = '初始化一下这个工程'
const initial = {
  projectId: project.id,
  mode: 'develop',
  provider: 'antigravity',
  request,
  acceptance: [request],
  resourceIds: [],
  destination: 'managed',
  role: 'frontend',
}
const sample = {
  id: 'fixture-task',
  project,
  title: request,
  status: 'failed',
  updated: Date.now(),
  input: initial,
  resources: [],
  knowledge: [],
  attempts: [
    {
      seq: 1,
      provider: 'antigravity',
      status: 'failed',
      cliSession: { id: '01234567-89ab-4cde-8fab-000000000001', sent: true, protocol: 'acp' },
      reason: '模拟服务不可用。',
      prompt: request,
      checks: [],
      changes: [],
      reply: '',
      start: Date.now(),
      end: Date.now(),
    },
  ],
  history: [],
}
db.set('project', project.id, project)
db.set('task', sample.id, sample)
db.set('summary', sample.id, {
  id: sample.id,
  title: request,
  status: 'failed',
  mode: 'develop',
  project: project.name,
  projectId: project.id,
  updated: sample.updated,
  provider: 'antigravity',
  checks: 0,
})
db.set('setting', 'options', { ...defaults, provider: 'antigravity' })
db.close()
const { app, win, button, resize, screenshot, errors, checkA11y } = await openApp(dir, true)
const state = () => win.evaluate(() => window.workspace.call('state'))
const dialog = win.locator('dialog')
const preview = dialog.getByLabel('反重力草稿内容')
const route = win.getByLabel('执行位置', { exact: true })
const close = async () => {
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
}
const shot = async (name: string) => {
  await noOverflow(win)
  const hidden = await win.addStyleTag({
    content: 'dialog textarea,.path>span,.task-side .path{color:transparent!important;background:#e7eaf3;border-radius:4px}',
  })
  try {
    if (process.env.ADW_EXE) await screenshot(name)
    else
      await win.screenshot({
        path: join(dir, name + '.png'),
        animations: 'disabled',
        scale: 'css',
        timeout: 32000,
      })
  } finally {
    await hidden.evaluate((el) => el.parentNode?.removeChild(el))
  }
}
try {
  const detected = await win.evaluate(() => window.workspace.call('antigravityApp', 'example'))
  console.log('app found', !!detected.file, 'folders', detected.folders.length)
  assert.deepEqual(detected.folders, [nested])
  if (process.env.ADW_EXPECT_AGY) assert.ok(detected.file.toLowerCase().endsWith('antigravity.exe'))
  // Do not overwrite the real clipboard in tests.
  await app.evaluate(() => Reflect.set(globalThis, '__name', (value: unknown) => value))
  await app.evaluate(({ clipboard }) => {
    clipboard.writeText = async (text) => {
      Object.assign(globalThis, { testTransfer: text })
    }
  })
  assert.equal(await route.inputValue(), 'desktop')
  await win.getByLabel('任务需求').fill(request)
  await shot('01-home')
  await win.getByLabel('任务需求').press('Control+Enter')
  await dialog.getByLabel('目标工程目录').waitFor()
  assert.equal(await dialog.locator('.recall').count(), 0)
  await dialog.getByLabel('目标工程目录').selectOption(nested)
  assert.ok((await preview.inputValue()).includes(nested))
  assert.ok(!(await preview.inputValue()).includes('07 任务记录'))
  const resources = dialog.getByRole('checkbox')
  assert.equal(await resources.isChecked(), false)
  await resources.check()
  assert.match(await preview.inputValue(), /参考资料/)
  await resources.uncheck()
  assert.doesNotMatch(await preview.inputValue(), /参考资料/)
  assert.equal(await dialog.getByRole('option', { name: '子工程 · 测试项目-001' }).count(), 1)
  const data = await preview.inputValue()
  await button('复制草稿').click()
  assert.equal(await app.evaluate(() => (globalThis as { testTransfer?: string }).testTransfer), data)
  assert.equal((await state()).tasks.length, 1)
  await close()
  await button('切换为自动执行').click()
  assert.equal(await route.inputValue(), 'managed')
  assert.equal(await win.getByRole('button', { name: '打开反重力桌面草稿' }).count(), 0)
  await button('改用反重力应用').click()
  assert.equal(await route.inputValue(), 'desktop')
  await win.locator('.task-row').first().click()
  await button('转到反重力应用').waitFor()
  await shot('02-recovery')
  await button('转到反重力应用').click()
  await dialog.getByLabel('目标工程目录').selectOption(nested)
  assert.equal(await preview.inputValue(), data)
  await shot('03-preview')
  assert.deepEqual(await checkA11y('preview'), [])
  await resize(960, 660)
  await shot('04-small')
  await preview.fill('ADW_HANDOFF_44 · 桌面草稿验证，无须执行代码。')
  assert.equal(await dialog.getByLabel('目标工程目录').isDisabled(), true)
  if (process.env.ADW_REAL_AGY_DRAFT === '1') {
    await button('打开反重力应用').click()
    await dialog.getByText(/已请求打开反重力/).waitFor()
    await button('完成').click()
  } else await close()
  const t = await win.evaluate(() => window.workspace.call('task', 'fixture-task'))
  assert.equal(t.status, 'failed')
  assert.equal(t.attempts.length, 1)
  assert.equal((await state()).tasks.length, 1)
  assert.deepEqual(errors, [])
  console.log('通过 · 路由、目录核对、手动复制、旧任务独立草稿、无重发、窄窗口与可访问性')
} catch (e) {
  await screenshot('failure')
  throw e
} finally {
  await app.close()
}
