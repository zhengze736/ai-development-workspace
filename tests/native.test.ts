import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, writeFileSync, readFileSync, mkdtempSync, unlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { ensure } from '../src/desktop/files'
import { Library } from '../src/desktop/library'
import { Store } from '../src/desktop/store'
import { Projects, detectProject } from '../src/desktop/projects'
import { Runner } from '../src/desktop/runner'
import { detectEngine } from '../src/desktop/processes'
import { validateInput } from '../src/desktop/checks'
import { type Input, type Conversation, primaryId } from '../src/shared/model'
import { defaults, isGreeting, isMessage } from '../src/shared/workspace'
import { codexLink, sessionId } from '../src/desktop/desktop-job'
import { runDeepSeekDesktop } from '../src/desktop/deepseek-desktop'
import { extensionStatus, changeExtension } from '../src/desktop/extension'

const home = mkdtempSync(join(ensure(resolve('verification')), 'native-unit-'))
const temp = () => mkdtempSync(join(home, '应用会话-'))
const base = (id: string): Input => ({
  projectId: id,
  mode: 'develop',
  request: '你好',
  acceptance: [],
  resourceIds: [primaryId],
  destination: 'desktop',
  provider: 'codex',
})
const init = async () => {
  const root = temp()
  const db = new Store(join(root, 'work.sqlite'))
  const lib = new Library(db, join(root, '资料'), resolve('resources'))
  await lib.init()
  const projects = new Projects(db, lib)
  const project = projects.add(ensure(join(root, '港口 看板 #1')))
  const runner = new Runner(
    db,
    lib,
    projects,
    await detectEngine(resolve('tests/fixture/codex.js')),
    () => {},
    async () => {
      throw Error('不应使用浏览器')
    },
  )
  const urls: string[] = []
  runner.openApplication = async (url) => {
    urls.push(url)
  }
  const done = async (id: string) => {
    await runner.live.get(id)?.promise
    return db.task(id)
  }
  return { root, db, project, runner, input: base(project.id), urls, done }
}
test('桌面默认值、问候识别及输入边界', () => {
  const p = detectProject(home)
  const data = base(p.id)
  assert.equal(defaults.destination, 'desktop')
  for (const greeting of ['你好', '您好！', ' Hello 👋', '在吗？', '嗨', 'Hi'])
    assert.ok(isGreeting(greeting), greeting)
  for (const question of ['你好，请帮我改页面', '把标题改成你好', 'hi team', '在吗，查一下登录页'])
    assert.equal(isGreeting(question), false)
  const input = validateInput(p, data)
  assert.deepEqual([input.mode, input.plain, input.acceptance, input.resourceIds], ['analyze', true, [], []])
  assert.equal(isMessage({ ...data, plain: false }), true)
  const screenshot = validateInput(p, { ...data, plain: false, acceptance: ['你好'] })
  assert.deepEqual([screenshot.plain, screenshot.mode, screenshot.acceptance], [true, 'analyze', []])
  assert.equal(isMessage({ ...data, plain: false, request: '你好，帮我重构表格' }), false)
  assert.equal(isMessage({ ...data, plain: false, script: 'test' }), false)
  assert.equal(isMessage({ ...data, ticketId: '123' }), false)
  assert.equal(validateInput(p, { ...data, acceptance: ['显示你好'] }).plain, false)
  assert.throws(() => validateInput(p, { ...data, plain: true, acceptance: ['验收'] }))
  assert.throws(() => validateInput(p, { ...data, provider: 'local' }))
  assert.throws(() => validateInput(p, { ...data, destination: 'web' as Input['destination'] }))
  assert.equal(validateInput(p, { ...data, destination: undefined }).destination, 'managed')
})
test('IPC 仅允许受信应用和格式正确的会话编号', () => {
  for (const text of [
    'file:///C:/test',
    'abcdefgh',
    '1234',
    'http://x',
    '00000000-0000-0000-0000-000000000000?prompt=auto',
  ]) {
    assert.throws(() => codexLink(text))
    assert.throws(() => sessionId('deepseek', text))
  }
  const id = '01a00000-0000-7000-9876-000000000001'
  assert.equal(codexLink(id), 'codex://threads/' + id)
  assert.equal(sessionId('deepseek', 'session-' + id), 'session-' + id)
  assert.throws(() => sessionId('deepseek', id))
})
test('Codex 持久会话 · 只发送问候、禁止额外检索、续聊、只打开不发送及重复提交保护', async () => {
  const { db, runner, input, urls, root, done } = await init()
  try {
    runner.knowledge.context = async () => {
      throw Error('不应检索图谱')
    }
    runner.knowledge.memory.take = () => {
      throw Error('不应检索笔记')
    }
    const id = runner.start(input)
    assert.throws(() => runner.start(input), /已有任务/)
    const first = await done(id)
    const a = first.attempts[0]
    assert.equal(first.status, 'replied', a.reason)
    assert.ok(a.conversation?.id && a.conversation.sent && a.conversation.turn)
    assert.equal(a.checks.length, 0)
    assert.equal(existsSync(join(a.dir, '工作流验收')), false)
    assert.equal(existsSync(join(a.dir, '验收结果.json')), false)
    const saved = () =>
      JSON.parse(readFileSync(join(root, 'fixture-' + a.conversation?.id + '.json'), 'utf8'))
    assert.equal(saved().turns[0].prompt, '你好')
    assert.equal(saved().sandbox, 'read-only')
    assert.equal(saved().cwd, first.project.path)
    assert.equal(urls[0], codexLink(a.conversation.id))
    await runner.openConversation(id, 1)
    assert.equal(urls[1], urls[0])
    assert.equal(saved().turns.length, 1)
    assert.throws(() => runner.continue(id, '换应用', undefined, false, 'deepseek'), /绑定/)
    assert.throws(() => runner.continue(id, ''), /请输入|请填写/)
    runner.continue(id, '接着说')
    const second = await done(id)
    assert.equal(second.status, 'replied')
    const b = second.attempts[1]
    assert.equal(b.conversation?.id, a.conversation.id)
    assert.notEqual(b.conversation?.turn, a.conversation.turn)
    assert.equal(saved().turns.length, 2)
    assert.equal(saved().turns[1].prompt, '接着说')
    assert.equal(urls[2], urls[0])
    const next = await done(runner.start(input))
    assert.notEqual(next.attempts[0].conversation?.id, a.conversation.id)
    await assert.rejects(() => runner.openConversation(id, 99))
  } finally {
    db.close()
  }
})
test('Codex 必须在持有会话的进程关闭后跳转，上一轮也不能提前打开', async () => {
  const { runner, db, root, project, input, done } = await init()
  const hold = join(project.path, 'hold-turn')
  const opened: { locked: boolean; pid?: number; verified?: boolean; released?: boolean; link: string }[] = []
  try {
    writeFileSync(join(project.path, 'slow-release'), '')
    writeFileSync(hold, '')
    let id = ''
    runner.openApplication = async (link) => {
      const a = db.task(id).attempts.at(-1)!
      opened.push({
        link,
        pid: a.pid,
        locked: existsSync(join(root, 'fixture-' + a.conversation?.id + '.json.busy')),
        released: a.conversation?.released,
        verified: a.conversation?.verified,
      })
    }
    id = runner.start(input)
    for (const seq of [1, 2]) {
      if (seq === 2) {
        writeFileSync(hold, '')
        runner.continue(id, '同一个对话追问')
      }
      const limit = Date.now() + 10000
      while (!db.task(id).attempts[seq - 1].conversation?.sent && Date.now() < limit)
        await new Promise((r) => setTimeout(r, 30))
      const a = db.task(id).attempts[seq - 1]
      assert.ok(a.pid && a.conversation?.id)
      assert.ok(existsSync(join(root, 'fixture-' + a.conversation.id + '.json.busy')))
      await assert.rejects(runner.openConversation(id, seq), /本轮/)
      if (seq === 2) await assert.rejects(runner.openConversation(id, 1), /本轮/)
      assert.equal(opened.length, seq - 1)
      unlinkSync(hold)
      const result = await done(id)
      assert.equal(result.status, 'replied')
      assert.equal(opened.length, seq)
      assert.deepEqual(opened[seq - 1], {
        locked: false,
        pid: undefined,
        verified: true,
        released: true,
        link: codexLink(a.conversation.id),
      })
      const saved = JSON.parse(readFileSync(join(root, 'fixture-' + a.conversation.id + '.json'), 'utf8'))
      assert.ok(saved.unsubscribed)
      assert.equal(saved.turns.length, seq)
    }
  } finally {
    if (existsSync(hold)) unlinkSync(hold)
    await runner.shutdown()
    db.close()
  }
})
test('留在工作台时两轮都不抢占桌面，用户手动打开仅跳转一次', async () => {
  const { runner, db, input, done, urls } = await init()
  try {
    const first = await done(runner.start({ ...input, autoOpenCodex: false }))
    const thread = first.attempts[0].conversation?.id
    assert.ok(thread)
    assert.ok(first.attempts[0].conversation?.released)
    assert.ok(!first.attempts[0].conversation?.linked)
    runner.continue(first.id, '继续问候')
    const second = await done(first.id)
    assert.equal(second.attempts[1].conversation?.id, thread)
    assert.equal(second.status, 'replied')
    assert.equal(urls.length, 0)
    await runner.openConversation(first.id, 1)
    assert.deepEqual(urls, [codexLink(thread)])
  } finally {
    await runner.shutdown()
    db.close()
  }
})
test('桌面已占用会话时保留补充消息，绝不自动新建、跳转或重发', async () => {
  const { runner, db, project, root, input, done, urls } = await init()
  try {
    const first = await done(runner.start(input))
    const id = first.attempts[0].conversation!.id!
    const flag = join(project.path, 'external-writer')
    writeFileSync(flag, '')
    runner.continue(first.id, '请接上我的第二个问题')
    const busy = await done(first.id)
    const a = busy.attempts[1]
    assert.equal(a.status, 'blocked')
    assert.equal(a.conversation?.id, id)
    assert.equal(a.conversation?.occupied, true)
    assert.ok(!a.conversation?.sent)
    assert.match(a.reason || '', /未发送/)
    assert.equal(urls.length, 1)
    assert.equal(JSON.parse(readFileSync(join(root, 'fixture-' + id + '.json'), 'utf8')).turns.length, 1)
    unlinkSync(flag)
    runner.continue(first.id, a.prompt)
    const ok = await done(first.id)
    assert.equal(ok.attempts[2].conversation?.id, id)
    assert.equal(ok.status, 'replied')
    assert.equal(JSON.parse(readFileSync(join(root, 'fixture-' + id + '.json'), 'utf8')).turns.length, 2)
  } finally {
    await runner.shutdown()
    db.close()
  }
})
test('暂停、旧版不支持取消订阅与跳转时机', async () => {
  const { runner, db, project, input, done, urls } = await init()
  try {
    const id = runner.start({ ...input, plain: true, request: '模拟暂停' })
    const limit = Date.now() + 10000
    while (!db.task(id).attempts[0].conversation?.sent && Date.now() < limit)
      await new Promise((r) => setTimeout(r, 30))
    runner.pause(id)
    const paused = await done(id)
    assert.equal(paused.status, 'paused')
    assert.equal(paused.attempts[0].conversation?.released, true)
    assert.equal(urls.length, 0)
    writeFileSync(join(project.path, 'old-client'), '')
    const done2 = await done(runner.start(input))
    assert.equal(done2.status, 'replied')
    assert.ok(done2.attempts[0].conversation?.released)
    assert.equal(urls.length, 1)
  } finally {
    await runner.shutdown()
    db.close()
  }
})
test('原生开发任务 · 原需求置顶，选定工作流照常出具计划和改动，复查不重复发消息', async () => {
  const { runner, db, root, input, urls, done } = await init()
  try {
    const t = await done(
      runner.start({ ...input, request: '模拟原生开发，新增文件 added.txt', acceptance: ['生成文件'] }),
    )
    const a = t.attempts[0]
    assert.equal(t.status, 'review', a.reason)
    assert.equal(a.changes[0]?.path, 'added.txt')
    assert.ok(a.conversation?.sent)
    const record = JSON.parse(readFileSync(join(root, 'fixture-' + a.conversation.id + '.json'), 'utf8'))
    assert.equal(record.sandbox, 'workspace-write')
    assert.ok(record.turns[0].prompt.startsWith(t.input.request))
    assert.match(record.turns[0].prompt, /生成文件/)
    assert.match(record.turns[0].prompt, /前端自动化开发/)
    assert.ok(existsSync(join(a.dir, '任务计划.json')))
    runner.continue(t.id, '', undefined, true)
    const again = await done(t.id)
    assert.equal(again.attempts[1].conversation?.id, a.conversation.id)
    assert.equal(urls.length, 1)
  } finally {
    db.close()
  }
})
test('未装应用、会话目录错配、忙碌、审批和跳转失败均不降级或悄悄重发', async () => {
  const { runner, db, root, project, input, done } = await init()
  try {
    for (const [marker, issue] of [
      ['no-application', /未发送/],
      ['wrong-cwd', /不匹配/],
    ] as const) {
      const flag = join(project.path, marker)
      writeFileSync(flag, '')
      const task = await done(runner.start(input))
      assert.equal(task.status, 'failed')
      assert.match(task.attempts[0].reason || '', issue)
      assert.ok(!task.attempts[0].conversation?.sent)
      unlinkSync(flag)
    }
    const t = await done(runner.start(input))
    const flag = join(project.path, 'other-turn')
    writeFileSync(flag, '')
    runner.continue(t.id, '不应加入忙碌会话')
    const blocked = await done(t.id)
    assert.match(blocked.attempts[1].reason || '', /还在执行/)
    unlinkSync(flag)
    const denied = await done(runner.start({ ...input, plain: true, request: '模拟需授权' }))
    assert.equal(denied.status, 'blocked')
    assert.equal(denied.attempts[0].conversation?.verified, true)
    assert.equal(denied.attempts[0].conversation?.linked, true)
    assert.ok(denied.attempts[0].reply.includes('模拟回复'))
    assert.match(denied.attempts[0].reason || '', /本人确认/)
    runner.openApplication = async () => {
      throw Error('无处理程序')
    }
    const sent = await done(runner.start(input))
    const receipt = sent.attempts[0].conversation
    assert.equal(sent.status, 'replied')
    assert.match(receipt?.warning || '', /未能打开/)
    assert.equal(
      JSON.parse(readFileSync(join(root, 'fixture-' + receipt?.id + '.json'), 'utf8')).turns.length,
      1,
    )
  } finally {
    db.close()
  }
})
test('初次未能送达时，人工补充后新对话保留原需求', async () => {
  const { project, runner, db, root, done, input } = await init()
  try {
    const flag = join(project.path, 'no-application')
    writeFileSync(flag, '')
    const t = await done(
      runner.start({ ...input, request: '请检查导航入口', mode: 'analyze', resourceIds: [] }),
    )
    assert.equal(t.status, 'failed')
    unlinkSync(flag)
    runner.continue(t.id, '也核对按钮')
    const next = await done(t.id)
    const receipt = next.attempts[1].conversation
    assert.equal(next.status, 'review', next.attempts[1].reason)
    const recorded = JSON.parse(readFileSync(join(root, 'fixture-' + receipt?.id + '.json'), 'utf8'))
    assert.equal(recorded.turns.length, 1)
    assert.match(recorded.turns[0].prompt, /请检查导航入口/)
    assert.match(recorded.turns[0].prompt, /也核对按钮/)
  } finally {
    db.close()
  }
})
test('DeepSeek 未安装扩展时仅唤起桌面应用，绝不投递到后台', async () => {
  const urls: string[] = [],
    events: Partial<Conversation>[] = []
  await assert.rejects(
    () =>
      runDeepSeekDesktop(
        {
          cwd: home,
          mode: 'analyze',
          message: 'hello',
          timeout: 60,
          log: () => {},
          progress: (x) => events.push(x),
          open: async (url) => {
            urls.push(url)
          },
          signal: new AbortController().signal,
        },
        false,
        temp(),
      ),
    /未发送需求/,
  )
  assert.deepEqual(urls, ['dsh://open'])
  assert.deepEqual(events, [{ opened: true }])
})
test('DeepSeek 插件通过离线 CLI 注册、复核与移除，不改变账号或私有文件', async () => {
  const root = temp(),
    folder = ensure(join(root, 'profiles', 'desktop')),
    path = join(folder, 'package.json')
  const status = () => extensionStatus(root)
  assert.equal(status(), 'uninitialized')
  const profile = (enabled: boolean) =>
    writeFileSync(
      path,
      JSON.stringify({
        dsh: { profile: { bundles: enabled ? ['adw-deepseek-desktop'] : [] } },
        dependencies: enabled ? { 'adw-deepseek-desktop': 'link:fixture' } : {},
      }),
    )
  profile(false)
  assert.equal(status(), 'missing')
  for (const action of ['install', 'remove'] as const) {
    await changeExtension(
      action,
      resolve('.'),
      'DeepSeek Harness.exe',
      process.execPath,
      async (spec) => {
        assert.deepEqual(spec.args.slice(2, 6), [
          'plugin',
          '--profile',
          'desktop',
          action === 'install' ? 'add' : 'remove',
        ])
        assert.equal(spec.dshHome, root)
        assert.ok(
          spec.args.includes('--config.offline=true') && spec.args.includes('--config.ignore-scripts=true'),
        )
        if (action === 'install') assert.ok(existsSync(join(spec.args[6], 'client.js')))
        profile(action === 'install')
        return { code: 0, out: '', err: '', timeout: false }
      },
      root,
    )
    assert.equal(status(), action === 'install' ? 'installed' : 'missing')
  }
})

test('回收站可恢复原记录，不破坏项目、原生对话和执行证据', async () => {
  const { runner, db, root, input, done, project } = await init()
  try {
    const id = runner.start({ ...input, request: '模拟原生开发，不删除文件' })
    assert.throws(() => runner.center.trashTask(id), /暂停/)
    const task = await done(id),
      a = task.attempts[0]
    const file = join(root, 'fixture-' + a.conversation!.id + '.json')
    const raw = readFileSync(file)
    runner.inspecting.add(id)
    assert.throws(() => runner.center.trashTask(id), /核对/)
    runner.inspecting.delete(id)
    await runner.exclusive(project, async () => {
      assert.throws(() => runner.center.trashTask(id), /核对/)
    })
    runner.center.trashTask(id)
    assert.equal(db.summaries().length, 0)
    assert.equal(db.summaries(true)[0].id, id)
    assert.throws(() => db.task(id), /回收站/)
    assert.throws(() => runner.continue(id, '再试'), /回收站/)
    await assert.rejects(() => runner.verify(id), /回收站/)
    await assert.rejects(() => runner.openConversation(id, 1), /回收站/)
    await assert.rejects(
      () => runner.center.trackCodex({ projectId: project.id, threadId: a.conversation!.id! }),
      /回收站/,
    )
    assert.equal(readFileSync(join(project.path, 'added.txt'), 'utf8'), 'fixture')
    assert.ok(existsSync(a.dir))
    assert.deepEqual(readFileSync(file), raw)
    const restored = new Store(join(root, 'work.sqlite'))
    try {
      assert.equal(restored.summaries(true)[0].id, id)
      assert.equal(restored.summaries().length, 0)
    } finally {
      restored.close()
    }
    runner.center.restoreTask(id)
    assert.deepEqual(db.task(id), task)
    assert.throws(() => runner.center.restoreTask(id), /回收站/)
  } finally {
    db.close()
  }
})
test('Codex 完成后仍有被拒的操作也保留回复与跳转。本人确认只能用于一条命令', async () => {
  const { db, runner, root, input, done, urls } = await init()
  try {
    for (const allow of [false, true]) {
      const id = runner.start({ ...input, resourceIds: [], request: '模拟确认命令 ' + allow })
      for (let count = 0; count < 120 && !runner.approvals.list().length; count++)
        await new Promise((r) => setTimeout(r, 100))
      const request = runner.approvals.list()[0]
      assert.ok(request)
      assert.match(request.details, /Get-Location/)
      assert.throws(() => runner.approvals.answer({ ...request, taskId: 'other', allow: true }), /失效/)
      runner.approvals.answer({ ...request, allow })
      assert.throws(() => runner.approvals.answer({ ...request, allow }), /失效/)
      const task = await done(id),
        a = task.attempts[0],
        c = a.conversation!
      assert.equal(task.status, allow ? 'review' : 'blocked', a.reason)
      assert.ok(c.released && c.linked && c.verified && a.reply.includes('模拟回复'))
      assert.equal(urls.at(-1), codexLink(c.id!))
      assert.equal(
        JSON.parse(readFileSync(join(root, 'fixture-' + c.id + '.json'), 'utf8')).turns[0].approval,
        allow ? 'accept' : 'decline',
      )
      assert.ok(!JSON.stringify(task).includes('Get-Location'))
      if (!allow) await assert.rejects(() => runner.verify(id, { accept: true, note: '未验证' }), /待复核/)
    }
  } finally {
    db.close()
  }
})
test('直接在 Codex 开发后按项目关联，仅读可见消息，复核变化须人工确认', async () => {
  const { db, runner, root, project, urls } = await init()
  const id = '01928e6a-ac87-76e8-a76a-71456d33b541',
    other = id.slice(0, -1) + '2'
  const file = join(root, 'fixture-' + id + '.json')
  const first = {
    id,
    cwd: project.path,
    name: '外部项目任务',
    updatedAt: 1800000000,
    turns: [
      {
        id: 'turn',
        status: 'completed',
        items: [
          {
            type: 'userMessage',
            content: [{ type: 'text', text: '新需求\n\n—— 工作台所选项目与执行范围 ——\n额外资料' }],
          },
          { type: 'agentMessage', text: '仅中间消息', phase: 'commentary' },
          { type: 'reasoning', text: '不可显示' },
          { type: 'agentMessage', text: '可见回答 token=private-value', phase: 'final_answer' },
          { type: 'commandExecution', text: '内部命令' },
        ],
      },
    ],
  }
  writeFileSync(file, JSON.stringify(first))
  writeFileSync(join(root, 'fixture-' + other + '.json'), JSON.stringify({ ...first, cwd: root, id: other }))
  try {
    const projectId = project.id
    const items = await runner.center.codexList(projectId)
    assert.deepEqual(
      items.map((x) => x.id),
      [id],
    )
    await assert.rejects(() => runner.center.trackCodex({ projectId, threadId: other }), /不匹配/)
    await assert.rejects(
      () => runner.center.trackCodex({ projectId, threadId: 'https://example.com/' + id }),
      /编号/,
    )
    const tid = await runner.center.trackCodex({ projectId, threadId: codexLink(id) })
    assert.equal(db.task(tid).status, 'tracking')
    assert.equal(db.task(tid).attempts.length, 0)
    assert.equal(await runner.center.trackCodex({ projectId, threadId: id }), tid)
    assert.equal(urls.length, 0)
    assert.throws(() => runner.continue(tid, '不可重发'), /直接在 Codex/)
    await runner.openConversation(tid, 0)
    assert.deepEqual(urls, [codexLink(id)])
    const history = await runner.center.codexHistory(tid, 0)
    assert.equal(history.turns[0].prompt, '新需求')
    assert.match(history.turns[0].reply, /可见回答/)
    assert.doesNotMatch(JSON.stringify(history), /额外资料|private-value|不可显示|内部命令|仅中间消息/)
    assert.doesNotMatch(JSON.stringify(db.task(tid)), /可见回答/)
    writeFileSync(join(project.path, 'old-reader'), '')
    assert.deepEqual(await runner.center.codexHistory(tid, 0), history)
    assert.equal(readFileSync(file, 'utf8'), JSON.stringify(first))
    unlinkSync(join(project.path, 'old-reader'))
    const doc = join(project.path, 'screen.html')
    writeFileSync(doc, 'v1')
    await runner.center.reviewLocal(tid, ['核实新增页面'])
    assert.equal(db.task(tid).status, 'review')
    assert.deepEqual(db.task(tid).attempts[0].changes, [{ path: 'screen.html', type: '新增' }])
    writeFileSync(doc, 'v2')
    await assert.rejects(() => runner.verify(tid, { accept: true, note: '已检查' }), /不一致/)
    assert.equal(db.task(tid).status, 'blocked')
    await runner.center.reviewLocal(tid, ['现场检查页面'])
    await runner.verify(tid, { accept: true, note: '已检查' })
    assert.equal(db.task(tid).status, 'accepted')
    writeFileSync(doc, 'v3')
    await assert.rejects(() => runner.requireAccepted(tid))
    assert.equal(db.task(tid).status, 'blocked')
  } finally {
    db.close()
  }
})

test('多客户端本地跟进独立记账，重复打开不重发也不覆盖原验收', async () => {
  const { runner, db, input, project, done, urls } = await init()
  try {
    const original = await done(runner.start(input))
    const link = {
      projectId: project.id,
      provider: 'codex' as const,
      title: '记录后续',
      originId: original.id,
    }
    const tracked = await runner.center.trackProject(link)
    assert.notEqual(tracked, original.id)
    assert.equal(await runner.center.trackProject(link), tracked)
    assert.deepEqual(db.task(original.id), original)
    assert.equal(db.task(tracked).tracking?.threadId, original.attempts[0].conversation?.id)
    assert.equal(urls.length, 1)
    const external = await runner.center.trackProject({
      projectId: project.id,
      provider: 'deepseek',
      title: '跟进需求',
    })
    await assert.rejects(() => runner.openConversation(external, 0), /可定位/)
    assert.throws(() => runner.center.codexHistory(external, 0), /没有关联/)
    writeFileSync(join(project.path, 'note.md'), 'v2')
    await runner.center.reviewLocal(external, ['更新记录'])
    assert.equal(db.task(external).attempts[0].provider, 'deepseek')
    assert.equal(db.task(external).attempts[0].changes[0].path, 'note.md')
    assert.equal(db.task(external).status, 'review')
    assert.deepEqual(db.task(original.id), original)
  } finally {
    db.close()
  }
})
test('Codex 只重试初始化或原对话链接，始终只创建一轮消息', async () => {
  const { runner, project, root, input, db, done } = await init()
  try {
    runner.codexProtocol = () => true
    writeFileSync(join(project.path, 'first-connection-interrupted'), 'isolated')
    const opened: string[] = []
    runner.openApplication = async (url) => {
      opened.push(url)
      if (opened.length === 1) throw Error('暂时无法打开')
    }
    const t = await done(runner.start(input))
    const receipt = t.attempts[0].conversation!
    assert.equal(receipt.verified, true)
    assert.equal(receipt.linked, true)
    assert.equal(receipt.connectAttempt, 1)
    assert.deepEqual(opened, [codexLink(receipt.id!), codexLink(receipt.id!)])
    assert.equal(
      JSON.parse(readFileSync(join(root, 'fixture-' + receipt.id + '.json'), 'utf8')).turns.length,
      1,
    )
    assert.throws(() => runner.retryTask({ id: t.id, seq: 1, confirmedUnsent: true }), /无法重新发送/)
  } finally {
    db.close()
  }
})
test('未发送的 Codex 轮次可在原任务重试，重复确认和过期编号不会创建新轮', async () => {
  const { runner, project, root, db, input, done } = await init()
  try {
    const flag = join(project.path, 'no-application')
    writeFileSync(flag, '')
    const t = await done(runner.start(input))
    assert.equal(t.attempts[0].conversation?.delivery, 'not-sent')
    unlinkSync(flag)
    runner.retryTask({ id: t.id, seq: 1 })
    assert.throws(() => runner.retryTask({ id: t.id, seq: 1 }))
    const current = await done(t.id)
    assert.equal(current.attempts.length, 2)
    assert.equal(current.attempts[1].retriedFrom, 1)
    assert.equal(current.attempts[1].prompt, t.attempts[0].prompt)
    const data = JSON.parse(
      readFileSync(join(root, 'fixture-' + current.attempts[1].conversation!.id + '.json'), 'utf8'),
    )
    assert.equal(data.turns.length, 1)
    assert.equal(data.turns[0].prompt, input.request)
  } finally {
    db.close()
  }
})
