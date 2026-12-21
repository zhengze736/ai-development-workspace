import { resolve, join } from 'node:path'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { Store } from '../src/desktop/store'
import { Projects, getScripts } from '../src/desktop/projects'
import { Runner } from '../src/desktop/runner'
import { Library } from '../src/desktop/library'
import { detectEngine } from '../src/desktop/processes'
import { ensure } from '../src/desktop/files'
import { primaryId } from '../src/shared/model'
const root = mkdtempSync(join(ensure(resolve('verification')), 'v2-project-'))
console.log(root)
const db = new Store(join(root, 'test.sqlite'))
const lib = new Library(db, join(root, '资料'), resolve('resources'))
await lib.init()
assert.deepEqual(lib.alerts, [])
const engine = await detectEngine(resolve('tests/fixture/codex.js'))
const runner = new Runner(
  db,
  lib,
  new Projects(db, lib),
  engine,
  () => {},
  async () => {
    throw Error('unexpected')
  },
)
const browser = await chromium.launch({ channel: 'msedge', headless: true })
const report = []
try {
  for (const type of ['react', 'vue'] as const) {
    const project = runner.factory.create({ parent: root, name: type + ' 前端项目', type })
    console.log(type, await runner.factory.install(project.id, engine.node))
    const build = getScripts(project).find((x) => x.name === 'build')!
    const id = runner.start({
      projectId: project.id,
      request: '模拟开发步骤，使用真正的 TypeScript 构建和网页验证',
      acceptance: ['生产构建成功'],
      resourceIds: [primaryId],
      mode: 'develop',
      script: 'build',
      approval: build.fingerprint,
    })
    await runner.live.get(id)!.promise
    const t = db.task(id)
    console.log(
      type,
      t.status,
      t.attempts[0].checks.map((x) => x.status),
      t.attempts[0].reason,
    )
    assert.equal(t.status, 'review')
    assert.match(readFileSync(join(project.path, 'dist/index.html'), 'utf8'), /assets/)
    await runner.verify(id, { accept: true, note: '外部程序已核对测试工程构建结果。' })
    const item = await runner.delivery.build({
      id,
      version: '1.0.0',
      folder: 'dist',
      build: 'build',
      approval: build.fingerprint,
      notes: '测试构建',
    })
    const preview = await runner.delivery.publish(item.id)
    const page = await browser.newPage()
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(preview.url)
    await page.getByRole('heading', { name: project.name }).waitFor({ timeout: 12000 })
    await page.screenshot({ path: join(root, type + '.png') })
    assert.deepEqual(errors, [])
    await page.close()
    runner.delivery.stop(project.id)
    report.push({
      type,
      files: item.files,
      version: item.version,
      browser: 'Edge',
      build: 'pass',
      title: 'pass',
      errors,
    })
    writeFileSync(join(root, 'report.json'), JSON.stringify(report, null, 2))
    console.log(type, 'real build and preview verified')
  }
} finally {
  await browser.close()
  runner.delivery.close()
  db.close()
}
