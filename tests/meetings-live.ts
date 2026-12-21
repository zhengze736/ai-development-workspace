import { openApp, profile } from './app'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { active } from '../src/shared/model'
import type { Provider } from '../src/shared/workspace'
if (process.env.ADW_MEET_LIVE !== '1') throw Error('仅在允许消耗已登录客户端的额度时设置 ADW_MEET_LIVE=1。')
const home = profile('verify'),
  p = join(home, '通道联调')
console.log('真实成员测试', home)
mkdirSync(p)
writeFileSync(join(p, 'README.md'), 'Synthetic chat only')
const { app, win, nextChoice, errors, screenshot } = await openApp(home)
try {
  await nextChoice(p)
  const project = await win.evaluate(async () =>
    window.workspace.call('project', await window.workspace.call('choose', { kind: 'dir' })),
  )
  const check = () => win.evaluate((id) => window.workspace.call('roomSetup', id), project.id)
  for (const m of ['deepseek', 'antigravity'] as const) {
    const c = await win.evaluate((x) => window.workspace.call('detectProvider', x), m)
    console.log('detect', m, c.version, c.ready)
    if (!c.ready) continue
    const v = await win.evaluate((x) => window.workspace.call('probe', x), m)
    console.log('probe', m, !!v.verifiedAt, v.error?.slice(0, 95))
  }
  const providers = (await check()).members.filter((c) => c.reply && c.id !== 'local').map((c) => c.id)
  assert(providers.includes('codex'))
  const ask = async (targets: Provider[], text: string, old?: string, target?: Provider) =>
    win.evaluate(
      ({ targets, text, old, target, pid, selected }) =>
        window.workspace.call('roomSend', {
          projectId: pid,
          nonce: crypto.randomUUID(),
          id: old,
          selected,
          target,
          text,
          budget: 6,
          minutes: 6,
          recipients: targets.map((provider) => ({ provider, role: 'qa', context: '', materialIds: [] })),
        }),
      { targets, text, old, target, pid: project.id, selected: providers },
    )
  const id = await ask(
    providers,
    '仅用一句中文说明为什么不能把已发送当成已验收。只回答文字，不操作任何文件、工具或外部应用。',
  )
  console.log('meeting', providers)
  const wait = async () => {
    for (let k = 0; k < 260; k++) {
      const t = await win.evaluate((k) => window.workspace.call('task', k), id)
      if (!active(t.status)) return t
      await win.waitForTimeout(1600)
    }
    throw Error('超时')
  }
  const first = await wait()
  console.log(
    'reply',
    first.room?.rounds[0].calls.map((c) => [
      c.provider,
      c.state,
      c.arrival,
      c.text.length,
      c.inputTokens,
      c.error?.slice(0, 150),
    ]),
  )
  assert.ok(first.room)
  assert.ok(first.room.rounds[0].calls.some((c) => c.state === 'done'))
  const one =
    first.room.rounds[0].calls.find((c) => c.state === 'done' && c.provider !== 'codex') ||
    first.room.rounds[0].calls.find((c) => c.state === 'done')!
  await ask([one.provider], '请只回复“本轮已收到”，不调用工具。', id, one.provider)
  const next = await wait()
  assert.equal(next.room?.rounds[1].calls.length, 1)
  assert.equal(next.room?.rounds[1].calls[0].provider, one.provider)
  assert.equal(next.room?.rounds[1].calls[0].state, 'done')
  const usage = (await check()).usages
  for (const c of usage)
    assert.equal(c.requests, Number(providers.includes(c.id)) + Number(one.provider === c.id))
  await win.locator('aside').getByRole('button', { name: '全部任务', exact: true }).click()
  await win.locator('.task-row').first().click()
  await win.locator('.co-answer').first().waitFor({ timeout: 18000 })
  await win.waitForTimeout(640)
  await screenshot('meet')
  console.log(
    'direct verified',
    one.provider,
    usage.map((x) => [x.id, x.requests, x.reported]),
  )
  assert.deepEqual(errors, [])
} finally {
  await app.close()
}
