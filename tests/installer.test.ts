import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { setupName, product, type Update } from '../src/shared/release'
import { Installer, downloadFile, localRelease } from '../src/desktop/installer'
import { ensure, digest } from '../src/desktop/files'
import { Store } from '../src/desktop/store'
import { Updates } from '../src/desktop/updates'
const folder = () => mkdtempSync(join(ensure(resolve('verification')), 'v060-update-'))
const meta = async () => ({ name: product, version: '0.9.0', signature: 'NotSigned', publisher: '' })
const data = 'synthetic setup - never execute'
function fixture() {
  const dir = folder(),
    name = setupName('0.9.0'),
    file = join(dir, name)
  writeFileSync(file, data)
  writeFileSync(file + '.sha256', digest(data) + '  ' + name + '\n')
  return { dir, file, name }
}
test('本机升级会复核发行版、版本、摘要、签名与文件变动，安装前检查任务并备份数据库', async () => {
  const { dir, file } = fixture()
  assert.throws(() => localRelease(file, '1.0.0'), /更新/)
  await assert.rejects(
    () => new Installer(dir, '0.6.0', async () => ({ ...(await meta()), name: 'other' })).local(file),
    /产品名/,
  )
  await assert.rejects(
    () =>
      new Installer(dir, '0.6.0', async () => ({ ...(await meta()), signature: 'HashMismatch' })).local(file),
    /签名/,
  )
  const u = new Installer(dir, '0.6.0', meta)
  const db = new Store(join(dir, 'workspace.sqlite'))
  db.set('project', 'known', { name: '原项目' })
  let invoked = 0
  try {
    const a = await u.local(file)
    const never = async () => {
      throw Error('不应启动程序')
    }
    await assert.rejects(() => u.launch('wrong', db, never, () => true), /失效/)
    await assert.rejects(() => u.launch(a.token, db, never, () => false), /结束任务/)
    writeFileSync(file, 'X'.repeat(data.length))
    await assert.rejects(() => u.launch(a.token, db, never, () => true), /不匹配/)
    writeFileSync(file, data)
    const b = await u.local(file)
    const path = await u.launch(
      b.token,
      db,
      async (p) => {
        assert.equal(p, file)
        invoked++
      },
      () => true,
    )
    assert.equal(invoked, 1)
    const copy = new Store(path, true)
    try {
      assert.deepEqual(copy.get('project', 'known'), { name: '原项目' })
    } finally {
      copy.close()
    }
    await assert.rejects(() => u.launch(b.token, db, never, () => true), /失效/)
  } finally {
    db.close()
  }
})
test('拒绝缺少摘要、名称被替换及未获信任的远程地址', async () => {
  const { dir, file } = fixture()
  const other = join(dir, setupName('0.9.1'))
  writeFileSync(other, 'no digest')
  assert.throws(() => localRelease(other, '0.6.0'), /同一目录/)
  writeFileSync(file + '.sha256', digest(data) + '  wrong.exe')
  assert.throws(() => localRelease(file, '0.6.0'), /校验文件/)
  const out = join(dir, 'test.exe')
  const bad: Update = {
    file: setupName('2.0.0'),
    version: '2.0.0',
    digest: digest('test'),
    size: 4,
    repository: 'team/app',
    newer: true,
    url: '',
    assetUrl: 'https://example.org/other.exe',
  }
  await assert.rejects(() => downloadFile(bad, out, async () => new Response(data)), /下载地址/)
  bad.assetUrl = 'https://github.com/team/app/releases/download/v2.0.0/' + bad.file
  await assert.rejects(
    () =>
      downloadFile(
        bad,
        out,
        async () =>
          new Response(null, { status: 302, headers: { location: 'https://example.com/redirect' } }),
      ),
    /域名/,
  )
  assert.ok(!existsSync(out))
  const inst = new Installer(dir, '0.6.0', meta)
  await assert.rejects(() => inst.online(bad, async () => new Response('fake')), /不匹配/)
  assert.equal(inst.pending, undefined)
  const verified = await inst.online(
    {
      ...bad,
      version: '0.9.0',
      file: setupName('0.9.0'),
      assetUrl: 'https://github.com/team/app/releases/download/0.9.0/' + setupName('0.9.0'),
    },
    async (url, options) => {
      assert.equal(options.credentials, 'omit')
      return url.startsWith('https://github.com')
        ? new Response(null, {
            status: 302,
            headers: { location: 'https://release-assets.githubusercontent.com/test' },
          })
        : new Response('test')
    },
  )
  assert.equal(verified.source, 'github')
  assert.equal(verified.digest, digest('test'))
  const again = await inst.online(
    {
      ...bad,
      version: '0.9.0',
      file: setupName('0.9.0'),
      assetUrl: 'https://github.com/team/app/releases/download/0.9.0/' + setupName('0.9.0'),
    },
    async () => {
      throw Error('相同内容无需重复下载')
    },
  )
  assert.equal(again.digest, verified.digest)
  assert.notEqual(again.token, verified.token)
  assert.equal(readFileSync(file, 'utf8'), data)
})
test('每次启动检查需显式开启，仓库切换不继承授权', () => {
  const db = new Store(':memory:')
  try {
    const u = new Updates(db, '0.6.0', async () => {
      throw Error('offline')
    })
    assert.equal(u.checkAtLaunch, false)
    u.setRepository('local/desktop')
    u.setCheckAtLaunch(true)
    assert.equal(u.checkAtLaunch, true)
    u.setRepository('new/app')
    assert.equal(u.checkAtLaunch, false)
  } finally {
    db.close()
  }
})
