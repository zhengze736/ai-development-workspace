import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, readFileSync, copyFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { openApp, profile, noOverflow } from './app'
import { active } from '../src/shared/model'

const dir = profile('verify')
console.log('P2.2 桌面隔离回归 · 模拟讨论通道，**真实本机 HTTP 服务和浏览器**', dir)
const web = join(dir, '前端示例'),
  api = join(dir, '后端示例')
mkdirSync(web)
mkdirSync(join(api, 'src'), { recursive: true })
copyFileSync('tests/fixture/coordination/server.mjs.fixture', join(api, 'src/server.mjs'))
writeFileSync(
  join(web, 'index.html'),
  `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>测试</title></head>
<body><h1>设备列表</h1><button>查询</button><output>待查</output><script>
document.querySelector('button').onclick=async()=>{const res=await fetch('/api/devices');const data=await res.json();document.querySelector('output').textContent='本机返回 '+data.total+' 台'}
</script></body></html>`,
)
const { app, win, button, nextChoice, screenshot, resize, checkA11y, errors } = await openApp(dir, true)
const state = () => win.evaluate(() => window.workspace.call('state'))
const read = (id: string) => win.evaluate((key) => window.workspace.call('task', key), id)
const d = win.getByRole('dialog')
const access = (name: string) => win.locator('aside').getByRole('button', { name, exact: true })
const wait = async (n: number) => {
  for (let i = 0; i < 100; i++) {
    const x = (await state()).tasks
    if (x.length === n && !active(x[0].status)) return read(x[0].id)
    await win.waitForTimeout(400)
  }
  throw Error('未得到验收记录')
}
const a11y = async (name: string) => {
  await win.waitForTimeout(400)
  await noOverflow(win)
  const problems = await checkA11y(name)
  assert.deepEqual(problems, [])
}
try {
  const fake = resolve('tests/fixture/codex.js')
  await nextChoice(fake)
  await win.evaluate(async () => {
    const f = await window.workspace.call('choose', { kind: 'codex' })
    await window.workspace.call('setCodex', f)
  })
  await nextChoice(web)
  await win.locator('.compose-bottom .execute').click()
  await button('多人讨论').waitFor()
  await resize(1140, 810)
  await a11y('crew-home')
  await win.getByLabel('任务需求').fill('整理两个验收风险，使用模拟通道。')
  await button('多人讨论').click()
  await d.getByLabel('讨论议题').waitFor()
  await a11y('crew-invite')
  await screenshot('invite')
  await button('发送本轮').click()
  let t = await wait(1)
  assert.equal(t.status, 'replied')
  assert.equal(t.room?.rounds[0].calls[0].state, 'done')
  await button('专注讨论').click()
  await button('恢复工作台').click()
  await button('追问').click()
  await d.getByLabel('讨论议题').fill('请详细说明第一条')
  await button('发送本轮').click()
  await d.waitFor({ state: 'hidden' })
  for (let i = 0; i < 55; i++) {
    t = await read(t.id)
    if (t.room?.rounds.length === 2 && !active(t.status)) break
    await win.waitForTimeout(400)
  }
  assert.equal(t.room?.rounds.length, 2)
  assert.equal(t.room?.rounds[1].replyTo, t.room?.rounds[0].calls[0].id)
  await button('记录决定').first().click()
  await win.getByLabel('决定说明').fill('请检查设备列表总数和查询。')
  await button('采纳').click()
  await button('采纳项转计划').click()
  await win.getByLabel('任务需求').waitFor()
  assert.match(await win.getByLabel('任务需求').inputValue(), /设备列表总数/)
  await button('跨工程协作').click()
  await d.getByLabel('业务项目名称').fill('设备管理')
  await nextChoice(api)
  await button('添加已有后端目录').click()
  await button('保存关联').click()
  await d.getByLabel('协作方式').waitFor({ timeout: 16000 })
  await d.getByLabel('协作方式').selectOption('verify')
  await d.getByText('核对首条查询结果（可选）', { exact: true }).click()
  await d.getByLabel('接口数值检查').fill('GET /api/devices total = 13')
  await d.getByLabel('网页操作与预期').fill('点击 查询\n看到 本机返回 13 台')
  await d.locator('label.checkrow').filter({ hasText: '标准屏' }).click()
  await a11y('crew-confirm')
  await screenshot('joint-plan')
  await button('确认并联调').click()
  await d.waitFor({ state: 'hidden' })
  t = await wait(2)
  console.log('联合任务', t.status, t.group?.waitFor)
  assert.equal(t.status, 'review')
  assert.equal(t.group?.calls.length, 0)
  assert.equal(t.group?.traces.length, 2)
  assert.ok(t.group?.traces.every((r) => r.observation?.matches && r.observation.actual === 13))
  const [page] = await Promise.all([
    app.waitForEvent('window', { timeout: 20000 }),
    button('打开联调预览').click(),
  ])
  await page.getByRole('button', { name: '查询' }).click()
  await page.getByText('本机返回 13 台').waitFor({ timeout: 8000 })
  await page.close()
  const consent = win.locator('.co-consent')
  for (const el of await consent.locator('label.checkrow').all()) await el.click()
  await win.getByLabel('联调核验说明').fill('本机隔离联调验收。')
  await button('确认联合验收').click()
  await consent.getByText('本次已验收').waitFor()
  await a11y('crew-result')
  await screenshot('joint-end')
  await access('工作台').click()
  await button('本机工具').click()
  await d.getByText('软件连接', { exact: true }).waitFor()
  const missing = d.locator('section[aria-label]').filter({ hasText: '未检测到' }).first()
  if (await missing.count()) {
    await missing.getByRole('button', { name: '去官网安装' }).waitFor()
    assert.equal(await missing.getByRole('button', { name: '一键连接' }).count(), 1)
    assert.equal(await missing.getByRole('button', { name: '打开程序' }).count(), 0)
  }
  await d.getByLabel('按岗位筛选软件').selectOption({ label: '建模与图纸' })
  assert.equal(await d.locator('section[aria-label]').count(), 3)
  assert.equal(await d.locator('section[aria-label="ComfyUI"]').count(), 0)
  await d.getByLabel('按岗位筛选软件').selectOption('')
  await a11y('station-connect')
  await screenshot('station')
  await d.getByRole('button', { name: '新建工具任务' }).click()
  await d.getByRole('button', { name: '文件交接' }).click()
  await d.getByLabel('交接类型').selectOption('white')
  await d.getByLabel('固定机位').fill('相机 01，正视')
  await a11y('station-shot')
  await screenshot('camera-transfer')
  await d.getByLabel('交接类型').selectOption('none')
  await d.getByLabel('工具任务内容').fill('假数据文件核验')
  await d.locator('label.checkrow').click()
  await d.getByRole('button', { name: '生成投递单' }).click()
  await d.getByText('已投递', { exact: true }).waitFor()
  const row = (await win.evaluate(() => window.workspace.call('appsStatus'))).history[0]
  assert.equal(row.kind, 'file')
  const bytes = '{"example":true}'
  writeFileSync(join(row.folder, 'result.json'), bytes)
  writeFileSync(
    join(row.folder, 'receipt.json'),
    JSON.stringify({
      id: row.id,
      kind: row.kind,
      requestHash: row.link,
      status: 'completed',
      file: 'result.json',
      sha256: createHash('sha256').update(bytes).digest('hex'),
    }),
  )
  await button('核对回执').click()
  await d.getByText('已核验', { exact: true }).waitFor()
  await button('关闭').last().click()
  await access('AI 与设置').click()
  await button('协作用量').click()
  await d.getByLabel('手动记录').fill('示例余额 10 元')
  await button('保存记录').click()
  await d.getByText(/手动记录.*10 元/).waitFor()
  await a11y('cost-view')
  await screenshot('usage')
  assert.deepEqual(errors, [])
  console.log('通过 · 讨论、接续、决定、跨工程、联调与拒绝未授权写入、文件回执、用量和窄窗口')
} catch (e) {
  console.log(
    'alerts',
    (await win.locator('.toast,[role=alert]').allTextContents()).join(' ').slice(0, 280),
    errors.slice(0, 2),
  )
  await screenshot('problem').catch(() => {})
  throw e
} finally {
  for (const t of (await state()).tasks.filter((t) => active(t.status)))
    await win.evaluate((id) => window.workspace.call('pause', id), t.id)
  await app.close()
}
const again = await openApp(dir)
try {
  const existing = await again.win.evaluate(() => window.workspace.call('state'))
  assert.equal(existing.tasks.length, 2)
  assert.ok(existing.tasks.some((t) => t.status === 'accepted'))
  assert.equal(existing.projects.length, 2)
  const id = existing.tasks.find((t) => t.flow === 'group')!.id
  writeFileSync(
    join(api, 'src/server.mjs'),
    readFileSync(join(api, 'src/server.mjs'), 'utf8') + '\n// 外部变化\n',
  )
  const invalid = await again.win.evaluate(
    (key) => window.workspace.call('roomStages', { id: key, revision: 2 }),
    id,
  )
  assert.ok(invalid.length)
  assert.equal((await again.win.evaluate((key) => window.workspace.call('task', key), id)).status, 'blocked')
  console.log('通过 · 重启无重发，外部修改使旧验收失效')
} finally {
  await again.app.close()
}
