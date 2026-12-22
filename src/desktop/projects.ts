import { existsSync, realpathSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { verifyOrca } from './orca'
import { starters } from '../shared/workspace'
import { type Project, type Script, active } from '../shared/model'
import { digest, within, localFolder, noLink, readSmall, redact } from './files'
import type { Library } from './library'
import type { Store } from './store'

function pkg(root: string) {
  try {
    return JSON.parse(readSmall(join(root, 'package.json'), 512 * 1024))
  } catch {
    return {}
  }
}
export function detectProject(path: string): Project {
  const root = localFolder(path)
  let vcs: Project['vcs'] = '文件夹',
    branch = ''
  for (let dir = root; dirname(dir) !== dir; dir = dirname(dir)) {
    const git = join(dir, '.git'),
      svn = join(dir, '.svn', 'wc.db')
    if (existsSync(git)) {
      try {
        const st = noLink(git)
        if (st.isDirectory() && existsSync(join(git, 'HEAD'))) {
          const head = readSmall(join(git, 'HEAD'), 4096).trim()
          if (/^ref: refs\/|^[a-f0-9]{40,64}$/i.test(head)) {
            vcs = 'Git'
            branch = head.startsWith('ref: ') ? head.replace('ref: refs/heads/', '') : head.slice(0, 9)
            break
          }
        } else if (st.isFile() && readSmall(git, 2048).startsWith('gitdir: ')) {
          vcs = 'Git'
          branch = '工作树'
          break
        }
      } catch {}
    }
    if (existsSync(svn)) {
      vcs = 'SVN'
      break
    }
  }
  const info = pkg(root)
  const deps = { ...info.dependencies, ...info.devDependencies }
  const names: Record<string, string> = {
    electron: 'Electron',
    next: 'Next.js',
    nuxt: 'Nuxt',
    react: 'React',
    vue: 'Vue',
    '@angular/core': 'Angular',
    svelte: 'Svelte',
    vite: 'Vite',
    typescript: 'TypeScript',
  }
  const stack =
    Object.keys(names)
      .filter((key) => deps[key])
      .map((k) => names[k])
      .slice(0, 3)
      .join(' · ') ||
    (existsSync(join(root, 'index.html'))
      ? 'HTML / JS'
      : info.name
        ? 'Node.js'
        : existsSync(join(root, 'pyproject.toml'))
          ? 'Python'
          : '本地工程')
  return {
    id: digest(process.platform === 'win32' ? root.toLowerCase() : root).slice(0, 24),
    path: root,
    name: basename(root),
    vcs,
    stack,
    branch,
    updated: Date.now(),
  }
}
export function getScripts(project: Project): Script[] {
  const root = project.path,
    info = pkg(root)
  if (typeof info?.scripts !== 'object' || !info.scripts) return []
  const npmConfig = join(root, '.npmrc')
  const configMeta = existsSync(npmConfig) ? noLink(npmConfig) : null
  const fingerprint = digest(
    readSmall(join(root, 'package.json'), 512 * 1024) +
      JSON.stringify([configMeta?.mtimeMs, configMeta?.size]),
  )
  return Object.keys(info.scripts)
    .filter(
      (name) =>
        /^(?:test|typecheck|lint|check|build)(?::[a-z\d_-]+)*$/i.test(name) &&
        !/(?:deploy|upload|publish|release|start|watch|push)/i.test(name) &&
        typeof info.scripts[name] === 'string' &&
        info.scripts[name].length <= 1000,
    )
    .map((name) => ({ name, body: redact(String(info.scripts[name])).slice(0, 1000), fingerprint }))
}
export class Projects {
  constructor(
    private db: Store,
    private library: Library,
  ) {}
  inspect(path: string) {
    const root = localFolder(path)
    if (
      root
        .split(/[\\/]/)
        .some((part) =>
          ['.ssh', '.aws', '.codex', '.adw-data', '.gnupg', '.svn', '.git', 'node_modules'].includes(part.toLowerCase()),
        )
    )
      throw Error('请选择具体项目目录，不能使用凭据或工具内部目录。')
    if (
      within(root, this.library.home) ||
      within(root, this.library.source) ||
      within(this.library.source, root) ||
      within(this.library.home, root) ||
      root === homedir() ||
      /^[a-z]:\\(?:windows|program files(?: \(x86\))?)(?:\\|$)/i.test(root)
    )
      throw Error('请选择独立的业务工程，不能使用系统目录、整个用户目录或资料库。')
    const p = detectProject(root)
    const old = this.db.get<Project>('project', p.id)
    p.orca = old?.orca
    if (old?.orca) p.name = old.name
    p.preferred = old?.preferred
    if (old?.starter && !['react', 'vue', 'html'].includes(old.starter)) p.stack = starters[old.starter]
    if (old?.starter === 'html') p.stack = 'HTML / JS'
    p.role = old?.role
    p.provider = old?.provider
    p.starter = old?.starter
    p.installable = old?.installable
    return p
  }
  add(path: string) {
    const p=this.inspect(path)
    this.db.set('project', p.id, p)
    return p
  }
  verify(p: Project) {
    verifyOrca(p)
    if (
      !existsSync(p.path) ||
      !statSync(p.path).isDirectory() ||
      resolve(p.path) !== realpathSync.native(p.path)
    )
      throw Error('项目路径已移动或被替换，请重新添加。')
    if (this.db.project(p.id).path !== p.path) throw Error('项目发生变化，请重新选择。')
  }
  forget(id: string) {
    if (
      this.db
        .summaries()
        .some(
          (t) => active(t.status) && (t.projectId === id || this.db.task(t.id).group?.plan.backendId === id),
        )
    )
      throw Error('请先暂停该项目的任务。')
    // Re-adding the same directory must never silently reactivate client access.
    for (const grant of this.db.list<import('../shared/client').Grant>('clientGrant'))
      if (grant.projectId === id) this.db.remove('clientGrant', id + ':' + grant.role)
    this.db.remove('linkedGraph', id)
    this.db.remove('autoLesson', id)
    for (const lesson of this.db.list<import('../shared/organize').Lesson>('pendingLesson'))
      if (lesson.projectId === id) this.db.remove('pendingLesson', lesson.taskId)
    for (const link of this.db.list<import('../shared/coordination').GroupLink>('business'))
      if ([link.projectId, link.backendId, link.designId, link.ueId].includes(id))
        this.db.remove('business', link.projectId)
    this.db.remove('project', id)
  }
}
