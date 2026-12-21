import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import { appVersion, product, setupName, community } from '../src/shared/release'
import { seeds, builtPath } from '../src/desktop/library'
import { widgetId } from '../src/shared/model'
import { publicIds } from '../src/shared/catalog'

test('Open 发行版的安装标识和本机维护入口与既有应用分离', () => {
  const manifest = JSON.parse(readFileSync('package.json', 'utf8'))
  const builder = parse(readFileSync('electron-builder.yml', 'utf8'))
  assert.equal(manifest.license, 'MIT')
  assert.equal(manifest.scripts.postshare, undefined)
  assert.equal(community, false)
  assert.equal(product, 'AI Development Workspace Open')
  assert.equal(builder.productName, product)
  assert.equal(manifest.productName, product)
  assert.equal(builder.appId, 'com.localdev.aidevelopmentworkspace.open')
  assert.equal(builder.nsis.deleteAppDataOnUninstall, false)
  assert.equal(builder.nsis.artifactName.replace('${version}', appVersion), setupName(appVersion))
  assert.notEqual(setupName(appVersion), setupName(appVersion, true))
  assert.match(setupName(appVersion), /-Open-Setup-/)
  assert.match(setupName(appVersion, true), /-Community-Setup-/)
  assert.equal(seeds.length, 17)
  assert.equal(publicIds.length, 5)
})

test('组件源码和允许再分发的许可随工作台一同交付', () => {
  const sdk = seeds.find((row) => row[3] === widgetId)
  assert.ok(sdk)
  const folder = builtPath('resources', sdk)
  const manifest = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8'))
  const license = readFileSync('LICENSE', 'utf8').replaceAll('\r\n', '\n')
  assert.equal(manifest.files.length, 8)
  for (const { file } of manifest.files) {
    const name = /^visual-customizer-([a-z-]+)-[\d.]+\.tgz$/.exec(file)?.[1]
    assert.ok(name)
    const dir = join('sdk/packages', name)
    assert.equal(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).license, 'MIT')
    assert.equal(readFileSync(join(dir, 'LICENSE'), 'utf8').replaceAll('\r\n', '\n'), license)
    assert.ok(['index.ts', 'index.tsx'].some((entry) => existsSync(join(dir, 'src', entry))))
  }
  for (const name of ['frontend-design', 'webapp-testing', 'mcp-builder']) {
    const dir = join('resources/04 Skills', name, '1.0.0')
    assert.match(readFileSync(join(dir, 'LICENSE.txt'), 'utf8'), /Apache License/)
    assert.ok(existsSync(join(dir, 'UPSTREAM.md')))
  }
})
