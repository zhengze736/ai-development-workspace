import {
  readFileSync,
  existsSync,
  copyFileSync,
  mkdirSync,
  realpathSync,
  symlinkSync,
  mkdtempSync,
} from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, resolve, dirname } from 'node:path'
import { homedir } from 'node:os'
import assert from 'node:assert/strict'
import ts from 'typescript'
import { open } from 'yauzl'

const input = JSON.parse(readFileSync('docs/功能清单.json', 'utf8'))
const version = JSON.parse(readFileSync('package.json', 'utf8')).version
const output = 'docs/工作台功能清单.xlsx'
const changesHeader = ['版本号', '类型', '对应编号', '功能', '变化说明']
function validateCatalog() {
  assert.equal(input.version, version, '发布前请更新 docs/功能清单.json 的版本、功能与变更记录。')
  assert.equal(input.columns.length, 7)
  assert.ok(
    input.changes.some((row) => row[0] === version),
    '缺少本版变更记录。',
  )
  const ids = new Set(),
    registered = new Set()
  for (const row of input.entries) {
    const [id, , , , , , , actions] = row
    assert.ok(/^[A-Z]\d{2,3}$/.test(id) && !ids.has(id), '检查功能编号 ' + id)
    ids.add(id)
    assert.ok(
      row.length === 8 && row.every((v) => typeof v === 'string' && v.trim() && !/^[=+\-@]/.test(v)),
      '检查功能字段 ' + id,
    )
    actions.split(' ').forEach((k) => registered.add(k))
  }
  for (const row of input.changes)
    assert.ok(
      row.length === changesHeader.length &&
        row.every((v) => typeof v === 'string' && v.trim() && !/^[=+\-@]/.test(v)),
    )
  const source = 'src/desktop/main.ts'
  const tree = ts.createSourceFile(source, readFileSync(source, 'utf8'), ts.ScriptTarget.Latest, true)
  const live = new Set()
  const visit = (node) => {
    if (
      ts.isVariableDeclaration(node) &&
      node.name.getText() === 'api' &&
      node.initializer &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      for (const entry of node.initializer.properties) {
        assert.ok(entry.name, '请为新增操作登记清单并使用明确名称。')
        live.add(entry.name.getText().replace(/^['"]|['"]$/g, ''))
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(tree)
  assert.ok(live.size > 0)
  const absent = [...live].filter((x) => !registered.has(x))
  const removed = [...registered].filter((x) => !live.has(x))
  assert.equal(
    absent.length + removed.length,
    0,
    '功能清单需更新。新增 ' + absent.join('、') + '，已移除 ' + removed.join('、'),
  )
  return live.size
}
function parts(path) {
  return new Promise((yes, no) =>
    open(path, { lazyEntries: true }, (e, z) => {
      if (e) return no(e)
      const files = new Map()
      z.on('error', no)
      z.on('entry', (entry) => {
        const file = entry.fileName
        if (/vbaProject|externalLinks|embeddings|oleObject/i.test(file) || entry.uncompressedSize > 3000000) {
          z.close()
          no(Error('Unexpected workbook content'))
          return
        }
        if (!/^xl\/(worksheets\/sheet[12]|tables\/table[12]|workbook)\.xml$/.test(file)) return z.readEntry()
        z.openReadStream(entry, (err, s) => {
          if (err) return no(err)
          const chunks = []
          s.on('error', no)
            .on('data', (b) => chunks.push(b))
            .on('end', () => {
              files.set(file, Buffer.concat(chunks).toString('utf8'))
              z.readEntry()
            })
        })
      })
      z.on('end', () => yes(files))
      z.readEntry()
    }),
  )
}
const decode = (s) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
async function verify() {
  const files = await parts(output)
  const matrix = [
    [input.columns, ...input.entries.map((row) => row.slice(0, 7))],
    [changesHeader, ...input.changes],
  ]
  const book = files.get('xl/workbook.xml')
  assert.ok(book.includes('功能清单 ' + version) && book.includes('版本记录'), '请核对 Excel 版本和页签。')
  for (const [index, expected] of matrix.entries()) {
    const xml = files.get('xl/worksheets/sheet' + (index + 1) + '.xml').replaceAll('x:', '')
    assert.match(xml, /<pane [^>]*state="frozen"/)
    assert.doesNotMatch(xml, /<f[ >]| t="e"/)
    const cells = [...xml.matchAll(/<c r="([A-Z]+\d+)"[^>]*><v>([^<]*)<\/v><\/c>/g)]
    assert.equal(cells.length, expected.length * expected[0].length, '请更新工作簿行列。')
    const values = new Map(cells.map((m) => [m[1], decode(m[2])]))
    expected.forEach((row, r) =>
      row.forEach((text, c) => {
        const address = String.fromCharCode(65 + c) + (r + 1)
        assert.equal(
          values.get(address),
          text,
          '功能清单第 ' + (index + 1) + ' 页 ' + address + ' 与登记内容不一致。',
        )
      }),
    )
    const area = 'A1:' + String.fromCharCode(64 + expected[0].length) + expected.length
    assert.ok(
      files.get('xl/tables/table' + (index + 1) + '.xml').includes('autoFilter ref="' + area + '"'),
      '未覆盖全部筛选行。',
    )
  }
}
function rebuild() {
  const runtime = resolve(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node')
  const packages = process.env.ADW_SHEET_MODULES || join(runtime, 'node_modules')
  const node =
    process.env.ADW_SHEET_NODE || join(runtime, 'bin', process.platform === 'win32' ? 'node.exe' : 'node')
  if (!existsSync(node) || !existsSync(join(packages, '@oai', 'artifact-tool')))
    throw Error(
      '需要维护者的表格运行时。详见 docs/功能清单维护.md。使用已核对的随库 Excel 构建应用无需此工具。',
    )
  const root = resolve('verification', 'feature-book')
  mkdirSync(root, { recursive: true })
  const work = mkdtempSync(join(root, 'build-'))
  const modulePath = join(work, 'node_modules')
  symlinkSync(realpathSync(packages), modulePath, process.platform === 'win32' ? 'junction' : 'dir')
  const script = join(work, 'create-feature-book.mjs')
  copyFileSync(join(dirname(resolve('scripts/feature-list.mjs')), 'create-feature-book.mjs'), script)
  execFileSync(node, [script, join(work, 'outputs', 'adw-' + version)], {
    stdio: 'inherit',
    windowsHide: true,
  })
}
const count = validateCatalog()
if (process.argv.includes('--build')) rebuild()
try {
  await verify()
} catch (error) {
  if (!process.argv.includes('--ensure')) throw error
  console.log('重新生成当前版本的功能清单。')
  rebuild()
  await verify()
}
console.log(
  '功能清单 ' + version + ' · ' + input.entries.length + ' 项 · ' + count + ' 个工作台操作入口已登记',
)
