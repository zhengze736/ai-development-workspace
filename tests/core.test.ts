import test from 'node:test'
import { tmpdir } from 'node:os'
import { rmdirSync, unlinkSync } from 'node:fs'
import assert from 'node:assert/strict'
import { join, resolve, dirname } from 'node:path'
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  existsSync,
  symlinkSync,
  appendFileSync,
  cpSync,
} from 'node:fs'
import { execFileSync } from 'node:child_process'
import { Library } from '../src/desktop/library'
import { Store } from '../src/desktop/store'
import { detectProject, Projects, getScripts } from '../src/desktop/projects'
import { ensure, safeChild, redact, validPart, within, readSmall } from '../src/desktop/files'
import { snapshot, changes } from '../src/desktop/snapshot'
import { detectEngine, Events, codexArgs, execute, type Execute } from '../src/desktop/processes'
import { validateInput, checkScript, pageURL } from '../src/desktop/checks'
import { Runner } from '../src/desktop/runner'
import { primaryId, type Input, type Task, type Resource } from '../src/shared/model'
import { fingerprint } from '../src/desktop/archives'
const root = mkdtempSync(join(ensure(resolve('verification')), 'unit-'))
const temp = (label: string) => mkdtempSync(join(root, label + '-'))
const write = (path: string, text: string) => {
  ensure(dirname(path))
  writeFileSync(path, text)
  return path
}
const init = async () => {
  const dir = temp('工作区')
  const db = new Store(join(dir, 'data.sqlite'))
  const lib = new Library(db, join(dir, '人能看懂的目录'), resolve('resources'))
  await lib.init()
  assert.deepEqual(lib.alerts, [])
  const projects = new Projects(db, lib)
  const folder = join(dir, 'fixture')
  cpSync(resolve('tests/fixture/inspection'), folder, { recursive: true })
  const project = projects.add(folder)
  const engine = await detectEngine(resolve('tests/fixture/codex.js'))
  const runner = new Runner(
    db,
    lib,
    projects,
    engine,
    () => {},
    async () => {
      throw Error('模拟网页服务不可用')
    },
  )
  const input: Input = {
    projectId: project.id,
    mode: 'develop',
    request: '模拟改动',
    acceptance: ['检查标题'],
    resourceIds: [],
  }
  return { dir, db, lib, projects, project, engine, runner, input }
}
const complete = async (runner: Runner, id: string) => {
  await runner.live.get(id)?.promise
  return runner.db.task(id)
}
test('项目识别 · 普通文件夹及 Vue/Vite', (t) => {
  // verification/ inside a fresh Git clone correctly inherits its parent's VCS.
  const dir = mkdtempSync(join(tmpdir(), 'adw-空格 中文测试-'))
  t.after(() => {
    unlinkSync(join(dir, 'package.json'))
    rmdirSync(dir)
  })
  write(
    join(dir, 'package.json'),
    JSON.stringify({ dependencies: { vue: '3' }, devDependencies: { vite: '7' } }),
  )
  assert.equal(detectProject(dir).vcs, '文件夹')
  assert.match(detectProject(dir).stack, /Vue · Vite/)
})
test('项目识别 · 本机创建的独立 Git 仓库及子目录', () => {
  const dir = temp('git root')
  execFileSync('git', ['init', '-q', '--initial-branch=trial', dir], { windowsHide: true })
  const p = detectProject(ensure(join(dir, '子目录')))
  assert.equal(p.vcs, 'Git')
  assert.equal(p.branch, 'trial')
})
test('识别父级 SVN 工作副本时忽略无效 .git 空目录', () => {
  const dir = temp('SVN 路径模拟')
  write(join(dir, '.svn', 'wc.db'), 'fixture')
  const nested = ensure(join(dir, 'web'))
  ensure(join(nested, '.git'))
  assert.equal(detectProject(nested).vcs, 'SVN')
})
test('遇到空项目、损坏的 package.json 不崩溃', () => {
  const dir = temp('损坏')
  write(join(dir, 'package.json'), '{')
  assert.deepEqual(getScripts(detectProject(dir)), [])
})
test('拒绝越界目录、绝对路径、设备名及流路径', () => {
  for (const path of [
    '../secret',
    'test/../something',
    'C:/Windows',
    '/root',
    'bad\\..',
    'name:mal',
    'CON',
    'foo/PRN.txt',
    'x.. ',
  ])
    assert.throws(() => safeChild(root, path))
  assert.equal(validPart('nul.txt'), false)
  assert.ok(!within(root, dirname(root)))
  assert.ok(within(root, join(root, 'child')))
})
test('遮盖常见凭据模式', () => {
  const sample = 'password=example123 Bearer xyz789 ghp_example1234567890'
  assert.doesNotMatch(redact(sample), /example|xyz/)
})
test('本机网页范围 · 拒绝公网、凭据、查询、file 和注入路径', () => {
  for (const url of [
    'https://example.org',
    'file:///C:/Windows',
    'http://localhost@example.com/',
    'http://127.0.0.1.evil.test',
    'http://me:pwd@localhost:8080',
    'http://localhost:8800/?secret=1',
    'javascript:alert(1)',
  ])
    assert.throws(() => pageURL(url))
  assert.equal(pageURL('http://127.0.0.1:1234'), 'http://127.0.0.1:1234/')
})
test('目录比对 · 增改删、忽略凭据与构建产物', async () => {
  const p = temp('比对'),
    q = temp('改后')
  write(join(p, 'one.txt'), 'old')
  write(join(p, 'removed'), 'a')
  write(join(q, 'one.txt'), 'new')
  write(join(q, 'added'), 'b')
  write(join(q, '.env.local'), 'credentials')
  write(join(q, 'node_modules', 'ignored'), 'x')
  write(join(q, 'dist', 'app.js'), 'y')
  const diff = changes(await snapshot(p), await snapshot(q))
  assert.equal(diff.length, 3)
  assert.match(diff.find((d) => d.path === 'one.txt')!.patch!, /\+new/)
  assert.deepEqual(diff.map((c) => c.type).sort(), ['删除', '新增', '修改'].sort())
})
test('链接目录不会被作为资料复制到其他用户目录', async () => {
  const dir = temp('真实链接测试'),
    target = temp('敏感目录')
  write(join(target, 'file'), 'ignored')
  symlinkSync(target, join(dir, 'link'), 'junction')
  await assert.rejects(() => fingerprint(dir), /链接/)
  assert.equal((await snapshot(dir)).skipped, 1)
})
test('内置目录完整、重启不覆盖已有内容', async () => {
  const { db, lib } = await init()
  assert.equal(db.resources().length, 17)
  const front = db.resource(primaryId)
  assert.equal(front.count, 96)
  assert.ok(existsSync(join(front.path, 'SKILL.md')))
  appendFileSync(join(front.path, 'SKILL.md'), '\nlocal-edit')
  await lib.init()
  assert.equal(db.resource(primaryId).enabled, false)
  assert.match(readSmall(join(front.path, 'SKILL.md')), /local-edit/)
  assert.ok(lib.alerts.length)
  db.close()
})
test('导入、预览、启用、导出、重导入、版本回退、移除登记', async () => {
  const { db, lib } = await init()
  const src = temp('技能库')
  write(join(src, 'SKILL.md'), '# 原作者\n\n检查列表')
  const first = await lib.import({
    kind: 'skill',
    path: src,
    name: '表格质检',
    version: '1.0',
    description: '规则',
  })
  assert.equal(first.enabled, false)
  assert.equal(await lib.read(first.id, 'SKILL.md'), '# 原作者\n\n检查列表')
  await lib.action(first.id, 'enable')
  await assert.rejects(() => lib.import({ ...first, path: src }), /同名版本/)
  const zip = await lib.action(first.id, 'export')
  const other = await lib.import({ ...first, path: zip, version: '2.0' })
  assert.equal(first.digest, other.digest)
  await lib.action(other.id, 'enable')
  assert.equal(db.resource(first.id).enabled, false)
  await lib.action(first.id, 'enable')
  assert.equal(db.resource(other.id).enabled, false)
  await lib.action(first.id, 'forget')
  assert.ok(existsSync(first.path))
  assert.throws(() => db.resource(first.id))
  await assert.rejects(() => lib.action(primaryId, 'forget'), /内置/)
  db.close()
})
test('工作流、组件、样式、技能、插件均可独立导入', async () => {
  const { db, lib } = await init()
  for (const kind of ['workflow', 'components', 'styles', 'skill', 'plugin'] as const) {
    const src = temp(kind)
    write(join(src, kind === 'skill' ? 'SKILL.md' : 'README.md'), '# ' + kind)
    const r = await lib.import({ kind, path: src, name: '自定义', version: '0.1.0', description: '' })
    assert.equal((await lib.list(r.id)).paths.length, 1)
    await lib.action(r.id, 'enable')
    await lib.verify(db.resource(r.id))
  }
  db.close()
})
test('资料包拒绝明文凭据、未知技能入口、越界预览', async () => {
  const { db, lib } = await init()
  const src = temp('资料测试')
  const item = { kind: 'skill' as const, path: src, name: '图表检查', version: '1.2.0', description: '' }
  write(join(src, 'test.js'), 'alert(1)')
  await assert.rejects(() => lib.import(item), /SKILL/)
  write(join(src, '.env'), 'secret')
  await assert.rejects(() => lib.import(item), /敏感/)
  await assert.rejects(() => lib.read(primaryId, '../secret'))
  db.close()
})
test('中断任务只标记中断，重启时不自动重做', async () => {
  const { db, project, input, dir } = await init()
  const t: Task = {
    id: 'task1',
    project,
    title: '测试',
    input,
    dir,
    resources: [],
    status: 'running',
    updated: 1,
    created: 1,
    history: [],
    attempts: [
      { dir, status: 'running', seq: 1, start: 1, prompt: '试验', reply: '', checks: [], changes: [] },
    ],
  }
  db.saveTask(t)
  db.close()
  const reopened = new Store(join(dir, 'data.sqlite'))
  reopened.recover()
  assert.equal(reopened.task(t.id).status, 'interrupted')
  assert.equal(reopened.task(t.id).attempts.length, 1)
  reopened.close()
})
test('脚本检查 · 限定名称、危险操作拦截、变更后失效', () => {
  const dir = temp('scripts')
  const file = write(
    join(dir, 'package.json'),
    JSON.stringify({
      scripts: { test: 'node --test', deploy: 'evil', build: 'npm publish', postinstall: 'x' },
    }),
  )
  const p = detectProject(dir),
    list = getScripts(p)
  assert.deepEqual(
    list.map((s) => s.name),
    ['test', 'build'],
  )
  assert.throws(() => checkScript(p, 'build', list[0].fingerprint), /发布/)
  assert.doesNotThrow(() => checkScript(p, 'test', list[0].fingerprint))
  appendFileSync(file, ' ')
  assert.throws(() => checkScript(p, 'test', list[0].fingerprint), /变化/)
})
test('只读任务拒绝额外脚本和网页访问', () => {
  const p = detectProject(temp('read'))
  const d: Input = { projectId: p.id, request: '分析', mode: 'analyze', acceptance: [], resourceIds: [] }
  assert.throws(() => validateInput(p, { ...d, script: 'test' }), /只读/)
  assert.throws(() => validateInput(p, { ...d, page: { url: 'http://localhost', text: 'abc' } }), /只读/)
  assert.throws(() => validateInput(p, { ...d, request: 'token=1234' }), /凭据/)
  assert.throws(() => validateInput(p, { ...d, request: ' ' }))
})
test('Codex 仅项目可写，不扩大到资料库和验收目录', () => {
  const args = codexArgs(root, 'evidence', 'develop')
  assert.ok(args.includes('workspace-write'))
  assert.ok(!args.includes('evidence'))
  assert.ok(!args.includes('--add-dir'))
  assert.ok(codexArgs(root, 'evidence', 'analyze').includes('read-only'))
})
test('退出码成功但没有完整回复或没有回合结束事件，不能验收', async () => {
  const { db, runner, projects, lib, engine, input } = await init()
  for (const line of [
    '{}',
    '{"type":"turn.completed"}',
    '{"type":"item.completed","item":{"type":"agent_message","text":"正常回复"}}',
  ]) {
    const adapter: Execute = async (spec) => {
      spec.onLine?.(line, false)
      return { out: '', err: '', code: 0, timeout: false }
    }
    const r = new Runner(db, lib, projects, engine, () => {}, runner['capture'], adapter)
    const t = await complete(r, r.start(input))
    assert.equal(t.status, 'failed')
    await assert.rejects(() => r.verify(t.id, { accept: true, note: 'x' }))
  }
  db.close()
})
test('agent 事件过滤工具输出，默认不记录原始脚本内容', () => {
  const log: string[] = []
  const evt = new Events((v) => log.push(v))
  evt.line(
    '{"type":"item.completed","item":{"type":"command_execution","aggregated_output":"private","exit_code":0}}',
    false,
  )
  evt.line('private stderr', true)
  assert.doesNotMatch(log.join(' '), /private/)
})
test('暂停可停止真实测试进程、重叠任务被拒绝、恢复保留两轮', async () => {
  const { runner, db, input, projects, project } = await init()
  const id = runner.start({ ...input, request: '测试暂停' })
  assert.throws(() => runner.start(input), /运行/)
  assert.throws(() => projects.forget(project.id))
  for (let i = 0; i < 100 && !db.task(id).attempts[0].pid; i++) await new Promise((r) => setTimeout(r, 30))
  assert.ok(db.task(id).attempts[0].pid)
  runner.pause(id)
  assert.equal((await complete(runner, id)).status, 'paused')
  runner.continue(id, '请继续执行')
  const t = await complete(runner, id)
  assert.equal(t.attempts.length, 2)
  assert.equal(t.status, 'review')
  assert.equal(t.attempts[0].status, 'paused')
  db.close()
})
test('正常回复后的改动可复核，复核前文件漂移会撤销待验收', async () => {
  const { runner, db, input, project } = await init()
  const t = await complete(runner, runner.start(input))
  assert.equal(t.status, 'review')
  assert.equal(t.attempts[0].changes[0].path, 'index.html')
  appendFileSync(join(project.path, 'index.html'), 'user update')
  await assert.rejects(() => runner.verify(t.id, { accept: true, note: '核对' }), /不一致/)
  assert.equal(db.task(t.id).status, 'blocked')
  db.close()
})
test('脚本通过、工作流外部复核及证据完整性', async () => {
  const { runner, db, input, project } = await init()
  const d = {
    ...input,
    resourceIds: [primaryId],
    script: 'test',
    approval: getScripts(project)[0].fingerprint,
  }
  const t = await complete(runner, runner.start(d))
  assert.equal(t.status, 'review', t.attempts[0].reason)
  assert.ok(t.attempts[0].scriptEvidence)
  await runner.verify(t.id, { accept: true, note: '模拟开发。已实际检查脚本及标题变化。' })
  assert.equal(db.task(t.id).status, 'accepted')
  assert.equal(await runner.verify(t.id), '当前工程与记录一致。')
  const result = join(t.attempts[0].dir, '工作流验收/result.json')
  const body = JSON.parse(readFileSync(result, 'utf8'))
  assert.equal(body.deployment, false)
  writeFileSync(result, JSON.stringify({ ...body, summary: 'edited' }))
  await runner.verify(t.id)
  assert.equal(db.task(t.id).status, 'blocked')
  db.close()
})
test('网页服务不可用、检查未通过均挡住验收', async () => {
  const { runner, db, input, project } = await init()
  const t = await complete(
    runner,
    runner.start({ ...input, page: { url: 'http://127.0.0.1:7800', text: 'ok' } }),
  )
  assert.equal(t.status, 'blocked')
  assert.ok(t.attempts[0].checks.find((c) => c.kind === 'page' && c.status === 'missing'))
  appendFileSync(join(project.path, 'checks.mjs'), '\nthrow Error("mock failure")')
  const failed = await complete(
    runner,
    runner.start({ ...input, script: 'test', approval: getScripts(project)[0].fingerprint }),
  )
  assert.equal(failed.status, 'blocked')
  assert.ok(failed.attempts[0].checks.find((c) => c.kind === 'script' && c.status === 'fail'))
  await assert.rejects(() => runner.verify(failed.id, { accept: true, note: '不能通过' }))
  db.close()
})
test('停用或被改写的资源会阻断下一轮', async () => {
  const { runner, db, input, lib } = await init()
  const r: Resource = db.resource('theme-1.0.0')
  await lib.action(r.id, 'disable')
  assert.throws(() => runner.start({ ...input, resourceIds: [r.id] }), /停用/)
  await lib.action(r.id, 'enable')
  appendFileSync(join(r.path, 'README.md'), 'change')
  const t = await complete(runner, runner.start({ ...input, resourceIds: [r.id] }))
  assert.equal(t.status, 'failed')
  assert.match(t.attempts[0].reason!, /变更/)
  db.close()
})
test('模拟 CLI 失败后补充需求重试', async () => {
  const { runner, db, input } = await init()
  const first = await complete(runner, runner.start({ ...input, request: '测试异常' }))
  assert.equal(first.status, 'failed')
  runner.continue(first.id, '修复后继续')
  const second = await complete(runner, first.id)
  assert.equal(second.status, 'review')
  assert.equal(second.attempts.length, 2)
  db.close()
})
test('命令执行超时会被终止', async () => {
  const result = await execute({
    file: process.execPath,
    args: ['-e', 'setTimeout(()=>{},60000)'],
    cwd: root,
    timeout: 400,
  })
  assert.equal(result.timeout, true)
  assert.notEqual(result.code, 0)
})
test('导入外部项目不会复制或改写源文件', async () => {
  const { projects, db } = await init()
  const dir = temp('外部工程')
  cpSync(resolve('tests/fixture/inspection'), dir, { recursive: true })
  const before = await fingerprint(dir)
  const p = projects.add(dir)
  projects.forget(p.id)
  assert.equal((await fingerprint(dir)).digest, before.digest)
  db.close()
})
