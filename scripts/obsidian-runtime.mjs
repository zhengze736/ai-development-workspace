// Build-only. The desktop starts this pinned local MCP with a dedicated stdio pipe, no listening port.
import { build } from 'esbuild'
import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync, readdirSync } from 'node:fs'
import { join, resolve, relative } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
const pkg = '@oomkapwn/enquire-mcp'
const version = '3.11.6'
const source = resolve('integrations/obsidian'),
  home = resolve('.local', 'obsidian-' + version),
  dir = join(home, 'build')
const runtime = join(home, 'runtime'),
  out = join(runtime, 'enquire.mjs')
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const lock = readFileSync(join(source, 'package-lock.json'))
const packages = JSON.parse(lock).packages
if (
  packages['node_modules/' + pkg]?.version !== version ||
  packages['node_modules/' + pkg].integrity !==
    'sha512-hCfdtDi2dAZQwFKcB/F0vl1PD11vZYYm8wmTTslu9XERNRV1Ye3Ns8zldnvt8d5aH+bbNBpRy8PP9WtoZKCkzQ=='
)
  throw Error('Unexpected memory runtime')
for (const x of Object.values(packages))
  if (x.resolved && (!x.integrity || !x.resolved.startsWith('https://registry.npmjs.org/')))
    throw Error('Only locked public dependencies may be bundled')
const entry = join(dir, 'node_modules', pkg, 'dist', 'index.js')
mkdirSync(dir, { recursive: true })
mkdirSync(runtime, { recursive: true })
const marker = join(dir, '.verified-lock')
const id = hash(Buffer.concat([lock, readFileSync(join(source, 'package.json'))]))
if (!existsSync(entry) || !existsSync(marker) || readFileSync(marker, 'utf8') !== id) {
  const npm = process.env.npm_execpath
  if (!npm || !npm.toLowerCase().endsWith('npm-cli.js')) throw Error('Please use npm run tools:prepare')
  for (const name of ['package.json', 'package-lock.json']) copyFileSync(join(source, name), join(dir, name))
  execFileSync(
    process.execPath,
    [npm, 'ci', '--omit=optional', '--ignore-scripts', '--no-fund', '--no-audit', '--prefer-offline'],
    { cwd: dir, stdio: 'inherit', timeout: 300000, windowsHide: true },
  )
  writeFileSync(marker, id)
}
const info = JSON.parse(readFileSync(join(dir, 'node_modules', pkg, 'package.json'), 'utf8'))
if (info.version !== version || info.license !== 'MIT') throw Error('Unverified memory engine')
const result = await build({
  entryPoints: [entry],
  outfile: out,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  metafile: true,
  legalComments: 'eof',
  external: Object.keys(info.optionalDependencies || {}),
  banner: {
    js: "import {createRequire as makeRequire} from 'node:module';const require=makeRequire(import.meta.url);",
  },
})
const origins = new Set()
for (const p of Object.keys(result.metafile.inputs)) {
  const path = relative(dir, resolve(p)).replaceAll('\\', '/')
  if (!path.startsWith('node_modules/')) throw Error('Unexpected input outside memory runtime ' + path)
  if (!/\.([cm]?js|json)$/.test(p)) throw Error('Unexpected runtime file ' + p)
  const root = path.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1]
  if (!root || !packages[root]) throw Error('Module absent from lock ' + path)
  origins.add(root)
}
const notice = [...origins]
  .sort()
  .map((origin) => {
    const root = join(dir, origin)
    const p = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
    const license = readdirSync(root).find((f) => /^licen[sc]e(\.md|\.txt)?$/i.test(f))
    if (!license) throw Error('Missing license ' + p.name)
    return [p.name + ' ' + p.version, p.license, readFileSync(join(root, license), 'utf8')].join('\n')
  })
  .join('\n\n')
writeFileSync(join(runtime, 'THIRD-PARTY-NOTICES.txt'), notice)
const help = execFileSync(process.execPath, [out, 'serve', '--help'], {
  encoding: 'utf8',
  windowsHide: true,
  timeout: 20000,
})
if (!help.includes('--enabled-tools') || !help.includes('--enable-write')) throw Error('Unexpected CLI')
const digest = hash(readFileSync(out))
writeFileSync(join(runtime, 'runtime.json'), JSON.stringify({ version, digest }))
console.log('Verified local Obsidian MCP', version, 'including licenses for', origins.size, 'packages')
