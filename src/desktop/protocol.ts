import { appVersion } from '../shared/release'

// Optional metadata can be dropped only when the server rejects initialization parameters.
// Never negotiate workspace, authentication, approval, sandbox or task arguments away.
export class UnsupportedHello extends Error {}
export async function initializeCodex(send: (params: object) => Promise<unknown>) {
  const clientInfo = {
    name: 'ai_development_workspace',
    title: 'AI Development Workspace',
    version: appVersion,
  }
  try {
    await send({ clientInfo, capabilities: { experimentalApi: true } })
    return 'extended' as const
  } catch (e) {
    if (!(e instanceof UnsupportedHello)) throw e
    await send({ clientInfo: { name: clientInfo.name, version: appVersion } })
    return 'standard' as const
  }
}
export type AcpInit = { protocolVersion: number; agentCapabilities?: { loadSession?: boolean } }
export function acpHello() {
  return {
    protocolVersion: 1,
    clientCapabilities: {},
    clientInfo: { name: 'ai-development-workspace', version: appVersion },
  }
}
export function supportedAcp(data: AcpInit, previous = false) {
  if (data?.protocolVersion !== acpHello().protocolVersion)
    throw Error('反重力使用了不同的 ACP 主协议，未提交任务。')
  if (previous && !data.agentCapabilities?.loadSession) throw Error('当前反重力不支持恢复会话，已停止。')
  return { restore: data.agentCapabilities?.loadSession === true }
}
