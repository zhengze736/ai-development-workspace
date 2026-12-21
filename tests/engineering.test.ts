import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, writeFileSync, readFileSync, mkdtempSync, readdirSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { build } from 'esbuild'
import { createInterface } from 'node:readline'
import { spawn } from 'node:child_process'
import { assetReceipts } from '../src/desktop/asset-receipts'
import { Assets } from '../src/desktop/assets'
import { Store } from '../src/desktop/store'
import { Library } from '../src/desktop/library'
import { Projects } from '../src/desktop/projects'
import { OrcaBridge, verifyOrca } from '../src/desktop/orca'
import { ensure } from '../src/desktop/files'
import { Runner } from '../src/desktop/runner'
import { detectEngine, type Execute } from '../src/desktop/processes'
import { ClientAccess } from '../src/desktop/client-access'
import { LocalCatalog } from '../src/desktop/catalog'
import { exportPreset, matchPreset } from '../src/desktop/presets'
import { reuseChecks, validateRequirements } from '../src/desktop/reuse'
import { snapshot } from '../src/desktop/snapshot'
import { widgetId, primaryId, type Resource } from '../src/shared/model'
import { recommend, widgetModules, kitIds, type Practice } from '../src/shared/assets'
const root = mkdtempSync(join(ensure(resolve('verification')), 'adw-p0-'))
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
test('个人收录、正文检索、岗位配置、版本切换与安全分享', async () => {
  const a = await setup(),
    b = await setup()
  try {
    const r = await a.bank.create(card)
    assert.ok(!r.enabled)
    assert.deepEqual(await a.bank.read(r.id), card)
    assert.deepEqual((await a.bank.find('行索引')).ids, [r.id])
    assert.ok(!recommend(a.db.resources(), 'frontend', '设备表格').some((h) => h.id === r.id))
    await assert.rejects(() => a.bank.kit({ role: 'frontend', resourceIds: [r.id] }), /停用/)
    await assert.rejects(() => a.bank.create(card), /已存在/)
    await assert.rejects(() => a.bank.create({ ...card, name: '../bad' }))
    await assert.rejects(() => a.bank.create({ ...card, content: 'password=dummy-do-not-use' }), /凭据/)
    assert.equal(a.db.resources().filter((x) => x.kind === 'practice').length, 1)
    await a.lib.action(r.id, 'enable')
    await a.bank.kit({ role: 'frontend', resourceIds: [r.id, widgetId] })
    const state = a.runner.state('test')
    const index = readFileSync(join(state.home, '09 岗位索引/前端/资源索引.md'), 'utf8')
    assert.match(index, /常用岗位方案/)
    assert.match(index, /港区设备筛选/)
    assert.deepEqual(kitIds(state, 'frontend'), [r.id, widgetId])
    assert.ok(!kitIds(state, 'ui').includes(r.id))
    assert.equal(a.db.list('clientGrant').length, 0)
    const suggested = recommend(state.resources, 'frontend', '港区设备表格和筛选', kitIds(state, 'frontend'))
    assert.deepEqual(suggested.find((x) => x.id === widgetId)?.components, ['DataTable', 'FilterForm'])
    assert.ok(suggested.some((x) => x.id === r.id))
    assert.ok(!suggested.some((x) => x.id === 'starter-ue'))
    const data = { role: 'frontend' as const, resourceIds: [r.id, widgetId], client: 'codex' }
    const plain = await exportPreset(a.lib, data)
    assert.doesNotMatch(readFileSync(plain, 'utf8'), /翻页时保留|demo-app|workspace.sqlite|Users/)
    const path = await exportPreset(a.lib, { ...data, includeCustom: true })
    const catalog = new LocalCatalog(b.db, b.lib, { home: b.dir })
    const matches = await matchPreset(b.lib, catalog, path)
    assert.equal(matches.entries[0].state, 'missing')
    assert.equal(matches.entries[0].attachment, true)
    assert.equal(matches.entries[1].state, 'ready')
    assert.equal(readdirSync(dirname(path)).length, 2)
    const copy = await b.lib.import(
      {
        name: r.name,
        kind: r.kind,
        version: r.version,
        description: '复用',
        role: card.role,
        path: join(dirname(path), r.digest + '-practice.zip'),
      },
      r.digest,
    )
    assert.equal(copy.enabled, false)
    assert.equal(copy.digest, r.digest)
    assert.deepEqual(await b.bank.read(copy.id), card)
    assert.equal((await matchPreset(b.lib, catalog, path)).entries[0].state, 'off')
    const v2 = await a.bank.create({ ...card, version: '1.0.1', content: '新版规则' })
    await a.lib.action(v2.id, 'enable')
    assert.equal(a.db.resource(r.id).enabled, false)
    assert.deepEqual(await a.bank.read(r.id), card)
    assert.deepEqual(kitIds(a.runner.state('test'), 'frontend'), [widgetId])
    writeFileSync(join(v2.path, v2.entry), '外部修改')
    await assert.rejects(() => a.bank.read(v2.id), /变更/)
    await assert.rejects(() => exportPreset(a.lib, { ...data, resourceIds: [v2.id] }))
  } finally {
    a.db.close()
    b.db.close()
  }
})
test('Orca 限次重试，任务不可用时保留工程清单，旧清单不能串用', async () => {
  let statuses = 0
  const tree = ensure(join(root, 'slow-repo'))
  const run: Execute = async ({ args }) => {
    const result = (payload: unknown) => ({
      code: 0,
      timeout: false,
      out: JSON.stringify({ ok: true, result: payload }),
      err: '',
    })
    if (args[0] === 'status') {
      statuses++
      if (statuses === 1) return { code: null, timeout: true, out: '', err: '' }
      return result({ app: { running: true } })
    }
    if (args[0] === 'repo')
      return result({ repos: [{ kind: 'git', id: 'repo', path: tree, displayName: '慢响应' }] })
    if (args[0] === 'worktree') return result({ worktrees: [] })
    return { code: 1, timeout: false, err: '不支持', out: '{}' }
  }
  const o = new OrcaBridge('test', run)
  const [first, duplicate] = await Promise.all([o.workspaces(), o.workspaces()])
  assert.equal(statuses, 2)
  assert.equal(first.at, duplicate.at)
  assert.equal(first.projects.length, 1)
  const result = await o.tasks(first.at)
  assert.equal(result.projects.length, 1)
  assert.equal(result.tasks.length, 0)
  assert.match(result.notices.join(''), /编排任务不可用/)
  await assert.rejects(() => o.tasks(first.at - 1), /刷新/)
})
const rule = { component: 'DataTable', module: widgetModules[0], resourceId: widgetId }
const tsx =
  'import { DataTable as Grid } from "' + rule.module + '"\nexport const Page=()=> <Grid rows={[]} />'
const vue =
  '<script setup lang="ts">\nimport {DataTable as GoodsTable} from "' +
  widgetModules[1] +
  '"\n</script>\n<template><div><goods-table /></div></template>'
test('具名导入与渲染 · 支持 Vue、React、别名和自定义包，拒绝伪证据', async () => {
  const dir = mkdtempSync(join(root, 'code-'))
  async function check(file: string, content: string, expected = rule) {
    writeFileSync(join(dir, file), content)
    return reuseChecks([expected], await snapshot(dir), [file])[0]
  }
  assert.match((await check('Page.tsx', tsx)).detail, /Page.tsx:2/)
  assert.match((await check('Page.vue', vue, { ...rule, module: widgetModules[1] })).detail, /Page.vue:4/)
  assert.equal(
    (await check('Local.jsx', tsx.replace(rule.module, '@team/table'), { ...rule, module: '@team/table' }))
      .status,
    'pass',
  )
  for (const bad of [
    '// ' + tsx.replace('\n', '\n// '),
    JSON.stringify(tsx),
    tsx.replace('<Grid rows={[]} />', 'null'),
    tsx.replace(rule.module, 'wrong-package'),
    tsx.replace('{ DataTable', 'type { DataTable'),
    tsx.replace('DataTable', 'FilterForm'),
    tsx.replace('<Grid', '<Another'),
    tsx + '?',
  ])
    assert.equal((await check('Bad.tsx', bad)).status, 'missing', bad)
  assert.equal((await check('View.spec.tsx', tsx)).status, 'missing')
  assert.equal(
    (
      await check('Test.vue', vue.replace('<goods-table />', '<!-- <goods-table/> -->'), {
        ...rule,
        module: widgetModules[1],
      })
    ).status,
    'missing',
  )
  assert.deepEqual(reuseChecks([], await snapshot(dir), ['Page.tsx']), [])
  const items = [{ id: widgetId, kind: 'components' }] as Resource[]
  for (const r of [
    { ...rule, module: '../secret' },
    { ...rule, component: 'Unknown' },
    { ...rule, resourceId: 'wrong' },
  ])
    assert.throws(() => validateRequirements([r], items))
  assert.throws(() => validateRequirements([rule, rule], items))
})
test('本地跟进 · 缺失拦截、补齐、复核、验收、关联记录和失效', async () => {
  const { db, runner, p, bank } = await setup()
  try {
    const plan = {
      role: 'frontend' as const,
      resourceIds: [primaryId, widgetId],
      acceptance: ['显示设备表格'],
      requiredComponents: [rule],
    }
    const id = await runner.center.trackProject({
      projectId: p.id,
      title: '查询港区设备',
      provider: 'codex',
      plan,
    })
    writeFileSync(join(p.path, 'Screen.tsx'), '// DataTable')
    await runner.center.reviewLocal(id, plan.acceptance)
    assert.equal(db.task(id).status, 'blocked')
    await assert.rejects(() => runner.verify(id, { accept: true, note: '未通过不能验收' }))
    writeFileSync(join(p.path, 'Screen.tsx'), tsx)
    await runner.center.reviewLocal(id, plan.acceptance)
    assert.equal(db.task(id).status, 'review')
    assert.match(bank.usage(widgetId)[0].evidence[0], /Screen.tsx:2/)
    await runner.verify(id, { accept: true, note: '仅测试复核流程' })
    assert.equal(db.task(id).status, 'accepted')
    assert.equal(bank.usage(widgetId)[0].status, '已验收')
    const proof = readFileSync(join(db.task(id).dir, '人工复核.md'), 'utf8')
    assert.match(proof, /Screen.tsx:2/)
    assert.match(proof, /显示设备表格/)
    assert.match(readFileSync(join(db.task(id).dir, '本地跟进.md'), 'utf8'), /DataTable/)
    writeFileSync(join(p.path, 'Screen.tsx'), '')
    await runner.verify(id)
    assert.equal(db.task(id).status, 'blocked')
    runner.center.trashTask(id)
    assert.deepEqual(bank.usage(widgetId), [])
  } finally {
    db.close()
  }
})
test('工作台任务未实际渲染指定组件时，模拟 AI 声称已完成也不能验收', async () => {
  const { runner, p, db } = await setup()
  try {
    const id = runner.start({
      projectId: p.id,
      resourceIds: [widgetId],
      request: '设备表格',
      acceptance: ['检查设备'],
      requiredComponents: [rule],
      mode: 'develop',
    })
    await runner.live.get(id)!.promise
    const t = db.task(id)
    assert.equal(t.status, 'blocked')
    assert.ok(t.attempts[0].checks.some((c) => c.kind === 'reuse' && c.status === 'missing'))
  } finally {
    db.close()
  }
})
test('Orca 模拟清单 · 只接受本机工作树、目录约定和明确任务编号，不读聊天、不写工程', async () => {
  const { runner, projects, db, dir } = await setup()
  const root = ensure(join(dir, 'repo'))
  const tree = ensure(join(dir, 'tree'))
  const target = ensure(join(tree, 'app'))
  writeFileSync(
    join(ensure(join(root, 'settings')), 'scopes.yml'),
    'roles:\n  implement: app/**\n  design: design/**\nreadonly: docs/**\ndeny: .github/**',
  )
  const head = join(ensure(join(root, '.git/worktrees/x')), 'HEAD')
  writeFileSync(head, 'ref: refs/heads/test')
  writeFileSync(join(tree, '.git'), 'gitdir: ' + dirname(head))
  const expected = [
    'status',
    'repo list',
    'worktree list',
    'orchestration run-list',
    'orchestration task-list',
  ]
  const seen: string[] = []
  const run: Execute = async ({ args }) => {
    assert.equal(args.at(-2), 'local')
    const command = args
      .slice(
        0,
        args.findIndex((x) => x.startsWith('--')),
      )
      .join(' ')
    seen.push(command)
    const result: Record<string, unknown> = {
      status: { app: { running: true } },
      'repo list': { repos: [{ kind: 'git', displayName: '测试仓库', path: root, id: '1' }] },
      'worktree list': {
        worktrees: [
          {
            id: '1::tree',
            repoId: '1',
            path: tree,
            branch: 'refs/heads/test',
            linkedIssue: 3,
            hostId: 'local',
            comment: 'UNWANTED',
          },
          { id: 'remote', repoId: '1', hostId: 'ssh', path: root },
        ],
      },
      'orchestration run-list': { runs: [{ id: 'x' }] },
      'orchestration task-list': {
        tasks: [{ id: 'task-3', title: '模拟任务', status: 'open', worktreeId: '1::tree', spec: 'UNWANTED' }],
      },
    }
    return { out: JSON.stringify({ ok: true, result: result[command] }), err: '', code: 0, timeout: false }
  }
  try {
    const orca = new OrcaBridge('local', run)
    const first = await orca.workspaces()
    assert.equal(first.trees.length, 1)
    assert.equal(first.tasks.length, 0)
    assert.deepEqual(seen, expected.slice(0, 3))
    const result = await orca.tasks(first.at)
    assert.deepEqual(seen, expected)
    assert.equal(result.trees.length, 1)
    assert.equal(result.tasks.length, 1)
    assert.doesNotMatch(JSON.stringify(result), /UNWANTED/)
    assert.equal(result.tasks[0].treeKey, result.trees[0].key)
    const key = result.trees[0].key
    await assert.rejects(() => orca.attach({ key, scope: '../app' }, projects, db))
    const p = await orca.attach({ key, scope: 'app' }, projects, db)
    assert.equal(p.path, target)
    const row = orca.task(result.tasks[0].key, p)
    const data = { projectId: p.id, provider: 'codex' as const, title: row.title }
    const id = await runner.center.trackProject(data, row)
    assert.equal(await runner.center.trackProject(data, row), id)
    assert.equal(db.summaries()[0].orcaKey, row.key)
    assert.deepEqual(readdirSync(target), [])
    writeFileSync(head, 'ref: refs/heads/next')
    assert.throws(() => verifyOrca(p), /工作树/)
    writeFileSync(head, 'ref: refs/heads/test')
    writeFileSync(join(root, 'settings/scopes.yml'), 'roles:\n  dev: app/**\nreadonly: app/**')
    assert.throws(() => verifyOrca(p), /规则/)
    await assert.rejects(() => new OrcaBridge('').list(), /未找到/)
  } finally {
    db.close()
  }
})
test('MCP 同一连接 · 核对岗位、缺权、内容检索、越界目录与实时撤销', async () => {
  const { lib, p, dir, bank, db, runner } = await setup()
  const file = join(dir, 'endpoint.cjs')
  await build({
    entryPoints: ['src/desktop/client-tools.ts'],
    outfile: file,
    platform: 'node',
    bundle: true,
    format: 'cjs',
    logLevel: 'silent',
  })
  const access = new ClientAccess(runner, dir, file, dir, dir)
  const r = await bank.create(card)
  await lib.action(r.id, 'enable')
  const connect = { projectId: p.id, role: 'frontend' as const }
  const info = await access.enable({
    ...connect,
    workspaceOnly: true,
    resourceIds: [r.id, widgetId],
    sources: [],
  })
  assert.equal(existsSync(join(p.path, '.agents')), false)
  const conf = Object.values(JSON.parse(info.configs.orca).mcpServers)[0] as {
    command: string
    args: string[]
  }
  for (const cwd of [dir, p.path]) {
    const child = spawn(conf.command, conf.args, { cwd, windowsHide: true, stdio: 'pipe' })
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
    let i = 0
    async function send(method: string, params: object, notification = false) {
      child.stdin.write(
        JSON.stringify({ jsonrpc: '2.0', id: notification ? undefined : ++i, method, params }) + '\n',
      )
      if (!notification) return JSON.parse((await lines.next()).value!).result
    }
    const call = (name: string, args: object) => send('tools/call', { name, arguments: args })
    try {
      await send('initialize', { protocolVersion: '2025-11-25' })
      await send('notifications/initialized', {}, true)
      assert.equal((await send('tools/list', {})).tools.length, 9)
      if (cwd !== p.path) {
        assert.ok((await call('adw_list', {})).isError)
        continue
      }
      const hits = await call('adw_recommend', { query: '港区设备表格' })
      assert.match(hits.content[0].text, /DataTable/)
      assert.doesNotMatch(hits.content[0].text, /前端自动化开发/)
      assert.match((await call('adw_standards', { query: '行索引' })).content[0].text, /唯一键/)
      assert.match((await call('adw_acceptance', { query: '港区设备' })).content[0].text, /翻页时/)
      assert.ok((await call('adw_read', { id: primaryId, path: 'SKILL.md' })).isError)
      assert.ok((await call('adw_list', { projectId: 'other' })).isError)
      assert.equal(access.overview().length, 1)
      assert.match((await call('adw_read', { id: r.id, path: 'README.md' })).content[0].text, /行索引/)
      const marks = assetReceipts(dir, db, r.id)
      assert.equal(marks.length, 3)
      assert.doesNotMatch(JSON.stringify(marks), /行索引|翻页时/)
      await access.revoke(connect)
      assert.deepEqual(access.overview(), [])
      assert.ok((await call('adw_recommend', { query: '设备' })).isError)
      assert.ok((await call('adw_read', { id: r.id, path: r.entry })).isError)
    } finally {
      child.stdin.end()
      child.kill()
    }
  }
  db.close()
})
