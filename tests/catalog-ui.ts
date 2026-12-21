import assert from 'node:assert/strict'
import { join, dirname, resolve } from 'node:path'
import { mkdirSync, readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
import { openApp, profile, noOverflow } from './app'
import { Store } from '../src/desktop/store'
import { detectProject } from '../src/desktop/projects'
import { appVersion } from '../src/shared/release'

const root = profile('verify')
console.log('本地能力界面 · 客户端配置为模拟数据', root)
function put(path: string, data: string) {
  const location = join(root, path)
  mkdirSync(dirname(location), { recursive: true })
  writeFileSync(location, data)
}
put(
  '运营看板/package.json',
  JSON.stringify({
    name: 'example',
    scripts: { test: 'echo not-executed', dev: 'vite', build: 'vite build' },
    dependencies: { vue: '3.5.0' },
  }),
)
put('运营看板/pnpm-lock.yaml', '')
put('运营看板/AGENTS.md', '# 约定')
put('.agents/skills/table-review/SKILL.md', '---\nname: table-review\n---\n# 表格检查')
put('.codex/skills/table-review/SKILL.md', '---\nname: table-review\n---\n# 表格检查')
put('.gemini/config/skills/table-review/SKILL.md', '---\nname: table-review\n---\n# 另一版')
put(
  '.codex/config.toml',
  '[plugins."preview@team"]\nenabled = true\n[mcp_servers.assets]\ncommand="node"\nargs=["assets.js"]\n[mcp_servers.assets.env]\nAPP="PRIVATE_DUMMY"',
)
put('.gemini/config/plugins/preview/plugin.json', JSON.stringify({ name: 'preview', version: '1.0.0' }))
put(
  '.gemini/config/mcp_config.json',
  JSON.stringify({ mcpServers: { assets: { command: 'node', args: ['assets.js'], disabled: true } } }),
)
put('.dsh/skills/brief/SKILL.md', '# 产品简报')
put(
  '.dsh/profiles/desktop/package.json',
  JSON.stringify({ dsh: { profile: { bundles: ['@team/browser'] } } }),
)
put('运营看板/.agents/skills/component-audit/SKILL.md', '# 核对组件')
const project = detectProject(join(root, '运营看板'))
mkdirSync(join(root, 'state'))
const db = new Store(join(root, 'state/workspace.sqlite'))
db.set('project', project.id, project)
db.close()
const { app, win, resize, checkA11y, nextChoice, button, errors, screenshot } = await openApp(root, true)
const nav = (name: string) => win.locator('aside').getByRole('button', { name, exact: true })
const dialog = win.locator('dialog')
const inDialog = (name: string) => dialog.getByRole('button', { name, exact: true })
const state = () => win.evaluate(() => window.workspace.call('state'))
async function capture(name: string) {
  await noOverflow(win)
  const mask = await win.addStyleTag({
    content:
      '.toast{display:none!important}.path>span{color:transparent!important;background:#edeef4!important;border-radius:4px}',
  })
  try {
    if (process.env.ADW_EXE) await screenshot(name)
    else await win.screenshot({ path: join(root, name + '.png'), scale: 'css', animations: 'disabled' })
  } finally {
    await mask.evaluate((e) => e.parentNode?.removeChild(e))
  }
  assert.deepEqual(
    (await checkA11y(name)).filter((e) => ['critical', 'serious'].includes(e.impact)),
    [],
  )
}
try {
  assert.equal((await state()).version, appVersion)
  assert.deepEqual((await state()).alerts, [])
  await nav('能力中心').click()
  const row = (value: string) => win.locator('.cap-row').filter({ hasText: value })
  await row('table-review').waitFor({ timeout: 30000 })
  assert.equal(await row('table-review').count(), 1)
  await capture('61-center')
  await win.getByLabel('重复与差异').selectOption('multiple')
  assert.equal(await row('preview').count(), 1)
  assert.equal(await row('assets').count(), 1)
  await capture('62-groups')
  await row('table-review').click()
  assert.equal(await dialog.locator('.source-detail').count(), 3)
  await capture('63-origins')
  await inDialog('关闭').first().click()
  for (const [section, name] of [
    ['Skills', 'table-review'],
    ['插件', 'preview'],
    ['MCP 服务', 'assets'],
  ]) {
    await nav(section).click()
    const matching = win.locator('main .asset').filter({ hasText: name })
    await matching.first().waitFor()
    assert.equal(await matching.count(), 1)
    assert.ok(!(await win.locator('main').innerText()).includes('PRIVATE_DUMMY'))
  }
  await nav('Skills').click()
  await win.locator('main .asset').filter({ hasText: 'table-review' }).click()
  await inDialog('登记副本').first().click()
  await inDialog('登记副本').click()
  await button('启用').waitFor()
  await nav('Skills').click()
  await button('重新检测').click()
  await button('重新检测').waitFor()
  const one = win.locator('main .asset').filter({ hasText: 'table-review' })
  assert.equal(await one.count(), 1)
  await one.click()
  assert.equal(await dialog.locator('.source-detail').count(), 4)
  await inDialog('关闭').first().click()
  await nav('插件').click()
  await win.locator('main .asset').filter({ hasText: '项目体检' }).click()
  await button('检查项目').click()
  await inDialog('开始检查').click()
  await dialog.getByText('pnpm', { exact: true }).waitFor()
  assert.ok((await dialog.innerText()).includes('test、dev、build'))
  assert.ok(!(await dialog.innerText()).includes('not-executed'))
  await capture('64-inspection')
  await inDialog('关闭').first().click()
  await nav('能力中心').click()
  await button('导出组合').click()
  await dialog.locator('label.checkrow').filter({ hasText: '项目体检' }).click()
  await inDialog('导出清单').click()
  await inDialog('完成').waitFor()
  const folder = join((await state()).home, '08 导出分享')
  const path = join(
    folder,
    readdirSync(folder).find((n) => n.endsWith('.json'))!,
  )
  assert.doesNotMatch(
    readFileSync(path, 'utf8'),
    /PRIVATE_DUMMY|运营看板|localhost|Users|authentication|credentials/,
  )
  await inDialog('完成').click()
  await nextChoice(path)
  await button('导入组合').click()
  await dialog.getByText(/项内容一致/).waitFor()
  await capture('65-preset')
  await dialog.getByRole('button', { name: /带入草稿/ }).click()
  await win.getByLabel('任务需求').waitFor()
  assert.equal((await state()).tasks.length, 0)
  put('.agents/skills/new-doc/SKILL.md', '# 新增技能')
  await nav('能力中心').click()
  await button('重新检测').click()
  await row('new-doc').waitFor()
  await resize(960, 660)
  await win.getByLabel('按来源筛选').selectOption('codex')
  await capture('66-small')
  await win.getByLabel('搜索能力').fill('不存在的结果')
  await button('清除筛选').click()
  await nav('AI 与设置').click()
  await button('版本更新').click()
  await win.getByPlaceholder('用户名/仓库名').fill('example/workspace')
  await inDialog('保存来源').click()
  await dialog.locator('.checkrow').filter({ hasText: '启动时检查' }).click()
  await win.waitForFunction(async () => (await window.workspace.call('releaseState')).checkAtLaunch)
  await capture('67-upgrade')
  const old = resolve('delivery/0.5.0/AI-Development-Workspace-Setup-0.5.0.exe')
  if (existsSync(old)) {
    await nextChoice(old)
    await inDialog('选择本机更新包').click()
    await dialog.getByText(/只允许安装比当前版本更新/).waitFor()
  }
  assert.equal((await state()).tasks.length, 0)
  await dialog.getByLabel('关闭', { exact: true }).first().click()
  await nav('工作台').click()
  await button('客户端接入').click()
  await inDialog('使用岗位推荐').click()
  await win.getByLabel('筛选岗位资料').fill('项目体检')
  assert.ok(
    await dialog.locator('label.checkrow').filter({ hasText: '项目体检' }).locator('input').isChecked(),
  )
  await win.getByLabel('筛选岗位资料').fill('')
  await capture('68-recommended')
  await inDialog('启用本项目岗位').click()
  await dialog.getByText(/本机 MCP 已响应 · 9 个只读工具/).waitFor({ timeout: 25000 })
  if (process.env.ADW_EXE) {
    const savedPath = readFileSync(join(root, 'state/客户端工具/runtime.txt'), 'utf8')
    assert.ok(savedPath.endsWith('codegraph\\runtime\\node.exe'))
  }
  assert.deepEqual(errors, [])
  console.log('通过 · 自动发现、跨客户端合并、导入副本、项目体检、换机清单、重新检测、窄窗口和更新设置')
} catch (e) {
  if (!process.env.ADW_EXE) await win.screenshot({ path: join(root, 'error.png'), scale: 'css' })
  console.log('测试界面', (await win.locator('main,dialog').allTextContents()).join(' ').slice(-400), errors)
  throw e
} finally {
  await app.close()
}
