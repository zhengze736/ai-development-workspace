import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { Store } from '../src/desktop/store'
import { detectProject } from '../src/desktop/projects'
import { openApp, profile, noOverflow } from './app'
const dir = profile('verify')
console.log('工作台验证 · 模拟客户端与对话，真实本机资料工具', dir)
const cwd = join(dir, '作业区 B')
mkdirSync(cwd)
mkdirSync(join(dir, 'state'))
const project = detectProject(cwd)
const db = new Store(join(dir, 'state/workspace.sqlite'))
db.set('setting', 'codex', resolve('tests/fixture/codex.js'))
db.set('project', project.id, project)
const old = '01928e6a-ac87-76e8-a76a-71456d33b541',
  id = old.slice(0, -1) + '2'
function seed(thread: string, name: string, more = false) {
  const data = {
    id: thread,
    cwd,
    name,
    updatedAt: Math.floor(Date.now() / 1000),
    turns: [
      {
        id: 'turn1',
        status: 'completed',
        startedAt: Math.floor(Date.now() / 1000),
        items: [
          { type: 'userMessage', content: [{ type: 'text', text: name }] },
          { type: 'agentMessage', phase: 'final_answer', text: '客户端已完成第一版设计稿。' },
        ],
      },
      ...(more
        ? [
            {
              id: 'turn2',
              status: 'completed',
              startedAt: Math.floor(Date.now() / 1000),
              items: [
                { type: 'userMessage', content: [{ type: 'text', text: '完善交互反馈' }] },
                { type: 'agentMessage', phase: 'final_answer', text: '第二轮已更新交互反馈。' },
              ],
            },
          ]
        : []),
    ],
  }
  writeFileSync(join(dir, 'fixture-' + thread + '.json'), JSON.stringify(data))
}
seed(old, '设计一下项目的设计稿')
seed(id, '原生客户端需求')
const title = '设计一下项目的设计稿',
  started = Date.now()
const reason = '遇到需要本人确认的操作，工作台未批准。请到 Codex 原对话中处理。'
db.saveTask({
  id: 'older',
  status: 'failed',
  created: started,
  updated: started,
  title,
  project,
  dir,
  history: [],
  resources: [],
  input: {
    projectId: project.id,
    request: title,
    mode: 'develop',
    provider: 'codex',
    destination: 'desktop',
    role: 'ui',
    acceptance: [title],
    resourceIds: [],
  },
  attempts: [
    {
      seq: 1,
      dir,
      status: 'failed',
      start: started,
      end: started,
      conversation: {
        id: old,
        provider: 'codex',
        turn: 'turn1',
        sent: true,
        released: true,
        warning: reason,
      },
      reply: '',
      prompt: title,
      provider: 'codex',
      reason,
      checks: [],
      changes: [{ type: '新增', path: 'desk.html' }],
    },
  ],
})
db.close()
for (const round of [0, 1]) {
  const { app, win, button, resize, checkA11y, screenshot, errors } = await openApp(dir, true)
  const state = () => win.evaluate(() => window.workspace.call('state'))
  const menu = (name: string) => win.locator('aside').getByRole('button', { name, exact: true })
  const shot = async (name: string) => {
    await noOverflow(win)
    await win.evaluate(() => document.fonts.ready)
    if (process.env.ADW_EXE) await screenshot(name)
    else {
      const mask = await win.addStyleTag({
        content:
          '.toast{display:none!important}.path>span,.access-preview code,.access-config pre,.dialog-body .wrap-anywhere,.confirm-card small{color:transparent!important;text-shadow:none!important;background:#e5e8f3!important;border-radius:5px}',
      })
      try {
        await win.screenshot({ path: join(dir, name + '.png'), scale: 'css', animations: 'disabled' })
      } finally {
        await mask.evaluate((e) => e.parentNode?.removeChild(e))
      }
    }
    assert.deepEqual(
      (await checkA11y(name)).filter((x) => ['serious', 'critical'].includes(x.impact)),
      [],
    )
  }
  try {
    await app.evaluate(() => Reflect.set(globalThis, '__name', (value: unknown) => value))
    await app.evaluate(({ shell }) => {
      const links: string[] = []
      Reflect.set(globalThis, 'adwLinks', links)
      shell.openExternal = async (url) => {
        links.push(url)
      }
    })
    const urls = () => app.evaluate(() => Reflect.get(globalThis, 'adwLinks') as string[])
    if (!round) {
      await win.locator('.task-row').first().click()
      await win.getByText('已从 Codex 读回回复', { exact: true }).waitFor()
      await win.getByText('客户端已完成第一版设计稿。', { exact: true }).waitFor()
      await shot('50-recovered')
      await button('打开原对话').click()
      await win.getByText('已请求打开原对话，没有重新发送需求。').waitFor()
      assert.deepEqual(await urls(), ['codex://threads/' + old])
      await button('删除任务').click()
      await button('取消').click()
      assert.equal((await state()).tasks.length, 1)
      await button('删除任务').click()
      await button('移入回收站').click()
      await button('回收站 · 1').waitFor()
      assert.equal((await state()).tasks.length, 0)
      assert.ok(existsSync(join(dir, 'fixture-' + old + '.json')))
      await menu('工作台').click()
      await button('客户端接入').click()
      await button('启用本项目岗位').waitFor()
      await win.getByLabel('接入岗位').selectOption('ui')
      await win.locator('dialog code').filter({ hasText: 'adw-ui' }).waitFor()
      await shot('51-roles')
      await button('启用本项目岗位').click()
      await win.getByText(/本机 MCP 已响应/).waitFor()
      const skill = join(cwd, '.agents/skills/adw-ui/SKILL.md')
      assert.ok(existsSync(skill))
      await win.getByLabel('客户端草稿').fill('给项目设计一个简洁的文件列表')
      await button('打开 Codex 草稿').click()
      await win.getByText(/已请求打开 Codex 项目草稿/).waitFor()
      const url = new URL((await urls())[1])
      assert.equal(url.searchParams.get('path'), cwd)
      assert.match(url.searchParams.get('prompt')!, /adw-ui/)
      assert.equal((await state()).tasks.length, 0)
      await win.getByLabel('接入客户端').selectOption('antigravity')
      await button('打开 Antigravity 草稿').waitFor()
      await win.getByLabel('接入客户端').selectOption('deepseek')
      await button('复制并打开 DeepSeek').waitFor()
      await win.getByLabel('接入客户端').selectOption('codex')
      await win.getByText('本机工具与 MCP 配置').click()
      await button('检测本机工具').click()
      await win.getByText(/本机 MCP 已响应/).waitFor()
      await shot('52-tools')
      await button('停用接入').click()
      await win.locator('dialog').getByRole('button', { name: '停用接入', exact: true }).click()
      await win.locator('dialog').waitFor({ state: 'hidden' })
      assert.ok(!existsSync(skill))
      await button('关联 Codex 对话').click()
      await win.locator('.thread-picker button').filter({ hasText: '原生客户端需求' }).click()
      await shot('53-attach')
      await button('确认关联').click()
      await button('发起本地复核').waitFor()
      assert.equal((await state()).tasks[0].status, 'tracking')
      seed(id, '原生客户端需求', true)
      await button('刷新对话').click()
      await win.getByText('第二轮已更新交互反馈。').waitFor()
      await shot('54-follow')
      writeFileSync(join(cwd, 'desk.html'), '<h1>文件列表</h1>')
      await button('发起本地复核').click()
      await win.getByPlaceholder('请填写可实际核实的结果').fill('确认文件列表标题')
      await button('比对并送验').click()
      await button('逐项验收').waitFor()
      await button('改动 1').click()
      await win.getByText('desk.html', { exact: true }).waitFor()
      await button('验收').click()
      await button('逐项验收').click()
      assert.ok(await button('确认已验收').isDisabled())
      await win.locator('dialog .checkrow').first().click()
      await win.getByPlaceholder(/记录验证环境/).fill('已核对页面文件和标题')
      await button('确认已验收').click()
      await button('交付与回滚').last().waitFor()
      await win.locator('dialog').waitFor({ state: 'hidden' })
      assert.equal((await state()).tasks[0].status, 'accepted')
      assert.equal((await urls()).length, 2)
    } else {
      const s = await state()
      assert.equal(s.tasks[0].status, 'accepted')
      assert.equal(s.trash.length, 1)
      await resize(960, 660)
      await shot('55-home-small')
      await menu('全部任务').click()
      await button('回收站 · 1').click()
      await shot('56-trash-small')
      await button('恢复任务').click()
      await win.getByText('回收站为空').waitFor()
      await button('返回全部任务').click()
      await shot('57-tasks-small')
      await win
        .locator('.task-entry')
        .filter({ hasText: '原生客户端需求' })
        .getByRole('button', { name: '删除任务' })
        .click()
      await button('移入回收站').click()
      await button('回收站 · 1').waitFor()
      await win.locator('.task-row').first().click()
      await win.getByText('已从 Codex 读回回复').waitFor()
      await shot('58-recovered-small')
      await win.getByText('待核对回复', { exact: true }).waitFor()
      assert.equal(readFileSync(join(cwd, 'desk.html'), 'utf8'), '<h1>文件列表</h1>')
      assert.equal((await state()).tasks.length, 1)
      assert.equal((await urls()).length, 0)
      await menu('项目').click()
      await win.getByText('作业区 B', { exact: true }).first().click()
      await button('跟进本地开发').click()
      await win.getByLabel('跟进标题').fill('优化筛选')
      await win.getByLabel('开发客户端').selectOption('antigravity')
      await button('记录当前版本').click()
      await button('发起本地复核').waitFor()
      assert.equal(await button('打开原对话').count(), 0)
      assert.equal((await state()).tasks[0].provider, 'antigravity')
      await shot('59-track-project')
      await menu('AI 与设置').click()
      await button('版本更新').click()
      await win.getByPlaceholder('用户名/仓库名').fill('https://example.com/owner/app')
      await button('保存来源').click()
      await win.getByText(/请填写 GitHub 公开仓库/).waitFor()
      await win.getByPlaceholder('用户名/仓库名').fill('example-owner/workspace')
      await button('保存来源').click()
      await win.getByText('已保存更新来源。').waitFor()
      await shot('60-update')
      assert.equal((await urls()).length, 0)
    }
    assert.deepEqual(errors, [])
  } catch (error) {
    await screenshot('50-error')
    console.log(
      '页面状态',
      (await win.locator('main,dialog').allTextContents()).join(' ').slice(-430),
      errors,
    )
    throw error
  } finally {
    await app.close()
  }
}
console.log('通过 · 原回复找回、岗位及直接草稿、关联、外部新消息、比对验收与回收站。')
