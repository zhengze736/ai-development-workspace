// Synthetic JSON-RPC peer. It never performs a tool action.
import readline from 'node:readline'
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
let id, turn
const send = (record) => console.log(JSON.stringify({ jsonrpc: '2.0', ...record }))
const onMessage = (type, text, session = id) =>
  send({
    method: 'session/update',
    params: { sessionId: session, update: { sessionUpdate: type, content: { type: 'text', text } } },
  })
const end = (text) => {
  onMessage('agent_message_chunk', text)
  send({ id: turn, result: { stopReason: 'end_turn' } })
}
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line)
  const ok = (result) => send({ id: m.id, result })
  const p = m.params
  if (m.method === 'initialize') {
    if (!process.argv.includes('--sandbox') || process.argv.includes('--dangerously-skip-permissions'))
      process.exit(2)
    ok({ protocolVersion: 1, agentCapabilities: { loadSession: true } })
  } else if (m.method === 'session/new' || m.method === 'session/load') {
    if (p.cwd !== process.cwd() || p.mcpServers.length !== 0) process.exit(3)
    id = p.sessionId || randomUUID()
    if (p.sessionId) onMessage('agent_message_chunk', 'history-should-not-leak')
    ok({
      sessionId: id,
      modes: { availableModes: [{ id: 'accept-edits' }] },
      models: { currentModelId: 'local-fixture' },
    })
  } else if (m.method === 'session/set_mode') {
    if (p.sessionId !== id || p.modeId !== 'accept-edits') process.exit(4)
    ok({})
  } else if (m.method === 'session/prompt') {
    if (p.sessionId !== id) process.exit(5)
    turn = m.id
    const message = p.prompt[0].text
    onMessage('agent_thought_chunk', 'hidden-reasoning')
    onMessage('agent_message_chunk', 'wrong-session', randomUUID())
    if (message === 'region')
      return end('⚠ FAILED_PRECONDITION (code 400): User location is not supported for the API use.')
    if (message === 'wait') return
    if (message === 'allow' || message === 'deny') {
      send({
        id: 238,
        method: 'session/request_permission',
        params: {
          sessionId: id,
          toolCall: {
            kind: 'edit',
            title: '编辑试验文件',
            locations: [{ path: 'test.md' }],
            rawInput: { path: 'test.md' },
          },
          options: [
            { optionId: 'danger', kind: 'allow_always' },
            { optionId: 'one', kind: 'allow_once' },
            { optionId: 'skip', kind: 'reject_once' },
          ],
        },
      })
    } else end('测试通过')
  } else if (m.id === 238) {
    const answer = m.result.outcome.optionId
    fs.writeFileSync('receipt.txt', String(answer))
    end('本机工具处理结束')
  }
})
