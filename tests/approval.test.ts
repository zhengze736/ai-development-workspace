import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, mkdtempSync, copyFileSync, unlinkSync, linkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import { inspectPermission, PermissionBlocked, ApprovalInbox } from '../src/desktop/antigravity-permissions'
import { runAgyAcp, type ConfirmPermission } from '../src/desktop/antigravity-acp'
import { projectHint } from '../src/desktop/instructions'
import { ensure } from '../src/desktop/files'

const setup = () => {
  const home = mkdtempSync(join(ensure(resolve('verification')), 'auth-'))
  const cwd = join(home, '项目')
  const folder = join(home, '.gemini/skills/frontend-evolution-delivery')
  const skill = join(folder, 'SKILL.md')
  const reference = join(folder, 'references', 'test.md')
  mkdirSync(cwd)
  mkdirSync(join(folder, 'references'), { recursive: true })
  writeFileSync(skill, '# Isolated example')
  writeFileSync(reference, '# One documentation file')
  writeFileSync(join(cwd, 'package.json'), '{"type":"module"}')
  copyFileSync(resolve('tests/fixture/approval-peer.js'), join(cwd, 'acp'))
  const review = (path: string, kind = 'read', location = path, other = {}) =>
    inspectPermission(
      cwd,
      {
        title: 'File SKILL.md',
        kind,
        locations: [{ path: location }],
        rawInput: { Path: path, StartLine: 1, EndLine: 180, ...other },
      },
      home,
    )
  const send = (message: string, confirm: ConfirmPermission, signal = new AbortController().signal) =>
    runAgyAcp({
      file: process.execPath,
      cwd,
      model: '',
      signal,
      timeout: 8000,
      log: () => {},
      message,
      tracking: { permissionHome: home, progress: () => {}, confirm },
    })
  return { home, cwd, folder, skill, reference, review, send }
}
test('原始授权场景 · Windows ACP 两种路径写法映射到同一份真实个人技能说明', () => {
  const { skill, reference, review } = setup()
  const location = process.platform === 'win32' ? '/' + skill.replaceAll('\\', '/') : skill
  assert.equal(review(skill, 'read', location).request?.scope, 'skill')
  assert.equal(review(skill, 'read', pathToFileURL(skill).href).request?.details, skill)
  assert.equal(review(reference).request?.skill, 'frontend-evolution-delivery')
  assert.equal(review(skill, 'edit').request, undefined)
  assert.equal(review(skill, 'execute').request, undefined)
  assert.equal(review(skill, 'read', reference).request, undefined)
  assert.equal(review(skill, 'read', skill, { CommandLine: 'not permitted' }).request, undefined)
  assert.equal(review(skill, 'read', skill, { StartLine: -2 }).request, undefined)
})
test('外部脚本、普通笔记、链接、越界或敏感路径均不可放行', () => {
  const { home, cwd, folder, skill, review } = setup()
  for (const target of [
    join(folder, 'run.js'),
    join(folder, 'references', 'script.js'),
    join(home, 'private.md'),
    join(cwd, '.env'),
    join(cwd, '.codegraph', 'data'),
    join(cwd, '.ssh', 'key'),
  ]) {
    assert.equal(review(target).request, undefined)
  }
  assert.equal(review(folder + '/no/../SKILL.md').request, undefined)
  assert.equal(review(skill + '/.').request, undefined)
  const copy = join(home, 'link.md')
  linkSync(skill, copy)
  assert.equal(review(skill).request, undefined)
  unlinkSync(copy)
  unlinkSync(skill)
  assert.equal(review(skill).request, undefined)
})
test('两份并发请求排队确认，一次只允许一个操作，不向命令行发送长期授权', async () => {
  const { send } = setup()
  const received: string[] = []
  let active = false
  const reply = await send('paired', async (r) => {
    assert.equal(active, false)
    active = true
    received.push(r.scope)
    await wait(35)
    if (r.kind === 'execute') {
      assert.equal(r.title, '查看项目目录（含隐藏项）')
      assert.equal(r.details.match(/Get-ChildItem/g)?.length, 1)
      assert.doesNotMatch(r.details, /WaitMsBeforeAsync|parameters|toolSummary|locations/)
    }
    active = false
    return true
  })
  assert.deepEqual(received, ['project', 'skill'])
  assert.equal(reply, '模拟结果 [[1,"once"],[2,"once"]]')
})
test('拒绝第一项不影响第二项，保留最终文字但不误报完成', async () => {
  const { send } = setup()
  const seen: string[] = []
  await assert.rejects(
    send('paired', async (r) => {
      seen.push(r.kind)
      return r.kind === 'read'
    }),
    (e) => {
      assert.ok(e instanceof PermissionBlocked)
      assert.match(e.message, /拒绝/)
      assert.equal(e.reply, '模拟结果 [[1,"deny"],[2,"once"]]')
      return true
    },
  )
  assert.deepEqual(seen, ['execute', 'read'])
})
test('等待中技能被移除、无单次授权的接口以及外部无关文件都不能通过', async () => {
  const { skill, send } = setup()
  let shown = 0
  const confirm = async () => {
    shown++
    return true
  }
  await assert.rejects(send('only-always', confirm), /没有提供仅允许本次/)
  await assert.rejects(send('outside-file', confirm), /超出/)
  const response = await send('invalid-session', confirm)
  assert.match(response, /cancelled/)
  assert.equal(shown, 0)
  await assert.rejects(
    send('paired', async (r) => {
      if (r.scope === 'skill') unlinkSync(skill)
      return true
    }),
    /目标已变化/,
  )
})
test('同一项只处理一次，防止过时、跨任务或跨轮确认，暂停清空所有待确认请求', async () => {
  const box = new ApprovalInbox(() => {})
  const ctl = new AbortController()
  const req = { kind: 'read', scope: 'project' as const, project: 'x', title: '读取文件', details: 'file.md' }
  const first = box.request('task-a', 2, req, ctl.signal)
  const other = box.request('task-b', 2, req, ctl.signal)
  const action = { taskId: 'task-a', seq: 2, token: box.list()[0].token, allow: true }
  assert.throws(() => box.answer({ ...action, taskId: 'task-b' }), /失效/)
  assert.throws(() => box.answer({ ...action, seq: 3 }), /失效/)
  box.answer(action)
  assert.ok(await first)
  assert.throws(() => box.answer(action), /失效/)
  ctl.abort()
  assert.equal(await other, false)
  assert.equal(box.list().length, 0)
})
test('从现有快照提示子目录工程，不发送文件正文、无关资料或密钥', () => {
  const hint = projectHint({
    files: new Map(
      ['测试项目-001/package.json', '测试项目-001/src/main.ts', 'docs/notes.md', '.ssh/README.md'].map(
        (p) => [p, { hash: '1', text: 'secret-body' }],
      ),
    ),
    hash: '1',
    skipped: 0,
    limited: false,
  })
  assert.match(hint, /测试项目-001\/package.json/)
  assert.match(hint, /避免重复初始化/)
  assert.doesNotMatch(hint, /secret-body|main.ts|notes.md|\.ssh/)
})
