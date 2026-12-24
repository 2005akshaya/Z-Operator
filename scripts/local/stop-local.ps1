<#
.SYNOPSIS
  Stop local loopback Z-Operator stack processes tracked in backend/data/pids.json.
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$PidFile = Join-Path $RepoRoot 'backend\data\pids.json'

if (-not (Test-Path $PidFile)) {
    Write-Host 'No active pids.json found; nothing to stop.' -ForegroundColor Yellow
    exit 0
}

$pids = Get-Content -Path $PidFile -Raw | ConvertFrom-Json
foreach ($prop in @('web_pid', 'worker_pid', 'api_pid')) {
    $procId = $pids.$prop
    if ($procId) {
        $p = Get-Process -Id $procId -ErrorAction SilentlyContinue
        if ($p) {
            Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
            Write-Host ("Stopped {0} (PID {1})." -f $prop, $procId)
        }
    }
}
Remove-Item -Path $PidFile -Force -ErrorAction SilentlyContinue
Write-Host 'Z-Operator local stack stopped cleanly.' -ForegroundColor Green
