// Isolated ACP fixture. It emits requests but never reads the requested
// document or executes a PowerShell command.
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { join, dirname } from 'node:path'
if (process.argv.includes('--version')) {
  console.log('Antigravity ACP SIMULATION')
  process.exit(0)
}
if (process.argv.includes('--help')) {
  console.log('acp --sandbox')
  process.exit(0)
}
const root = process.cwd()
const skill = join(dirname(root), '.gemini', 'skills', 'frontend-evolution-delivery', 'SKILL.md')
const command =
  'Get-ChildItem -Force -Recurse -Depth 3 -Path "' + root + '" | Select-Object FullName, Mode, Length'
let sessionId, turn
const decisions = []
let expected = 1
const publish = (o) => console.log(JSON.stringify({ jsonrpc: '2.0', ...o }))
const notify = (kind) =>
  publish({ method: 'session/update', params: { sessionId, update: { sessionUpdate: 'tool_call', kind } } })
function ask(
  id,
  toolCall,
  session = sessionId,
  options = [
    { kind: 'allow_always', optionId: 'always' },
    { kind: 'allow_once', optionId: 'once' },
    { kind: 'reject_once', optionId: 'deny' },
  ],
) {
  publish({ id, method: 'session/request_permission', params: { sessionId: session, toolCall, options } })
}
const input = createInterface({ input: process.stdin })
input.on('line', (line) => {
  const m = JSON.parse(line)
  const reply = (result) => publish({ id: m.id, result })
  if (m.method === 'initialize') {
    reply({ protocolVersion: 1, agentCapabilities: { loadSession: true } })
    return
  }
  if (m.method === 'session/new' || m.method === 'session/load') {
    sessionId = m.params.sessionId || randomUUID()
    reply({ sessionId, modes: { availableModes: [{ id: 'accept-edits' }] } })
    return
  }
  if (m.method === 'session/set_mode') {
    reply({})
    return
  }
  if (m.method === 'session/prompt') {
    turn = m.id
    const message = m.params.prompt[0].text
    const read = {
      title: 'File SKILL.md',
      kind: 'read',
      locations: [{ path: process.platform === 'win32' ? '/' + skill.replaceAll('\\', '/') : skill }],
      rawInput: { Path: skill, StartLine: 1, EndLine: 90 },
    }
    const execute = {
      title: command,
      kind: 'execute',
      locations: [],
      rawInput: {
        CommandLine: command,
        WaitMsBeforeAsync: 5000,
        toolSummary: 'List files in project directory recursively',
      },
    }
    if (message.includes('only-always')) {
      ask(1, read, sessionId, [{ kind: 'allow_always', optionId: 'always' }])
      return
    }
    if (message.includes('invalid-session')) {
      ask(1, read, randomUUID())
      return
    }
    if (message.includes('outside-file')) {
      const path = join(dirname(root), 'unrelated', 'note.md')
      ask(1, { title: 'Unrelated', kind: 'read', locations: [{ path }], rawInput: { Path: path } })
      return
    }
    expected = 2
    notify('execute')
    ask(1, execute)
    notify('read')
    ask(2, read)
    return
  }
  if (m.method === 'session/cancel') return
  if (m.result?.outcome) {
    decisions.push([m.id, m.result.outcome.optionId || m.result.outcome.outcome])
    if (decisions.length < expected) return
    const text = '模拟结果 ' + JSON.stringify(decisions)
    publish({
      method: 'session/update',
      params: {
        sessionId,
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } },
      },
    })
    publish({ id: turn, result: { stopReason: 'end_turn' } })
  }
})
