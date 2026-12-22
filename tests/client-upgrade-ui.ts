import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { openApp, profile } from './app'
import { Store } from '../src/desktop/store'
import { detectProject } from '../src/desktop/projects'
import { active } from '../src/shared/model'
const root = profile('verify'),
  folder = join(root, '工程'),
  cli = join(root, 'codex.js')
console.log('Simulated client replacement with real IPC', root)
process.env.ADW_TEST_CLIENT_MONITOR = '1'
mkdirSync(folder)
mkdirSync(join(root, 'state'))
writeFileSync(join(root, 'package.json'), '{"type":"module"}')
const source = readFileSync(resolve('tests/fixture/codex.js'), 'utf8')
function version(label: string, mode: 'first' | 'standard' | 'noLogin' = 'first') {
  let body = source.replace('codex-cli SIMULATION', 'codex-cli ' + label)
  if (mode === 'standard')
    body = body.replace(
      "if (method === 'initialize') respond({})",
      "if (method === 'initialize' && p.capabilities) send({id,error:{code:-32602,message:'Unsupported parameter'}})\n    else if (method === 'initialize') respond({})",
    )
  if (mode === 'noLogin')
    body = body.replace(
      "console.log('Logged in test fixture')",
      "(console.log('not logged in'),process.exitCode=1)",
    )
  writeFileSync(cli, body)
}
version('new1')
const prev = new Store(join(root, 'state/workspace.sqlite'))
const p = detectProject(folder)
prev.set('setting', 'codex', cli)
prev.set('project', p.id, p)
prev.set('installation', 'codex', { key: 'codex', signature: 'old1', at: 1 })
prev.close()
const { app, win, errors } = await openApp(root, false, true)
const state = () => win.evaluate(() => window.workspace.call('state'))
const report = () => win.evaluate(() => window.workspace.call('healthList'))
async function untilVersion(v: string) {
  for (let n = 0; n < 220; n++) {
    const row = (await report()).find((x) => x.key === 'codex')
    if (row?.version === 'codex-cli ' + v) return row
    await win.waitForTimeout(250)
  }
  throw Error('Client update not detected')
}
const send = () =>
  win.evaluate(
    async (id) =>
      window.workspace.call('start', {
        projectId: id,
        mode: 'analyze',
        plain: true,
        provider: 'codex',
        destination: 'desktop',
        autoOpenCodex: false,
        request: '你好',
        acceptance: [],
        resourceIds: [],
      }),
    p.id,
  )
const waitTask = async (id: string) => {
  for (let n = 0; n < 80; n++) {
    const t = await win.evaluate((id) => window.workspace.call('task', id), id)
    if (!active(t.status)) return t
    await win.waitForTimeout(250)
  }
  throw Error('Expected one reply')
}
try {
  assert.match((await untilVersion('new1')).title, /登录/)
  version('new2', 'standard')
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].emit('focus')
  })
  const row = await untilVersion('new2')
  assert.equal(row.previous, 'codex-cli new1')
  assert.ok(!row.title.includes('仅确认'))
  const a = await waitTask(await send())
  assert.equal(a.status, 'replied')
  assert.equal(a.attempts.length, 1)
  assert.equal((await state()).tasks.length, 1)
  version('invalid-login', 'noLogin')
  await assert.rejects(send(), /登录|未发送|未稳定|不可用/)
  assert.equal((await state()).tasks.length, 1)
  version('new4', 'standard')
  const b = await waitTask(await send())
  assert.equal(b.status, 'replied')
  assert.equal((await state()).engine.version, 'codex-cli new4')
  assert.equal((await state()).tasks.length, 2)
  const sessions = readdirSync(root).filter((p) => /^fixture-[a-z0-9-]+\.json$/.test(p))
  assert.equal(sessions.length, 2)
  for (const file of sessions)
    assert.equal(JSON.parse(readFileSync(join(root, file), 'utf8')).turns.length, 1)
  assert.deepEqual(errors, [])
  console.log(
    'PASS simulated upgrade across startup, focus and send. Unsupported optional fields negotiated; lost login blocked; 2 requested, 2 sessions, exactly 2 turns.',
  )
} finally {
  await app.close()
}
