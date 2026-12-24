<#
.SYNOPSIS
  Z-Operator D1 Local Pilot Smoke Suite: HTTP-mode build, OpenAPI 203/203 check, MV3 security tests, and live I1 foundation E2E.
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$BackendDir = Join-Path $RepoRoot 'backend'

Push-Location $RepoRoot
try {
    Write-Host '[1/4] Building HTTP-mode production bundle (VITE_API_MODE=http)...' -ForegroundColor Cyan
    $env:VITE_API_MODE = 'http'
    & npm run build
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host '[2/4] Running MV3 extension security tests...' -ForegroundColor Cyan
    & node --test tests\extension\mv3_security.test.mjs
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host '[3/4] Running OpenAPI 203/203 contract check...' -ForegroundColor Cyan
    Push-Location $BackendDir
    try {
        & .\.venv\Scripts\pytest.exe -v tests\test_b7_operational_completion.py -k "openapi"
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    } finally {
        Pop-Location
    }

    Write-Host '[4/4] Running live HTTP + PostgreSQL foundation E2E (I1)...' -ForegroundColor Cyan
    & node e2e\i1_live_foundation.e2e.mjs
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host 'D1 local pilot smoke suite PASSED.' -ForegroundColor Green
} finally {
    Pop-Location
}
