import assert from 'node:assert/strict'
import { openApp, profile, noOverflow } from './app'
import { join, resolve } from 'node:path'
import { mkdirSync, readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
import { CodeGraph } from '../src/desktop/codegraph'
const dir = profile('verify'),
  project = join(dir, '已有图谱工程')
console.log('Memory and graph', dir)
mkdirSync(project)
writeFileSync(join(project, 'AGENTS.md'), '# 工程规则\n已有文档保持不变。')
writeFileSync(join(project, 'a.ts'), 'export function locateEvidence(){return 1}\n')
const engine = process.env.ADW_EXE
  ? resolve(process.env.ADW_EXE, '../resources/codegraph/runtime')
  : resolve('.local/codegraph-1.6.7/runtime')
const cli = new CodeGraph(engine, undefined, false)
await cli.detect()
const graph = await cli.sync(project)
assert.equal(graph.state, 'ready', graph.info)
const before = readdirSync(project).sort()
const check = '检查联调时保留确认回执，避免重复发送。'
const { app, win, button, resize, screenshot, errors, checkA11y, nextChoice } = await openApp(dir, true)
const nav = (name: string) => win.locator('aside').getByRole('button', { name, exact: true })
const state = () => win.evaluate(() => window.workspace.call('state'))
const dialog = win.getByRole('dialog')
const capture = async (name: string) => {
  await win.waitForTimeout(390)
  await noOverflow(win)
  assert.deepEqual(await checkA11y(name), [])
  await screenshot(name)
}
try {
  await nav('AI 与设置').click()
  await button('记忆与图谱').click()
  await win.getByLabel('记忆服务', { exact: true }).waitFor()
  await win.getByLabel('记忆服务', { exact: true }).selectOption('builtin')
  await button('一键连接').click()
  await win.getByText('连接已验证', { exact: true }).waitFor({ timeout: 30000 })
  assert.equal((await state()).intelligence.memoryConnection.linked, 'builtin')
  await capture('memory-mcp')
  await nav('工作台').click()
  await nextChoice(project)
  await button('添加项目').first().click()
  await win.getByLabel('任务需求').fill('请记住：' + check)
  await button('记为开发习惯').click()
  assert.equal(await dialog.locator('textarea').inputValue(), check)
  assert.equal(await dialog.getByLabel('保存位置').inputValue(), 'builtin')
  await dialog.getByLabel('适用范围').selectOption('role')
  await dialog.getByRole('combobox', { name: '岗位', exact: true }).selectOption('frontend')
  await dialog.getByPlaceholder('一句话说明适用条件').fill('联调发送习惯')
  await dialog.getByPlaceholder('以空格或逗号分隔').fill('回执，联调')
  await capture('confirm-habit')
  await dialog.getByRole('button', { name: '保存记忆' }).click()
  await dialog.waitFor({ state: 'hidden', timeout: 15000 })
  const current = await state()
  assert.equal(current.tasks.length, 0)
  const p = current.projects[0]
  await nav('项目').click()
  await win.locator('main .asset').first().click()
  await button('连接已有图谱').click()
  await button('刷新已有图谱').waitFor({ timeout: 20000 })
  await win.getByLabel('代码符号').fill('locateEvidence')
  await button('查找符号').click()
  await win
    .getByText(/a\.ts:/)
    .first()
    .waitFor({ timeout: 20000 })
  assert.equal((await state()).intelligence.setups[p.id], undefined)
  assert.deepEqual(readdirSync(project).sort(), before)
  assert.equal(readFileSync(join(project, 'AGENTS.md'), 'utf8'), '# 工程规则\n已有文档保持不变。')
  await capture('linked-index')
  await nav('个人记忆').click()
  await win.getByLabel('记忆关键词').fill('回执')
  await button('搜索笔记').click()
  await win.getByText('联调发送习惯', { exact: true }).waitFor()
  const id = p.id
  const hits = await win.evaluate(
    (projectId) => window.workspace.call('recall', { projectId, role: 'frontend', request: '联调回执' }),
    id,
  )
  assert.ok(hits.hits.some((h) => h.text === check))
  const other = await win.evaluate(
    (projectId) => window.workspace.call('recall', { projectId, role: 'backend', request: '联调回执' }),
    id,
  )
  assert.ok(!other.hits.some((h) => h.text === check))
  await button('新增记忆').click()
  await dialog.getByPlaceholder('一句话说明适用条件').fill('模拟保护')
  await dialog.locator('textarea').fill('password=example-only')
  await dialog.getByRole('button', { name: '保存记忆' }).click()
  await dialog
    .getByText(/敏感|移除/)
    .first()
    .waitFor()
  await dialog.getByRole('button', { name: '取消' }).click()
  await nav('AI 与设置').click()
  await button('记忆与图谱').click()
  await resize(960, 660)
  await capture('memory-compact')
  assert.equal(existsSync(join(project, 'docs')), false)
  assert.deepEqual(errors, [])
} finally {
  await app.close()
}
const next = await openApp(dir)
try {
  const state = await next.win.evaluate(() => window.workspace.call('state'))
  assert.equal(state.intelligence.memoryConnection.target, 'builtin')
  assert.equal(state.intelligence.linkedGraphs[state.projects[0].id]?.state, 'ready')
  const r = await next.win.evaluate(
    (projectId) => window.workspace.call('recall', { projectId, role: 'frontend', request: '联调回执' }),
    state.projects[0].id,
  )
  assert.ok(r.hits.some((h) => h.text === check))
  console.log(
    'PASS existing CodeGraph without init, confirmed Obsidian MCP preference, correct role recall, sensitive text rejected, no tasks, restart',
  )
} finally {
  await next.app.close()
}
