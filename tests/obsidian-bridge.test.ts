import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Store } from '../src/desktop/store'
import { once } from 'node:events'
import { Library } from '../src/desktop/library'
import { Projects } from '../src/desktop/projects'
import { PersonalMemory } from '../src/desktop/personal-memory'
import { configuredAddress, memoryRuntime } from '../src/desktop/obsidian-bridge'
import type { NewMemory } from '../src/shared/knowledge'
function setup() {
  const root = mkdtempSync(
    join(
      mkdirSync(resolve('verification'), { recursive: true }) || resolve('verification'),
      'obsidian-link-',
    ),
  )
  const env = { home: root, appData: root, source: resolve('.local/codegraph-1.6.7/runtime'), isolated: true }
  const db = new Store(join(root, 'test.sqlite'))
  const lib = new Library(db, join(root, '试验资料'), resolve('resources'))
  const memory = new PersonalMemory(db, lib, env)
  const project = join(root, '工程示例')
  mkdirSync(project)
  const p = new Projects(db, lib).add(project)
  const source = memory.sources.find((x) => x.type === 'private')!
  const data = {
    target: 'builtin' as const,
    confirmed: true,
    sourceId: source.id,
    note: {
      kind: 'project' as const,
      title: '已核实的跨页选择',
      text: '同一区域切换页码时保留选择，切换作业区时清空已选项。',
      tags: '跨页选择 交互',
      projectId: p.id,
    },
  }
  return { db, lib, root, memory, source, data, p, env }
}
test('外部设置只识别用户自己的回环服务，不接受任意凭据名或远端', () => {
  const h = setup(),
    dir = join(h.root, '.codex')
  mkdirSync(dir)
  try {
    const config = (url: string, name = 'OBSIDIAN_API_KEY') => {
      writeFileSync(
        join(dir, 'config.toml'),
        '[mcp_servers.obsidian_memory]\nurl=' +
          JSON.stringify(url) +
          '\nbearer_token_env_var=' +
          JSON.stringify(name),
      )
      return configuredAddress(h.env)
    }
    assert.equal(config('http://127.0.0.1:27125/mcp'), 'http://127.0.0.1:27125/mcp')
    assert.throws(() => config('http://127.0.0.1:27125/mcp', 'OTHER_VARIABLE'))
    for (const url of [
      'https://example.org/mcp',
      'http://127.0.0.1.invalid:8111/mcp',
      'http://user@localhost:8020/mcp',
      'http://127.0.0.1:1414/mcp?p=1',
    ])
      assert.throws(() => config(url))
  } finally {
    h.db.close()
  }
})
test('未确认、未启用、敏感、超长、用户选择变化时拒绝写入，不自动切换目标', async () => {
  const { memory: h, source, db, data } = setup()
  try {
    await assert.rejects(h.writeMcp({ ...data, confirmed: false }), /确认/)
    for (const text of [
      'hello@example.org',
      '密码=无效示例',
      'C:\\Users\\nobody\\开发记录',
      'api_key = fake',
      '\x60\x60\x60ts\nsample\n\x60\x60\x60',
      '长'.repeat(1900),
    ]) {
      await assert.rejects(h.writeMcp({ ...data, note: { ...data.note, text } }), /移除|敏感|简短/)
    }
    await assert.rejects(h.writeMcp({ ...data, sourceId: 'other' }), /变化/)
    await assert.rejects(h.writeMcp({ ...data, target: 'codex' }))
    h.setMode(source.id, 'off')
    await assert.rejects(h.writeMcp(data), /停用/)
    assert.equal(h.busy, false)
  } finally {
    db.close()
  }
})

const runtimeReady =
  existsSync(resolve('.local/obsidian-3.11.6/runtime/enquire.mjs')) &&
  existsSync(resolve('.local/codegraph-1.6.7/runtime/node.exe'))
test(
  '真实内置 Obsidian MCP · 先校验后新增、回读、重复保存、项目隔离、重启后推荐及不覆盖',
  { skip: !runtimeReady && '运行 npm run tools:prepare 准备独立 MCP' },
  async () => {
    const { memory: h, source, db, data, p, lib, env } = setup()
    try {
      assert.ok(existsSync(memoryRuntime(env).module))
      const check = await h.connect('builtin')
      assert.equal(check.linked, 'builtin')
      assert.equal(readdirSync(join(source.path, 'Codex-Memory/10-Shared')).length, 0)
      const first = h.writeMcp(data)
      await assert.rejects(h.writeMcp(data), /正在处理/)
      const result = await first
      assert.equal(result.duplicate, false)
      assert.equal(result.hit.kind, '项目记忆')
      const path = h.open(result.hit.id)
      assert.ok(readFileSync(path, 'utf8').includes(data.note.text))
      assert.equal((await h.writeMcp(data)).duplicate, true)
      const next = new PersonalMemory(db, lib, env)
      assert.equal(next.connection.target, 'builtin')
      assert.equal(next.connection.linked, undefined)
      const hits = await next.preview({ projectId: p.id, request: '请处理跨页选择' })
      assert.equal(hits.hits[0].title, data.note.title)
      const roleNote: NewMemory = {
        kind: 'role',
        role: 'frontend',
        title: '前端布局约定',
        tags: '表单',
        text: '可见表单保留清楚的键盘焦点。',
      }
      const written = await next.writeMcp({ ...data, note: roleNote })
      assert.equal(written.hit.kind, '岗位规则')
      assert.ok(
        !(await next.preview({ projectId: p.id, request: '检查表单', role: 'backend' })).hits.some(
          (x) => x.title === roleNote.title,
        ),
      )
      writeFileSync(path, '保留后来的手工修改')
      await assert.rejects(next.writeMcp(data), /同名|覆盖/)
      assert.equal(readFileSync(path, 'utf8'), '保留后来的手工修改')
    } finally {
      db.close()
    }
  },
)

test(
  '真实本机 HTTP MCP · 校验绑定规则、写入隔离库、重复确认、错误授权与换库拒绝',
  { skip: !runtimeReady && '需要内置记忆服务' },
  async () => {
    const { db, lib, root, data, env } = setup()
    const e = memoryRuntime(env)
    const { spawn } = await import('node:child_process')
    const { createServer } = await import('node:net')
    const { setTimeout: pause } = await import('node:timers/promises')
    const { randomUUID } = await import('node:crypto')
    const { childEnv } = await import('../src/desktop/processes')
    const { renameSync } = await import('node:fs')
    const probe = createServer()
    probe.listen(0, '127.0.0.1')
    await once(probe, 'listening')
    const address = probe.address()
    assert.ok(address && typeof address === 'object')
    const port = address.port
    await new Promise<void>((resolve) => probe.close(() => resolve()))
    const folder = join(root, '.codex'),
      vault = join(folder, 'obsidian-vault')
    const rule = join(vault, 'Codex-Memory/00-Global/codex-global-rules.md')
    mkdirSync(join(vault, 'Codex-Memory/00-Global'), { recursive: true })
    writeFileSync(rule, '# 验证库一\n\n## Active Rules\n只保存确认的经验。\n')
    const cfg = join(folder, 'config.toml')
    writeFileSync(
      cfg,
      '[mcp_servers.obsidian_memory]\nurl="http://127.0.0.1:' +
        port +
        '/mcp"\nbearer_token_env_var="OBSIDIAN_API_KEY"\n',
    )
    const token = randomUUID() + randomUUID(),
      prior = process.env.OBSIDIAN_API_KEY
    const server = spawn(
      e.node,
      [
        e.module,
        'serve-http',
        '--vault',
        vault,
        '--host',
        '127.0.0.1',
        '--port',
        String(port),
        '--mcp-path',
        '/mcp',
        '--enable-write',
        '--bearer-token-env',
        'ADW_MCP_TEMP',
        '--read-paths',
        'Codex-Memory/**',
      ],
      { cwd: root, stdio: 'ignore', env: { ...childEnv(), ADW_MCP_TEMP: token }, windowsHide: true },
    )
    try {
      process.env.OBSIDIAN_API_KEY = token
      const mem = new PersonalMemory(db, lib, { ...env, isolated: false })
      assert.equal(mem.connection.target, 'codex')
      for (let i = 0; i < 40; i++) {
        try {
          await fetch('http://127.0.0.1:' + port + '/mcp', {
            method: 'GET',
            signal: AbortSignal.timeout(300),
          })
          break
        } catch {
          await pause(100)
        }
      }
      const v = await mem.connect('codex')
      assert.equal(v.linked, 'codex')
      const source = mem.sources.find((x) => x.type === 'codex')!
      const call = { ...data, target: 'codex' as const, sourceId: source.id }
      const out = await mem.writeMcp(call)
      assert.equal(out.duplicate, false)
      assert.ok(mem.open(out.hit.id).startsWith(vault))
      assert.equal((await mem.writeMcp(call)).duplicate, true)
      assert.equal(readFileSync(rule, 'utf8'), '# 验证库一\n\n## Active Rules\n只保存确认的经验。\n')
      process.env.OBSIDIAN_API_KEY = randomUUID()
      await assert.rejects(mem.connect('codex'))
      process.env.OBSIDIAN_API_KEY = token
      // Substitute a separate local vault, keeping the service mounted on the original.
      const other = join(root, '另一个配置')
      mkdirSync(join(other, '.codex/obsidian-vault/Codex-Memory/00-Global'), { recursive: true })
      writeFileSync(
        join(other, '.codex/obsidian-vault/Codex-Memory/00-Global/codex-global-rules.md'),
        '# 不匹配的库',
      )
      writeFileSync(join(other, '.codex/config.toml'), readFileSync(cfg))
      const next = new PersonalMemory(db, lib, { ...env, isolated: false, home: other })
      await assert.rejects(next.connect('codex'), /不匹配/)
      assert.equal(next.connection.linked, undefined)
      renameSync(cfg, cfg + '.disabled')
      await assert.rejects(mem.writeMcp(call), /未找到|未识别/)
    } finally {
      if (prior === undefined) delete process.env.OBSIDIAN_API_KEY
      else process.env.OBSIDIAN_API_KEY = prior
      if (server.exitCode === null) {
        const exited = once(server, 'close')
        server.kill()
        await exited
      }
      db.close()
    }
  },
)
