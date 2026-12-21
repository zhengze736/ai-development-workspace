import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync, symlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { buildAntigravityDraft } from '../src/shared/antigravity-draft'
import {
  draftLink,
  findAntigravityDesktop,
  draftProjectChoices,
  isAntigravityDesktop,
} from '../src/desktop/antigravity'
import { ensure } from '../src/desktop/files'
import { inspectPermission } from '../src/desktop/antigravity-permissions'
import { defaults } from '../src/shared/workspace'
import { validateSettings } from '../src/desktop/providers'
const root = mkdtempSync(join(ensure(resolve('verification')), 'agy-transfer-'))
test('桌面草稿以需求为主，带入当前工程、补充和验收，资料路径需明确勾选', () => {
  const input = {
    mode: 'develop' as const,
    request: '初始化一下这个工程',
    acceptance: ['可以编译'],
    privateText: '本机记忆不能附带',
  }
  const data = {
    input,
    resources: [{ name: '模拟组件', version: '1.0.0', entry: 'README.md', path: 'C:/internal' }],
    followup: '保留本地改动',
  }
  const result = buildAntigravityDraft(data, root)
  assert.ok(result.startsWith(input.request))
  assert.ok(result.includes(root))
  assert.match(result, /保留本地改动/)
  assert.match(result, /可以编译/)
  assert.doesNotMatch(result, /internal|本机记忆|模拟组件/)
  assert.match(buildAntigravityDraft(data, root, true), /模拟组件 1.0.0.*internal/)
  assert.equal(
    buildAntigravityDraft(
      { input: { ...input, plain: true, request: '你好' }, resources: data.resources },
      root,
      true,
    ),
    '你好',
  )
  assert.match(
    buildAntigravityDraft({ input: { ...input, mode: 'analyze' }, resources: [] }, root),
    /只读分析/,
  )
  assert.equal(new URL(draftLink(result)).searchParams.get('prompt'), result)
  assert.throws(() => draftLink('sk-' + 'x'.repeat(24)), /凭据/)
})
test('桌面入口区分 GUI、命令行和无效路径。已选路径失效时回到正式安装路径', () => {
  const custom = join(root, 'manual', 'Antigravity.exe')
  const fallback = join(root, 'Programs', 'Antigravity', 'Antigravity.exe')
  const cli = join(root, 'Antigravity.exe')
  const env = { LOCALAPPDATA: root }
  writeFileSync(cli, 'fixture')
  assert.equal(isAntigravityDesktop(cli), false)
  assert.equal(findAntigravityDesktop(cli, env), '')
  for (const p of [custom, fallback]) {
    mkdirSync(join(p, '../resources'), { recursive: true })
    writeFileSync(p, 'placeholder')
    writeFileSync(join(p, '../resources/app.asar'), 'fixture')
  }
  assert.equal(findAntigravityDesktop(join(root, 'missing.exe'), env), fallback)
  assert.equal(findAntigravityDesktop(custom, env), custom)
  assert.equal(isAntigravityDesktop('Antigravity.exe'), false)
  assert.equal(isAntigravityDesktop('\\\\host\\share\\Antigravity.exe'), false)
  assert.equal(defaults.antigravityDestination, 'desktop')
  assert.throws(() => validateSettings({ ...defaults, antigravityDestination: 'bogus' as never }))
})
test('所选目录只提示未隐藏的真实子工程，不改变已登记根目录', () => {
  const folder = join(root, 'test-001')
  const nested = join(folder, '测试项目-001')
  for (const p of [
    nested,
    join(folder, 'node_modules'),
    join(folder, '.local'),
    join(folder, 'docs/child'),
  ]) {
    mkdirSync(p, { recursive: true })
    writeFileSync(join(p, 'package.json'), '{}')
  }
  symlinkSync(nested, join(folder, 'linked'), 'junction')
  assert.deepEqual(draftProjectChoices(folder), [nested])
  writeFileSync(join(folder, 'package.json'), '{}')
  assert.deepEqual(draftProjectChoices(folder), [])
})
test('截图里的相对子目录查询给出准确标题，不能静默放行或把多条命令标成查询', () => {
  const line = 'Get-ChildItem -Path ".\\测试项目-001" -Recurse -Force -Depth 3'
  const info = (cmd: string) =>
    inspectPermission(root, {
      kind: 'execute',
      title: cmd,
      locations: [],
      rawInput: { CommandLine: cmd, toolSummary: 'Inspect subdirectory contents', WaitMsBeforeAsync: 5000 },
    }).request
  assert.equal(info(line)?.title, '查看项目子目录（含隐藏项）')
  assert.equal(info(line)?.details, line)
  assert.equal(info(line + '; Write-Output text')?.title, '运行项目命令')
  assert.equal(info(line.replace('测试项目-001', '..'))?.title, '运行项目命令')
})
