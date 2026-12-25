<#
.SYNOPSIS
    One-click Windows setup script for official open-source Navidrome as a local private Hi-Fi lossless server.

.DESCRIPTION
    Downloads the latest official Windows amd64 release of Navidrome from GitHub
    (https://github.com/navidrome/navidrome), verifies its SHA256 checksum against the
    official checksums file, extracts navidrome.exe, generates a lossless-friendly
    navidrome.toml (TranscodingCacheSize = "0"), and creates start-navidrome.cmd and
    stop-navidrome.cmd helper scripts.

    Compatible with Windows PowerShell 5.1 and PowerShell 7+.

.PARAMETER InstallDir
    Directory where Navidrome binary, config, data folder, and helper scripts will be installed.
    Default: 'D:\软件\Navidrome'

.PARAMETER MusicFolder
    Root directory of your legal local lossless music library (FLAC / WAV / ALAC / DSD, etc.).
    Default: 'D:\Music'

.PARAMETER Port
    TCP port for Navidrome HTTP / Subsonic API. Default: 4533.

.PARAMETER BindAddress
    IP address Navidrome binds to. Default: '127.0.0.1' (localhost only; change to '0.0.0.0' for LAN).

.PARAMETER Proxy
    Optional proxy URL passed to curl.exe (e.g. 'socks5h://127.0.0.1:7890' or 'http://127.0.0.1:7890').

.PARAMETER DryRun
    Validate parameters and preview planned actions and navidrome.toml without downloading or writing files.

.PARAMETER Force
    Overwrite an existing navidrome.toml if present.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [ValidateNotNullOrEmpty()]
    [string]$InstallDir = 'D:\软件\Navidrome',

    [Parameter(Mandatory = $false)]
    [ValidateNotNullOrEmpty()]
    [string]$MusicFolder = 'D:\Music',

    [Parameter(Mandatory = $false)]
    [ValidateRange(1, 65535)]
    [int]$Port = 4533,

    [Parameter(Mandatory = $false)]
    [ValidateNotNullOrEmpty()]
    [string]$BindAddress = '127.0.0.1',

    [Parameter(Mandatory = $false)]
    [string]$Proxy = '',

    [Parameter(Mandatory = $false)]
    [switch]$DryRun,

    [Parameter(Mandatory = $false)]
    [switch]$Force
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$ReleaseApiUrl = 'https://api.github.com/repos/navidrome/navidrome/releases/latest'
$AllowedDownloadPrefix = 'https://github.com/navidrome/navidrome/releases/download/'

function ConvertTo-TomlString {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Value
    )
    $escaped = $Value.Replace('\', '\\').Replace('"', '\"')
    return '"' + $escaped + '"'
}

function Write-Utf8NoBomFile {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Path,
        [Parameter(Mandatory = $true)]
        [string]$Content
    )
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($Path, $Content, $utf8NoBom)
}

function Write-AsciiFile {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Path,
        [Parameter(Mandatory = $true)]
        [string]$Content
    )
    [System.IO.File]::WriteAllText($Path, $Content, [System.Text.Encoding]::ASCII)
}

function Invoke-HttpDownload {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Uri,
        [Parameter(Mandatory = $true)]
        [string]$OutFile,
        [Parameter(Mandatory = $false)]
        [string]$ProxyUrl = '',
        [Parameter(Mandatory = $false)]
        [switch]$AcceptGitHubJson
    )

    $curlCmd = Get-Command 'curl.exe' -ErrorAction SilentlyContinue
    if ($null -ne $curlCmd) {
        $argList = New-Object System.Collections.Generic.List[string]
        $argList.Add('--fail')
        $argList.Add('--silent')
        $argList.Add('--show-error')
        $argList.Add('--location')
        $argList.Add('--connect-timeout')
        $argList.Add('20')
        $argList.Add('--retry')
        $argList.Add('2')
        $argList.Add('-H')
        $argList.Add('User-Agent: ypm-plugin-netease-hifi-setup')
        if ($AcceptGitHubJson) {
            $argList.Add('-H')
            $argList.Add('Accept: application/vnd.github+json')
        }
        if (-not [string]::IsNullOrWhiteSpace($ProxyUrl)) {
            $argList.Add('--proxy')
            $argList.Add($ProxyUrl)
        }
        $argList.Add('-o')
        $argList.Add($OutFile)
        $argList.Add($Uri)

        $argArray = $argList.ToArray()
        & $curlCmd.Source @argArray
        if ($LASTEXITCODE -ne 0) {
            throw "curl.exe failed with exit code $LASTEXITCODE while fetching $Uri"
        }
        return
    }

    if (-not [string]::IsNullOrWhiteSpace($ProxyUrl)) {
        if ($ProxyUrl -match '^(?i)socks') {
            throw 'SOCKS proxy requires curl.exe (built into Windows 10/11), which was not found in PATH.'
        }
    }

    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $headers = @{ 'User-Agent' = 'ypm-plugin-netease-hifi-setup' }
    if ($AcceptGitHubJson) {
        $headers['Accept'] = 'application/vnd.github+json'
    }

    $iwrParams = @{
        Uri             = $Uri
        OutFile         = $OutFile
        Headers         = $headers
        UseBasicParsing = $true
    }
    if (-not [string]::IsNullOrWhiteSpace($ProxyUrl)) {
        $iwrParams['Proxy'] = $ProxyUrl
    }
    Invoke-WebRequest @iwrParams
}

function Build-NavidromeToml {
    param(
        [Parameter(Mandatory = $true)][string]$MusicPath,
        [Parameter(Mandatory = $true)][string]$DataPath,
        [Parameter(Mandatory = $true)][string]$Address,
        [Parameter(Mandatory = $true)][int]$ListenPort
    )

    $lines = @(
        '# Navidrome local private Hi-Fi server configuration'
        '# Generated by ypm-plugin-netease-hifi (scripts/setup-navidrome.ps1)'
        '# Official docs: https://www.navidrome.org/docs/usage/configuration-options/'
        ''
        ('MusicFolder = ' + (ConvertTo-TomlString -Value $MusicPath))
        ('DataFolder = ' + (ConvertTo-TomlString -Value $DataPath))
        ('Address = ' + (ConvertTo-TomlString -Value $Address))
        ('Port = ' + $ListenPort)
        'LogLevel = "info"'
        ''
        '# Lossless raw streaming friendly: disable transcode disk cache'
        'TranscodingCacheSize = "0"'
        'EnableTranscodingConfig = false'
        ''
        '[Scanner]'
        'Schedule = "@every 1h"'
        ''
    )
    return ($lines -join "`r`n")
}

function Build-StartCmd {
    param(
        [Parameter(Mandatory = $true)][string]$ServerUrl
    )

    $lines = @(
        '@echo off'
        'setlocal'
        'set "ND_DIR=%~dp0"'
        'set "ND_EXE=%ND_DIR%navidrome.exe"'
        'set "ND_CFG=%ND_DIR%navidrome.toml"'
        ''
        'if not exist "%ND_EXE%" ('
        '    echo [ERROR] navidrome.exe not found in "%ND_DIR%"'
        '    exit /b 1'
        ')'
        'if not exist "%ND_CFG%" ('
        '    echo [ERROR] navidrome.toml not found in "%ND_DIR%"'
        '    exit /b 1'
        ')'
        ''
        'tasklist /FI "IMAGENAME eq navidrome.exe" 2>nul | find /I "navidrome.exe" >nul'
        'if %ERRORLEVEL%==0 ('
        '    echo [INFO] Navidrome is already running.'
        ("    echo [INFO] Web UI / Subsonic API: " + $ServerUrl)
        '    exit /b 0'
        ')'
        ''
        'echo [INFO] Starting Navidrome Hi-Fi Server...'
        'start "Navidrome Hi-Fi Server" /D "%ND_DIR%" /MIN "%ND_EXE%" --configfile "%ND_CFG%"'
        'echo [OK] Navidrome started in a minimized window.'
        ("echo [INFO] Web UI / Subsonic API: " + $ServerUrl)
        'endlocal'
        ''
    )
    return ($lines -join "`r`n")
}

function Build-StopCmd {
    $lines = @(
        '@echo off'
        'setlocal'
        'tasklist /FI "IMAGENAME eq navidrome.exe" 2>nul | find /I "navidrome.exe" >nul'
        'if not %ERRORLEVEL%==0 ('
        '    echo [INFO] Navidrome is not running.'
        '    exit /b 0'
        ')'
        ''
        'echo [INFO] Stopping Navidrome Hi-Fi Server...'
        'taskkill /IM navidrome.exe /T >nul 2>&1'
        'timeout /t 2 /nobreak >nul'
        'tasklist /FI "IMAGENAME eq navidrome.exe" 2>nul | find /I "navidrome.exe" >nul'
        'if %ERRORLEVEL%==0 ('
        '    taskkill /F /IM navidrome.exe /T >nul 2>&1'
        ')'
        'echo [OK] Navidrome stopped.'
        'endlocal'
        ''
    )
    return ($lines -join "`r`n")
}

$normalizedInstallDir = $InstallDir.Trim().TrimEnd('\', '/')
$normalizedMusicFolder = $MusicFolder.Trim().TrimEnd('\', '/')
if ($normalizedInstallDir -match '^[a-zA-Z]:$') {
    $normalizedInstallDir = $normalizedInstallDir + '\'
}
if ($normalizedMusicFolder -match '^[a-zA-Z]:$') {
    $normalizedMusicFolder = $normalizedMusicFolder + '\'
}

$dataDir = Join-Path -Path $normalizedInstallDir -ChildPath 'data'
$tomlPath = Join-Path -Path $normalizedInstallDir -ChildPath 'navidrome.toml'
$exePath = Join-Path -Path $normalizedInstallDir -ChildPath 'navidrome.exe'
$startCmdPath = Join-Path -Path $normalizedInstallDir -ChildPath 'start-navidrome.cmd'
$stopCmdPath = Join-Path -Path $normalizedInstallDir -ChildPath 'stop-navidrome.cmd'
$displayHost = $BindAddress
if ($displayHost -eq '0.0.0.0') {
    $displayHost = '127.0.0.1'
}
$serverUrl = 'http://' + $displayHost + ':' + $Port

$tomlPreview = Build-NavidromeToml -MusicPath $normalizedMusicFolder -DataPath $dataDir -Address $BindAddress -ListenPort $Port

Write-Host '============================================================' -ForegroundColor Cyan
Write-Host ' Navidrome Local Hi-Fi Server Setup (Official Open-Source)' -ForegroundColor Cyan
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host ("InstallDir  : " + $normalizedInstallDir)
Write-Host ("DataFolder  : " + $dataDir)
Write-Host ("MusicFolder : " + $normalizedMusicFolder)
Write-Host ("BindAddress : " + $BindAddress)
Write-Host ("Port        : " + $Port)
Write-Host ("Server URL  : " + $serverUrl)
if ([string]::IsNullOrWhiteSpace($Proxy)) {
    Write-Host 'Proxy       : (none)'
} else {
    Write-Host ("Proxy       : " + $Proxy)
}

if ($DryRun) {
    Write-Host ''
    Write-Host '[DryRun] Validation succeeded. Planned steps (no files modified, no download performed):' -ForegroundColor Yellow
    Write-Host ("  1. Query official release API : " + $ReleaseApiUrl)
    Write-Host '  2. Match Windows x64 archive  : ^navidrome_.*_windows_amd64\.zip$'
    Write-Host '  3. Match official checksums   : checksums.*\.txt$ and verify SHA256'
    Write-Host ("  4. Extract binary to          : " + $exePath)
    Write-Host ("  5. Write configuration to     : " + $tomlPath)
    Write-Host ("  6. Write helper scripts       : " + $startCmdPath + ', ' + $stopCmdPath)
    Write-Host ''
    Write-Host '[DryRun] Planned navidrome.toml:' -ForegroundColor Yellow
    Write-Host $tomlPreview
    Write-Host '[DryRun] Done.' -ForegroundColor Green
    exit 0
}

$runningProc = Get-Process -Name 'navidrome' -ErrorAction SilentlyContinue
if ($null -ne $runningProc) {
    throw 'navidrome.exe is currently running. Please stop it (e.g. run stop-navidrome.cmd) before upgrading or reinstalling.'
}

foreach ($dirPath in @($normalizedInstallDir, $dataDir, $normalizedMusicFolder)) {
    if (-not (Test-Path -LiteralPath $dirPath)) {
        Write-Host ("[INFO] Creating directory: " + $dirPath)
        New-Item -ItemType Directory -Path $dirPath -Force | Out-Null
    }
}

$tempRoot = Join-Path -Path ([System.IO.Path]::GetTempPath()) -ChildPath ('navidrome-setup-' + [System.Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tempRoot -Force | Out-Null

try {
    $releaseJsonPath = Join-Path -Path $tempRoot -ChildPath 'release.json'
    Write-Host '[1/5] Fetching latest official Navidrome release metadata...'
    Invoke-HttpDownload -Uri $ReleaseApiUrl -OutFile $releaseJsonPath -ProxyUrl $Proxy -AcceptGitHubJson

    $release = Get-Content -LiteralPath $releaseJsonPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($null -eq $release -or $null -eq $release.assets) {
        throw 'GitHub release response did not contain any assets.'
    }

    $tagName = [string]$release.tag_name
    Write-Host ("[INFO] Latest official Navidrome release: " + $tagName)

    $zipAsset = $release.assets | Where-Object { $_.name -match '^navidrome_.*_windows_amd64\.zip$' } | Select-Object -First 1
    if ($null -eq $zipAsset) {
        throw "Could not find a Windows x64 zip asset (navidrome_*_windows_amd64.zip) in release $tagName."
    }

    $checksumAsset = $release.assets | Where-Object { $_.name -match 'checksums.*\.txt$' } | Select-Object -First 1
    if ($null -eq $checksumAsset) {
        throw "Could not find an official checksums file in release $tagName."
    }

    $zipUrl = [string]$zipAsset.browser_download_url
    $checksumUrl = [string]$checksumAsset.browser_download_url
    if (-not $zipUrl.StartsWith($AllowedDownloadPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw "Unexpected download URL for archive: $zipUrl"
    }
    if (-not $checksumUrl.StartsWith($AllowedDownloadPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw "Unexpected download URL for checksums: $checksumUrl"
    }

    $zipPath = Join-Path -Path $tempRoot -ChildPath $zipAsset.name
    $checksumPath = Join-Path -Path $tempRoot -ChildPath $checksumAsset.name

    Write-Host ("[2/5] Downloading " + $zipAsset.name + ' and ' + $checksumAsset.name + '...')
    Invoke-HttpDownload -Uri $checksumUrl -OutFile $checksumPath -ProxyUrl $Proxy
    Invoke-HttpDownload -Uri $zipUrl -OutFile $zipPath -ProxyUrl $Proxy

    Write-Host '[3/5] Verifying SHA256 checksum against official checksums file...'
    $expectedHash = $null
    $checksumLines = Get-Content -LiteralPath $checksumPath -Encoding UTF8
    foreach ($line in $checksumLines) {
        if ($line -match '^\s*([0-9a-fA-F]{64})\s+\*?(.+?)\s*$') {
            $candidateHash = $Matches[1].ToLowerInvariant()
            $candidateFile = $Matches[2].Trim()
            if ($candidateFile -eq $zipAsset.name) {
                $expectedHash = $candidateHash
                break
            }
        }
    }

    if ([string]::IsNullOrEmpty($expectedHash)) {
        throw "SHA256 entry for '$($zipAsset.name)' was not found in '$($checksumAsset.name)'."
    }

    $actualHash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actualHash -ne $expectedHash) {
        throw "SHA256 mismatch for '$($zipAsset.name)'! Expected: $expectedHash, Actual: $actualHash"
    }
    Write-Host ("[OK] SHA256 verified: " + $actualHash) -ForegroundColor Green

    Write-Host '[4/5] Extracting navidrome.exe...'
    $extractDir = Join-Path -Path $tempRoot -ChildPath 'extracted'
    Expand-Archive -LiteralPath $zipPath -DestinationPath $extractDir -Force

    $foundExe = Get-ChildItem -LiteralPath $extractDir -Filter 'navidrome.exe' -Recurse -File | Select-Object -First 1
    if ($null -eq $foundExe) {
        throw 'navidrome.exe was not found inside the downloaded archive.'
    }
    Copy-Item -LiteralPath $foundExe.FullName -Destination $exePath -Force

    Write-Host '[5/5] Generating navidrome.toml and helper scripts...'
    if ((Test-Path -LiteralPath $tomlPath) -and (-not $Force)) {
        Write-Host ("[INFO] Keeping existing navidrome.toml (pass -Force to overwrite): " + $tomlPath) -ForegroundColor Yellow
    } else {
        Write-Utf8NoBomFile -Path $tomlPath -Content $tomlPreview
        Write-Host ("[OK] Wrote " + $tomlPath)
    }

    $startCmdContent = Build-StartCmd -ServerUrl $serverUrl
    $stopCmdContent = Build-StopCmd
    Write-AsciiFile -Path $startCmdPath -Content $startCmdContent
    Write-AsciiFile -Path $stopCmdPath -Content $stopCmdContent

    Write-Host ''
    Write-Host '============================================================' -ForegroundColor Green
    Write-Host ' Navidrome installation complete!' -ForegroundColor Green
    Write-Host '============================================================' -ForegroundColor Green
    Write-Host 'Next steps:'
    Write-Host ("  1. Put your legal lossless audio files (FLAC/WAV/ALAC/DSD) into: " + $normalizedMusicFolder)
    Write-Host ("  2. Start Navidrome by running: " + $startCmdPath)
    Write-Host ("  3. Open " + $serverUrl + ' in your browser and create your admin account.')
    Write-Host '  4. In YesPlayMusic 3.2+ -> Settings -> Plugins -> NetEase Cloud Music Hi-Fi Hybrid:'
    Write-Host '     - Private Hi-Fi Backend : Navidrome / OpenSubsonic'
    Write-Host ("     - Private Server URL    : " + $serverUrl)
    Write-Host '     - Username & Password   : Your Navidrome credentials'
    Write-Host '     - Click "Test Connection" and Save.'
}
finally {
    if (Test-Path -LiteralPath $tempRoot) {
        Remove-Item -LiteralPath $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
}
