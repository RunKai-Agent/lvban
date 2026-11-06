param([string]$PackageName = 'Lvban-win32-x64-staging')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$release = Join-Path $root 'release'
$source = Join-Path $release $PackageName
$installerDir = Join-Path $PSScriptRoot 'installer'
$packageJson = [System.IO.File]::ReadAllText((Join-Path $root 'package.json'), [System.Text.Encoding]::UTF8) | ConvertFrom-Json
$version = $packageJson.version
$work = Join-Path $release ('installer-work-' + $version)
$archive = Join-Path $work 'Lvban.zip'
$sedPath = Join-Path $work 'Lvban-Setup.sed'
$output = Join-Path $release "Lvban-Setup-$version.exe"
$iexpress = Join-Path $env:WINDIR 'System32\iexpress.exe'

$env:LVBAN_PACKAGE_NAME = $PackageName
foreach ($targetPath in @($source, $work, $output)) {
  if (-not [IO.Path]::GetFullPath($targetPath).StartsWith([IO.Path]::GetFullPath($release) + '\')) { throw 'Installer path outside release directory.' }
}
Push-Location $root
try { node scripts/package.cjs } finally { Pop-Location }
if (-not (Test-Path -LiteralPath $iexpress)) { throw 'Windows IExpress is unavailable; cannot build the self-contained installer.' }
if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force }
New-Item -ItemType Directory -Path $work -Force | Out-Null

Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($source, $archive, [System.IO.Compression.CompressionLevel]::Optimal, $false)

$sed = @"
[Version]
Class=IEXPRESS
SEDVersion=3
[Options]
PackagePurpose=InstallApp
ShowInstallProgramWindow=1
HideExtractAnimation=1
UseLongFileName=1
InsideCompressed=0
CAB_FixedSize=0
CAB_ResvCodeSigning=0
RebootMode=N
InstallPrompt=%InstallPrompt%
DisplayLicense=%DisplayLicense%
FinishMessage=%FinishMessage%
TargetName=%TargetName%
FriendlyName=%FriendlyName%
AppLaunched=%AppLaunched%
PostInstallCmd=%PostInstallCmd%
AdminQuietInstCmd=%AdminQuietInstCmd%
UserQuietInstCmd=%UserQuietInstCmd%
SourceFiles=SourceFiles
[Strings]
InstallPrompt=
DisplayLicense=
FinishMessage=
TargetName=$output
FriendlyName=Lvban Setup
AppLaunched=`"`%SystemRoot`%\System32\WindowsPowerShell\v1.0\powershell.exe`" -NoProfile -ExecutionPolicy Bypass -File Install-Lvban.ps1
PostInstallCmd=<None>
AdminQuietInstCmd=
UserQuietInstCmd=
FILE0=`"Lvban.zip`"
FILE1=`"Install-Lvban.ps1`"
FILE2=`"Uninstall-Lvban.ps1`"
[SourceFiles]
SourceFiles0=$work
SourceFiles1=$installerDir
[SourceFiles0]
%FILE0%=
[SourceFiles1]
%FILE1%=
%FILE2%=
"@
Set-Content -LiteralPath $sedPath -Value $sed -Encoding Ascii
if (Test-Path -LiteralPath $output) { Remove-Item -LiteralPath $output -Force }
$iexpressProcess = Start-Process -FilePath $iexpress -ArgumentList @('/N', $sedPath) -WindowStyle Hidden -Wait -PassThru
if ($iexpressProcess.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $output)) { throw "IExpress failed to create the installer (exit $($iexpressProcess.ExitCode))." }
$size = [math]::Round((Get-Item -LiteralPath $output).Length / 1MB, 1)
Write-Output "Created $output ($size MB)"
Remove-Item -LiteralPath $work -Recurse -Force
