# Called by Apply-LocalRelease.ps1 only after program and data checks.
if(!$Delivery -or !$Version -or !$Payload -or $MyInvocation.InvocationName -ne '.'){throw '请通过正式工作台升级流程执行清理。'}
$Previous=@(Get-ChildItem -LiteralPath $Delivery -Directory -Force | Where-Object { $_.Name -match '^\d+\.\d+\.\d+$' -and [version]$_.Name -lt [version]$Version } | Sort-Object { [version]$_.Name } -Descending)
$jobs=New-Object 'System.Collections.Generic.List[object]'
function Register-OldWorkspaceOutput([string]$Base,[string]$Candidate,[bool]$Directory){
  $dir=Get-CanonicalAdwPath $Base
  $path=Get-CanonicalAdwPath $Candidate
  if([IO.Path]::GetDirectoryName($path) -ne $dir -or $path -eq $Dist -or $path -eq $Target){throw '清理范围不正确。'}
  $files=@()
  if($Directory){
    $todo=New-Object 'System.Collections.Generic.Stack[string]'
    $todo.Push($path)
    $total=[long]0
    while($todo.Count -gt 0){
      foreach($f in Get-ChildItem -LiteralPath ($todo.Pop()) -Force){
        if(($f.Attributes -band [IO.FileAttributes]::ReparsePoint) -or !$f.FullName.StartsWith($path+'\',[StringComparison]::OrdinalIgnoreCase)){throw "遇到链接或越界文件 $path"}
        if($f.Name -match '^(?:\.git|\.svn|\.codegraph|\.obsidian|workspace\.sqlite.*|07 任务记录|06 个人记忆|\.env.*)$'){throw "包含非发行资料，跳过 $path"}
        if($f.PSIsContainer){$todo.Push($f.FullName)}else{$total+=$f.Length}
      }
    }
  }else{
    $total=[long](Get-Item -LiteralPath $path).Length
  }
  $jobs.Add([pscustomobject]@{Path=$path;Base=$dir;Folder=$Directory;Bytes=$total})
}
if($Previous.Count){
  $keep=$Previous[0].Name
  $keeper=Resolve-AdwChild $Delivery ($keep+'\AI-Development-Workspace-Open-Setup-'+$keep+'.exe')
  Test-AdwChecksum $keeper
  if((Get-Item -LiteralPath $keeper).VersionInfo.ProductVersion -ne $keep){throw '上个安装包版本不正确，保留全部文件。'}
  Write-Output "保留上一版安装包及校验值 $keeper"
  foreach($ver in $Previous){
    $dir=Resolve-AdwChild $Delivery $ver.Name
    if($dir -ne $ver.FullName){throw '旧版本目录不一致。'}
    $children=@(Get-ChildItem -LiteralPath $dir -Force)
    $allowedFiles=@('00 先看这里.md','工作台功能清单.xlsx','P2.1-从需求到验收.md','P2.2-协作与本机工具.md','客户端重连与记忆.md','操作手册.html','工作台与客户端.md','记忆与图谱.md','交付边界.md','能力中心与换机.md','使用手册.md','研发资产使用指南.md','桌面对话快速上手.md','资源接入规范.md','工作台快速预览.html','builder-debug.yml','builder-effective-config.yaml','latest.yml','AI 收录与团队使用.md','P2.md','GitHub发布与升级.md')
    $escaped=[regex]::Escape($ver.Name)
    $unknown=@($children | Where-Object {
      if($_.PSIsContainer){$_.Name -notin @('操作图','授权','协作单模板','资料模板','design','GitHub','win-unpacked')}
      else{$_.Name -notin $allowedFiles -and $_.Name -notmatch "^AI-Development-Workspace-Open-(Setup-$escaped\.exe(\.blockmap|\.sha256)?|$escaped-(source|Windows-x64)\.zip(\.sha256)?)$"}
    })
    if($unknown.Count){Write-Warning "旧版本目录发现额外文件，留待核对 $dir";continue}
    if($ver.Name -eq $keep){
      foreach($item in $children){
        if($item.FullName -ne $keeper -and $item.FullName -ne ($keeper+'.sha256')){
           Register-OldWorkspaceOutput $dir $item.FullName $item.PSIsContainer
        }
      }
    }else{
      $candidate=Resolve-AdwChild $dir ('AI-Development-Workspace-Open-Setup-'+$ver.Name+'.exe')
      if(!(Test-Path -LiteralPath $candidate -PathType Leaf)){Write-Warning "无法确认版本 $dir";continue}
      Test-AdwChecksum $candidate
      Register-OldWorkspaceOutput $Delivery $dir $true
    }
  }
}
$verification=Resolve-AdwChild $Root 'verification'
if(Test-Path -LiteralPath $verification){
 foreach($st in Get-ChildItem -LiteralPath $verification -Directory -Force -Filter 'public-build-*'){
  if($st.Name -notmatch '^public-build-[A-Za-z\d_-]{6}$'){continue}
  $stage=Resolve-AdwChild $verification $st.Name
  $metaPath=Resolve-AdwChild $stage 'workspace\package.json'
  if(!(Test-Path -LiteralPath $metaPath)){continue}
  $pkg=Get-Content -LiteralPath $metaPath -Raw -Encoding UTF8|ConvertFrom-Json
  if($pkg.name -ne 'ai-development-workspace-community' -or $pkg.version -notmatch '^\d+\.\d+\.\d+$' -or [version]$pkg.version -ge [version]$Version){continue}
  if(@(Get-ChildItem -LiteralPath $stage -Force|Where-Object {$_.Name -notin @('workspace','release')}).Count){continue}
  Register-OldWorkspaceOutput $verification $stage $true
 }
}
$sum=[long]0
foreach($j in $jobs){$sum+=$j.Bytes;Write-Output ("{0:N1} MiB  {1}" -f ($j.Bytes/1MB),$j.Path)}
Write-Output "已核对旧版输出 $($jobs.Count) 项，共 $sum 字节。"
if($Mode -eq 'Plan'){return}
if($Mode -notin @('Cleanup','Install','PostShare')){throw '未进入更新后的清理阶段。'}
if((Get-Item -LiteralPath $Exe).VersionInfo.FileVersion -ne $Version){throw '当前运行的版本与清理目标不符。'}
$freeBefore=(Get-PSDrive -Name ([IO.Path]::GetPathRoot($Delivery)[0])).Free
$removed=[long]0
foreach($j in $jobs){
  $path=Get-CanonicalAdwPath $j.Path
  if($path -ne $j.Path -or [IO.Path]::GetDirectoryName($path) -ne $j.Base -or
     !($path.StartsWith($Delivery+'\',[StringComparison]::OrdinalIgnoreCase) -or $path.StartsWith($verification+'\public-build-',[StringComparison]::OrdinalIgnoreCase)) -or
     $path -eq $Dist -or $path.StartsWith($Dist+'\',[StringComparison]::OrdinalIgnoreCase)){throw '旧版本目录已变化，停止清理。'}
  if($j.Folder){Remove-Item -LiteralPath $path -Recurse -Force -ErrorAction Stop}
  else{Remove-Item -LiteralPath $path -Force -ErrorAction Stop}
  if(Test-Path -LiteralPath $path){throw "清理后仍然存在 $path"}
  $removed+=$j.Bytes
}
$freeAfter=(Get-PSDrive -Name ([IO.Path]::GetPathRoot($Delivery)[0])).Free
if($Previous.Count){Test-AdwChecksum $keeper}
Write-Output ("旧发行文件已移除，共 {0} 字节。清理期间卷可用空间变化 {1} 字节。" -f $removed,($freeAfter-$freeBefore))
