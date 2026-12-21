// Integration test using the installed Codex App Server. No prompt or model call.
import { codexAppArgs } from '../src/desktop/codex-desktop'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { join, resolve } from 'node:path'
import { mkdtempSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { Store } from '../src/desktop/store'
import { ensure } from '../src/desktop/files'
import { detectEngine, command, childEnv, terminate } from '../src/desktop/processes'
import { Runner } from '../src/desktop/runner'
import { Library } from '../src/desktop/library'
import { Projects } from '../src/desktop/projects'
import { Assets } from '../src/desktop/assets'
import { ClientAccess } from '../src/desktop/client-access'
import { appVersion } from '../src/shared/release'
import { primaryId, widgetId } from '../src/shared/model'
const dir = mkdtempSync(join(ensure(resolve('verification')), 'adw-connect-'))
const home = ensure(join(dir, 'codex-home'))
const cwd = ensure(join(dir, '本机 接入测试'))
const db = new Store(join(dir, 'workspace.sqlite'))
const lib = new Library(db, join(dir, '资料'), resolve('resources'))
await lib.init()
const projects = new Projects(db, lib)
const p = projects.add(cwd)
const engine = await detectEngine()
const r = new Runner(
  db,
  lib,
  projects,
  engine,
  () => {},
  async () => {
    throw Error('页面检查不应启动')
  },
  undefined,
  { home: dir, appData: dir, source: dir, isolated: true },
)
const c = new ClientAccess(r, dir, resolve('out/desktop/client-tools.cjs'), dir, dir)
const practice = await new Assets(lib, db).create({
  role: 'frontend',
  category: '业务经验',
  name: '设备列表筛选',
  tags: '表格、筛选、设备',
  version: '1.0.0',
  content: '模拟场景，按稳定编号选行。',
  criteria: '切换分页后保留设备类型',
})
await lib.action(practice.id, 'enable')
const grant = await c.enable({
  projectId: p.id,
  role: 'frontend',
  resourceIds: [primaryId, widgetId, 'adw-project-inspector-v1', practice.id],
  sources: [],
})
const tool = c.endpoint({ projectId: p.id, role: 'frontend' }, grant.revision!)
assert.ok(tool)
db.close()
console.log('隔离的 Codex 主机', engine.version, dir)
const server = JSON.parse(grant.configs.deepseek).serverName
writeFileSync(
  join(home, 'config.toml'),
  '[projects.' + JSON.stringify(cwd) + ']\ntrust_level = "trusted"\n[analytics]\nenabled = false\n',
)
const scoped = process.env.ADW_CLIENT_ARGS === '1'
if (!scoped) writeFileSync(join(ensure(join(cwd, '.codex')), 'config.toml'), grant.configs.codex)
const spec = command(engine, scoped ? codexAppArgs(tool) : ['app-server'])
const child = spawn(spec.file, spec.args, {
  cwd,
  env: { ...childEnv(), CODEX_HOME: home },
  windowsHide: true,
  stdio: 'pipe',
  shell: false,
})
const input = createInterface({ input: child.stdout })
child.stderr.resume()
let counter = 0
const send = (value: object) => child.stdin.write(JSON.stringify(value) + '\n')
async function call<T>(method: string, params: object) {
  const id = ++counter
  return new Promise<T>((resolve, reject) => {
    const done = () => {
      input.off('line', line)
      clearTimeout(timer)
    }
    const line = (raw: string) => {
      if (!raw.startsWith('{')) return
      const v = JSON.parse(raw)
      if (v.id !== undefined && v.method) {
        send({ id: v.id, error: { code: -32601, message: 'No interactive requests' } })
        return
      }
      if (v.id !== id) return
      done()
      if (v.error) reject(Error(method + ': ' + v.error.message.slice(0, 210)))
      else resolve(v.result)
    }
    const timer = setTimeout(() => {
      done()
      reject(Error('Timeout ' + method))
    }, 35000)
    input.on('line', line)
    send({ id, method, params })
  })
}
try {
  await call('initialize', {
    clientInfo: { name: 'adw_probe', title: 'Local integration check', version: appVersion },
    capabilities: { experimentalApi: true },
  })
  send({ method: 'initialized', params: {} })
  const skills = await call<{ data: { skills: { name: string; enabled: boolean }[] }[] }>('skills/list', {
    cwds: [cwd],
    forceReload: true,
  })
  assert.ok(
    skills.data[0].skills.some((s) => s.name === 'adw-frontend' && s.enabled),
    '工程 Skill 未被发现',
  )
  console.log('通过 · skills/list · adw-frontend')
  const { thread } = await call<{ thread: { id: string } }>('thread/start', {
    cwd,
    ephemeral: true,
    sandbox: 'read-only',
    approvalPolicy: 'on-request',
  })
  const status = await call<{ data: { name: string; tools: Record<string, object> }[] }>(
    'mcpServerStatus/list',
    { threadId: thread.id, serverName: server },
  )
  const info = status.data.find((s) => s.name === server)
  assert.ok(info, '未发现项目 MCP')
  assert.deepEqual(Object.keys(info.tools).sort(), [
    'adw_acceptance',
    'adw_files',
    'adw_list',
    'adw_memory',
    'adw_project_check',
    'adw_read',
    'adw_recommend',
    'adw_search',
    'adw_standards',
  ])
  console.log('通过 · mcpServerStatus/list · 9 个工具')
  const result = await call<{ content: { type: string; text?: string }[]; isError?: boolean }>(
    'mcpServer/tool/call',
    {
      threadId: thread.id,
      server,
      tool: 'adw_list',
      arguments: {},
    },
  )
  assert.ok(!result.isError && JSON.stringify(result.content).includes(widgetId))
  const file = await call<{ content: { type: string; text?: string }[]; isError?: boolean }>(
    'mcpServer/tool/call',
    {
      threadId: thread.id,
      server,
      tool: 'adw_read',
      arguments: { id: primaryId, path: 'SKILL.md' },
    },
  )
  assert.ok(!file.isError && JSON.stringify(file.content).includes('SKILL.md'))
  const search = await call<{ content: unknown[]; isError?: boolean }>('mcpServer/tool/call', {
    threadId: thread.id,
    server,
    tool: 'adw_search',
    arguments: { query: '组件库' },
  })
  assert.ok(!search.isError && JSON.stringify(search.content).includes(widgetId))
  const check = await call<{ content: unknown[]; isError?: boolean }>('mcpServer/tool/call', {
    threadId: thread.id,
    server,
    tool: 'adw_project_check',
    arguments: {},
  })
  assert.ok(!check.isError && JSON.stringify(check.content).includes(p.name))
  for (const [tool, query, expect] of [
    ['adw_recommend', '设备列表筛选', 'DataTable'],
    ['adw_standards', '选行', '稳定编号'],
    ['adw_acceptance', '设备表格', '保留设备类型'],
  ]) {
    const data = await call<{ content: unknown[]; isError?: boolean }>('mcpServer/tool/call', {
      threadId: thread.id,
      server,
      tool,
      arguments: { query },
    })
    assert.ok(!data.isError && JSON.stringify(data.content).includes(expect), tool)
  }
  console.log(
    '通过 · 客户端实调清单、工作流读取、授权检索、项目体检、需求匹配、经验查询和验收要点，无模型消息。',
  )
  await call('thread/unsubscribe', { threadId: thread.id })
} finally {
  child.stdin.end()
  input.close()
  const timer = setTimeout(() => terminate(child), 4000)
  child.once('close', () => clearTimeout(timer))
}
