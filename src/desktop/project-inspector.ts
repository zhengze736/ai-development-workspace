import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { noLink, readSmall, redact } from './files'
import type { Project } from '../shared/model'
import type { ProjectCheck } from '../shared/catalog'

// Never import, evaluate or run a project's configuration, scripts or dependencies.
export function inspectProject(p: Project): ProjectCheck {
  const has = (name: string) => {
    const path = join(p.path, name)
    try {
      return existsSync(path) && noLink(path).isFile()
    } catch {
      return false
    }
  }
  const files = [
    'package.json',
    'index.html',
    'pyproject.toml',
    'requirements.txt',
    'go.mod',
    'Cargo.toml',
    'pom.xml',
    'CMakeLists.txt',
    'tsconfig.json',
    'README.md',
  ].filter(has)
  const rules = ['AGENTS.md', 'AGENTS.override.md', 'CLAUDE.md', 'GEMINI.md'].filter(has)
  const managers: Record<string, string> = {
    'package-lock.json': 'npm',
    'npm-shrinkwrap.json': 'npm',
    'pnpm-lock.yaml': 'pnpm',
    'yarn.lock': 'Yarn',
    'bun.lock': 'Bun',
    'bun.lockb': 'Bun',
    'uv.lock': 'uv',
    'poetry.lock': 'Poetry',
  }
  const tools = Array.from(
    new Set(
      Object.keys(managers)
        .filter(has)
        .map((k) => managers[k]),
    ),
  )
  const warnings: string[] = []
  const scripts: string[] = []
  if (has('package.json')) {
    try {
      const pkg = JSON.parse(readSmall(join(p.path, 'package.json'), 524288))
      if (pkg?.scripts && typeof pkg.scripts === 'object') {
        for (const k of Object.keys(pkg.scripts)) {
          if (
            /^(?:dev|start|test|check|typecheck|lint|build|preview|verify|e2e)(?::[a-z0-9-]+)*$/i.test(k) &&
            typeof pkg.scripts[k] === 'string' &&
            redact(k) === k &&
            k.length < 70
          )
            scripts.push(k)
        }
      }
      if (!scripts.some((x) => /^(test|verify|e2e|check)(:|$)/i.test(x)))
        warnings.push('未发现常见的测试入口，请核对项目说明。')
      if (!tools.length) warnings.push('未发现根目录锁文件，请先确认依赖管理方式。')
    } catch {
      warnings.push('无法读取 package.json，请检查文件格式和大小。')
    }
  }
  if (tools.filter((t) => !['uv', 'Poetry'].includes(t)).length > 1)
    warnings.push('检测到多种前端锁文件，请核对团队约定。')
  if (!rules.length) warnings.push('根目录未发现常见的 AI 项目规则。')
  if (!files.length) warnings.push('根目录没有常见入口，工程可能位于子目录。')
  return {
    project: redact(p.name),
    stack: p.stack,
    vcs: p.vcs,
    manager: tools.join('、') || '未识别',
    scripts: scripts.slice(0, 60),
    files,
    rules,
    warnings,
  }
}
