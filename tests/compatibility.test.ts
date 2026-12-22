import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { ClientMonitor, installationId, checkKeys } from '../src/desktop/compatibility'
import { harnessEntry, supportsAgyStream } from '../src/desktop/client-routing'
import { initializeCodex, UnsupportedHello, supportedAcp } from '../src/desktop/protocol'
import { Store } from '../src/desktop/store'

test('更新前后按程序身份复查，同名替换、重复切回、应用重启不漏检，检查期间不重发', async () => {
  const db = new Store(':memory:')
  const path = join(mkdtempSync(join(tmpdir(), 'adw-upgrade-')), 'codex-mock.txt')
  writeFileSync(path, 'build 1')
  const queried: string[] = []
  const options = {
    idle: () => true,
    updated: () => {},
    check: async (k: string) => {
      queried.push(k)
      return true
    },
    fingerprint: (k: string) => (k === 'codex' ? installationId([path]) : k),
  }
  const monitor = new ClientMonitor(db, options)
  await monitor.refresh()
  assert.deepEqual(queried, [])
  writeFileSync(path, 'build 2 replacement')
  await Promise.all([monitor.refresh(), monitor.refresh(), monitor.refresh(['codex'], true)])
  assert.deepEqual(queried, ['codex'])
  writeFileSync(path, 'build 3 replacement at the same location')
  await new ClientMonitor(db, options).refresh()
  assert.deepEqual(queried, ['codex', 'codex'])
  assert.deepEqual(checkKeys('start', { provider: 'deepseek' }), ['deepseek'])
  assert.deepEqual(checkKeys('orcaList', {}), ['orca'])
  assert.deepEqual(checkKeys('state', undefined), [])
  assert.ok(!JSON.stringify(db.list('installation')).includes(path))
  db.close()
})
test('程序更新一半或任务忙时保留原验证记录并阻止新操作，更新后可再次检测', async () => {
  const db = new Store(':memory:')
  let stamp = 1,
    mutate = false,
    can = true
  const m = new ClientMonitor(db, {
    idle: () => can,
    updated: () => {},
    fingerprint: () => String(stamp),
    check: async () => {
      if (mutate) stamp++
      return true
    },
  })
  await m.refresh(['deepseek'])
  stamp++
  can = false
  await assert.rejects(m.refresh(['deepseek'], true), /切换/)
  can = true
  mutate = true
  await assert.rejects(m.refresh(['deepseek'], true), /未发送/)
  mutate = false
  assert.deepEqual(await m.refresh(['deepseek'], true), ['deepseek'])
  assert.deepEqual(await m.refresh(['deepseek'], true), [])
  db.close()
})
test('Codex 仅在可选初始化参数被拒时协商简化握手，拒绝处理不会触发第二次发送', async () => {
  const calls: object[] = []
  const result = await initializeCodex(async (params) => {
    calls.push(params)
    if (calls.length === 1) throw new UnsupportedHello()
  })
  assert.equal(result, 'standard')
  assert.equal(calls.length, 2)
  assert.ok('capabilities' in calls[0])
  assert.ok(!('capabilities' in calls[1]))
  let times = 0
  await assert.rejects(
    initializeCodex(async () => {
      times++
      throw Error('login failed')
    }),
    /login/,
  )
  assert.equal(times, 1)
})
test('DeepSeek 的 CLI 安装入口跟随应用移动，拒绝跨目录和命令注入', () => {
  const dir = mkdtempSync(join(tmpdir(), 'adw-harness-'))
  const exe = join(dir, 'DeepSeek Harness.exe')
  const bin = join(dir, 'resources/runtime/cli/bin')
  mkdirSync(bin, { recursive: true })
  const shim = join(bin, 'dsh.cmd')
  const original = harnessEntry(exe)
  writeFileSync(
    shim,
    '"%~dp0..\\..\\..\\..\\DeepSeek Harness.exe" --expose-internals "%~dp0..\\..\\..\\app.asar\\vNext\\host\\cli.mjs" %*',
  )
  assert.equal(harnessEntry(exe).path, join(dir, 'resources/app.asar/vNext/host/cli.mjs'))
  writeFileSync(
    shim,
    '"%~dp0..\\..\\..\\..\\DeepSeek Harness.exe" "%~dp0..\\..\\..\\app.asar\\..\\escape.js" %*',
  )
  assert.deepEqual(harnessEntry(exe), original)
  writeFileSync(shim, '"%~dp0remote.exe" "%~dp0cli.js" %* & other')
  assert.deepEqual(harnessEntry(exe), original)
})
test('反重力按能力协商，旧通道不可恢复时停止，安全参数缺失不切换权限', () => {
  const full = '--input-format stream-json --output-format stream-json --mode --sandbox --log-file --model'
  assert.equal(supportsAgyStream(full), true)
  assert.equal(supportsAgyStream(full.replace('--sandbox', '')), false)
  assert.equal(supportsAgyStream(''), undefined)
  assert.equal(
    supportedAcp({ protocolVersion: 1, agentCapabilities: { loadSession: true } }, true).restore,
    true,
  )
  assert.throws(() => supportedAcp({ protocolVersion: 1 }, true), /恢复会话/)
  assert.throws(() => supportedAcp({ protocolVersion: 2 }), /未提交/)
})
