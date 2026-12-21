// Two isolated desktop profiles, no live credentials or external team folder.
import { product } from '../src/shared/release'
import { join, dirname, resolve } from 'node:path'
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { openApp, profile, noOverflow } from './app'
import { detectProject } from '../src/desktop/projects'
import { Library } from '../src/desktop/library'
import { Store } from '../src/desktop/store'
import { primaryId } from '../src/shared/model'
import { teamLabel } from '../src/shared/experience'
const dir = profile('verify')
console.log('P1 验收 · 模拟港区工程', dir)
function put(relative: string, contents: string) {
  const dest = join(dir, relative)
  mkdirSync(dirname(dest), { recursive: true })
  writeFileSync(dest, contents)
}
put(
  '港区运营中心/README.md',
  '# 设备列表设计约定\n设备查询必须带上作业区域。分页时保留筛选值。\n验收时切换区域，检查旧区域的选中记录是否清空。',
)
put('港区运营中心/docs/分区管理.md', '# 设备坐标转换\n坐标采用项目约定的投影，核对测量基准。')
put(
  '港区运营中心/src/components/DeviceCard.vue',
  '<script setup lang="ts">\ndefineProps<{ title: string; status: string }>()\n</script>\n<template><div>{{ title }}</div></template>',
)
put(
  '港区运营中心/src/pages/Board.vue',
  '<script setup>\nimport DeviceCard from "../components/DeviceCard.vue"\n</script>\n<template><DeviceCard title="测试" status="online"/></template>',
)
put(
  '港区运营中心/src/components/PortList.tsx',
  'export function PortList({rows}){return <article>{rows.length}</article>}',
)
put('港区运营中心/src/ui/TrendLegend.tsx', 'export const TrendLegend=({color})=> <span style={{color}} />')
put('港区运营中心/package.json', JSON.stringify({ name: 'port-ui', dependencies: { vue: '3.5.0' } }))
mkdirSync(join(dir, 'state'))
const shared = join(dir, '模拟团队同步盘')
mkdirSync(shared)
const p = detectProject(join(dir, '港区运营中心'))
const db = new Store(join(dir, 'state/workspace.sqlite'))
const lib = new Library(db, join(dir, product), resolve('resources'))
await lib.init()
db.set('project', p.id, p)
db.saveTask({
  id: 'history-1',
  created: Date.now(),
  updated: Date.now(),
  dir,
  project: p,
  title: '设备查询范围和分页',
  status: 'accepted',
  input: {
    projectId: p.id,
    mode: 'develop',
    request: '保留筛选条件',
    acceptance: ['切换区域后清空旧选项'],
    resourceIds: [primaryId],
    role: 'frontend',
  },
  resources: [db.resource(primaryId)],
  history: [],
  verdict: {
    time: Date.now(),
    type: 'accepted',
    note: '以设备业务编号作为行标识。保留分页条件，重新选择区域时清空原选择。',
  },
  attempts: [
    {
      seq: 1,
      dir,
      start: 1,
      status: 'blocked',
      prompt: '',
      reply: '',
      changes: [],
      checks: [{ name: '设备表格', kind: 'reuse', status: 'missing', detail: '' }],
    },
    {
      seq: 2,
      dir,
      start: 2,
      status: 'accepted',
      prompt: '',
      reply: '',
      changes: [],
      checks: [
        { name: '设备表格', kind: 'reuse', status: 'pass', detail: '' },
        { name: '分页后验证', kind: 'page', status: 'pass', detail: '' },
      ],
    },
  ],
})
db.close()
const title = '跨页选择与数据一致性'
const projectPanel = (win: import('playwright').Page) =>
  win.locator('aside').getByRole('button', { name: '研发资产库', exact: true })
const defects: unknown[] = []
for (const receiver of [false, true]) {
  const root = receiver ? profile('verify') : dir
  const { app, win, button, screenshot, checkA11y, resize, nextChoice, errors } = await openApp(root, true)
  const dialog = win.locator('dialog')
  const buttonIn = (label: string) => dialog.getByRole('button', { name: label, exact: true })
  const panel = projectPanel(win)
  const capture = async (label: string) => {
    await win.waitForTimeout(230)
    await noOverflow(win)
    const style = await win.addStyleTag({
      content:
        '.toast{display:none!important}.path>span{color:transparent!important;background:#edeef4!important}',
    })
    try {
      if (process.env.ADW_EXE) await screenshot(label)
      else await win.screenshot({ path: join(dir, label + '.png'), scale: 'css', animations: 'disabled' })
    } finally {
      await style.evaluate((e) => e.parentNode?.removeChild(e))
    }
    const issues = (await checkA11y(label)).filter((f) => ['critical', 'serious'].includes(f.impact))
    if (issues.length) defects.push({ label, issues })
  }
  const save = async () => {
    await buttonIn('保存到资产库').click()
    await button('启用').waitFor({ timeout: 20000 })
    await button('启用').click()
    await buttonIn('确认启用').click()
    await button('分享此版本').waitFor()
  }
  try {
    await resize(1420, 940)
    await panel.click()
    if (!receiver) {
      await button('项目提炼').focus()
      await win.keyboard.press('Enter')
      await win.getByRole('button', { name: /提炼经验/ }).click()
      await win.locator('.exp-select').filter({ hasText: '设备查询范围和分页' }).waitFor()
      assert.equal(await win.locator('.exp-select').count(), 3)
      await capture('90-history')
      await button('忽略').click()
      await win.locator('.exp-list button').first().waitFor()
      await win.getByLabel('显示已忽略').check()
      await win.locator('.exp-select').filter({ hasText: '已忽略' }).click()
      await button('恢复候选').click()
      await button('忽略').waitFor()
      await win.getByRole('button', { name: /发现组件/ }).click()
      await win.locator('.exp-select').filter({ hasText: 'DeviceCard' }).click()
      assert.match(await win.locator('.exp-reading pre').innerText(), /values\.status/)
      await capture('91-components')
      await resize(960, 660)
      await capture('92-compact')
      await resize(1420, 940)
      await button('整理收录').click()
      await buttonIn('预览原文').click()
      await dialog
        .getByText(/定义文件/)
        .first()
        .waitFor()
      await save()
      await button('回到来源工程').click()
      await win.getByRole('button', { name: /复盘工作流/ }).click()
      await win.locator('.exp-select').filter({ hasText: '组件引用' }).click()
      await capture('93-process')
      await button('整理收录').click()
      await save()
      await panel.click()
      await button('方案库').click()
      await button('新增技术方案').click()
      await dialog.getByLabel('标题', { exact: true }).fill(title)
      await dialog.getByLabel('匹配关键词').fill('设备、分页、筛选、表格')
      await dialog.getByLabel('问题与适用范围').fill('设备编号跨页保持唯一，列表支持筛选和重新排序。')
      await dialog
        .getByLabel('选型依据与限制')
        .fill('行号会随排序改变。使用服务端稳定编号，并在区域切换时重置。')
      await dialog
        .getByLabel('方案与实施步骤')
        .fill('按设备业务编号保存选中状态。刷新列表时只更新可见的行，清空条件时同步重置分页。')
      await dialog.getByLabel(/验收要点/).fill('翻到下一页，返回后原设备仍选中。')
      await capture('94-decision')
      await save()
      await panel.click()
      await button('方案库').click()
      await win.getByLabel('搜索方案').fill('随排序改变')
      await win.locator('.exp-reading').getByText(title).waitFor()
      await capture('95-solutions')
      await button('加入当前草稿').click()
      await win.getByLabel('任务需求').fill('增加设备筛选和表格')
      await win.locator('.match-toggle').click()
      await win.getByText(/当前流程改进/).waitFor()
      await win
        .locator('.match-line')
        .filter({ hasText: title })
        .getByRole('button', { pressed: true })
        .waitFor()
      await win.locator('aside').getByRole('button', { name: '组件库', exact: true }).click()
      await button('用法示例').click()
      await win.getByText('公共可视化组件库 · 随包示例').click()
      await win
        .locator('.builtin-examples pre')
        .getByText(/widgets-vue/)
        .first()
        .waitFor()
      await button('Overview.tsx').click()
      await win
        .locator('.builtin-examples pre')
        .getByText(/widgets-react/)
        .first()
        .waitFor()
      await panel.click()
    }
    await button('团队同步').click()
    await nextChoice(shared)
    await button('选择共享目录').click()
    await button('打开目录').waitFor()
    if (!receiver) {
      const id = await win.evaluate(
        async (title) => (await window.workspace.call('state')).resources.find((r) => r.name === title)!.id,
        title,
      )
      await win.getByLabel('准备共享的资料').selectOption(id)
      await button('预览并共享').click()
      assert.ok(await buttonIn('确认写入团队目录').isDisabled())
      await dialog.getByLabel(/我已核实/).check()
      await capture('96-share')
      await buttonIn('确认写入团队目录').click()
      await win.locator('.sync-item').filter({ hasText: title }).waitFor()
      assert.ok(existsSync(join(shared, teamLabel, '15 经验与规范', title, '1.0.0', '资料.zip')))
      await capture('97-shared')
      assert.ok(
        readFileSync(
          join(shared, teamLabel, '15 经验与规范', title, '1.0.0', '资料清单.json'),
          'utf8',
        ).includes('技术方案'),
      )
    } else {
      await button('预览接收').waitFor()
      await capture('98-receive')
      await button('预览接收').click()
      await dialog.getByLabel(/我已核对来源/).check()
      await buttonIn('接收到本机').click()
      await button('启用').waitFor()
      const state = await win.evaluate(() => window.workspace.call('state'))
      assert.equal(state.resources.find((r) => r.name === title)?.enabled, false)
      assert.equal(state.projects.length, 0)
      assert.equal(state.tasks.length, 0)
      assert.equal((await win.evaluate(() => window.workspace.call('grantOverview'))).length, 0)
      await panel.click()
      await button('团队同步').click()
      await win.locator('.sync-item').getByText('待启用').waitFor()
      await button('断开').click()
      await buttonIn('断开连接').click()
      await button('选择共享目录').waitFor()
      assert.ok(existsSync(join(shared, teamLabel, '15 经验与规范', title, '1.0.0', '资料.zip')))
    }
    assert.deepEqual(errors, [])
  } catch (e) {
    await screenshot('p1-error')
    console.log('profile', root, 'page', (await win.locator('body').innerText()).slice(-450), errors)
    throw e
  } finally {
    await app.close()
  }
}
assert.deepEqual(defects, [])
console.log('通过 · P1 项目提炼、组件发现与示例、技术方案、工作流复盘与推荐、两个独立工作台收发和断开。')
