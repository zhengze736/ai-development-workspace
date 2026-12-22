import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { InstallRecord, UpgradeRecord } from '../shared/upgrade'
import { product, appVersion } from '../shared/release'
import type { Store } from './store'
import { childEnv } from './processes'

const ids: Record<string, string> = {
  'AI Development Workspace': '04f2a6fd-cd24-5c17-b588-0c0b02f39f45',
  'AI Development Workspace Open': '60742b2a-5d8b-5b61-a803-e6106bb85a9b',
  'AI Development Workspace Community': 'b7c6c13e-3425-5b6e-8446-16e6dd155083',
}
const semver = /^\d{1,7}\.\d{1,7}\.\d{1,7}$/
export function noteLaunch(db: Store, current = appVersion) {
  const old = db.get<UpgradeRecord>('setting', 'launchRecord')
  const expected = db.get<string>('setting', 'expectedVersion')
  if (!expected && old?.current === current) return old
  const from = old?.current
  const result: UpgradeRecord = {
    from,
    current,
    started: Date.now(),
    expected,
    result:
      expected && current !== expected
        ? 'incomplete'
        : from && from !== current
          ? 'upgraded'
          : !from
            ? 'fresh'
            : 'unchanged',
  }
  db.set('setting', 'launchRecord', result)
  db.remove('setting', 'expectedVersion')
  return result
}
export function registrationScript(exe: string, version: string, repairFrom?: string) {
  const guid = ids[product]
  if (!guid || !semver.test(version) || (repairFrom !== undefined && !semver.test(repairFrom)))
    throw Error('无法核实登记版本。')
  // Only the exact uninstall key, same distribution and same executable. No path received from the renderer.
  const binary = Buffer.from(exe, 'utf8').toString('base64')
  const old = repairFrom || ''
  return [
    "$ErrorActionPreference='Stop'",
    '[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)',
    "$file=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + binary + "'))",
    "$name='" + product + "';$ver='" + version + "';$expected='" + old + "'",
    "$key='\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\" + guid + "'",
    "$rows=@(foreach($h in @('HKCU:','HKLM:')){$p=$h+$key;if(Test-Path -LiteralPath $p){Get-ItemProperty -LiteralPath $p}})",
    "if($rows.Count -ne 1){if($expected){throw 'Changed'};if($rows.Count){Write-Output 'multiple'}else{Write-Output 'none'};exit 0}",
    "$row=$rows[0];$dir=Split-Path -Parent $file;$uninstall=Join-Path $dir ('Uninstall '+$name+'.exe')",
    '$info=(Get-Item -LiteralPath $file).VersionInfo',
    "if($info.FileVersion -ne $ver -or $info.ProductName -ne $name -or (Split-Path -Leaf $file) -ne ($name+'.exe') -or !(Test-Path -LiteralPath $uninstall -PathType Leaf) -or ($row.UninstallString -replace ' /(allusers|currentuser)$','') -ne ([char]34+$uninstall+[char]34) -or $row.DisplayName -notmatch ('^'+[regex]::Escape($name)+'( \\d+\\.\\d+\\.\\d+)?$') -or $row.DisplayVersion -notmatch '^\\d+\\.\\d+\\.\\d+$'){throw 'Not an exact product match'}",
    "$machine=$row.PSPath -like '*HKEY_LOCAL_MACHINE*'",
    ...(repairFrom
      ? [
          "if($row.DisplayVersion -ne $expected){throw 'Registration changed'}",
          '$was=$row.DisplayName',
          "try{Set-ItemProperty -LiteralPath $row.PSPath -Name DisplayVersion -Value $ver;Set-ItemProperty -LiteralPath $row.PSPath -Name DisplayName -Value ($name+' '+$ver)}catch{Set-ItemProperty -LiteralPath $row.PSPath -Name DisplayVersion -Value $expected;Set-ItemProperty -LiteralPath $row.PSPath -Name DisplayName -Value $was;throw}",
        ]
      : []),
    '$current=Get-ItemProperty -LiteralPath $row.PSPath',
    "Write-Output ($current.DisplayVersion+'|'+$machine+'|'+($current.DisplayName -in @($name,($name+' '+$ver))))",
  ].join('\n')
}
export function parseRecord(raw: string, version = appVersion): InstallRecord {
  const text = raw.trim()
  if (text === 'none' || text === 'multiple') return { state: text }
  const [old, machine, title] = text.split('|')
  if (!semver.test(old) || !['True', 'False'].includes(machine) || !['True', 'False'].includes(title))
    return { state: 'unavailable' }
  return {
    state: old === version && title === 'True' ? 'current' : 'different',
    version: old,
    machine: machine === 'True',
  }
}
export async function installRecord(
  enabled: boolean,
  repair?: { approved: boolean; observed: string },
): Promise<InstallRecord> {
  if (!enabled || process.platform !== 'win32') {
    if (repair) throw Error('仅正式安装版支持核对。')
    return { state: 'unavailable' }
  }
  const exe = join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe')
  const run = (script: string, long = false) =>
    promisify(execFile)(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8',
      windowsHide: true,
      env: childEnv(),
      timeout: long ? 120000 : 12500,
    })
  const read = async () => parseRecord((await run(registrationScript(process.execPath, appVersion))).stdout)
  const before = await read().catch((): InstallRecord => ({ state: 'unavailable' }))
  if (!repair) return before
  if (repair.approved !== true || before.state !== 'different' || before.version !== repair.observed)
    throw Error('登记已变化，请重新核对。')
  try {
    const command = registrationScript(process.execPath, appVersion, repair.observed)
    if (before.machine) {
      // The operating system owns the consent UI. Only literal constants and verified integers enter the repair.
      const helper =
        "$ErrorActionPreference='Stop'\n$script=@'\n" +
        command +
        "\n'@\n" +
        "$out=Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -Verb RunAs -WindowStyle Hidden -ArgumentList ('-NoLogo -NoProfile -NonInteractive -Command '+[char]34+$script+[char]34) -Wait -PassThru\nif($out.ExitCode -ne 0){throw 'Not repaired'}"
      await run(helper, true)
    } else await run(command)
    const after = await read()
    if (after.state !== 'current') throw Error()
    return after
  } catch {
    throw Error('Windows 未确认登记更新。可重新核对，程序和项目不受影响。')
  }
}
