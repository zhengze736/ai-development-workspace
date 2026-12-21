import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { join, resolve } from 'node:path'
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { Store } from '../src/desktop/store'
import { Library } from '../src/desktop/library'
import { Projects } from '../src/desktop/projects'
import { Runner } from '../src/desktop/runner'
import { ensure } from '../src/desktop/files'
import { execute } from '../src/desktop/processes'
import { ClientAccess, codexDraftLink, draftText } from '../src/desktop/client-access'
import { roles, defaultResources, type Role } from '../src/shared/workspace'
import { primaryId, widgetId } from '../src/shared/model'

test('桌面草稿编码，不自动提交或附带记忆', () => {
  const path = 'C:\\项目 A\\test #1 &团队'
  const text = draftText(path, 'frontend', '问候 + &=?')
  const url = new URL(codexDraftLink(path, text))
  assert.equal(url.hostname, 'threads')
  assert.equal(url.pathname, '/new')
  assert.equal(url.searchParams.get('path'), path)
  assert.equal(url.searchParams.get('prompt'), text)
  assert.equal(url.searchParams.size, 2)
  assert.throws(() => draftText(path, 'frontend', 'api_key=private-token'))
  assert.throws(() => codexDraftLink(path, '超长'.repeat(250)), /太长/)
})
test('独立岗位工具 · 项目限定、九岗位、读取图文、规则筛选、授权撤销与用户文件保护', async () => {
  const dir = mkdtempSync(join(ensure(resolve('verification')), 'adw-access-'))
  const source = join(dir, 'tools.cjs')
  await build({
    entryPoints: ['src/desktop/client-tools.ts'],
    outfile: source,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    logLevel: 'silent',
  })
  const dbPath = join(dir, 'workspace.sqlite')
  const db = new Store(dbPath)
  try {
    const library = new Library(db, join(dir, '本机资料'), resolve('resources'))
    await library.init()
    const projects = new Projects(db, library)
    const p = projects.add(ensure(join(dir, '作业区 A')))
    const other = projects.add(ensure(join(dir, '作业区 B')))
    writeFileSync(join(p.path, 'AGENTS.md'), '已有项目约定')
    const runner = new Runner(
      db,
      library,
      projects,
      { node: process.execPath, codex: '', version: '', login: 'unknown', issue: '' },
      () => {},
      async () => {
        throw Error('不运行浏览器')
      },
      undefined,
      { home: dir, appData: dir, source: dir, isolated: true },
    )
    const access = new ClientAccess(runner, dir, source, dir, dir)
    const selected = { projectId: p.id, role: 'frontend' as const }
    const base = join(library.folder('memory'), 'Codex-Memory')
    const sourceId = runner.knowledge.memory.sources.find((x) => x.type === 'private')!.id
    writeFileSync(join(ensure(join(base, '30-Roles/frontend')), 'test.md'), '# 前端规范\n面板验证使用深蓝色')
    writeFileSync(join(ensure(join(base, '30-Roles/ui')), 'test.md'), '# 界面规范\n面板验证隐藏选项')
    writeFileSync(join(ensure(join(base, '10-Shared')), 'private.md'), 'private: true\n面板验证不可见')
    writeFileSync(join(base, '10-Shared/credentials.md'), '# 调试\n面板验证 token=DO_NOT_PRINT')
    const tool = join(dir, '客户端工具', 'workspace.cjs')
    const cli = (cwd: string, role: string, ...args: string[]) =>
      execute({ file: process.execPath, args: ['--no-warnings', tool, role, ...args], cwd, timeout: 12000 })
    for (const role of Object.keys(roles) as Role[]) {
      const input = { projectId: p.id, role }
      const info = await access.enable({
        ...input,
        resourceIds: role === 'common' ? ['handoff-1.0.0'] : defaultResources(db.resources(), role),
        sources: [],
      })
      assert.ok(info.enabled)
      assert.doesNotMatch(readFileSync(info.skill, 'utf8'), /作业区|面板验证|[A-Za-z]:[\\/]/)
      assert.match(await access.probe(input), /9 个只读工具/)
      assert.ok((await cli(p.path, role, 'list')).out.includes(roles[role]))
      if (role !== 'frontend') await access.revoke(input)
    }
    assert.notEqual((await cli(other.path, 'frontend', 'list')).code, 0)
    assert.notEqual((await cli(p.path, 'frontend', 'memory', '面板验证')).code, 0)
    const imageDir = ensure(join(dir, '图标与样式'))
    writeFileSync(join(imageDir, 'README.md'), '# 示例图标')
    writeFileSync(
      join(imageDir, 'badge.png'),
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aEKAAAAAASUVORK5CYII=',
        'base64',
      ),
    )
    const asset = await library.import({
      name: '示例图标',
      kind: 'styles',
      role: 'ui',
      description: '用于模拟验证',
      version: '1.0.0',
      path: imageDir,
    })
    if (!asset.enabled) await library.action(asset.id, 'enable')
    const data = {
      ...selected,
      resourceIds: [primaryId, widgetId, 'theme-1.0.0', 'list-review-1.0.0', 'handoff-1.0.0', asset.id],
      sources: [sourceId],
    }
    const info = await access.enable(data)
    const config = JSON.parse(info.configs.deepseek)
    const send = (name: string, args: Record<string, string>) =>
      execute({
        file: config.command,
        args: config.args,
        cwd: dir,
        timeout: 12000,
        input:
          [
            { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
            { method: 'notifications/initialized' },
            { id: 2, method: 'tools/call', params: { name, arguments: args } },
          ]
            .map((x) => JSON.stringify({ ...x, jsonrpc: '2.0' }))
            .join('\n') + '\n',
      })
    const image = await send('adw_read', { id: asset.id, path: 'badge.png' })
    assert.match(image.out, /"mimeType":"image\/png"/)
    assert.match((await send('adw_project_check', {})).out, /isError/)
    assert.match((await send('adw_search', { query: '示例图标' })).out, /badge.png|示例图标/)
    const mem = await cli(p.path, 'frontend', 'memory', '面板验证')
    assert.match(mem.out, /深蓝色/)
    assert.doesNotMatch(mem.out, /隐藏选项|不可见|DO_NOT_PRINT/)
    assert.notEqual((await cli(p.path, 'frontend', 'read', asset.id, '../AGENTS.md')).code, 0)
    assert.notEqual((await cli(p.path, 'frontend', 'read', 'starter-backend', 'WORKFLOW.md')).code, 0)
    assert.equal((await cli(p.path, 'frontend', 'read', primaryId, 'SKILL.md')).code, 0)
    assert.equal((await cli(p.path, 'frontend', 'files', widgetId)).code, 0)
    assert.match((await cli(p.path, 'frontend', 'read', 'handoff-1.0.0', 'README.md')).out, /交付/)
    assert.match((await send('adw_shell', {})).out, /isError/)
    await library.action(asset.id, 'disable')
    assert.notEqual((await cli(p.path, 'frontend', 'files', asset.id)).code, 0)
    await library.action(asset.id, 'enable')
    writeFileSync(join(asset.path, 'README.md'), '被篡改的说明')
    const invalid = await send('adw_read', { id: asset.id, path: 'README.md' })
    assert.match(invalid.out, /isError/)
    assert.doesNotMatch(invalid.out, /被篡改/)
    await access.revoke(selected)
    assert.ok(!existsSync(info.skill))
    assert.match((await send('adw_list', {})).out, /isError/)
    const one = { ...data, resourceIds: [primaryId] }
    writeFileSync(info.skill, '同事的说明')
    await assert.rejects(() => access.enable(one), /同名/)
    assert.equal(readFileSync(info.skill, 'utf8'), '同事的说明')
    assert.equal(readFileSync(join(p.path, 'AGENTS.md'), 'utf8'), '已有项目约定')
    const qa = { projectId: p.id, role: 'qa' as const }
    await access.enable({ ...qa, resourceIds: ['starter-qa'], sources: [] })
    db.close()
    assert.equal((await cli(p.path, 'qa', 'list')).code, 0, '工作台退出后仍可使用')
    const read = new Store(dbPath, true)
    try {
      assert.throws(() => read.set('test', 'data', '不可写'), /readonly/)
    } finally {
      read.close()
    }
  } finally {
    if (db.db.isOpen) db.close()
  }
})
