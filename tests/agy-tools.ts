import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { join, resolve } from 'node:path'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { Store } from '../src/desktop/store'
import { Runner } from '../src/desktop/runner'
import { Library } from '../src/desktop/library'
import { Projects } from '../src/desktop/projects'
import { execute, childEnv, terminate } from '../src/desktop/processes'
import { ClientAccess } from '../src/desktop/client-access'
import { ensure } from '../src/desktop/files'
import { validateProviderPath } from '../src/desktop/providers'
import { appVersion } from '../src/shared/release'
import { projectInspectorId } from '../src/shared/catalog'

const dir = mkdtempSync(join(ensure(resolve('verification')), 'adw-agy-'))
const home = ensure(join(dir, 'clean-home'))
const cwd = ensure(join(dir, '示例工程'))
const db = new Store(join(dir, 'workspace.sqlite'))
const lib = new Library(db, join(dir, '资料'), resolve('resources'))
await lib.init()
const projects = new Projects(db, lib)
const p = projects.add(cwd)
const r = new Runner(
  db,
  lib,
  projects,
  { node: process.execPath, codex: '', issue: '', version: '', login: 'unknown' },
  () => {},
  async () => {
    throw Error('not needed')
  },
  execute,
  { home, appData: home, source: dir, isolated: true },
)
const exe = validateProviderPath(
  'antigravity',
  process.env.ADW_AGY_EXE || r.providers.currentPath('antigravity'),
)
const bridge = new ClientAccess(r, dir, resolve('out/desktop/client-tools.cjs'), home, home)
const scope = { projectId: p.id, role: 'frontend' as const }
const grant = await bridge.enable({ ...scope, resourceIds: [projectInspectorId], sources: [] })
const service = bridge.endpoint(scope, grant.revision!)
assert.ok(service)
db.close()
// A test-only wrapper on our own stdio service records method names only.
const trace = join(home, 'mcp-events.log')
const probe = join(home, 'observed.cjs')
writeFileSync(
  probe,
  'const fs=require("node:fs");process.stdin.on("data",buf=>{for(const s of buf.toString().split("\\n"))try{const m=JSON.parse(s);if(["initialize","tools/list"].includes(m.method))fs.appendFileSync(' +
    JSON.stringify(trace) +
    ',m.method+"\\n")}catch{}});require(' +
    JSON.stringify(service.args[1]) +
    ')',
)
const child = spawn(exe, ['acp', '--sandbox'], {
  cwd,
  env: {
    ...childEnv(),
    HOME: home,
    USERPROFILE: home,
    APPDATA: home,
    LOCALAPPDATA: home,
    GEMINI_CLI_HOME: home,
    AGY_HOME: home,
  },
  shell: false,
  windowsHide: true,
  stdio: 'pipe',
})
child.stderr.resume()
const send = (id: number, method: string, params: object) =>
  child.stdin.write(JSON.stringify({ id, method, params, jsonrpc: '2.0' }) + '\n')
const input = createInterface({ input: child.stdout })
try {
  await new Promise<void>((yes, no) => {
    const stop = setTimeout(() => no(Error('等待反重力握手超时')), 30000)
    const tick = setInterval(() => {
      if (existsSync(trace) && readFileSync(trace, 'utf8').includes('tools/list')) {
        clearTimeout(stop)
        clearInterval(tick)
        yes()
      }
    }, 200)
    tick.unref()
    child.on('error', no)
    child.on('close', () => {
      clearTimeout(stop)
      clearInterval(tick)
      no(Error('反重力提前退出'))
    })
    input.on('line', (line) => {
      let obj
      try {
        obj = JSON.parse(line)
      } catch {
        return
      }
      if (obj.id !== undefined && obj.method) {
        no(Error('此测试不应申请交互权限'))
        return
      }
      if (obj.error) {
        no(Error('反重力握手失败，请核对版本'))
        return
      }
      if (obj.id === 1 && obj.result?.protocolVersion === 1)
        send(2, 'session/new', {
          cwd,
          mcpServers: [{ ...service, args: ['--no-warnings', probe, ...service.args.slice(2)], env: [] }],
        })
    })
    send(1, 'initialize', {
      protocolVersion: 1,
      clientCapabilities: {},
      clientInfo: { name: 'adw_check', version: appVersion },
    })
  })
  assert.ok(readFileSync(trace, 'utf8').includes('initialize'))
  console.log('通过 · 真实 Antigravity ACP 启动工程级工具并查询工具列表，未发送模型消息。')
} finally {
  input.close()
  child.stdin.end()
  const timer = setTimeout(() => terminate(child), 3000)
  timer.unref()
}
