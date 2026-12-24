"""Verify compiled frontend, same-origin API, worker startup, and restart persistence."""
from __future__ import annotations

import os
import secrets
import socket
import subprocess
import sys
import time
from contextlib import ExitStack, redirect_stdout
from io import StringIO
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

import httpx

from scripts.windows.pair_companion import main as manage_companion

ROOT = Path(__file__).resolve().parents[2]
STATE = ROOT / "backend" / "data" / "windows-pilot"
API_PORT = 18000
WEB_PORT = 14173
WEB = f"http://127.0.0.1:{WEB_PORT}"


def stop(process: subprocess.Popen[bytes]) -> None:
    if process.poll() is None:
        process.terminate()
        process.wait(timeout=10)


def wait_ready(client: httpx.Client, processes: list[subprocess.Popen[bytes]]) -> None:
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        if any(process.poll() is not None for process in processes):
            raise RuntimeError("A D1 pilot process exited before readiness. Check the private smoke logs.")
        try:
            if client.get("/").is_success and client.get("/api/v1/health/ready").json()["ok"]:
                return
        except (httpx.HTTPError, ValueError, KeyError):
            pass
        time.sleep(0.25)
    raise RuntimeError("D1 pilot services did not reach readiness.")


def start(stack: ExitStack, phase: str, client: httpx.Client) -> None:
    for port in (API_PORT, WEB_PORT):
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=1):
                raise RuntimeError(f"Refusing to start over an existing listener on port {port}.")
        except (ConnectionRefusedError, TimeoutError):
            pass
    env = {**os.environ, "VITE_API_PROXY_TARGET": f"http://127.0.0.1:{API_PORT}",
           "PLAYWRIGHT_BROWSERS_PATH": str(ROOT / "backend" / "data" / "playwright")}
    commands = {
        "api": ([sys.executable, "-m", "uvicorn", "z_operator.main:app", "--host", "127.0.0.1", "--port", str(API_PORT)], ROOT / "backend"),
        "worker": ([sys.executable, "-m", "z_operator.worker"], ROOT / "backend"),
        "web": (["node.exe", "node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", str(WEB_PORT), "--strictPort"], ROOT),
    }
    processes = []
    for name, (command, working_dir) in commands.items():
        output = stack.enter_context((STATE / f"smoke-{phase}-{name}.log").open("wb"))
        process = subprocess.Popen(command, cwd=working_dir, env=env, stdin=subprocess.DEVNULL,
                                   stdout=output, stderr=subprocess.STDOUT, creationflags=subprocess.CREATE_NO_WINDOW)
        stack.callback(stop, process)
        processes.append(process)
    wait_ready(client, processes)


def check_pairing_cli(workspace: str, account: dict[str, str], suffix: str) -> None:
    transcript = StringIO()
    keystore = STATE / f"smoke-companion-{suffix}.dpapi.json"
    cli_args = ["--origin", WEB, "--workspace", workspace, "--email", account["email"]]

    def approve_synthetic_pairing(_: str) -> str:
        return transcript.getvalue().rstrip().rsplit(" / ", 1)[1]

    with patch.dict(os.environ, {"ZO_NATIVE_KEYSTORE_PATH": str(keystore)}), patch("getpass.getpass", return_value=account["password"]):
        with patch.object(sys, "argv", ["pair_companion", "pair", *cli_args]), redirect_stdout(transcript), \
             patch("builtins.input", side_effect=approve_synthetic_pairing):
            manage_companion()
        if not keystore.is_file():
            raise RuntimeError("D1 pairing CLI failed to create its isolated DPAPI identity.")
        with patch.object(sys, "argv", ["pair_companion", "revoke", *cli_args]), redirect_stdout(transcript):
            manage_companion()
        if keystore.exists():
            raise RuntimeError("D1 revocation CLI left its isolated DPAPI identity in place.")


def main() -> None:
    if not (ROOT / "dist" / "index.html").is_file() or not (STATE / "postgres" / "postgresql.conf").is_file():
        raise SystemExit("Build the frontend and initialize the dedicated D1 cluster first.")
    with ExitStack() as stack:
        with httpx.Client(base_url=WEB, trust_env=False, timeout=2) as client:
            start(stack, "initial", client)
            spec = client.get("/api/v1/openapi.json").json()
            count = sum(method in {"get", "post", "put", "patch", "delete"} for operations in spec["paths"].values() for method in operations)
            assert count == 203, count
            suffix = secrets.token_hex(5)
            account = {"email": f"pilot-smoke-{suffix}@example.com", "password": secrets.token_urlsafe(24) + "!A7"}
            origin = {"Origin": WEB}
            client.post("/api/v1/auth/register", headers=origin, json={**account, "name": "Synthetic D1 smoke"}).raise_for_status()
            login = client.post("/api/v1/auth/login", headers=origin, json=account)
            login.raise_for_status()
            created = client.post("/api/v1/workspaces", headers={**origin, "X-CSRF-Token": login.json()["csrf_token"],
                                  "Idempotency-Key": str(uuid4())}, json={"name": f"D1 Smoke {suffix}", "kind": "individual"})
            created.raise_for_status()
            workspace = created.json()["id"]
            cookies = httpx.Cookies(client.cookies)
            check_pairing_cli(workspace, account, suffix)

    with ExitStack() as stack:
        with httpx.Client(base_url=WEB, trust_env=False, timeout=2, cookies=cookies) as client:
            start(stack, "restart", client)
            restored = client.get("/api/v1/auth/session", headers={"Origin": WEB})
            restored.raise_for_status()
            assert any(row["id"] == workspace for row in restored.json()["workspaces"])
    print("D1 compiled same-origin smoke passed: 203 operations, worker startup, pairing/revocation CLI, and restart persistence.")


if __name__ == "__main__":
    main()
