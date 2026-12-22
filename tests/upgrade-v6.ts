import { openApp, profile } from './app'
import { writeFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import assert from 'node:assert/strict'
import { appVersion, product } from '../src/shared/release'
import { active, type Task } from '../src/shared/model'
import { Store } from '../src/desktop/store'
const dir = profile('verify')
const project = join(dir, '旧版工程')
const installerDirectoryExe = (version: string) =>
  resolve('delivery', version, 'win-unpacked', product + '.exe')
const previousVersion =
  process.env.ADW_PREVIOUS_VERSION ||
  ['0.11.1', '0.11.0', '0.10.0', '0.9.0', '0.8.0', '0.7.0', '0.6.0', '0.5.0'].find((v) =>
    existsSync(installerDirectoryExe(v)),
  ) ||
  '0.7.0'
assert.match(previousVersion, /^0\.(?:(?:[5-9]|10)\.0|11\.[01])$/)
const previous = installerDirectoryExe(previousVersion)
const current = process.env.ADW_EXE
const config = join(dir, 'state/workspace.sqlite')
mkdirSync(project)
writeFileSync(join(project, 'README.md'), '模拟历史工程，不连接账户。')
let ids: string[] = []
let before: Task | undefined
if (existsSync(previous)) {
  process.env.ADW_EXE = previous
  const old = await openApp(dir)
  try {
    const { win, button, nextChoice } = old
    const state = () => win.evaluate(() => window.workspace.call('state'))
    await win.locator('aside').getByRole('button', { name: 'AI 与设置' }).click()
    await nextChoice(resolve('tests/fixture/codex.js'))
    await button('指定路径').click()
    await button('使用并检测').click()
    await win.getByText('codex-cli SIMULATION', { exact: true }).waitFor()
    await win.locator('aside').getByRole('button', { name: '工作台', exact: true }).click()
    await nextChoice(project)
    await button('添加项目').first().click()
    await win.getByLabel(/，选择项目/).waitFor()
    const first = await state()
    assert.equal(first.version, previousVersion)
    ids = first.resources.map((x) => x.id)
    assert.equal(ids.length, previousVersion !== '0.5.0' ? 17 : 12)
    const pid = first.projects[0].id
    const tid = await win.evaluate(
      (projectId) =>
        window.workspace.call('start', {
          projectId,
          request: '你好',
          provider: 'codex',
          resourceIds: [],
          destination: 'desktop',
          autoOpenCodex: false,
          plain: true,
          mode: 'analyze',
          acceptance: [],
        }),
      pid,
    )
    const end = Date.now() + 30000
    do {
      await win.waitForTimeout(300)
      before = await win.evaluate((id) => window.workspace.call('task', id), tid)
    } while (active(before.status) && Date.now() < end)
    assert.equal(before.status, 'replied')
    await win.evaluate((id) => window.workspace.call('trashTask', id), tid)
    const grant = await win.evaluate(
      (projectId) =>
        window.workspace.call('setAccess', {
          projectId,
          role: 'frontend',
          resourceIds: ['frontend-0.5.0'],
          sources: [],
        }),
      pid,
    )
    assert.ok(grant.enabled)
  } finally {
    await old.app.close()
  }
} else {
  console.log('未找到历史程序，使用其他迁移测试校验。')
  process.exit(0)
}
if (current) process.env.ADW_EXE = current
else delete process.env.ADW_EXE
for (let i = 0; i < 2; i++) {
  const { app, win, errors } = await openApp(dir)
  try {
    const s = await win.evaluate(() => window.workspace.call('state'))
    assert.equal(s.version, appVersion)
    for (const f of ['00 工作区导航.md', '从这里开始.md'])
      assert.ok(readFileSync(join(s.home, f), 'utf8').includes('15 经验与规范'))
    assert.equal(s.resources.find((r) => r.name === '工作台资料服务')?.version, '1.1.0')
    assert.equal(s.resources.length, 17)
    assert.ok(ids.every((id) => s.resources.some((x) => x.id === id)))
    assert.equal(s.projects[0].path, project)
    assert.equal(s.tasks.length, i)
    assert.equal(s.trash.length, 1 - i)
    assert.deepEqual(s.alerts, [])
    if (!i) await win.evaluate((id) => window.workspace.call('restoreTask', id), before.id)
    assert.deepEqual(await win.evaluate((id) => window.workspace.call('task', id), before.id), before)
    const ready = await win.evaluate(
      (projectId) => window.workspace.call('accessProbe', { projectId, role: 'frontend' }),
      s.projects[0].id,
    )
    assert.match(ready, /9 个只读工具/)
    assert.deepEqual(errors, [])
  } finally {
    await app.close()
  }
}
const db = new Store(config, true)
assert.equal(db.db.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok')
db.close()
console.log(
  '通过 · 真实 v' +
    previousVersion +
    ' → ' +
    appVersion +
    ' → 重启，保留原有工作流、岗位授权、已删除任务、会话和项目。',
)
