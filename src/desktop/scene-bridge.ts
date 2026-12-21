import { randomUUID } from 'node:crypto'
import { readSmall, safeChild, save, digest } from './files'
import { plain, integer } from './meetings'
import type { ToolResult } from '../shared/station'

export type SceneCall = {
  id: string
  port: number
  device: string
  approved: boolean
  timeoutMs?: number
  signal?: AbortSignal
}
type Link = Pick<WebSocket, 'close' | 'send' | 'onopen' | 'onmessage' | 'onerror' | 'onclose'>
export function sceneExchange(
  row: ToolResult,
  input: SceneCall,
  make: (url: string) => Link = (url) => new WebSocket(url),
) {
  if (input.approved !== true || row.kind !== 'ue' || input.id !== row.id)
    throw Error('请确认仅对本机测试工程发送一次定位。')
  const port = integer(input.port, 1024, 65535)
  const device = plain(input.device, 80, '设备编号')
  if (!/^[\p{L}\p{N}._-]+$/u.test(device)) throw Error('请核对设备编号。')
  const raw = readSmall(safeChild(row.folder, 'request.json'))
  if (digest(raw) !== row.link) throw Error('投递记录已变化。')
  const group = plain(JSON.parse(raw).group, 64, '分组')
  const requestId = randomUUID()
  const command = { event: 'adw.scene.locate', data: { group, device, requestId, task: row.id, test: true } }
  const time = Date.now()
  const events: { event: string; ms: number }[] = []
  const file = safeChild(row.folder, 'scene-' + requestId + '.json')
  let simulated = false
  const persist = (detail: string) => {
    const content = JSON.stringify(
      { command, time, events, detail, simulated, actualVisualConfirmed: false },
      null,
      2,
    )
    save(file, content)
    return digest(content)
  }
  persist('pending')
  input.signal?.throwIfAborted()
  return new Promise<{ key: string; events: number; hash: string; simulated: boolean }>((ok, bad) => {
    const socket = make('ws://127.0.0.1:' + port + '/adw-test')
    let done = false
    const cancel = () => finish('本次验证已停止，未自动重发。')
    const finish = (failure?: string) => {
      if (done) return
      done = true
      clearTimeout(timer)
      input.signal?.removeEventListener('abort', cancel)
      try {
        socket.close()
      } catch {
        /* The transport may already be closed. */
      }
      let hash: string
      try {
        hash = persist(failure || 'acknowledged')
      } catch (e) {
        bad(e)
        return
      }
      if (failure) bad(Error(failure))
      else ok({ key: requestId, events: events.length, hash, simulated })
    }
    const timer = setTimeout(
      () => finish('等待本次定位回执超时，未自动重发。请核对 UE 分组、场景和连接。'),
      integer(input.timeoutMs ?? 12000, 100, 20000),
    )
    input.signal?.addEventListener('abort', cancel, { once: true })
    socket.onopen = () => {
      if (done) return
      try {
        socket.send(JSON.stringify(command))
      } catch {
        finish('本机桥接发送失败。')
      }
    }
    socket.onmessage = (msg) => {
      if (done || typeof msg.data !== 'string' || msg.data.length > 8192) return
      let v
      try {
        v = JSON.parse(msg.data)
      } catch {
        return
      }
      if (
        v?.data?.group !== group ||
        v.data.requestId !== requestId ||
        v.data.device !== device ||
        v.data.task !== row.id
      )
        return
      const next = ['adw.scene.received', 'adw.scene.executed'][events.length]
      if (v.event !== next) return
      if (v.data.ok !== true) {
        finish('测试端未确认本次定位。')
        return
      }
      if (v.data.simulated === true || v.data.mock === true || v.simulated === true) simulated = true
      events.push({ event: v.event, ms: Date.now() - time })
      if (events.length === 2) finish()
    }
    socket.onerror = () => finish('没有可用的本机 UE 测试桥。已保留本机投递单。')
    socket.onclose = () => finish('连接已断开，结果未知，未自动重发。')
  })
}
