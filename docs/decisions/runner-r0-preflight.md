# R0 runner protocol and environment

R0 uses the approved Document 05 §6.3 envelope for authenticated HTTP connection messages. The native browser and WebSocket transports remain R1 work. Browser fixtures use synthetic records only.

## P01 environment inventory

| Item | Observed |
|---|---|
| Host | Windows NT 10.0.26300.0, Intel Pentium Gold 7505, four logical processors |
| Memory | 7.73 GB total at B0. Current CIM read was denied. |
| Workspace disk | E: had 72,180,822,016 bytes free during R0 preflight |
| Runtime | Python 3.12.16, Node.js 24.18.0, npm 11.16.0, PostgreSQL 16.8 tools |
| Installed browsers | Chrome 159.0.8154.113 and Edge 159.0.4402.72 |

No browser workload was started. The headed workload benchmark remains part of R1 acceptance. Use one isolated context and one browser at a time on this host.

## Pairing and protocol

The device submits `ed25519:` followed by its 32 raw public-key bytes encoded as lowercase hex. The pairing UI shows the fingerprint derived from that submitted key. The backend requires the approved request and matching challenge before it accepts proof. The signature string is `ed25519sig:` followed by the raw signature encoded as hex. The signed input uses the existing canonical JSON serializer over `purpose` (`zoperator-runner-pairing-v1`), `workspace_id`, `pairing_id`, `challenge`, `public_key`, and `client_nonce`.

The challenge expires after ten minutes and can be exchanged once. Device tokens retain the existing expiry, rotation and revocation rules. Pre-R0 tokens require re-pairing because their issuance did not check a valid signature. Neither key material nor the token is recorded in the attempt journal.

R0 admits typed `hello` and `heartbeat` payloads only. It checks authenticated workspace/device, records the canonical envelope digest, and serializes sequence checks per device. An identical retry returns `duplicate`, a changed envelope at the same sequence is rejected and audited, and a gap returns the expected sequence. Outbound polling is empty in R0. Lease-aware action, observation, control and learning handlers, outbound replay, and the native transports remain gated.

The attempt journal stores only attempt IDs and `unknown` or `verified` state. A receipt is committed before execution may proceed. On reopen an unknown attempt cannot be reserved again. R1 must supply its private directory and independent observation before marking the receipt verified.

## Fixture and permission scope

`fixtures/browser_sites/synthetic-crm` contains three static pages with three invented enquiries, one missing amount, and no remote assets. R0 does not load those pages in a browser. Use a loopback server and a dedicated Playwright profile in R1. No personal profile, external site, application credential, or cloud service is part of the fixture. Explicit native host and extension permission review belongs to R2.

## Verification

From `backend`, `pytest -q -o addopts='' --tb=short tests/test_r0_runner_protocol.py tests/test_b4_guarded_execution.py::test_b4_sessions_forms_credentials_devices_runner_and_136_endpoint_inventory` passed all four cases. The isolated PostgreSQL case exercised approved and expired pairing, signature rejection, one-time exchange, cross-device denial, numeric sequence rejection, duplicate replay, sequence gaps and conflicts, token rotation, and revocation. The remaining cases used no database or browser and covered wire serialization, mocked stale fence/epoch checks, and journal reopen behavior.
