"""R0 protocol checks shared by the loopback transport and its tests."""
from __future__ import annotations

from uuid import UUID

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

from z_operator.api.security import canonical_json_bytes
from z_operator.contracts.runner import RunnerEnvelope


def verify_pairing_proof(
    *, workspace_id: UUID, pairing_id: UUID, challenge: str,
    public_key: str, signature: str, client_nonce: str,
) -> bool:
    if not public_key.startswith("ed25519:") or not signature.startswith("ed25519sig:"):
        return False
    try:
        key = Ed25519PublicKey.from_public_bytes(bytes.fromhex(public_key.removeprefix("ed25519:")))
        key.verify(
            bytes.fromhex(signature.removeprefix("ed25519sig:")),
            canonical_json_bytes({
                "purpose": "zoperator-runner-pairing-v1",
                "workspace_id": str(workspace_id),
                "pairing_id": str(pairing_id),
                "challenge": challenge,
                "public_key": public_key,
                "client_nonce": client_nonce,
            }),
        )
    except (ValueError, InvalidSignature):
        return False
    return True


def execution_scope_matches(message: RunnerEnvelope, live_scope: RunnerEnvelope) -> bool:
    """Compare a proposed scope with the authoritative scope in transport fixtures."""
    return (
        message.workspace_id == live_scope.workspace_id
        and message.device_id == live_scope.device_id
        and message.session_id == live_scope.session_id
        and message.run_id == live_scope.run_id
        and message.job_id == live_scope.job_id
        and message.fence == live_scope.fence
        and message.control_epoch == live_scope.control_epoch
    )
