"""Pair or revoke the current Windows user's companion on a loopback pilot."""
from __future__ import annotations

import argparse
import getpass
import os
from pathlib import Path
from urllib.parse import urlsplit
from uuid import UUID, uuid4

import httpx
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from companion.keystore import CompanionIdentity, ProtectedKeyStore
from z_operator.api.security import canonical_json_bytes


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("pair", "revoke"))
    parser.add_argument("--origin", default="http://127.0.0.1:14173", help="The pilot frontend's same-origin address.")
    parser.add_argument("--workspace", type=UUID, required=True)
    parser.add_argument("--email", required=True)
    args = parser.parse_args()
    parsed = urlsplit(args.origin)
    if (parsed.scheme != "http" or parsed.hostname != "127.0.0.1" or parsed.port is None
        or args.origin != f"http://127.0.0.1:{parsed.port}"):
        raise SystemExit("Use the exact HTTP loopback origin for this local pilot.")
    path = Path(os.environ.get("ZO_NATIVE_KEYSTORE_PATH") or (
        Path.home() / "AppData" / "Local" / "z-operator" / "companion-identity.dpapi.json"
    ))
    store = ProtectedKeyStore(path)
    identity = store.load()
    if args.action == "pair" and identity is not None:
        raise SystemExit("A companion identity already exists for this user. Select a separate pilot keystore or revoke it first.")
    if args.action == "revoke" and (identity is None or identity.workspace_id != str(args.workspace) or identity.api_base_url != args.origin):
        raise SystemExit("The companion identity does not match this origin and workspace.")

    with httpx.Client(base_url=args.origin, follow_redirects=False, trust_env=False, timeout=10) as client:
        login = client.post("/api/v1/auth/login", headers={"Origin": args.origin}, json={
            "email": args.email, "password": getpass.getpass("Local Z-Operator password: "),
        })
        login.raise_for_status()
        csrf = login.json()["csrf_token"]
        base = f"/api/v1/workspaces/{args.workspace}"

        def headers() -> dict[str, str]:
            return {"Origin": args.origin, "X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4())}

        if args.action == "revoke":
            assert identity is not None
            response = client.delete(f"{base}/devices/{identity.device_id}", headers=headers())
            response.raise_for_status()
            store.wipe()
            print("Server token revoked and the companion keystore removed.")
            return

        key = Ed25519PrivateKey.generate()
        public_key = f"ed25519:{key.public_key().public_bytes_raw().hex()}"
        response = client.post(f"{base}/devices/pairings", headers=headers(), json={
            "kind": "companion", "name": "Windows local pilot", "public_key": public_key, "protocol_version": "1.0",
        })
        response.raise_for_status()
        request = response.json()
        fingerprint = request["fingerprint"]
        print(f"Verify the workspace and fingerprint before approving: {args.workspace} / {fingerprint}")
        if input("Type the full fingerprint to approve: ").strip() != fingerprint:
            raise SystemExit("Pairing was not approved.")
        endpoint = f"{base}/devices/pairings/{request['pairing_id']}"
        client.post(endpoint + "/approve", headers=headers(), json={}).raise_for_status()
        proof = {"challenge": request["challenge"], "public_key": public_key, "client_nonce": str(uuid4())}
        signed = canonical_json_bytes({**proof, "purpose": "zoperator-runner-pairing-v1",
                                       "workspace_id": str(args.workspace), "pairing_id": request["pairing_id"]})
        result = client.post(endpoint + "/exchange", json={**proof, "signature": f"ed25519sig:{key.sign(signed).hex()}"})
        result.raise_for_status()
        exchanged = result.json()
        store.save(CompanionIdentity(args.origin, str(args.workspace), exchanged["device_id"], fingerprint,
                                     key.private_bytes_raw().hex(), public_key, exchanged["token"]))
        print(f"Companion paired. Fingerprint {fingerprint}")


if __name__ == "__main__":
    main()
