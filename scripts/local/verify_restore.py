"""Run a migration and backup/restore rehearsal in a disposable local PostgreSQL cluster."""
from __future__ import annotations

import argparse
import os
import secrets
import socket
import subprocess
import sys
import tempfile
from pathlib import Path

import psycopg
from psycopg import sql

ROOT = Path(__file__).resolve().parents[2]


def snapshot(conn: psycopg.Connection) -> tuple:
    tables = conn.execute(
        "SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class "
        "WHERE relnamespace='zo'::regnamespace AND relkind='r' ORDER BY relname"
    ).fetchall()
    policies = conn.execute(
        "SELECT tablename, policyname, roles, cmd, qual, with_check FROM pg_policies "
        "WHERE schemaname='zo' ORDER BY tablename,policyname"
    ).fetchall()
    counts = [conn.execute(sql.SQL("SELECT count(*) FROM zo.{}").format(sql.Identifier(name))).fetchone()[0]
              for name, _, _ in tables]
    revision = conn.execute("SELECT version_num FROM public.alembic_version").fetchall()
    marker = conn.execute("SELECT label FROM public.restore_probe").fetchone()
    if not tables or not policies or not revision or not marker:
        raise RuntimeError("Incomplete restore evidence")
    return tables, policies, counts, revision, marker


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--bin", type=Path, default=Path("E:/PostgreSQL/16/pgsql/bin"))
    tools = parser.parse_args().bin.resolve()
    with tempfile.TemporaryDirectory(prefix="zo-rehearsal-") as tmp:
        root = Path(tmp)
        cluster = root / "data"
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        password = secrets.token_hex(32)
        env = {k: v for k, v in os.environ.items() if not k.startswith(("PG", "ZO_"))}
        env.update(PGHOST="127.0.0.1", PGPORT=str(port), PGUSER="postgres", PGPASSWORD=password)

        def run(name: str, *args: str | Path) -> None:
            exe = tools / (name + (".exe" if os.name == "nt" else ""))
            subprocess.run([exe, *args], env=env, check=True, stdout=subprocess.DEVNULL)

        def connect(db: str) -> psycopg.Connection:
            return psycopg.connect(host="127.0.0.1", port=port, user="postgres", password=password,
                                   dbname=db, autocommit=True, connect_timeout=5)

        pw = root / "init.txt"
        pw.write_text(password + "\n", encoding="ascii")
        run("initdb", "-D", cluster, "-U", "postgres", "-A", "scram-sha-256",
            "--pwfile=" + str(pw), "--locale=C", "-E", "UTF8")
        pw.unlink()
        run("pg_ctl", "-D", cluster, "-l", root / "pg.log", "-o", f"-h 127.0.0.1 -p {port}", "-w", "start")
        try:
            migrator = secrets.token_hex(24)
            with connect("postgres") as conn:
                for role in ("owner", "retention", "scheduler", "auth", "worker", "api"):
                    conn.execute(sql.SQL("CREATE ROLE {} NOLOGIN").format(sql.Identifier("zo_" + role)))
                conn.execute(sql.SQL("CREATE ROLE zo_migrator LOGIN PASSWORD {}").format(sql.Literal(migrator)))
                conn.execute("GRANT zo_owner TO zo_migrator")
                conn.execute("CREATE DATABASE rehearsal OWNER zo_migrator")
                conn.execute("CREATE DATABASE restored OWNER zo_migrator")
            url = f"postgresql+psycopg://zo_migrator:{migrator}@127.0.0.1:{port}/rehearsal"
            subprocess.run([sys.executable, "-m", "alembic", "upgrade", "head"], cwd=ROOT / "backend",
                           env={**env, "ZO_DB_MIGRATOR_URL": url}, check=True)
            with connect("rehearsal") as conn:
                conn.execute("CREATE TABLE public.restore_probe (label text NOT NULL)")
                conn.execute("INSERT INTO public.restore_probe VALUES (%s)", (secrets.token_hex(16),))
                before = snapshot(conn)
            archive = root / "test.dump"
            run("pg_dump", "-Fc", "-f", archive, "rehearsal")
            run("pg_restore", "--exit-on-error", "--single-transaction", "-d", "restored", archive)
            with connect("restored") as conn:
                if snapshot(conn) != before:
                    raise RuntimeError("Restored database differs from source")
            print(f"PASS restore: {len(before[0])} tables, row counts, {len(before[1])} policies, revision and probe")
        finally:
            run("pg_ctl", "-D", cluster, "-m", "fast", "-w", "stop")


if __name__ == "__main__":
    main()
