// End-to-end with real desktop and loopback protocol; assistant replies are simulated.
import { openApp, profile, noOverflow } from './app'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs'
import assert from 'node:assert/strict'
import { detectProject } from '../src/desktop/projects'
import { Store } from '../src/desktop/store'
import { defaults } from '../src/shared/workspace'
import { guidanceFile } from '../src/shared/organize'
const dir = profile('verify')
const requests: string[] = []
let invalid = false
const fixture = {
  name: '表格分页选择规则',
  category: '技术规范',
  role: 'frontend',
  tags: '表格、设备、分页',
  content: '使用稳定的设备编号保存选择状态，切换区域时清空。',
  criteria: '翻页后已选设备保持不变。',
  context: '',
  tradeoffs: '',
}
const server = createServer(async (req, res) => {
  const reply = (data: object) => {
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify(data))
  }
  if (req.url === '/v1/models') return reply({ data: [{ id: 'fixture' }] })
  if (req.url !== '/v1/chat/completions') {
    res.writeHead(404).end()
    return
  }
  let raw = ''
  for await (const chunk of req) raw += chunk
  const value = JSON.parse(raw)
  const msg = value.messages.at(-1).content as string
  requests.push(msg)
  const draft = msg.includes('已验收 · ')
    ? { ...fixture, name: '验收后沉淀的跨页规则' }
    : msg.includes('组件包介绍')
      ? { ...fixture, name: '筛选组件参考' }
      : msg.includes('已有版本')
        ? { ...fixture, content: fixture.content + '重新排序后保留选择。' }
        : fixture
  reply({ choices: [{ message: { content: invalid ? '模型响应无法识别' : JSON.stringify(draft) } }] })
})
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
const host = server.address()
assert.ok(host && typeof host !== 'string')
console.log('AI 资料整理界面 · 模拟模型', dir)
const src = join(dir, '看板项目')
const pack = join(dir, '通用筛选')
mkdirSync(src)
mkdirSync(pack)
mkdirSync(join(dir, 'state'))
const doc = join(dir, '设备表格.md')
writeFileSync(doc, '# 选择状态\n按设备编号保存勾选项。翻页时保留，切换区域清空。\npassword=DUMMY_REMOVED')
writeFileSync(join(pack, 'README.md'), '组件包介绍。设备列表使用筛选条件与分页。')
writeFileSync(join(pack, 'Panel.vue'), '<template><div>UNSHARED_SOURCE</div></template>')
const db = new Store(join(dir, 'state/workspace.sqlite'))
const p = detectProject(src)
db.set('project', p.id, p)
db.close()
const { app, win, button, resize, errors, checkA11y, nextChoice, screenshot } = await openApp(dir, true)
const d = win.locator('dialog')
const action = (name: string) => d.getByRole('button', { name, exact: true })
const nav = (name: string) => win.locator('aside').getByRole('button', { name, exact: true })
const state = () => win.evaluate(() => window.workspace.call('state'))
const defects: unknown[] = []
async function capture(name: string) {
  await win.waitForTimeout(180)
  await noOverflow(win)
  const style = await win.addStyleTag({
    content:
      '.toast{display:none!important}.path>span,.confirm-card small{color:transparent!important;background:#edeef4!important;border-radius:3px}',
  })
  try {
    if (process.env.ADW_EXE) await screenshot(name)
    else await win.screenshot({ path: join(dir, name + '.png'), scale: 'css', animations: 'disabled' })
  } finally {
    await style.evaluate((n) => n.parentNode?.removeChild(n))
  }
  const issues = (await checkA11y(name)).filter((s) => ['critical', 'serious'].includes(s.impact))
  if (issues.length) defects.push({ name, issues })
}
const analyze = async () => {
  await d.getByLabel('整理模型').selectOption('local')
  await action('AI 整理').click()
  await action('保存并使用').waitFor()
}
try {
  await win.evaluate(async (options) => window.workspace.call('options', options), {
    ...defaults,
    local: 'http://127.0.0.1:' + host.port + '/v1',
    localModel: 'fixture',
  })
  await win.evaluate(() => window.workspace.call('detectProvider', 'local'))
  await resize(1420, 940)
  await nav('研发资产库').click()
  await button('AI 收录').focus()
  await win.keyboard.press('Enter')
  await nextChoice(doc)
  await action('文件或 ZIP').click()
  await win.waitForFunction(
    () =>
      document.querySelector('dialog textarea') instanceof HTMLTextAreaElement &&
      !!(document.querySelector('dialog textarea') as HTMLTextAreaElement).value,
  )
  assert.doesNotMatch(await d.getByLabel('待整理内容').inputValue(), /DUMMY_REMOVED/)
  assert.equal(requests.length, 0)
  await d.getByLabel('整理模型').selectOption('local')
  await capture('100-input')
  await analyze()
  assert.equal(await d.getByLabel('资料名称').inputValue(), fixture.name)
  await d.getByLabel(/同时加入前端/).check()
  await capture('101-result')
  await action('保存并使用').click()
  await win.getByLabel('任务需求').waitFor()
  const local = await state(),
    item = local.resources.find((r) => r.name === fixture.name)!
  assert.ok(item.enabled)
  assert.ok(local.kits.find((k) => k.role === 'frontend')?.resourceIds.includes(item.id))
  assert.equal(local.tasks.length, 0)
  assert.equal((await win.evaluate(() => window.workspace.call('grantOverview'))).length, 0)
  await win.getByLabel('任务需求').fill('增加设备筛选表格')
  await win.locator('.match-toggle').click()
  await win
    .locator('.match-line')
    .filter({ hasText: fixture.name })
    .getByRole('button', { pressed: true })
    .waitFor()
  await nav('研发资产库').click()
  await button('AI 收录').click()
  await d.getByLabel('待整理内容').fill('设备表格分页重新排序后保留已选项。')
  await analyze()
  assert.ok(await action('保存并使用').isDisabled())
  await action('合并为新版本').click()
  await capture('102-merge')
  await action('AI 合并为新版本').click()
  await action('启用新版并使用').waitFor()
  assert.equal(await d.getByLabel('资料版本').inputValue(), '1.0.1')
  await action('启用新版并使用').click()
  await win.getByLabel('任务需求').waitFor()
  const saved = (await state()).resources.filter((r) => r.name === fixture.name)
  assert.equal(saved.length, 2)
  assert.equal(saved.find((r) => r.version === '1.0.0')?.enabled, false)
  assert.ok(saved.find((r) => r.version === '1.0.1')?.enabled)
  await nav('研发资产库').click()
  await button('导入资产').click()
  await action('用 AI 分析并导入').click()
  await nextChoice(pack)
  await action('资料文件夹').click()
  await d.getByLabel('导入资产类型').waitFor()
  assert.equal(await d.getByLabel('导入资产类型').inputValue(), 'components')
  await analyze()
  await action('保存并使用').click()
  await win.getByLabel('任务需求').waitFor()
  const imported = (await state()).resources.find((r) => r.name === '筛选组件参考')!
  assert.ok(imported.guide)
  assert.match(readFileSync(join(imported.path, guidanceFile), 'utf8'), /设备编号/)
  assert.ok(!existsSync(join(pack, guidanceFile)))
  assert.ok(!requests.some((x) => /UNSHARED_SOURCE|DUMMY_REMOVED/.test(x)))
  await nav('研发资产库').click()
  await button('AI 收录').click()
  await nextChoice(pack)
  await action('资料文件夹').click()
  await action('查看已有资料').waitFor()
  await action('关闭').click()
  const taskId = await win.evaluate(
    (projectId) => window.workspace.call('trackProject', { projectId, provider: 'codex', title: '分页联调' }),
    p.id,
  )
  writeFileSync(join(src, 'view.txt'), 'UNSHARED_SOURCE')
  await win.evaluate(
    (id) => window.workspace.call('reviewLocal', { id, acceptance: ['列表跨页保留选择'] }),
    taskId,
  )
  await nav('待验收')
    .or(win.locator('aside').getByRole('button', { name: /待验收 1/ }))
    .first()
    .click()
  await win.locator('main').getByText('分页联调', { exact: true }).click()
  await win.locator('.detail-tabs').getByText('验收', { exact: true }).click()
  await button('逐项验收').click()
  await d.locator('label.checkrow').first().click()
  await d.getByLabel('核验说明').fill('翻页后已选设备仍保持原状态。')
  await d.getByLabel(/自动整理经验/).check()
  await d.getByLabel('整理模型').selectOption('local')
  await capture('103-after-review')
  await action('确认已验收').click()
  await win.waitForFunction(
    async () => (await window.workspace.call('state')).collector?.inbox[0]?.state === 'pending',
  )
  assert.equal(
    (await state()).resources.some((r) => r.name === '验收后沉淀的跨页规则'),
    false,
  )
  await nav('研发资产库').click()
  await button('确认使用').waitFor()
  await capture('104-pending')
  await button('确认使用').click()
  await action('仅保存').click()
  await button('启用').waitFor()
  assert.equal((await state()).collector?.inbox.length, 0)
  assert.ok(!requests.some((x) => /UNSHARED_SOURCE|DUMMY_REMOVED/.test(x)))
  await nav('研发资产库').click()
  await win.locator('.experience-inbox summary').click()
  await button('关闭自动整理').click()
  await win.waitForFunction(async () => !(await window.workspace.call('state')).collector?.policies.length)
  invalid = true
  await resize(960, 660)
  await button('AI 收录').click()
  await d.getByLabel('待整理内容').fill('本地整理的原文')
  await d.getByLabel('整理模型').selectOption('local')
  await action('AI 整理').click()
  await d.getByRole('alert').waitFor()
  assert.equal(await d.getByLabel('待整理内容').inputValue(), '本地整理的原文')
  await action('手动整理').click()
  await capture('105-manual')
  await action('关闭').click()
  assert.deepEqual(defects, [])
  assert.deepEqual(errors, [])
  console.log(
    '通过 · 文件预览、AI 建议、合并、岗位方案、附加用法、重复识别、验收后待确认、关闭策略和离线手填。',
  )
} catch (e) {
  await screenshot('organize-error')
  console.log('当前页面', (await win.locator('body').innerText()).slice(-510), errors)
  throw e
} finally {
  await app.close()
  server.closeAllConnections()
  server.close()
}
