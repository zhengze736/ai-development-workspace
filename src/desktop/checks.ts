import { providers, roles, isMessage, supportsDesktop } from '../shared/workspace'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { digest, field, redact, save } from './files'
import { getScripts } from './projects'
import { findNpm } from './processes'
import type { Project, Input, Task, Check, Attempt } from '../shared/model'
import type { RunTool } from './instructions'

export function pageURL(url: string) {
  if (url === '项目首页') return url
  const parsed = new URL(url)
  if (
    parsed.protocol !== 'http:' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname) ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  )
    throw Error('网页检查仅支持无查询参数的本机 HTTP 页面。')
  return parsed.href
}
export function checkScript(p: Project, name?: string, approval?: string) {
  if (!name) return
  const script = getScripts(p).find((s) => s.name === name)
  if (!script || approval !== script.fingerprint)
    throw Error('package.json 或 npm 配置已变化，或检查未授权，请重新选择并确认。')
  if (/\b(deploy|upload|publish|release|push|scp|rsync|ssh|reboot|shutdown)\b/i.test(script.body))
    throw Error('不能把发布或远程操作作为检查命令。')
}
export function validateInput(p: Project, data: Input): Input {
  if (!['develop', 'analyze'].includes(data.mode)) throw Error('请选择开发或分析模式。')
  if (
    !Array.isArray(data.resourceIds) ||
    data.resourceIds.length > 16 ||
    !data.resourceIds.every((x) => typeof x === 'string')
  )
    throw Error('每次最多选择 16 份资料。')
  const request = field(data.request, 11000, '需求')
  if (redact(request) !== request) throw Error('需求疑似包含登录凭据，请移除后再试。')
  if (!Array.isArray(data.acceptance) || data.acceptance.length > 30) throw Error('最多 30 条验收条件。')
  const acceptance = data.acceptance.map((a) => field(a, 1000, '验收条件'))
  const destination = data.destination ?? 'managed'
  if (!['desktop', 'managed'].includes(destination)) throw Error('请选择打开应用或工作台执行。')
  if (destination === 'desktop' && !supportsDesktop(data.provider || 'codex'))
    throw Error('该 AI 仅支持工作台执行。')
  if (data.plain !== undefined && typeof data.plain !== 'boolean') throw Error('无效的对话类型。')
  const plain = isMessage(data)
  if (data.plain && !plain) throw Error('普通对话不能附带验收条件或协作单。')
  if (plain) acceptance.length = 0
  if (!plain && !acceptance.length) acceptance.push(request.slice(0, 1000))
  if (!plain && request.length > 1000 && !data.acceptance.length)
    throw Error('长需求请补充至少一条明确的验收条件。')
  if (data.mode === 'analyze' && (data.script || data.page)) throw Error('只读分析不执行工程脚本或网页检查。')
  checkScript(p, data.script, data.approval)
  if (data.page?.url === '项目首页' && !['html', 'react', 'vue'].includes(p.starter || ''))
    throw Error('请填写已启动项目的本机网址。')
  if (data.page?.url === '项目首页' && p.starter !== 'html' && data.script !== 'build')
    throw Error('React、Vue 项目首页检查需同时选择 build。')
  const page = data.page
    ? {
        url: pageURL(field(data.page.url, 500, '网址')),
        text: field(data.page.text, 160, '网页应显示的文字'),
      }
    : undefined
  if (redact(JSON.stringify({ acceptance, page })) !== JSON.stringify({ acceptance, page }))
    throw Error('请勿在验收资料中填写密钥。')
  const provider = data.provider || 'codex',
    role = data.role || 'frontend'
  if (!Object.hasOwn(providers, provider) || !Object.hasOwn(roles, role)) throw Error('岗位或执行器无效。')
  if (data.ticketId && typeof data.ticketId !== 'string') throw Error('请选择有效任务。')
  return {
    requiredComponents: plain || data.mode !== 'develop' ? undefined : data.requiredComponents,
    projectId: p.id,
    provider,
    role,
    ticketId: data.ticketId,
    destination,
    ...(!plain &&
    typeof data.clientRevision === 'number' &&
    Number.isSafeInteger(data.clientRevision) &&
    data.clientRevision > 0
      ? { clientRevision: data.clientRevision }
      : {}),
    autoOpenCodex:
      provider === 'codex' && destination === 'desktop' ? data.autoOpenCodex !== false : undefined,
    plain,
    knowledgeIds: plain ? [] : data.knowledgeIds,
    remember: !plain && data.remember === true,
    request,
    acceptance,
    mode: plain ? 'analyze' : data.mode,
    resourceIds: plain ? [] : [...new Set(data.resourceIds)],
    script: data.script || undefined,
    approval: data.script ? data.approval : undefined,
    page,
  }
}
export async function runScript(
  task: Task,
  a: Attempt,
  node: string,
  run: RunTool,
  other?: import('../shared/model').Script,
): Promise<Check> {
  if (!node) throw Error('找不到 Node.js。')
  const name = other?.name || task.input.script!
  checkScript(task.project, name, other?.fingerprint || task.input.approval)
  const cli = findNpm(node)
  const result = await run({
    file: node,
    args: [cli, '--ignore-scripts', 'run', name],
    cwd: task.project.path,
    timeout: 240000,
  })
  const detail =
    '退出码 ' +
    (result.code ?? '未知') +
    (result.timeout ? '，执行超时' : '') +
    '\n' +
    redact(result.out + '\n' + result.err).slice(-5000)
  save(join(a.dir, other ? '额外测试.txt' : '自动检查.txt'), detail)
  return {
    kind: 'script',
    name: 'npm run ' + name,
    status: result.code === 0 && !result.timeout ? 'pass' : 'fail',
    detail,
  }
}
export type Capture = (task: Task, a: Attempt, signal: AbortSignal) => Promise<Check>
export function imageDigest(a: Attempt) {
  return digest(readFileSync(join(a.dir, '网页检查.png')))
}
export function missing(checks: Check[]) {
  return checks.filter((c) => ['missing', 'fail'].includes(c.status)).map((c) => c.name)
}
