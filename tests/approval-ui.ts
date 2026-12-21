import { join, resolve } from 'node:path'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { openApp, profile, noOverflow } from './app'
import { Store } from '../src/desktop/store'
import { defaults } from '../src/shared/workspace'
import { active } from '../src/shared/model'

const dir = profile('verify')
const project = join(dir, 'test-001')
const docs = join(dir, '.gemini/skills/frontend-evolution-delivery')
const fixture = resolve('tests/fixture/approval-peer.js')
const stub = join(dir, 'agy.exe')
const nested = join(project, '测试项目-001')
mkdirSync(docs, { recursive: true })
mkdirSync(nested, { recursive: true })
mkdirSync(join(dir, 'state'))
writeFileSync(join(docs, 'SKILL.md'), '# Synthetic reference')
writeFileSync(join(nested, 'package.json'), '{"name":"hello-fixture","private":true}')
writeFileSync(stub, 'Placeholder only. The isolated test uses the local Node fixture.')
const db = new Store(join(dir, 'state/workspace.sqlite'))
db.set('setting', 'options', { ...defaults, provider: 'antigravity' })
db.set('project', 'project', {
  id: 'project',
  path: project,
  name: 'test-001',
  vcs: '文件夹',
  updated: 1,
  stack: '本地工程',
  branch: '',
})
db.close()
console.log('反重力授权界面 · 模拟 ACP', dir)
const { win, app, button, resize, screenshot, nextChoice, checkA11y, errors } = await openApp(dir, true)
const menu = (name: string) => win.locator('aside').getByRole('button', { name, exact: true })
const dialogButton = (name: string) => win.locator('dialog').getByRole('button', { name, exact: true })
const card = win.getByRole('region', { name: /查看项目目录（含隐藏项）|读取个人技能说明/ })
const state = () => win.evaluate(() => window.workspace.call('state'))
const task = (id: string) => win.evaluate((id) => window.workspace.call('task', id), id)
const title = (text: string) =>
  win.getByRole('heading', { name: text, exact: true }).waitFor({ timeout: 30000 })
const shot = async (name: string) => {
  await noOverflow(win)
  const mask = await win.addStyleTag({
    content:
      '.toast{display:none!important}#pending-tool p,#pending-tool pre,.confirm-card small{color:transparent!important;background:#e7eaf3!important}.path>span{color:transparent!important;text-shadow:none!important;background:#e5e8f3!important}',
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
    await mask.evaluate((el) => el.parentNode?.removeChild(el))
  }
}
const send = async () => {
  await menu('工作台').click()
  await win.getByLabel('任务需求').fill('模拟联调，核对已有前端工程的入口。')
  await win.getByLabel('执行位置', { exact: true }).selectOption('managed')
  await button('反重力自动执行').click()
  await dialogButton('确认并执行').click()
  await title('查看项目目录（含隐藏项）')
  const s = await state()
  const approval = s.approvals[0]
  assert.equal(approval.scope, 'project')
  assert.equal(approval.taskId, s.tasks[0].id)
  assert.equal((approval.details.match(/Get-ChildItem/g) || []).length, 1)
  assert.doesNotMatch(approval.details, /WaitMsBeforeAsync|toolSummary|parameters/)
  return s.tasks[0].id
}
const finished = async (id: string) => {
  const end = Date.now() + 25000
  while (Date.now() < end) {
    const t = await task(id)
    if (!active(t.status)) {
      assert.equal((await state()).approvals.length, 0)
      return t
    }
    await win.waitForTimeout(160)
  }
  throw Error('任务没有退出等待状态')
}
try {
  // Only this child process in the private test profile is replaced. No
  // production client, account, host permission or shell command is used.
  // tsx annotates inline test functions; the separate Electron VM lacks that helper.
  await app.evaluate(() => Reflect.set(globalThis, '__name', (value: unknown) => value))
  await app.evaluate(
    ({ dialog }, arg) => {
      const child = process.getBuiltinModule('node:child_process') as typeof import('node:child_process')
      const orig = child.spawn
      Object.assign(child, {
        spawn: (exe: string, args: string[], opts: import('node:child_process').SpawnOptions) => {
          if (exe === arg.stub) return orig(arg.node, [arg.fixture, ...args], opts)
          return orig(exe, args, opts)
        },
      })
      const show = dialog.showMessageBox.bind(dialog)
      Object.assign(globalThis, { unexpectedDialog: 0 })
      Object.assign(dialog, {
        showMessageBox: (...args: Parameters<typeof show>) => {
          const opts = args[args.length - 1] as { title?: string }
          if (opts.title?.includes('Antigravity')) {
            Object.assign(globalThis, { unexpectedDialog: 1 })
            return Promise.resolve({ response: 0, checkboxChecked: false })
          }
          return show(...args)
        },
      })
    },
    { node: process.execPath, fixture, stub },
  )
  await menu('AI 与设置').click()
  await win.locator('button.provider-card').filter({ hasText: 'Antigravity' }).click()
  await nextChoice(stub)
  await button('指定路径').click()
  await dialogButton('使用并检测').click()
  await win.getByText('Antigravity ACP SIMULATION', { exact: true }).waitFor()
  const id = await send()
  await shot('01-command')
  assert.deepEqual(await checkA11y('pending-tool'), [])
  const first = (await state()).approvals[0]
  await menu('全部任务').click()
  await win.locator('.task-row').getByText('等待确认', { exact: true }).waitFor()
  await button('1 项待确认').click()
  await title('查看项目目录（含隐藏项）')
  await card.getByRole('button', { name: '仅允许本次' }).click()
  await title('读取个人技能说明 · frontend-evolution-delivery')
  const second = (await state()).approvals[0]
  assert.notEqual(second.token, first.token)
  assert.equal(second.details, join(docs, 'SKILL.md'))
  assert.equal(
    await win.evaluate(async (t) => {
      try {
        await window.workspace.call('answerApproval', {
          token: t.token,
          seq: t.seq,
          taskId: t.taskId,
          allow: true,
        })
        return false
      } catch {
        return true
      }
    }, first),
    true,
  )
  await resize(960, 660)
  await shot('02-skill')
  await card.getByRole('button', { name: '仅允许本次' }).click()
  const success = await finished(id)
  assert.equal(success.status, 'review', success.attempts[0].reason)
  assert.match(success.attempts[0].reply, /once.*once/)
  assert.match(
    readFileSync(join(success.attempts[0].dir, '执行提示词.md'), 'utf8'),
    /测试项目-001\/package.json/,
  )
  const logs = await win.evaluate((id) => window.workspace.call('logs', { id, seq: 1 }), id)
  assert.equal(logs.filter((l) => l.message.includes('已允许本次')).length, 2)
  assert.doesNotMatch(JSON.stringify(logs), /Get-ChildItem|WaitMsBeforeAsync|\.gemini/)
  const denied = await send()
  await card.getByRole('button', { name: '拒绝', exact: true }).click()
  await title('读取个人技能说明 · frontend-evolution-delivery')
  await card.getByRole('button', { name: '仅允许本次' }).click()
  const blocked = await finished(denied)
  assert.equal(blocked.status, 'blocked')
  assert.match(blocked.attempts[0].reply, /deny.*once/)
  assert.match(blocked.attempts[0].reason || '', /拒绝/)
  assert.equal((await state()).connections.antigravity.error, undefined)
  await button('发到原对话').waitFor()
  await shot('03-denied')
  const paused = await send()
  await button('暂停').click()
  assert.equal((await finished(paused)).status, 'paused')
  assert.equal(await app.evaluate(() => (globalThis as { unexpectedDialog?: number }).unexpectedDialog), 0)
  assert.deepEqual(errors, [])
  console.log('通过 任务内单次授权、并发排队、拒绝保留回复、失效操作、暂停、无系统弹窗、子工程识别')
} catch (e) {
  await screenshot('failure')
  throw e
} finally {
  const running = (await state()).tasks.find((t) => active(t.status))
  if (running) await win.evaluate((id) => window.workspace.call('pause', id), running.id).catch(() => {})
  await app.close()
}
