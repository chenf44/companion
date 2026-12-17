# 猫咪桌宠 一行安装（Windows，在 PowerShell 里执行）：irm https://cat-desktop-pet.vercel.app/install.ps1 | iex
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}
$Base = 'https://cat-desktop-pet.vercel.app'
$NodeDist = 'https://nodejs.org/dist/latest-v24.x'
$Dir = Join-Path $HOME 'cat-pet'
$NodeDir = Join-Path $Dir '.node'
# “猫咪桌宠”四个字用编码写：就算下载时文字编码出了岔子，桌面图标的名字也不会乱
$PetName = -join ([char[]](0x732B, 0x54AA, 0x684C, 0x5BA0))
function Test-CatNode { [bool](Get-Command node -ErrorAction SilentlyContinue) -and [bool](Get-Command npm.cmd -ErrorAction SilentlyContinue) }

# 电脑上没有 Node.js：用桌宠文件夹里自带的那份；还没有就从 nodejs.org 下载官方版放进去（不需要管理员权限，不改动系统）
if (-not (Test-CatNode) -and (Test-Path (Join-Path $NodeDir 'node.exe'))) { $env:Path = "$NodeDir;$env:Path" }
if (-not (Test-CatNode)) {
  Write-Host "`n电脑上没有 Node.js，下载一份放在桌宠自己的文件夹里（不需要管理员权限，不影响别的程序，要一两分钟）……"
  $why = ''
  $tmpNode = $null
  try {
    $arch = ''
    if ($env:PROCESSOR_ARCHITECTURE -eq 'AMD64') { $arch = 'x64' }
    if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { $arch = 'arm64' }
    if (-not $arch) { throw '这台电脑的系统类型没法自动准备 Node.js。' }
    $sums = (Invoke-WebRequest "$NodeDist/SHASUMS256.txt" -UseBasicParsing).Content
    if ($sums -is [byte[]]) { $sums = [Text.Encoding]::ASCII.GetString($sums) }
    $line = ($sums -split "`n") | Where-Object { $_ -match "^[0-9a-fA-F]{64}\s+node-v[0-9.]+-win-$arch\.zip\s*$" } | Select-Object -First 1
    if (-not $line) { throw '在 nodejs.org 上没找到适合这台电脑的 Node.js。' }
    $parts = $line.Trim() -split '\s+'
    $want = $parts[0]
    $file = $parts[1]
    $tmpNode = Join-Path ([IO.Path]::GetTempPath()) ("cat-pet-node-" + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $tmpNode | Out-Null
    $nodeZip = Join-Path $tmpNode 'node.zip'
    Invoke-WebRequest "$NodeDist/$file" -OutFile $nodeZip -UseBasicParsing
    $got = (Get-FileHash $nodeZip -Algorithm SHA256).Hash
    if ($got.ToLower() -ne $want.ToLower()) { throw '下载到的 Node.js 和官方公布的校验值对不上，已停止。' }
    Expand-Archive $nodeZip -DestinationPath $tmpNode -Force
    $inner = Get-ChildItem $tmpNode -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'node.exe') } | Select-Object -First 1
    if (-not $inner) { throw '下载到的 Node.js 里没有 node.exe。' }
    if (Test-Path $NodeDir) { Remove-Item $NodeDir -Recurse -Force }
    New-Item -ItemType Directory -Path $NodeDir -Force | Out-Null
    Copy-Item (Join-Path $inner.FullName '*') $NodeDir -Recurse -Force
    $env:Path = "$NodeDir;$env:Path"
    if (-not (Test-CatNode)) { throw '自动准备的 Node.js 用不了。' }
  } catch {
    $why = $_.Exception.Message
  } finally {
    if ($tmpNode -and (Test-Path $tmpNode)) { Remove-Item $tmpNode -Recurse -Force -ErrorAction SilentlyContinue }
  }
  if ($why) {
    Write-Host "`n没能自动准备 Node.js：$why" -ForegroundColor Yellow
    Write-Host "请到 https://nodejs.org 下载安装 LTS 版，装完重新打开 PowerShell，再执行一次这行命令。" -ForegroundColor Yellow
    return
  }
  Write-Host ("已准备好 Node.js " + (node -v) + "。")
}

Write-Host "`n1/3 下载猫咪桌宠……"
$info = Invoke-RestMethod "$Base/version.json"
$tmp = Join-Path ([IO.Path]::GetTempPath()) ("cat-pet-" + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tmp | Out-Null
Invoke-WebRequest "$Base/$($info.zip)" -OutFile (Join-Path $tmp 'cat-pet.zip') -UseBasicParsing
Expand-Archive (Join-Path $tmp 'cat-pet.zip') -DestinationPath $tmp -Force
New-Item -ItemType Directory -Path $Dir -Force | Out-Null
Copy-Item (Join-Path $tmp 'cat-pet\*') $Dir -Recurse -Force
Remove-Item $tmp -Recurse -Force
Write-Host "`n2/3 安装运行环境（第一次要一两分钟）……"
Push-Location $Dir
# 明确用 npm.cmd：不少电脑默认不允许运行 npm.ps1 这类脚本文件
# --include=dev：Electron 登记在 devDependencies 里，有些电脑设了 NODE_ENV=production 或 omit=dev，不加这个参数 npm 会把它整个跳过
& npm.cmd install --include=dev --no-audit --no-fund --loglevel=error
$npmExit = $LASTEXITCODE
Pop-Location
if ($npmExit -ne 0) {
  Write-Host "`n安装运行环境没成功（npm 退出码 $npmExit）。检查网络后再执行一次这行命令。" -ForegroundColor Yellow
  return
}
$exe = Join-Path $Dir 'node_modules\electron\dist\electron.exe'
# npm 12 起默认不再执行依赖包自带的安装脚本，而 Electron 的程序本体正是靠它自己的安装脚本下载的：这里直接运行那个脚本
$electronInstall = Join-Path $Dir 'node_modules\electron\install.js'
if (-not (Test-Path $exe) -and (Test-Path $electronInstall)) {
  Write-Host "下载 Electron 程序本体（约 100 MB）……"
  foreach ($n in 1, 2, 3) {
    & node $electronInstall
    if (Test-Path $exe) { break }
    if ($n -lt 3) { Write-Host "  没下载下来，再试一次（第 $($n + 1) 次）……"; Start-Sleep -Seconds 3 }
  }
}
if (-not (Test-Path $exe)) {
  Write-Host "`n没装完整：缺少 Electron 程序本体。多半是网络中断，请再执行一次这行命令；还是不行的话，把上面的全部输出发给给你这行命令的人。" -ForegroundColor Yellow
  return
}
Write-Host "`n3/3 创建桌面快捷方式……"
$lnk = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) ($PetName + '.lnk')))
$lnk.TargetPath = $exe; $lnk.Arguments = '"' + $Dir + '"'; $lnk.WorkingDirectory = $Dir; $lnk.Save()
Start-Process $exe -ArgumentList ('"' + $Dir + '"') -WorkingDirectory $Dir
Write-Host "`n装好了，猫已经出来了。桌面上多了一个「猫咪桌宠」，以后双击它就能打开。"
Write-Host "有新版本时它会自己问你要不要更新；退出：右键猫 → 退出。"
