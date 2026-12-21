import { readFileSync, writeFileSync } from 'node:fs'

const current = JSON.parse(readFileSync('package.json', 'utf8')).version
const version = process.argv[2]
if (!/^(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})$/.test(version || ''))
  throw Error('请提供三段式版本，例如 npm run version:prepare -- 0.8.1')
const tuple = version.split('.').map(Number),
  old = current.split('.').map(Number)
const changed = tuple.findIndex((v, i) => v !== old[i])
if (changed < 0 || tuple[changed] < old[changed]) throw Error('仅允许升级到更高版本。')
const writes = new Map()
for (const name of ['package.json', 'package-lock.json']) {
  const raw = readFileSync(name, 'utf8')
  const json = JSON.parse(raw)
  if (json.version !== current || (json.packages && json.packages[''].version !== current))
    throw Error('版本不一致，请先核对 ' + name)
  const token = '"version": "' + current + '"'
  let next = raw.replace(token, '"version": "' + version + '"')
  if (json.packages) next = next.replace(token, '"version": "' + version + '"')
  if (json.packages && JSON.parse(next).packages[''].version !== version) throw Error('未能更新锁文件。')
  writes.set(name, next)
}
for (const name of [
  'electron-builder.yml',
  'README.md',
  'docs/使用手册.md',
  'docs/AI 收录与团队使用.md',
  'docs/桌面对话快速上手.md',
  'docs/交付边界.md',
  'docs/维护与验收.md',
]) {
  let next = readFileSync(name, 'utf8')
  // Change workspace labels only. The workflow and component versions have independent lifecycles.
  for (const prefix of [
    'delivery/',
    'AI-Development-Workspace-Open-Setup-',
    'AI-Development-Workspace-Open-',
    '工作台 ',
    '版本为 ',
    'v',
    '## ',
    '# ',
    'Windows x64 · ',
  ])
    next = next.replaceAll(prefix + current, prefix + version)
  next = next.replace(current + ' 本地桌面程序', version + ' 本地桌面程序')
  if (name === 'electron-builder.yml' && !next.includes('output: delivery/' + version))
    throw Error('安装包输出目录与版本不一致。')
  writes.set(name, next)
}
for (const [path, text] of writes) writeFileSync(path, text)
console.log('工作台 ' + current + ' → ' + version + '。请更新变更说明，完成验证后生成各自的安装包。')
