import test from 'node:test'
import { strict as assert } from 'node:assert'
import { join, resolve, dirname } from 'node:path'
import {
  existsSync,
  readFileSync,
  writeFileSync,
  appendFileSync,
  mkdtempSync,
  symlinkSync,
  readdirSync,
} from 'node:fs'
import { Store } from '../src/desktop/store'
import { Library } from '../src/desktop/library'
import { Projects } from '../src/desktop/projects'
import { Runner } from '../src/desktop/runner'
import { detectEngine, execute, type Execute } from '../src/desktop/processes'
import { ensure } from '../src/desktop/files'
import { CodeGraph } from '../src/desktop/codegraph'
import { guideFiles } from '../src/shared/knowledge'
import { starters, type Starter } from '../src/shared/workspace'
import { installArgs, verifyInstaller, downloadInstaller } from '../src/desktop/tools'
import { readGuide } from '../src/desktop/initialize'

const root = mkdtempSync(join(ensure(resolve('verification')), 'v3-cases-'))
function write(file: string, value: string) {
  ensure(dirname(file))
  writeFileSync(file, value)
  return file
}
async function load(run?: Execute) {
  const folder = mkdtempSync(join(root, 'case-'))
  const db = new Store(join(folder, 'state.sqlite'))
  const lib = new Library(db, join(folder, '工作台'), resolve('resources'))
  await lib.init()
  const user = ensure(join(folder, 'user')),
    appData = ensure(join(user, 'Roaming'))
  const vault = ensure(join(folder, '真实格式库'))
  write(
    join(appData, 'obsidian', 'obsidian.json'),
    JSON.stringify({ vaults: { one: { path: vault, open: true } } }),
  )
  const codex = ensure(join(user, '.codex/obsidian-vault/Codex-Memory'))
  const paths = { source: join(folder, 'none'), isolated: true, home: user, appData }
  const runner = new Runner(
    db,
    lib,
    new Projects(db, lib),
    await detectEngine(resolve('tests/fixture/codex.js')),
    () => {},
    async () => {
      throw Error('not selected')
    },
    run || execute,
    paths,
  )
  const memory = runner.knowledge.memory
  const p = runner.factory.create({ name: '华东港', type: 'html', parent: folder })
  return { runner, memory, p, vault, codex, lib, db, folder }
}
test('工程模板 8 种，文档、规则和忽略文件开箱可用', async () => {
  const { runner, folder, db } = await load()
  assert.equal(Object.keys(starters).length, 8)
  for (const type of Object.keys(starters) as Starter[]) {
    const p = runner.factory.create({ type, name: '项目 ' + type, parent: folder })
    for (const file of guideFiles) assert.ok(readGuide(p, file).length > 30)
    assert.match(readGuide(p, 'AGENTS.md'), /CodeGraph/)
    assert.match(readGuide(p, 'docs/04-代码图谱.md'), /--no-code/)
    const excluded = readFileSync(join(p.path, '.gitignore'), 'utf8')
    assert.match(excluded, /\.codegraph\//)
    assert.match(excluded, /codegraph\.db\*/)
    assert.ok(runner.state('0.3.0').intelligence.setups[p.id])
  }
  assert.ok(existsSync(join(folder, '项目 ui', '交付/设计交接.md')))
  assert.ok(existsSync(join(folder, '项目 product', '需求/需求管理.md')))
  assert.ok(existsSync(join(folder, '项目 ue', 'Source/Workspace/Workspace.cpp')))
  assert.ok(existsSync(join(folder, '项目 backend', 'tests/health.test.mjs')))
  db.close()
})
test('既有工程先登记，主动初始化不覆盖原文件，重复初始化不生成重复规则', async () => {
  const { runner, folder, db } = await load()
  const path = ensure(join(folder, 'existing'))
  const readme = write(join(path, 'README.md'), '原内容')
  const rules = write(join(path, 'AGENTS.md'), '公司规则')
  const ignore = write(join(path, '.gitignore'), '# ignore\r\nbuild/')
  const p = runner.projects.add(path)
  assert.equal(readdirSync(path).length, 3)
  runner.knowledge.setup(p, 'backend')
  const first = readFileSync(ignore, 'utf8')
  assert.match(first, /# ignore\r\nbuild\/\r\n\.codegraph\//)
  assert.equal(readFileSync(readme, 'utf8'), '原内容')
  assert.equal(readFileSync(rules, 'utf8'), '公司规则')
  runner.knowledge.setup(p, 'backend')
  assert.equal(readFileSync(ignore, 'utf8'), first)
  assert.throws(() => readGuide(p, '../credentials'))
  db.close()
})
test('初始化已有工程不沿链接写入外部文档目录', async () => {
  const { runner, folder, db } = await load()
  const outside = ensure(join(folder, 'other')),
    inside = ensure(join(folder, 'web'))
  symlinkSync(outside, join(inside, 'docs'), 'junction')
  assert.throws(() => runner.knowledge.setup(runner.projects.add(inside), 'frontend'), /链接/)
  assert.equal(readdirSync(outside).length, 0)
  db.close()
})
test('发现并区分打开的 Obsidian 库和独立 Codex 开发记忆，不向外部库写文件', async () => {
  const { memory, codex, vault, lib, db } = await load()
  assert.deepEqual(
    memory.sources.map((s) => s.type),
    ['private', 'codex', 'obsidian'],
  )
  assert.equal(memory.sources[2].mode, 'search')
  assert.ok(existsSync(join(lib.folder('memory'), '.obsidian/app.json')))
  assert.equal(readdirSync(codex).length, 0)
  assert.equal(readdirSync(vault).length, 0)
  db.close()
})
test('生效规则同级标题、归档过滤、中文检索和关键词', async () => {
  const { memory, codex, p, db } = await load()
  write(
    join(codex, '00-Global/codex-global-rules.md'),
    '# Global rules\n## Active Rules\n## 交付\n- 港口前端回归应保留表格排序\n## History\n过期要求',
  )
  const match = await memory.preview({ projectId: p.id, role: 'frontend', request: '表格排序' })
  assert.ok(match.hits[0].text.includes('表格排序'))
  assert.doesNotMatch(match.hits[0].text, /过期要求/)
  assert.equal(match.hits[0].kind, '通用规则')
  db.close()
})
test('项目、岗位及普通笔记隔离，精确关键词可召回', async () => {
  const { memory, p, folder, runner, db, vault } = await load()
  const q = runner.factory.create({ parent: folder, name: '另一个工程', type: 'html' })
  const note = memory.write({
    kind: 'project',
    projectId: p.id,
    title: '记忆 A',
    tags: '温度,通风',
    text: '温度单位统一摄氏度。',
  })
  memory.write({ kind: 'role', role: 'ue', title: 'UE 工具', tags: '温度', text: '温度控制器由 UE 维护。' })
  memory.write({
    kind: 'project',
    projectId: q.id,
    title: '其他工程',
    tags: '温度',
    text: '温度数据属于另一个工程。',
  })
  write(join(vault, '普通笔记.md'), '# 日常\n今天温度较高。')
  const req = { request: '温度', role: 'frontend' as const, projectId: p.id }
  const report = await memory.preview(req)
  assert.equal(report.hits.length, 1)
  assert.equal(report.hits[0].id, note.id)
  const manual = await memory.search('#通风')
  assert.equal(manual.hits[0].title, '记忆 A')
  assert.equal(manual.hits[0].text, '温度单位统一摄氏度。')
  memory.setMode(memory.sources[2].id, 'matches')
  const optIn = await memory.preview(req)
  assert.ok(optIn.hits.some((h) => h.title === '日常'))
  assert.ok(!optIn.hits.some((h) => h.title === '其他工程'))
  const found = await memory.search('温度')
  assert.ok(found.hits.some((h) => h.title === '日常'))
  db.close()
})
test('检索跳过私密笔记、密钥、隐藏目录和符号链接', async () => {
  const { memory, db, vault, folder } = await load()
  write(join(vault, '.obsidian', 'cache.md'), '匹配词')
  write(join(vault, 'password.md'), '匹配词')
  write(join(vault, 'internal.md'), '---\nprivate: true\n---\n匹配词')
  write(join(vault, '业务.md'), '匹配词 api_key=not_a_real_token')
  const outside = write(join(folder, '其他', '普通.md'), '匹配词')
  symlinkSync(dirname(outside), join(vault, '链接'), 'junction')
  assert.equal((await memory.search('匹配词')).hits.length, 0)
  assert.throws(() => memory.write({ kind: 'shared', title: '密码', tags: '', text: '不应保存' }))
  db.close()
})
test('停用来源、笔记变化、跨任务引用和重复使用令牌均拦截', async () => {
  const { memory, p, db } = await load()
  const hit = memory.write({ kind: 'rule', title: '规则', text: '严格核对图标原稿', tags: '图标' })
  const request = { projectId: p.id, request: '图标' }
  const first = await memory.preview(request)
  const selection = { token: first.token, ids: [hit.id] }
  assert.throws(() => memory.take({ ...request, request: '不同需求' }, selection))
  assert.equal(memory.take(request, selection).length, 1)
  assert.throws(() => memory.take(request, selection))
  const next = await memory.preview(request)
  appendFileSync(memory.open(hit.id), '\n本机编辑')
  assert.throws(() => memory.take(request, { ...selection, token: next.token }), /更新/)
  memory.setMode(hit.sourceId, 'off')
  assert.equal((await memory.preview(request)).hits.length, 0)
  assert.throws(() => memory.open(hit.id), /停用/)
  db.close()
})
test('显式选择普通笔记，自动检索关闭后仍可以手选', async () => {
  const { memory, p, vault, db } = await load()
  write(join(vault, '说明.md'), '共享技术结论')
  memory.preferences({ autoGraph: true, autoRecall: false, limit: 5 })
  const source = (await memory.search('技术结论')).hits[0]
  const request = { projectId: p.id, request: '应用上次决定' }
  assert.equal((await memory.preview(request)).hits.length, 0)
  const data = await memory.preview({ ...request, manual: [source.id] })
  assert.equal(data.hits.length, 1)
  assert.equal(memory.take(request, { token: data.token, ids: [] }).length, 0)
  db.close()
})
test('工作台发送勾选摘要、忽略取消项、提示词存档省略正文', async () => {
  let instruction = ''
  const run: Execute = async (spec) => {
    if (spec.args.includes('exec')) instruction = spec.input || ''
    return execute(spec)
  }
  const { memory, runner, p, db } = await load(run)
  const one = memory.write({ kind: 'rule', title: '导入规范', text: '采用端口记录规范甲九', tags: '端口' })
  memory.write({ kind: 'rule', title: '排除项', text: '内部其他规则乙八', tags: '端口' })
  const data = {
    projectId: p.id,
    request: '端口规范',
    role: 'frontend' as const,
    mode: 'analyze' as const,
    acceptance: ['核实规则'],
    resourceIds: [],
  }
  const result = await memory.preview(data)
  const id = runner.start({ ...data, recall: { token: result.token, ids: [one.id] } })
  await runner.live.get(id)!.promise
  const t = db.task(id),
    a = t.attempts[0]
  assert.equal(t.status, 'review')
  assert.match(instruction, /采用端口记录规范甲九/)
  assert.doesNotMatch(instruction, /内部其他规则乙八/)
  assert.doesNotMatch(readFileSync(join(a.dir, '执行提示词.md'), 'utf8'), /规则乙八|规范甲九/)
  assert.equal(a.context?.snippets.length, 1)
  assert.doesNotMatch(JSON.stringify(a.context), /记录规范甲九/)
  db.close()
})
test('关闭图谱自动同步保留工程初始化文档，错误状态不伪造已索引', async () => {
  const { runner, memory, p, db } = await load()
  memory.preferences({ autoGraph: false, autoRecall: true, limit: 3 })
  assert.equal((await runner.knowledge.sync(p)).state, 'off')
  const missing = new CodeGraph(join(p.path, 'missing'), undefined, false)
  await missing.detect()
  assert.equal((await missing.sync(p.path)).state, 'missing')
  assert.ok(existsSync(join(p.path, 'AGENTS.md')))
  db.close()
})
test('Obsidian 安装支持默认盘与自选盘，拒绝伪造程序与非 HTTPS 下载', async () => {
  assert.deepEqual(installArgs(''), ['/S', '/currentuser'])
  assert.ok(installArgs('D:/应用 程序').at(-1)?.includes('应用 程序'))
  const bad = write(join(root, 'invalid.exe'), 'not an installer')
  await assert.rejects(() => verifyInstaller(bad), /不一致/)
  const invalid = async () => {
    const res = new Response('bad')
    Object.defineProperty(res, 'url', { value: 'http://not-a-real-release.invalid/' })
    return res
  }
  await assert.rejects(() => downloadInstaller(join(root, 'ignored.exe'), invalid), /来源不受信任/)
  assert.ok(!existsSync(join(root, 'ignored.exe')))
})
test('个人库设置保留，升级不覆盖个人笔记或已有 Obsidian 选项', async () => {
  const { memory, lib, db } = await load()
  const file = join(lib.folder('memory'), '.obsidian', 'app.json')
  write(file, '{"mySetting":true}')
  memory.reload()
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).mySetting, true)
  const old = memory.sources[1]
  memory.setMode(old.id, 'off')
  memory.reload()
  assert.equal(memory.source(old.id).mode, 'off')
  db.close()
})
