<#
.SYNOPSIS
    Deploys clean runtime plugin files of yukikaze.netease-hifi into the local YesPlayMusic 3.2+ plugins folder.

.DESCRIPTION
    Copies ONLY the runtime plugin files (plugin.json, root *.js, icon.jpg, LICENSE,
    THIRD_PARTY_NOTICES.md, README.md, README.zh-CN.md, and locales/*.json) into
    $env:APPDATA\YesPlayMusic-go\plugins\yukikaze.netease-hifi, excluding development
    directories (.git, test, scripts, docs, .github).

    Compatible with Windows PowerShell 5.1 and PowerShell 7+.

.PARAMETER SourceDir
    Repository root directory. Defaults to parent of the scripts/ folder.

.PARAMETER TargetDir
    Target YesPlayMusic plugin installation directory.
    Default: "$env:APPDATA\YesPlayMusic-go\plugins\yukikaze.netease-hifi"

.PARAMETER DryRun
    Preview files to be copied without modifying TargetDir.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [string]$SourceDir = '',

    [Parameter(Mandatory = $false)]
    [string]$TargetDir = '',

    [Parameter(Mandatory = $false)]
    [switch]$DryRun
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($SourceDir)) {
    $SourceDir = Split-Path -Parent $PSScriptRoot
}
$resolvedSource = (Resolve-Path -LiteralPath $SourceDir).Path

if ([string]::IsNullOrWhiteSpace($TargetDir)) {
    if ([string]::IsNullOrWhiteSpace($env:APPDATA)) {
        throw 'Environment variable APPDATA is not set. Please pass -TargetDir explicitly.'
    }
    $TargetDir = Join-Path -Path $env:APPDATA -ChildPath 'YesPlayMusic-go\plugins\yukikaze.netease-hifi'
}

$manifestPath = Join-Path -Path $resolvedSource -ChildPath 'plugin.json'
if (-not (Test-Path -LiteralPath $manifestPath)) {
    throw "plugin.json not found in source directory: $resolvedSource"
}

$manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
if ([string]::IsNullOrWhiteSpace($manifest.id) -or [string]::IsNullOrWhiteSpace($manifest.main)) {
    throw 'plugin.json is missing required fields (id, main).'
}

$requiredRootFiles = @(
    'plugin.json',
    'icon.jpg',
    'LICENSE',
    'THIRD_PARTY_NOTICES.md',
    'README.md',
    'README.zh-CN.md'
)

$filesToCopy = New-Object System.Collections.Generic.List[string]
foreach ($fileName in $requiredRootFiles) {
    $fullPath = Join-Path -Path $resolvedSource -ChildPath $fileName
    if (-not (Test-Path -LiteralPath $fullPath -PathType Leaf)) {
        throw "Required runtime file missing: $fullPath"
    }
    $filesToCopy.Add($fileName)
}

$jsFiles = Get-ChildItem -LiteralPath $resolvedSource -Filter '*.js' -File | Sort-Object -Property Name
if ($null -eq $jsFiles -or $jsFiles.Count -eq 0) {
    throw "No root .js files found in source directory: $resolvedSource"
}
foreach ($jsFile in $jsFiles) {
    if (-not $filesToCopy.Contains($jsFile.Name)) {
        $filesToCopy.Add($jsFile.Name)
    }
}
if (-not $filesToCopy.Contains([string]$manifest.main)) {
    throw "Manifest main entry '$($manifest.main)' not found among root JS files."
}

$localesSource = Join-Path -Path $resolvedSource -ChildPath 'locales'
if (-not (Test-Path -LiteralPath $localesSource -PathType Container)) {
    throw "locales directory missing: $localesSource"
}
$localeFiles = Get-ChildItem -LiteralPath $localesSource -Filter '*.json' -File | Sort-Object -Property Name
if ($null -eq $localeFiles -or $localeFiles.Count -eq 0) {
    throw "No locale .json files found in: $localesSource"
}

# Basic safety guard against accidentally wiping a drive root or system path
$normalizedTarget = $TargetDir.Trim().TrimEnd('\', '/')
if ($normalizedTarget.Length -lt 10 -or $normalizedTarget -match '^[a-zA-Z]:$') {
    throw "Refusing unsafe TargetDir: '$TargetDir'"
}

Write-Host '============================================================' -ForegroundColor Cyan
Write-Host (" Deploying " + $manifest.id + ' v' + $manifest.version) -ForegroundColor Cyan
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host ("Source : " + $resolvedSource)
Write-Host ("Target : " + $normalizedTarget)
Write-Host ("Files  : " + $filesToCopy.Count + ' root files + ' + $localeFiles.Count + ' locale files')

if ($DryRun) {
    Write-Host ''
    Write-Host '[DryRun] Runtime files to deploy:' -ForegroundColor Yellow
    foreach ($rel in $filesToCopy) {
        Write-Host ("  - " + $rel)
    }
    foreach ($loc in $localeFiles) {
        Write-Host ("  - locales/" + $loc.Name)
    }
    Write-Host '[DryRun] No files were modified.' -ForegroundColor Green
    exit 0
}

if (Test-Path -LiteralPath $normalizedTarget) {
    # Clean existing runtime directory so stale files/dev folders never remain
    Get-ChildItem -LiteralPath $normalizedTarget -Force | Remove-Item -Recurse -Force
} else {
    New-Item -ItemType Directory -Path $normalizedTarget -Force | Out-Null
}

foreach ($rel in $filesToCopy) {
    $srcPath = Join-Path -Path $resolvedSource -ChildPath $rel
    $dstPath = Join-Path -Path $normalizedTarget -ChildPath $rel
    Copy-Item -LiteralPath $srcPath -Destination $dstPath -Force
}

$localesTarget = Join-Path -Path $normalizedTarget -ChildPath 'locales'
New-Item -ItemType Directory -Path $localesTarget -Force | Out-Null
foreach ($loc in $localeFiles) {
    $dstLoc = Join-Path -Path $localesTarget -ChildPath $loc.Name
    Copy-Item -LiteralPath $loc.FullName -Destination $dstLoc -Force
}

# Verify clean target layout
$forbiddenNames = @('.git', 'test', 'scripts', 'docs', '.github')
foreach ($forbidden in $forbiddenNames) {
    $checkPath = Join-Path -Path $normalizedTarget -ChildPath $forbidden
    if (Test-Path -LiteralPath $checkPath) {
        throw "Unexpected development path present in target: $checkPath"
    }
}

Write-Host ''
Write-Host ("[OK] Installed " + $filesToCopy.Count + ' root files and ' + $localeFiles.Count + ' locale files cleanly.') -ForegroundColor Green
Write-Host 'Restart YesPlayMusic 3.2+ (or reload plugins) to apply changes.'
