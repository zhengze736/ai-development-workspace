import assert from 'node:assert/strict'
import { appVersion } from '../src/shared/release'
import { openApp, profile, noOverflow } from './app'
const root = profile('verify')
assert.ok(process.env.ADW_EXE)
const { app, win, errors, button } = await openApp(root)
try {
  const state = await win.evaluate(() => window.workspace.call('state'))
  assert.equal(state.version, appVersion)
  assert.equal(state.resources.length, 17)
  assert.deepEqual(state.alerts, [])
  assert.equal(state.tasks.length, 0)
  assert.equal(state.projects.length, 0)
  await win.locator('aside').getByRole('button', { name: '研发资产库', exact: true }).click()
  await button('项目提炼').click()
  await win.getByText('先选择要提炼的本机工程').waitFor()
  await button('AI 收录').click()
  await win.getByLabel('待整理内容').fill('仅核对版本，不发送')
  await noOverflow(win)
  await win.keyboard.press('Escape')
  await button('团队同步').click()
  await button('选择共享目录').waitFor()
  assert.deepEqual(errors, [])
  console.log(
    '通过 · 正式程序独立启动，入口齐全，版本',
    appVersion,
    '内置资料',
    state.resources.length,
    '错误',
    errors.length,
  )
} finally {
  await app.close()
}
