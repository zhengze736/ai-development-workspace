import { product, appVersion } from '../src/shared/release'
import { openApp, profile } from './app'
import { join, resolve } from 'node:path'
import { mkdirSync, copyFileSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import assert from 'node:assert/strict'
const root = profile('verify')
const home = join(root, product)
mkdirSync(home)
copyFileSync('tests/fixture/legacy/v1.md', join(home, '从这里开始.md'))
copyFileSync('tests/fixture/legacy/navigation.md', join(home, '00 工作区导航.md'))
const directory = join(home, '06 示例项目', '历史资料')
mkdirSync(directory, { recursive: true })
writeFileSync(join(directory, '保留.md'), '原有工作记录')
const result: { checks: unknown[] } = { checks: [] }
for (let i = 0; i < 2; i++) {
  const { app, win, errors } = await openApp(root)
  try {
    const s = await win.evaluate(() => window.workspace.call('state'))
    assert.equal(s.version, appVersion)
    assert.ok(s.resources.length >= 12)
    assert.equal(await win.getByText(/创建示例项目/).count(), 0)
    assert.ok(readFileSync(join(home, '00 工作区导航.md'), 'utf8').includes('06 个人记忆'))
    assert.ok(!readFileSync(join(home, '从这里开始.md'), 'utf8').includes('练习项目'))
    assert.ok(existsSync(join(home, '06 个人记忆', '.obsidian', 'app.json')))
    assert.equal(readFileSync(join(directory, '保留.md'), 'utf8'), '原有工作记录')
    if (!i) {
      await win.evaluate(async () => {
        await window.workspace.call('memoryNote', {
          kind: 'shared',
          title: '工作记录',
          text: '三期港务',
          tags: '维护',
        })
        await window.workspace.call('memoryOptions', { limit: 3, autoRecall: true, autoGraph: true })
      })
    } else {
      assert.equal(s.intelligence.preferences.limit, 3)
      assert.ok(
        (await win.evaluate(() => window.workspace.call('memorySearch', { text: '三期港务' }))).hits.some(
          (h) => h.title === '工作记录',
        ),
      )
    }
    assert.deepEqual(errors, [])
    result.checks.push({
      round: i + 1,
      resources: s.resources.length,
      settings: true,
      contentPreserved: true,
      documentation: true,
      projectCount: s.projects.length,
    })
  } finally {
    await app.close()
  }
}
console.log(result)
writeFileSync(resolve('verification/migration-' + appVersion + '.json'), JSON.stringify(result, null, 2))
