import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const page = readFileSync(new URL('./index.html', import.meta.url), 'utf8')
test('示例标识保留', () => assert.match(page, /示例数据/))
test('四个设备编号完整且唯一', () => {
  for (const code of ['CR-01', 'CR-02', 'RTG-05', 'TR-07']) assert.equal(page.split(code).length, 2)
})
