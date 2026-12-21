import { openApp, profile, noOverflow } from './app'
import { join, resolve } from 'node:path'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { active } from '../src/shared/model'

if (process.env.ADW_NATIVE_LIVE !== 'antigravity')
  throw Error('这是本机真实模型测试，需指定 ADW_NATIVE_LIVE=antigravity。')
const dir = profile('verify')
const cwd = resolve('verification/native-bridge/工作台联调')
mkdirSync(cwd, { recursive: true })
console.log('反重力实机测试', dir)
const { win, app, button, screenshot, nextChoice, errors } = await openApp(dir)
const state = () => win.evaluate(() => window.workspace.call('state'))
const task = (id: string) => win.evaluate((id) => window.workspace.call('task', id), id)
const dialog = win.locator('dialog')
const confirm = (name: string) => dialog.getByRole('button', { name, exact: true })
const provider = win.getByLabel('执行 AI', { exact: true })
const waitResult = async (id: string, count: number) => {
  const deadline = Date.now() + 205000
  while (Date.now() < deadline) {
    const t = await task(id)
    const pending = (await state()).approvals.find((r) => r.taskId === id)
    if (pending) {
      // An unattended live test must not approve unreviewed tool requests.
      await win.evaluate(
        (a) =>
          window.workspace.call('answerApproval', {
            taskId: a.taskId,
            seq: a.seq,
            token: a.token,
            allow: false,
          }),
        pending,
      )
    }
    if (t.attempts.length === count && !active(t.status)) {
      const a = t.attempts[count - 1]
      console.log(
        t.status,
        'CLI 编号',
        a.cliSession?.id,
        '发送',
        a.cliSession?.sent,
        '回复长度',
        a.reply.length,
        a.reason?.slice(0, 145),
      )
      await win.waitForTimeout(380)
      if (a.cliSession?.id) await win.getByText('反重力 CLI 会话编号', { exact: true }).waitFor()
      await noOverflow(win)
      await screenshot('result-' + (t.input.plain ? 'plain' : 'development') + '-' + count)
      writeFileSync(
        join(dir, t.input.mode + count + '.json'),
        JSON.stringify({
          id,
          mode: t.input.mode,
          plain: t.input.plain,
          resourceCount: t.resources.length,
          result: t.status,
          session: a.cliSession,
          reason: a.reason,
          replyLength: a.reply.length,
        }),
      )
      if (!a.cliSession?.verified) throw Error(a.reason || '未核实回复')
      return t
    }
    await win.waitForTimeout(700)
  }
  throw Error('等待本轮反重力确认超时')
}
try {
  await nextChoice(cwd)
  await button('添加项目').first().click()
  await win.getByLabel(/，选择项目/).waitFor()
  await provider.selectOption('antigravity')
  await win.getByLabel('执行位置', { exact: true }).selectOption('managed')
  let chatId: string | undefined
  if (!process.env.ADW_AGY_DEV_ONLY) {
    await win.getByLabel('任务需求').fill('你好')
    await button('反重力自动执行').waitFor()
    await screenshot('compose')
    await button('反重力自动执行').click()
    assert.equal(await dialog.locator('.recall').count(), 0)
    await confirm('发送消息').click()
    await dialog.waitFor({ state: 'hidden' })
    const id = (await state()).tasks[0].id
    const first = await waitResult(id, 1)
    assert.ok(first.input.plain && first.resources.length === 0 && first.status === 'replied')
    assert.equal(first.attempts[0].context, undefined)
    await win.getByLabel('补充需求').fill('我刚才说了哪两个字？只回复这两个字，不使用任何工具。')
    await button('发到原对话').click()
    await confirm('确认继续').click()
    const second = await waitResult(id, 2)
    assert.equal(first.attempts[0].cliSession?.id, second.attempts[1].cliSession?.id)
    assert.match(second.attempts[1].reply, /你好/)
    console.log('通过 问候、无附加资料、同一 ID 续聊、可见回复')
    chatId = first.attempts[0].cliSession?.id
  }
  if (process.env.ADW_AGY_WRITE === '1') {
    const name = 'agy-check-' + Date.now() + '.txt'
    await win.locator('aside').getByRole('button', { name: '工作台', exact: true }).click()
    await provider.selectOption('antigravity')
    await win.getByLabel('执行位置', { exact: true }).selectOption('managed')
    await win
      .getByLabel('任务需求')
      .fill(
        '请仅用文件编辑工具在本目录新建 ' +
          name +
          '，内容为 ADW_AGY_OK。不要运行终端命令或访问网络，不修改其他文件，完成后用文件读取工具回读。',
      )
    await button('反重力自动执行').click()
    await confirm('确认并执行').click()
    await dialog.waitFor({ state: 'hidden' })
    const dev = await waitResult((await state()).tasks[0].id, 1)
    assert.equal(dev.status, 'review')
    assert.notEqual(dev.attempts[0].cliSession?.id, chatId)
    assert.equal(readFileSync(join(cwd, name), 'utf8').trim(), 'ADW_AGY_OK')
    console.log('通过 新建独立开发对话和文件回读', name)
  }
  assert.deepEqual(errors, [])
} finally {
  const busy = (await state()).tasks.find((t) => active(t.status))
  if (busy) await win.evaluate((id) => window.workspace.call('pause', id), busy.id)
  await app.close()
}
