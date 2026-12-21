// Opt-in single synthetic example. No registered project, source or private note is loaded.
import { resolve, join } from 'node:path'
import { mkdtempSync } from 'node:fs'
import assert from 'node:assert/strict'
import { ensure } from '../src/desktop/files'
import { Store } from '../src/desktop/store'
import { Library } from '../src/desktop/library'
import { Projects } from '../src/desktop/projects'
import { Runner } from '../src/desktop/runner'
import { detectEngine, execute, type Execute } from '../src/desktop/processes'
import { Organizer } from '../src/desktop/organizer'
const provider = process.env.ADW_ORGANIZE_LIVE
if (provider !== 'codex' && provider !== 'deepseek') throw Error('需指定独立的客户端。')
const root = mkdtempSync(join(ensure(resolve('verification')), 'adw-collect-'))
const db = new Store(join(root, 'workspace.sqlite'))
try {
  const lib = new Library(db, join(root, '资料'), resolve('resources'))
  const engine = await detectEngine()
  const runner = new Runner(
    db,
    lib,
    new Projects(db, lib),
    engine,
    () => {},
    async () => {
      throw Error()
    },
    execute,
    { isolated: true, home: root, appData: root, source: root },
  )
  const run: Execute = async (spec) => {
    assert.ok(spec.args.includes('read-only') && spec.input?.includes('分页'))
    const result = await execute(spec)
    const flags = {
      timeout: result.timeout,
      code: result.code,
      unknownFlag: /unexpected|unknown option|invalid.*feature/i.test(result.err),
      login: /auth|login/i.test(result.err),
      limit: /quota|rate limit|429/i.test(result.err),
      network: /connect|network|websocket/i.test(result.err),
      events: result.out.split('\n').filter(Boolean).length,
    }
    console.log(flags)
    return result
  }
  const service = new Organizer(runner, () => {}, run)
  const draft = await service.analyze({
    provider,
    role: 'frontend',
    requestId: 'synthetic-01',
    text: '模拟的设备表格规范。分页选择必须使用设备唯一编号，禁止使用行序号。切换区域时清空已选行。验收要求是翻页后选择保留，切换区域后没有选中项。',
  })
  assert.ok(/分页|翻页/.test(draft.content + draft.criteria))
  assert.ok(/区域/.test(draft.content + draft.criteria))
  assert.ok(draft.tags.length > 0)
  console.log(
    provider,
    '真实模型通过模拟业务资料整理。',
    draft.category,
    draft.role,
    '建议长度',
    draft.content.length,
    '条件长度',
    draft.criteria.length,
  )
} finally {
  db.close()
}
