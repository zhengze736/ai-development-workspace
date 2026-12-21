// Run through npm run features:build with the maintainer's spreadsheet runtime.
import { FileBlob, SpreadsheetFile, Workbook } from '@oai/artifact-tool'
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import assert from 'node:assert/strict'
const out = resolve(process.argv[2])
const input = JSON.parse(await readFile('docs/功能清单.json', 'utf8'))
const main = '功能清单 ' + input.version
const sets = [
  {
    name: main,
    table: 'Features',
    cols: input.columns,
    rows: input.entries.map((r) => r.slice(0, 7)),
    widths: [76, 116, 178, 246, 325, 318, 129],
  },
  {
    name: '版本记录',
    table: 'Changes',
    cols: ['版本号', '类型', '对应编号', '功能', '变化说明'],
    rows: input.changes,
    widths: [104, 100, 140, 195, 562],
  },
]
const book = Workbook.create({ defaultFont: 'Helvetica Neue' })
await mkdir(out, { recursive: true })
const xlsx = join(out, '工作台功能清单.xlsx')
for (const { name, table, cols, rows, widths } of sets) {
  const sheet = book.worksheets.add(name)
  const end = String.fromCharCode(64 + cols.length)
  const range = sheet.getRange('A1:' + end + (rows.length + 1))
  const head = sheet.getRange('A1:' + end + '1')
  sheet.showGridLines = true
  range.values = [cols, ...rows]
  range.format.font = { name: 'Helvetica Neue', size: 10, color: '#20283D' }
  range.format.verticalAlignment = 'center'
  range.format.horizontalAlignment = 'left'
  range.format.wrapText = true
  for (const [i, w] of widths.entries())
    sheet.getRangeByIndexes(0, i, rows.length + 1, 1).format.columnWidthPx = w
  const data = sheet.tables.add('A1:' + end + (rows.length + 1), true, table)
  data.style = 'TableStyleLight1'
  data.showFilterButton = true
  data.showBandedRows = false
  head.format.font = { name: 'Helvetica Neue', bold: true, size: 10, color: '#302B68' }
  head.format.fill = '#EDEBFF'
  head.format.horizontalAlignment = 'center'
  head.format.rowHeight = 26
  rows.forEach((row, index) => {
    const lines = Math.max(
      ...row.map((s, i) =>
        Math.ceil([...s].reduce((n, c) => n + (c.charCodeAt(0) < 128 ? 7.8 : 14), 0) / (widths[i] - 16)),
      ),
    )
    sheet.getRangeByIndexes(index + 1, 0, 1, cols.length).format.rowHeight = Math.max(26, lines * 15 + 9)
  })
  sheet.freezePanes.freezeRows(1)
}
book.recalculate()
const file = await SpreadsheetFile.exportXlsx(book)
await file.save(xlsx)
const check = await SpreadsheetFile.importXlsx(await FileBlob.load(xlsx))
for (const [index, { name, rows, cols }] of sets.entries()) {
  const sheet = check.worksheets.getItemAt(index)
  assert.equal(sheet.name, name)
  const matrix = sheet.getRangeByIndexes(0, 0, rows.length + 1, cols.length).values
  assert.deepEqual(matrix, [cols, ...rows])
  assert.equal(sheet.tables.items.length, 1)
  const range = 'A1:' + String.fromCharCode(64 + cols.length) + Math.min(rows.length + 1, 10)
  const sample = await check.inspect({
    kind: 'table',
    sheetId: name,
    range,
    maxChars: 400,
    tableMaxRows: 2,
    tableMaxCols: 3,
  })
  console.log(sample.ndjson.slice(0, 300))
  const image = await check.render({ sheetName: name, range, scale: 1, format: 'png' })
  await writeFile(join(out, 'review-' + index + '.png'), new Uint8Array(await image.arrayBuffer()))
}
const errors = await check.inspect({
  kind: 'match',
  searchTerm: '#REF!|#DIV/0!|#VALUE!|#NAME\\?|#N/A|#NUM!|#NULL!|#SPILL!|#CALC!',
  options: { useRegex: true, maxResults: 10 },
})
console.log('Error scan', errors.ndjson.slice(0, 180))
await copyFile(xlsx, 'docs/工作台功能清单.xlsx')
console.log('Verified workbook', main, input.entries.length, 'features')
