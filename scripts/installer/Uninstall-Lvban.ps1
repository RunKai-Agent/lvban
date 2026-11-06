$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms
$installDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$startMenuDir = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\律伴'
$desktopLink = Join-Path ([Environment]::GetFolderPath('Desktop')) '律伴.lnk'
$registryPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Lvban'

if (Get-Process -Name Lvban -ErrorAction SilentlyContinue) {
  [System.Windows.Forms.MessageBox]::Show('请先退出律伴，再从“已安装的应用”中卸载。', '请先退出律伴', 'OK', 'Information') | Out-Null
  exit 1
}

Remove-Item -LiteralPath $desktopLink -Force
Remove-Item -LiteralPath $startMenuDir -Recurse -Force
Remove-Item -LiteralPath $registryPath -Recurse -Force
[System.Windows.Forms.MessageBox]::Show('律伴已卸载。案件和设置数据仍保存在当前 Windows 用户的数据目录中。', '卸载完成', 'OK', 'Information') | Out-Null
$escapedInstallDir = $installDir.Replace('"', '""')
$cleanup = 'Start-Sleep -Seconds 2; Remove-Item -LiteralPath "{0}" -Recurse -Force' -f $escapedInstallDir
Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', $cleanup) -WindowStyle Hidden
