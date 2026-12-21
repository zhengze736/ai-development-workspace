import { join, resolve } from 'node:path'
import { readFileSync, writeFileSync, copyFileSync, readdirSync, lstatSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { seeds, builtPath, builtinDigest } from '../src/desktop/library.ts'
import { primaryId, widgetId } from '../src/shared/model.ts'
import { fingerprint } from '../src/desktop/archives.ts'
import { hashes, verify } from '../resources/01 工作流/前端自动化开发/0.5.0/scripts/manage.mjs'

const write = process.argv.includes('--write')
const folder = (id) =>
  builtPath(
    resolve('resources'),
    seeds.find((row) => row[3] === id),
  )
const workflow = folder(primaryId),
  sdk = folder(widgetId),
  embedded = join(workflow, 'assets/customizer-sdk')
const manifest = JSON.parse(readFileSync(join(sdk, 'manifest.json'), 'utf8'))
assert.equal(manifest.files.length, 8)
const handled = new Set()
for (const item of manifest.files) {
  assert.match(item.file, /^visual-customizer-([a-z-]+)-[\d.]+\.tgz$/)
  const name = /^visual-customizer-([a-z-]+)-[\d.]+\.tgz$/.exec(item.file)[1]
  assert.ok(!handled.has(name))
  handled.add(name)
  const pkg = JSON.parse(readFileSync(resolve('sdk/packages', name, 'package.json'), 'utf8'))
  assert.equal('visual-customizer-' + name + '-' + pkg.version + '.tgz', item.file)
  assert.equal(pkg.name, '@visual-customizer/' + name)
  const source = write ? resolve('sdk/artifacts/packages', item.file) : join(sdk, item.file)
  assert.ok(lstatSync(source).isFile())
  const sha = createHash('sha256').update(readFileSync(source)).digest('hex')
  if (write) {
    copyFileSync(source, join(sdk, item.file))
    copyFileSync(source, join(embedded, item.file))
    item.sha256 = sha
  } else assert.equal(sha, item.sha256, item.file)
}
if (write) {
  for (const root of [sdk, embedded])
    writeFileSync(join(root, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
  const files = hashes(workflow)
  delete files['checksums.json']
  const metadata = JSON.parse(readFileSync(join(workflow, 'workflow.json'), 'utf8'))
  writeFileSync(
    join(workflow, 'checksums.json'),
    JSON.stringify({ version: metadata.version, files }, null, 2) + '\n',
  )
}
const wf = verify(workflow)
for (const file of readdirSync(embedded)) {
  if (!lstatSync(join(embedded, file)).isFile()) continue
  assert.ok(
    readFileSync(join(embedded, file)).equals(readFileSync(join(sdk, file))),
    file + ' differs between workflow and SDK',
  )
}
const results = {}
for (const row of seeds) results[row[3]] = (await fingerprint(builtPath(resolve('resources'), row))).digest
if (write) {
  const file = 'src/desktop/library.ts'
  let next = readFileSync(file, 'utf8')
  for (const [name, id] of [
    ['primaryId', primaryId],
    ['widgetId', widgetId],
  ]) {
    const before = '[' + name + "]: '" + builtinDigest[id] + "'"
    assert.ok(next.includes(before), 'Unrecognized version table')
    next = next.replace(before, '[' + name + "]: '" + results[id] + "'")
    results[id] = builtinDigest[id]
  }
  assert.deepEqual(
    results,
    builtinDigest,
    'Unrelated resource changed. Review its version and license first.',
  )
  writeFileSync(file, next)
} else assert.deepEqual(results, builtinDigest, 'One or more resource files have changed')
console.log(
  'Workflow',
  wf.version,
  'files',
  wf.fileCount,
  'packages',
  handled.size,
  'built-in assets',
  seeds.length,
)
