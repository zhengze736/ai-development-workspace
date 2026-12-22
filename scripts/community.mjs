// Build the smaller Community distribution using its own asset allowlist.
// The staging area is local. Publishing is always separate.
import {
  readFileSync,
  existsSync,
  readdirSync,
  lstatSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  writeFileSync,
  createReadStream,
} from 'node:fs'
import { join, resolve, dirname, relative } from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
const root = resolve('.')
const manifest = JSON.parse(readFileSync('package.json', 'utf8'))
const { version } = manifest
if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Only a stable version can be packaged')
// Keep the community update channel separate from the internal distribution.
const repository = (process.env.ADW_GITHUB_REPOSITORY ?? 'zhengze736/ai-development-workspace').trim()
if (
  repository &&
  (!/^[a-zA-Z0-9-]{1,39}\/[a-zA-Z0-9._-]{1,100}$/.test(repository) ||
    repository.includes('/..') ||
    repository.endsWith('/.'))
)
  throw Error('Invalid public GitHub repository')
const target = resolve('delivery', version, 'GitHub')
mkdirSync(resolve('verification'), { recursive: true })
const stage = mkdtempSync(resolve('verification', 'public-build-'))
const work = join(stage, 'workspace'),
  out = join(stage, 'release')
const productName = 'AI Development Workspace Community'
const installer = 'AI-Development-Workspace-Community-Setup-' + version + '.exe'
const put = (p, txt) => {
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, txt)
}
function transfer(file, name = file) {
  if (lstatSync(file).isSymbolicLink() || !lstatSync(file).isFile())
    throw Error('Unsupported public file: ' + file)
  const dst = join(work, name)
  if (/\.(?:ts|tsx|html?|md|json|js|mjs|css|yml|py|txt|xml)$/i.test(name)) {
    const raw = readFileSync(file, 'utf8')
    if (
      /(?:sk-|gh[pousr]_|github_pat_)[a-zA-Z0-9_-]{16,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\b[A-Za-z]:[\\/]+Users[\\/]+(?!Public\b|<)/i.test(
        raw,
      )
    )
      throw Error('Review private content in ' + file)
  }
  mkdirSync(dirname(dst), { recursive: true })
  copyFileSync(file, dst)
}
function tree(path, match) {
  for (const e of readdirSync(path, { withFileTypes: true })) {
    if (e.isSymbolicLink()) throw Error('Link in public source ' + path)
    if (e.name.startsWith('.') || e.name === 'node_modules') continue
    const file = join(path, e.name)
    if (e.isDirectory()) tree(file, match)
    else if (e.isFile() && match.test(e.name)) transfer(file)
  }
}
tree('src', /\.(tsx?|svg|ico|css|html)$/)
tree('docs/授权', /LICENSE\.txt$/i)
transfer('docs/授权/随包技能来源.md')
transfer('LICENSE')
transfer('THIRD_PARTY_NOTICES.md')
const publicRoots = [
  '04 Skills/frontend-design',
  '04 Skills/webapp-testing',
  '04 Skills/mcp-builder',
  '05 插件/项目体检',
  '10 MCP/工作台资料服务',
]
const pinned = [
  'cb74e886cd7ac20bdb144e20fa392342f2be71e9261faa9ff6bed42bb23e4480',
  '36417ae798383c971ed925f3a3bf56fdd89397b1cf013c23eff3bcdf81de137a',
  '78aa8aa788be958b446b64087138c4d1e7e805f49d6a6615280966d52db90a92',
  '544f30dec0571baaeb2aa0d2bcc9d1700946cb4e35a4b82e6e45e3ed3d2973c7',
  '2ba8c0d41c7b3c03099183882b6572379fc02b34f0c62e368d465adc687a5d15',
]
for (const [i, item] of publicRoots.entries()) {
  const path = 'resources/' + item + (item.startsWith('10 MCP/') ? '/1.1.0' : '/1.0.0')
  tree(path, /\.(?:md|txt|py|xml)$/i)
  const staged = join(work, path)
  const h = createHash('sha256')
  const list = readdirSync(staged, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => relative(staged, join(f.parentPath, f.name)).replaceAll('\\', '/'))
    .sort()
  for (const entry of list) {
    const data = readFileSync(join(staged, entry))
    h.update(JSON.stringify([entry, data.length]))
    h.update(data)
  }
  if (h.digest('hex') !== pinned[i]) throw Error('Unreviewed community resource: ' + item)
}
for (const name of ['client.js', 'index.js', 'cordis.patch.yml', 'package.json', 'README.md'])
  transfer('integrations/deepseek/' + name)
for (const name of [
  'vite.config.ts',
  'tsconfig.json',
  'scripts/build.mjs',
  'scripts/notices.mjs',
  'scripts/manual.mjs',
])
  transfer(name)
transfer('docs/社区版上手.md', 'docs/使用手册.md')
transfer('docs/工作台功能清单.xlsx')
put(
  join(work, 'package.json'),
  JSON.stringify(
    {
      name: 'ai-development-workspace-community',
      version,
      productName,
      main: manifest.main,
      type: manifest.type,
      description: 'Local project workspace for AI development',
      author: manifest.author,
      private: true,
      devDependencies: manifest.devDependencies,
    },
    null,
    2,
  ),
)
put(join(work, 'distribution.json'), JSON.stringify({ edition: 'community', repository }))
const yamlPath = (p) => JSON.stringify(p.replaceAll('\\', '/'))
const config = readFileSync('electron-builder.yml', 'utf8')
  .replace(/^appId:.+$/m, 'appId: com.localdev.aidevelopmentworkspace.community')
  .replace(/^productName:.+$/m, 'productName: ' + productName)
  .replace(
    /^electronDist:.+$/m,
    'electronDist: ' +
      yamlPath(resolve('node_modules/electron/dist')) +
      '\nelectronVersion: ' +
      JSON.parse(readFileSync('node_modules/electron/package.json', 'utf8')).version +
      '\nnpmRebuild: false',
  )
  .replace(/^ {2}output:.+$/m, '  output: ' + yamlPath(out))
  .replace(
    / {2}- from: resources\r?\n[\s\S]+?(?= {2}- from: docs)/,
    '  - from: resources\n    to: public-library\n',
  )
  .replace('  - from: .local/obsidian-3.11.6/runtime','  - from: '+yamlPath(resolve('.local/obsidian-3.11.6/runtime')))
  .replace('  - from: .local/codegraph-1.6.7', '  - from: ' + yamlPath(resolve('.local/codegraph-1.6.7')))
  .replace('AI-Development-Workspace-Open-Setup-', 'AI-Development-Workspace-Community-Setup-')
if (config.includes('to: library') || !config.includes('Community-Setup-'))
  throw Error('Check distribution filters')
put(join(work, 'electron-builder.yml'), config)
function run(script, ...args) {
  execFileSync(process.execPath, [join(root, script), ...args], {
    cwd: work,
    windowsHide: true,
    stdio: 'inherit',
  })
}
console.log('Community staging', stage)
for (const name of ['build', 'manual'])
  execFileSync(process.execPath, ['scripts/' + name + '.mjs'], {
    cwd: work,
    stdio: 'inherit',
    windowsHide: true,
  })
run('node_modules/vite/bin/vite.js', 'build')
run('node_modules/electron-builder/cli.js', '--win', 'nsis', '--x64', '--publish', 'never')
const packaged = join(out, 'win-unpacked', 'resources')
if(!readFileSync(join(out,'win-unpacked','工作台功能清单.xlsx')).equals(readFileSync('docs/工作台功能清单.xlsx')))throw Error('社区版功能清单不一致')
if (!existsSync(join(packaged, 'public-library')) || existsSync(join(packaged, 'library')))
  throw Error('Unexpected internal library')
const selected = readdirSync(join(packaged, 'docs'))
if (selected.some((x) => !['操作手册.html', '使用手册.md', '授权'].includes(x)))
  throw Error('Unexpected community document')
const setup = join(out, installer)
const h = createHash('sha256')
for await (const chunk of createReadStream(setup)) h.update(chunk)
const digest = h.digest('hex')
const dest = join(target, '发布附件')
mkdirSync(dest, { recursive: true })
for (const file of readdirSync(dest))
  if (![installer, installer + '.sha256'].includes(file)) throw Error('Review extra release asset ' + file)
copyFileSync(setup, join(dest, installer))
put(join(dest, installer + '.sha256'), digest + '  ' + installer + '\n')
put(
  join(target, 'README.md'),
  readFileSync('docs/社区版上手.md', 'utf8').replace(
    '## 01 安装与使用',
    [
      '## 下载',
      repository
        ? '[下载 Windows x64 安装程序](https://github.com/' +
          repository +
          '/releases/download/v' +
          version +
          '/' +
          installer +
          ') · [下载 SHA-256 校验文件](https://github.com/' +
          repository +
          '/releases/download/v' +
          version +
          '/' +
          installer +
          '.sha256) · [查看全部版本](https://github.com/' +
          repository +
          '/releases)'
        : '在本仓库 Releases 中选择 v' + version + ' 的 Windows x64 安装包。',
      '当前版本 **v' +
        version +
        '**，适用于 Windows 10/11 x64。这里提供轻量版安装程序。需要编译或修改功能请使用仓库中的源码与开发文档。',
      '- `' + installer + '`',
      '- SHA-256  `' + digest + '`',
      '## 01 安装与使用',
    ].join('\n\n'),
  ),
)
put(
  join(target, '发布说明.md'),
  [
    '# AI Development Workspace Community v' + version,
    '适用于 Windows 10/11 x64，按当前用户安装。请在 Assets 中下载下列安装程序和同名 .sha256 校验文件。GitHub 自动提供的 Source code 压缩包不能用于安装。',
    '自带 3 个开源 Skill、项目体检插件和 9 个工作台只读工具。按需导入个人资料。',
    '新增 AI 收录、验收后整理、项目提炼、组件发现与示例、方案库、流程复盘和团队目录同步。',
    '此安装包未签名，请先核实发布者并比对 SHA-256。安装前退出同版本应用。与内部版的数据目录相互独立。',
    '安装文件 `' + installer + '`',
    'SHA-256  `' + digest + '`',
  ].join('\n\n'),
)
put(
  resolve('verification', 'public-stage.json'),
  JSON.stringify({ path: relative(root, stage), version, installer, digest }, null, 2),
)
console.log('Windows x64 release:', join(dest, installer), digest)
