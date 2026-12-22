import { useEffect, useState } from 'react'
import { Database, FolderOpen, RefreshCw } from 'lucide-react'
import type { ProfileOverview, PreviousSource } from '../shared/profile'
import { call, useApp, Section, Path, stamp } from './ui'

export function ProfilePanel() {
  const { toast, tryRun, refresh, ask } = useApp()
  const [data, setData] = useState<ProfileOverview>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  async function read() {
    setError('')
    try {
      setData(await call('profileOverview'))
    } catch (e) {
      setError((e as Error).message)
    }
  }
  useEffect(() => {
    void read()
  }, [])
  async function run(task: () => Promise<void>) {
    if (loading) return
    setLoading(true)
    try {
      await tryRun(task)
    } finally {
      setLoading(false)
    }
  }
  const preview = (source: PreviousSource) =>
    run(async () => {
      const plan = await call('profilePreview', source)
      const count = plan.projects.length + plan.tasks
      if (!count) {
        toast(
          plan.skipped ? '没有可导入的记录。' + plan.issues.join(' ') : '已经合并过，未重复添加。',
          !!plan.skipped,
        )
        return
      }
      ask({
        title: '合并到当前工作台？',
        body: (
          <div className="confirm-card">
            <b>
              新增 {plan.projects.length} 个项目、{plan.tasks} 条任务
            </b>
            {plan.projects.slice(0, 8).map((n) => (
              <small key={n}>{n}</small>
            ))}
            {plan.projects.length > 8 && <small>另有 {plan.projects.length - 8} 个项目</small>}
            <p>
              跳过 {plan.duplicateProjects} 个重复项目、{plan.duplicateTasks} 条重复任务，保留 {plan.skipped}{' '}
              条冲突记录在原库。
            </p>
            {plan.issues.map((n) => (
              <small key={n}>{n}</small>
            ))}
            <p>先备份两份数据库。保留原库和已有配置，不转移账号、工具授权或自动执行任务。</p>
          </div>
        ),
        confirm: '备份并合并',
        accept: async () => {
          const result = await call('profileMerge', { source, token: plan.token })
          await read()
          await refresh()
          toast('已合并 ' + result.projects.length + ' 个项目、' + result.tasks + ' 条任务。')
        },
      })
    })
  return (
    <Section
      title="本机项目与任务"
      action={
        <button className="bare" aria-label="刷新数据来源" disabled={loading} onClick={() => run(read)}>
          <RefreshCw size={16} />
        </button>
      }
    >
      <div className="settings">
        {error ? (
          <p className="notice warn" role="alert">
            {error}
          </p>
        ) : !data ? (
          <small role="status">正在检查本机数据…</small>
        ) : (
          <>
            <div>
              <b>
                {data.projects} 个项目 · {data.tasks} 条任务
              </b>
              <Path path={data.directory} />
            </div>
            <div className="actions wrap">
              <button
                className="btn"
                disabled={loading}
                onClick={() =>
                  run(async () => {
                    await call('profileBackup')
                    toast('数据库备份已校验。工程文件请单独备份。')
                  })
                }
              >
                <Database size={15} />
                备份数据库
              </button>
              <button className="btn" onClick={() => tryRun(() => call('openProfile', 'backups'))}>
                <FolderOpen size={15} />
                备份目录
              </button>
              <button className="bare" onClick={() => tryRun(() => call('openProfile', 'data'))}>
                数据目录
              </button>
            </div>
            {data.lastMerge && (
              <small>
                上次合并 {stamp(data.lastMerge.at)} · 新增 {data.lastMerge.projects} 个项目、
                {data.lastMerge.tasks} 条任务
                {data.lastMerge.skipped ? ' · ' + data.lastMerge.skipped + ' 条待核对' : ''}
              </small>
            )}
            {data.sources.map((item) => (
              <div key={item.source} className="actions wrap">
                <b>{item.name}</b>
                <small>
                  {item.issue || item.projects + ' 个项目 · ' + item.tasks + ' 条任务（含回收站）'}
                </small>
                <span className="spacer" />
                {item.original ? (
                  <span className="tag">已迁移</span>
                ) : (
                  !item.issue && (
                    <button disabled={loading} className="btn" onClick={() => preview(item.source)}>
                      预览合并
                    </button>
                  )
                )}
              </div>
            ))}
          </>
        )}
      </div>
    </Section>
  )
}
