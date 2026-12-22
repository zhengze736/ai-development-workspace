import { join } from 'node:path'
import { homedir } from 'node:os'
import { product } from '../shared/release'
import { safeChild } from './files'

// Stable per Windows user and distribution even when AppData is virtualized by the launching app.
export function profileRoot(home = homedir()) {
  return safeChild(home, '.adw-data/' + product)
}
export function clientDatabase(root: string) {
  if (
    process.platform === 'win32' &&
    process.env.APPDATA &&
    root.toLowerCase() === join(process.env.APPDATA, product).toLowerCase()
  )
    return safeChild(profileRoot(), 'workspace.sqlite')
  return join(root, 'workspace.sqlite')
}
