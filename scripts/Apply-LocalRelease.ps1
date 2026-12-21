#Requires -Version 5.1
[CmdletBinding()]
param([ValidateSet('Plan','Install','PostShare','Cleanup','Inspect','Resume')][string]$Mode='Plan')
$ErrorActionPreference='Stop'
$Product='AI Development Workspace Open'
$FileName="$Product.exe"
$Root=(Resolve-Path -LiteralPath (Split-Path -Parent $PSScriptRoot)).ProviderPath
$RulePath=Join-Path $Root '.local\owner-release.json'
if($Mode -eq 'PostShare' -and !(Test-Path -LiteralPath $RulePath)){return}
$Rule=Get-Content -Raw -LiteralPath $RulePath -Encoding UTF8 | ConvertFrom-Json
if(!$Rule.autoInstall -and $Mode -eq 'PostShare'){return}
if($Rule.owner -ne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value){throw '此本机升级策略属于其他用户。'}
$Version=(Get-Content -Raw -LiteralPath (Join-Path $Root 'package.json') -Encoding UTF8|ConvertFrom-Json).version
if($Version -notmatch '^\d+\.\d+\.\d+$'){throw '无效的版本号。'}
function Get-CanonicalAdwPath([string]$File) {
  $full=[IO.Path]::GetFullPath($File)
  if($full -notmatch '^[a-zA-Z]:\\'){throw '更新仅限本机绝对路径。'}
  $cur=$full
  while($cur -and $cur.Length -gt 3) {
    if(Test-Path -LiteralPath $cur){
      $item=Get-Item -LiteralPath $cur -Force
      if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw "拒绝链接或重定向路径 $cur"}
      if($item.FullName -ne $cur){throw '目录规范化检查失败。'}
    }
    $cur=[IO.Path]::GetDirectoryName($cur)
  }
  return $full
}
function Resolve-AdwChild([string]$Base,[string]$Child){
  if([IO.Path]::IsPathRooted($Child) -or $Child -match '(^|[\\/])\.\.([\\/]|$)|:'){throw "无效相对路径 $Child"}
  $part=Get-CanonicalAdwPath (Join-Path $Base $Child)
  if(!$part.StartsWith($Base+'\',[StringComparison]::OrdinalIgnoreCase)){throw '目标超出工作台目录。'}
  return $part
}
function Get-AdwHash([string]$File){
  $stream=[IO.File]::Open($File,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::ReadWrite)
  $hasher=[Security.Cryptography.SHA256]::Create()
  try{return ([BitConverter]::ToString($hasher.ComputeHash($stream))).Replace('-','').ToLowerInvariant()}
  finally{$hasher.Dispose();$stream.Dispose()}
}
function Get-AdwFileMap([string]$Path){
  $base=Get-CanonicalAdwPath $Path
  $todo=New-Object 'System.Collections.Generic.Stack[string]'
  $todo.Push($base)
  $result=@{}
  while($todo.Count -gt 0){
    foreach($f in Get-ChildItem -LiteralPath ($todo.Pop()) -Force){
      if($f.Attributes -band [IO.FileAttributes]::ReparsePoint){throw "发现链接 $($f.FullName)"}
      if(!$f.FullName.StartsWith($base+'\',[StringComparison]::OrdinalIgnoreCase)){throw '扫描范围不正确。'}
      if($f.PSIsContainer){$todo.Push($f.FullName);continue}
      $result[$f.FullName.Substring($base.Length+1)]=Get-AdwHash $f.FullName
    }
  }
  return $result
}
function Test-AdwChecksum([string]$File) {
  $sum=Get-CanonicalAdwPath ($File+'.sha256')
  $record=(Get-Content -Raw -LiteralPath $sum -Encoding UTF8).Trim()
  if($record -notmatch '^([0-9a-f]{64})\s+(.+)$' -or $Matches[2] -ne [IO.Path]::GetFileName($File)){throw "校验文件有误 $File"}
  $expected=$Matches[1]
  if((Get-AdwHash $File) -ne $expected){throw "文件校验失败 $File"}
}
function Get-WorkspaceProcess {
  Get-Process -Name $Product -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $Exe }
}
function Test-AdwProfile([string]$Action,[string]$Where=''){
  & node --no-warnings (Join-Path $PSScriptRoot 'profile-integrity.mjs') $Action $Where
  if($LASTEXITCODE -ne 0){throw '本机数据库复核失败。'}
}
function Restore-WorkspaceWindow {
  # The updater is noninteractive. Restore only the exact application's own window after a restart.
  if(-not ('AdwWindowLifecycle' -as [type])){
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class AdwWindowLifecycle {
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    private static extern IntPtr FindWindowEx(IntPtr parent, IntPtr previous, string cls, string name);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint process);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool ShowWindowAsync(IntPtr hwnd,int cmd);
    public static bool Restore(uint processId) {
       IntPtr handle=IntPtr.Zero;
       for(int i=0;i<32;i++){
         handle=FindWindowEx(IntPtr.Zero,handle,null,"AI Development Workspace Open");
         if(handle==IntPtr.Zero)break;
         uint found;
         GetWindowThreadProcessId(handle,out found);
         if(found==processId) {
           if(!IsWindowVisible(handle))ShowWindowAsync(handle,4);
           return true;
         }
       }
       return false;
    }
}
'@
  }
  foreach($proc in @(Get-WorkspaceProcess)){
    if([AdwWindowLifecycle]::Restore([uint32]$proc.Id)){return}
  }
}
function Stop-WorkspaceWindow {
  $open=@(Get-WorkspaceProcess)
  if(!$open.Count){return}
  $window=$open|Where-Object {$_.MainWindowHandle -ne 0}|Select-Object -First 1
  if(!$window){Restore-WorkspaceWindow;Start-Sleep -Milliseconds 1200;$window=Get-WorkspaceProcess|Where-Object {$_.MainWindowHandle -ne 0}|Select-Object -First 1}
  if(!$window -or !$window.CloseMainWindow()){throw '应用无法正常退出，已保留现有工作。'}
  for($n=0;$n -lt 90;$n++){
    if(!@(Get-WorkspaceProcess).Count){return}
    Start-Sleep -Milliseconds 250
  }
  throw '工作台仍有窗口或任务，未强制结束。'
}
function Start-WorkspaceWindow([string]$Expected) {
  if(!@(Get-WorkspaceProcess).Count){Start-Process -FilePath $Exe -WorkingDirectory $Target -WindowStyle Hidden}
  for($n=0;$n -lt 120;$n++){
    Start-Sleep -Milliseconds 500
    if($n -ge 2 -and $n%4 -eq 2){Restore-WorkspaceWindow}
    $running=Get-WorkspaceProcess |Where-Object { $_.MainWindowHandle -ne 0 -and $_.Responding } | Select-Object -First 1
    if($running -and [version](Get-Item -LiteralPath $running.Path).VersionInfo.FileVersion -eq [version]$Expected){
      Start-Sleep -Milliseconds 1100
      $running.Refresh()
      if(!$running.HasExited -and $running.Responding){
        Write-Output "启动复核通过 · $Expected · 进程 $($running.Id)"
        return
      }
    }
  }
  throw '没有确认到已启动的工作台窗口。'
}
$code='60742b2a-5d8b-5b61-a803-e6106bb85a9b'
$keys=@("HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\$code","HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\$code")
$records=@(foreach($k in $keys){if(Test-Path -LiteralPath $k){Get-ItemProperty -LiteralPath $k}})
if($records.Count -ne 1){throw '无法确定唯一的工作台安装位置。'}
$record=$records[0]
if($record.DisplayName -notmatch '^AI Development Workspace Open( \d+\.\d+\.\d+)?$' -or $record.UninstallString -notmatch '^"(.+)\\Uninstall AI Development Workspace Open\.exe"'){throw '该应用未登记为开源完整版。'}
$Target=Get-CanonicalAdwPath $Matches[1]
if($Target -ne $Rule.directory -or [IO.Path]::GetFileName($Target) -ne $Product){throw '安装目录有变，请核对本机配置。'}
$Exe=Resolve-AdwChild $Target $FileName
$Uninstall=Resolve-AdwChild $Target "Uninstall $Product.exe"
if(!(Test-Path -LiteralPath $Uninstall -PathType Leaf)){throw '缺少卸载入口。'}
$Current=(Get-Item -LiteralPath $Exe).VersionInfo
if($Current.ProductName -ne $Product -or $Current.FileVersion -notmatch '^\d+\.\d+\.\d+$'){throw '无法核实当前程序版本。'}
$Old=$Current.FileVersion
Write-Output "正式程序 $Old · 安装登记 $($record.DisplayVersion) · 目标 $Version · $Target"
Test-AdwProfile 'check'
if($Mode -eq 'Inspect'){return}
$Delivery=Resolve-AdwChild $Root 'delivery'
$Dist=Resolve-AdwChild $Delivery $Version
$Payload=Resolve-AdwChild $Dist 'win-unpacked'
$Incoming=Resolve-AdwChild $Payload $FileName
$setup=Resolve-AdwChild $Dist ('AI-Development-Workspace-Open-Setup-'+$Version+'.exe')
Test-AdwChecksum $setup
$incomingInfo=(Get-Item -LiteralPath $Incoming).VersionInfo
if($incomingInfo.ProductName -ne $Product -or $incomingInfo.FileVersion -ne $Version -or (Get-Item -LiteralPath $setup).VersionInfo.ProductVersion -ne $Version){throw '发行版本不一致。'}
if([version]$Old -gt [version]$Version){throw '禁止降级。'}
if($Mode -eq 'Resume'){
  if($Old -ne $Version){throw '已安装文件与目标版本不符。'}
  Start-WorkspaceWindow $Version
  $live=Get-AdwFileMap $Target
  $incomingMap=Get-AdwFileMap $Payload
  foreach($rel in $incomingMap.Keys){if($incomingMap[$rel] -ne $live[$rel]){throw "安装校验不一致 $rel"}}
  $backupBase=Get-CanonicalAdwPath (Join-Path $env:LOCALAPPDATA "$Product\Backups")
  $latest=Get-ChildItem -LiteralPath $backupBase -Directory -Filter ('local-update-'+$Version+'-*') |Sort-Object Name -Descending|Select-Object -First 1
  if(!$latest){throw '未找到本次更新的数据备份。'}
  $snapshot=Resolve-AdwChild $backupBase $latest.Name
  Test-AdwProfile 'verify' $snapshot
  Write-Output "已完成程序与数据复核 $($incomingMap.Count) 个文件。备份 $snapshot"
  return
}
if([version]$Old -eq [version]$Version -and $Mode -ne 'Cleanup'){Write-Output '本机程序已是对应版本。';return}
if($Mode -eq 'Cleanup'){
 if($Old -ne $Version -or (Get-AdwHash $Exe) -ne (Get-AdwHash $Incoming) -or (Get-AdwHash (Resolve-AdwChild $Target 'resources\app.asar')) -ne (Get-AdwHash (Resolve-AdwChild $Payload 'resources\app.asar'))){throw '请先完成安装与程序核对。'}
 . (Join-Path $PSScriptRoot 'Prune-Releases.ps1')
 return
}
$Prior=Resolve-AdwChild $Delivery ($Old+'\win-unpacked')
if(!(Test-Path -LiteralPath $Prior -PathType Container)){throw '原版发行清单不可用，为保护已有文件已停止。'}
$Before=Get-AdwFileMap $Prior
$After=Get-AdwFileMap $Payload
$Actual=Get-AdwFileMap $Target
if(!$Before.ContainsKey($FileName) -or !$After.ContainsKey('resources\app.asar') -or $After.Count -lt 80){throw '新旧安装包不完整。'}
foreach($rel in $Before.Keys){if($Before[$rel] -ne $Actual[$rel]){throw "旧版文件已被修改，未覆盖 $rel"}}
foreach($rel in $After.Keys){if(!$Before.ContainsKey($rel) -and $Actual.ContainsKey($rel)){throw "目标有其它文件 $rel"}}
$delta=@($After.Keys|Where-Object {$Before[$_] -ne $After[$_]} | Sort-Object)
$retired=@($Before.Keys|Where-Object {!$After.ContainsKey($_)})
Write-Output "待更新 $($delta.Count) 个发行文件，停用 $($retired.Count) 个旧文件。其它文件和卸载器保留。"
if($Mode -eq 'Plan'){
 . (Join-Path $PSScriptRoot 'Prune-Releases.ps1')
 return
}
$previousExe=$env:ADW_EXE
try{
  $env:ADW_EXE=$Incoming
  & node --import tsx (Join-Path $Root 'tests\release-start.ts')
  if($LASTEXITCODE -ne 0){throw '新版程序启动自测失败。'}
}finally{$env:ADW_EXE=$previousExe}
$backupBase=Get-CanonicalAdwPath (Join-Path $env:LOCALAPPDATA "$Product\Backups")
$backup=Resolve-AdwChild $backupBase ('local-update-'+$Version+'-'+(Get-Date -Format 'yyyyMMddHHmmss')+'-'+[Guid]::NewGuid().ToString('N').Substring(0,8))
[void][IO.Directory]::CreateDirectory($backup)
Test-AdwProfile 'check'
$wasOpen=@(Get-WorkspaceProcess).Count -gt 0
Stop-WorkspaceWindow
try{
 Test-AdwProfile 'backup' $backup
 if(@(Get-WorkspaceProcess).Count){throw '工作台已重新打开，未开始更新。'}
 $changed=New-Object 'System.Collections.Generic.List[string]'
 try{
  foreach($rel in @($retired)+@($delta)){
   $targetPath=Resolve-AdwChild $Target $rel
   if($Before.ContainsKey($rel)){
     if((Get-AdwHash $targetPath) -ne $Before[$rel]){throw "文件在检查后变化 $rel"}
   }elseif(Test-Path -LiteralPath $targetPath){throw "同名文件已存在 $rel"}
   if($After.ContainsKey($rel)){
      $source=Resolve-AdwChild $Payload $rel
      if((Get-AdwHash $source) -ne $After[$rel]){throw "新版文件已变更 $rel"}
      [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($targetPath))
      $changed.Add($rel)
      Copy-Item -LiteralPath $source -Destination $targetPath -Force
      if((Get-AdwHash $targetPath) -ne $After[$rel]){throw "文件写入不完整 $rel"}
   }else{
      $changed.Add($rel)
      Remove-Item -LiteralPath $targetPath -Force
   }
  }
  $live=Get-AdwFileMap $Target
  foreach($rel in $After.Keys){if($After[$rel] -ne $live[$rel]){throw "安装校验不一致 $rel"}}
  if($live["Uninstall $Product.exe"] -ne $Actual["Uninstall $Product.exe"]){throw '卸载入口异常。'}
  Start-WorkspaceWindow $Version
  Test-AdwProfile 'verify' $backup
 }catch{
  $reason=$_.Exception.Message
  Write-Warning "升级未完成 $reason"
  Stop-WorkspaceWindow
  foreach($rel in $changed){
    $targetPath=Resolve-AdwChild $Target $rel
    if($Before.ContainsKey($rel)){
      $priorFile=Resolve-AdwChild $Prior $rel
      if((Get-AdwHash $priorFile) -ne $Before[$rel]){throw '原版文件变更，保留备份。'}
      Copy-Item -LiteralPath $priorFile -Destination $targetPath -Force
    }elseif((Test-Path -LiteralPath $targetPath) -and (Get-AdwHash $targetPath) -eq $After[$rel]){
      Remove-Item -LiteralPath $targetPath -Force
    }
  }
  throw "更新失败，已恢复原程序文件。$reason"
 }
} catch {
 if($wasOpen -and !@(Get-WorkspaceProcess).Count -and (Get-Item -LiteralPath $Exe).VersionInfo.FileVersion -eq $Old){Start-WorkspaceWindow $Old}
 throw
}
if(!$wasOpen){Stop-WorkspaceWindow}
$canWrite=$record.PSPath -like '*HKEY_CURRENT_USER*' -or ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if($canWrite){
 Set-ItemProperty -LiteralPath $record.PSPath -Name DisplayVersion -Value $Version
 Set-ItemProperty -LiteralPath $record.PSPath -Name DisplayName -Value "$Product $Version"
}else{Write-Warning 'Windows 的全机卸载登记需要管理员权限，仅保留原登记。可从正式应用或程序属性查看真实版本。'}
Write-Output "已安装并校验 $($After.Count) 个文件。数据备份 $backup"
if($Rule.prune){. (Join-Path $PSScriptRoot 'Prune-Releases.ps1')}
