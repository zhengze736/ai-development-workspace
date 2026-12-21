import { promises as fs } from 'node:fs'
import { extname } from 'node:path'
import type { Journey } from '../shared/journey'
import type { Project, Task } from '../shared/model'
import { digest, excluded, safeChild, sensitive } from './files'

export const viewTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.gif': 'image/gif',
  '.ttf': 'font/ttf',
}
export function viewRoot(project: Project, plan: Journey) {
  return plan.root === '.' ? project.path : safeChild(project.path, plan.root)
}
export async function buildStamp(t: Task) {
  const p = t.journey!
  const file = safeChild(viewRoot(t.project, p), 'index.html')
  try {
    const s = await fs.lstat(file, { bigint: true })
    if (!s.isFile()) throw Error('预览首页类型无效。')
    return [s.ino, s.ctimeNs, s.mtimeNs, s.size].join('/')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return ''
    throw e
  }
}
export async function viewFiles(t: Task, signal?: AbortSignal) {
  const plan = t.journey!
  const root = viewRoot(t.project, plan)
  const hashes = new Map<string, string>()
  let size = 0,
    seen = 0
  async function walk(dir: string, rel: string, depth: number) {
    if (depth > 20) throw Error('页面资源目录过深。')
    const list = await fs.readdir(dir, { withFileTypes: true })
    list.sort((a, b) => (a.name < b.name ? -1 : 1))
    for (const entry of list) {
      signal?.throwIfAborted()
      const name = entry.name
      if (name.startsWith('.') || sensitive(name) || excluded(name) || /^codegraph\.db/i.test(name)) continue
      if (++seen > 20000) throw Error('预览文件数量过多。')
      const path = rel + name
      if (entry.isSymbolicLink()) throw Error('预览路径含链接，请先核对工程。')
      if (
        plan.root === '.' &&
        ((depth === 0 &&
          entry.isDirectory() &&
          !/^(?:assets|styles|images|css|js|fonts|static)$/i.test(name)) ||
          /\.json$|\.config\.[cm]?js$/i.test(name))
      )
        continue
      if (entry.isDirectory()) await walk(safeChild(root, path), path + '/', depth + 1)
      else if (entry.isFile() && Object.hasOwn(viewTypes, extname(name).toLowerCase())) {
        const file = safeChild(root, path)
        const stat = await fs.stat(file)
        if (stat.size > 16 * 1024 * 1024 || (size += stat.size) > 256 * 1024 * 1024)
          throw Error('预览资源过大，请缩小本机预览范围。')
        hashes.set(path, digest(await fs.readFile(file)))
      }
    }
  }
  await walk(root, '', 0)
  if (!hashes.has('index.html')) throw Error('没有找到可预览的 index.html，请确认构建输出。')
  return { root, hashes, hash: digest(JSON.stringify([...hashes])) }
}
