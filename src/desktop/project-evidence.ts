import type { Store } from './store'
import type { Resource } from '../shared/model'
import type { AssetSignal } from '../shared/assets'

// Keep rank evidence local, scoped to the same project, version and enabled library.
// Selection, successful reuse and acceptance are deliberately separate signals.
export function projectEvidence(db: Store, projectId: string, pool: Resource[] = db.resources()) {
  const project = db.project(projectId)
  const allowed = new Map(pool.filter((r) => r.enabled).map((r) => [r.id, r]))
  const rows = db.db
    .prepare(
      `
 WITH recent AS (
  SELECT t.body AS body,t.id FROM items t JOIN items s ON s.category='summary' AND t.id=s.id
  WHERE t.category='task' AND json_extract(s.body,'$.projectId')=?
   AND json_extract(s.body,'$.status')='accepted' AND json_extract(t.body,'$.verdict.type')='accepted'
   AND json_extract(t.body,'$.project.path')=?
   AND NOT EXISTS (SELECT 1 FROM items d WHERE d.category='trash' AND d.id=t.id)
   AND NOT EXISTS (SELECT 1 FROM items f WHERE f.category='follow' AND f.id=t.id AND json_extract(f.body,'$.revision')=json_extract(t.body,'$.updated') AND json_extract(f.body,'$.files.state') IN ('changed','partial'))
  ORDER BY json_extract(s.body,'$.updated') DESC LIMIT 30
 )
 SELECT r.id AS task, json_extract(a.value,'$.id') AS id,json_extract(a.value,'$.digest') AS digest,
 EXISTS(SELECT 1 FROM json_each(r.body,'$.attempts[#-1].checks') c
   WHERE json_extract(c.value,'$.kind')='reuse' AND json_extract(c.value,'$.status')='pass'
   AND json_extract(c.value,'$.resourceId')=json_extract(a.value,'$.id')) as evidence
 FROM recent r,json_each(r.body,'$.resources') a LIMIT 480`,
    )
    .all(projectId, project.path)
  const hits = new Map<string, AssetSignal>()
  const seen = new Set<string>()
  for (const record of rows) {
    const item = allowed.get(String(record.id))
    if (!item || record.digest !== item.digest) continue
    const key = record.task + '|' + item.id
    if (seen.has(key)) continue
    seen.add(key)
    const value = hits.get(item.id) || { id: item.id, digest: item.digest, chosen: 0, verified: 0 }
    value.chosen++
    if (record.evidence) value.verified++
    hits.set(item.id, value)
  }
  return [...hits.values()]
}
