import { createWriteStream, existsSync, readFileSync, renameSync, promises as fs } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { pipeline } from 'node:stream/promises'
import { Transform, type Readable } from 'node:stream'
import * as yauzl from 'yauzl'
import * as yazl from 'yazl'
import { safeChild, excluded, sensitive, noLink, ensure, within, validPart } from './files'
const maxSize = 128 * 1024 * 1024,
  maxFile = 40 * 1024 * 1024,
  maxEntries = 2500
type Item = { path: string; size: number }
function inspect(path: string, size: number, budget: { count: number; bytes: number }) {
  const parts = path.split('/')
  if (!path || path.length > 350 || parts.length > 20 || parts.some((p) => !validPart(p)))
    throw Error('目录层级过深或文件名不支持。')
  if (parts.some(sensitive)) throw Error('检测到凭据或敏感文件，请清理后重试。')
  if (++budget.count > maxEntries || size > maxFile || (budget.bytes += size) > maxSize)
    throw Error('单份资料限 2500 项、128 MB，单文件不超过 40 MB。')
}
export async function entries(root: string) {
  if (!noLink(root).isDirectory()) throw Error('需要资料目录。')
  const list: Item[] = []
  const budget = { count: 0, bytes: 0 }
  async function visit(dir: string, base: string) {
    const files = await fs.readdir(dir, { withFileTypes: true })
    for (const f of files) {
      if (excluded(f.name)) continue
      const path = base + f.name
      const abs = join(dir, f.name)
      const st = noLink(abs)
      inspect(path, st.isFile() ? st.size : 0, budget)
      if (st.isDirectory()) await visit(abs, path + '/')
      else if (st.isFile()) list.push({ path, size: st.size })
      else throw Error('只支持普通文件和文件夹。')
    }
  }
  await visit(root, '')
  if (!list.length) throw Error('没有可导入的资料。')
  return list.sort((a, b) => (a.path < b.path ? -1 : a.path === b.path ? 0 : 1))
}
export async function fingerprint(root: string) {
  const list = await entries(root)
  const hash = createHash('sha256')
  for (const f of list) {
    hash.update(JSON.stringify([f.path, f.size]))
    hash.update(await fs.readFile(join(root, f.path)))
  }
  return { digest: hash.digest('hex'), count: list.length, paths: list.map((f) => f.path) }
}
export async function copyFolder(root: string, to: string) {
  if (within(root, to)) throw Error('目标文件夹不能放在要导入的目录内。')
  ensure(to)
  for (const file of await entries(root)) {
    const abs = safeChild(to, file.path)
    ensure(dirname(abs))
    await fs.copyFile(safeChild(root, file.path), abs, 1)
  }
}
async function unzip(source: string, to: string) {
  if (noLink(source).size > maxSize) throw Error('压缩包太大。')
  const archive = await new Promise<yauzl.ZipFile>((resolve, reject) =>
    yauzl.open(source, { lazyEntries: true, strictFileNames: true }, (error, value) =>
      error ? reject(error) : resolve(value),
    ),
  )
  const budget = { count: 0, bytes: 0 },
    seen = new Set<string>()
  let written = 0
  try {
    await new Promise<void>((resolve, reject) => {
      archive.on('error', reject)
      archive.on('end', resolve)
      archive.on('entry', (file: yauzl.Entry) => {
        const handle = async () => {
          const name = file.fileName.replace(/\/$/, '')
          if (((file.externalFileAttributes >>> 16) & 0xf000) === 0xa000 || file.isEncrypted())
            throw Error('不支持链接或加密的压缩包。')
          inspect(name, file.uncompressedSize, budget)
          if (seen.has(name.toLowerCase())) throw Error('压缩包内有重名文件。')
          seen.add(name.toLowerCase())
          if (!file.fileName.endsWith('/') && !name.split('/').some(excluded)) {
            const dest = safeChild(to, name)
            ensure(dirname(dest))
            const stream = await new Promise<Readable>((res, rej) =>
              archive.openReadStream(file, (e, s) => (e ? rej(e) : res(s))),
            )
            let size = 0
            await pipeline(
              stream,
              new Transform({
                transform(chunk, _, cb) {
                  written += chunk.length
                  size += chunk.length
                  if (written > maxSize || size > maxFile) return cb(Error('解压超限。'))
                  cb(null, chunk)
                },
              }),
              createWriteStream(dest, { flags: 'wx' }),
            )
          }
          archive.readEntry()
        }
        handle().catch(reject)
      })
      archive.readEntry()
    })
  } finally {
    archive.close()
  }
}
export async function stageImport(source: string, staging: string) {
  if (!(await fs.stat(source).then((x) => x.isDirectory()))) {
    if (!/\.zip$/i.test(source)) throw Error('仅支持文件夹或 ZIP。')
    await unzip(source, staging)
    const children = await fs.readdir(staging, { withFileTypes: true })
    if (children.length === 1 && children[0].isDirectory()) return join(staging, children[0].name)
  } else await copyFolder(source, staging)
  return staging
}
export async function exportArchive(root: string, to: string) {
  if (existsSync(to)) throw Error('同名文件已存在。')
  const zip = new yazl.ZipFile()
  for (const f of await entries(root)) zip.addFile(safeChild(root, f.path), basename(root) + '/' + f.path)
  zip.end()
  const tmp = to + '.' + randomUUID() + '.part'
  await pipeline(zip.outputStream, createWriteStream(tmp, { flags: 'wx' }))
  renameSync(tmp, to)
}
export function readPreview(root: string, path: string) {
  const file = safeChild(root, path)
  if (path.split('/').some(sensitive) || !noLink(file).isFile()) throw Error('不允许读取此文件。')
  if (/\.(png|jpe?g|webp|gif)$/i.test(path) && noLink(file).size <= 2 * 1024 * 1024) {
    const type = path.split('.').at(-1)!.toLowerCase().replace('jpg', 'jpeg')
    return 'data:image/' + type + ';base64,' + readFileSync(file).toString('base64')
  }
  if (noLink(file).size > 160 * 1024) return '文件大于 160 KB，请在资源目录中打开。'
  const data = readFileSync(file)
  if (data.includes(0)) return '这是二进制文件，请在资源目录中查看。'
  return data.toString('utf8')
}
