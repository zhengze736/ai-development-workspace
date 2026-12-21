import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, mkdirSync, writeFileSync, readdirSync, createReadStream } from 'node:fs'
import { openApp, profile, noOverflow } from './app'
import assert from 'node:assert/strict'
import { publicIds } from '../src/shared/catalog'
import { appVersion, setupName } from '../src/shared/release'

const manifest = JSON.parse(readFileSync('verification/public-stage.json', 'utf8'))
assert.match(manifest.path, /^verification[\\/]public-build-[A-Za-z0-9_-]+$/)
assert.equal(manifest.version, appVersion)
assert.equal(manifest.installer, setupName(appVersion, true))
const folder = resolve('delivery', appVersion, 'GitHub', '发布附件')
assert.deepEqual(readdirSync(folder).sort(), [manifest.installer, manifest.installer + '.sha256'].sort())
const sum = createHash('sha256')
for await (const block of createReadStream(join(folder, manifest.installer))) sum.update(block)
assert.equal(sum.digest('hex'), manifest.digest)
const root = resolve(manifest.path, 'release', 'win-unpacked')
assert.ok(readFileSync(join(root,'工作台功能清单.xlsx')).equals(readFileSync('docs/工作台功能清单.xlsx')))
assert.ok(!existsSync(join(root, 'resources', 'library')))
assert.equal(existsSync(join(root, 'resources', 'docs', '操作图')), false)
process.env.ADW_EXE = join(root, 'AI Development Workspace Community.exe')
const dir = profile('verify')
const module = join(dir, '工作流')
mkdirSync(module)
writeFileSync(join(module, 'WORKFLOW.md'), '# 页面检查\n\n核对页面背景与文字对比度。')
const project = join(dir, '演示网页')
mkdirSync(project)
writeFileSync(join(project, 'README.md'), '这是隔离的本机测试工程。')
console.log('社区版验证', dir)
for (const pass of [0, 1]) {
  const { app, win, button, nextChoice, errors } = await openApp(dir)
  try {
    const s = await win.evaluate(() => window.workspace.call('state'))
    assert.equal(s.home, join(dir, 'AI Development Workspace Community'))
    if (!pass) {
      const expected = JSON.parse(readFileSync(resolve(manifest.path, 'workspace/distribution.json'), 'utf8'))
      assert.equal(await win.evaluate(() => window.workspace.call('repository')), expected.repository)
      assert.equal(
        await win.evaluate(async () => (await window.workspace.call('releaseState')).checkAtLaunch),
        false,
      )
    }
    assert.equal(s.resources.length, publicIds.length + pass)
    assert.deepEqual(
      s.resources
        .filter((r) => r.builtin)
        .map((r) => r.id)
        .sort(),
      [...publicIds].sort(),
    )
    assert.equal(s.version, appVersion)
    assert.equal(s.alerts.length, 0)
    assert.equal(s.tasks.length, 0)
    if (!pass) {
      await nextChoice(module)
      const path = await win.evaluate(() => window.workspace.call('choose', { kind: 'dir' }))
      const resource = await win.evaluate(
        (path) =>
          window.workspace.call('import', {
            role: 'frontend',
            kind: 'workflow',
            name: '页面检查',
            path,
            description: '自己导入的流程',
            version: '1.0.0',
          }),
        path,
      )
      await win.evaluate((id) => window.workspace.call('resource', { id, action: 'enable' }), resource.id)
      await nextChoice(project)
      await button('添加项目').first().click()
      await win.getByLabel(/，选择项目/).waitFor()
      await noOverflow(win)
      await win.locator('aside').getByRole('button', { name: 'AI 与设置' }).click()
      await button('版本更新').click()
      await win.getByText('AI Development Workspace Community', { exact: true }).waitFor()
      await win.getByPlaceholder('用户名/仓库名').fill('office-app/desktop-test')
      await button('保存来源').click()
      await win.getByText('已保存更新来源。').waitFor()
      await noOverflow(win)
      await win.locator('dialog').getByLabel('关闭', { exact: true }).click()
    } else {
      assert.equal(s.projects[0].path, project)
      assert.ok(!s.resources[0].builtin && s.resources[0].enabled)
      assert.equal(await win.evaluate(() => window.workspace.call('repository')), 'office-app/desktop-test')
      await button('客户端接入').click()
      await button('启用本项目岗位').click({ timeout: 25000 })
      await win.getByText(/本机 MCP 已响应/).waitFor({ timeout: 18000 })
      const skill = readFileSync(join(project, '.agents/skills/adw-frontend/SKILL.md'), 'utf8')
      assert.ok(skill.includes('AI Development Workspace Community'))
    }
    assert.deepEqual(errors, [])
  } finally {
    await app.close()
  }
}
console.log('通过 · 社区版独立数据、5 项公共资料、导入和重启、岗位工具、更新来源、安装文件摘要')
