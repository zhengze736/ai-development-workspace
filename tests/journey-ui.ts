import assert from 'node:assert/strict'
import { basename, dirname, join, resolve } from 'node:path'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { noOverflow, openApp, profile } from './app'
import { active } from '../src/shared/model'

const root = profile('verify')
const folder = join(root, '本机验收')
mkdirSync(folder)
writeFileSync(
  join(folder, 'index.html'),
  `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>已有网页</title></head>
<body><h1>设备清单</h1><label>区域<select><option>全场</option><option>东区</option></select></label>
<label for="key">搜索</label><input id="key"><label><input type="checkbox">仅显示待检</label>
<button>查询</button><output>尚未查询</output>
<script>document.querySelector('button').onclick=()=>{document.querySelector('output').textContent=document.querySelector('select').value+' '+document.querySelector('#key').value}</script></body></html>`,
)
const steps = [
  '选择 区域 = 东区',
  '填写 搜索 = 岸桥',
  '值为 搜索 = 岸桥',
  '未选中 仅显示待检',
  '点击 仅显示待检',
  '已选中 仅显示待检',
  '点击 查询',
  '看到 东区 岸桥',
  '看不到 尚未查询',
].join('\n')
console.log('P2.1 本机网页验收 · 隔离工程，不调用模型', root)
const { app, win, button, nextChoice, resize, errors, checkA11y, screenshot } = await openApp(root, true)
const state = () => win.evaluate(() => window.workspace.call('state'))
const shot = async (name: string) => {
  await win.waitForTimeout(280)
  await screenshot(name)
}
try {
  await nextChoice(folder)
  await win.locator('.compose-bottom .execute').click()
  await button('从需求开始').waitFor()
  await win.getByLabel('任务需求').fill('筛选东区设备，按名称查询。勾选待检条件后显示匹配记录。')
  await noOverflow(win)
  await button('从需求开始').click()
  await win.getByRole('dialog').waitFor()
  await win.keyboard.press('Escape')
  assert.equal((await state()).tasks.length, 0)
  await button('从需求开始').click()
  const d = win.getByRole('dialog')
  await d.getByLabel('执行方式').selectOption('manual')
  await d.getByLabel('网页操作步骤').fill('点击 查询')
  await button('开始检查').click()
  await d.getByRole('alert').waitFor()
  await d.getByLabel('网页操作步骤').fill(steps)
  await resize(1000, 740)
  await noOverflow(win)
  await shot('plan')
  assert.deepEqual(await checkA11y('journey-plan'), [])
  await button('开始检查').click()
  await d.waitFor({ state: 'hidden' })
  console.log('已确认计划')
  for (let retry = 0; retry < 90; retry++) {
    const row = (await state()).tasks[0]
    if (row && !active(row.status)) {
      assert.equal(row.status, 'review')
      break
    }
    await win.waitForTimeout(500)
  }
  console.log('检查结束')
  const id = (await state()).tasks[0].id
  const read = () => win.evaluate((i) => window.workspace.call('task', i), id)
  const t = await read()
  assert.equal(t.attempts.length, 1)
  assert.equal(t.journey?.manual, true)
  assert.ok(
    t.attempts[0].checks.some(
      (c) => c.kind === 'page' && c.status === 'pass' && c.detail.includes('9. 看不到'),
    ),
  )
  assert.ok(!active(t.status))
  await win.locator('.journey-status').getByRole('button', { name: '查看验收' }).click()
  assert(await button('逐项验收').isDisabled())
  console.log('准备打开预览')
  const [page] = await Promise.all([
    app.waitForEvent('window', { timeout: 18000 }),
    win.locator('.journey-status').getByRole('button', { name: '打开预览' }).click(),
  ])
  console.log('预览窗口已创建')
  page.setDefaultTimeout(10000)
  await page.getByLabel('搜索').fill('起重机')
  await page.getByRole('button', { name: '查询' }).click()
  await page.getByText('全场 起重机').waitFor()
  await page.close()
  console.log('预览交互通过')
  for (let retry = 0; retry < 24 && !(await read()).attempts.at(-1)?.previewedAt; retry++)
    await win.waitForTimeout(300)
  await noOverflow(win)
  await shot('result')
  assert.deepEqual(await checkA11y('journey-result'), [])
  await button('逐项验收').click()
  for (const field of await d.locator('.picker label').all()) await field.click()
  await d.locator('textarea').fill('隔离测试，预览已复核。')
  await button('确认已验收').click()
  await d.waitFor({ state: 'hidden', timeout: 45000 })
  assert.equal((await read()).status, 'accepted')
  const file = process.env.ADW_EXE
    ? join(dirname(process.env.ADW_EXE), '工作台功能清单.xlsx')
    : resolve('docs/工作台功能清单.xlsx')
  assert.ok(readFileSync(file).equals(readFileSync('docs/工作台功能清单.xlsx')))
  assert.equal(basename(file), '工作台功能清单.xlsx')
  // Native file association is replaced only in this isolated test. Validate both targets.
  await app.evaluate(({ shell }) => {
    const log: string[] = []
    Object.assign(globalThis, { __adwFeatureTargets: log })
    shell.openPath = async (path) => {
      log.push(path)
      return ''
    }
    shell.showItemInFolder = (path) => {
      log.push(path)
    }
  })
  await win.locator('aside').getByRole('button', { name: '使用指南', exact: true }).click()
  await button('功能清单 Excel').click()
  await button('定位功能清单').click()
  await noOverflow(win)
  await shot('features')
  assert.deepEqual(await app.evaluate(() => Reflect.get(globalThis, '__adwFeatureTargets')), [file, file])
  assert.deepEqual(errors, [])
  console.log('已核对 · 页面操作、预览、人工确认门槛、验收、窄屏、可访问性和两个 Excel 入口。')
} catch (e) {
  console.log('失败位置', String(e).slice(0, 600), errors.slice(0, 2))
  await shot('error').catch(() => {})
  throw e
} finally {
  await app.close()
}
const next = await openApp(root)
try {
  const saved = await next.win.evaluate(() => window.workspace.call('state'))
  assert.equal(saved.projects.length, 1)
  assert.equal(saved.tasks.length, 1)
  assert.equal(saved.tasks[0].status, 'accepted')
  console.log('重启验证通过 · 项目和验收结果保留，没有重复派单。')
} finally {
  await next.app.close()
}
