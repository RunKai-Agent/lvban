$ErrorActionPreference = 'Stop'
$installDir = Join-Path $env:LOCALAPPDATA 'Programs\Lvban'
$startMenuDir = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\律伴'
$desktopLink = Join-Path ([Environment]::GetFolderPath('Desktop')) '律伴.lnk'
$archive = Join-Path $PSScriptRoot 'Lvban.zip'
$uninstaller = Join-Path $PSScriptRoot 'Uninstall-Lvban.ps1'
$registryPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Lvban'

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.IO.Compression.FileSystem

if (-not (Test-Path -LiteralPath $archive)) {
  [System.Windows.Forms.MessageBox]::Show('安装文件不完整，请重新下载“律伴安装程序”。', '律伴安装失败', 'OK', 'Error') | Out-Null
  exit 1
}

$running = Get-Process -Name Lvban -ErrorAction SilentlyContinue
if ($running) {
  [System.Windows.Forms.MessageBox]::Show('请先退出正在运行的律伴，再重新运行安装程序。', '请先退出律伴', 'OK', 'Information') | Out-Null
  exit 1
}

$tempInstall = Join-Path $env:LOCALAPPDATA ('Lvban-Install-' + [Guid]::NewGuid().ToString('N'))
try {
  [System.IO.Compression.ZipFile]::ExtractToDirectory($archive, $tempInstall)
  if (-not (Test-Path -LiteralPath (Join-Path $tempInstall 'Lvban.exe'))) {
    throw '安装包中缺少律伴程序文件。'
  }
  $packageJson = [System.IO.File]::ReadAllText((Join-Path $tempInstall 'resources\app\package.json'), [System.Text.Encoding]::UTF8)
  $appPackage = $packageJson | ConvertFrom-Json
  New-Item -ItemType Directory -Path (Split-Path -Parent $installDir) -Force | Out-Null
  if (Test-Path -LiteralPath $installDir) {
    Remove-Item -LiteralPath $installDir -Recurse -Force
  }
  Move-Item -LiteralPath $tempInstall -Destination $installDir
  Copy-Item -LiteralPath $uninstaller -Destination (Join-Path $installDir 'Uninstall-Lvban.ps1') -Force

  New-Item -ItemType Directory -Path $startMenuDir -Force | Out-Null
  $shell = New-Object -ComObject WScript.Shell
  foreach ($linkPath in @((Join-Path $startMenuDir '律伴.lnk'), $desktopLink)) {
    $shortcut = $shell.CreateShortcut($linkPath)
    $shortcut.TargetPath = Join-Path $installDir 'Lvban.exe'
    $shortcut.WorkingDirectory = $installDir
    $shortcut.IconLocation = (Join-Path $installDir 'lvban.ico') + ',0'
    $shortcut.Description = '律伴 · 律师桌面工作台'
    $shortcut.Save()
  }

  New-Item -Path $registryPath -Force | Out-Null
  Set-ItemProperty -Path $registryPath -Name DisplayName -Value '律伴'
  Set-ItemProperty -Path $registryPath -Name DisplayVersion -Value $appPackage.version
  Set-ItemProperty -Path $registryPath -Name Publisher -Value '律伴'
  Set-ItemProperty -Path $registryPath -Name InstallLocation -Value $installDir
  Set-ItemProperty -Path $registryPath -Name DisplayIcon -Value (Join-Path $installDir 'Lvban.exe')
  Set-ItemProperty -Path $registryPath -Name UninstallString -Value ('"{0}" -NoProfile -ExecutionPolicy Bypass -File "{1}"' -f "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe", (Join-Path $installDir 'Uninstall-Lvban.ps1'))
  New-ItemProperty -Path $registryPath -Name NoModify -Value 1 -PropertyType DWord -Force | Out-Null
  New-ItemProperty -Path $registryPath -Name NoRepair -Value 1 -PropertyType DWord -Force | Out-Null

  $answer = [System.Windows.Forms.MessageBox]::Show('律伴已安装。现在打开律伴吗？', '安装完成', 'YesNo', 'Information')
  if ($answer -eq [System.Windows.Forms.DialogResult]::Yes) {
    Start-Process -FilePath (Join-Path $installDir 'Lvban.exe')
  }
} catch {
  [System.Windows.Forms.MessageBox]::Show(('安装失败：' + $_.Exception.Message), '律伴安装失败', 'OK', 'Error') | Out-Null
  exit 1
} finally {
  if (Test-Path -LiteralPath $tempInstall) {
    Remove-Item -LiteralPath $tempInstall -Recurse -Force -ErrorAction SilentlyContinue
  }
}
