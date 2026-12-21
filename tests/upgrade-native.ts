import { appVersion } from '../src/shared/release'
import { Store } from '../src/desktop/store'
import { detectProject } from '../src/desktop/projects'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import assert from 'node:assert/strict'
import { openApp, profile } from './app'
import { active } from '../src/shared/model'

const legacy = resolve(process.env.ADW_V3_EXE || 'delivery/0.3.0/win-unpacked/AI Development Workspace.exe')
if (process.env.ADW_V3_EXE) assert.ok(existsSync(legacy), '指定的历史程序不存在。')
const current = process.env.ADW_EXE
const dir = profile('verify')
console.log('0.3.0 → ' + appVersion + ' 后台需求迁移验证', dir)
const folder = join(dir, '旧项目')
mkdirSync(folder)
let previous = ''
let project = ''
if (existsSync(legacy)) {
  process.env.ADW_EXE = legacy
  const first = await openApp(dir)
  try {
    const { win, button, nextChoice } = first
    await win.locator('aside').getByRole('button', { name: 'AI 与设置' }).click()
    await nextChoice(resolve('tests/fixture/codex.js'))
    await button('指定路径').click()
    await button('使用并检测').click()
    await win.getByText('codex-cli SIMULATION', { exact: true }).waitFor()
    await win.locator('aside').getByRole('button', { name: '工作台', exact: true }).click()
    await nextChoice(folder)
    await button('添加项目').first().click()
    await win.getByLabel(/，选择项目/).waitFor()
    const s = await win.evaluate(() => window.workspace.call('state'))
    assert.equal(s.version, '0.3.0')
    project = s.projects[0].id
    previous = await win.evaluate(
      (projectId) =>
        window.workspace.call('start', {
          mode: 'develop',
          projectId,
          request: '你好',
          acceptance: [],
          resourceIds: [],
          provider: 'codex',
        }),
      project,
    )
    let old = await win.evaluate((id) => window.workspace.call('task', id), previous)
    const deadline = Date.now() + 35000
    while (active(old.status) && Date.now() < deadline) {
      await win.waitForTimeout(300)
      old = await win.evaluate((id) => window.workspace.call('task', id), previous)
    }
    assert.equal(old.status, 'blocked')
    assert.equal(old.input.destination, undefined)
    assert.deepEqual(old.input.acceptance, ['你好'])
  } finally {
    await first.app.close()
    if (current) process.env.ADW_EXE = current
    else delete process.env.ADW_EXE
  }
} else {
  console.log('模拟 0.3.0 保存数据，不使用旧版二进制')
  mkdirSync(join(dir, 'state'))
  const db = new Store(join(dir, 'state/workspace.sqlite'))
  const p = detectProject(folder)
  const time = Date.now()
  project = p.id
  previous = 'legacy-1'
  db.set('project', p.id, p)
  db.set('setting', 'codex', resolve('tests/fixture/codex.js'))
  db.saveTask({
    id: previous,
    dir,
    project: p,
    status: 'blocked',
    title: '你好',
    created: time,
    updated: time,
    resources: [],
    history: [],
    input: {
      projectId: p.id,
      provider: 'codex',
      mode: 'develop',
      request: '你好',
      acceptance: ['你好'],
      resourceIds: [],
    },
    attempts: [
      {
        seq: 1,
        provider: 'codex',
        dir,
        status: 'blocked',
        prompt: '你好',
        reply: '模拟旧版待补充需求',
        start: time,
        end: time,
        changes: [],
        checks: [],
      },
    ],
  })
  db.close()
}
let next = '',
  thread = ''
for (let round = 0; round < 2; round++) {
  const { app, win, button } = await openApp(dir)
  try {
    await app.evaluate(({ shell }) => {
      const links: string[] = []
      Object.assign(globalThis, { links })
      shell.openExternal = async (link) => {
        links.push(link)
      }
    })
    const urls = () => app.evaluate(() => (globalThis as { links?: string[] }).links || [])
    const state = () => win.evaluate(() => window.workspace.call('state'))
    const task = (id: string) => win.evaluate((id) => window.workspace.call('task', id), id)
    const s = await state()
    assert.equal(s.version, appVersion)
    assert.equal(s.projects[0].id, project)
    assert.equal(s.projects[0].path, folder)
    assert.equal(s.tasks.length, round + 1)
    assert.equal((await task(previous)).status, 'blocked')
    assert.equal((await task(previous)).attempts.length, 1)
    assert.equal((await urls()).length, 0)
    if (!round) {
      await win.locator('.task-row').first().click()
      await button('在 Codex 新建对话').click()
      assert.equal(await win.getByLabel('发送内容').inputValue(), '你好')
      assert.equal(await win.getByLabel('本轮操作').inputValue(), 'analyze')
      assert.equal((await urls()).length, 0)
      assert.equal((await state()).tasks.length, 1)
      await button('新建并发送').click()
      await button('发到原对话').waitFor({ timeout: 25000 })
      next = (await state()).tasks[0].id
      assert.notEqual(next, previous)
      const result = await task(next)
      assert.equal(result.status, 'replied')
      thread = result.attempts[0].conversation!.id!
      assert.equal((await urls()).length, 1)
    } else {
      await win.locator('.task-row').first().click()
      await button('打开原对话').click()
      await win.getByText('已请求打开原对话，没有重新发送需求。', { exact: true }).waitFor()
      assert.deepEqual(await urls(), ['codex://threads/' + thread])
      assert.equal((await task(next)).attempts.length, 1)
      assert.equal(JSON.parse(readFileSync(join(dir, 'fixture-' + thread + '.json'), 'utf8')).turns.length, 1)
      console.log('通过 · 旧项目与待处理记录保留，草稿不自动提交，重启后仍可定位同一原生对话')
    }
  } finally {
    await app.close()
  }
}
