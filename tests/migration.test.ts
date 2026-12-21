import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { join, resolve } from 'node:path'
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { Library } from '../src/desktop/library'
import { Store } from '../src/desktop/store'
import { ensure } from '../src/desktop/files'
for (const version of ['v1', 'v2', 'edited'] as const)
  test('导航文件迁移 ' + version, async () => {
    const root = mkdtempSync(join(ensure(resolve('verification')), 'nav-' + version + '-'))
    const db = new Store(':memory:')
    const lib = new Library(db, root, resolve('resources'))
    const guide = join(root, '从这里开始.md'),
      navigation = join(root, '00 工作区导航.md')
    const content =
      readFileSync('tests/fixture/legacy/' + (version === 'v2' ? 'v2' : 'v1') + '.md', 'utf8') +
      (version === 'edited' ? '\n个人补充' : '')
    const nav =
      readFileSync('tests/fixture/legacy/navigation.md', 'utf8') + (version === 'edited' ? '\n个人补充' : '')
    writeFileSync(guide, content)
    writeFileSync(navigation, nav)
    await lib.init()
    assert.deepEqual(lib.alerts, [])
    if (version === 'edited') {
      assert.equal(readFileSync(guide, 'utf8'), content)
      assert.equal(readFileSync(navigation, 'utf8'), nav)
    } else
      for (const path of [guide, navigation]) {
        const text = readFileSync(path, 'utf8')
        assert.match(text, /06 个人记忆/)
        assert.doesNotMatch(text, /练习项目|06 示例项目/)
      }
    assert.equal(existsSync(join(root, '06 示例项目')), false)
    db.close()
  })
