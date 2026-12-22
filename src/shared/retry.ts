import { active, type Task, type Attempt } from './model'

// Before a durable receipt existed, an empty session ID did not prove non-delivery.
export function retryPolicy(t: Task, a?: Attempt): 'unsent' | 'verify' | undefined {
  if (
    !a ||
    t.attempts.at(-1)?.seq !== a.seq ||
    active(t.status) ||
    !['failed', 'paused', 'interrupted'].includes(t.status) ||
    !['failed', 'paused', 'interrupted'].includes(a.status) ||
    t.journey ||
    t.room ||
    t.group ||
    t.tracking ||
    !a.prompt?.trim() ||
    a.reply?.trim() ||
    a.checks.some((x) => x.kind === 'agent' && x.status === 'pass') ||
    a.changes.length ||
    (a.provider && a.provider !== (t.input.provider || 'codex'))
  )
    return
  const c = a.conversation
  if (
    c?.sent ||
    c?.turn ||
    c?.verified ||
    c?.needsApproval ||
    c?.delivery === 'complete' ||
    c?.delivery === 'received' ||
    a.cliSession?.verified ||
    a.cliSession?.sent
  )
    return
  if (c && c.provider !== t.input.provider) return
  if (c?.occupied || c?.delivery === 'connecting' || c?.delivery === 'not-sent') return 'unsent'
  return 'verify'
}
export function connectionTitle(
  c: Attempt['conversation'],
  working: boolean,
  kind: ReturnType<typeof retryPolicy>,
) {
  if (working && c?.delivery === 'reconnecting') return '正在续接回复'
  if (working && c?.delivery === 'connecting' && c.connectAttempt)
    return c.provider === 'codex' ? '正在重连 Codex' : '正在重连桌面扩展'
  if (!working && kind) return kind === 'unsent' ? '本轮未发送' : '发送结果待核对'
  if (!working && c?.opened && !c.id && !c.sent) return '连接已结束'
  return ''
}
