import { useEffect, useState } from 'react'
import { ArrowUpRight, Copy, FolderOpen } from 'lucide-react'
import type { Project } from '../shared/model'
import { buildAntigravityDraft, type AntigravityTransfer } from '../shared/antigravity-draft'
import { call, Dialog, useApp, Path } from './ui'

export function AntigravityDraft({
  project,
  data,
  fromTask = false,
}: {
  project: Project
  data: AntigravityTransfer
  fromTask?: boolean
}) {
  const { modal } = useApp()
  const [program, setProgram] = useState('')
  const [choices, setChoices] = useState<string[]>([])
  const [folder, setFolder] = useState(project.path)
  const [entries, setEntries] = useState(false)
  const [edited, setEdited] = useState<string>()
  const [loading, setLoading] = useState(true)
  const [pending, setPending] = useState(false)
  const [issue, setIssue] = useState('')
  const [notice, setNotice] = useState('')
  const [launched, setLaunched] = useState(false)
  const text = edited ?? buildAntigravityDraft(data, folder, entries)
  useEffect(() => {
    let here = true
    void call('antigravityApp', project.id)
      .then((r) => {
        if (!here) return
        setProgram(r.file)
        setChoices(r.folders)
      })
      .catch((e: Error) => {
        if (here) setIssue(e.message)
      })
      .finally(() => {
        if (here) setLoading(false)
      })
    return () => {
      here = false
    }
  }, [project.id])
  async function run(action: 'choose' | 'copy' | 'launch') {
    if (pending) return
    setPending(true)
    setIssue('')
    setNotice('')
    try {
      if (action === 'choose') {
        const path = await call('choose', { kind: 'antigravity' })
        if (path) {
          setProgram(await call('setAntigravityApp', path))
          setLaunched(false)
        }
      } else if (action === 'copy') {
        await call('copy', text)
        setNotice('草稿已复制，请粘贴到反重力的新对话。')
      } else {
        setNotice(await call('antigravityDraft', { projectId: project.id, text }))
        setLaunched(true)
      }
    } catch (e) {
      setIssue((e as Error).message)
    } finally {
      setPending(false)
    }
  }
  const close = () => {
    if (!pending) modal(null)
  }
  return (
    <Dialog
      title={fromTask ? '将需求带到反重力应用' : '在反重力应用打开草稿'}
      onClose={close}
      footer={
        <>
          <button className="btn" onClick={close} disabled={pending}>
            {launched ? '完成' : '取消'}
          </button>
          <button className="btn" disabled={pending || !text.trim()} onClick={() => run('copy')}>
            <Copy size={15} />
            复制草稿
          </button>
          {!launched && (
            <button
              className="btn primary"
              disabled={!program || loading || pending || !text.trim()}
              onClick={() => run('launch')}
            >
              <ArrowUpRight size={16} />
              打开反重力应用
            </button>
          )}
        </>
      }
    >
      <div className="agy-handoff">
        <div className="flex wrap">
          <b>{project.name}</b>
          <span className="spacer" />
          <small>预填后手动发送</small>
        </div>
        {fromTask && <div className="note">将新建独立草稿。原任务、CLI 会话和已有改动都会保留。</div>}
        {!data.input.plain && choices.length > 0 && (
          <label>
            目标工程目录
            <select
              aria-label="目标工程目录"
              className="input"
              value={folder}
              disabled={pending || edited !== undefined || launched}
              onChange={(e) => {
                setFolder(e.target.value)
                setNotice('')
              }}
            >
              <option value={project.path}>已登记目录 · {project.name}</option>
              {choices.map((p) => (
                <option key={p} value={p}>
                  子工程 · {p.slice(project.path.length + 1)}
                </option>
              ))}
            </select>
            <small>子目录中发现 package.json，请核对下方草稿中的工程路径。</small>
          </label>
        )}
        {!data.input.plain && data.resources.length > 0 && (
          <label className="remember">
            <input
              type="checkbox"
              disabled={edited !== undefined || pending || launched}
              checked={entries}
              onChange={(e) => {
                setEntries(e.target.checked)
                setNotice('')
              }}
            />
            带入已选资料的名称、版本和本机路径（{data.resources.length} 份）
          </label>
        )}
        <label>
          草稿内容
          <textarea
            className="input"
            aria-label="反重力草稿内容"
            rows={data.input.plain ? 4 : 8}
            value={text}
            readOnly={launched || pending}
            onChange={(e) => {
              setEdited(e.target.value)
              setNotice('')
              setIssue('')
            }}
          />
        </label>
        {edited !== undefined && !launched && (
          <button
            className="bare accent"
            disabled={pending}
            onClick={() => {
              setEdited(undefined)
              setNotice('')
              setIssue('')
            }}
          >
            恢复预览
          </button>
        )}
        <small>
          只预填上方文字，不自动发送。请在反重力中核对工程。内容会经过本机启动参数，请勿填写敏感信息。
        </small>
        <div className="agy-program">
          <div className="flex wrap">
            <b>桌面程序</b>
            <div className="spacer" />
            <button className="bare accent" onClick={() => run('choose')} disabled={pending || loading}>
              <FolderOpen size={15} />
              指定桌面程序
            </button>
          </div>
          {loading ? (
            <small>正在查找应用…</small>
          ) : program ? (
            <Path path={program} />
          ) : (
            <small>没有找到桌面应用。可选择安装目录中的 Antigravity.exe，或复制草稿。</small>
          )}
        </div>
        {issue && (
          <div className="notice warn" role="alert">
            {issue}
          </div>
        )}
        {notice && (
          <div className="note" role="status">
            {notice}
          </div>
        )}
      </div>
    </Dialog>
  )
}
