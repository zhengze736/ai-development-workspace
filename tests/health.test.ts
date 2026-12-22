import assert from 'node:assert/strict'
import test from 'node:test'
import { HealthReport } from '../src/desktop/health'
import { Store } from '../src/desktop/store'
import { clientBadge, healthNames } from '../src/shared/health'
import { OrcaBridge } from '../src/desktop/orca'
const db = () => new Store(':memory:')
test('单次连接自检失败不影响其他工具，过期结果、版本变化和并发恢复不会冒充模型验证', async () => {
  const store = db()
  let v = '1.0'
  let attempts = 0
  let open = 0
  const report = new HealthReport(store, async (key, repair) => {
    attempts++
    if (repair) open++
    if (key === 'memory') throw Error('raw sensitive content')
    return { level: 'ok', version: v, title: '通道可用', detail: '检测通过' }
  })
  const a = await report.scan({ key: 'all' })
  assert.equal(a.length, Object.keys(healthNames).length)
  assert.equal(a.find((x) => x.key === 'memory')?.level, 'offline')
  assert.ok(!JSON.stringify(a).includes('raw sensitive'))
  assert.equal(open, 0)
  await assert.rejects(report.scan({ key: 'all', repair: true }), /单个/)
  const count = attempts
  v = '2.0'
  const read = () => report.scan({ key: 'deepseek', repair: true })
  const [b] = await Promise.all([read(), read()])
  assert.equal(open, 1)
  assert.equal(attempts, count + 1)
  assert.equal(b.find((x) => x.key === 'deepseek')?.previous, '1.0')
  const connection = { version: v, path: 'app', models: [], ready: true, info: '', verifiedAt: 100 }
  assert.equal(clientBadge('deepseek', connection, true, 101), '已检测')
  assert.equal(clientBadge('deepseek', { ...connection, desktopConnectedAt: 100 }, true, 101), '扩展已连接')
  assert.equal(clientBadge('deepseek', { ...connection, desktopConnectedAt: 100 }, true, 200000), '待复检')
  assert.equal(
    clientBadge('deepseek', { ...connection, desktopAt: 100, desktopIssue: 'error' }, true, 101),
    '桌面需重连',
  )
  assert.equal(clientBadge('antigravity', connection, true, 102), '桌面草稿')
  store.close()
})
test('Orca 连接自检只查状态，未运行也不自动打开，不会覆盖活跃的项目清单', async () => {
  let launched = 0
  const commands: string[] = []
  const o = new OrcaBridge(
    'orca.exe',
    async (s) => {
      commands.push(s.args.join(' '))
      return {
        out: JSON.stringify({ ok: true, result: { app: { running: false, version: '1.3.0' } } }),
        err: '',
        code: 0,
        timeout: false,
      }
    },
    async () => {
      launched++
    },
  )
  assert.equal((await o.inspect()).level, 'offline')
  assert.deepEqual(commands, ['status --environment local --json'])
  assert.equal(launched, 0)
})
