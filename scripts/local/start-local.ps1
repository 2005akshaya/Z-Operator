<#
.SYNOPSIS
  Start local loopback-only Z-Operator stack: FastAPI (127.0.0.1:8000), Standalone Worker, and Vite HTTP preview (127.0.0.1:4173).
#>
[CmdletBinding()]
param(
    [int]$ApiPort = 8000,
    [int]$WebPort = 4173,
    [int]$PgPortOverride = 0
)

$ErrorActionPreference = 'Stop'
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$BackendDir = Join-Path $RepoRoot 'backend'
$DataDir = Join-Path $BackendDir 'data'
$PidFile = Join-Path $DataDir 'pids.json'
$VenvPython = Join-Path $BackendDir '.venv\Scripts\python.exe'
$ViteBin = Join-Path $RepoRoot 'node_modules\vite\bin\vite.js'

New-Item -ItemType Directory -Force -Path $DataDir | Out-Null

if ($PgPortOverride -ge 1024 -and $PgPortOverride -le 65535) {
    $env:ZO_PG_PORT_OVERRIDE = "$PgPortOverride"
}

$defaultOrigins = @(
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
