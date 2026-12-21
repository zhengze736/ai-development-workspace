import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const bundled = resolve(root, '../resources/02 组件库/公共可视化组件库/0.3.0')
const manifest = JSON.parse(readFileSync(resolve(bundled, 'manifest.json'), 'utf8'))
// npm can change the tar envelope without changing the installed files.
// These eight small packages contain regular files only.
function contents(bytes) {
  const tar = gunzipSync(bytes, { maxOutputLength: 8 * 1024 * 1024 })
  const result = new Map()
  for (let i = 0; i + 512 <= tar.length;) {
    const title = tar
      .subarray(i, i + 100)
      .toString('utf8')
      .split('\0')[0]
    if (!title) break
    const size = parseInt(tar.subarray(i + 124, i + 136).toString('ascii'), 8)
    assert.match(title, /^package\/(?:LICENSE|package\.json|dist\/[A-Za-z0-9._-]+)$/)
    assert.ok(
      [0, 48].includes(tar[i + 156]) &&
        !result.has(title) &&
        Number.isSafeInteger(size) &&
        size >= 0 &&
        i + 512 + size <= tar.length,
    )
    result.set(
      title,
      createHash('sha256')
        .update(tar.subarray(i + 512, i + 512 + size))
        .digest('hex'),
    )
    i += 512 + Math.ceil(size / 512) * 512
  }
  for (const file of ['LICENSE', 'package.json', 'dist/index.js', 'dist/index.d.ts'])
    assert.ok(result.has('package/' + file), file)
  return result
}
assert.equal(manifest.files.length, 8)
for (const { file, sha256 } of manifest.files) {
  assert.match(file, /^visual-customizer-[a-z-]+-[\d.]+\.tgz$/)
  const original = readFileSync(resolve(bundled, file))
  const built = readFileSync(resolve(root, 'artifacts/packages', file))
  assert.equal(createHash('sha256').update(original).digest('hex'), sha256, file)
  assert.deepEqual(contents(built), contents(original), file + ' differs from bundled component package')
  console.log('OK', file, built.equals(original) ? 'identical archive' : 'identical file contents')
}
