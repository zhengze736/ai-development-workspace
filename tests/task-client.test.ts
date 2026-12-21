import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Store } from '../src/desktop/store'
import type { Task, Summary } from '../src/shared/model'

test('历史摘要只补读客户端，同名任务不会串联，时间、内容和状态不变', () => {
  const db = new Store(':memory:')
  try {
    const items = [
      { id: '1', input: { provider: 'codex' }, attempts: [{ provider: 'codex' }, { provider: 'deepseek' }] },
      { id: '2', input: { provider: 'deepseek' }, attempts: [{ conversation: { provider: 'codex' } }] },
      { id: '3', input: { provider: 'antigravity' }, attempts: [{}] },
      { id: '4', input: { provider: 'local' }, attempts: [] },
      { id: '5', input: {}, attempts: [] },
      { id: '6', input: { provider: 'unrecognized' }, attempts: [] },
    ]
    for (const t of items) {
      db.set('task', t.id, t)
      db.set('summary', t.id, {
        id: t.id,
        title: '你好',
        project: 'test-001',
        updated: Number(t.id),
        status: 'blocked',
      })
    }
    db.set('summary', '7', { id: '7', title: '没有详情', updated: 7 })
    const before = db.list<Summary>('summary')
    const summaries = db.summaries()
    assert.deepEqual(
      summaries.map((r) => [r.id, r.provider]),
      [
        ['7', undefined],
        ['6', undefined],
        ['5', undefined],
        ['4', 'local'],
        ['3', 'antigravity'],
        ['2', 'codex'],
        ['1', 'deepseek'],
      ],
    )
    assert.deepEqual(db.list<Summary>('summary'), before)
    assert.deepEqual(db.list('task'), items)
  } finally {
    db.close()
  }
})
test('保存任务按最后执行轮次显示客户端，切换默认值不改历史标签', () => {
  const db = new Store(':memory:')
  try {
    const task: Task = {
      id: 'new',
      title: '重复标题',
      input: {
        provider: 'codex',
        mode: 'develop',
        projectId: 'p',
        request: '重复标题',
        acceptance: [],
        resourceIds: [],
      },
      project: {
        id: 'p',
        name: '同名项目',
        path: 'fixture',
        vcs: '文件夹',
        stack: '',
        branch: '',
        updated: 1,
      },
      status: 'review',
      attempts: [
        {
          provider: 'deepseek',
          seq: 1,
          dir: 'fixture',
          start: 1,
          status: 'review',
          prompt: '重复标题',
          reply: '示例',
          changes: [],
          checks: [],
        },
      ],
      created: 1,
      updated: 1,
      resources: [],
      dir: 'fixture',
      history: [],
    }
    db.saveTask(task)
    assert.equal(db.summaries()[0].provider, 'deepseek')
    db.set('setting', 'options', { provider: 'antigravity' })
    assert.equal(db.summaries()[0].provider, 'deepseek')
    task.attempts.push({ ...task.attempts[0], provider: 'local' })
    db.saveTask(task)
    assert.equal(db.summaries()[0].provider, 'local')
    assert.equal(db.summaries().length, 1)
  } finally {
    db.close()
  }
})
