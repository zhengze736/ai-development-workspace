import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Store } from '../src/desktop/store'
import { parseRepository, newerVersion, latest, verifyInstaller, Updates } from '../src/desktop/updates'
import { setupName } from '../src/shared/release'
import { digest, ensure } from '../src/desktop/files'

const repo = 'office-app/ADWorkspace'
const file = setupName('0.10.0')
const asset = {
  name: file,
  size: 3,
  state: 'uploaded',
  digest: 'sha256:' + digest('abc'),
  browser_download_url: 'https://github.com/' + repo + '/releases/download/v0.10.0/' + file,
}
const release = { tag_name: 'v0.10.0', draft: false, prerelease: false, assets: [asset] }
const mock = (data: unknown) => async () => Response.json(data)
test('更新源仅允许 GitHub 仓库并按数字比较稳定版本', () => {
  assert.equal(parseRepository('https://github.com/' + repo + '.git'), repo)
  for (const x of [
    'http://127.0.0.1/a/b',
    'https://github.com.evil/a/b',
    'a/..',
    'a/b?tag=evil',
    'a/b/c',
    'a/%2e',
    'a/b#private',
    'u:token@host/a',
  ])
    assert.throws(() => parseRepository(x))
  assert.equal(newerVersion('v0.10.0', '0.9.99'), true)
  assert.equal(newerVersion('1.0.0', '1.1.0'), false)
  assert.equal(newerVersion('1.0.0', '1.0.0'), false)
  assert.throws(() => newerVersion('1.1.1-rc.1', '1.0.0'))
})
test('更新仅手动访问单一发布地址，版本更换后使旧响应失效', async () => {
  const db = new Store(':memory:')
  try {
    let calls = 0
    const updates = new Updates(db, '0.5.0', async (url, options) => {
      calls++
      assert.equal(url, 'https://api.github.com/repos/' + repo + '/releases/latest')
      assert.equal(options.credentials, 'omit')
      assert.equal(options.redirect, 'error')
      assert.equal(options.body, undefined)
      return Response.json(release)
    })
    updates.setRepository(repo)
    assert.equal(calls, 0)
    assert.equal((await updates.check()).newer, true)
    assert.equal(calls, 1)
    assert.equal(updates.release().file, file)
    updates.setRepository('')
    assert.throws(() => updates.release())
    await assert.rejects(() => updates.check(), /填写/)
    assert.equal(calls, 1)
  } finally {
    db.close()
  }
})
test('拒绝草稿、预发布、错误发行版和外部下载地址，核对文件内容', async () => {
  for (const item of [
    { draft: true },
    { prerelease: true },
    { tag_name: '0.10.0-beta' },
    { assets: [{ ...asset, name: 'other.exe' }] },
    { assets: [{ ...asset, browser_download_url: 'https://example.com/update.exe' }] },
  ])
    await assert.rejects(() => latest(repo, '0.4.0', mock({ ...release, ...item })))
  await assert.rejects(
    () => latest(repo, '0.5.0', async () => new Response(null, { status: 404 })),
    /公开仓库/,
  )
  const info = await latest(repo, '0.5.0', mock(release))
  const root = mkdtempSync(join(ensure(resolve('verification')), 'adw-update-'))
  const path = join(root, file)
  writeFileSync(path, 'abc')
  assert.match(await verifyInstaller(path, info), /一致/)
  writeFileSync(path, 'abd')
  await assert.rejects(() => verifyInstaller(path, info), /不匹配/)
  writeFileSync(path, 'abcd')
  await assert.rejects(() => verifyInstaller(path, info), /大小/)
})
