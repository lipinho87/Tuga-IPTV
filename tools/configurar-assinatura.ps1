# Configura, uma unica vez, a chave que assina todas as versoes Android do TugaIPTV.
# Usa a chave antiga se a encontrar; caso contrario, cria uma nova. Nada e guardado no repositorio.
# (Sem acentos: o Windows PowerShell 5.1 le mal ficheiros UTF-8 sem BOM.)
param(
    [string]$Keystore = '',
    [string]$Repo = 'lipinho87/Tuga-IPTV'
)
$ErrorActionPreference = 'Stop'
$OldCert = '5A7F72D20107232C635D9ABDFDAB6FC329C517C65D32FC1484881906D3B04F53'
$UserHome = [Environment]::GetFolderPath('UserProfile')
$Folder = Join-Path $UserHome 'TugaIPTV-assinatura'
$Target = Join-Path $Folder 'tugaiptv.keystore'

function Find-Keytool {
    $found = Get-Command keytool -ErrorAction SilentlyContinue
    if ($found) { return $found.Source }
    $places = @()
    if ($env:JAVA_HOME) { $places += (Join-Path $env:JAVA_HOME 'bin/keytool.exe') }
    if ($env:ProgramFiles) { $places += (Join-Path $env:ProgramFiles 'Android/Android Studio/jbr/bin/keytool.exe') }
    foreach ($place in $places) { if (Test-Path $place) { return $place } }
    throw 'Nao encontrei o keytool. Instala o Android Studio ou o Java 17.'
}

function Get-Cert([string]$File, [string]$Alias) {
    $pem = & $script:Keytool -exportcert -rfc -keystore $File -alias $Alias -storepass:env TUGA_PASS
    if ($LASTEXITCODE -ne 0) { return '' }
    $text = ($pem | Out-String) -replace '(?s)^.*?-----BEGIN CERTIFICATE-----', '' -replace '(?s)-----END CERTIFICATE-----.*$', ''
    $sha = [Security.Cryptography.SHA256]::Create()
    $hash = $sha.ComputeHash([Convert]::FromBase64String(($text -replace '\s', '')))
    return ([BitConverter]::ToString($hash) -replace '-', '')
}

function Set-RepoValue([string]$Kind, [string]$Name, [string]$Value) {
    $Value | & gh $Kind set $Name --repo $Repo
    if ($LASTEXITCODE -ne 0) { throw "Nao foi possivel guardar $Name no GitHub." }
}

if (-not (Get-Command gh -ErrorAction SilentlyContinue)) {
    throw 'Falta o GitHub CLI. Executa: winget install GitHub.cli ; abre outra janela e executa: gh auth login'
}
$Keytool = Find-Keytool
$existing = & gh variable list --repo $Repo
if ($LASTEXITCODE -ne 0) { throw 'Sem acesso ao repositorio. Executa: gh auth login' }
if (($existing | Out-String) -match 'TUGA_CERT_SHA256') {
    Write-Host 'A chave ja esta configurada no GitHub. Nada foi alterado.'
    return
}

$password = ''
$alias = ''
if (Test-Path $Target) {
    # Uma execucao anterior parou a meio: continua com a mesma chave.
    $saved = Get-Content (Join-Path $Folder 'dados.txt')
    $alias = $saved[0]
    $password = $saved[1]
    $env:TUGA_PASS = $password
} else {
    $env:TUGA_PASS = 'android'
    $default = Join-Path $UserHome '.android/debug.keystore'
    foreach ($file in @($Keystore, $default)) {
        if ($file -and (Test-Path $file) -and (Get-Cert $file 'androiddebugkey') -eq $OldCert) {
            Write-Host "Encontrei a chave antiga: $file"
            New-Item -ItemType Directory -Force $Folder | Out-Null
            Set-Content (Join-Path $Folder 'dados.txt') @('androiddebugkey', 'android')
            Copy-Item $file $Target
            $alias = 'androiddebugkey'
            $password = 'android'
            break
        }
    }
    if (-not $alias) {
        Write-Host 'Nao encontrei a chave antiga (podes indicar outro ficheiro com -Keystore CAMINHO).'
        Write-Host 'Com uma chave nova, quem ja tem a app tera de a desinstalar e instalar uma vez.'
        if ((Read-Host 'Criar uma chave nova e definitiva? Escreve SIM') -ne 'SIM') { return }
        $bytes = New-Object byte[] 24
        $random = [Security.Cryptography.RandomNumberGenerator]::Create()
        $random.GetBytes($bytes)
        $password = [BitConverter]::ToString($bytes) -replace '-', ''
        $alias = 'tugaiptv'
        $env:TUGA_PASS = $password
        New-Item -ItemType Directory -Force $Folder | Out-Null
        Set-Content (Join-Path $Folder 'dados.txt') @($alias, $password)
        & $Keytool -genkeypair -keystore $Target -storetype PKCS12 -alias $alias -keyalg RSA -keysize 4096 -validity 18250 -dname 'CN=TugaIPTV' -storepass:env TUGA_PASS
        if ($LASTEXITCODE -ne 0) { throw 'Nao foi possivel criar a chave.' }
    }
}

$cert = Get-Cert $Target $alias
if (-not $cert) { throw "Nao foi possivel ler a chave em $Target" }
Set-RepoValue secret TUGA_KEYSTORE_BASE64 ([Convert]::ToBase64String([IO.File]::ReadAllBytes($Target)))
Set-RepoValue secret TUGA_KEYSTORE_PASSWORD $password
Set-RepoValue secret TUGA_KEY_ALIAS $alias
Set-RepoValue variable TUGA_CERT_SHA256 $cert
Remove-Item Env:TUGA_PASS

Write-Host ''
Write-Host 'Pronto. O GitHub passa a assinar todas as versoes com esta chave.'
Write-Host "SHA-256: $cert"
Write-Host "IMPORTANTE: guarda uma copia da pasta $Folder numa pen ou gestor de palavras-passe."
Write-Host 'Nao a envies a ninguem nem a ponhas no GitHub.'
