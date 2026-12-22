import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { createTwoFilesPatch } from 'diff'
import { sensitive, excluded, digest, redact } from './files'
import type { Change } from '../shared/model'
export type Snapshot = {
  files: Map<string, { hash: string; text?: string }>
  hash: string
  skipped: number
  incomplete?: boolean
  limited: boolean
}
export async function snapshot(root: string, abort?: AbortSignal, hashesOnly=false): Promise<Snapshot> {
  const binary =
    /\.(?:png|ico|jpe?g|webp|gif|woff2?|ttf|otf|mp[34]|wav|webm|ogg|glb|fbx|uasset|umap|pdf|docx?|xlsx?|pptx?|gz|tgz)$/i
  const files: Snapshot['files'] = new Map()
  let bytes = 0,
    textSize = 0,
    skipped = 0,
    limited = false,
    count = 0,
    incomplete = false
  async function walk(folder: string, rel: string) {
    if (limited) return
    const list = await fs.readdir(folder, { withFileTypes: true })
    list.sort((a, b) => (a.name < b.name ? -1 : 1))
    for (const item of list) {
      abort?.throwIfAborted()
      if (++count > 45000) {
        limited = true
        break
      }
      const name = item.name
      if (
        sensitive(name) ||
        name === '.obsidian' ||
        /^codegraph\.db/i.test(name) ||
        excluded(name) ||
        /^(?:tmp|temp|artifacts|\.data|\.local|verification|\.playwright-cli|\.agents|\.cursor|\.windsurf)$/i.test(
          name,
        ) ||
        /\.(log|tmp|bak|map|sqlite|db|zip|7z|rar|exe|dll)$/i.test(name)
      )
        continue
      if (item.isSymbolicLink()) {
        incomplete = true
        skipped++
        continue
      }
      const path = join(folder, name),
        relative = rel + name
      try {
        if (item.isDirectory()) {
          if (relative.split('/').length < 24) await walk(path, relative + '/')
          else limited = true
        } else if (item.isFile()) {
          const st = await fs.lstat(path)
          if (!st.isFile()) {
            incomplete = true
            skipped++
            continue
          }
          if (binary.test(name) || st.size > 3 * 1024 * 1024 || bytes > 200 * 1024 * 1024) {
            files.set(relative, { hash: 'meta:' + st.size + '-' + st.mtimeMs })
            skipped++
            continue
          }
          const data = await fs.readFile(path)
          bytes += data.length
          let text: string | undefined
          if (!hashesOnly && data.length <= 96 * 1024 && !data.includes(0) && textSize < 16 * 1024 * 1024) {
            text = redact(data.toString('utf8'))
            textSize += data.length
          }
          files.set(relative, { hash: digest(data), text })
        }
      } catch {
        abort?.throwIfAborted()
        incomplete = true
        skipped++
      }
    }
  }
  await walk(root, '')
  const hash = digest(JSON.stringify([...files].map(([name, file]) => [name, file.hash])))
  return { files, hash, skipped, limited, incomplete }
}
export function changes(before: Snapshot, after: Snapshot) {
  const result: Change[] = []
  let limit = 450000
  const names = new Set([...before.files.keys(), ...after.files.keys()])
  for (const path of names) {
    const old = before.files.get(path),
      now = after.files.get(path)
    if (old?.hash === now?.hash) continue
    let patch: string | undefined
    if (limit > 0 && (!old || old.text !== undefined) && (!now || now.text !== undefined)) {
      const diff = createTwoFilesPatch(path, path, old?.text || '', now?.text || '', '', '', {
        context: 3,
        timeout: 50,
      })
      patch = diff?.slice(0, Math.min(24000, limit))
      limit -= patch?.length || 0
      if (patch && diff && patch.length < diff.length) patch += '\n… 文本较长，请到工程中核对。'
    }
    result.push({ path, type: !old ? '新增' : !now ? '删除' : '修改', patch })
  }
  return result
}
