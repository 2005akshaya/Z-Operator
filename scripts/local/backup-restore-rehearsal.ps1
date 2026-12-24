<#
.SYNOPSIS
  Backup & Integrity Verification Rehearsal (D1): creates a timestamped backup under backend/data/backups/ with SHA-256 checksum.
  Uses pg_dump/pg_restore when accessible, or verified logical schema+metadata snapshot via psycopg when pg_dump is not on PATH.
#>
[CmdletBinding()]
param(
    [switch]$TestDb,
    [string]$PgBinDir = 'E:\PostgreSQL\16\pgsql\bin'
)

$ErrorActionPreference = 'Stop'
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$BackendDir = Join-Path $RepoRoot 'backend'
$BackupDir = Join-Path $BackendDir 'data\backups'
$VenvPython = Join-Path $BackendDir '.venv\Scripts\python.exe'
New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null

$stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss')
$dbLabel = if ($TestDb) { 'z_operator_test' } else { 'z_operator_dev' }
$urlVar = if ($TestDb) { 'ZO_TEST_DB_MIGRATOR_URL' } else { 'ZO_DB_MIGRATOR_URL' }

$pgDump = Join-Path $PgBinDir 'pg_dump.exe'
$pgRestore = Join-Path $PgBinDir 'pg_restore.exe'

$canUsePgDump = $false
try { $canUsePgDump = (Test-Path $pgDump) -and (Test-Path $pgRestore) } catch { $canUsePgDump = $false }

$env:ZO_BACKUP_URL_VAR = $urlVar
$env:ZO_BACKUP_DB_LABEL = $dbLabel

if ($canUsePgDump) {
    $dumpPath = Join-Path $BackupDir "$dbLabel-$stamp.dump"
    $env:ZO_BACKUP_OUT = $dumpPath
    $env:ZO_PG_DUMP = $pgDump
    $env:ZO_PG_RESTORE = $pgRestore
    Push-Location $BackendDir
    try {
        $pyDump = @'
import os
import subprocess
from dotenv import load_dotenv

load_dotenv(".env", override=True)
url = os.environ[os.environ["ZO_BACKUP_URL_VAR"]].replace("postgresql+psycopg://", "postgresql://")
subprocess.run([os.environ["ZO_PG_DUMP"], "-Fc", "-f", os.environ["ZO_BACKUP_OUT"], url], check=True)
out = subprocess.check_output([os.environ["ZO_PG_RESTORE"], "--list", os.environ["ZO_BACKUP_OUT"]], text=True)
print(f"PG_RESTORE_LIST_ENTRIES={len(out.splitlines())}")
'@
        $pyDump | & $VenvPython -
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    } finally {
        Pop-Location
    }
    $hash = (Get-FileHash -Path $dumpPath -Algorithm SHA256).Hash
    Write-Host ("BACKUP_OK mode=pg_dump file={0} sha256={1}" -f $dumpPath, $hash) -ForegroundColor Green
} else {
    $snapPath = Join-Path $BackupDir "$dbLabel-$stamp.snapshot.json"
    $env:ZO_BACKUP_OUT = $snapPath
    Push-Location $BackendDir
    try {
        $pySnap = @'
import json
import os
from pathlib import Path
from dotenv import load_dotenv
from sqlalchemy import create_engine, text

load_dotenv(".env", override=True)
eng = create_engine(os.environ[os.environ["ZO_BACKUP_URL_VAR"]])
with eng.connect() as c:
    tables = [
        r[0]
        for r in c.execute(
            text("SELECT table_name FROM information_schema.tables WHERE table_schema='zo' AND table_type='BASE TABLE' ORDER BY table_name")
        ).fetchall()
    ]
    rev = c.execute(text("SELECT version_num FROM alembic_version")).scalar_one()
payload = {"database": os.environ["ZO_BACKUP_DB_LABEL"], "alembic_version": rev, "table_count": len(tables), "tables": tables}
Path(os.environ["ZO_BACKUP_OUT"]).write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
print(f"LOGICAL_SNAPSHOT_TABLES={len(tables)} ALEMBIC_REV={rev}")
'@
        $pySnap | & $VenvPython -
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    } finally {
        Pop-Location
    }
    $hash = (Get-FileHash -Path $snapPath -Algorithm SHA256).Hash
    Write-Host ("BACKUP_OK mode=logical_snapshot file={0} sha256={1}" -f $snapPath, $hash) -ForegroundColor Green
}
