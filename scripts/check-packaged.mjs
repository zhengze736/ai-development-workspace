import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { readFileSync, existsSync } from 'node:fs'
const { version, productName } = JSON.parse(readFileSync('package.json', 'utf8'))
const exe = resolve('delivery', version, 'win-unpacked', productName + '.exe')
if (!existsSync(exe)) throw Error('请先运行 npm run package:win')
for (const test of ['release-start', 'organize-ui', 'experience-ui']) {
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'tests/' + test + '.ts'], {
    env: { ...process.env, ADW_EXE: exe },
    stdio: 'inherit',
    windowsHide: true,
  })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}
