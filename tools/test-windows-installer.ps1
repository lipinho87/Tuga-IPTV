# Installs the published Windows version, updates it the way the app does and checks that the
# new version opens. Meant for GitHub's disposable machines: it edits the hosts file.
param([Parameter(Mandatory)][string]$OldSetup, [Parameter(Mandatory)][string]$NewSetup,
      [Parameter(Mandatory)][string]$Version, [Parameter(Mandatory)][string]$Screenshot)
$ErrorActionPreference = 'Stop'
if (-not $env:GITHUB_ACTIONS) { throw 'Este teste só corre no GitHub Actions.' }

# Keeps the test from registering a device on the real portal.
Add-Content "$env:SystemRoot\System32\drivers\etc\hosts" "`n127.0.0.1 tugaiptv-portal.tugaiptv.workers.dev"

function Get-App { Get-Process | Where-Object { $_.ProcessName -eq 'Tuga IPTV' } }
function Stop-App { Get-App | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep 2 }
function Get-AppPath {
  Get-ChildItem "$env:LOCALAPPDATA\Programs" -Recurse -Filter 'Tuga IPTV.exe' | Select-Object -First 1 -ExpandProperty FullName
}
function Test-Opens([string]$expected, [string]$picture) {
  Start-Process (Get-AppPath) '--remote-debugging-port=9333'
  node "$PSScriptRoot\test-windows-app.cjs" 9333 $expected $picture
  if ($LASTEXITCODE) { throw "A aplicação $expected não abriu como devia." }
  Stop-App
}

if ((Start-Process $OldSetup '/S' -Wait -PassThru).ExitCode) { throw 'A versão publicada não se instalou.' }
Stop-App
$old = (Get-Item (Get-AppPath)).VersionInfo.ProductVersion
Write-Host "Instalada a versão publicada: $old"

# The app starts the installer with --updated and closes; the installer opens the new version.
Start-Process $NewSetup '--updated'
$deadline = (Get-Date).AddSeconds(120)
while (-not (Get-App) -and (Get-Date) -lt $deadline) { Start-Sleep 1 }
if (-not (Get-App)) { throw 'O instalador não voltou a abrir a aplicação.' }
Write-Host 'O instalador voltou a abrir a aplicação.'
Start-Sleep 3
Stop-App
Test-Opens $Version $Screenshot
