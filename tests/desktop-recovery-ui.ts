import { strict as assert } from 'node:assert'
import { randomUUID, randomBytes, createHmac } from 'node:crypto'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { openApp, profile, noOverflow } from './app'
import { Store } from '../src/desktop/store'
import { defaults } from '../src/shared/workspace'
import { active, type Task } from '../src/shared/model'
const dir = profile('verify')
console.log('Desktop recovery · isolated named pipe and simulated DeepSeek', dir)
const folder = (name: string) => {
  const path = join(dir, name)
  mkdirSync(path, { recursive: true })
  return path
}
const desktop = folder('dsh/profiles/desktop'),
  link = folder('dsh/adw-desktop')
const project = folder('隔离 UI 工程')
const dsh = join(dir, 'dsh.js')
writeFileSync(dsh, "console.log('DeepSeek SIMULATION')")
writeFileSync(
  join(desktop, 'package.json'),
  JSON.stringify({
    dsh: { profile: { bundles: ['adw-deepseek-desktop'] } },
    dependencies: { 'adw-deepseek-desktop': 'link:fixture' },
  }),
)
const original = '初始化一下 UI 工程（模拟需求，不改业务目录）'
const database = join(folder('state'), 'workspace.sqlite')
const store = new Store(database)
store.set('setting', 'options', {
  ...defaults,
  provider: 'deepseek',
  role: 'ui',
  destination: 'desktop',
  deepseek: dsh,
})
store.close()
const key = randomUUID(),
  secret = randomBytes(32).toString('hex')
const connection = (id: string) =>
  writeFileSync(join(link, 'connection.json'), JSON.stringify({ id, secret, version: 1 }))
const sign = (payload: string) => createHmac('sha256', secret).update(payload).digest('hex')
const sid = 'session-' + randomUUID()
let requests = 0,
  mode: 'bad' | 'ok' | 'disconnect' = 'bad',
  connected = 0
const mock = createServer((s) => {
  connected++
  const challenge = randomUUID()
  s.on('error', () => s.destroy())
  const write = (v: unknown) => s.write(JSON.stringify(v) + '\n')
  write({ challenge, proof: mode === 'bad' ? '0'.repeat(64) : sign('dsh:' + challenge) })
  let buf = ''
  s.setEncoding('utf8')
  s.on('data', (chunk) => {
    buf += chunk
    if (!buf.includes('\n')) return
    const packet = JSON.parse(buf.split('\n')[0])
    assert.equal(packet.signature, sign('adw:' + challenge + ':' + packet.payload))
    const data = JSON.parse(packet.payload)
    if (data.action === 'open') {
      write({ type: 'session', id: sid, workspace: 'test' })
      write({ type: 'visible' })
      write({ type: 'done' })
      s.end()
      return
    }
    ++requests
    assert.equal(data.cwd, project)
    assert.equal(data.message.split(original).length - 1, 1)
    write({ type: 'session', id: sid, workspace: 'test' })
    write({ type: 'visible' })
    write({ type: 'sent', turn: randomUUID() })
    if (mode !== 'disconnect') {
      write({ type: 'answer', reply: '隔离测试已接收，请核对界面。ADW_BLOCKED' })
      write({ type: 'done' })
    }
    s.end()
  })
})
mock.listen('\\\\.\\pipe\\adw-dsh-' + key)
await once(mock, 'listening')
connection(key)
const { app, win, button, nextChoice, screenshot, checkA11y, resize, errors } = await openApp(dir, true)
const callState = () => win.evaluate(() => window.workspace.call('state'))
const read = (id: string) => win.evaluate((k) => window.workspace.call('task', k), id)
async function finish(id: string, n: number) {
  for (let i = 0; i < 140; i++) {
    const result = await read(id)
    if (!active(result.status) && result.attempts.length === n) return result
    await win.waitForTimeout(230)
  }
  throw Error('test did not finish')
}
const access = async (name: string) => {
  await win.waitForTimeout(450)
  await noOverflow(win)
  assert.deepEqual(await checkA11y(name), [])
  await screenshot(name)
}
try {
  await app.evaluate(
    ({ shell }, home) => {
      process.env.DSH_HOME = home
      shell.openExternal = async (url) => {
        if (url !== 'dsh://open') throw Error('unexpected URI')
      }
    },
    join(dir, 'dsh'),
  )
  await nextChoice(project)
  const p = await win.evaluate(async () =>
    window.workspace.call('project', await window.workspace.call('choose', { kind: 'dir' })),
  )
  for (let i = 0; i < 30 && !(await callState()).engine.node; i++) await win.waitForTimeout(300)
  const available = await win.evaluate(() => window.workspace.call('detectProvider', 'deepseek'))
  assert.equal(available.ready, true, available.info)
  const develop = async () =>
    win.evaluate((data) => window.workspace.call('start', data), {
      projectId: p.id,
      provider: 'deepseek' as const,
      role: 'ui' as const,
      request: original,
      mode: 'develop' as const,
      resourceIds: [],
      acceptance: ['核对初始化结果'],
      destination: 'desktop' as const,
    })
  const show = async (id: string) => {
    await win.locator('aside').getByRole('button', { name: '全部任务', exact: true }).click()
    await win.locator('.task-row').first().click()
    await win.getByRole('heading', { name: original, exact: true }).first().waitFor()
    assert.equal((await callState()).tasks[0].id, id)
  }
  const id = await develop()
  const failed = await finish(id, 1)
  assert.equal(failed.status, 'failed')
  assert.equal(failed.attempts[0].conversation?.delivery, 'not-sent')
  assert.equal(requests, 0)
  await show(id)
  await button('重新发送').waitFor()
  assert.equal(await win.getByText(/正在连接应用/).count(), 0)
  await access('retry-before')
  await resize(984, 710)
  await access('retry-compact')
  mode = 'ok'
  await button('重新连接').click()
  await win
    .getByText(/桌面扩展已连接/)
    .first()
    .waitFor()
  assert.equal(requests, 0)
  await button('重新发送').click()
  await win.getByRole('dialog').getByText(original, { exact: true }).waitFor()
  await win.getByRole('dialog').getByRole('button', { name: '确认重新发送' }).click()
  const success = await finish(id, 2)
  assert.equal(success.attempts[1].retriedFrom, 1)
  assert.equal(success.attempts[1].prompt, original)
  assert.equal(success.attempts[1].conversation?.verified, true)
  assert.equal(requests, 1)
  await assert.rejects(
    win.evaluate((x) => window.workspace.call('retryTask', { id: x, seq: 1 }), id),
    /重新发送|刷新记录/,
  )
  assert.equal(requests, 1)
  await access('retry-success')
  mode = 'disconnect'
  const other = await develop()
  const uncertain = await finish(other, 1)
  await show(other)
  assert.equal(uncertain.status, 'failed')
  assert.equal(uncertain.attempts[0].conversation?.sent, true)
  await button('打开原对话').waitFor()
  assert.equal(await button('重新发送').count(), 0)
  await assert.rejects(
    win.evaluate((x) => window.workspace.call('retryTask', { id: x, seq: 1, confirmedUnsent: true }), other),
  )
  await button('打开原对话').click()
  await win.getByText('已请求打开原对话，没有重新发送需求。', { exact: true }).waitFor()
  assert.equal(requests, 2)
  await access('after-send')
  // Restore the shape of an older interrupted attempt. No user records are involved.
  const prior: Task = {
    ...failed,
    id: randomUUID(),
    dir: folder('旧记录'),
    title: '旧版未确认投递',
    created: Date.now(),
    updated: Date.now(),
  }
  prior.attempts[0].conversation = { provider: 'deepseek', opened: true }
  prior.attempts[0].reason = 'DeepSeek 扩展连接提前结束，请先核对原会话。'
  const fixture = new Store(database)
  fixture.saveTask(prior)
  fixture.close()
  await assert.rejects(
    win.evaluate((x) => window.workspace.call('retryTask', { id: x, seq: 1 }), prior.id),
    /先确认/,
  )
  await win.reload()
  await win.locator('aside').getByRole('button', { name: '全部任务', exact: true }).click()
  await win.getByText(prior.title, { exact: true }).first().click()
  await button('重新发送').click()
  await win
    .getByRole('dialog')
    .getByText(/发送结果不确定/)
    .waitFor()
  await access('legacy-confirm')
  await win.getByRole('dialog').getByRole('button', { name: '取消' }).click()
  assert.equal(requests, 2)
  mode = 'ok'
  connection(randomUUID())
  await button('重新发送').click()
  await win.getByRole('dialog').getByRole('button', { name: '确认未执行并重发' }).click()
  await win
    .getByText(/正在重连桌面扩展/)
    .first()
    .waitFor()
  await access('cold-start')
  connection(key)
  const last = await finish(prior.id, 2)
  assert.equal(last.attempts.at(-1)?.conversation?.verified, true)
  assert.equal(requests, 3)
  assert.equal(errors.length, 0)
  console.log(
    'PASS before submission, health-only handshake, same task retry, one write, rejected stale UI, missing old receipt, connection recovered and no duplicate send',
    requests,
    'tasks dispatched;',
    connected,
    'connections',
  )
} finally {
  mock.close()
  for (const row of (await callState()).tasks)
    if (active(row.status)) await win.evaluate((id) => window.workspace.call('pause', id), row.id)
  await app.close()
}
