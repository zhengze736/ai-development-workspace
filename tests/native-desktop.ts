import { openApp, profile, noOverflow } from './app'
import { mkdirSync, writeFileSync, existsSync, readFileSync, unlinkSync } from 'node:fs'
import { resolve, join } from 'node:path'
import assert from 'node:assert/strict'
import { active } from '../src/shared/model'
const live = process.env.ADW_NATIVE_LIVE
if (live && live !== 'codex' && live !== 'deepseek') throw Error('无效的实机测试目标')
const dir = profile(live ? 'verify' : 'test')
const cwd = live ? resolve('verification/native-bridge/工作台联调') : join(dir, '港口工作台')
mkdirSync(cwd, { recursive: true })
console.log('桌面对话验证', live || '模拟 Codex', dir)
const { app, win, button, nextChoice, checkA11y, resize, errors, screenshot } = await openApp(dir, true)
const title = live === 'deepseek' ? 'DeepSeek' : 'Codex'
const state = () => win.evaluate(() => window.workspace.call('state'))
const task = (id: string) => win.evaluate((id) => window.workspace.call('task', id), id)
const menu = (text: string) => win.locator('aside').getByRole('button', { name: text, exact: true })
const dialog = win.locator('dialog')
const inDialog = (text: string) => dialog.getByRole('button', { name: text, exact: true })
const shot = async (name: string) => {
  await noOverflow(win)
  const css = await win.addStyleTag({
    content:
      '.toast{display:none!important}.path>span,.confirm-card small,.task-side .path{color:transparent!important;text-shadow:none!important;background:#e5e8f3!important;border-radius:5px}.path>span{min-width:88px}',
  })
  try {
    if (process.env.ADW_EXE) await screenshot(name)
    else
      await win.screenshot({
        path: join(dir, name + '.png'),
        scale: 'css',
        animations: 'disabled',
        timeout: 30000,
      })
  } finally {
    await css.evaluate((el) => el.parentNode?.removeChild(el))
  }
  if (!live) assert.deepEqual(await checkA11y(name), [])
}
const finish = async (id: string, seq: number) => {
  const end = Date.now() + (live ? 360000 : 45000)
  while (Date.now() < end) {
    const result = await task(id)
    if (result.attempts.length === seq && !active(result.status)) {
      const last = result.attempts.at(-1)!
      if (!['replied', 'review'].includes(result.status))
        throw Error(result.status + ' ' + (last.reason || '').slice(0, 220))
      await button('发到原对话').waitFor()
      return result
    }
    await win.waitForTimeout(450)
  }
  throw Error('等待原生会话超时')
}
const links = async () => app.evaluate(() => (globalThis as { adwLinks?: string[] }).adwLinks || [])
try {
  if (!live) {
    await app.evaluate(({ shell }) => {
      const saved: string[] = []
      Object.assign(globalThis, { adwLinks: saved })
      shell.openExternal = async (u) => {
        saved.push(u)
      }
    })
    await menu('AI 与设置').click()
    await nextChoice(resolve('tests/fixture/codex.js'))
    await button('指定路径').click()
    await inDialog('使用并检测').click()
    await win.getByText('codex-cli SIMULATION', { exact: true }).waitFor()
    await win.locator('button.provider-card').filter({ hasText: 'DeepSeek Harness' }).click()
    await win.getByText('桌面对话扩展', { exact: true }).waitFor()
    await shot('24-setup')
    await menu('工作台').click()
  }
  await nextChoice(cwd)
  await button('添加项目').first().click()
  await win.getByLabel(/，选择项目/).waitFor()
  if (live === 'deepseek') await win.getByLabel('执行 AI', { exact: true }).selectOption('deepseek')
  assert.equal(await win.getByLabel('执行位置').inputValue(), 'desktop')
  await win.getByLabel('任务需求').fill('你好')
  assert.equal(await button('普通对话').getAttribute('aria-pressed'), 'true')
  if (!live) {
    const provider = win.getByLabel('执行 AI', { exact: true })
    await provider.selectOption('antigravity')
    await button('打开反重力桌面草稿').click()
    assert.equal(await win.getByLabel('执行位置', { exact: true }).inputValue(), 'desktop')
    await win.getByLabel('反重力草稿内容').waitFor()
    assert.equal(await win.getByLabel('反重力草稿内容').inputValue(), '你好')
    assert.equal(await dialog.locator('.recall').count(), 0)
    await inDialog('取消').click()
    assert.equal((await state()).tasks.length, 0)
    await provider.selectOption('codex')
    await button('开发任务').click()
    assert.equal(await button('普通对话').getAttribute('aria-pressed'), 'true')
    await win.getByLabel('任务需求').fill('你好，检查首页')
    assert.equal(await button('开发任务').getAttribute('aria-pressed'), 'true')
    await win.getByLabel('任务需求').fill('你好')
    writeFileSync(join(cwd, 'hold-turn'), '')
  }
  await shot('21-compose')
  await button('在 ' + title + ' 新建对话').click()
  assert.equal(await dialog.locator('.recall').count(), 0)
  assert.equal(await dialog.getByLabel('收到回复后').count(), live === 'deepseek' ? 0 : 1)
  if (!live) {
    assert.equal(await dialog.getByLabel('收到回复后').inputValue(), 'stay')
    await dialog.getByLabel('收到回复后').selectOption('open')
  }
  if (live === 'codex') await dialog.getByLabel('收到回复后').selectOption('stay')
  await shot('22-confirm')
  await inDialog('新建并发送').click()
  await dialog.waitFor({ state: 'hidden' })
  const id = (await state()).tasks[0].id
  if (!live) {
    await button('等待本轮结束').waitFor()
    assert.ok(await button('等待本轮结束').isDisabled())
    await win.getByText(/收到回复并释放会话后自动打开/).waitFor()
    assert.equal((await links()).length, 0)
    assert.equal(
      await win.evaluate(async (id) => {
        try {
          await window.workspace.call('openConversation', { id, seq: 1 })
          return false
        } catch {
          return true
        }
      }, id),
      true,
    )
    await shot('22b-wait')
    unlinkSync(join(cwd, 'hold-turn'))
  }
  const first = await finish(id, 1)
  const a = first.attempts[0]
  assert.equal(first.status, 'replied')
  assert.equal(first.input.resourceIds.length, 0)
  assert.ok(a.conversation?.id && a.conversation.sent && a.reply.trim())
  if (live !== 'deepseek') assert.equal(a.conversation.released, true)
  assert.equal(a.context, undefined)
  assert.equal(a.conversation.warning, undefined)
  assert.equal(await win.locator('.detail-tabs button').count(), 1)
  await shot('23-reply')
  if (live !== 'codex') {
    await button('打开原对话').click()
    await win.getByText('已请求打开原对话，没有重新发送需求。', { exact: true }).waitFor({ timeout: 45000 })
    assert.equal((await task(id)).attempts.length, 1)
  } else assert.ok(!a.conversation.linked)
  if (!live) assert.equal((await links()).length, 2)
  await win.getByLabel('补充需求').fill('我刚才问候你的两个汉字是什么？请只回复这两个字，不用工具。')
  await button('发到原对话').click()
  await inDialog('确认继续').click()
  const second = await finish(id, 2)
  const b = second.attempts[1]
  assert.equal(b.conversation?.id, a.conversation.id)
  assert.notEqual(b.conversation?.turn, a.conversation.turn)
  if (live === 'codex') {
    assert.equal(b.conversation?.released, true)
    assert.ok(!b.conversation?.linked)
    await button('打开原对话').click()
    await win.getByText('已请求打开原对话，没有重新发送需求。', { exact: true }).waitFor()
    assert.equal((await task(id)).attempts.length, 2)
  }
  if (live) assert.match(b.reply, /你好/)
  else assert.match(b.reply, /第 2 轮/)
  console.log('通过 原文问候、打开、同会话追问', a.conversation.id)
  await resize(960, 660)
  await shot('25-small')
  await menu('工作台').click()
  if (live === 'deepseek') await win.getByLabel('执行 AI', { exact: true }).selectOption('deepseek')
  const name = live ? 'adw-verify-' + Date.now() + '.txt' : 'added.txt'
  const change = live
    ? '请只在当前项目根目录新建 ' +
      name +
      '，以 UTF-8 写入 ADW_LOCAL_CHECK，并回读核对。不要修改其他文件，不访问网络。'
    : '模拟原生开发，新增文件 added.txt'
  await win.getByLabel('任务需求').fill(change)
  await button('开发任务').click()
  await shot('26-development')
  await button('在 ' + title + ' 新建对话').click()
  if (live === 'codex') await dialog.getByLabel('收到回复后').selectOption('open')
  await inDialog('新建并发送').click()
  await dialog.waitFor({ state: 'hidden' })
  const next = (await state()).tasks[0].id
  assert.notEqual(next, id)
  const dev = await finish(next, 1)
  const c = dev.attempts[0]
  assert.notEqual(c.conversation?.id, a.conversation.id)
  assert.equal(dev.status, 'review')
  assert.ok(c.conversation?.sent)
  if (live !== 'deepseek') assert.ok(c.conversation.released && c.conversation.linked)
  assert.equal(c.conversation.warning, undefined)
  assert.ok(existsSync(join(c.dir, '任务计划.json')))
  assert.ok(existsSync(join(cwd, name)))
  assert.ok(c.changes.some((file) => file.path === name))
  if (live) assert.equal(readFileSync(join(cwd, name), 'utf8').trim(), 'ADW_LOCAL_CHECK')
  await shot('27-review')
  if (!live) assert.equal((await links()).length, 4)
  assert.deepEqual(errors, [])
  writeFileSync(
    join(dir, 'desktop-result.json'),
    JSON.stringify(
      {
        provider: live || 'fixture',
        cwd,
        chat: [a.conversation, b.conversation],
        development: c.conversation,
        change: name,
        workflow: true,
        version: (await state()).version,
      },
      null,
      2,
    ),
  )
  console.log('通过 独立开发会话、工作流和落盘检查', c.conversation.id, name)
} catch (err) {
  await win
    .screenshot({ path: join(dir, 'native-error.png'), scale: 'css', animations: 'disabled' })
    .catch(() => {})
  throw err
} finally {
  const running = (await state()).tasks.find((t) => active(t.status))
  if (running) await win.evaluate((id) => window.workspace.call('pause', id), running.id).catch(() => {})
  await app.close()
}
