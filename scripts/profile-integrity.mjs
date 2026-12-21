import { DatabaseSync, backup } from 'node:sqlite'
import { join, resolve, dirname, basename } from 'node:path'
import { existsSync, readFileSync, writeFileSync, lstatSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const [, , mode, folderArg] = process.argv
const product = 'AI Development Workspace Open'
const dbPath = join(process.env.APPDATA, product, 'workspace.sqlite')
const backupDir = folderArg ? resolve(folderArg) : ''
if (mode !== 'check') {
  assert.equal(dirname(backupDir), resolve(process.env.LOCALAPPDATA, product, 'Backups'))
  assert.match(basename(backupDir), /^local-update-\d+\.\d+\.\d+-\d{14}-[a-f0-9]{8}$/)
  assert.ok(!lstatSync(backupDir).isSymbolicLink())
}
assert.ok(['check', 'backup', 'verify'].includes(mode))
const sum = (data) => createHash('sha256').update(data).digest('hex')
function snapshot(db) {
  const counts = {}
  const fingerprint = {}
  for (const category of [
    'project',
    'task',
    'summary',
    'trash',
    'roleKit',
    'clientGrant',
    'autoLesson',
    'pendingLesson',
    'knowledge',
    'ticket',
    'release',
    'sourceMode',
    'originLink',
    'trackingBaseline',
  ]) {
    const rows = db.prepare('SELECT id,body FROM items WHERE category=? ORDER BY id').all(category)
    counts[category] = rows.length
    fingerprint[category] = sum(JSON.stringify(rows))
  }
  const resources = db.prepare("SELECT id,body FROM items WHERE category='resource' ORDER BY id").all()
  const custom = resources.filter((r) => !JSON.parse(r.body).builtin)
  counts.custom = custom.length
  fingerprint.custom = sum(JSON.stringify(custom))
  const running = db
    .prepare(
      "SELECT count(*) AS active FROM items WHERE category='summary' AND json_extract(body,'$.status') in ('preparing','running','checking','stopping')",
    )
    .get().active
  assert.equal(running, 0, '工作台仍有执行中的任务。')
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
  const activity = db.prepare('SELECT count(*) AS total FROM activity').get().total
  counts.events = activity
  return { counts, fingerprint, assets: resources.map((r) => r.id) }
}
assert.ok(existsSync(dbPath), '未识别到原有工作台数据，需要通过安装程序首次安装。')
const db = new DatabaseSync(dbPath, { readOnly: true })
db.exec('PRAGMA busy_timeout=8000;PRAGMA query_only=ON;')
try {
  const data = snapshot(db)
  if (mode === 'backup') {
    const target = join(backupDir, 'workspace.sqlite')
    assert.ok(!existsSync(target))
    await backup(db, target)
    const saved = new DatabaseSync(target, { readOnly: true })
    try {
      assert.deepEqual(snapshot(saved), data)
    } finally {
      saved.close()
    }
    writeFileSync(join(backupDir, 'baseline.json'), JSON.stringify(data, null, 2), { flag: 'wx' })
  }
  if (mode === 'verify') {
    const base = JSON.parse(readFileSync(join(backupDir, 'baseline.json'), 'utf8'))
    for (const [key, value] of Object.entries(base.fingerprint))
      assert.equal(data.fingerprint[key], value, '升级前后资料发生变化，请保留备份并核对 ' + key)
    assert.ok(data.counts.events >= base.counts.events)
    assert.ok(base.assets.every((id) => data.assets.includes(id)))
  }
  console.log(JSON.stringify({ mode, integrity: 'ok', assets: data.assets.length, ...data.counts }))
} finally {
  db.close()
}
