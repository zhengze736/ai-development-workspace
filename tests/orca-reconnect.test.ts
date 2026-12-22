import assert from 'node:assert/strict'
import test from 'node:test'
import { OrcaBridge } from '../src/desktop/orca'
import type { Execute } from '../src/desktop/processes'
import type { OrcaView } from '../src/shared/orca'
import { orcaCache } from '../src/renderer/orca-cache'
function setup(
  states: ('stopped' | 'running' | 'restarting' | 'denied' | 'malformed' | 'timeout' | 'unavailable')[],
) {
  const budgets: number[] = []
  const commands: string[] = []
  let launches = 0
  const run: Execute = async ({ args, timeout }) => {
    const [command] = args
    commands.push(command)
    assert.deepEqual(args.slice(-3), ['--environment', 'local', '--json'])
    const response = (result: unknown) => ({
      out: JSON.stringify({ ok: true, result }),
      code: 0,
      err: '',
      timeout: false,
    })
    if (command === 'status') {
      const state = states.length > 1 ? states.shift() : states[0]
      budgets.push(timeout || 0)
      if (state === 'timeout') return { code: null, timeout: true, err: '', out: '' }
      if (state === 'unavailable') return { code: 1, timeout: false, err: 'runtime_unavailable', out: '' }
      if (state === 'denied')
        return {
          out: JSON.stringify({ ok: false, error: { code: 'runtime_access_denied' } }),
          code: 1,
          timeout: false,
          err: '',
        }
      if (state === 'malformed') return response({ app: {} })
      return response({ app: { running: state === 'running', restarting: state === 'restarting' } })
    }
    if (command === 'repo') return response({ repos: [] })
    if (command === 'worktree') return response({ worktrees: [] })
    if (command === 'orchestration') return response({ runs: [] })
    throw Error('不允许其余命令')
  }
  const bridge = new OrcaBridge('local-only', run, async (file) => {
    assert.equal(file, 'local-only')
    launches++
  })
  return { bridge, commands, budgets, launches: () => launches }
}
test('打开 Orca 功能时仅在确认未运行后启动一次，反复进入复用本机清单', async () => {
  const x = setup(['stopped', 'restarting', 'running'])
  const api = () => x.bridge.workspaces({ connect: true })
  const [a, b] = await Promise.all([api(), api()])
  assert.equal(a.at, b.at)
  assert.equal(x.launches(), 1)
  assert.deepEqual(x.commands, ['status', 'status', 'status', 'repo', 'worktree'])
  const next = await x.bridge.tasks(a.at)
  const count = x.commands.length
  const c = await api()
  assert.deepEqual(c, next)
  await x.bridge.tasks(c.at)
  assert.equal(x.commands.length, count)
  const fresh = await x.bridge.workspaces({ connect: true, force: true })
  assert.notEqual(fresh.at, a.at)
  assert.equal(x.launches(), 1)
  await assert.rejects(x.bridge.tasks(a.at), /刷新/)
})
test('没有安装、访问被拒或状态异常时不启动 Orca，不配对远端', async () => {
  for (const state of ['denied', 'malformed'] as const) {
    const x = setup([state])
    await assert.rejects(x.bridge.workspaces({ connect: true }), /权限|状态/)
    assert.equal(x.launches(), 0)
    assert.equal(x.commands.length, 1)
  }
  const x = setup(['stopped'])
  await assert.rejects(x.bridge.list(), /先打开/)
  assert.equal(x.launches(), 0)
  await assert.rejects(new OrcaBridge('').workspaces({ connect: true }), /未找到/)
  const restart = setup(['restarting', 'running'])
  await restart.bridge.workspaces({ connect: true })
  assert.equal(restart.launches(), 0)
})
test('首次探测连续超时后可自动恢复，只在确认未运行时启动一次，等待中不重复启动', async () => {
  const x = setup(['timeout', 'timeout', 'stopped', 'unavailable', 'running'])
  const first = x.bridge.workspaces({ connect: true })
  assert.equal(first, x.bridge.workspaces({ connect: true, force: true }))
  await first
  assert.deepEqual(x.budgets.slice(0, 3), [6000, 9000, 13000])
  assert.equal(x.launches(), 1)
  assert.deepEqual(x.commands, ['status', 'status', 'status', 'status', 'status', 'repo', 'worktree'])
})
test('持续超时限次退出，拒绝连接立即停止，手动重试不会重复启动运行中的客户端', async () => {
  const x = setup(['timeout', 'unavailable', 'timeout', 'denied', 'running'])
  const connect = () => x.bridge.workspaces({ connect: true, force: true })
  await assert.rejects(connect(), /确认 Orca 状态/)
  assert.equal(x.commands.length, 3)
  await assert.rejects(connect(), /权限/)
  assert.equal(x.commands.length, 4)
  await connect()
  assert.equal(x.launches(), 0)
  assert.deepEqual(x.commands.slice(4), ['status', 'repo', 'worktree'])
})
test('切页时不会重读或丢失正在读取的结果，刷新断线保留上次清单，重连后恢复', async () => {
  let n = 0,
    network = true,
    now = 1_000_000
  const view = (at: number): OrcaView => ({ at, projects: [], trees: [], tasks: [], notices: [], runs: 0 })
  const cache = orcaCache(
    async (mode) => {
      n++
      if (!network) throw Error('受控断线')
      if (n === 3) assert.equal(mode, 'refresh')
      return view(n)
    },
    async (at) => ({ ...view(at), runs: 1 }),
    () => now,
  )
  const unwatch = cache.subscribe(() => {})
  const first = cache.refresh()
  unwatch()
  await Promise.all([first, cache.refresh()])
  assert.equal(n, 1)
  assert.equal(cache.snapshot().data?.runs, 1)
  now += 60000
  await cache.refresh()
  assert.equal(n, 1)
  network = false
  now += 40000
  const loading = cache.refresh()
  assert.equal(cache.snapshot().data?.at, 1)
  await loading
  assert.equal(cache.snapshot().error, '受控断线')
  assert.equal(cache.snapshot().data?.runs, 1)
  await cache.refresh()
  assert.equal(n, 2)
  network = true
  await cache.refresh(true)
  assert.equal(n, 3)
  assert.equal(cache.snapshot().data?.at, 3)
  assert.equal(cache.snapshot().error, undefined)
})
