# Interaction coverage

The first table records checks in the four user-journey scripts. A successful action includes an observable consequence. The source inventory below is separate. See [test boundaries](real-user-journey-results.md).

| Context | User action | Observation | Suite |
|---|---|---|---|
| New workspace | Register and sign in, reload and sign out | Session established and cleared, invalid login rejected | Auth |
| Schedules | Submit without a workflow | Guidance appears and no create request leaves the browser | Schedule |
| Library and builder | Create, save, validate, publish, save newer draft | Published v1 remains available | Schedule |
| Schedule dialog | Submit recurring schedule | One POST returns 201 and a disabled item persists | Schedule |
| One-time dialog | Submit invalid time or zone | Visible error, input retained | Schedule |
| Webhook | Create signed trigger | Key shown once, checked browser storage for leaks | Schedule |
| Details | Cancel edit, update misfire policy | Time and max runs preserved | Schedule |
| Details | Enable, pause, resume and test | State feedback and a test trigger | Schedule |
| Occurrence | Open linked run and export | Partial run for the incomplete CRM, downloaded CSV contains ENQ-101 and ENQ-102 | Schedule |
| Team | Invite, accept in second browser, change roles and revoke | Membership updates and access is revoked | Workspace |
| Workspaces | Switch and reload | Active tenant retained, previous workspace content isolated | Workspace |
| Task | Save draft, review and confirm plan | Plan tied to saved revision, reviewed run starts | Core |
| History and reports | Open matching run and download XLSX | Run detail and ZIP file signature verified | Core |
| Workflow | Publish template and initiate recording | Template saved, unpaired browser guidance appears | Core |
| Employee | Create, edit, activate and pause | Saved step limit visible, status controls work | Core |
| Goal | Create, pause and resume | Monitor status changes | Core |
| ROI | Save baseline and return | Analytics page reached | Core |

## Source inventory

615 JSX declarations in src/app and src/features. These are source locations, not unique rendered controls. Dynamic maps can generate many instances. Custom components and runtime permission states may add controls. A dash means no literal destination was extracted. Each row has inventory-only status unless separately evidenced above. Line numbers refer to this review snapshot.

| Source | Line | JSX | Static label or hint | Destination |
|---|---:|---|---|---|
| src/app/AppShell.tsx | 207 | Link | (dynamic) | /dashboard |
| src/app/AppShell.tsx | 211 | IconButton | (dynamic) | - |
| src/app/AppShell.tsx | 221 | IconButton | Close navigation menu | - |
| src/app/AppShell.tsx | 230 | Link | (dynamic) | /workspaces |
| src/app/AppShell.tsx | 260 | NavLink | (dynamic) | - |
| src/app/AppShell.tsx | 287 | Link | Setup | /onboarding |
| src/app/AppShell.tsx | 299 | a | Skip to main content | #main-content |
| src/app/AppShell.tsx | 339 | IconButton | Open navigation menu | - |
| src/app/AppShell.tsx | 358 | Link | (dynamic) | /notifications |
| src/app/AppShell.tsx | 374 | button | Account menu | - |
| src/app/AppShell.tsx | 403 | Link | (dynamic) | /settings/profile |
| src/app/AppShell.tsx | 412 | Link | (dynamic) | /workspaces |
| src/app/AppShell.tsx | 421 | Link | (dynamic) | /onboarding |
| src/app/AppShell.tsx | 431 | button | (dynamic) | - |
| src/app/AppShell.tsx | 456 | Link | Open offline view | /offline |
| src/app/AppShell.tsx | 476 | button | Return to dev preview | - |
| src/app/AppShell.tsx | 504 | NavLink | (dynamic) | /dashboard |
| src/app/AppShell.tsx | 515 | NavLink | (dynamic) | /tasks |
| src/app/AppShell.tsx | 526 | NavLink | (dynamic) | /runs |
| src/app/AppShell.tsx | 537 | NavLink | (dynamic) | - |
| src/app/AppShell.tsx | 548 | button | (dynamic) | - |
| src/app/PreviewToolbar.tsx | 78 | select | Preview role persona | - |
| src/app/PreviewToolbar.tsx | 93 | select | Preview API scenario | - |
| src/app/PreviewToolbar.tsx | 109 | Link | (dynamic) | /offline |
| src/app/PreviewToolbar.tsx | 116 | Link | (dynamic) | /403 |
| src/app/PreviewToolbar.tsx | 123 | Link | Unsupported | /unsupported |
| src/app/PreviewToolbar.tsx | 127 | button | Switch to strict HttpApiClient (no fixture fallback) | - |
| src/app/RouteGuards.tsx | 63 | Button | Retry session check | - |
| src/app/RouteGuards.tsx | 75 | Button | Continue to sign in | - |
| src/features/analytics/AnalyticsPage.tsx | 127 | Select | Reporting period | - |
| src/features/analytics/AnalyticsPage.tsx | 140 | Button | Export summary | - |
| src/features/analytics/AnalyticsPage.tsx | 282 | Link | (dynamic) | /analytics/baselines |
| src/features/analytics/AnalyticsPage.tsx | 283 | Button | Add manual baseline | - |
| src/features/analytics/AnalyticsPage.tsx | 314 | Link | (dynamic) | /analytics/baselines |
| src/features/analytics/AnalyticsPage.tsx | 315 | Button | (dynamic) | - |
| src/features/analytics/AnalyticsPage.tsx | 426 | Button | Close | - |
| src/features/analytics/AnalyticsPage.tsx | 429 | Button | Generate export | - |
| src/features/analytics/AnalyticsPage.tsx | 440 | Select | Export format | - |
| src/features/analytics/BaselinesPage.tsx | 138 | Link | (dynamic) | /analytics |
| src/features/analytics/BaselinesPage.tsx | 139 | Button | Back to ROI | - |
| src/features/analytics/BaselinesPage.tsx | 144 | Button | New baseline | - |
| src/features/analytics/BaselinesPage.tsx | 172 | Button | Create first baseline | - |
| src/features/analytics/BaselinesPage.tsx | 214 | Button | Edit | - |
| src/features/analytics/BaselinesPage.tsx | 239 | Button | Cancel | - |
| src/features/analytics/BaselinesPage.tsx | 242 | Button | Save baseline | - |
| src/features/analytics/BaselinesPage.tsx | 254 | TextField | Baseline name | - |
| src/features/analytics/BaselinesPage.tsx | 261 | Select | Workflow scope | - |
| src/features/analytics/BaselinesPage.tsx | 271 | TextField | Manual minutes | - |
| src/features/analytics/BaselinesPage.tsx | 280 | TextField | Hourly rate (optional) | - |
| src/features/analytics/BaselinesPage.tsx | 287 | Select | Currency | - |
| src/features/analytics/BaselinesPage.tsx | 299 | TextField | Assumptions & measurement source | - |
| src/features/analytics/BaselinesPage.tsx | 316 | Button | Cancel | - |
| src/features/analytics/BaselinesPage.tsx | 319 | Button | Update baseline | - |
| src/features/analytics/BaselinesPage.tsx | 332 | TextField | Manual minutes | - |
| src/features/analytics/BaselinesPage.tsx | 341 | TextField | Hourly rate (optional) | - |
| src/features/analytics/BaselinesPage.tsx | 348 | Select | Currency | - |
| src/features/analytics/BaselinesPage.tsx | 360 | TextField | Assumptions & measurement source | - |
| src/features/approvals/ApprovalsPage.tsx | 216 | button | Pending | - |
| src/features/approvals/ApprovalsPage.tsx | 230 | button | History | - |
| src/features/approvals/ApprovalsPage.tsx | 262 | button | (dynamic) | - |
| src/features/approvals/ApprovalsPage.tsx | 380 | TextField | Decision reason | - |
| src/features/approvals/ApprovalsPage.tsx | 417 | Button | Request revision | - |
| src/features/approvals/ApprovalsPage.tsx | 427 | Button | Reject | - |
| src/features/approvals/ApprovalsPage.tsx | 437 | Button | Approve exact change | - |
| src/features/auth/AccountAccessPages.tsx | 158 | Button | Continue to sign in | - |
| src/features/auth/AccountAccessPages.tsx | 161 | Button | Verify email token | - |
| src/features/auth/AccountAccessPages.tsx | 168 | TextField | Full name | - |
| src/features/auth/AccountAccessPages.tsx | 182 | TextField | Work email | - |
| src/features/auth/AccountAccessPages.tsx | 196 | TextField | Password | - |
| src/features/auth/AccountAccessPages.tsx | 214 | Select | Preferred language | - |
| src/features/auth/AccountAccessPages.tsx | 224 | Select | Timezone | - |
| src/features/auth/AccountAccessPages.tsx | 237 | Button | Create account | - |
| src/features/auth/AccountAccessPages.tsx | 245 | Link | Sign in | /auth/login |
| src/features/auth/AccountAccessPages.tsx | 334 | Link | Enter reset token | /auth/reset |
| src/features/auth/AccountAccessPages.tsx | 340 | Link | Back to sign in | /auth/login |
| src/features/auth/AccountAccessPages.tsx | 350 | TextField | Email address | - |
| src/features/auth/AccountAccessPages.tsx | 365 | Button | Send recovery instructions | - |
| src/features/auth/AccountAccessPages.tsx | 373 | Link | Return to sign in | /auth/login |
| src/features/auth/AccountAccessPages.tsx | 498 | Link | Continue to sign in | /auth/login |
| src/features/auth/AccountAccessPages.tsx | 507 | TextField | Single-use reset token | - |
| src/features/auth/AccountAccessPages.tsx | 521 | TextField | New password | - |
| src/features/auth/AccountAccessPages.tsx | 540 | TextField | Confirm new password | - |
| src/features/auth/AccountAccessPages.tsx | 555 | Button | Update password | - |
| src/features/auth/AccountAccessPages.tsx | 649 | Link | Sign in | /auth/login |
| src/features/auth/AccountAccessPages.tsx | 658 | TextField | Verification token | - |
| src/features/auth/AccountAccessPages.tsx | 673 | Button | Verify email | - |
| src/features/auth/AuthLayout.tsx | 92 | button | Dev preview | - |
| src/features/auth/OnboardingPage.tsx | 255 | button | (dynamic) | - |
| src/features/auth/OnboardingPage.tsx | 304 | TextField | e.g. Northstar Operations | - |
| src/features/auth/OnboardingPage.tsx | 321 | RadioCardGroup | (dynamic) | - |
| src/features/auth/OnboardingPage.tsx | 341 | Button | (dynamic) | - |
| src/features/auth/OnboardingPage.tsx | 346 | Button | Manage all workspaces | - |
| src/features/auth/OnboardingPage.tsx | 465 | Button | Enable Operator & Editor roles | - |
| src/features/auth/OnboardingPage.tsx | 479 | Button | Back | - |
| src/features/auth/OnboardingPage.tsx | 482 | Button | Continue to device pairing | - |
| src/features/auth/OnboardingPage.tsx | 508 | TextField | Companion Ed25519 public key | - |
| src/features/auth/OnboardingPage.tsx | 518 | Button | Generate pairing challenge | - |
| src/features/auth/OnboardingPage.tsx | 527 | Button | Skip pairing for now | - |
| src/features/auth/OnboardingPage.tsx | 560 | TextField | Confirm displayed device fingerprint | - |
| src/features/auth/OnboardingPage.tsx | 568 | Button | Approve pairing | - |
| src/features/auth/OnboardingPage.tsx | 571 | Button | Cancel challenge | - |
| src/features/auth/OnboardingPage.tsx | 614 | Button | Enable Operator & Editor roles | - |
| src/features/auth/OnboardingPage.tsx | 628 | Button | Back | - |
| src/features/auth/OnboardingPage.tsx | 631 | Button | Review site scope | - |
| src/features/auth/OnboardingPage.tsx | 697 | Button | Enable Operator & Editor roles | - |
| src/features/auth/OnboardingPage.tsx | 711 | Button | Back | - |
| src/features/auth/OnboardingPage.tsx | 714 | Button | Enter workspace | - |
| src/features/auth/SignInPage.tsx | 153 | TextField | Email address | - |
| src/features/auth/SignInPage.tsx | 168 | TextField | Password | - |
| src/features/auth/SignInPage.tsx | 183 | Link | Forgot password? | /auth/recovery |
| src/features/auth/SignInPage.tsx | 192 | Button | Sign in | - |
| src/features/auth/SignInPage.tsx | 205 | Button | Create workspace | - |
| src/features/auth/WorkspacesPage.tsx | 154 | Button | Accept invitation | - |
| src/features/auth/WorkspacesPage.tsx | 165 | Button | Create workspace | - |
| src/features/auth/WorkspacesPage.tsx | 194 | Button | Create your first workspace | - |
| src/features/auth/WorkspacesPage.tsx | 204 | Button | Accept invitation | - |
| src/features/auth/WorkspacesPage.tsx | 264 | Button | Open active workspace | - |
| src/features/auth/WorkspacesPage.tsx | 268 | Button | (dynamic) | - |
| src/features/auth/WorkspacesPage.tsx | 292 | Button | Cancel | - |
| src/features/auth/WorkspacesPage.tsx | 295 | Button | Create workspace | - |
| src/features/auth/WorkspacesPage.tsx | 308 | TextField | Workspace name | - |
| src/features/auth/WorkspacesPage.tsx | 320 | RadioCardGroup | (dynamic) | - |
| src/features/auth/WorkspacesPage.tsx | 348 | Button | Cancel | - |
| src/features/auth/WorkspacesPage.tsx | 355 | Button | Join workspace | - |
| src/features/auth/WorkspacesPage.tsx | 368 | TextField | Invitation token | - |
| src/features/dashboard/DashboardPage.tsx | 234 | select | Reporting period | - |
| src/features/dashboard/DashboardPage.tsx | 244 | Button | New task | - |
| src/features/dashboard/DashboardPage.tsx | 263 | Link | Assign operational roles | /settings/team |
| src/features/dashboard/DashboardPage.tsx | 288 | Link | Inspect quotas | /settings/models |
| src/features/dashboard/DashboardPage.tsx | 440 | Link | (dynamic) | - |
| src/features/dashboard/DashboardPage.tsx | 484 | Link | View all runs | /runs |
| src/features/dashboard/DashboardPage.tsx | 506 | Button | Create your first task | - |
| src/features/dashboard/DashboardPage.tsx | 533 | Link | (dynamic) | - |
| src/features/datasets/DatasetsPage.tsx | 180 | select | Select dataset | - |
| src/features/datasets/DatasetsPage.tsx | 196 | Button | Generate report | - |
| src/features/datasets/DatasetsPage.tsx | 226 | Button | Create extraction task | - |
| src/features/datasets/DatasetsPage.tsx | 284 | Button | Inspect verification | - |
| src/features/datasets/DatasetsPage.tsx | 301 | Button | Status: | - |
| src/features/datasets/DatasetsPage.tsx | 304 | Button | Verification: | - |
| src/features/datasets/DatasetsPage.tsx | 307 | Button | Fields | - |
| src/features/datasets/DatasetsPage.tsx | 333 | Button | Reset filters | - |
| src/features/datasets/DatasetsPage.tsx | 391 | Button | Previous | - |
| src/features/datasets/DatasetsPage.tsx | 400 | Button | Next | - |
| src/features/exceptions/ExceptionsPage.tsx | 208 | Button | Changes & recovery | - |
| src/features/exceptions/ExceptionsPage.tsx | 234 | Button | Inspect change receipts | - |
| src/features/exceptions/ExceptionsPage.tsx | 252 | button | (dynamic) | - |
| src/features/exceptions/ExceptionsPage.tsx | 278 | button | (dynamic) | - |
| src/features/exceptions/ExceptionsPage.tsx | 307 | Button | Request reconciliation | - |
| src/features/exceptions/ExceptionsPage.tsx | 391 | Select | (dynamic) | - |
| src/features/exceptions/ExceptionsPage.tsx | 404 | TextField | e.g. SUP-0412 | - |
| src/features/exceptions/ExceptionsPage.tsx | 414 | TextField | Resolution audit note (optional) | - |
| src/features/exceptions/ExceptionsPage.tsx | 425 | Button | Request reconciliation | - |
| src/features/exceptions/ExceptionsPage.tsx | 438 | Button | Apply known input | - |
| src/features/exceptions/ExceptionsPage.tsx | 454 | Button | Retry item | - |
| src/features/exceptions/ExceptionsPage.tsx | 471 | Button | Skip item | - |
| src/features/exceptions/ExceptionsPage.tsx | 486 | Button | View run evidence | - |
| src/features/exceptions/ExceptionsPage.tsx | 538 | Button | Open guarded recovery | - |
| src/features/exceptions/GuardedRecoveryPage.tsx | 220 | Button | Exception inbox | - |
| src/features/exceptions/GuardedRecoveryPage.tsx | 246 | Button | View run history | - |
| src/features/exceptions/GuardedRecoveryPage.tsx | 264 | button | (dynamic) | - |
| src/features/exceptions/GuardedRecoveryPage.tsx | 377 | Button | Open compensating run | - |
| src/features/exceptions/GuardedRecoveryPage.tsx | 399 | Button | Create recovery preview | - |
| src/features/exceptions/GuardedRecoveryPage.tsx | 410 | Button | Execute compensation | - |
| src/features/exceptions/GuardedRecoveryPage.tsx | 422 | Button | View original evidence | - |
| src/features/exceptions/GuardedRecoveryPage.tsx | 434 | Button | Reject recovery | - |
| src/features/extension/ExtensionPreviewPage.tsx | 353 | Button | Pair companion | - |
| src/features/extension/ExtensionPreviewPage.tsx | 362 | Button | (dynamic) | - |
| src/features/extension/ExtensionPreviewPage.tsx | 425 | Button | (dynamic) | - |
| src/features/extension/ExtensionPreviewPage.tsx | 434 | Button | Take over | - |
| src/features/extension/ExtensionPreviewPage.tsx | 444 | Button | Cancel run | - |
| src/features/extension/ExtensionPreviewPage.tsx | 454 | Link | (dynamic) | - |
| src/features/extension/ExtensionPreviewPage.tsx | 455 | Button | Open full run | - |
| src/features/extension/ExtensionPreviewPage.tsx | 506 | Button | Stop recording | - |
| src/features/extension/ExtensionPreviewPage.tsx | 517 | Button | Start opt-in recording | - |
| src/features/extension/ExtensionPreviewPage.tsx | 528 | Link | (dynamic) | /recordings |
| src/features/extension/ExtensionPreviewPage.tsx | 529 | Button | Review captured steps | - |
| src/features/extension/ExtensionPreviewPage.tsx | 533 | Button | Revoke tab permission | - |
| src/features/extension/ExtensionPreviewPage.tsx | 562 | TextField | Task name | - |
| src/features/extension/ExtensionPreviewPage.tsx | 567 | Select | Approved site | - |
| src/features/extension/ExtensionPreviewPage.tsx | 582 | Button | Save draft task | - |
| src/features/extension/ExtensionPreviewPage.tsx | 592 | Link | (dynamic) | - |
| src/features/extension/ExtensionPreviewPage.tsx | 593 | Button | Review plan in web console | - |
| src/features/extension/ExtensionPreviewPage.tsx | 621 | NavLink | (dynamic) | - |
| src/features/history/HistoryReplayPage.tsx | 269 | Button | Rerun reviewed plan | - |
| src/features/history/HistoryReplayPage.tsx | 301 | Button | Create a task | - |
| src/features/history/HistoryReplayPage.tsx | 317 | select | Filter period | - |
| src/features/history/HistoryReplayPage.tsx | 333 | select | Filter run state | - |
| src/features/history/HistoryReplayPage.tsx | 355 | Button | Show all runs | - |
| src/features/history/HistoryReplayPage.tsx | 374 | button | (dynamic) | - |
| src/features/history/HistoryReplayPage.tsx | 457 | input | Replay timeline scrubber | - |
| src/features/history/HistoryReplayPage.tsx | 476 | Button | Previous | - |
| src/features/history/HistoryReplayPage.tsx | 487 | Button | (dynamic) | - |
| src/features/history/HistoryReplayPage.tsx | 501 | Button | Next | - |
| src/features/history/HistoryReplayPage.tsx | 569 | Button | View evidence | - |
| src/features/history/HistoryReplayPage.tsx | 576 | Button | Download report | - |
| src/features/history/VerificationEvidencePage.tsx | 160 | Button | Back to replay | - |
| src/features/history/VerificationEvidencePage.tsx | 167 | Button | Run read-only recheck | - |
| src/features/history/VerificationEvidencePage.tsx | 282 | Button | Inspect receipt | - |
| src/features/intelligence/CorrectionsPage.tsx | 291 | Button | (dynamic) | - |
| src/features/intelligence/CorrectionsPage.tsx | 300 | Button | (dynamic) | - |
| src/features/intelligence/CorrectionsPage.tsx | 337 | Button | (dynamic) | - |
| src/features/intelligence/CorrectionsPage.tsx | 387 | input | (dynamic) | - |
| src/features/intelligence/CorrectionsPage.tsx | 408 | input | (dynamic) | - |
| src/features/intelligence/CorrectionsPage.tsx | 420 | Select | Source run | - |
| src/features/intelligence/CorrectionsPage.tsx | 437 | Select | Persistence | - |
| src/features/intelligence/CorrectionsPage.tsx | 451 | Input | Scope | - |
| src/features/intelligence/CorrectionsPage.tsx | 457 | Input | Site origin | - |
| src/features/intelligence/CorrectionsPage.tsx | 466 | Button | Propose correction | - |
| src/features/intelligence/CorrectionsPage.tsx | 475 | Button | One-time fix only | - |
| src/features/intelligence/CorrectionsPage.tsx | 499 | button | (dynamic) | - |
| src/features/intelligence/CorrectionsPage.tsx | 572 | Button | (dynamic) | - |
| src/features/intelligence/CorrectionsPage.tsx | 581 | Button | (dynamic) | - |
| src/features/intelligence/CorrectionsPage.tsx | 595 | Button | (dynamic) | - |
| src/features/intelligence/CorrectionsPage.tsx | 609 | Button | (dynamic) | - |
| src/features/intelligence/CorrectionsPage.tsx | 621 | Link | (dynamic) | - |
| src/features/intelligence/DiscoveryPage.tsx | 303 | Button | (dynamic) | - |
| src/features/intelligence/DiscoveryPage.tsx | 359 | Button | (dynamic) | - |
| src/features/intelligence/DiscoveryPage.tsx | 421 | Link | (dynamic) | - |
| src/features/intelligence/DiscoveryPage.tsx | 431 | Button | Accept as draft | - |
| src/features/intelligence/DiscoveryPage.tsx | 439 | Button | Dismiss | - |
| src/features/intelligence/DiscoveryPage.tsx | 458 | Button | Withdraw discovery consent | - |
| src/features/intelligence/DiscoveryPage.tsx | 475 | Link | (dynamic) | /goals |
| src/features/intelligence/DiscoveryPage.tsx | 492 | Button | Create goal monitor | - |
| src/features/intelligence/DiscoveryPage.tsx | 594 | Button | (dynamic) | - |
| src/features/intelligence/DiscoveryPage.tsx | 603 | Button | (dynamic) | - |
| src/features/intelligence/DiscoveryPage.tsx | 612 | Button | (dynamic) | - |
| src/features/intelligence/DiscoveryPage.tsx | 639 | input | (dynamic) | - |
| src/features/intelligence/EmployeesPage.tsx | 342 | Button | (dynamic) | - |
| src/features/intelligence/EmployeesPage.tsx | 347 | Button | (dynamic) | - |
| src/features/intelligence/EmployeesPage.tsx | 396 | Button | New employee | - |
| src/features/intelligence/EmployeesPage.tsx | 436 | Button | Review scope | - |
| src/features/intelligence/EmployeesPage.tsx | 445 | Button | (dynamic) | - |
| src/features/intelligence/EmployeesPage.tsx | 458 | Button | (dynamic) | - |
| src/features/intelligence/EmployeesPage.tsx | 466 | Button | (dynamic) | - |
| src/features/intelligence/EmployeesPage.tsx | 479 | Button | (dynamic) | - |
| src/features/intelligence/EmployeesPage.tsx | 552 | Link | Manage skill versions | /skills |
| src/features/intelligence/EmployeesPage.tsx | 566 | Link | (dynamic) | - |
| src/features/intelligence/EmployeesPage.tsx | 639 | Link | (dynamic) | - |
| src/features/intelligence/EmployeesPage.tsx | 673 | Link | (dynamic) | - |
| src/features/intelligence/EmployeesPage.tsx | 708 | Button | Review versions | - |
| src/features/intelligence/EmployeesPage.tsx | 739 | Input | Duty name | - |
| src/features/intelligence/EmployeesPage.tsx | 746 | Textarea | Scoped objective | - |
| src/features/intelligence/EmployeesPage.tsx | 755 | Select | Workflow version | - |
| src/features/intelligence/EmployeesPage.tsx | 769 | Select | Approved site origin | - |
| src/features/intelligence/EmployeesPage.tsx | 783 | Input | Check budget | - |
| src/features/intelligence/EmployeesPage.tsx | 791 | Input | Max steps | - |
| src/features/intelligence/EmployeesPage.tsx | 799 | Input | Max items | - |
| src/features/intelligence/EmployeesPage.tsx | 809 | Button | Cancel | - |
| src/features/intelligence/EmployeesPage.tsx | 812 | Button | Create draft duty | - |
| src/features/intelligence/EmployeesPage.tsx | 828 | Input | Duty name | - |
| src/features/intelligence/EmployeesPage.tsx | 834 | Textarea | Scoped objective | - |
| src/features/intelligence/EmployeesPage.tsx | 842 | Input | Max steps | - |
| src/features/intelligence/EmployeesPage.tsx | 850 | Input | Max items | - |
| src/features/intelligence/EmployeesPage.tsx | 860 | Button | Cancel | - |
| src/features/intelligence/EmployeesPage.tsx | 863 | Button | Save duty | - |
| src/features/intelligence/SkillsPage.tsx | 337 | Button | (dynamic) | - |
| src/features/intelligence/SkillsPage.tsx | 342 | Button | (dynamic) | - |
| src/features/intelligence/SkillsPage.tsx | 400 | Button | New skill | - |
| src/features/intelligence/SkillsPage.tsx | 420 | button | (dynamic) | - |
| src/features/intelligence/SkillsPage.tsx | 445 | button | (dynamic) | - |
| src/features/intelligence/SkillsPage.tsx | 489 | Button | (dynamic) | - |
| src/features/intelligence/SkillsPage.tsx | 501 | Button | (dynamic) | - |
| src/features/intelligence/SkillsPage.tsx | 512 | Button | (dynamic) | - |
| src/features/intelligence/SkillsPage.tsx | 597 | Button | (dynamic) | - |
| src/features/intelligence/SkillsPage.tsx | 607 | Button | (dynamic) | - |
| src/features/intelligence/SkillsPage.tsx | 651 | Input | Skill name | - |
| src/features/intelligence/SkillsPage.tsx | 658 | Select | Approved site origin | - |
| src/features/intelligence/SkillsPage.tsx | 670 | Textarea | Initial rule summary | - |
| src/features/intelligence/SkillsPage.tsx | 678 | Button | Cancel | - |
| src/features/intelligence/SkillsPage.tsx | 681 | Button | Create draft skill | - |
| src/features/intelligence/SkillsPage.tsx | 702 | Input | Task kind | - |
| src/features/intelligence/SkillsPage.tsx | 708 | Input | Affected fields (comma-separated) | - |
| src/features/intelligence/SkillsPage.tsx | 714 | Textarea | Deterministic rule summary | - |
| src/features/intelligence/SkillsPage.tsx | 723 | Button | Cancel | - |
| src/features/intelligence/SkillsPage.tsx | 726 | Button | Create draft version | - |
| src/features/notifications/NotificationPrefsPage.tsx | 73 | Link | (dynamic) | /notifications |
| src/features/notifications/NotificationPrefsPage.tsx | 74 | Button | Back to inbox | - |
| src/features/notifications/NotificationPrefsPage.tsx | 118 | Select | (dynamic) | - |
| src/features/notifications/NotificationPrefsPage.tsx | 137 | Button | (dynamic) | - |
| src/features/notifications/NotificationsPage.tsx | 119 | Button | Mark all read | - |
| src/features/notifications/NotificationsPage.tsx | 128 | Link | (dynamic) | /settings/notifications |
| src/features/notifications/NotificationsPage.tsx | 129 | Button | Preferences | - |
| src/features/notifications/NotificationsPage.tsx | 138 | Button | All | - |
| src/features/notifications/NotificationsPage.tsx | 147 | Button | Unread | - |
| src/features/notifications/NotificationsPage.tsx | 201 | Link | (dynamic) | - |
| src/features/notifications/NotificationsPage.tsx | 202 | Button | Open | - |
| src/features/notifications/NotificationsPage.tsx | 208 | Button | Mark read | - |
| src/features/operate/GoalsPage.tsx | 180 | Button | New goal | - |
| src/features/operate/GoalsPage.tsx | 211 | Button | New goal | - |
| src/features/operate/GoalsPage.tsx | 227 | button | (dynamic) | - |
| src/features/operate/GoalsPage.tsx | 383 | Button | Pause | - |
| src/features/operate/GoalsPage.tsx | 393 | Button | Resume monitor | - |
| src/features/operate/GoalsPage.tsx | 403 | Button | Stop monitor | - |
| src/features/operate/GoalsPage.tsx | 427 | Button | Create workflow | - |
| src/features/operate/GoalsPage.tsx | 441 | Select | Published workflow version | - |
| src/features/operate/GoalsPage.tsx | 447 | Input | Goal name | - |
| src/features/operate/GoalsPage.tsx | 455 | Input | Output field | - |
| src/features/operate/GoalsPage.tsx | 456 | Select | Comparator | - |
| src/features/operate/GoalsPage.tsx | 468 | Input | Target value | - |
| src/features/operate/GoalsPage.tsx | 471 | Input | Interval (min) | - |
| src/features/operate/GoalsPage.tsx | 479 | Input | Deadline | - |
| src/features/operate/GoalsPage.tsx | 480 | Input | Max checks | - |
| src/features/operate/GoalsPage.tsx | 490 | Button | Cancel | - |
| src/features/operate/GoalsPage.tsx | 493 | Button | Create goal | - |
| src/features/operate/SchedulesPage.tsx | 390 | Button | New schedule | - |
| src/features/operate/SchedulesPage.tsx | 415 | Button | Manage team roles | - |
| src/features/operate/SchedulesPage.tsx | 429 | Button | (dynamic) | - |
| src/features/operate/SchedulesPage.tsx | 464 | Button | New schedule | - |
| src/features/operate/SchedulesPage.tsx | 476 | Button | Go to Workflow library | - |
| src/features/operate/SchedulesPage.tsx | 559 | button | (dynamic) | - |
| src/features/operate/SchedulesPage.tsx | 606 | Button | (dynamic) | - |
| src/features/operate/SchedulesPage.tsx | 623 | Button | (dynamic) | - |
| src/features/operate/SchedulesPage.tsx | 636 | Input | Schedule name | - |
| src/features/operate/SchedulesPage.tsx | 642 | Input | Workflow version | - |
| src/features/operate/SchedulesPage.tsx | 647 | Input | Trigger | - |
| src/features/operate/SchedulesPage.tsx | 654 | Input | Run date | - |
| src/features/operate/SchedulesPage.tsx | 663 | Input | Time | - |
| src/features/operate/SchedulesPage.tsx | 669 | Select | Timezone | - |
| src/features/operate/SchedulesPage.tsx | 683 | Input | End date | - |
| src/features/operate/SchedulesPage.tsx | 690 | Input | Max runs | - |
| src/features/operate/SchedulesPage.tsx | 708 | Select | Missed run policy | - |
| src/features/operate/SchedulesPage.tsx | 746 | Button | Cancel edits | - |
| src/features/operate/SchedulesPage.tsx | 759 | Button | Save schedule | - |
| src/features/operate/SchedulesPage.tsx | 766 | Button | Test trigger (dry-run) | - |
| src/features/operate/SchedulesPage.tsx | 776 | Button | Rotate webhook key | - |
| src/features/operate/SchedulesPage.tsx | 838 | Button | Create workflow | - |
| src/features/operate/SchedulesPage.tsx | 853 | Input | Schedule name | - |
| src/features/operate/SchedulesPage.tsx | 863 | Select | Published workflow version | - |
| src/features/operate/SchedulesPage.tsx | 882 | Select | Trigger type | - |
| src/features/operate/SchedulesPage.tsx | 902 | Input | Time (HH:MM) | - |
| src/features/operate/SchedulesPage.tsx | 912 | Input | Trigger intake | - |
| src/features/operate/SchedulesPage.tsx | 918 | Input | Run date | - |
| src/features/operate/SchedulesPage.tsx | 927 | Input | Timezone | - |
| src/features/operate/SchedulesPage.tsx | 935 | Input | Max runs (single) | - |
| src/features/operate/SchedulesPage.tsx | 939 | Input | Timezone | - |
| src/features/operate/SchedulesPage.tsx | 947 | Input | End date | - |
| src/features/operate/SchedulesPage.tsx | 956 | Input | Max runs (finite) | - |
| src/features/operate/SchedulesPage.tsx | 970 | Input | Timezone | - |
| src/features/operate/SchedulesPage.tsx | 978 | Input | Max runs (finite) | - |
| src/features/operate/SchedulesPage.tsx | 1004 | Button | Cancel | - |
| src/features/operate/SchedulesPage.tsx | 1014 | Button | Create schedule | - |
| src/features/operate/SchedulesPage.tsx | 1046 | Button | I have copied this key | - |
| src/features/reports/ReportsPage.tsx | 252 | Button | Generate report | - |
| src/features/reports/ReportsPage.tsx | 286 | Button | Create a task | - |
| src/features/reports/ReportsPage.tsx | 304 | button | (dynamic) | - |
| src/features/reports/ReportsPage.tsx | 325 | Select | Dataset | - |
| src/features/reports/ReportsPage.tsx | 345 | TextField | Output fields | - |
| src/features/reports/ReportsPage.tsx | 368 | input | (dynamic) | - |
| src/features/reports/ReportsPage.tsx | 384 | Button | Generate | - |
| src/features/reports/ReportsPage.tsx | 418 | button | (dynamic) | - |
| src/features/reports/ReportsPage.tsx | 438 | Button | (dynamic) | - |
| src/features/reports/ReportsPage.tsx | 537 | Button | Download | - |
| src/features/reports/ReportsPage.tsx | 548 | Button | View evidence | - |
| src/features/runs/AgentSubtasksPage.tsx | 180 | Select | Select run to inspect specialist agents | - |
| src/features/runs/AgentSubtasksPage.tsx | 193 | Button | (dynamic) | - |
| src/features/runs/AgentSubtasksPage.tsx | 198 | Button | (dynamic) | - |
| src/features/runs/AgentSubtasksPage.tsx | 257 | button | (dynamic) | - |
| src/features/runs/AgentSubtasksPage.tsx | 282 | button | (dynamic) | - |
| src/features/runs/AgentSubtasksPage.tsx | 391 | Link | Open full verification | - |
| src/features/runs/AgentSubtasksPage.tsx | 437 | input | (dynamic) | - |
| src/features/runs/AgentSubtasksPage.tsx | 457 | input | (dynamic) | - |
| src/features/runs/AgentSubtasksPage.tsx | 469 | Select | Persistence | - |
| src/features/runs/AgentSubtasksPage.tsx | 482 | Input | Scope | - |
| src/features/runs/AgentSubtasksPage.tsx | 490 | Button | Propose correction | - |
| src/features/runs/AgentSubtasksPage.tsx | 499 | Button | One-time fix only | - |
| src/features/runs/AgentSubtasksPage.tsx | 512 | Link | Queue | /corrections |
| src/features/runs/FormMappingPage.tsx | 206 | Button | Back to run | - |
| src/features/runs/FormMappingPage.tsx | 214 | Button | Open approval | - |
| src/features/runs/FormMappingPage.tsx | 255 | Button | Return to run | - |
| src/features/runs/FormMappingPage.tsx | 333 | Select | (dynamic) | - |
| src/features/runs/FormMappingPage.tsx | 346 | Button | Confirm mapping | - |
| src/features/runs/FormMappingPage.tsx | 359 | Button | Reject | - |
| src/features/runs/FormMappingPage.tsx | 408 | Button | Submit requires approval | - |
| src/features/runs/LiveRunPage.tsx | 417 | Button | New task | - |
| src/features/runs/LiveRunPage.tsx | 427 | Button | Open tasks | - |
| src/features/runs/LiveRunPage.tsx | 464 | button | (dynamic) | - |
| src/features/runs/LiveRunPage.tsx | 523 | Button | Resume | - |
| src/features/runs/LiveRunPage.tsx | 534 | Button | Pause | - |
| src/features/runs/LiveRunPage.tsx | 552 | Button | Hand back | - |
| src/features/runs/LiveRunPage.tsx | 562 | Button | Take over | - |
| src/features/runs/LiveRunPage.tsx | 573 | Button | Cancel run | - |
| src/features/runs/LiveRunPage.tsx | 602 | Button | Refresh snapshot | - |
| src/features/runs/LiveRunPage.tsx | 618 | Button | Review mappings ( missing) | - |
| src/features/runs/LiveRunPage.tsx | 622 | Button | Open approval | - |
| src/features/runs/LiveRunPage.tsx | 677 | Button | (dynamic) | - |
| src/features/runs/LiveRunPage.tsx | 687 | Button | Auth handoff | - |
| src/features/runs/LiveRunPage.tsx | 854 | Button | Simulate next live event (seq +1) | - |
| src/features/runs/LiveRunPage.tsx | 877 | Button | Refresh snapshot | - |
| src/features/runs/LiveRunPage.tsx | 899 | button | (dynamic) | - |
| src/features/runs/LiveRunPage.tsx | 982 | Button | Open form mapping review | - |
| src/features/runs/LiveRunPage.tsx | 1108 | Link | (dynamic) | - |
| src/features/runs/LiveRunPage.tsx | 1116 | Link | (dynamic) | /approvals |
| src/features/settings/AuditLogPage.tsx | 44 | Select | Filter audit events by resource kind | - |
| src/features/settings/ConnectionsPage.tsx | 170 | Link | (dynamic) | /extension-preview/pair |
| src/features/settings/ConnectionsPage.tsx | 171 | Button | MV3 extension scaffold | - |
| src/features/settings/ConnectionsPage.tsx | 175 | Button | Pair new device | - |
| src/features/settings/ConnectionsPage.tsx | 268 | Button | Revoke | - |
| src/features/settings/ConnectionsPage.tsx | 312 | Button | Manual auth handoff | - |
| src/features/settings/ConnectionsPage.tsx | 321 | Link | (dynamic) | - |
| src/features/settings/ConnectionsPage.tsx | 322 | Button | Open run | - |
| src/features/settings/ConnectionsPage.tsx | 346 | TextField | Device name | - |
| src/features/settings/ConnectionsPage.tsx | 352 | Select | Device type | - |
| src/features/settings/ConnectionsPage.tsx | 362 | TextField | Companion public key | - |
| src/features/settings/ConnectionsPage.tsx | 371 | Button | Create pairing challenge | - |
| src/features/settings/ConnectionsPage.tsx | 406 | input | (dynamic) | - |
| src/features/settings/ConnectionsPage.tsx | 414 | Button | Approve pairing | - |
| src/features/settings/ConnectionsPage.tsx | 428 | Button | Complete signed key exchange | - |
| src/features/settings/GovernanceNav.tsx | 28 | NavLink | (dynamic) | - |
| src/features/settings/ModelsSettingsPage.tsx | 167 | Button | Save preference | - |
| src/features/settings/ModelsSettingsPage.tsx | 205 | RadioCardGroup | (dynamic) | - |
| src/features/settings/ModelsSettingsPage.tsx | 231 | Select | Explicit eligible model | - |
| src/features/settings/ModelsSettingsPage.tsx | 287 | Button | Verify | - |
| src/features/settings/ModelsSettingsPage.tsx | 299 | Button | (dynamic) | - |
| src/features/settings/ModelsSettingsPage.tsx | 354 | Link | (dynamic) | - |
| src/features/settings/ModelsSettingsPage.tsx | 355 | Button | Inspect model route | - |
| src/features/settings/ProfileSettingsPage.tsx | 83 | TextField | Full name | - |
| src/features/settings/ProfileSettingsPage.tsx | 89 | TextField | Email address | - |
| src/features/settings/ProfileSettingsPage.tsx | 96 | Select | Interface language | - |
| src/features/settings/ProfileSettingsPage.tsx | 106 | TextField | Preferred timezone | - |
| src/features/settings/ProfileSettingsPage.tsx | 113 | Button | Save profile | - |
| src/features/settings/ProfileSettingsPage.tsx | 145 | Button | Renew session | - |
| src/features/settings/ProfileSettingsPage.tsx | 154 | Button | Sign out | - |
| src/features/settings/RolesSettingsPage.tsx | 133 | Button | New custom role | - |
| src/features/settings/RolesSettingsPage.tsx | 180 | Button | Edit | - |
| src/features/settings/RolesSettingsPage.tsx | 221 | Button | Cancel | - |
| src/features/settings/RolesSettingsPage.tsx | 230 | Button | (dynamic) | - |
| src/features/settings/RolesSettingsPage.tsx | 244 | TextField | Role label | - |
| src/features/settings/RolesSettingsPage.tsx | 251 | TextField | Description | - |
| src/features/settings/RolesSettingsPage.tsx | 265 | input | (dynamic) | - |
| src/features/settings/SecurityPrivacyPage.tsx | 270 | Button | Add site | - |
| src/features/settings/SecurityPrivacyPage.tsx | 308 | Button | (dynamic) | - |
| src/features/settings/SecurityPrivacyPage.tsx | 328 | Button | New snapshot | - |
| src/features/settings/SecurityPrivacyPage.tsx | 381 | Select | Default data classification | - |
| src/features/settings/SecurityPrivacyPage.tsx | 393 | TextField | Retention (days) | - |
| src/features/settings/SecurityPrivacyPage.tsx | 401 | TextField | Max runs / day | - |
| src/features/settings/SecurityPrivacyPage.tsx | 410 | TextField | Workspace timezone | - |
| src/features/settings/SecurityPrivacyPage.tsx | 422 | Button | Save workspace settings | - |
| src/features/settings/SecurityPrivacyPage.tsx | 448 | Button | (dynamic) | - |
| src/features/settings/SecurityPrivacyPage.tsx | 464 | Button | Purge frames | - |
| src/features/settings/SecurityPrivacyPage.tsx | 502 | Button | Cancel | - |
| src/features/settings/SecurityPrivacyPage.tsx | 505 | Button | Authorize site | - |
| src/features/settings/SecurityPrivacyPage.tsx | 517 | TextField | Site origin | - |
| src/features/settings/SecurityPrivacyPage.tsx | 524 | TextField | Display label | - |
| src/features/settings/SecurityPrivacyPage.tsx | 539 | input | (dynamic) | - |
| src/features/settings/SecurityPrivacyPage.tsx | 565 | Button | Cancel | - |
| src/features/settings/SecurityPrivacyPage.tsx | 568 | Button | Publish snapshot | - |
| src/features/settings/SecurityPrivacyPage.tsx | 580 | TextField | Sensitive write rule | - |
| src/features/settings/SecurityPrivacyPage.tsx | 585 | TextField | Site scope rule | - |
| src/features/settings/SecurityPrivacyPage.tsx | 590 | TextField | Retention rule | - |
| src/features/settings/SecurityPrivacyPage.tsx | 595 | TextField | Cloud egress rule | - |
| src/features/settings/SecurityPrivacyPage.tsx | 614 | TextField | Erasure reason | - |
| src/features/settings/TeamSettingsPage.tsx | 225 | Button | Invite member | - |
| src/features/settings/TeamSettingsPage.tsx | 285 | Button | Cancel invite | - |
| src/features/settings/TeamSettingsPage.tsx | 298 | Button | Roles | - |
| src/features/settings/TeamSettingsPage.tsx | 311 | Button | Suspend | - |
| src/features/settings/TeamSettingsPage.tsx | 318 | Button | Revoke | - |
| src/features/settings/TeamSettingsPage.tsx | 328 | Button | Reactivate | - |
| src/features/settings/TeamSettingsPage.tsx | 335 | Button | Revoke | - |
| src/features/settings/TeamSettingsPage.tsx | 359 | Link | (dynamic) | /settings/security |
| src/features/settings/TeamSettingsPage.tsx | 360 | Button | Manage policies | - |
| src/features/settings/TeamSettingsPage.tsx | 404 | Button | Add grant | - |
| src/features/settings/TeamSettingsPage.tsx | 433 | Button | Remove | - |
| src/features/settings/TeamSettingsPage.tsx | 469 | Button | Mark all read | - |
| src/features/settings/TeamSettingsPage.tsx | 478 | Link | (dynamic) | /settings/notifications |
| src/features/settings/TeamSettingsPage.tsx | 479 | Button | Preferences | - |
| src/features/settings/TeamSettingsPage.tsx | 496 | Button | Cancel | - |
| src/features/settings/TeamSettingsPage.tsx | 499 | Button | Send invitation | - |
| src/features/settings/TeamSettingsPage.tsx | 512 | TextField | Email address | - |
| src/features/settings/TeamSettingsPage.tsx | 520 | Select | Initial role | - |
| src/features/settings/TeamSettingsPage.tsx | 539 | Button | Cancel | - |
| src/features/settings/TeamSettingsPage.tsx | 542 | Button | Save roles | - |
| src/features/settings/TeamSettingsPage.tsx | 561 | input | (dynamic) | - |
| src/features/settings/TeamSettingsPage.tsx | 588 | Button | Cancel | - |
| src/features/settings/TeamSettingsPage.tsx | 591 | Button | Create grant | - |
| src/features/settings/TeamSettingsPage.tsx | 603 | Select | Member | - |
| src/features/settings/TeamSettingsPage.tsx | 612 | Select | Resource type | - |
| src/features/settings/TeamSettingsPage.tsx | 624 | Select | Resource | - |
| src/features/settings/TeamSettingsPage.tsx | 640 | TextField | Capability scope | - |
| src/features/settings/VaultPage.tsx | 211 | Button | Add credential | - |
| src/features/settings/VaultPage.tsx | 311 | Button | Manage grants | - |
| src/features/settings/VaultPage.tsx | 318 | Button | (dynamic) | - |
| src/features/settings/VaultPage.tsx | 328 | Button | Revoke access | - |
| src/features/settings/VaultPage.tsx | 354 | button | (dynamic) | - |
| src/features/settings/VaultPage.tsx | 401 | Link | (dynamic) | /connections |
| src/features/settings/VaultPage.tsx | 402 | Button | Pair new device | - |
| src/features/settings/VaultPage.tsx | 406 | Button | Revoke selected device | - |
| src/features/settings/VaultPage.tsx | 432 | Button | Cancel | - |
| src/features/settings/VaultPage.tsx | 435 | Button | Register reference | - |
| src/features/settings/VaultPage.tsx | 447 | TextField | Credential alias | - |
| src/features/settings/VaultPage.tsx | 455 | Select | Approved site | - |
| src/features/settings/VaultPage.tsx | 464 | Select | Storage plane | - |
| src/features/settings/VaultPage.tsx | 502 | Button | Revoke | - |
| src/features/settings/VaultPage.tsx | 520 | Select | Workspace member | - |
| src/features/settings/VaultPage.tsx | 529 | TextField | Allowed operations | - |
| src/features/settings/VaultPage.tsx | 536 | Button | Grant scoped access | - |
| src/features/system/SystemStatePages.tsx | 18 | Link | (dynamic) | /dashboard |
| src/features/system/SystemStatePages.tsx | 51 | Button | (dynamic) | - |
| src/features/system/SystemStatePages.tsx | 54 | Button | Switch workspace | - |
| src/features/system/SystemStatePages.tsx | 83 | Button | (dynamic) | - |
| src/features/system/SystemStatePages.tsx | 86 | Button | View workspaces | - |
| src/features/system/SystemStatePages.tsx | 172 | Button | Reconnect | - |
| src/features/system/SystemStatePages.tsx | 182 | Button | Go to overview | - |
| src/features/system/SystemStatePages.tsx | 214 | Button | Continue in web workspace | - |
| src/features/system/SystemStatePages.tsx | 217 | Button | View paired desktop devices | - |
| src/features/tasks/PlanPreviewPage.tsx | 170 | Button | Start reviewed run | - |
| src/features/tasks/PlanPreviewPage.tsx | 264 | Button | (dynamic) | - |
| src/features/tasks/PlanPreviewPage.tsx | 277 | TextField | Custom answer | - |
| src/features/tasks/PlanPreviewPage.tsx | 286 | Button | Submit answer | - |
| src/features/tasks/PlanPreviewPage.tsx | 316 | Button | Generate plan | - |
| src/features/tasks/PlanPreviewPage.tsx | 398 | Button | Run dry simulation | - |
| src/features/tasks/PlanPreviewPage.tsx | 409 | Button | (dynamic) | - |
| src/features/tasks/SimulationResultPage.tsx | 52 | Button | Return to plan review | - |
| src/features/tasks/TaskComposerPage.tsx | 336 | Button | Save draft | - |
| src/features/tasks/TaskComposerPage.tsx | 370 | TextField | Task name | - |
| src/features/tasks/TaskComposerPage.tsx | 388 | Button | Voice input | - |
| src/features/tasks/TaskComposerPage.tsx | 404 | input | Upload task attachment | - |
| src/features/tasks/TaskComposerPage.tsx | 411 | Button | Attach file | - |
| src/features/tasks/TaskComposerPage.tsx | 436 | button | (dynamic) | - |
| src/features/tasks/TaskComposerPage.tsx | 454 | Select | Format | - |
| src/features/tasks/TaskComposerPage.tsx | 465 | TextField | Filter | - |
| src/features/tasks/TaskComposerPage.tsx | 490 | IconButton | (dynamic) | - |
| src/features/tasks/TaskComposerPage.tsx | 506 | input | New output field name | - |
| src/features/tasks/TaskComposerPage.tsx | 514 | Button | Add field | - |
| src/features/tasks/TaskComposerPage.tsx | 524 | Button | Generate plan | - |
| src/features/tasks/TaskComposerPage.tsx | 537 | Select | Approved site | - |
| src/features/tasks/TaskComposerPage.tsx | 551 | Select | Browser execution | - |
| src/features/tasks/TaskComposerPage.tsx | 561 | Select | AI inference | - |
| src/features/tasks/TaskComposerPage.tsx | 571 | Select | Data classification | - |
| src/features/tasks/TaskComposerPage.tsx | 595 | Select | Voice language | - |
| src/features/tasks/TaskComposerPage.tsx | 607 | input | (dynamic) | - |
| src/features/tasks/TaskComposerPage.tsx | 617 | Button | Capture voice transcript | - |
| src/features/tasks/TaskComposerPage.tsx | 638 | Button | Confirm transcript | - |
| src/features/tasks/TaskComposerPage.tsx | 647 | Button | Discard | - |
| src/features/tasks/TasksListPage.tsx | 92 | Button | New task | - |
| src/features/tasks/TasksListPage.tsx | 123 | button | (dynamic) | - |
| src/features/tasks/TasksListPage.tsx | 144 | input | Filter tasks by title or site | - |
| src/features/tasks/TasksListPage.tsx | 173 | Button | Create a task | - |
| src/features/tasks/TasksListPage.tsx | 199 | Link | (dynamic) | - |
| src/features/tasks/TasksListPage.tsx | 200 | Button | Review plan | - |
| src/features/tasks/TasksListPage.tsx | 206 | Link | (dynamic) | - |
| src/features/tasks/TasksListPage.tsx | 207 | Button | Edit draft | - |
| src/features/tasks/TasksListPage.tsx | 211 | Button | Archive | - |
| src/features/workflows/RecordingsPage.tsx | 216 | Button | New recording | - |
| src/features/workflows/RecordingsPage.tsx | 234 | Button | (dynamic) | - |
| src/features/workflows/RecordingsPage.tsx | 267 | Button | New recording | - |
| src/features/workflows/RecordingsPage.tsx | 282 | button | (dynamic) | - |
| src/features/workflows/RecordingsPage.tsx | 335 | Button | Stop recording | - |
| src/features/workflows/RecordingsPage.tsx | 345 | Button | Discard | - |
| src/features/workflows/RecordingsPage.tsx | 399 | Input | Draft workflow name | - |
| src/features/workflows/RecordingsPage.tsx | 404 | Input | Parameter fields (comma-separated) | - |
| src/features/workflows/RecordingsPage.tsx | 410 | Button | Convert to draft | - |
| src/features/workflows/RecordingsPage.tsx | 434 | Button | Authorize site | - |
| src/features/workflows/RecordingsPage.tsx | 454 | Button | Pair device | - |
| src/features/workflows/RecordingsPage.tsx | 468 | Input | Recording name | - |
| src/features/workflows/RecordingsPage.tsx | 475 | Select | Permitted site origin | - |
| src/features/workflows/RecordingsPage.tsx | 488 | Button | Cancel | - |
| src/features/workflows/RecordingsPage.tsx | 491 | Button | Start recording | - |
| src/features/workflows/TemplatesPage.tsx | 221 | Button | Save template | - |
| src/features/workflows/TemplatesPage.tsx | 226 | Button | New recording | - |
| src/features/workflows/TemplatesPage.tsx | 255 | Button | Clone draft | - |
| src/features/workflows/TemplatesPage.tsx | 276 | select | Template category | - |
| src/features/workflows/TemplatesPage.tsx | 293 | input | Search templates | - |
| src/features/workflows/TemplatesPage.tsx | 345 | Button | Clone draft | - |
| src/features/workflows/TemplatesPage.tsx | 356 | Button | (dynamic) | - |
| src/features/workflows/TemplatesPage.tsx | 406 | Button | Open recordings | - |
| src/features/workflows/TemplatesPage.tsx | 440 | Button | Convert to draft | - |
| src/features/workflows/TemplatesPage.tsx | 448 | Button | Open full recording review | - |
| src/features/workflows/TemplatesPage.tsx | 470 | Button | Open workflows | - |
| src/features/workflows/TemplatesPage.tsx | 484 | Input | Template name | - |
| src/features/workflows/TemplatesPage.tsx | 491 | Select | Category | - |
| src/features/workflows/TemplatesPage.tsx | 502 | Select | Published workflow version | - |
| src/features/workflows/TemplatesPage.tsx | 516 | Textarea | Description | - |
| src/features/workflows/TemplatesPage.tsx | 524 | Button | Cancel | - |
| src/features/workflows/TemplatesPage.tsx | 527 | Button | Publish template | - |
| src/features/workflows/WorkflowBuilderPage.tsx | 537 | button | (dynamic) | - |
| src/features/workflows/WorkflowBuilderPage.tsx | 557 | select | Select workflow version | - |
| src/features/workflows/WorkflowBuilderPage.tsx | 573 | Button | Validate | - |
| src/features/workflows/WorkflowBuilderPage.tsx | 581 | Button | New draft version | - |
| src/features/workflows/WorkflowBuilderPage.tsx | 591 | Button | Save draft | - |
| src/features/workflows/WorkflowBuilderPage.tsx | 598 | Button | Publish version | - |
| src/features/workflows/WorkflowBuilderPage.tsx | 630 | Button | Initialize Draft v1 | - |
| src/features/workflows/WorkflowBuilderPage.tsx | 644 | Button | Create draft copy | - |
| src/features/workflows/WorkflowBuilderPage.tsx | 666 | button | (dynamic) | - |
| src/features/workflows/WorkflowBuilderPage.tsx | 691 | button | Canvas | - |
| src/features/workflows/WorkflowBuilderPage.tsx | 702 | button | List view | - |
| src/features/workflows/WorkflowBuilderPage.tsx | 727 | button | (dynamic) | - |
| src/features/workflows/WorkflowBuilderPage.tsx | 762 | button | (dynamic) | - |
| src/features/workflows/WorkflowBuilderPage.tsx | 774 | button | (dynamic) | - |
| src/features/workflows/WorkflowBuilderPage.tsx | 783 | button | (dynamic) | - |
| src/features/workflows/WorkflowBuilderPage.tsx | 811 | Input | Node name | - |
| src/features/workflows/WorkflowBuilderPage.tsx | 818 | Select | Approved site | - |
| src/features/workflows/WorkflowBuilderPage.tsx | 846 | Input | Max items | - |
| src/features/workflows/WorkflowBuilderPage.tsx | 860 | Input | Typed condition | - |
| src/features/workflows/WorkflowBuilderPage.tsx | 874 | Input | Bounded delay (seconds) | - |
| src/features/workflows/WorkflowBuilderPage.tsx | 890 | Input | Fields | - |
| src/features/workflows/WorkflowBuilderPage.tsx | 909 | Select | Risk classification | - |
| src/features/workflows/WorkflowBuilderPage.tsx | 954 | Button | Remove step | - |
| src/features/workflows/WorkflowBuilderPage.tsx | 971 | Input | Input parameters (comma-separated) | - |
| src/features/workflows/WorkflowBuilderPage.tsx | 985 | Input | Output fields (comma-separated) | - |
| src/features/workflows/WorkflowLibraryPage.tsx | 170 | Button | Browse templates | - |
| src/features/workflows/WorkflowLibraryPage.tsx | 173 | Button | New workflow | - |
| src/features/workflows/WorkflowLibraryPage.tsx | 198 | Button | Manage team roles | - |
| src/features/workflows/WorkflowLibraryPage.tsx | 220 | button | (dynamic) | - |
| src/features/workflows/WorkflowLibraryPage.tsx | 240 | input | Filter loaded workflows | - |
| src/features/workflows/WorkflowLibraryPage.tsx | 266 | Button | New workflow | - |
| src/features/workflows/WorkflowLibraryPage.tsx | 270 | Button | Browse templates | - |
| src/features/workflows/WorkflowLibraryPage.tsx | 309 | Button | Open builder | - |
| src/features/workflows/WorkflowLibraryPage.tsx | 318 | Button | Clone draft | - |
| src/features/workflows/WorkflowLibraryPage.tsx | 328 | Button | Archive | - |
| src/features/workflows/WorkflowLibraryPage.tsx | 354 | Button | Authorize site | - |
| src/features/workflows/WorkflowLibraryPage.tsx | 369 | Input | Workflow name | - |
| src/features/workflows/WorkflowLibraryPage.tsx | 376 | Select | Approved site origin | - |
| src/features/workflows/WorkflowLibraryPage.tsx | 391 | Textarea | Description | - |
| src/features/workflows/WorkflowLibraryPage.tsx | 399 | Button | Cancel | - |
| src/features/workflows/WorkflowLibraryPage.tsx | 402 | Button | Create & open builder | - |
