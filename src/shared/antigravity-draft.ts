import type { Input, Resource } from './model'
import { roleLabel } from './workspace'

export type AntigravityTransfer = {
  input: Pick<Input, 'request' | 'mode' | 'role' | 'plain' | 'acceptance'>
  resources: Pick<Resource, 'name' | 'version' | 'path' | 'entry'>[]
  followup?: string
}

// Deliberately select only data visible in the handoff. No transcript,
// credentials, memory excerpts, system instructions or tool commands.
export function buildAntigravityDraft(data: AntigravityTransfer, folder: string, includeEntries = false) {
  const { input, resources } = data
  const request = input.request.trim()
  const followup = data.followup?.trim()
  const body = [request, followup && followup !== request ? '本轮补充\n' + followup : '']
    .filter(Boolean)
    .join('\n\n')
  if (input.plain) return body
  const acceptance = input.acceptance.filter((s) => s.trim() && s.trim() !== request)
  return [
    body,
    '目标工程\n' + folder,
    input.mode === 'analyze'
      ? '请先核对当前目录，仅做只读分析，不修改文件。'
      : '请先核对当前目录，保留原有改动。若目录不符，请先提醒我选择正确的工程。不要提交、推送或部署。',
    input.role ? '岗位　' + roleLabel(input.role) : '',
    acceptance.length ? '验收要求\n' + acceptance.map((x) => '- ' + x).join('\n') : '',
    includeEntries && resources.length
      ? '参考资料（仅供查阅）\n' +
        resources
          .map((r) => '- ' + r.name + ' ' + r.version + '　' + r.path.replace(/[\\/]$/, '') + '/' + r.entry)
          .join('\n')
      : '',
  ]
    .filter(Boolean)
    .join('\n\n')
}
