// Build-time only. The desktop never invokes a package manager to bootstrap its own indexer.
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, existsSync, writeFileSync, mkdirSync, createWriteStream, renameSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { execFileSync } from 'node:child_process'
import { open } from 'yauzl'
const version = '1.6.7'
const url =
  'https://github.com/colbymchenry/codegraph/releases/download/v' + version + '/codegraph-win32-x64.zip'
const expected = 'b2c7c9d71ecb7616103f50b9592e15cbc21877667d3c4f530a48ed354060ad2c'
const home = resolve('.local', 'codegraph-' + version)
const folder = join(home, 'runtime')
const file = join(home, 'release.zip')
mkdirSync(home, { recursive: true })
if (!existsSync(file)) {
  const tmp = join(home, randomUUID() + '.download')
  if (process.env.ADW_CODEGRAPH_ARCHIVE) writeFileSync(tmp, readFileSync(process.env.ADW_CODEGRAPH_ARCHIVE))
  else
    execFileSync(
      join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'curl.exe'),
      [
        '-fsSL',
        '--proto',
        '=https',
        '--proto-redir',
        '=https',
        '--retry',
        '2',
        '--max-time',
        '240',
        url,
        '-o',
        tmp,
      ],
      { windowsHide: true },
    )
  if (createHash('sha256').update(readFileSync(tmp)).digest('hex') !== expected)
    throw Error('CodeGraph release digest mismatch')
  renameSync(tmp, file)
}
if (createHash('sha256').update(readFileSync(file)).digest('hex') !== expected)
  throw Error('Untrusted CodeGraph archive.')
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const hashes = {}
await new Promise((yes, no) =>
  open(file, { lazyEntries: true, strictFileNames: true }, (err, zip) => {
    if (err) {
      no(err)
      return
    }
    zip.on('error', no)
    zip.on('end', yes)
    zip.on('entry', (e) => {
      if (e.fileName.endsWith('/')) return zip.readEntry()
      if (
        !e.fileName.startsWith('codegraph-win32-x64/') ||
        e.fileName.includes('..') ||
        e.fileName.includes(':')
      )
        return no(Error('Invalid entry path'))
      const name = e.fileName.slice('codegraph-win32-x64/'.length)
      const path = join(folder, name)
      mkdirSync(dirname(path), { recursive: true })
      zip.openReadStream(e, (error, stream) => {
        if (error) {
          no(error)
          return
        }
        pipeline(stream, createWriteStream(path))
          .then(() => {
            hashes[name] = digest(readFileSync(path))
            zip.readEntry()
          })
          .catch(no)
      })
    })
    zip.readEntry()
  }),
)
writeFileSync(join(home, 'files.json'), JSON.stringify(hashes))
const binary = join(folder, 'node.exe')
const versionText = execFileSync(
  binary,
  ['--liftoff-only', join(folder, 'lib/dist/bin/codegraph.js'), '--version'],
  { encoding: 'utf8', windowsHide: true, env: { ...process.env, CODEGRAPH_TELEMETRY: '0' } },
)
if (versionText.trim() !== version) throw Error('Unexpected CodeGraph runtime')
console.log('Verified CodeGraph', version, Object.keys(hashes).length, 'files')
