"""Create a fresh, loopback-only Windows PostgreSQL pilot and rehearsal database."""
from __future__ import annotations

import argparse
import csv
import os
import secrets
import socket
import subprocess
import sys
from pathlib import Path

import psycopg
from psycopg import sql

ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
STATE = BACKEND / "data" / "windows-pilot"
LOGIN_ROLES = ("zo_migrator", "zo_api", "zo_auth", "zo_worker")
DATABASES = ("z_operator_pilot", "z_operator_pilot_rehearsal")


def run(arguments: list[str], **kwargs: object) -> None:
    # Executables and arguments are selected by this local installer.
    subprocess.run(arguments, check=True, **kwargs)


def private_acl(path: Path) -> None:
    sid_csv = subprocess.check_output(["whoami.exe", "/user", "/fo", "csv", "/nh"], text=True)
    sid = next(csv.reader(sid_csv.splitlines()))[1]
    grant = f"*{sid}:{'(OI)(CI)' if path.is_dir() else ''}F"
    run(["icacls.exe", str(path), "/inheritance:r", "/grant:r", grant], stdout=subprocess.DEVNULL)


def validate_ports(ports: tuple[int, ...]) -> None:
    if len(set(ports)) != len(ports) or not all(1024 <= port <= 65535 for port in ports):
        raise SystemExit("Choose four distinct ports between 1024 and 65535.")
    for port in ports:
        try:
            with socket.socket() as probe:
                probe.bind(("127.0.0.1", port))
        except OSError as exc:
            raise SystemExit(f"Loopback port {port} is unavailable.") from exc


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pg-bin", type=Path, required=True)
    parser.add_argument("--db-port", type=int, default=55432)
    parser.add_argument("--api-port", type=int, default=18000)
    parser.add_argument("--web-port", type=int, default=14173)
    parser.add_argument("--fixture-port", type=int, default=18765)
    args = parser.parse_args()
    if os.name != "nt":
        raise SystemExit("This installer is for Windows.")
    env_path = BACKEND / ".env"
    pg_data = STATE / "postgres"
    if env_path.exists() or STATE.exists():
        raise SystemExit("Use a fresh checkout without backend/.env or an existing Windows pilot state directory.")
    pg_ctl = args.pg_bin / "pg_ctl.exe"
    initdb = args.pg_bin / "initdb.exe"
    version = subprocess.check_output([str(pg_ctl), "--version"], text=True).strip()
    if "PostgreSQL) 16." not in version:
        raise SystemExit("This pilot is pinned to PostgreSQL major 16.")
    validate_ports((args.db_port, args.api_port, args.web_port, args.fixture_port))
    STATE.mkdir(parents=True)
    private_acl(STATE)
    bootstrap_password = secrets.token_hex(24)
    password_file = STATE / "initdb-password"
    password_file.write_text(bootstrap_password + "\n", encoding="ascii")
    try:
        run([str(initdb), "-D", str(pg_data), "--username=zo_pilot_bootstrap", "--auth=scram-sha-256",
             "--encoding=UTF8", "--no-locale", f"--pwfile={password_file}"])
    finally:
        password_file.unlink(missing_ok=True)

    # This is a dedicated cluster. Persist its loopback address and selected port.
    with (pg_data / "postgresql.conf").open("a", encoding="ascii") as config:
        config.write(f"\nlisten_addresses = '127.0.0.1'\nport = {args.db_port}\n")
    run([str(pg_ctl), "-D", str(pg_data), "-l", str(STATE / "postgres.log"), "-w", "start"])
    role_passwords = {role: secrets.token_hex(24) for role in LOGIN_ROLES}
    with psycopg.connect(host="127.0.0.1", port=args.db_port, dbname="postgres", user="zo_pilot_bootstrap",
                         password=bootstrap_password, autocommit=True) as conn:
        for role, password in role_passwords.items():
            conn.execute(sql.SQL("CREATE ROLE {} LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOBYPASSRLS PASSWORD {}").format(
                sql.Identifier(role), sql.Literal(password),
            ))
        for role in ("zo_owner", "zo_scheduler", "zo_retention"):
            conn.execute(sql.SQL("CREATE ROLE {} NOLOGIN NOBYPASSRLS").format(sql.Identifier(role)))
        for db in DATABASES:
            conn.execute(sql.SQL("CREATE DATABASE {} OWNER zo_migrator").format(sql.Identifier(db)))
        # Subsequent startup and backup use the Windows account and the narrow database roles.
        conn.execute("ALTER ROLE zo_pilot_bootstrap NOLOGIN")

    urls: dict[str, str] = {}
    for database, prefix in zip(DATABASES, ("ZO_DB_", "ZO_TEST_DB_"), strict=True):
        for role, password in role_passwords.items():
            key = prefix + role.removeprefix("zo_").upper() + "_URL"
            urls[key] = f"postgresql+psycopg://{role}:{password}@127.0.0.1:{args.db_port}/{database}"
        env = {**os.environ, "ZO_DB_MIGRATOR_URL": urls[prefix + "MIGRATOR_URL"]}
        run([sys.executable, "-m", "alembic", "upgrade", "head"], cwd=str(BACKEND), env=env)
        for role in ("zo_api", "zo_worker"):
            with psycopg.connect(host="127.0.0.1", port=args.db_port, dbname=database, user=role,
                                 password=role_passwords[role]) as conn:
                flags = conn.execute("SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user").fetchone()
                if flags != (False, False):
                    raise RuntimeError(f"Unsafe runtime database role: {role}.")

    values = {
        "ZO_ENV": "development", "ZO_PLANE": "local", "ZO_API_HOST": "127.0.0.1", "ZO_API_PORT": str(args.api_port),
        "ZO_ALLOWED_ORIGINS": f"http://127.0.0.1:{args.web_port}", "ZO_FREE_ONLY": "true",
        "ZO_COOKIE_SECURE": "false", "ZO_ALLOW_LIVE_PROVIDERS": "false", "ZO_ALLOW_SELF_REGISTRATION": "true",
        "ZO_ALLOW_SYNTHETIC_ADAPTERS": "false", "ZO_R1_FIXTURE_PORT": str(args.fixture_port),
        "ZO_CSRF_SECRET": secrets.token_hex(32), "ZO_CURSOR_SECRET": secrets.token_hex(32), **urls,
    }
    with env_path.open("x", encoding="ascii") as stream:
        private_acl(env_path)
        for key, value in values.items():
            stream.write(f"{key}={value}\n")
    print(f"Migrated {len(DATABASES)} isolated databases on loopback port {args.db_port}. Runtime role checks passed.")


if __name__ == "__main__":
    main()
