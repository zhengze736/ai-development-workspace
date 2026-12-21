// Optional integration suite. Uses temporary projects and npm packages, never a model account.
import { openApp, profile } from './app'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { join, basename } from 'node:path'
import { execFileSync } from 'node:child_process'
import { findNpm } from '../src/desktop/processes'
import { active, type Project } from '../src/shared/model'

const dir = process.env.ADW_MATRIX_RESUME || profile('verify')
if (!basename(dir).startsWith('adw-verify-') || !existsSync(join(dir, 'TEST_PROFILE')))
  throw Error('需要隔离的测试目录')
const file = (name: string) => readFileSync(join('tests/fixture/coordination', name + '.fixture'), 'utf8')
const ui = join(dir, 'Vue 验收'),
  react = join(dir, 'React CRACO 验收'),
  api = join(dir, 'Node 测试服务')
console.log('Matrix', dir)
const code = file('vue-entry.js'),
  source = file('server.mjs')
    .replace(
      '  const list=rows',
      "  if(url.searchParams.get('area')==='东区')await new Promise(r=>setTimeout(r,800))\n  const list=rows",
    )
    .replace('createServer((req,res)=>', 'createServer(async(req,res)=>')
const put = (path: string, name: string, raw: string) => writeFileSync(join(path, name), raw, 'utf8')
for (const path of [ui, react, api]) mkdirSync(join(path, 'src'), { recursive: true })
for (const path of [ui, react]) {
  const vue = path === ui
  const deps = vue
    ? { vue: '3.5.47', vite: '8.4.3' }
    : {
        react: '18.2.0',
        'react-dom': '18.2.0',
        'react-scripts': '5.0.1',
        '@craco/craco': '6.4.3',
        'craco-less': '2.0.0',
        less: '4.1.3',
      }
  put(
    path,
    'package.json',
    JSON.stringify({
      name: vue ? 'vue-matrix-local' : 'craco-matrix-local',
      private: true,
      version: '1.0.0',
      scripts: { build: vue ? 'vite build' : 'craco build' },
      dependencies: deps,
      browserslist: ['last 2 Chrome versions'],
    }),
  )
  const body =
    '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>隔离数据测试</title></head><body><div id="app"></div>'
  if (vue) {
    put(path, 'index.html', body + '<script type="module" src="/src/index.js"></script></body></html>')
    put(path, 'src/index.js', code)
  } else {
    mkdirSync(join(path, 'public'), { recursive: true })
    put(path, 'public/index.html', body + '</body></html>')
    put(path, 'src/index.js', file('react18-entry.js'))
    put(path, 'src/style.less', '@ink:#0d3151;main{color:@ink;padding:2rem;h1{font-size:28px}}')
    put(path, 'craco.config.js', "module.exports = {plugins:[{plugin:require('craco-less')}]}")
  }
  if (!existsSync(join(path, 'node_modules', '.bin', vue ? 'vite.cmd' : 'craco.cmd'))) {
    execFileSync(
      process.execPath,
      [
        findNpm(process.execPath),
        'install',
        '--legacy-peer-deps',
        '--ignore-scripts',
        '--no-audit',
        '--no-fund',
        '--prefer-offline',
      ],
      { cwd: path, windowsHide: true, timeout: 510000 },
    )
  }
  console.log('Installed', basename(path))
}
put(api, 'src/server.mjs', source)
const { app, win, nextChoice, errors } = await openApp(dir)
try {
  const state = () => win.evaluate(() => window.workspace.call('state'))
  async function add(path: string) {
    const prior = (await state()).projects.find((p) => p.path === path)
    if (prior) return prior
    await nextChoice(path)
    return win.evaluate(async () =>
      window.workspace.call('project', await window.workspace.call('choose', { kind: 'dir' })),
    )
  }
  const vue = await add(ui),
    legacy = await add(react),
    back = await add(api)
  const report: unknown[] = []
  async function run(f: Project, label: string, steps: string, n = 13, owner?: 'frontend' | 'backend') {
    await win.evaluate(
      ([projectId, backendId]) =>
        window.workspace.call('saveTeam', { projectId, backendId, title: '迁移测试' }),
      [f.id, back.id],
    )
    const d = await win.evaluate((x) => window.workspace.call('roomPlan', x), {
      projectId: f.id,
      mode: 'develop' as const,
      role: 'frontend' as const,
      provider: 'codex' as const,
      resourceIds: [],
      request: label,
      acceptance: ['真实联调，检查样本总量'],
    })
    assert.equal(d.root, f === legacy ? 'build' : 'dist')
    const id = await win.evaluate((x) => window.workspace.call('roomStart', x), {
      token: d.token,
      approved: true,
      criteria: d.criteria,
      contract: '只读的本机查询',
      ui: '核对清单与总数',
      steps,
      root: d.root,
      path: '/#/devices',
      prefix: '/api',
      service: d.service,
      responseCheck: 'GET /api/devices total = ' + n,
      frontend: 'src',
      backend: 'src',
      writers: { frontend: 'codex' as const, backend: 'codex' as const },
      reviewers: [],
      required: [],
      testFront: false,
      testBack: false,
      manual: true,
      writeApi: false,
      parallel: false,
      wide: true,
      allowRepair: false,
      budget: 1,
      minutes: 6,
    })
    const read = () => win.evaluate((key) => window.workspace.call('task', key), id)
    let t = await read()
    for (let i = 0; active(t.status) && i < 400; i++) {
      await win.waitForTimeout(550)
      t = await read()
    }
    const a = t.attempts.at(-1)!,
      g = t.group!
    console.log('Check', label, t.status, g.owner, g.traces.length, a.reason || '')
    if (t.status !== (owner ? 'blocked' : 'review') || g.owner !== owner)
      console.log(a.checks.map((x) => [x.name, x.status, x.detail.slice(-250)]))
    assert.equal(g.calls.length, 0)
    assert.equal(t.status, owner ? 'blocked' : 'review')
    assert.equal(g.owner, owner)
    if (!owner) assert.equal(g.traces.filter((t) => t.observation?.matches).length, 2)
    report.push({
      label,
      status: t.status,
      owner: g.owner,
      version: g.revision,
      checks: a.checks.map((k) => [k.name, k.status]),
      requests: g.traces,
    })
    put(dir, 'matrix-results.json', JSON.stringify(report, null, 2))
    return id
  }
  const query = '看到 共 13 台'
  const full = [
    query,
    '点击 勾选 D01',
    '已选中 勾选 D01',
    '点击 西区',
    '看到 共 2 台',
    '看到 已选 0 台',
    '点击 空区',
    '看到 共 0 台',
    '看到 没有设备',
  ].join('\n')
  const good = await run(vue, 'Vue 数据、切区与空态', full)
  const [page] = await Promise.all([
    app.waitForEvent('window', { timeout: 30000 }),
    win.evaluate((key) => window.workspace.call('roomPreview', key), good),
  ])
  await page.getByText('共 13 台', { exact: false }).waitFor()
  await page.getByRole('button', { name: '东区' }).click()
  await page.getByRole('button', { name: '西区' }).click()
  await page.getByText('共 2 台', { exact: false }).waitFor()
  await page.waitForTimeout(1100)
  assert.match(await page.locator('main').innerText(), /西区，共 2 台/)
  await page.screenshot({ path: join(dir, 'vue-real.png') })
  await page.close()
  put(ui, 'src/index.js', code.replace('total.value=data.total', 'total.value=data.items.length'))
  await run(vue, '仅前端错误，用分页条数代替总数', query, 13, 'frontend')
  put(ui, 'src/index.js', code)
  put(api, 'src/server.mjs', source.replace('total:list.length', 'total:list.reduce((v,x)=>v+x.alarms,0)'))
  await run(vue, '后端错误，用告警数代替设备数', query, 13, 'backend')
  put(api, 'src/server.mjs', source.replace('total:list.length', 'count:list.length'))
  await run(vue, '后端变更字段名未对齐', query, 13, 'backend')
  put(api, 'src/server.mjs', source.replace('length:13', 'length:8'))
  await run(vue, '更换服务数据为八台，前端响应随之更新', '看到 共 8 台', 8)
  put(api, 'src/server.mjs', source)
  await run(vue, '恢复既定接口并回归复测', full)
  await run(legacy, 'React 18，CRACO，Less，静态根目录和路由', '看到 /devices\n看到 共 13 台，当前页 10 台')
  assert.deepEqual(errors, [])
  console.log('PASS Vue, React/CRACO, local service, 3 detected regressions, 0 model calls')
} finally {
  await app.close()
}
