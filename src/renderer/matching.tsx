import { useState, useEffect } from 'react'
import { passiveChoices, type AssetSignal } from '../shared/assets'
import { AlertCircle, BookOpen, Check, ChevronDown, ClipboardCheck, Plus, ScanSearch, X } from 'lucide-react'
import {
  kitIds,
  mergeAssets,
  recommend,
  widgetModules,
  widgets,
  type Requirement,
  cleanRequirements,
} from '../shared/assets'
import { widgetId, labels, type Project, type Resource, type Input } from '../shared/model'
import { roleLabel } from '../shared/workspace'
import { uniqueChoices } from '../shared/catalog'
import { call, useApp } from './ui'

export type Plan = Pick<
  Input,
  'request' | 'role' | 'resourceIds' | 'requiredComponents' | 'acceptance' | 'mode'
>

function RequireComponent({
  project,
  library,
  add,
  suggested,
}: {
  project?: Project
  library: Resource
  add: (v: Requirement) => void
  suggested: string[]
}) {
  const builtin = library.id === widgetId
  const [source, from] = useState(
    builtin ? (project?.stack.includes('Vue') ? widgetModules[1] : widgetModules[0]) : '',
  )
  const [name, change] = useState(builtin ? suggested[0] || 'DataTable' : '')
  return (
    <div className="reuse-row">
      {builtin ? (
        <select className="input" aria-label="组件包名" value={source} onChange={(e) => from(e.target.value)}>
          {widgetModules.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
      ) : (
        <input
          className="input"
          aria-label="组件包名"
          maxLength={140}
          placeholder="包名，如 @team/charts"
          value={source}
          onChange={(e) => from(e.target.value)}
        />
      )}
      {builtin ? (
        <select
          className="input"
          aria-label="组件导出名"
          value={name}
          onChange={(e) => change(e.target.value)}
        >
          {Object.entries(widgets).map(([c, words]) => (
            <option value={c} key={c}>
              {c} · {words[0]}
            </option>
          ))}
        </select>
      ) : (
        <input
          className="input"
          aria-label="组件导出名"
          placeholder="具名导出，如 LineChart"
          maxLength={80}
          value={name}
          onChange={(e) => change(e.target.value)}
        />
      )}
      <button
        className="btn"
        disabled={!source.trim() || !name.trim()}
        onClick={() => add({ resourceId: library.id, component: name.trim(), module: source.trim() })}
      >
        <Plus size={14} />
        设为必用
      </button>
    </div>
  )
}

export function MatchPanel({
  project,
  input,
  change,
  canRequire = true,
}: {
  project?: Project
  input: Plan
  change: (v: Plan) => void
  canRequire?: boolean
}) {
  const { state, catalog, go } = useApp()
  const [open, expand] = useState(false),
    [error, fail] = useState('')
  const role = input.role || state.options.role
  const available = uniqueChoices(
    state.resources.filter((r) => r.enabled),
    catalog,
    input.resourceIds,
  )
  const [past, remember] = useState<{ projectId: string; items: AssetSignal[] }>()
  const projectId = project?.id
  useEffect(() => {
    let live = true
    if (projectId)
      void call('projectEvidence', projectId)
        .then((items) => {
          if (live) remember({ projectId, items })
        })
        .catch(() => {
          if (live) remember(undefined)
        })
    return () => {
      live = false
    }
  }, [projectId])
  const ranked = recommend(available, role, input.request, kitIds(state, role), input.resourceIds, {
    stack: project?.stack || '',
    history: past && past.projectId === projectId ? past.items : [],
  })
  const additions = passiveChoices(available, ranked, role, input.resourceIds)
  const rules = input.requiredComponents || []
  const chosen = available.filter((r) => input.resourceIds.includes(r.id))
  const cards = chosen.filter((r) => r.kind === 'practice' || r.guide?.criteria)
  const libs = chosen.filter((r) => r.kind === 'components')
  const items = [...new Set([...ranked.map((x) => x.id), ...chosen.map((x) => x.id)])].map((id) =>
    available.find((r) => r.id === id)!,
  )
  const select = (ids: string[]) => {
    if (ids.length > 16) {
      fail('每次最多选 16 份资料。')
      return
    }
    fail('')
    change({ ...input, resourceIds: ids, requiredComponents: cleanRequirements(ids, rules) })
  }
  function add(rule: Requirement) {
    if (
      !/^[A-Z][A-Za-z0-9_$]*$/.test(rule.component) ||
      !/^(?:@[\w.-]+\/)?[\w-]+(?:[./-][\w-]+)*$/.test(rule.module)
    )
      return fail('请填写包名和首字母大写的具名组件。')
    if (rules.some((r) => r.component === rule.component && r.module === rule.module) || rules.length >= 8)
      return fail('组件已指定或已达 8 项上限。')
    fail('')
    change({ ...input, requiredComponents: [...rules, rule] })
  }
  const [criteria, list] = useState<{ id: string; lines: string[] }[]>([])
  const [loading, wait] = useState(false)
  async function load() {
    wait(true)
    try {
      const data = await Promise.all(
        cards.map(async (r) => ({
          id: r.id,
          lines: (r.guide || (await call('readPractice', r.id))).criteria
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean),
        })),
      )
      list(data)
      fail(data.every((c) => !c.lines.length) ? '所选经验没有填写验收要点。' : '')
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  return (
    <div className="match-box">
      <button className="match-toggle" aria-expanded={open} onClick={() => expand(!open)}>
        <ScanSearch size={17} />
        <b>{input.request.trim() ? '需求匹配' : '选用资产'}</b>
        <span className="truncate">
          {ranked.length
            ? '推荐 ' +
              ranked.length +
              ' 份 · ' +
              ranked
                .slice(0, 3)
                .map((v) =>
                  v.components.length ? v.components.join(' / ') : available.find((r) => r.id === v.id)?.name,
                )
                .join('、')
            : input.request.trim()
              ? '暂无匹配，可从资产库选用'
              : '输入需求后按岗位与关键词推荐'}
        </span>
        <small>
          已选 {chosen.length}
          {rules.length ? ' · 必用 ' + rules.length : ''}
        </small>
        <ChevronDown size={15} />
      </button>
      {open && (
        <div className="match-list">
          {additions.length > 0 && (
            <div className="match-line">
              <small>仅添加资料 · {additions.map((r) => r.name).join('、')}</small>
              <button
                className="btn"
                onClick={() => select([...input.resourceIds, ...additions.map((r) => r.id)])}
              >
                采用推荐资料（{additions.length}）
              </button>
            </div>
          )}
          {items.map((r) => {
            const hit = ranked.find((x) => x.id === r.id),
              yes = input.resourceIds.includes(r.id)
            const conflict =
              r.kind === 'workflow' && chosen.some((k) => k.kind === 'workflow' && k.id !== r.id)
            return (
              <div className="match-line" key={r.id}>
                <div>
                  <b>{r.name}</b>{' '}
                  <small>
                    {labels[r.kind]} · {roleLabel(r.role)} · {r.version}
                  </small>
                  <small>{hit?.reason || '当前已选'}</small>
                </div>
                <button
                  className={'bare ' + (yes ? 'is-selected' : 'accent')}
                  aria-pressed={yes}
                  aria-label={(yes ? '已选，移除 ' : conflict ? '替换工作流 ' : '选用 ') + r.name}
                  onClick={() =>
                    select(
                      yes
                        ? input.resourceIds.filter((x) => x !== r.id)
                        : mergeAssets(available, input.resourceIds, [r.id]),
                    )
                  }
                >
                  {yes ? <Check size={14} /> : <Plus size={14} />}
                  {yes ? '已选' : conflict ? '替换工作流' : '选用'}
                </button>
              </div>
            )
          })}
          {!items.length && (
            <button className="bare accent" onClick={() => go({ screen: 'assets' })}>
              <BookOpen size={15} />
              前往研发资产库
            </button>
          )}
          {cards.length > 0 && canRequire && (
            <div className="reuse-block">
              <button className="bare accent" disabled={loading} onClick={load}>
                <ClipboardCheck size={15} />
                {loading ? '加载中…' : '查看所选经验的验收要点'}
              </button>
              {criteria
                .filter((c) => cards.some((r) => r.id === c.id))
                .map((c) =>
                  c.lines.map((line, i) => (
                    <label className="plan-choice" key={c.id + i}>
                      <input
                        type="checkbox"
                        checked={input.acceptance.includes(line)}
                        onChange={(e) =>
                          change({
                            ...input,
                            acceptance: e.target.checked
                              ? [...input.acceptance, line]
                              : input.acceptance.filter((x) => x !== line),
                          })
                        }
                      />
                      <span>
                        {line} <small>{input.acceptance.includes(line) ? '已加入验收' : '加入验收'}</small>
                      </span>
                    </label>
                  )),
                )}
            </div>
          )}
          {canRequire &&
            input.mode === 'develop' &&
            libs.map((r) => (
              <div className="reuse-block" key={r.id}>
                <b>{r.name} · 组件引用检查</b>
                <RequireComponent
                  key={r.id + project?.id}
                  library={r}
                  project={project}
                  add={add}
                  suggested={ranked.find((x) => x.id === r.id)?.components || []}
                />
                <small>
                  设为必用后，改动文件中需找到具名导入及 JSX 或 Vue script setup 标签。未找到会阻止验收。
                </small>
                {rules
                  .filter((rule) => rule.resourceId === r.id)
                  .map((rule) => (
                    <button
                      key={rule.module + rule.component}
                      className="bare accent"
                      onClick={() =>
                        change({ ...input, requiredComponents: rules.filter((other) => other !== rule) })
                      }
                    >
                      必用 {rule.component} · {rule.module}
                      <X size={14} />
                    </button>
                  ))}
              </div>
            ))}
          {error && (
            <p role="alert" className="notice warn">
              <AlertCircle size={15} />
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
