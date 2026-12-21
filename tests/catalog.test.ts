import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, existsSync, symlinkSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { Store } from '../src/desktop/store'
import { Library } from '../src/desktop/library'
import { LocalCatalog } from '../src/desktop/catalog'
import { exportPreset, matchPreset } from '../src/desktop/presets'
import { inspectProject } from '../src/desktop/project-inspector'
import { Projects } from '../src/desktop/projects'
import { ensure } from '../src/desktop/files'
import { projectInspectorId, publicIds, toolServiceId, uniqueChoices } from '../src/shared/catalog'
const setup = async () => {
  const home = mkdtempSync(join(ensure(resolve('verification')), 'v060-catalog-'))
  const db = new Store(':memory:')
  const library = new Library(db, join(home, '本机工作台'), resolve('resources'))
  await library.init()
  assert.deepEqual(library.alerts, [])
  const catalog = new LocalCatalog(db, library, { home })
  const project = new Projects(db, library).add(ensure(join(home, '业务工程')))
  const put = (file: string, value: string) => {
    const path = join(home, file)
    ensure(dirname(path))
    writeFileSync(path, value)
    return path
  }
  return { home, db, library, project, catalog, put }
}
test('跨端同名、同文件不同目录、不同版本和项目来源聚合，客户端配置和原有状态独立', async () => {
  const { db, catalog, put, project } = await setup()
  try {
    const skill = '---\nname: panel-check\ndescription: never-show-private-body\n---\n# UI audit'
    put('.agents/skills/check/SKILL.md', skill)
    put('.codex/skills/renamed/SKILL.md', skill.replaceAll('\n', '\r\n'))
    put('.gemini/config/skills/other/SKILL.md', skill)
    put('.dsh/skills/original/SKILL.md', skill)
    put('业务工程/.agents/skills/local-check/SKILL.md', skill + ' changed')
    put('业务工程/.agents/skills/adw-ue/SKILL.md', 'generated')
    put(
      '.codex/config.toml',
      '[plugins."preview@demo"]\nenabled = false\n[mcp_servers.query]\ncommand="node"\nargs=["catalog.js"]\n[mcp_servers.query.env]\nX="DO_NOT_SHOW_KEY"',
    )
    put(
      '.gemini/config/mcp_config.json',
      JSON.stringify({
        mcpServers: {
          'identical-other-name': { command: 'node', args: ['catalog.js'] },
          query: { command: 'node', args: ['another.js'], disabled: true },
        },
      }),
    )
    put(
      '.dsh/profiles/desktop/package.json',
      JSON.stringify({ dsh: { profile: { bundles: ['@local/sample'] } } }),
    )
    put(
      '.dsh/profiles/desktop/cordis.patch.yml',
      '- insert:\n    - name: "@deepseek-ai/dsh-mcp-client"\n      config:\n        serverName: query\n        transport: stdio\n        command: node\n        args: [catalog.js]\n',
    )
    for (const ver of ['1.2.0', '1.10.0']) {
      put(
        '.codex/plugins/cache/demo/preview/' + ver + '/.codex-plugin/plugin.json',
        JSON.stringify({ name: 'preview', version: ver }),
      )
      put('.codex/plugins/cache/demo/preview/' + ver + '/skills/check/SKILL.md', skill)
    }
    put('.gemini/config/plugins/preview/plugin.json', JSON.stringify({ name: 'preview', version: '2.2.0' }))
    put(
      '.gemini/config/plugins/preview/mcp_config.json',
      JSON.stringify({ mcpServers: { remote: { url: 'https://user:pass@example.org/mcp?token=private' } } }),
    )
    const s = await catalog.read()
    assert.deepEqual(s.notices, [])
    const skills = s.items.filter((x) => x.name === 'panel-check')
    assert.equal(skills.length, 1)
    assert.equal(skills[0].entries.length, 6)
    assert.equal(skills[0].variantCount, 2)
    assert.ok(skills[0].entries.some((e) => e.projectId === project.id))
    assert.ok(!s.items.find((x) => x.name === 'adw-ue'))
    const plugin = s.items.find((x) => x.name === 'preview')!
    assert.equal(plugin.entries.length, 2)
    assert.ok(plugin.entries.some((e) => e.version === '1.10.0' && e.status === 'disabled'))
    assert.ok(!plugin.entries.some((e) => e.version === '1.2.0'))
    const m = s.items.find((x) => x.kind === 'mcp' && x.entries.some((e) => e.name === 'query'))!
    assert.equal(m.entries.length, 4)
    assert.equal(m.variantCount, 2)
    assert.doesNotMatch(
      JSON.stringify(s),
      /DO_NOT_SHOW_KEY|example\.org|never-show-private-body|private|user:pass|catalog\.js/,
    )
    assert.equal(db.resources().length, 17)
    assert.ok(s.inspected > s.items.length)
    assert.deepEqual((await catalog.read()).items, s.items)
  } finally {
    db.close()
  }
})
test('本机只发现，不默认登记。导入须重新核实目录、入口和版本，保留来源且副本停用', async () => {
  const { db, catalog, put, home } = await setup()
  try {
    const file = put('.agents/skills/primary/SKILL.md', '---\nname: portal-helper\n---\n# 开发说明')
    put('.agents/skills/primary/reference.md', '说明')
    put('.agents/skills/invalid/SKILL.md', '# 另一份')
    put('.agents/skills/invalid/.env', 'NOT_FOR_COPY')
    put('.codex/config.toml', 'not valid = [?]')
    put('.gemini/config/mcp_config.json', '{ invalid')
    const external = ensure(join(home, '测试外部目录'))
    writeFileSync(join(external, 'SKILL.md'), '# 不应发现')
    symlinkSync(external, join(home, '.agents/skills/linked'), 'junction')
    const before = await catalog.read()
    assert.ok(before.notices.length >= 2)
    assert.ok(!before.items.some((i) => i.name === 'linked'))
    const src = before.items.find((i) => i.name === 'portal-helper')!.entries[0]
    assert.ok(src.canImport)
    assert.equal(catalog.locate(src.id), file)
    assert.throws(() => catalog.locate('../not-authorized'), /位置/)
    assert.equal(db.resources().length, 17)
    await assert.rejects(
      () => catalog.adopt(before.items.find((i) => i.name === 'invalid')!.entries[0].id),
      /敏感/,
    )
    const content = readFileSync(file, 'utf8')
    writeFileSync(file, '已变化')
    await assert.rejects(() => catalog.adopt(src.id), /变化/)
    writeFileSync(file, content)
    const item = await catalog.adopt(src.id)
    assert.equal(item.enabled, false)
    assert.equal(readFileSync(file, 'utf8'), content)
    assert.ok(existsSync(join(item.path, 'reference.md')))
    const active = await catalog.read(true)
    const group = active.items.find((i) => i.name === 'portal-helper')!
    assert.equal(group.entries.length, 2)
    assert.equal((await catalog.adopt(src.id)).id, item.id)
    assert.equal(db.resources().length, 18)
    assert.equal(
      uniqueChoices([item, { ...item, id: 'different' }], {
        ...active,
        items: [{ ...group, entries: [...group.entries, { ...src, resourceId: 'different' }] }],
      }).length,
      1,
    )
  } finally {
    db.close()
  }
})
test('同事换机只带清单，按内容复用已启用资料，停用、不同版本及缺失分别提示', async () => {
  const one = await setup(),
    two = await setup()
  try {
    const file = await exportPreset(one.library, {
      role: 'ui',
      client: 'antigravity',
      resourceIds: publicIds,
    })
    const text = readFileSync(file, 'utf8')
    assert.doesNotMatch(
      text,
      /Users|工作台\\|业务工程|serverName|resourceId|SKILL\.md|obsidian|password|token/i,
    )
    const result = await matchPreset(two.library, two.catalog, file)
    assert.ok(result.entries.every((i) => i.state === 'ready'))
    assert.equal(result.client, 'antigravity')
    await two.library.action(projectInspectorId, 'disable')
    const x = JSON.parse(text)
    x.items[0].digest = 'a'.repeat(64)
    x.items[1].name = 'local-unique'
    x.items[1].digest = 'b'.repeat(64)
    two.put('.agents/skills/local-unique/SKILL.md', '# 内容')
    await two.catalog.read(true)
    x.items[2].name = 'missing'
    x.items[2].digest = 'c'.repeat(64)
    const testFile = two.put('compare.json', JSON.stringify(x))
    const report = await matchPreset(two.library, two.catalog, testFile)
    assert.deepEqual(
      report.entries.map((e) => e.state),
      ['other', 'native', 'missing', 'off', 'ready'],
    )
    assert.equal(two.db.resource(projectInspectorId).enabled, false)
    assert.equal(two.db.resource(toolServiceId).enabled, true)
    const invalid = two.put('invalid.json', JSON.stringify({ ...x, script: 'do-not-execute' }))
    await assert.rejects(() => matchPreset(two.library, two.catalog, invalid), /支持/)
    assert.equal(two.db.resources().length, 17)
  } finally {
    one.db.close()
    two.db.close()
  }
})
test('项目检查只读入口与脚本名称，不输出命令或运行脚本', async () => {
  const { db, project, put } = await setup()
  try {
    put(
      '业务工程/package.json',
      JSON.stringify({
        scripts: { build: 'echo EXAMPLE_SECRET', dev: 'do-not-run', start: 'test', deploy: 'ban' },
      }),
    )
    put('业务工程/AGENTS.md', '私人规则')
    put('业务工程/pnpm-lock.yaml', '')
    const result = inspectProject(project)
    assert.deepEqual(result.scripts, ['build', 'dev', 'start'])
    assert.equal(result.manager, 'pnpm')
    assert.doesNotMatch(JSON.stringify(result), /EXAMPLE_SECRET|do-not-run|私人规则|deploy/)
    assert.ok(result.warnings.some((x) => x.includes('测试')))
  } finally {
    db.close()
  }
})

test('换机时可附加已审核的自定义资料，内容变动必须阻止导入，保留原机资源与停用状态', async () => {
  const a = await setup(),
    b = await setup()
  try {
    const src = join(a.home, '自定义')
    a.put('自定义/SKILL.md', '# 核验规则\n核对中文字号')
    a.put('自定义/check.md', '本地模板')
    const input = {
      name: '私有字号测试',
      role: 'ui' as const,
      kind: 'skill' as const,
      version: '1.0.0',
      path: src,
      description: '模拟资料',
    }
    const item = await a.library.import(input)
    await a.library.action(item.id, 'enable')
    const preset = await exportPreset(a.library, {
      role: 'ui',
      resourceIds: [item.id, toolServiceId],
      client: 'codex',
      includeCustom: true,
    })
    const plan = await matchPreset(b.library, b.catalog, preset)
    const row = plan.entries[0]
    assert.ok(row.attachment)
    assert.equal(plan.entries[1].attachment, false)
    const pkg = join(dirname(preset), item.digest + '-skill.zip')
    const source = { ...input, path: pkg }
    await assert.rejects(() => b.library.import(source, '0'.repeat(64)), /来源已变化/)
    const installed = await b.library.import(source, row.digest)
    assert.equal(installed.enabled, false)
    assert.equal(installed.digest, item.digest)
    assert.equal((await matchPreset(b.library, b.catalog, preset)).entries[0].state, 'off')
    assert.ok(existsSync(join(src, 'SKILL.md')))
    await b.library.action(installed.id, 'enable')
    assert.equal((await matchPreset(b.library, b.catalog, preset)).entries[0].state, 'ready')
    a.put('私密/SKILL.md', 'password=DO_NOT_EXPORT')
    const danger = await a.library.import({ ...input, name: '敏感样例', path: join(a.home, '私密') })
    await a.library.action(danger.id, 'enable')
    await assert.rejects(
      () =>
        exportPreset(a.library, {
          role: 'ui',
          resourceIds: [danger.id],
          client: 'codex',
          includeCustom: true,
        }),
      /凭据/,
    )
  } finally {
    a.db.close()
    b.db.close()
  }
})
