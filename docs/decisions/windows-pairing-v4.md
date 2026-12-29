# Windows pairing messages v4

Owner approval covers start, signed exchange and status checks between the popup and the Windows host. No REST, RunnerEnvelope, permission, or schema changes. Native frames use the existing host and v=4. The packaged client supports only the production pilot origin. No page may pass a URL to the signer.

- pairing.start takes workspace_id. Returns public_key and fingerprint for a fresh Ed25519 key. Only one pending local pairing is supported. An existing identity blocks replacement.
- pairing.exchange takes workspace_id, pairing_id, device_id, challenge and fingerprint after explicit approval. The host verifies the pending workspace and fingerprint, signs the existing runner v1 proof and POSTs directly to the pinned HTTPS service. Only a successful response for the same device can activate the protected local identity. No retries on ambiguous outcomes.
- pairing.check reads the existing authenticated runner messages endpoint with limit 1 and discards its contents. A 401 means expired or revoked. Offline checks never confirm an active session. No background renewal. Runner tokens last 24 hours. Revoke in Connections and forget locally before pairing again.
- Replies contain ok plus non-secret fields or a fixed error code. Never return a token, private key, signature or message content. Existing device.revoke only forgets local state. Server revocation requires the signed-in workspace UI.

The extension uses activeTab on the pilot Connections page. The user opens Pair new device and chooses Pair workspace in the popup. Compare the popup fingerprint with the web challenge before approving. Reopen the popup and finish within the server deadline. The popup reads only the approved challenge fields. Reopening the popup checks the saved session. The Windows host stores keys and tokens with per-user DPAPI. Device registration does not grant website permissions, run jobs or enable cloud inference.
