import { readFileSync, readdirSync, existsSync, writeFileSync, mkdirSync } from 'node:fs'
import { resolve, join, dirname, basename } from 'node:path'
const used = new Set()
const messages = []
function notice(name, folder) {
  let p = folder
  while (!existsSync(join(p, 'node_modules', name, 'package.json')) && p !== dirname(p)) p = dirname(p)
  const dir = join(p, 'node_modules', name)
  if (used.has(dir)) return
  used.add(dir)
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  const license = readdirSync(dir).find((file) => /^licen[sc]e(\.md|\.txt)?$/i.test(file))
  const text = license ? readFileSync(join(dir, license), 'utf8') : ''
  if (!text) console.log('Check notice', name, basename(dir))
  messages.push(
    [manifest.name + ' ' + manifest.version, manifest.license, manifest.homepage || '', text].join('\n'),
  )
  for (const dependency of Object.keys(manifest.dependencies || {})) notice(dependency, dir)
}
for (const name of [
  'smol-toml',
  'yaml',
  'react',
  'react-dom',
  'react-markdown',
  'remark-gfm',
  'lucide-react',
  'yauzl',
  'yazl',
  'diff',
  '@babel/parser',
  '@vue/compiler-dom',
])
  notice(name, resolve('.'))
mkdirSync('out', { recursive: true })
writeFileSync('out/THIRD-PARTY-NOTICES.txt', messages.sort().join('\n\n----------\n\n'))
console.log('Third-party notices', messages.length)
