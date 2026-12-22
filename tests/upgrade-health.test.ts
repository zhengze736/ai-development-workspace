import test from 'node:test'
import assert from 'node:assert/strict'
import { Store } from '../src/desktop/store'
import { registrationScript, parseRecord, noteLaunch, installRecord } from '../src/desktop/upgrade'
test('版本核验只接受指定应用和数字版本，开发环境不写安装登记', async () => {
  assert.equal(parseRecord('0.6.0|True|False', '0.12.0').state, 'different')
  assert.equal(parseRecord('0.12.0|False|True', '0.12.0').state, 'current')
  assert.equal(parseRecord('multiple').state, 'multiple')
  assert.equal(parseRecord('x').state, 'unavailable')
  const cmd = registrationScript('C:/A B/项目/test.exe', '0.12.0')
  assert.doesNotMatch(cmd, /Set-ItemProperty|RunAs|test\.exe/i)
  assert.match(cmd, /UninstallString/)
  assert.throws(() => registrationScript('x', '0.12.0', "0.6.0'"), /核实/)
  await assert.rejects(installRecord(false, { approved: true, observed: '0.1.0' }), /安装版/)
})
test('中断安装保留预期版本，重新进入旧程序不会误报成功', () => {
  const db = new Store(':memory:')
  assert.equal(noteLaunch(db, '0.11.1').result, 'fresh')
  db.set('setting', 'expectedVersion', '0.12.0')
  assert.equal(noteLaunch(db, '0.11.1').result, 'incomplete')
  assert.equal(noteLaunch(db, '0.11.1').expected, '0.12.0')
  assert.equal(noteLaunch(db, '0.12.0').result, 'upgraded')
  assert.equal(noteLaunch(db, '0.12.0').from, '0.11.1')
  db.close()
})
