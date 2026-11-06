$ErrorActionPreference = 'Stop'
$projectDir = Split-Path -Parent $PSScriptRoot
$applicationPath = Join-Path $projectDir 'release\Lvban-win32-x64\Lvban.exe'
if (-not (Test-Path -LiteralPath $applicationPath)) { throw 'Application is not packaged yet.' }
$desktopPath = [Environment]::GetFolderPath('Desktop')
$shortcutPath = Join-Path $desktopPath '律伴.lnk'
if (Test-Path -LiteralPath $shortcutPath) { Write-Output 'Existing desktop shortcut preserved.'; exit 0 }
$shellObject = New-Object -ComObject WScript.Shell
$shortcut = $shellObject.CreateShortcut($shortcutPath)
$shortcut.TargetPath = $applicationPath
$shortcut.WorkingDirectory = Split-Path -Parent $applicationPath
$shortcut.IconLocation = Join-Path (Split-Path -Parent $applicationPath) 'lvban.ico'
$shortcut.Description = '律伴 - 律师工作台'
$shortcut.Save()
Write-Output $shortcutPath
