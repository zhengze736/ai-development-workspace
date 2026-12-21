import { resolve, join } from 'node:path'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { Store } from '../src/desktop/store'
import { Projects } from '../src/desktop/projects'
import { Runner } from '../src/desktop/runner'
import { Library } from '../src/desktop/library'
import { detectEngine } from '../src/desktop/processes'
import { ensure } from '../src/desktop/files'
import { primaryId } from '../src/shared/model'

const root = mkdtempSync(join(ensure(resolve('verification')), 'v2-provider-'))
console.log(root)
const db = new Store(join(root, 'local.sqlite'))
const lib = new Library(db, join(root, '个人资料'), resolve('resources'))
await lib.init()
assert.deepEqual(lib.alerts, [])
const engine = await detectEngine()
const projects = new Projects(db, lib)
const runner = new Runner(
  db,
  lib,
  projects,
  engine,
  () => {},
  async () => {
    throw Error('no page')
  },
)
const report = []
for (const provider of ['deepseek', 'antigravity'] as const) {
  if (process.env.ONLY && process.env.ONLY !== provider) continue
  const test = await runner.providers.probe(provider)
  console.log(provider, test.version, test.verifiedAt ? '真实连接成功' : test.error || test.info)
  if (!test.verifiedAt) {
    process.exitCode = 1
    continue
  }
  const p = runner.factory.create({ parent: root, name: '前端测试-' + provider, type: 'html' })
  const title = provider === 'deepseek' ? '泊位详情' : '设备状态'
  const note = runner.team.note({
    projectId: p.id,
    title: '界面口径',
    category: 'domain',
    body: '本次需显示的标题是“' + title + '”，不得修改网页标签页名称。',
  })
  const id = runner.start({
    request:
      '集成测试：请只把 site/index.html 里的 h1 可见标题改为已选项目知识中指定的精确文字，保留其他内容和样式。不要打开浏览器、不运行外部服务，程序会在本轮结束后执行检查。',
    projectId: p.id,
    provider,
    mode: 'develop',
    acceptance: ['h1 与界面口径完全一致'],
    resourceIds: [primaryId],
    knowledgeIds: [note.id],
  })
  const timer = setInterval(() => console.log(provider, db.task(id).status, db.logs(id, 1).length), 25000)
  await runner.live.get(id)!.promise
  clearInterval(timer)
  const task = db.task(id)
  const a = task.attempts[0]
  const page = readFileSync(join(p.path, 'site/index.html'), 'utf8')
  const correct =
    page.includes('<h1>' + title + '</h1>') &&
    page.includes('<title>' + p.name + '</title>') &&
    a.changes.length === 1
  console.log(
    provider,
    task.status,
    a.reason,
    correct,
    a.changes.map((c) => c.path),
    a.reply.slice(-150),
  )
  if (correct && task.status === 'review')
    await runner.verify(id, { accept: true, note: '隔离自动检验已确认标题、标签名和文件范围正确。' })
  else process.exitCode = 1
  const final = db.task(id)
  report.push({
    id,
    provider,
    version: test.version,
    connection: true,
    status: final.status,
    matched: correct,
    changes: a.changes.map((c) => c.path),
    workflow: final.attempts[0].reviewed,
  })
  writeFileSync(join(root, 'report.json'), JSON.stringify(report, null, 2))
}
db.close()
