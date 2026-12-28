# Remaining product and release gaps

**Public launch is on hold.** Rotate exposed hosted credentials before staging. Store secrets in the provider's secret store. Test the chosen staging project with no dependency on the developer PC. Screenshots remain local. Only sanitized summaries are included.

- Hosted HTTPS origin, private storage, verification and recovery mail, real email delivery, browser pairing, public registration safeguards and deployed restart recovery need staging verification. Local SMTP tests cannot establish external delivery. Login does not currently require verified email. Resolve the verification policy before opening registration. The current auth limiter is per process. Verify client identity behind the approved proxy and sustained behavior across instances.
- Invitation creation persists a hashed token. Manual delivery requires a configured mail transport. A transport failure after commit requires a new invitation. There is no durable mail outbox or delivery receipt.
- An embedded worker in a sleeping web process cannot guarantee timely execution. Document schedule misfires and measure queue delay through sleep and reactivation.
- The synthetic CRM run verifies a controlled local browser flow. Arbitrary customer sites, real provider inference, cloud sessions and interactive extension recording remain unverified. Do not enable synthetic fallback to compensate.
- No complete manual accessibility certification, load test, cross-browser compatibility matrix or live production data test. UI declaration counts are separate from click evidence. No claim of complete control coverage.
- A successful database-backed suite does not include the optional HKCU rehearsal. Run that only on an authorized Windows test profile.
- Before a release, review tenant-specific data repair needs and exercise backups and restore in a disposable environment. No data migration was performed on a live service.
