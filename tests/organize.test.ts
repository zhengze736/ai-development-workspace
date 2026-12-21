import test from 'node:test'
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import {
  existsSync,
  mkdtempSync,
  writeFileSync,
  readFileSync,
  appendFileSync,
  createWriteStream,
} from 'node:fs'
import { ZipFile } from 'yazl'
import { pipeline } from 'node:stream/promises'
import { Assets } from '../src/desktop/assets'
import { Library } from '../src/desktop/library'
import { Store } from '../src/desktop/store'
import { Projects } from '../src/desktop/projects'
import { Runner } from '../src/desktop/runner'
import { ensure } from '../src/desktop/files'
import { detectEngine, type Execute } from '../src/desktop/processes'
import { guidanceFile, similarAssets } from '../src/shared/organize'
import { Organizer, modelDraft, sanitizedText } from '../src/desktop/organizer'
import { recommend } from '../src/shared/assets'
import { buildPrompt } from '../src/desktop/instructions'
import { exportArchive } from '../src/desktop/archives'
const root = mkdtempSync(join(ensure(resolve('verification')), 'adw-ai-'))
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

const advice = {
  name: '按设备编号保留选择',
  role: 'frontend',
  category: '技术规范',
  tags: '设备、表格、分页',
  content: '使用稳定设备编号保存跨页选择。',
  criteria: '翻页后返回检查选中状态。',
  context: '',
  tradeoffs: '',
}
test('约束模型输出，拒绝指令字段、无效岗位、凭据及敏感路径', () => {
  const a = modelDraft(JSON.stringify(advice))
  assert.equal(a.category, '技术规范')
  for (const extra of [
    { name: '../../' },
    { role: 'super' },
    { run: 'cmd' },
    { content: 'password=example123' },
    { content: 'C:\\Users\\demo\\sample' },
    { category: '工作流改进' },
    { tags: ['a'] },
  ]) {
    assert.throws(() => modelDraft(JSON.stringify({ ...advice, ...extra })))
  }
  assert.throws(() => modelDraft('无法判断'))
  assert.equal(
    sanitizedText('仅显示此行\npassword=DEMO_VALUE\nC:\\Users\\demo\\file\n密钥：abc'),
    '仅显示此行',
  )
})
test('Word 只读取正文，忽略其他部件，正文和资料目录均可预览', async () => {
  const x = await setup()
  try {
    const o = new Organizer(x.runner, () => {})
    const file = join(x.dir, '规则.docx')
    const archive = new ZipFile()
    archive.addBuffer(
      Buffer.from(
        '<w:document><w:p><w:t>设备</w:t><w:t>检查</w:t></w:p><w:p><w:t>分页 &amp; 选择</w:t></w:p></w:document>',
      ),
      'word/document.xml',
    )
    archive.addBuffer(Buffer.from('不读取备注'), 'word/comments.xml')
    archive.end()
    await pipeline(archive.outputStream, createWriteStream(file))
    const info = await o.material(file)
    assert.equal(info.text, '设备检查\n分页 & 选择')
    const raw = join(x.dir, '规则.md')
    writeFileSync(raw, '说明\npassword=secretvalue\n保留')
    assert.equal((await o.material(raw)).text, '说明\n保留')
    await assert.rejects(() => o.material(x.p.path))
    await assert.rejects(() => o.material(join(x.dir, '.env')))
  } finally {
    x.db.close()
  }
})
test('AI 整理文件夹和 ZIP 保留原件，整合结果进入实际开发提示和验收，重复内容、变更与过期令牌受控', async () => {
  const x = await setup()
  try {
    const o = new Organizer(x.runner, () => {})
    const dir = ensure(join(x.dir, '组件说明'))
    writeFileSync(join(dir, 'README.md'), '# 原始参考\n参照项目实际组件。')
    writeFileSync(join(dir, 'Grid.vue'), '<template><div>私有示例值</div></template>')
    const incoming = await o.material(dir)
    assert.equal(incoming.kind, 'components')
    assert.ok(!incoming.text.includes('私有示例值'))
    const args = { token: incoming.token!, kind: incoming.kind, draft: modelDraft(JSON.stringify(advice)) }
    const item = await o.save(args)
    assert.ok(!item.enabled)
    assert.equal(existsSync(join(dir, guidanceFile)), false)
    assert.equal(
      readFileSync(join(item.path, item.entry), 'utf8'),
      readFileSync(join(dir, 'README.md'), 'utf8'),
    )
    assert.match(readFileSync(join(item.path, guidanceFile), 'utf8'), /使用稳定设备编号/)
    assert.equal(item.guide?.criteria, advice.criteria)
    await x.lib.action(item.id, 'enable')
    await assert.rejects(() => o.save(args), /过期/)
    const zip = join(x.dir, 'pack.zip')
    await exportArchive(dir, zip)
    assert.equal((await o.material(zip)).duplicate, item.id)
    assert.ok(recommend(x.db.resources(), 'frontend', '分页表格').some((h) => h.id === item.id))
    const id = await x.runner.center.trackProject({
      projectId: x.p.id,
      title: '分页',
      provider: 'codex',
      plan: { role: 'frontend', resourceIds: [item.id], acceptance: ['检查筛选'] },
    })
    await x.runner.center.reviewLocal(id, ['检查筛选'])
    const task = x.db.task(id)
    assert.match(buildPrompt(task, task.attempts[0]), /使用稳定设备编号/)
    appendFileSync(join(dir, 'README.md'), 'v2')
    const preview = await o.material(dir)
    appendFileSync(join(dir, 'README.md'), 'v3')
    await assert.rejects(
      () => o.save({ ...args, token: preview.token!, draft: { ...args.draft, version: '1.1.0' } }),
      /来源已变化/,
    )
  } finally {
    x.db.close()
  }
})
test('验收前不整理，按项目选择模型，自动结果待核对，拒绝私有原始回复、历史重放和过期确认', async () => {
  const e = await setup()
  try {
    let calls = 0
    const simulate: Execute = async (spec) => {
      calls++
      assert.ok(!spec.cwd.includes(e.p.path))
      assert.match(spec.input!, /设备筛选/)
      assert.doesNotMatch(spec.input!, /内部代码|不应发送|不相关资料/)
      for (const k of ['--ephemeral', 'read-only', '--output-schema']) assert.ok(spec.args.includes(k))
      for (const event of [
        { type: 'turn.started' },
        { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(advice) } },
        { type: 'turn.completed' },
      ])
        spec.onLine!(JSON.stringify(event), false)
      return { code: 0, err: '', out: '', timeout: false }
    }
    const o = new Organizer(e.runner, () => {}, simulate)
    const id = await e.runner.center.trackProject({ projectId: e.p.id, title: '设备筛选', provider: 'codex' })
    const before = e.db.resources().length
    writeFileSync(join(e.p.path, 'data.ts'), '// 内部代码')
    await e.runner.center.reviewLocal(id, ['设备筛选正确'])
    o.capture(id)
    assert.equal(calls, 0)
    await e.runner.verify(id, { accept: true, note: '人工核对正常' })
    o.capture(id)
    assert.equal(calls, 0)
    const current = e.db.task(id)
    current.attempts[0].reply = '不应发送'
    e.db.saveTask(current)
    o.policy(e.p.id, 'codex')
    o.capture(id)
    await o.wait(id)
    assert.equal(o.lesson(id).state, 'pending')
    assert.equal(e.db.resources().length, before)
    assert.equal(o.state().inbox[0].provider, 'codex')
    assert.ok(!JSON.stringify(o.state()).includes(advice.content))
    o.capture(id)
    await o.wait(id)
    assert.equal(calls, 1)
    const pending = await e.bank.create(o.lesson(id).draft!)
    assert.ok(
      similarAssets(modelDraft(JSON.stringify(advice)), e.db.resources()).some(
        (x) => x.same && x.r.id === pending.id,
      ),
    )
    e.runner.center.trashTask(id)
    assert.throws(() => o.lesson(id))
    assert.equal(o.state().inbox.length, 0)
    o.policy(e.p.id, null)
    assert.equal(o.state().policies.length, 0)
  } finally {
    e.db.close()
  }
})
test('非结构化回答、工具调用和用户取消均不会写入资产或工程', async () => {
  const x = await setup()
  try {
    const before = x.db.resources().length
    const req = {
      provider: 'codex' as const,
      role: 'frontend' as const,
      text: '测试规范',
      requestId: 'cancel-1234',
    }
    const run: Execute = async (spec) => {
      spec.onLine?.(JSON.stringify({ type: 'item.started', item: { type: 'command_execution' } }), false)
      assert.ok(spec.signal?.aborted)
      return { code: 1, err: '', out: '', timeout: false }
    }
    const bad = new Organizer(x.runner, () => {}, run)
    await assert.rejects(() => bad.analyze(req), /取消/)
    const stalled = new Organizer(
      x.runner,
      () => {},
      async (spec) => {
        return await new Promise((_, reject) =>
          spec.signal?.addEventListener('abort', () => reject(Error('aborted'))),
        )
      },
    )
    const result = stalled.analyze(req)
    stalled.cancel(req.requestId)
    await assert.rejects(() => result, /取消/)
    await assert.rejects(() => bad.analyze({ ...req, text: 'password=abcd' }), /凭据/)
    assert.equal(x.db.resources().length, before)
  } finally {
    x.db.close()
  }
})
