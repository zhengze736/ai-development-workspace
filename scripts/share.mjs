import { copyFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve, join, relative } from 'node:path'
import {
  readFileSync,
  writeFileSync,
  readdirSync,
  createWriteStream,
  existsSync,
  createReadStream,
} from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { createHash } from 'node:crypto'
import { ZipFile } from 'yazl'
const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const target = resolve('delivery', version)
const setup = 'AI-Development-Workspace-Open-Setup-' + version + '.exe'
const base = 'AI-Development-Workspace-Open-' + version
async function checksum(name) {
  const sha = createHash('sha256')
  for await (const block of createReadStream(join(target, name))) sha.update(block)
  const record = sha.digest('hex') + '  ' + name + '\n'
  writeFileSync(join(target, name + '.sha256'), record)
  console.log(record.trim())
}
async function bundle(name, map) {
  const zip = new ZipFile()
  for (const [src, dst] of map) {
    if (!existsSync(src)) throw Error('Missing ' + src)
    if (/(^|\/)(?:\.local|\.git|\.env(?:\..*)?|node_modules|verification|auth\.json|owner-release\.json|credentials\.json|workspace\.sqlite[^/]*)($|\/)|\.(?:key|pem|pfx|sqlite|log)$/i.test(dst)) throw Error('Unexpected local file: '+dst)
    zip.addFile(src, dst, { compress: !dst.endsWith('.exe') })
  }
  zip.end()
  await pipeline(zip.outputStream, createWriteStream(join(target, name)))
  await checksum(name)
}
function tree(folder) {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => relative('.', join(f.parentPath, f.name)).replaceAll('\\', '/'))
}
if(!readFileSync(join(target,'win-unpacked','工作台功能清单.xlsx')).equals(readFileSync('docs/工作台功能清单.xlsx')))throw Error('安装目录中的功能清单需要更新。')
await checksum(setup)
const guide = '00 先看这里.md'
writeFileSync(
  join(target, guide),
  [
    '# AI Development Workspace ' + version,
    '1. 解压到本机，核对安装程序校验值。Windows x64 开源完整版未签名。',
    '2. 运行 ' + setup + '。已包含工程模板、CodeGraph、前端工作流、组件库、Skill 和交付规范。',
    '3. 第一次使用请先看 [AI 收录与团队使用](AI%20收录与团队使用.md)。从 [研发资产使用指南](研发资产使用指南.md) 开始，了解如何新增、授权、分享和验收。阅读 [桌面对话快速上手](桌面对话快速上手.md) 和 [图文手册](操作手册.html)。请登录 Codex 桌面应用和 CLI，或在工作台为 DeepSeek Harness 安装随包桌面扩展。',
    '4. 初次使用请看 [能力中心与换机](能力中心与换机.md)。日常在客户端工作，请先看 [工作台与客户端](工作台与客户端.md)。已有 Codex 对话可以直接关联。需要统一检查时再从工作台发起任务。',
    '5. 从左下角“资料目录”打开个人文件。请阅读 [使用手册](使用手册.md) 和 [资源接入规范](资源接入规范.md)。',
    '6. 多岗位需求请看 [协作与本机工具](P2.2-协作与本机工具.md)。缺少外部应用时，安装后回工作台点“一键连接”。',
    '7. 遇到连接失败或需要启用个人记忆时，请看 [客户端重连与记忆](客户端重连与记忆.md)。',
    '仅在允许使用的项目上操作。不要共享个人凭据和业务数据。',
  ].join('\n\n'),
)
const userDocs = [
  'docs/工作台功能清单.xlsx',
  'docs/P2.1-从需求到验收.md',
  'docs/P2.2-协作与本机工具.md',
  'docs/客户端重连与记忆.md',
  'docs/操作手册.html',
  'docs/使用手册.md',
  'docs/AI 收录与团队使用.md',
  'docs/P2.md',
  'docs/GitHub发布与升级.md',
  ...tree('docs/design'),
  'docs/研发资产使用指南.md',
  'docs/桌面对话快速上手.md',
  'docs/交付边界.md',
  'docs/记忆与图谱.md',
  'docs/工作台与客户端.md',
  'docs/能力中心与换机.md',
  ...tree('docs/授权'),
  'docs/资源接入规范.md',
  ...tree('docs/资料模板'),
  ...tree('docs/协作单模板'),
  ...tree('docs/操作图'),
]
for (const f of userDocs) {
  const file = join(target, f.slice(5))
  mkdirSync(dirname(file), { recursive: true })
  copyFileSync(f, file)
}
await bundle(base + '-Windows-x64.zip', [
  ...[setup, setup + '.sha256', guide].map((file) => [join(target, file), file]),
  ...userDocs.map((file) => [file, file.slice(5)]),
  ['out/THIRD-PARTY-NOTICES.txt', '第三方许可.txt'],
  ['LICENSE', 'LICENSE'],
  ['THIRD_PARTY_NOTICES.md', 'THIRD_PARTY_NOTICES.md'],
])
function sdkFiles() {
  return [
    ...[
      'package.json',
      'package-lock.json',
      'tsup.config.ts',
      'vitest.config.ts',
      'tsconfig.json',
      'README.md',
    ].map((n) => 'sdk/' + n),
    ...tree('sdk/scripts'),
    ...tree('sdk/tests'),
    ...readdirSync('sdk/packages').flatMap((n) => [
      'sdk/packages/' + n + '/package.json',
      'sdk/packages/' + n + '/LICENSE',
      ...tree('sdk/packages/' + n + '/src'),
    ]),
  ]
}
const files = [
  'AGENTS.md',
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
  'CONTRIBUTING.md',
  'SECURITY.md',
  ...sdkFiles(),
  'distribution.json',
  'README.md',
  'package.json',
  'package-lock.json',
  'vite.config.ts',
  'electron-builder.yml',
  'tsconfig.json',
  'eslint.config.mjs',
  '.prettierrc.json',
  '.gitattributes',
  '.gitignore',
  ...['src', 'scripts', 'docs', 'resources', 'tests', 'integrations'].flatMap(tree),
]
await bundle(
  base + '-source.zip',
  files.map((file) => [file, 'ai-development-workspace/' + file]),
)
