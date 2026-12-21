import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { Store } from '../src/desktop/store'
import { defaults } from '../src/shared/workspace'
import { openApp, profile, noOverflow } from './app'
const dir = profile('verify')
console.log('模拟同名任务与旧摘要', dir)
const project = {
  name: 'test-001',
  id: 'test001',
  path: join(dir, 'test-001'),
  updated: 1,
  stack: '本地工程',
  vcs: '文件夹',
  branch: '',
}
mkdirSync(project.path)
mkdirSync(join(dir, 'state'))
const db = new Store(join(dir, 'state/workspace.sqlite'))
db.set('project', project.id, project)
db.set('setting', 'options', { ...defaults, provider: 'codex' })
const names = ['Antigravity', 'Antigravity', 'DeepSeek', 'Codex', '本地模型', '客户端未记录']
const clients = ['antigravity', 'antigravity', 'deepseek', 'codex', 'local', undefined]
for (const [n, provider] of clients.entries()) {
  const id = 'task-' + n
  const title = n === 4 ? '长任务标题 · ' + '设备告警查询及交互联动'.repeat(13) : '你好'
  const status = n === 4 ? 'review' : n === 5 ? 'replied' : n < 2 ? 'failed' : 'blocked'
  const updated = Date.now() - n * 3600000
  const input = {
    provider,
    projectId: project.id,
    request: title,
    mode: 'develop',
    acceptance: [],
    resourceIds: [],
  }
  const last = {
    seq: 1,
    provider,
    status,
    checks: [],
    prompt: title,
    reply: '模拟验证',
    changes: [],
    start: updated,
    end: updated,
  }
  db.set('task', id, {
    id,
    title,
    project,
    input,
    status,
    created: updated,
    updated,
    resources: [],
    history: [],
    attempts: [last],
    dir: project.path,
  })
  db.set('summary', id, {
    id,
    title,
    status,
    updated,
    created: updated,
    project: project.name,
    projectId: project.id,
    mode: input.mode,
    checks: n === 2 ? 2 : 0,
    passed: n === 2 ? 1 : 0,
    ...(n === 4 ? { provider } : {}),
  })
}
db.close()
const { win, app, button, resize, checkA11y, screenshot, errors } = await openApp(dir, true)
const nav = (name: string) => win.locator('aside').getByRole('button', { name, exact: true })
const tags = win.locator('.task-row .task-client')
const search = win.getByLabel('搜索任务', { exact: true })
const read = async (expected: string[]) => {
  await tags.first().waitFor()
  assert.deepEqual(await tags.allTextContents(), expected)
  const clipped = await tags.evaluateAll((nodes) =>
    nodes
      .filter((t) => {
        const rect = t.getBoundingClientRect()
        const row = t.closest('.task-row')!.getBoundingClientRect()
        const status = t.closest('.task-row')!.querySelector('.tag')!.getBoundingClientRect()
        const title = t.previousElementSibling!.getBoundingClientRect()
        return (
          rect.width === 0 ||
          t.scrollWidth > t.clientWidth + 1 ||
          rect.x < row.x ||
          rect.right > status.x ||
          title.right > rect.x ||
          title.width === 0
        )
      })
      .map((n) => n.textContent),
  )
  assert.deepEqual(clipped, [])
  await noOverflow(win)
}
const shot = async (name: string) => {
  if (process.env.ADW_EXE) await screenshot(name)
  else await win.screenshot({ path: join(dir, name + '.png'), animations: 'disabled', scale: 'css' })
}
try {
  await read(names.slice(0, 5))
  await shot('recent')
  await nav('全部任务').click()
  await read(names)
  await shot('tasks')
  assert.deepEqual(await checkA11y('clients'), [])
  await search.fill('  test-001  dEePsEeK ')
  await read(['DeepSeek'])
  await search.fill('反重力')
  await read(['Antigravity', 'Antigravity'])
  await search.fill('codex')
  await read(['Codex'])
  await button('需处理').click()
  await read(['Codex'])
  await win.locator('.task-row').first().click()
  await win.getByText('执行信息', { exact: true }).waitFor()
  await nav('待验收 1').click()
  await read(['本地模型'])
  await search.fill('local-no-match')
  assert.equal(await tags.count(), 0)
  await nav('项目').click()
  await win.locator('main .asset').first().click()
  await read(names)
  await shot('project')
  await win.keyboard.press('Control+k')
  await win.getByPlaceholder('搜索项目、任务或资料').fill('deepseek')
  assert.equal(await win.locator('.search-results button').filter({ hasText: '你好' }).count(), 1)
  await win.keyboard.press('Escape')
  await resize(960, 660)
  await nav('工作台').click()
  await read(names.slice(0, 5))
  await win.evaluate(() => {
    document.querySelector<HTMLElement>('.shell')!.style.setProperty('--adw-scale', '1.2')
    document.querySelector('.shell')!.classList.add('compact')
  })
  await read(names.slice(0, 5))
  await shot('small')
  await nav('全部任务').click()
  await read(names)
  assert.deepEqual(errors, [])
  console.log('通过 最近、全部、项目、待验收、搜索、同名历史、长标题、窄窗口与无障碍检查')
  writeFileSync(join(dir, 'client-report.json'), JSON.stringify({ fixtures: true, names, errors }))
} finally {
  await app.close()
}
