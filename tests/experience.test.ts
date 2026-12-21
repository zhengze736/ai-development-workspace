import test from 'node:test'
import assert from 'node:assert/strict'
import { join, resolve, dirname } from 'node:path'
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdtempSync,
  readdirSync,
  symlinkSync,
  appendFileSync,
} from 'node:fs'
import { build } from 'esbuild'
import { Assets } from '../src/desktop/assets'
import { Experience } from '../src/desktop/experience'
import { Projects } from '../src/desktop/projects'
import { TeamSync } from '../src/desktop/team-sync'
import { ClientAccess } from '../src/desktop/client-access'
import { Runner } from '../src/desktop/runner'
import { Store } from '../src/desktop/store'
import { ensure } from '../src/desktop/files'
import { Library } from '../src/desktop/library'
import { detectEngine, execute } from '../src/desktop/processes'
import { primaryId, type Task } from '../src/shared/model'
import { recommend, verifyLinks, type Practice } from '../src/shared/assets'
import { teamLabel, type Suggestion } from '../src/shared/experience'
import { analyzeComponentFile, componentSamples } from '../src/desktop/component-discovery'

const root = mkdtempSync(join(ensure(resolve('verification')), 'adw-p1-'))
const card: Practice = {
  name: '港区设备筛选',
  version: '1.0.0',
  category: '业务经验',
  role: 'frontend',
  tags: '设备、港区、表格',
  content: '设备唯一键取设备编号，不使用行索引。',
  criteria: '翻页时保留筛选条件',
}
async function setup() {
  const dir = mkdtempSync(join(root, 'fixture-'))
  const db = new Store(join(dir, 'workspace.sqlite'))
  const lib = new Library(db, join(dir, 'library'), resolve('resources'))
  await lib.init()
  const projects = new Projects(db, lib)
  const p = projects.add(ensure(join(dir, 'demo-app')))
  const bank = new Assets(lib, db)
  const runner = new Runner(
    db,
    lib,
    projects,
    await detectEngine(resolve('tests/fixture/codex.js')),
    () => {},
    async () => {
      throw Error('未连接浏览器')
    },
    undefined,
    { home: dir, appData: dir, source: dir, isolated: true },
  )
  return { dir, db, lib, bank, projects, p, runner }
}

const decision: Practice = {
  ...card,
  category: '技术方案',
  name: '分页选择的标识规则',
  context: '跨页选择设备',
  tradeoffs: '不使用行号，编号必须唯一并保持稳定。',
}
type Env = Awaited<ReturnType<typeof setup>>
function put(dir: string, file: string, value: string) {
  const path = join(dir, file)
  ensure(dirname(path))
  writeFileSync(path, value)
}
function from(x: Env, row: Suggestion) {
  return { projectId: x.p.id, key: row.key, signature: row.signature }
}
function history(x: Env, id: string) {
  const wf = x.db.resource(primaryId)
  const task: Task = {
    id,
    project: x.p,
    created: 1,
    updated: 2,
    title: '设备表格分页检查',
    status: 'accepted',
    input: {
      projectId: x.p.id,
      mode: 'develop',
      role: 'frontend',
      resourceIds: [wf.id],
      request: '设备表格分页',
      acceptance: ['保留已选设备', '下一页可取消选择'],
    },
    resources: [wf],
    dir: x.dir,
    verdict: { time: 4, note: '设备编号作为稳定键，核对跨页选择通过。', type: 'accepted' },
    history: [],
    attempts: [
      {
        seq: 1,
        start: 1,
        end: 2,
        status: 'blocked',
        prompt: '不允许读取原始指令',
        dir: x.dir,
        reply: '不允许读取会话',
        changes: [],
        checks: [{ kind: 'page', status: 'fail', name: '可见内容', detail: '私有原始日志' }],
      },
      {
        seq: 2,
        start: 3,
        end: 4,
        status: 'accepted',
        prompt: '不允许读取原始指令',
        dir: x.dir,
        reply: '不允许读取会话',
        changes: [],
        checks: [{ kind: 'page', status: 'pass', name: '页面文字', detail: '内部明细' }],
      },
    ],
  }
  x.db.saveTask(task)
  return task
}
test('从已验收记录、启用的知识和 Markdown 提炼，忽略回收站、账号、链接和原始对话', async () => {
  const e = await setup()
  try {
    const service = new Experience(e.runner, e.bank)
    history(e, 'ok')
    history(e, 'gone')
    e.runner.center.trashTask('gone')
    const k = e.runner.team.note({
      projectId: e.p.id,
      title: '告警协议',
      category: 'contract',
      body: '告警回执需要传入当前设备编号。',
    })
    const spec = { projectId: e.p.id, mode: 'history' as const }
    put(
      e.p.path,
      'docs/overview.md',
      '# 行业规则\n设备编号必须取实际设备 ID。\npassword=hide-this-value\n```js\nconst hidden = "禁止保留源码"\n```\n验收时检查分页。',
    )
    put(e.p.path, 'docs/.env', '不应读取')
    put(e.p.path, 'private/README.md', '# 未授权\n不应提炼的经验。')
    put(e.dir, 'private-elsewhere/secret.md', '不要读取外部的文件。')
    symlinkSync(join(e.dir, 'private-elsewhere'), join(e.p.path, 'docs', 'outsider'), 'junction')
    const result = await service.scan(spec)
    assert.equal(result.documents, 1)
    assert.equal(result.tasks, 1)
    assert.equal(result.rows.length, 3)
    assert.doesNotMatch(
      JSON.stringify(result),
      /不允许读取|原始日志|hide-this|禁止保留源码|不应提炼|不要读取外部|内部明细/,
    )
    const doc = result.rows.find((x) => x.source === '项目文档')!
    assert.match(doc.draft.content, /设备编号必须/)
    const origin = from(e, doc)
    await service.skip({ ...origin, skip: true })
    assert.equal((await service.scan(spec)).rows.find((r) => r.key === doc.key)?.skipped, true)
    appendFileSync(join(e.p.path, 'docs/overview.md'), '\n更新后的验收条件还需再核对。')
    await assert.rejects(() => service.accept({ origin, draft: doc.draft }), /已变更/)
    const task = result.rows.find((r) => r.source === '已验收任务')!
    const input = { origin: from(e, task), draft: task.draft }
    const saved = await service.accept(input)
    assert.equal(saved.enabled, false)
    assert.equal(service.origin(saved.id)?.projectId, e.p.id)
    assert.ok(!readFileSync(join(saved.path, saved.entry), 'utf8').includes(e.p.id))
    await assert.rejects(() => service.accept(input), /已收录/)
    appendFileSync(k.path, 'changed')
    assert.equal(
      (await service.scan(spec)).rows.some((r) => r.source === '项目知识'),
      false,
    )
  } finally {
    e.db.close()
  }
})
test('工作流改进与版本绑定，保留原始可信流程，可追溯失败与修正', async () => {
  const x = await setup()
  try {
    const review = new Experience(x.runner, x.bank)
    const task = history(x, 'redo')
    const result = await review.scan({ projectId: x.p.id, mode: 'workflow' })
    assert.equal(result.rows.length, 1)
    const row = result.rows[0]
    assert.match(row.evidence, /1 项经过修正/)
    assert.doesNotMatch(JSON.stringify(row), /私有原始日志/)
    const r = await review.accept({ origin: from(x, row), draft: row.draft })
    assert.equal(r.workflowDigest, task.resources[0].digest)
    assert.deepEqual(await x.bank.read(r.id), row.draft)
    await x.lib.action(r.id, 'enable')
    await x.lib.verify(task.resources[0])
    assert.throws(() => verifyLinks([r, x.db.resource('starter-ue')]))
    await assert.rejects(() => x.bank.kit({ role: 'frontend', resourceIds: [r.id] }), /另一工作流/)
    await x.bank.kit({ role: 'frontend', resourceIds: [primaryId, r.id] })
    const list = x.db.resources()
    assert.ok(recommend(list, 'frontend', '某项需求', [], [primaryId]).some((v) => v.id === r.id))
    assert.ok(!recommend(list, 'frontend', '设备表格', [], ['starter-ue']).some((v) => v.id === r.id))
  } finally {
    x.db.close()
  }
})
test('技术方案保留适用条件和取舍，兼容旧经验，服务可按授权读取完整原文', async () => {
  const x = await setup()
  try {
    const a = await x.bank.create(decision)
    assert.deepEqual(await x.bank.read(a.id), decision)
    await x.lib.action(a.id, 'enable')
    assert.deepEqual((await x.bank.find('跨页选择设备')).ids, [a.id])
    await assert.rejects(() => x.bank.create({ ...decision, tradeoffs: '' }))
    const legacy = await x.bank.create(card)
    assert.deepEqual(await x.bank.read(legacy.id), card)
    const tool = join(x.dir, 'entry.cjs')
    await build({
      entryPoints: ['src/desktop/client-tools.ts'],
      outfile: tool,
      platform: 'node',
      format: 'cjs',
      bundle: true,
      logLevel: 'silent',
    })
    const auth = new ClientAccess(x.runner, x.dir, tool, x.dir, x.dir)
    const grant = await auth.enable({
      projectId: x.p.id,
      role: 'frontend',
      resourceIds: [a.id],
      sources: [],
      workspaceOnly: true,
    })
    const ref = JSON.parse(grant.configs.deepseek)
    const args = { query: '跨页选择设备' }
    const query = async () =>
      execute({
        file: ref.command,
        args: ref.args,
        cwd: x.p.path,
        input:
          [
            { id: 1, method: 'initialize', params: {} },
            { method: 'notifications/initialized' },
            { id: 2, method: 'tools/call', params: { name: 'adw_standards', arguments: args } },
          ]
            .map((m) => JSON.stringify({ jsonrpc: '2.0', ...m }))
            .join('\n') + '\n',
      })
    assert.match((await query()).out, /不使用行号/)
    await auth.revoke({ projectId: x.p.id, role: 'frontend' })
    assert.match((await query()).out, /isError/)
  } finally {
    x.db.close()
  }
})
test('Vue 与 React 组件发现、别名、组件入参、示例与引用计数，静态解析不会执行工程', async () => {
  const x = await setup()
  try {
    const root = x.p.path
    put(
      root,
      'src/components/ShipCard.vue',
      '<script setup lang="ts">\ninterface Props { label:string; total:number }\ndefineProps<Props>()\n</script>\n<template><div /></template>',
    )
    put(
      root,
      'src/views/Dashboard.vue',
      '<script setup>\nimport Card from "@/components/ShipCard.vue"\n</script>\n<template><Card label="保密数据" :total="3" /></template>',
    )
    put(
      root,
      'src/ui/Table.tsx',
      'export const DataGrid=({items,selected}:{items:unknown[],selected:string}) => <div/>',
    )
    put(root, 'src/ui/OnlyType.ts', 'export type X={name:string}')
    put(
      root,
      'src/pages/App.tsx',
      'import { DataGrid as G } from "../ui/Table"; export default function App(){return <G items={[]} selected="隐私属性值" />}',
    )
    put(root, 'src/components/Fault.tsx', 'export const invalid=()=>{};<div')
    put(root, 'node_modules/test/components/Secret.tsx', 'export const IgnoreMe=()=> <p/>')
    put(root, 'src/components/credentials.json', '{"token":"private"}')
    const exp = new Experience(x.runner, x.bank)
    const result = await exp.scan({ projectId: x.p.id, mode: 'components' })
    assert.equal(result.rows.length, 2)
    assert.ok(result.ignored > 0)
    const [vue, react] = ['Vue', 'React'].map((f) => result.rows.find((s) => s.sample?.framework === f)!)
    assert.deepEqual(vue.sample?.props, ['label', 'total'])
    assert.equal(vue.sample?.uses[0].line, 4)
    assert.match(vue.sample!.code, /import ShipCard from/)
    assert.equal(react.sample?.uses[0].file, 'src/pages/App.tsx')
    assert.match(react.sample!.code, /import \{ DataGrid \}/)
    assert.doesNotMatch(JSON.stringify(result), /保密数据|隐私属性值|IgnoreMe|private/)
    const stored = await exp.accept({ origin: from(x, vue), draft: vue.draft })
    assert.equal(stored.practiceKind, '组件用法')
    assert.match((await x.bank.read(stored.id)).content, /ShipCard/)
    assert.equal(readdirSync(root).includes('.agents'), false)
  } finally {
    x.db.close()
  }
})
test('同一工程的同名组件按模块区分，默认导出的通用名称使用文件名', async () => {
  const x = await setup()
  try {
    for (const dir of ['berth', 'ship', 'yard'])
      put(
        x.p.path,
        'src/' + dir + '/components/Card.tsx',
        'export default function Components(){return <section/>}',
      )
    const rows = (await new Experience(x.runner, x.bank).scan({ projectId: x.p.id, mode: 'components' })).rows
    assert.equal(rows.length, 3)
    assert.equal(new Set(rows.map((r) => r.draft.name)).size, 3)
    assert.ok(rows[0].sample?.code.includes('import Card from'))
  } finally {
    x.db.close()
  }
})
test('无外部引用的候选明确标为示意，命名导出、类型与普通工具函数能正确区分', () => {
  const files = [
    ['src/ui/Panel.tsx', 'const Panel=()=> <section/>;export default Panel'],
    ['src/components/useList.ts', 'export const getList=()=>[1,2]'],
    ['src/components/box/index.vue', '<template><section /></template>'],
  ].map(([path, source]) => analyzeComponentFile(path, source, 'hash'))
  const rows = componentSamples(files)
  assert.equal(rows.length, 2)
  assert.ok(rows.every((r) => r.sample.uses.length === 0))
  assert.equal(rows.find((r) => r.sample.framework === 'Vue')?.sample.exportName, 'Box')
})
test('共享目录中仅包含批准的文件，双机核对、接收新版、同版冲突、篡改和断开', async () => {
  const a = await setup(),
    b = await setup()
  try {
    const folder = ensure(join(root, 'shared'))
    const one = new TeamSync(a.lib, a.dir),
      two = new TeamSync(b.lib, b.dir)
    assert.equal((await one.status()).folder, '')
    await assert.rejects(() => one.connect(a.p.path))
    await assert.rejects(() => one.connect(a.lib.home))
    await one.connect(folder)
    await two.connect(folder)
    await assert.rejects(() => one.preview('send', primaryId))
    const publish = async (version: string) => {
      const r = await a.bank.create({ ...decision, version, content: '方案版本 ' + version })
      await a.lib.action(r.id, 'enable')
      const draft = await one.preview('send', r.id)
      assert.deepEqual(draft.paths, ['README.md'])
      const m = await one.publish(draft.token)
      await assert.rejects(() => one.publish(draft.token), /过期/)
      await assert.rejects(() => one.preview('send', r.id), /同名/)
      return m
    }
    const first = await publish('1.0.0')
    assert.equal((await two.status()).entries[0].status, '可接收')
    const recv = await two.preview('receive', first.token)
    assert.match(recv.preview, /方案版本/)
    const saved = await two.receive(recv.token)
    assert.ok(!saved.enabled)
    assert.equal((await two.status()).entries[0].status, '待启用')
    await b.lib.action(saved.id, 'enable')
    assert.equal((await two.status()).entries[0].status, '已接收')
    const second = await publish('1.1.0')
    assert.equal((await two.status()).entries[0].status, '有新版')
    const v2 = await two.receive((await two.preview('receive', second.token)).token)
    assert.equal(b.db.resource(saved.id).enabled, true)
    assert.ok(!v2.enabled)
    const other = await b.bank.create({ ...decision, version: '1.2.0', content: '本机独立版本' })
    const third = await publish('1.2.0')
    assert.equal((await two.status()).entries.find((r) => r.token === third.token)?.status, '同版冲突')
    await assert.rejects(() => two.preview('receive', third.token), /冲突/)
    assert.equal((await b.bank.read(other.id)).content, '本机独立版本')
    const fourth = await publish('1.3.0')
    const tmp = await two.preview('receive', fourth.token)
    const path = join(folder, teamLabel, '15 经验与规范', decision.name, '1.3.0')
    assert.doesNotMatch(
      readFileSync(join(path, '资料清单.json'), 'utf8'),
      /workspace.sqlite|demo-app|Users|projectId/,
    )
    appendFileSync(join(path, '资料.zip'), 'changed')
    await assert.rejects(() => two.receive(tmp.token), /校验失败/)
    const disconnected = await two.connect('')
    assert.equal(disconnected.folder, '')
    assert.ok(b.db.resource(saved.id).enabled)
    assert.equal(b.db.list('clientGrant').length, 0)
    assert.ok(existsSync(join(path, '资料.zip')))
  } finally {
    a.db.close()
    b.db.close()
  }
})
test('拒绝隐藏凭据、非安全附件与链接，预览后修改或撤销会中止分享', async () => {
  const e = await setup()
  try {
    const t = new TeamSync(e.lib, e.dir)
    await t.connect(ensure(join(root, 'other-share')))
    const src = ensure(join(e.dir, 'custom'))
    writeFileSync(join(src, 'README.md'), 'password=fake-test-only')
    const item = await e.lib.import({
      kind: 'components',
      name: '检查资料',
      version: '1',
      description: '测试',
      path: src,
    })
    await e.lib.action(item.id, 'enable')
    await assert.rejects(() => t.preview('send', item.id), /凭据/)
    const normal = await e.bank.create(decision)
    await e.lib.action(normal.id, 'enable')
    const review = await t.preview('send', normal.id)
    await e.lib.action(normal.id, 'disable')
    await assert.rejects(() => t.publish(review.token), /已启用/)
    assert.equal((await t.status()).entries.length, 0)
    await e.lib.action(normal.id, 'enable')
    const pending = await t.preview('send', normal.id)
    appendFileSync(join(normal.path, normal.entry), 'externally modified')
    await assert.rejects(() => t.publish(pending.token), /变更/)
  } finally {
    e.db.close()
  }
})
