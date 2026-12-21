// Separate local counters. No arguments, user text, file bodies, absolute paths or account identifiers.
import { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import type { Resource } from '../shared/model'
import { roles, type Role } from '../shared/workspace'
import { safeChild } from './files'
import type { Store } from './store'
import type { ReceiptKind } from '../shared/assets'

function journal(root: string) {
  return safeChild(root, '客户端工具/asset-usage.sqlite')
}
export function markReturned(
  root: string,
  project: string,
  role: Role,
  kind: ReceiptKind,
  items: Resource[],
) {
  if (!items.length) return
  let db: DatabaseSync | undefined
  try {
    db = new DatabaseSync(journal(root))
    db.exec(
      'PRAGMA busy_timeout=500; PRAGMA trusted_schema=OFF; CREATE TABLE IF NOT EXISTS uses(project TEXT,role TEXT,asset TEXT,digest TEXT,kind TEXT,hits INTEGER,last INTEGER,PRIMARY KEY(project,role,asset,digest,kind));',
    )
    const upsert = db.prepare(
      'INSERT INTO uses VALUES(?,?,?,?,?,1,?) ON CONFLICT(project,role,asset,digest,kind) DO UPDATE SET hits=hits+1,last=excluded.last',
    )
    db.exec('BEGIN IMMEDIATE')
    for (const r of items) upsert.run(project, role, r.id, r.digest, kind, Date.now())
    db.exec('COMMIT')
  } catch {
    // A read-only profile must not prevent an authorized lookup.
  } finally {
    db?.close()
  }
}
export function assetReceipts(root: string, store: Store, id: string) {
  const asset = store.resource(id)
  const file = journal(root)
  if (!existsSync(file)) return []
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=500;')
    const rows = db
      .prepare(
        'SELECT project,role,kind,hits,last FROM uses WHERE asset=? AND digest=? ORDER BY last DESC LIMIT 100',
      )
      .all(id, asset.digest)
    const projects = store.projects()
    return rows.map((x) => ({
      project: projects.find((p) => p.id === x.project)?.name || '已移除项目',
      role: roles[x.role as Role] || '未知',
      kind: x.kind === 'excerpt' ? '返回规范摘录' : x.kind === 'criteria' ? '返回验收要点' : '返回文件内容',
      count: Number(x.hits),
      updated: Number(x.last),
    }))
  } finally {
    db.close()
  }
}
