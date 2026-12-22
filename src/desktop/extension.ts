import { basename, join } from 'node:path'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { deepseekHome } from './deepseek-desktop'
import { digest, ensure, noLink, readSmall, safeChild } from './files'
import { dshCommand } from './providers'
import { type Execute, execute } from './processes'

const packageName = 'adw-deepseek-desktop'
const entries = ['package.json', 'index.js', 'client.js', 'cordis.patch.yml', 'README.md']
export function extensionStatus(home = deepseekHome()) {
  const manifest = join(home, 'profiles', 'desktop', 'package.json')
  if (!existsSync(manifest)) return 'uninitialized'
  const profile = JSON.parse(readSmall(manifest, 512 * 1024))
  return profile?.dsh?.profile?.bundles?.includes(packageName) && profile?.dependencies?.[packageName]
    ? 'installed'
    : 'missing'
}
export async function changeExtension(
  action: 'install' | 'remove',
  assets: string,
  executable: string,
  node: string,
  run: Execute = execute,
  home = deepseekHome(),
) {
  if (!['install', 'remove'].includes(action)) throw Error('无效的扩展操作。')
  if (!['deepseek harness.exe', 'dsh.exe', 'dsh.js', 'dsh'].includes(basename(executable).toLowerCase()))
    throw Error('请先选择本机的 DeepSeek Harness。')
  if (extensionStatus(home) === 'uninitialized')
    throw Error('请先打开一次 DeepSeek Harness 桌面应用，完成登录后从托盘退出。')
  let source = packageName
  if (action === 'install') {
    // Store an immutable local package independent of the ADW installation directory.
    const files = entries.map(
      (name) => [name, readFileSync(safeChild(assets, 'integrations/deepseek/' + name))] as const,
    )
    const manifest = JSON.parse(files[0][1].toString('utf8'))
    if (
      manifest.name !== packageName ||
      typeof manifest.version !== 'string' ||
      !/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(manifest.version) ||
      manifest.main !== './index.js'
    )
      throw Error('桌面扩展包版本不正确。')
    const hash = digest(files.map(([, bytes]) => digest(bytes)).join('')).slice(0, 16)
    source = ensure(safeChild(home, 'adw-desktop/extensions/' + manifest.version + '-' + hash))
    for (const [name, content] of files) {
      const target = safeChild(source, name)
      if (!existsSync(target)) writeFileSync(target, content, { flag: 'wx' })
      if (!noLink(target).isFile() || digest(readFileSync(target)) !== digest(content))
        throw Error('桌面扩展内容已变化，安装已停止。')
    }
  }
  const spec = dshCommand(
    executable,
    [
      'plugin',
      '--profile',
      'desktop',
      action === 'install' ? 'add' : 'remove',
      source,
      '--config.offline=true',
      '--config.ignore-scripts=true',
    ],
    node,
  )
  const result = await run({ ...spec, cwd: home, timeout: 100000, dshHome: home })
  if (result.code !== 0 || result.timeout) {
    if (/quit|running|in use|locked|profile lock|busy/i.test(result.err + result.out))
      throw Error('DeepSeek Harness 正在使用配置。请先从系统托盘完全退出，再重试。')
    throw Error('DeepSeek 官方插件命令未完成。请检查桌面版本、pnpm 和本机配置，未切换执行方式。')
  }
  if ((action === 'install') !== (extensionStatus(home) === 'installed'))
    throw Error('未确认扩展状态，请在 DeepSeek 插件列表中核实。')
  return action === 'install' ? '扩展已安装。请重新打开 DeepSeek Harness。' : '已移除扩展，保留已有对话。'
}
