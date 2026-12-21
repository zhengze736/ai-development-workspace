import { mkdtempSync, readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { strict as assert } from 'node:assert'
import { Store } from '../src/desktop/store'
import { Projects } from '../src/desktop/projects'
import { Library } from '../src/desktop/library'
import { Runner } from '../src/desktop/runner'
import { execute, detectEngine } from '../src/desktop/processes'
import { ensure } from '../src/desktop/files'
import { starters, type Starter } from '../src/shared/workspace'
import { guideFiles } from '../src/shared/knowledge'
import { CodeGraph } from '../src/desktop/codegraph'
const root = mkdtempSync(join(ensure(resolve('verification')), 'graph-v3-'))
console.log(root)
const db = new Store(join(root, 'ledger.sqlite'))
const lib = new Library(db, join(root, '工作区'), resolve('resources'))
await lib.init()
const source = process.env.ADW_PORTABLE_GRAPH || resolve('.local/codegraph-1.6.7/runtime')
const env = { home: root, appData: root, source, isolated: true }
const runner = new Runner(
  db,
  lib,
  new Projects(db, lib),
  await detectEngine(resolve('tests/fixture/codex.js')),
  () => {},
  async () => {
    throw Error('web checks not selected')
  },
  execute,
  env,
)
const intel = runner.knowledge
const state = await intel.detect()
assert.equal(state.bundled, true)
assert.equal(state.graphVersion, '1.6.7')
const report: Record<string, unknown> = {}
try {
  for (const type of Object.keys(starters) as Starter[]) {
    const p = runner.factory.create({ name: '独立工程 ' + type, type, parent: root })
    for (const name of guideFiles) assert.ok(existsSync(join(p.path, name)))
    const result = await intel.sync(p)
    console.log(type, result.state, result.nodes, result.edges, result.languages, result.info.slice(0, 125))
    assert.ok(['ready', 'empty'].includes(result.state))
    if (type === 'backend') {
      const run = await execute({
        file: process.execPath,
        cwd: p.path,
        args: ['--test', 'tests/health.test.mjs'],
      })
      assert.equal(run.code, 0, run.err)
      const matches = await intel.query(p, 'healthStatus')
      assert.ok(matches.some((x) => x.file === 'src/health.mjs'))
      assert.ok(
        matches.some((x) => x.links?.some((r) => r.relation === '调用方' && r.file === 'src/server.mjs')),
      )
      const context = await intel.context(
        p,
        '检查 healthStatus 的调用关系',
        [],
        new AbortController().signal,
        'develop',
      )
      assert.ok(
        context.symbols.some((s) => s.file === 'src/health.mjs'),
        JSON.stringify(context),
      )
      appendFileSync(join(p.path, 'src/health.mjs'), '\nexport function connectionLabel(){return "local"}\n')
      const update = await intel.sync(p)
      assert.equal(update.state, 'ready')
      const delta = await intel.query(p, 'connectionLabel')
      assert.ok(delta.some((v) => v.file === 'src/health.mjs'))
      report.backendDetail = {
        healthTest: run.code,
        initial: matches,
        context: context.symbols,
        changedSymbol: delta,
      }
    }
    if (type === 'ue') {
      const descriptor = JSON.parse(readFileSync(join(p.path, 'Workspace.uproject'), 'utf8'))
      assert.equal(descriptor.Modules[0].Name, 'Workspace')
      assert.ok(result.languages.includes('cpp') || result.languages.includes('csharp'))
    }
    if (['ui', 'product', 'blank'].includes(type)) assert.equal(result.state, 'empty')
    report[type] = result
    writeFileSync(join(root, 'report.json'), JSON.stringify(report, null, 2))
  }
  const installed = new CodeGraph(source, execute, true)
  const entry = await installed.detect()
  const target = join(root, '旧版兼容工程')
  mkdirSync(target)
  writeFileSync(join(target, 'port.ts'), 'export const stationName = "port"')
  const legacy = await installed.sync(target)
  const symbols = await installed.search(target, 'stationName', 'symbol')
  assert.ok(symbols.some((x) => x.file === 'port.ts'))
  report.local = { version: entry?.version, state: legacy.state, symbols }
  console.log('local', entry?.version, legacy.state)
  const independent = join(root, '独立工具 中文目录')
  mkdirSync(independent)
  const copied = await intel.tools.install('graph', independent, undefined, fetch, lib.folder('memory'))
  assert.equal(copied.bundled, false)
  assert.equal(copied.graphVersion, '1.6.7')
  assert.ok(copied.graph.startsWith(independent))
  const probe = await intel.tools.graph.search(join(root, '独立工程 backend'), 'connectionLabel', 'symbol')
  assert.ok(probe.some((s) => s.name.includes('connectionLabel')))
  report.independent = { version: copied.graphVersion, works: true }
  console.log('independent copy verified')
  writeFileSync(join(root, 'report.json'), JSON.stringify(report, null, 2))
} finally {
  db.close()
}
