# 猫咪桌宠 一行安装（Windows，在 PowerShell 里执行）：irm https://cat-desktop-pet.vercel.app/install.ps1 | iex
$ErrorActionPreference = 'Stop'
$Base = 'https://cat-desktop-pet.vercel.app'
$Dir = Join-Path $HOME 'cat-pet'
if (-not (Get-Command node -ErrorAction SilentlyContinue) -or -not (Get-Command npm -ErrorAction SilentlyContinue)) {
  Write-Host "`n还没有装 Node.js。请先到 https://nodejs.org 下载安装 LTS 版，装完重新打开 PowerShell，再执行一次这行命令。" -ForegroundColor Yellow
  return
}
Write-Host "`n1/3 下载猫咪桌宠……"
$info = Invoke-RestMethod "$Base/version.json"
$tmp = Join-Path ([IO.Path]::GetTempPath()) ("cat-pet-" + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tmp | Out-Null
Invoke-WebRequest "$Base/$($info.zip)" -OutFile (Join-Path $tmp 'cat-pet.zip')
Expand-Archive (Join-Path $tmp 'cat-pet.zip') -DestinationPath $tmp -Force
New-Item -ItemType Directory -Path $Dir -Force | Out-Null
Copy-Item (Join-Path $tmp 'cat-pet\*') $Dir -Recurse -Force
Remove-Item $tmp -Recurse -Force
Write-Host "`n2/3 安装运行环境（第一次要一两分钟）……"
Push-Location $Dir
npm install --no-audit --no-fund --loglevel=error
Pop-Location
Write-Host "`n3/3 创建桌面快捷方式……"
$exe = Join-Path $Dir 'node_modules\electron\dist\electron.exe'
$lnk = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) '猫咪桌宠.lnk'))
$lnk.TargetPath = $exe; $lnk.Arguments = '"' + $Dir + '"'; $lnk.WorkingDirectory = $Dir; $lnk.Save()
Start-Process $exe -ArgumentList ('"' + $Dir + '"') -WorkingDirectory $Dir
Write-Host "`n装好了，猫已经出来了。桌面上多了一个「猫咪桌宠」，以后双击它就能打开。"
Write-Host "有新版本时它会自己问你要不要更新；退出：右键猫 → 退出。"
