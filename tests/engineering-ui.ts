// Isolated demo data. No live model calls. Real Orca CLI is optional, read-only, no projects registered.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openApp, profile, noOverflow } from './app'
import { execute } from '../src/desktop/processes'
import { Store } from '../src/desktop/store'
import { detectProject } from '../src/desktop/projects'
import { widgetId } from '../src/shared/model'

const dir = profile('verify')
console.log('研发资产界面 · 隔离模拟项目', dir)
const project = join(dir, '港区运营看板')
mkdirSync(project)
writeFileSync(
  join(project, 'package.json'),
  JSON.stringify({ name: 'simulated-board', dependencies: { vue: '3.5.0' } }),
)
const p = detectProject(project)
mkdirSync(join(dir, 'state'))
const store = new Store(join(dir, 'state', 'workspace.sqlite'))
store.set('project', p.id, p)
store.close()
const { app, win, resize, button, errors, checkA11y, screenshot } = await openApp(dir, true)
const nav = (name: string) => win.locator('aside').getByRole('button', { name, exact: true })
const dlg = win.locator('dialog')
const dbtn = (name: string) => dlg.getByRole('button', { name, exact: true })
const state = () => win.evaluate(() => window.workspace.call('state'))
const defects: unknown[] = []
async function capture(name: string, privateData = false) {
  await win.waitForTimeout(200)
  await noOverflow(win)
  const mask = await win.addStyleTag({
    content:
      '.toast{display:none!important}.path>span, .access-preview code, .access-config pre{color:transparent!important;background:#eef0f5!important;border-radius:5px}' +
      (privateData ? '.orca-tree .path>span{visibility:hidden}' : ''),
  })
  try {
    if (process.env.ADW_EXE) await screenshot(name)
    else await win.screenshot({ path: join(dir, name + '.png'), scale: 'css', animations: 'disabled' })
  } finally {
    await mask.evaluate((e) => e.parentNode?.removeChild(e))
  }
  const severe = (await checkA11y(name)).filter((r) => ['critical', 'serious'].includes(r.impact))
  if (severe.length) defects.push({ name, severe })
}
const title = '港区设备表格的筛选约定'
const criteria = '切换分页后保留设备类型和筛选值'
const request = '为设备管理页面增加表格、筛选表单和趋势图'
let preset = ''
try {
  await resize(1430, 940)
  await nav('研发资产库').click()
  await button('写经验').focus()
  await win.keyboard.press('Enter')
  await dlg.getByLabel('标题', { exact: true }).fill(title)
  await dlg.getByLabel('所属岗位').selectOption('frontend')
  await dlg.getByLabel('匹配关键词').fill('港区、设备、表格、筛选')
  await dlg
    .getByLabel('经验与做法')
    .fill('使用稳定的设备编号作为行标识。跨页切换保留筛选，切换作业区域时清空已选设备。')
  await dlg.getByLabel('验收要点', { exact: false }).fill(criteria)
  await capture('71-practice')
  await dbtn('预览原文').click()
  await dlg.getByText(criteria, { exact: true }).waitFor()
  await dbtn('保存到资产库').click()
  await button('启用').click()
  await dbtn('确认启用').click()
  await button('分享此版本').waitFor()
  const r = (await state()).resources.find((x) => x.name === title)!
  assert.ok(r.enabled && existsSync(join(r.path, 'README.md')))
  assert.ok(readFileSync(join(r.path, r.entry), 'utf8').includes(criteria))
  await button('分享此版本').click()
  await dlg.locator('label.checkrow').filter({ hasText: '另附已选自定义资料' }).click()
  await capture('72-sharing')
  await dbtn('导出清单').click()
  await dlg.getByText('组合已导出', { exact: true }).waitFor()
  preset = await dlg.locator('.path>span').innerText()
  await dbtn('完成').click()
  await nav('研发资产库').click()
  await win.getByLabel('搜索研发资产').fill('作业区域')
  await win.locator('.bank-row').filter({ hasText: title }).waitFor()
  await win.getByLabel('搜索研发资产').fill('')
  await capture('70-bank')
  await button('岗位方案').click()
  await win.getByLabel('资产岗位').selectOption('frontend')
  await win.locator('.kit-pick label.checkrow').filter({ hasText: title }).click()
  await button('保存岗位方案').click()
  await win.waitForFunction(
    async (id) => (await window.workspace.call('state')).kits.some((k) => k.resourceIds.includes(id)),
    r.id,
  )
  await capture('73-kit')
  await button('客户端接入').click()
  await dlg.getByLabel('接入客户端').selectOption('orca')
  assert.ok(await dlg.getByLabel(/仅通过 MCP/).isChecked())
  assert.ok(await dlg.locator('label.checkrow').filter({ hasText: title }).locator('input').isChecked())
  await dbtn('启用本项目岗位').click()
  await dlg.getByText(/本机 MCP 已响应 · 9 个只读工具/).waitFor({ timeout: 25000 })
  assert.ok(!existsSync(join(project, '.agents')))
  assert.match(await dlg.locator('pre').innerText(), /orca/)
  await capture('74-mcp')
  await dbtn('关闭').click()
  await button('用于当前草稿').click()
  await win.getByLabel('任务需求').fill(request)
  await capture('69-home')
  await win.locator('.match-toggle').click()
  await button('查看所选经验的验收要点').click()
  await win.locator('.match-list label').filter({ hasText: criteria }).click()
  await win.getByLabel('组件导出名').selectOption('DataTable')
  await button('设为必用').click()
  await win.getByText(/必用 DataTable/).waitFor()
  await win.locator('.match-toggle').evaluate((e) => e.scrollIntoView({ block: 'start' }))
  await capture('75-matching')
  await resize(960, 660)
  await capture('76-match-small')
  await nav('研发资产库').click()
  await capture('77-bank-small')
  await nav('项目').click()
  await win.locator('main').getByText(p.name, { exact: true }).first().click()
  await button('跟进本地开发').click()
  await dlg.getByLabel('跟进标题').fill(request)
  await dlg.getByLabel('记录岗位资料与组件要求').check()
  await dlg.getByLabel('详细需求（选填）').fill('仅更新设备页，保留接口。')
  await dlg.locator('.match-toggle').click()
  await dlg.getByLabel('组件导出名').selectOption('DataTable')
  await dbtn('设为必用').click()
  await dbtn('查看所选经验的验收要点').click()
  await dlg.locator('label').filter({ hasText: criteria }).click()
  await dbtn('记录当前版本').click()
  await button('交给本地 AI').click()
  await win.waitForFunction(
    () =>
      document.querySelector<HTMLButtonElement>('dialog .dialog-footer button.primary')?.disabled === false,
  )
  assert.ok(await dbtn('复制任务要求').isEnabled())
  const brief = await dlg.getByLabel('任务要求预览').inputValue()
  for (const term of ['保留接口', title, criteria, 'DataTable', 'adw_recommend'])
    assert.ok(brief.includes(term))
  assert.ok(!brief.includes('作为行标识'))
  await dbtn('关闭').click()
  await button('发起本地复核').click()
  await dbtn('比对并送验').click()
  await win.getByText(/改动文件中未找到同文件/).waitFor()
  await resize(1430, 940)
  await capture('78-block')
  writeFileSync(
    join(project, 'DeviceList.vue'),
    '<script setup lang="ts">\nimport { DataTable } from "@visual-customizer/widgets-vue"\n</script>\n<template><DataTable /></template>',
  )
  await button('重新发起复核').click()
  await dbtn('比对并送验').click()
  await win.getByText(/DeviceList.vue:4/).waitFor()
  await capture('79-pass')
  await button('逐项验收').click()
  await dlg.locator('label.checkrow').first().click()
  await dlg.getByLabel('核验说明').fill('模拟任务，仅验证静态证据与人工验收流程。')
  await dbtn('确认已验收').click()
  await button('整理为经验').click()
  assert.equal(await dlg.getByLabel('验收要点', { exact: false }).inputValue(), criteria)
  await dbtn('取消').click()
  const usage = await win.evaluate((id) => window.workspace.call('assetUse', id), widgetId)
  assert.equal(usage.length, 1)
  assert.equal(usage[0].status, '已验收')
  await nav('研发资产库').click()
  await win.locator('.bank-row').filter({ hasText: title }).click()
  const auth = await win.evaluate(
    (projectId) =>
      window.workspace.call('grantOverview').then((items) => items.find((g) => g.projectId === projectId)),
    p.id,
  )
  assert.ok(auth?.workspaceOnly && auth.resourceIds.includes(r.id))
  const info = await win.evaluate(
    (projectId) => window.workspace.call('access', { projectId, role: 'frontend' }),
    p.id,
  )
  const target = Object.values(JSON.parse(info.configs.orca).mcpServers)[0] as {
    command: string
    args: string[]
  }
  const fromAI = await execute({
    ...target,
    file: target.command,
    cwd: p.path,
    timeout: 18000,
    input:
      [
        { id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } },
        { method: 'notifications/initialized' },
        { id: 2, method: 'tools/call', params: { name: 'adw_read', arguments: { id: r.id, path: r.entry } } },
      ]
        .map((x) => JSON.stringify({ jsonrpc: '2.0', ...x }))
        .join('\n') + '\n',
  })
  assert.match(fromAI.out, /切换作业区域/)
  await button('使用记录').click()
  await dlg.getByText(/返回文件内容/).waitFor()
  await capture('82-records')
  await dlg.getByText(request, { exact: true }).waitFor()
  await dbtn('关闭').click()
  await button('另存新版本').click()
  assert.equal(await dlg.getByLabel('版本', { exact: true }).inputValue(), '1.0.1')
  await dbtn('取消').click()
  await nav('研发资产库').click()
  await button('查看本机 AI 授权').click()
  await dbtn('撤销授权').waitFor()
  await capture('83-permissions')
  await dbtn('撤销授权').click()
  await dbtn('撤销授权').click()
  await win.waitForFunction(async () => (await window.workspace.call('grantOverview')).length === 0)
  if (process.env.ADW_ORCA_READ === '1') {
    await nav('Orca 协作').click()
    await win.locator('.orca-grid').waitFor({ timeout: 60000 })
    assert.ok((await win.locator('.orca-tree').count()) > 0)
    await capture('80-orca', true)
    await resize(960, 660)
    await capture('81-orca-small', true)
    if (process.env.ADW_ORCA_BIND_TEST === '1') {
      const row = win
        .locator('.orca-tree')
        .filter({ has: win.locator('option[value=app]') })
        .first()
      await row.locator('select').selectOption('app')
      await row.getByRole('button', { name: '关联工程' }).click()
      await dbtn('确认关联').click()
      await row.getByRole('button', { name: '客户端接入' }).waitFor({ timeout: 60000 })
      const actual = (await state()).projects.find((t) => t.orca?.scope === 'app')
      assert.ok(actual && actual.orca)
      assert.equal(actual.path, join(actual.orca.root, 'app'))
      assert.equal((await win.evaluate(() => window.workspace.call('grantOverview'))).length, 0)
      console.log('通过 · 真实 Orca 工作树仅关联到隔离工作台，未授予客户端权限。')
    }
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(defects, [])
  console.log('通过 · 个人录入、导出、岗位方案、只读授权、需求推荐、Vue 缺失与复核、经验整理、键盘和布局')
} catch (e) {
  await screenshot('failure')
  console.log('失败页面', (await win.locator('main').innerText()).slice(-450), errors)
  throw e
} finally {
  await app.close()
}
const receiver = profile('verify')
console.log('模拟同事的独立本机资料库', receiver)
const other = await openApp(receiver)
try {
  await other.win.locator('aside').getByRole('button', { name: '研发资产库' }).click()
  await other.nextChoice(preset)
  await other.button('导入组合').click()
  await other.button('登记附件').click()
  await other.button('登记并检查').click()
  await other.button('启用').waitFor()
  const first = await other.win.evaluate(() => window.workspace.call('state'))
  assert.equal(first.resources.find((r) => r.name === title)?.enabled, false)
  assert.equal(first.kits.length, 0)
  assert.equal(first.tasks.length, 0)
  assert.equal(first.projects.length, 0)
  await other.button('启用').click()
  await other.button('确认启用').click()
  await other.button('分享此版本').waitFor()
  assert.ok(
    (await other.win.evaluate(() => window.workspace.call('state'))).resources.find((r) => r.name === title)
      ?.enabled,
  )
  await other.win.locator('aside').getByRole('button', { name: '研发资产库' }).click()
  await other.nextChoice(preset)
  await other.button('导入组合').click()
  await other.button('保存为岗位方案').click()
  await other.button('确认保存方案').click()
  await other.win.getByRole('button', { name: '导出此方案' }).waitFor()
  const local = await other.win.evaluate(() => window.workspace.call('state'))
  assert.equal(local.kits.length, 1)
  assert.ok(local.kits[0].resourceIds.includes(local.resources.find((x) => x.name === title)!.id))
  assert.equal(local.projects.length, 0)
  assert.equal((await other.win.evaluate(() => window.workspace.call('grantOverview'))).length, 0)
  assert.deepEqual(other.errors, [])
  console.log('通过 · 跨两份独立资料库导出、核验、导入与显式启用，不携带项目和授权。')
} finally {
  await other.app.close()
}
