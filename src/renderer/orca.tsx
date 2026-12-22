import { useState, useEffect, useSyncExternalStore } from 'react'
import { orcaCache } from './orca-cache'
import {
  ChevronRight,
  GitBranch,
  GitPullRequest,
  Link2,
  RefreshCw,
  ClipboardList,
  FolderGit2,
} from 'lucide-react'
import type { OrcaView, OrcaTask, OrcaTree } from '../shared/orca'
import { call, Dialog, Empty, Path, Section, stamp, Title, useApp } from './ui'
import { StartTracking, TrackButton } from './task-actions'
import { ClientButton } from './client-access'

function Tree({ tree, stale }: { tree: OrcaTree; stale: boolean }) {
  const { state, refresh, ask, toast, go } = useApp()
  const matches = state.projects.filter((p) => p.orca?.tree === tree.key)
  const [scope, select] = useState(
    matches[0]?.orca?.scope ??
      tree.scopes.find(
        (s) =>
          s.folder ===
          (state.options.role === 'frontend' ? 'app' : state.options.role === 'ui' ? 'design' : ''),
      )?.folder ??
      tree.scopes[0]?.folder ??
      '',
  )
  const project = matches.find((p) => p.orca?.scope === scope)
  const name = tree.repo + ' · ' + (tree.branch || '独立版本')
  const attach = () =>
    ask({
      title: '关联这个本地工程？',
      body: (
        <div className="confirm-card">
          <b>{name}</b>
          <small>
            {tree.path}
            {scope ? '\\' + scope : ''}
          </small>
          <p>只登记所选目录，保留原文件和 Git 设置。请核对自己的岗位和可用目录。关联不会给 AI 新增权限。</p>
        </div>
      ),
      confirm: '确认关联',
      accept: async () => {
        await call('orcaAttach', { key: tree.key, scope })
        await refresh()
        toast('已关联。可配置岗位资料或开始跟进。')
      },
    })
  const activity = state.tasks.filter((t) => t.projectId === project?.id && t.tracked)
  return (
    <div className="orca-tree">
      <div className="orca-name">
        <GitBranch size={17} />
        <b>{tree.branch || '独立版本'}</b>
        {tree.main && <small>主工作树</small>}
        {tree.issue && <small>Issue #{tree.issue}</small>}
        {tree.pr && (
          <small>
            <GitPullRequest size={13} /> PR #{tree.pr}
          </small>
        )}
        <span className="spacer" />
        {tree.status && (
          <small title="Orca 工作区标记">
            {(
              { 'in-progress': '进行中', done: '完成', todo: '待开始', 'in-review': '复核中' } as Record<
                string,
                string
              >
            )[tree.status] || tree.status}
          </small>
        )}
      </div>
      <Path path={tree.path} />
      {stale ? (
        <small>上次读取的工作树</small>
      ) : tree.warning ? (
        <small className="scope-warning">{tree.warning}</small>
      ) : (
        <div className="orca-bind">
          <label>
            工程范围
            <select
              aria-label={name + ' 工程范围'}
              className="input"
              value={scope}
              onChange={(e) => select(e.target.value)}
            >
              {tree.scopes.map((s) => (
                <option key={s.folder} value={s.folder}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <div className="spacer" />
          {project ? (
            <>
              <button className="bare accent" onClick={() => go({ screen: 'project', id: project.id })}>
                项目详情
              </button>
              <ClientButton project={project} orca />
              <TrackButton project={project} />
            </>
          ) : (
            <button className="btn" onClick={attach}>
              <Link2 size={15} />
              关联工程
            </button>
          )}
        </div>
      )}
      {activity.slice(0, 3).map((t) => (
        <button className="bare accent" key={t.id} onClick={() => go({ screen: 'task', id: t.id })}>
          跟进 · {t.title}
          <ChevronRight size={14} />
        </button>
      ))}
    </div>
  )
}

function ChooseTree({ task, data }: { task: OrcaTask; data: OrcaView }) {
  const { modal, state, go } = useApp()
  const choices = state.projects.filter(
    (p) =>
      p.orca &&
      (!task.treeKey || task.treeKey === p.orca.tree) &&
      data.trees.some(
        (t) => t.key === p.orca!.tree && !t.warning && t.scopes.some((s) => s.folder === p.orca!.scope),
      ),
  )
  const [id, select] = useState('')
  const p = choices.find((c) => c.id === id)
  return (
    <Dialog
      title="选择任务所在工程"
      onClose={() => modal(null)}
      footer={
        <>
          <button className="btn" onClick={() => modal(null)}>
            关闭
          </button>
          {p && (
            <button
              className="btn primary"
              onClick={() => modal(<StartTracking project={p} orcaTask={task} />)}
            >
              核对跟进范围
            </button>
          )}
        </>
      }
    >
      <b>{task.title}</b>
      {!choices.length ? (
        <p>请先在左侧关联对应的工作树和工程范围。</p>
      ) : (
        <>
          <select
            className="input"
            aria-label="任务所在工程"
            value={id}
            onChange={(e) => select(e.target.value)}
          >
            <option value="">请选择已关联的工程</option>
            {choices.map((v) => (
              <option key={v.id} value={v.id}>
                {v.orca!.repo} / {v.orca!.branch} · {v.orca!.scope || '根目录'}
              </option>
            ))}
          </select>
          {!task.treeKey && <small>Orca 未提供明确工作树编号，需要手动确认对应关系。</small>}
          {p && <Path path={p.path} />}
          <button className="bare accent" onClick={() => go({ screen: 'projects' })}>
            查看本机项目
          </button>
        </>
      )}
    </Dialog>
  )
}

const cache = orcaCache(
  (mode) => call('orcaList', mode),
  (at) => call('orcaTasks', at),
)
export function OrcaPage() {
  const { modal, state, go } = useApp()
  const { data, error, busy, stage } = useSyncExternalStore(cache.subscribe, cache.snapshot)
  useEffect(() => {
    void cache.refresh()
  }, [])
  const [slow, showWait] = useState(false)
  useEffect(() => {
    if (!busy || stage !== 'link') {
      showWait(false)
      return
    }
    const timer = setTimeout(() => showWait(true), 5500)
    return () => clearTimeout(timer)
  }, [busy, stage])
  const stale = !!error || stage === 'link'
  return (
    <div className="bank">
      <Title
        text="Orca 协作"
        description={
          data
            ? data.projects.length +
              ' 个本机 Git 项目 · ' +
              data.trees.length +
              ' 棵工作树 · ' +
              stamp(data.at) +
              ' 读取'
            : '从本机 Orca 读取项目、工作树和编排任务'
        }
      >
        <button className="btn" disabled={busy} onClick={() => void cache.refresh(true)}>
          <RefreshCw size={15} className={busy ? 'spin' : ''} />
          {busy ? (stage === 'tasks' ? '读取任务中' : '正在连接…') : error ? '一键连接' : '刷新清单'}
        </button>
      </Title>

      {busy && !data && (
        <div className="panel padded" role="status">
          {slow
            ? '仍在等待 Orca 返回清单。可以先切换到其他页面，回来后查看结果。'
            : '正在连接本机 Orca，应用未启动时会自动打开。'}
        </div>
      )}
      {error && !data && !busy && (
        <div className="panel">
          <Empty
            icon={FolderGit2}
            title={error.includes('未找到本机') ? '尚未检测到 Orca' : '暂时无法连接 Orca'}
            detail={
              error.includes('未找到本机') ? '请通过公司渠道安装 Orca 并完成登录，再点一键连接。' : error
            }
          >
            <button className="btn" onClick={() => go({ screen: 'projects' })}>
              查看本机项目
            </button>
          </Empty>
        </div>
      )}
      {data && error && (
        <p className="notice warn" role="status">
          {error} 当前保留上次清单，重连后可继续关联。
        </p>
      )}
      {data?.notices.map((n) => (
        <p key={n} className="notice warn">
          {n}
        </p>
      ))}
      {data && (
        <div className="bank-layout orca-grid">
          <div>
            {data.projects.length ? (
              data.projects.map((repo) => {
                const trees = data.trees.filter((t) => t.repoId === repo.id)
                return (
                  <Section key={repo.id} title={repo.name} action={<small>{trees.length} 棵工作树</small>}>
                    {trees.map((tree) => (
                      <Tree key={tree.key} tree={tree} stale={stale} />
                    ))}
                    {!trees.length && <p className="padded muted">无可用的本机工作树。</p>}
                  </Section>
                )
              })
            ) : (
              <div className="panel">
                <Empty icon={FolderGit2} title="没有可识别的本机 Git 项目" />
              </div>
            )}
          </div>
          <div className="bank-side">
            <Section title="编排任务" action={<small>{busy ? '读取中…' : data.tasks.length + ' 项'}</small>}>
              {busy && !data.tasks.length ? (
                <p className="padded muted" role="status">
                  正在查询编排任务，已可关联工程。
                </p>
              ) : !data.tasks.length ? (
                <Empty
                  icon={ClipboardList}
                  title={data.notices.some((m) => m.includes('编排')) ? '部分任务未能读取' : '暂无编排任务'}
                  detail="分支、Issue 和 PR 在对应工作树下显示。"
                />
              ) : (
                data.tasks.map((task) => {
                  const linked = state.tasks.find((t) => t.orcaKey === task.key)
                  return (
                    <button
                      className="use-row"
                      key={task.key}
                      disabled={stale && !linked}
                      onClick={() =>
                        linked
                          ? go({ screen: 'task', id: linked.id })
                          : modal(<ChooseTree task={task} data={data} />)
                      }
                    >
                      <span>
                        <b>{task.title}</b>
                        <small>
                          {task.id} · {task.status}
                        </small>
                        <small>{linked ? '查看跟进' : '关联到工程'}</small>
                      </span>
                      <ChevronRight size={15} />
                    </button>
                  )
                })
              )}
            </Section>
            <section className="panel padded">
              <h2>在 Orca 中开发</h2>
              <small>关联后按岗位配置客户端接入。开发前记录当前版本，完成后回来查看文件改动并复核。</small>
              <button className="bare accent" onClick={() => go({ screen: 'assets', id: 'kits' })}>
                配置岗位方案 <ChevronRight size={14} />
              </button>
              <details>
                <summary>读取和写入范围</summary>
                <small>
                  只读取本机 Git
                  清单和任务摘要，不接管对话、创建分支或派单。关联只保存工作台记录，不写工程。岗位目录来自项目约定，仍需由你确认访问权限。
                </small>
              </details>
            </section>
          </div>
        </div>
      )}
    </div>
  )
}
