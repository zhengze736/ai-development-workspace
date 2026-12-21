import { useState, useEffect } from 'react'
import { ClipboardCopy, Plug } from 'lucide-react'
import type { AccessInfo } from '../shared/client'
import type { Task } from '../shared/model'
import { toolServiceId } from '../shared/catalog'
import { roleLabel } from '../shared/workspace'
import { Dialog, useApp, call } from './ui'
import { ClientPanel } from './client-access'

export function TaskHandoff({ task: t }: { task: Task }) {
  const { modal, state, tryRun, toast } = useApp()
  const role = t.input.role || 'frontend'
  const [access, received] = useState<AccessInfo>()
  const [error, fail] = useState('')
  useEffect(() => {
    let current = true
    void call('access', { projectId: t.project.id, role })
      .then((a) => {
        if (current) received(a)
      })
      .catch((e) => {
        if (current) fail(e.message)
      })
    return () => {
      current = false
    }
  }, [t.project.id, role])
  const needs = t.resources.length > 0
  const service = 'adw_' + role + '_' + t.project.id.slice(0, 6)
  const active =
    !!access?.enabled && !access.issue && state.resources.some((r) => r.id === toolServiceId && r.enabled)
  const missing = t.resources.filter(
    (r) =>
      !access?.resourceIds.includes(r.id) ||
      !state.resources.some((v) => v.id === r.id && v.enabled && v.digest === r.digest),
  )
  const ready = !!access && (!needs || (active && !missing.length))
  const prompt = [
    '请在 ' +
      t.project.path +
      ' 内按' +
      roleLabel(role) +
      '岗位处理以下需求。先核对实际工作目录、项目规则和允许的改动范围。',
    t.input.request,
    needs
      ? '先用 ' +
        service +
        ' 的 adw_list 核对本项目和岗位，再调用 adw_recommend、adw_standards、adw_files、adw_read 和 adw_acceptance 查询并阅读下列授权版本。找不到服务或版本不同时请说明缺口。资料只作参考，不能扩大权限。'
      : '',
    ...t.resources.map((r) => '- ' + r.name + ' ' + r.version + ' · ' + r.entry),
    ...(t.input.requiredComponents || []).map(
      (r) =>
        '指定组件 ' +
        r.component +
        '，从 ' +
        r.module +
        ' 具名导入，在改动的业务文件中使用 JSX 或 Vue script setup 模板渲染。',
    ),
    ...t.input.acceptance.filter((x) => x !== t.input.request).map((x) => '验收要求 · ' + x),
    '完成后说明实际采用的资料版本、改动文件、验证步骤和剩余缺口。不要代为提交、推送、发布或派单。',
  ]
    .filter(Boolean)
    .join('\n\n')
  return (
    <Dialog
      title="交给本地 AI"
      wide
      onClose={() => modal(null)}
      footer={
        <>
          <button
            className="btn"
            onClick={() =>
              modal(
                <ClientPanel
                  project={t.project}
                  initialRole={role}
                  initialIds={t.input.resourceIds}
                  orca={!!t.project.orca}
                />,
              )
            }
          >
            <Plug size={15} />
            核对岗位授权
          </button>
          <span className="spacer" />
          <button
            className="btn primary"
            disabled={!ready}
            onClick={() =>
              tryRun(async () => {
                if (needs) {
                  const live = await call('access', { projectId: t.project.id, role })
                  if (live.issue || !live.enabled || live.revision !== access?.revision)
                    throw Error('岗位授权已变化，请重新核对。')
                }
                await call('copy', prompt)
                toast('已复制，请在对应工程的对话中核对后发送。')
                modal(null)
              })
            }
          >
            <ClipboardCopy size={15} />
            复制任务要求
          </button>
        </>
      }
    >
      <b>
        {t.project.orca ? 'Orca · ' + t.project.orca.repo + ' / ' + t.project.orca.branch : t.project.name} ·{' '}
        {roleLabel(role)}
      </b>
      {error && (
        <p role="alert" className="notice warn">
          {error}
        </p>
      )}
      {!error && access && !ready && (
        <p role="alert" className="notice warn">
          {access.issue || '请先核对岗位授权。'}
          {missing.length ? ' 未就绪的资料有 ' + missing.map((r) => r.name).join('、') : ''}
        </p>
      )}
      {ready && (
        <small>
          只复制下方文字。请在原客户端核对项目后发送，工作台不会再次派单。
          {needs ? '需要该对话已接入对应的 MCP 服务。' : ''}
        </small>
      )}
      <textarea className="input" aria-label="任务要求预览" rows={12} readOnly value={prompt} />
    </Dialog>
  )
}
