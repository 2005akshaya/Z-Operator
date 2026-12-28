<#
.SYNOPSIS
  Z-Operator D0/D1 Read-Only Environment & Prerequisite Check (Windows PowerShell 5.1+).
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$BackendDir = Join-Path $RepoRoot 'backend'
$VenvPython = Join-Path $BackendDir '.venv\Scripts\python.exe'
$PlaywrightDir = Join-Path $BackendDir 'data\playwright'

Write-Host '=== Z-Operator Local Environment Check (D0/D1) ===' -ForegroundColor Cyan
Write-Host ("Repo Root : {0}" -f $RepoRoot)
Write-Host ("Git       : {0}" -f (& git --version))
Write-Host ("Node      : {0}" -f (& node -v))
Write-Host ("npm       : {0}" -f (& npm -v))

if (Test-Path $VenvPython) {
    Write-Host ("Python    : {0} ({1})" -f (& $VenvPython --version), $VenvPython)
} else {
    Write-Warning "Backend virtualenv missing at $VenvPython (run 'uv sync' in backend/)."
}

$EnvFile = Join-Path $BackendDir '.env'
Write-Host ("Backend .env       : {0}" -f (Test-Path $EnvFile))
Write-Host ("Playwright dir     : {0}" -f (Test-Path $PlaywrightDir))
Write-Host ("MV3 extension      : {0}" -f (Test-Path (Join-Path $RepoRoot 'apps\extension\manifest.json')))
Write-Host ("Companion host     : {0}" -f (Test-Path (Join-Path $RepoRoot 'companion\host.py')))

$tracked = & git -C $RepoRoot ls-files
$leaks = $tracked | Where-Object { $_ -match '(^|/)\.env($|\.)|^dist/|^backend/data/|\.pem$|\.key$|\.sql$|\.dump$' -and $_ -notmatch '\.env(\.[a-z0-9_-]+)?\.example$' }
Write-Host ("Tracked files      : {0}" -f $tracked.Count)
Write-Host ("Secret hygiene leaks: {0}" -f $leaks.Count)
if ($leaks.Count -gt 0) {
    Write-Error ("Secret hygiene violations detected: {0}" -f ($leaks -join ', '))
    exit 1
}
Write-Host 'D0/D1 environment check passed.' -ForegroundColor Green
