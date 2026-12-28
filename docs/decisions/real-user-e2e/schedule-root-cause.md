# Schedule creation

The original submit handler returned silently when workspace, version or name was missing. It also depended on the latest version being published. A newer draft could hide an eligible version. The former integration journey created schedules with fetch, so it missed the modal. No trace establishes which condition affected the original user.

The Schedules screen now distinguishes missing permission, an empty workflow catalog, loading problems and form errors. It preserves input after invalid submission and links to workflow creation. The catalog derives published versions independently of the newest draft. An operator still needs schedule.manage. Publishing requires a workflow editor and appropriate site scope. New schedules are disabled by default.

## Reproduce and verify

1. In a fresh test workspace explicitly assign Operator and Workflow Editor and authorize an isolated CRM site.
2. Open Schedules and submit a name before creating any workflow. Check inline guidance and zero creation requests.
3. Use Create workflow, edit and save the nodes, reload, validate and publish v1. Create v2 as a draft.
4. Select published v1. Enter 09:00 Asia/Kolkata, a future deadline and seven runs. Expect one 201, disabled state and persistence through sign-in and an API restart.
5. Verify a past time, invalid zone, preserved input, a valid one-time schedule and a signed-webhook schedule. Edit and cancel, change the misfire policy, toggle status and run the test trigger.
6. Enable a near-future one-time job. Verify one occurrence, the linked run row reaches Partial, CRM rows appear, and the downloaded CSV contains ENQ-101 and ENQ-102. The test site deliberately omits the second amount, so reporting full verification would be incorrect.

The automated reproduction is `npm run test:e2e:schedules`. The local worker and CRM are started by the harness. Never use a production workspace. See [network evidence](evidence/schedule-lifecycle.evidence.json).
