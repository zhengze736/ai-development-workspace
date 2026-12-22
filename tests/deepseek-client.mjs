import { createServer } from 'node:http'
import { Socket } from 'node:net'
import { setTimeout as wait } from 'node:timers/promises'
import { Store } from '../src/desktop/store.ts'
import { ClientAccess } from '../src/desktop/client-access.ts'
import { Projects } from '../src/desktop/projects.ts'
import { Library } from '../src/desktop/library.ts'
import { Runner } from '../src/desktop/runner.ts'
import { primaryId, widgetId } from '../src/shared/model.ts'
import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { resolve, join } from 'node:path'
import { dshCommand } from '../src/desktop/providers.ts'
import { runDeepSeekDesktop, readDeepSeekHistory } from '../src/desktop/deepseek-desktop.ts'
import { childEnv } from '../src/desktop/processes.ts'
import { writeFileSync, mkdirSync, mkdtempSync } from 'node:fs'
import assert from 'node:assert/strict'
import { execute } from '../src/desktop/processes.ts'
import { dshPath } from '../src/desktop/providers.ts'
// Uses an isolated official DSH Web profile (the Desktop client) and a loopback model simulator.
// The live account test is a separate, opt-in exercise.
const executable = process.env.ADW_DSH_EXE || dshPath()
assert.ok(executable, '缺少本机 DeepSeek Harness，可设置 ADW_DSH_EXE')
mkdirSync('verification', { recursive: true })
const dir = mkdtempSync(resolve('verification/adw-dsh-')),
  cwd = join(dir, '工作台联调')
console.log('真实 DeepSeek Harness 客户端 · 本机模拟模型', dir)
mkdirSync(cwd)
const home = join(dir, 'dsh-sandbox')
const db = new Store(join(dir, 'workspace.sqlite'))
const lib = new Library(db, join(dir, '资料'), resolve('resources'))
await lib.init()
const projects = new Projects(db, lib)
const project = projects.add(cwd)
const runner = new Runner(
  db,
  lib,
  projects,
  { node: process.execPath, codex: '', login: 'unknown', version: '', issue: '' },
  () => {},
  async () => {
    throw Error('unused')
  },
  execute,
  { home: dir, appData: dir, source: dir, isolated: true },
)
const kit = new ClientAccess(runner, dir, resolve('out/desktop/client-tools.cjs'), dir, dir)
const access = await kit.enable({
  projectId: project.id,
  role: 'frontend',
  resourceIds: [primaryId, widgetId],
  sources: [],
})
const connection = JSON.parse(access.configs.deepseek)
db.close()
let seenSkill = false,
  seenMCP = false
const plugin = async (action) => {
  const source = action === 'add' ? resolve('integrations/deepseek') : 'adw-deepseek-desktop'
  const spec = dshCommand(
    executable,
    ['plugin', '--profile', 'web', action, source, '--config.offline=true', '--config.ignore-scripts=true'],
    process.execPath,
  )
  const result = await execute({ ...spec, cwd: dir, dshHome: home, timeout: 70000 })
  assert.equal(result.code, 0, '隔离环境扩展操作失败 ' + action)
}
await plugin('add')
let requested = false,
  called = false
let interruptedTurns = 0
const mock = createServer(async (req, res) => {
  let body = ''
  for await (const c of req) body += c
  if (req.method === 'GET') {
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ data: [{ id: 'deepseek-flash', object: 'model' }] }))
    return
  }
  seenSkill ||= body.includes('adw-frontend')
  seenMCP ||= body.includes('adw_list')
  const info = JSON.parse(body)
  if (JSON.stringify(info.messages?.at(-1) || {}).includes('ADW-DROP-REPLY')) {
    interruptedTurns++
    await wait(1050)
  }
  const tool = info.tools?.find((t) => t.name === 'mcp__' + connection.serverName + '__adw_list')
  called ||= body.includes('adw_probe_1') && body.includes(widgetId)
  console.log('client discovery', {
    seenSkill,
    seenMCP,
    listed: body.includes(connection.serverName),
    tools: info.tools
      ?.map((t) => t.name)
      .filter((n) => /mcp|adw|skill|tool/i.test(n))
      .slice(-10),
  })
  console.log('local simulated provider', req.url.split('?')[0].slice(0, 45), body.includes('DS-OK'))
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
  const emit = (item) => res.write('event: ' + item.type + '\ndata: ' + JSON.stringify(item) + '\n\n')
  emit({
    type: 'message_start',
    message: {
      id: 'msg_local',
      type: 'message',
      role: 'assistant',
      model: 'deepseek-flash',
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 12, output_tokens: 0 },
    },
  })
  if (tool && !requested && body.includes('DS-OK')) {
    requested = true
    emit({
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'tool_use', id: 'adw_probe_1', name: tool.name, input: {} },
    })
    emit({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{}' } })
    emit({ type: 'content_block_stop', index: 0 })
    emit({
      type: 'message_delta',
      delta: { stop_reason: 'tool_use', stop_sequence: null },
      usage: { output_tokens: 8 },
    })
    emit({ type: 'message_stop' })
    res.end()
    return
  }
  emit({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
  emit({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'DS-OK-local' } })
  emit({ type: 'content_block_stop', index: 0 })
  emit({
    type: 'message_delta',
    delta: { stop_reason: 'end_turn', stop_sequence: null },
    usage: { output_tokens: 5 },
  })
  emit({ type: 'message_stop' })
  res.end()
})
await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve))
const baseURL = 'http://127.0.0.1:' + mock.address().port
const patch = join(dir, 'local-provider.json')
writeFileSync(
  patch,
  JSON.stringify([
    { id: 'llm-deepseek', config: { baseURL, apiKeyEnv: 'ADW_LOCAL_TEST' } },
    {
      insert: [
        {
          id: 'adw-local-catalog',
          name: '@deepseek-ai/dsh-mcp-client',
          config: { ...connection, failOnStartupError: true },
        },
      ],
    },
  ]),
)
const cmd = dshCommand(
  executable,
  ['--profile', 'web', '--patch', patch, '--no-open', '--host', '127.0.0.1', '--port', '0'],
  process.execPath,
)
async function round(previous) {
  const host = spawn(cmd.file, cmd.args, {
    env: {
      ...childEnv(),
      ELECTRON_RUN_AS_NODE: '1',
      DSH_HOME: home,
      DEEPSEEK_BASE_URL: baseURL,
      ADW_LOCAL_TEST: 'fixture-only',
      DEEPSEEK_API_KEY: 'fixture-only',
      NO_PROXY: '127.0.0.1,localhost',
    },
    windowsHide: true,
    cwd: dir,
    stdio: 'pipe',
  })
  let ready
  const started = new Promise((resolve, reject) => {
    ready = resolve
    host.on('error', reject)
    host.on('exit', () => reject(Error('host stopped')))
  })
  for (const stream of [host.stdout, host.stderr])
    createInterface({ input: stream }).on('line', (line) => {
      const url = line.match(/http:\/\/127\.0\.0\.1:\d+\S*/)?.[0]
      if (url && line.includes('dsh web:')) ready(url)
      else if (
        /adw-deepseek|adw-desktop|TypeError|ERROR|integration-test|adw-local|mcp|stdio|unresolved|fail/i.test(
          line,
        ) &&
        !/token|authorization|passw|api.key|Bearer/i.test(line)
      )
        console.log('host:', line.replace(/http\S+/g, '<url>').slice(0, 220))
    })
  let browser
  let timer = setTimeout(() => {
    host.kill()
    process.exitCode = 1
  }, 65000)
  try {
    const url = await started
    browser = await chromium.launch({ channel: 'msedge', headless: true })
    const page = await browser.newPage({ viewport: { width: 1320, height: 840 } })
    page.on('pageerror', (e) =>
      console.log('page-error', e.message.replace(/http\S+/g, '<url>').slice(0, 120)),
    )
    page.on('response', (r) => {
      if (r.url().includes('adw-desktop-focus'))
        console.log('focus response', r.status(), new URL(r.url()).searchParams.has('ack'))
    })
    page.on('requestfailed', (r) => {
      if (r.url().includes('adw-desktop-focus')) console.log('focus failed', r.failure()?.errorText)
    })
    await page.goto(url)
    await page.waitForTimeout(3200)
    assert.match(await page.title(), /DeepSeek Harness/)
    const receipt = { provider: 'deepseek' }
    const job = {
      cwd,
      signal: globalThis.AbortSignal.timeout(45000),
      open: async () => {},
      log: console.log,
      progress: (d) => {
        Object.assign(receipt, d)
        console.log('event', Object.keys(d))
      },
      message: '只查询工作台 adw_list 的授权清单，核对后仅回复 DS-OK。',
      mode: 'analyze',
      timeout: 40000,
    }
    if (previous) {
      await runDeepSeekDesktop({ ...job, previous }, true, home)
      const answer = await runDeepSeekDesktop({ ...job, previous, message: '重启后续聊 DS-OK' }, false, home)
      assert.equal(answer, 'DS-OK-local')
      assert.equal(receipt.id, previous.id)
      assert.notEqual(receipt.turn, previous.turn)
      const history = await readDeepSeekHistory(cwd, receipt, home)
      const item = history.turns.find((t) => t.id === receipt.turn)
      console.log(
        '只读核对',
        history.turns.map((t) => ({
          same: t.id === receipt.turn,
          prompt: t.prompt.length,
          reply: t.reply.length,
          completed: t.completed,
        })),
      )
      assert.ok(history.turns.length>=4&&history.turns.every(t=>t.completed&&t.reply==='DS-OK-local'))
      assert.ok(history.turns.every(t=>t.prompt.length<64))
      assert.equal(item?.reply, answer)
      assert.ok(item.prompt.includes('重启后续聊'))
      assert.ok(item.completed)
      await assert.rejects(readDeepSeekHistory(dir, receipt, home), /归属|不属于|变化/)
      console.log('通过 客户端重启后在原会话再次发送')
      return receipt
    }
    let reply = ''
    try {
      reply = await runDeepSeekDesktop(job, false, home)
      console.log('reply matches', reply === 'DS-OK-local')
    } catch (e) {
      console.log('request', e.message.slice(0, 160))
    }
    await page.waitForTimeout(600)
    const text = await page.locator('body').innerText()
    console.log('evidence', {
      inSidebar: text.includes('工作台联调'),
      hasRequest: text.includes('DS-OK'),
      visible: !!receipt.visible,
      accepted: !!receipt.sent,
    })
    await page.screenshot({ path: join(dir, 'dsh-sandbox.png') })
    writeFileSync(
      join(dir, 'dsh-sandbox-evidence.json'),
      JSON.stringify({ receipt, cwd, visible: text.includes('工作台联调'), sent: text.includes('DS-OK') }),
    )
    assert.ok(receipt.visible && receipt.sent && text.includes('DS-OK-local') && text.includes('工作台联调'))
    await runDeepSeekDesktop({ ...job, previous: receipt }, true, home)
    const original = receipt.id
    const other = join(dir, '不同的项目')
    mkdirSync(other)
    await assert.rejects(
      () => runDeepSeekDesktop({ ...job, cwd: other, previous: { ...receipt } }, true, home),
      /不属于/,
    )
    assert.equal(receipt.id, original)
    if (reply === 'DS-OK-local') {
      const id = receipt.id
      const follow = await runDeepSeekDesktop(
        { ...job, previous: { ...receipt }, message: '第二轮 DS-OK' },
        false,
        home,
      )
      assert.equal(id, receipt.id)
      assert.equal(follow, 'DS-OK-local')
      console.log('通过 原会话续聊、异项目拒绝、打开及消息回传')
      let current,
        connections = 0,
        dropped = false,
        watch = false
      const replay = await runDeepSeekDesktop(
        {
          ...job,
          previous: { ...receipt },
          message: 'ADW-DROP-REPLY 只回复 DS-OK，无其他操作。',
          newSocket: () => {
            connections++
            current = new Socket()
            return current
          },
          progress: (patch) => {
            Object.assign(receipt, patch)
            if (patch.delivery === 'reconnecting') watch = true
            if (patch.sent && !dropped) {
              dropped = true
              current.destroy()
            }
          },
        },
        false,
        home,
      )
      assert.equal(replay, 'DS-OK-local')
      assert.equal(receipt.id, id)
      assert.ok(watch && dropped && connections === 2 && receipt.turn === receipt.deliveryId)
      assert.equal(interruptedTurns, 1)
      console.log('通过 · 实际扩展收件后断线，同一轮续接，模拟端仅收到一次请求')
    } else process.exitCode = 1
    return receipt
  } finally {
    globalThis.clearTimeout(timer)
    await browser?.close()
    if (host.exitCode === null) {
      const exited = new Promise((r) => host.once('exit', r))
      host.kill()
      await exited
    }
  }
}
try {
  const previous = await round()
  await round(previous)
  assert.ok(seenSkill, 'DeepSeek 未发现项目 Skill')
  assert.ok(seenMCP, 'DeepSeek 未发现可用的 MCP 工具')
  assert.ok(called, '模型未收到工作台返回的清单')
  console.log('通过 · 客户端执行 adw_list 并返回模拟模型')
} finally {
  mock.closeAllConnections()
  mock.close()
  await plugin('remove')
}
