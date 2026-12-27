<#
.SYNOPSIS
  Run Alembic migrations and verify 90 tables + 85 FORCE RLS tables on real PostgreSQL 16+.
#>
[CmdletBinding()]
param(
    [switch]$TestDb
)

$ErrorActionPreference = 'Stop'
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$BackendDir = Join-Path $RepoRoot 'backend'
$VenvAlembic = Join-Path $BackendDir '.venv\Scripts\alembic.exe'
$VenvPython = Join-Path $BackendDir '.venv\Scripts\python.exe'
$urlVar = if ($TestDb) { 'ZO_TEST_DB_MIGRATOR_URL' } else { 'ZO_DB_MIGRATOR_URL' }

Push-Location $BackendDir
try {
    $env:ZO_MIGRATE_TARGET_VAR = $urlVar
    $env:ZO_ALEMBIC_BIN = $VenvAlembic
    Write-Host ("Running Alembic upgrade head ({0})..." -f $urlVar) -ForegroundColor Cyan

    $pyScript = @'
import os
import subprocess
from dotenv import load_dotenv
from sqlalchemy import create_engine, text

load_dotenv(".env", override=True)
url_var = os.environ["ZO_MIGRATE_TARGET_VAR"]
pg_port = os.environ.get("ZO_PG_PORT_OVERRIDE", "").strip()
target_url = os.environ[url_var]
if pg_port.isdigit():
    target_url = target_url.replace("@127.0.0.1:5432/", f"@127.0.0.1:{pg_port}/")
env = dict(os.environ)
env["ZO_DB_MIGRATOR_URL"] = target_url
subprocess.run([os.environ["ZO_ALEMBIC_BIN"], "upgrade", "head"], check=True, env=env)

eng = create_engine(target_url)
with eng.connect() as c:
    tables = int(
        c.execute(
            text("SELECT count(*) FROM information_schema.tables WHERE table_schema='zo' AND table_type='BASE TABLE'")
        ).scalar_one()
    )
    rls = int(
        c.execute(
            text(
                "SELECT count(*) FROM pg_class cl JOIN pg_namespace ns ON ns.oid=cl.relnamespace "
                "WHERE ns.nspname='zo' AND cl.relkind='r' AND cl.relforcerowsecurity"
            )
        ).scalar_one()
    )
print(f"VERIFIED: tables={tables}/90 force_rls={rls}/85")
assert tables == 90 and rls == 85, f"Unexpected schema counts: tables={tables}, force_rls={rls}"
'@
    $pyScript | & $VenvPython -
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
    Pop-Location
}
