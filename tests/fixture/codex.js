// Deterministic test adapter for interrupted runs and failures. This file is never shipped.
import { readdirSync, existsSync, writeFileSync, readFileSync, unlinkSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { relative, resolve } from 'node:path'
const args = process.argv.slice(2)
if (args.includes('--version')) console.log('codex-cli SIMULATION')
else if (args.includes('login')) console.log('Logged in test fixture')
else if (args[0] === 'app') {
  if (!args[1] || relative(process.cwd(), args[1]) || existsSync('no-application')) process.exitCode = 1
} else if (args[0] === 'app-server') {
  const cwd = process.cwd()
  let thread
  const file = (id) => resolve('..', 'fixture-' + id + '.json')
  let answer
  let owned
  const own = () => {
    owned = file(thread.id) + '.busy'
    writeFileSync(owned, String(process.pid), { flag: 'wx' })
  }
  process.on('exit', () => {
    if (owned && existsSync(owned)) unlinkSync(owned)
  })
  const send = (value) => console.log(JSON.stringify(value))
  const store = () => writeFileSync(file(thread.id), JSON.stringify(thread))
  const input = createInterface({ input: process.stdin })
  input.on('close', () => {
    if (existsSync('slow-release')) setTimeout(() => {}, 320)
  })
  input.on('line', async (text) => {
    const { id, method, params: p, result } = JSON.parse(text)
    if (id === 812 && answer && result) {
      answer(result)
      return
    }
    const respond = (result) => send({ id, result })
    if (!method || method === 'initialized') return
    if(method==='initialize'&&existsSync('first-connection-interrupted')){
      unlinkSync('first-connection-interrupted')
      process.exit(2)
    }
    if (method === 'initialize') respond({})
    else if (method === 'thread/list') {
      if (p.cwd !== cwd || !p.currentAccountOnly || p.archived !== false) return process.exit(4)
      const data = readdirSync(resolve('..'))
        .filter((x) => /^fixture-[0-9a-f-]+\.json$/.test(x))
        .map((x) => JSON.parse(readFileSync(resolve('..', x), 'utf8')))
        .map((t) => ({ ...t, turns: [] }))
      respond({ data })
    } else if (method === 'thread/turns/list') {
      if (existsSync('old-reader')) return send({ id, error: { code: -32601 } })
      if (!thread || p.threadId !== thread.id || p.itemsView !== 'full' || p.sortDirection !== 'desc')
        return process.exit(5)
      respond({
        data: [...thread.turns].reverse().slice(0, p.limit),
        nextCursor: thread.turns.length > p.limit ? 'next' : null,
      })
    } else if (method === 'thread/start') {
      if (!p.cwd || relative(p.cwd, cwd) || p.ephemeral !== false || p.approvalPolicy !== 'on-request')
        return process.exit(2)
      thread = {
        id: randomUUID(),
        cwd: existsSync('wrong-cwd') ? resolve('..') : cwd,
        turns: [],
        sandbox: p.sandbox,
      }
      own()
      store()
      respond({ thread })
    } else if (method === 'thread/name/set') {
      thread.name = p.name
      store()
      respond({})
    } else if (method === 'thread/unsubscribe') {
      if (existsSync('old-client'))
        return send({ id, error: { code: -32601, message: 'Unsupported method' } })
      thread.unsubscribed = true
      store()
      respond({ status: 'unsubscribed' })
    } else if (method === 'thread/read' || method === 'thread/resume') {
      if (!existsSync(file(p.threadId))) return send({ id, error: { message: '会话不存在' } })
      thread = JSON.parse(readFileSync(file(p.threadId), 'utf8'))
      if (method === 'thread/resume') {
        if (existsSync('external-writer') || existsSync(file(thread.id) + '.busy'))
          return send({
            id,
            error: { code: -32600, message: 'thread ' + thread.id + ' already has an active writer' },
          })
        own()
      }
      if (existsSync('other-turn')) thread.status = { type: 'active' }
      respond({ thread })
    } else if (method === 'turn/start') {
      if (p.threadId !== thread.id) return process.exit(3)
      const prompt = p.input[0].text
      const turn = { id: randomUUID(), status: 'inProgress', prompt, items: [] }
      thread.turns.push(turn)
      store()
      respond({ turn })
      if (prompt === '模拟暂停') return
      if (existsSync('hold-turn'))
        await new Promise((resolve) => {
          const tick = () => (existsSync('hold-turn') ? setTimeout(tick, 50) : resolve())
          tick()
        })
      const threadId = p.threadId
      if (prompt === '模拟需授权')
        send({
          id: 811,
          method: 'item/commandExecution/requestApproval',
          params: { threadId, turnId: turn.id },
        })
      if (prompt.startsWith('模拟原生开发') && thread.sandbox === 'workspace-write')
        writeFileSync('added.txt', 'fixture')
      if (prompt.startsWith('模拟确认命令')) {
        const result = new Promise((resolve) => {
          answer = resolve
        })
        send({
          id: 812,
          method: 'item/commandExecution/requestApproval',
          params: {
            threadId,
            turnId: turn.id,
            kind: 'command',
            itemId: 'test',
            command: 'Get-Location',
            cwd,
          },
        })
        turn.approval = (await result).decision
      }
      turn.items.push({ type: 'userMessage', content: [{ type: 'text', text: prompt }] })
      const item = { type: 'agentMessage', text: '模拟回复 · 第 ' + thread.turns.length + ' 轮' }
      turn.status = 'completed'
      turn.items.push(item)
      store()
      send({ method: 'item/completed', params: { threadId, turnId: turn.id, item } })
      send({ method: 'turn/completed', params: { threadId, turn } })
    } else respond({})
  })
} else {
  const input = readFileSync(0, 'utf8')
  const send = (obj) => console.log(JSON.stringify(obj))
  const say = (text) => send({ type: 'item.completed', item: { type: 'agent_message', text } })
  send({ type: 'turn.started' })
  if (input.includes('原始需求\n你好\n') && input.includes('验收条件\n1. 你好')) {
    say('模拟旧版 · 需要明确开发需求。\nADW_BLOCKED')
    send({ type: 'turn.completed' })
  } else if (input.includes('测试异常') && !input.includes('本轮补充')) {
    send({ type: 'turn.failed', error: { message: '测试用失败消息' } })
    process.exitCode = 1
  } else if (input.includes('测试暂停') && !input.includes('本轮补充')) {
    say('等待中断的模拟进程')
    setTimeout(() => process.exit(3), 90000)
  } else {
    if (args.includes('workspace-write') && input.includes('模拟改动')) {
      const file = existsSync('site/index.html') ? 'site/index.html' : 'index.html'
      let html = readFileSync(file, 'utf8')
      html = html.replace('<h1>设备巡检</h1>', '<h1>测试设备巡检</h1>')
      writeFileSync(file, html)
    }
    say('**模拟测试** 仅验证桌面交互，未调用模型。\nADW_READY')
    send({ type: 'turn.completed' })
  }
}
