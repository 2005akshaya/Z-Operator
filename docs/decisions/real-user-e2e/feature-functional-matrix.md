# Feature coverage for the new browser journeys

The prior stabilization matrix supplies names and routes. No previous verdicts carry over. Journey IDs link to the [observations](real-user-journey-results.md). Open entries lack direct evidence in the new four suites. Broader integration and backend results are [reported separately](regression-test-results.md).

| ID | Feature | Routes | Exercised scope and limitations |
|---|---|---|---|
| **F01** | Smart Dashboard | `/dashboard` | A / Dashboard reached after authentication |
| **F02** | Natural Language Task Assistant | `/tasks`, `/tasks/new`, `/tasks/:id/edit` | B / New task, draft change and plan generation with synthetic planning |
| **F03** | Multilingual Voice Commands | `/tasks/new` (voice panel) | Open / No microphone or multilingual voice test |
| **F04** | Task Plan Preview | `/tasks/:id/plan` | B / Plan review and confirmation |
| **F05** | Live Browser View | `/runs`, `/runs/:id` | Open / No live browser streaming assertion |
| **F06** | Real-Time Execution Tracker | `/runs`, `/runs/:id` | B, C / Linked run and status checked, reconnect UX untested |
| **F07** | Manual Takeover & Task Controls | `/runs/:id` | Open / Manual takeover not exercised |
| **F08** | Human Approval Centre | `/approvals`, `/approvals/:id` | Open / Role assignment alone does not verify approval decisions |
| **F09** | Intelligent Form Filling | `/runs/:id/mappings` | Open / No external form submission |
| **F10** | Smart Data Extraction | `/datasets`, `/datasets/:id` | C / Controlled CRM rows and CSV |
| **F11** | Automated Report Generation | `/reports`, `/reports/:id` | B, C / XLSX signature and CSV contents |
| **F12** | No-Code Workflow Builder | `/workflows`, `/workflows/:id/edit` | C / Create, save, reload, validate, publish and draft |
| **F13** | Record & Automate | `/recordings`, `/recordings/:id`, `/extension-preview/record` | B / Consent and missing device guidance only |
| **F14** | Workflow Template Library | `/templates`, `/templates/:id` | B / Publish template, reuse not established |
| **F15** | Task Scheduling & Triggers | `/schedules`, `/schedules/:id` | C / Nine schedule scenarios including local worker execution |
| **F16** | Task History & Execution Replay | `/history`, `/history/:id` | B, C / Matching history and details, full replay not certified |
| **F17** | AI Model Selection | `/settings/models` | Open / Live inference disabled |
| **F18** | Secure Credential Vault | `/vault` | Open / No customer credential operation |
| **F19** | Smart Notifications | `/notifications`, `/settings/notifications` | Open / No notification delivery proof |
| **F20** | Team Workspace & Permissions | `/workspaces`, `/settings/team`, `/settings/roles`, `/audit` | D / Two users, invitation, roles, workspace switching and revocation |
| **F21** | Digital Employee Mode | `/employees`, `/employees/:id`, `/skills`, `/skills/:id` | E / Draft, edit, activate and pause |
| **F22** | Proactive Task Discovery | `/discovery` | Open / No discovery-to-acceptance test |
| **F23** | Goal-Based Continuous Monitoring | `/goals`, `/goals/:id` | F / Create, pause and resume, long-running behavior untested |
| **F24** | What-If Simulation & Dry Run | `/simulations/:id`, `/tasks/:id/plan` | B / See core suite for conditional simulation coverage |
| **F25** | Evidence-Based Task Verification | `/runs/:id/verification` | B / Evidence navigation, no independent truth check |
| **F26** | Intelligent Undo & Recovery | `/changes`, `/recoveries/:id` | H / Guarded recovery journey incomplete |
| **F27** | Teach-by-Correction | `/corrections`, `/corrections/:id` | B / Empty-state check only |
| **F28** | Multi-Agent Collaboration | `/runs/:id/agents` | Open / No multi-agent orchestration UI proof |
| **F29** | Smart Exception Inbox | `/exceptions`, `/exceptions/:id` | Open / No user resolution journey |
| **F30** | Automation ROI Intelligence | `/analytics`, `/analytics/baselines` | G / Baseline save and navigation, ROI accuracy untested |
