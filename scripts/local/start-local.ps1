<#
.SYNOPSIS
  Start local loopback-only Z-Operator stack: FastAPI (127.0.0.1:8000), Standalone Worker, and Vite HTTP preview (127.0.0.1:4173).
#>
[CmdletBinding()]
param(
    [int]$ApiPort = 8000,
    [int]$WebPort = 4173,
    [int]$PgPortOverride = 0,
    [int]$R1FixturePort = 0,
    [switch]$RebuildWeb
)

$ErrorActionPreference = 'Stop'
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$BackendDir = Join-Path $RepoRoot 'backend'
$DataDir = Join-Path $BackendDir 'data'
$DistDir = Join-Path $RepoRoot 'dist'
$DistIndex = Join-Path $DistDir 'index.html'
$PidFile = Join-Path $DataDir 'pids.json'
$VenvPython = Join-Path $BackendDir '.venv\Scripts\python.exe'
$ViteBin = Join-Path $RepoRoot 'node_modules\vite\bin\vite.js'

New-Item -ItemType Directory -Force -Path $DataDir | Out-Null

# Ensure dist/ exists and was built in HTTP mode (not a fixture preview build from npm run test:e2e).
$needsHttpBuild = $RebuildWeb.IsPresent -or (-not (Test-Path $DistIndex))
if (-not $needsHttpBuild -and (Test-Path (Join-Path $DistDir 'assets'))) {
    $indexChunks = Get-ChildItem (Join-Path $DistDir 'assets') -Filter 'index-*.js' -ErrorAction SilentlyContinue
    foreach ($chunk in $indexChunks) {
        if (Select-String -Path $chunk.FullName -Pattern 'dev-preview-toolbar' -Quiet) {
            $needsHttpBuild = $true
            break
        }
    }
}
if ($needsHttpBuild) {
    Write-Host 'Building production HTTP frontend bundle (VITE_API_MODE=http)...' -ForegroundColor Cyan
    Push-Location $RepoRoot
    try {
        $prevMode = $env:VITE_API_MODE
        $env:VITE_API_MODE = 'http'
        & npm run build
        if ($LASTEXITCODE -ne 0) { throw 'Frontend HTTP build failed.' }
    } finally {
        if ($null -eq $prevMode) {
            Remove-Item Env:VITE_API_MODE -ErrorAction SilentlyContinue
        } else {
            $env:VITE_API_MODE = $prevMode
        }
        Pop-Location
    }
}

if ($PgPortOverride -ge 1024 -and $PgPortOverride -le 65535) {
    $env:ZO_PG_PORT_OVERRIDE = "$PgPortOverride"
}
if ($R1FixturePort -ge 1024 -and $R1FixturePort -le 65535) {
    $env:ZO_R1_FIXTURE_PORT = "$R1FixturePort"
}

$defaultOrigins = @(
    'http://127.0.0.1:3000',
    'http://localhost:3000',
    'http://127.0.0.1:5173',
    'http://localhost:5173',
    'http://127.0.0.1:4173',
    'http://localhost:4173',
    "http://127.0.0.1:$WebPort",
    "http://localhost:$WebPort"
) | Select-Object -Unique

$env:ZO_ALLOWED_ORIGINS = ($defaultOrigins -join ',')
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $DataDir 'playwright'
$env:VITE_API_MODE = 'http'
$env:VITE_API_PROXY_TARGET = "http://127.0.0.1:$ApiPort"
$env:DISABLE_HMR = 'true'

Write-Host "Starting FastAPI on http://127.0.0.1:$ApiPort ..." -ForegroundColor Cyan
$apiProc = Start-Process -FilePath $VenvPython -ArgumentList @('-m', 'uvicorn', 'z_operator.main:create_app', '--factory', '--host', '127.0.0.1', '--port', "$ApiPort") -WorkingDirectory $BackendDir -PassThru -WindowStyle Hidden

Write-Host 'Starting standalone PostgreSQL worker...' -ForegroundColor Cyan
$workerProc = Start-Process -FilePath $VenvPython -ArgumentList @('-m', 'z_operator.worker', '--poll-interval', '0.25') -WorkingDirectory $BackendDir -PassThru -WindowStyle Hidden

Write-Host "Starting Vite HTTP preview on http://127.0.0.1:$WebPort ..." -ForegroundColor Cyan
$webProc = Start-Process -FilePath 'node' -ArgumentList @($ViteBin, 'preview', '--host', '127.0.0.1', '--port', "$WebPort", '--strictPort') -WorkingDirectory $RepoRoot -PassThru -WindowStyle Hidden

$pids = @{
    api_pid = $apiProc.Id
    worker_pid = $workerProc.Id
    web_pid = $webProc.Id
    api_url = "http://127.0.0.1:$ApiPort"
    web_url = "http://127.0.0.1:$WebPort"
    started_at_utc = (Get-Date).ToUniversalTime().ToString('o')
}
$pids | ConvertTo-Json | Set-Content -Path $PidFile -Encoding UTF8
Write-Host ("Z-Operator local stack started. Web UI: http://127.0.0.1:{0} (PIDs saved to {1})" -f $WebPort, $PidFile) -ForegroundColor Green
