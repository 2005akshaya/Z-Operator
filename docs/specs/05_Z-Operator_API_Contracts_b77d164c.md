# Z-Operator — API Contracts
## Phase 3B | REST, real-time events and runner communication

**Company:** z3Connect  
**Version:** 1.0 — proposed contract baseline  
**Date:** 23 December 2026  
**Companion:** [04_Z-Operator_Database_Schema.md](04_Z-Operator_Database_Schema.md)  
**Status:** Design only; no application, API server, migration or deployment implemented.

## 1. Scope and baseline

Based on [01_Z-Operator_PRD.md](01_Z-Operator_PRD.md) v1.0 (F01–F30, SYS01–SYS12), [02_Z-Operator_Technical_Feasibility.md](02_Z-Operator_Technical_Feasibility.md) v1.0 (free resources/P01–P15), and [03_Z-Operator_System_Architecture.md](03_Z-Operator_System_Architecture.md) v1.0 (§5–10, 14, ADRs). React/TypeScript web and Manifest V3 side panel use FastAPI REST JSON; native companion and isolated Playwright cloud runner use a restricted typed protocol; PostgreSQL durable queue/events/outbox, LangGraph supervisor, explicit site/role/policy checks. OpenAPI 3.1 / JSON Schema 2020-12 and generated TypeScript types later. This document is the normative human-readable contract, not generated executable OpenAPI. All 30 features are in full product scope. Free-host availability, billing limits and site permissions remain conditional.

- Base path /api/v1; web served same origin or reviewed restricted CORS/CSRF. All workspace endpoints below are relative to /api/v1/workspaces/{workspace_id}; global endpoints explicitly prefixed /api/v1. All URL IDs UUID (except opaque public webhook route token if separately enabled). Workspace path ID checked against authenticated active membership or assigned device, never trusted alone.
- Local-private control plane runs independently on loopback; hosted uses HTTPS/WSS. No automatic cloud data, cookie, credential, session, history or local profile transfer. Browser mode local/cloud and inference mode local/cloud/auto independent. Restricted/private details never sent to ineligible provider; consent does not waive policy. Explicit no-paid fallback. No public CDP, remote JavaScript evaluation, unrestricted URL/proxy or general filesystem endpoints.
- Requests JSON except multipart uploads and binary downloads. UTF-8. Server-generated actor, timestamps, identifiers, provider route, permission and state; unknown fields rejected for writes. Response is projection, not raw SQL row. No secret refs, token hashes, browser cookie, model prompts with private content or full DOM in general reads.
- IDs UUID string; TS RFC3339 UTC string; Hash lowercase 64-char hex SHA-256; revision/seq/fence/epoch nonnegative 64-bit integer encoded as decimal string on wire (avoid JS precision loss); int signed 32-bit; Decimal string (20,6); bool JSON boolean; enums match DB. Null explicit only for nullable fields. Omit optional input fields only; explicit null permitted where nullable and clearing is legal. No magic empty string. Dates locale independent. Path UUID validated before DB.
- Max prompt 16 KiB, typed JSON 256 KiB, graph 100 nodes/300 edges initially, request body 1 MiB, upload 20 MiB (configurable lower per free quota), page limit default 25 max 100, event batch 500, runner message 256 KiB; larger redacted captures through staged artifacts. Limits proposed pilot, not benchmarked. Rate limits per user/device/workspace/IP, stricter login/pairing/webhook. HTTP 429 Retry-After; quotas and consent can deny earlier.

### 1.1 Contract notation and headers

Notation: **field:type** required; **field?:type** optional; **field:type|null** nullable. Arrays T[], string enums separated by slash. Object shape means closed object except explicitly typed maps/metadata. DTO fields server-generated unless request type explicitly includes them. For GET, query in table; body absent. PATCH is schema-specific partial JSON (not generic JSON Patch); all keys optional, at least one allowed key; no changing owner via PATCH. Mutating endpoints marked **C** require Idempotency-Key (UUID or 16–128 ASCII), and **R** require If-Match quoted decimal revision (ETag returned); missing 428; mismatch 409. All POST mutations C unless explicitly protocol/auth exception; DELETE R for revisioned resources and C for asynchronous nonrevisioned deletion. Every response X-Request-Id, Cache-Control: no-store for sensitive data; Location on 201/202 where resource exists. ETag reflects revision on revisioned DTO. Same key+principal+workspace+route+canonical request hash returns original resource/status if still authorized; conflicting payload 409; concurrent same key resolves once. Minimum dedupe horizon suggested 24h; durable occurrence/attempt uniqueness survives expiry. Don't cache secrets/token responses in idempotency_records. Non-revisioned writes use locked state-specific preconditions.

Success response: 200/201 JSON **Item DTO**, 202 **Accepted**, 204 no body. Lists **Page&lt;DTO&gt;** = {items:DTO[], next_cursor:string|null, has_more:bool}; opaque authenticated cursor bound to actor/workspace/filters/order. Accepted = {operation_id:UUID, state:"queued"|"accepted", resource_id:UUID|null, status_url:string|null}; operation_id is durable job/command/deletion/etc ID, not ephemeral model call. GET /operations/{id} returns allowed job/command status. Aggregate endpoints return specified DTO. All time filters start inclusive/end exclusive, default recent 7 days; query pagination and sorting whitelisted.

### 1.2 Authentication / authorization

- Web session opaque secure HttpOnly SameSite cookie, session rotation/revoke, CSRF token bound to session via X-CSRF-Token on mutation (including logout/login origin check), verify Origin exact allowlist, no wildcard credentialed CORS. Never localStorage bearer. Local loopback HTTP development explicitly limited to same machine and configured secure local cookie behavior; production TLS mandatory. Password hash Argon2id; recovery and email eligibility are pilot gates, generic anti-enumeration response. Local bootstrap owner created via controlled setup, no default password.
- Device uses separate short-lived audience-bound Bearer token in Authorization header for REST; proof-of-possession challenge and rotating refresh stored OS keyring/native host, extension keeps short-lived token only trusted worker memory or protected ephemeral storage; never content script. Access grant bound to device/workspace/lease scope. Extension cannot self-approve. Cloud runner provisioning internal via authenticated worker identity; not general registration.
- Owner/admin (AD) settings/members/policy; operator (OP) assigned tasks/runs/schedules/goal/employee; workflow editor (ED) workflows/recordings/templates/skills; approver (AP) assigned decision; viewer/auditor (VW) authorized sanitized read; service/runner (SV) lease/device-specific protocol. U = active member own profile/inbox/consent. These abbreviations are shorthand for DB §5 capabilities, not role names from client. AD alone does not grant OP/AP. Read (RD) means appropriate resource-specific read permission and assignment, including authorized OP/ED/AP/VW as applicable; AP only relevant approval evidence, not general data. Scope owner or explicit resource grant, site permission, privacy class, and membership checked on every resource and nested parent. Resource inaccessible/cross-workspace = 404; user role lacks visible action = 403. Purged/expired own replay cursor can be 410.

## 2. Common DTOs and typed nested contracts

All identifiers abbreviated ID=UUID, Rev=revision string, TS=timestamp, H=Hash, Dec=decimal. Entity Base={id:ID, workspace_id:ID, created_at:TS}; mutable Revisioned=Base+{revision:Rev, updated_at:TS}. Only DTOs with revision use If-Match; remaining state transitions guarded under lock. JSON objects below have declared fields; structured extensibility uses map<string,scalar> or versioned typed schemas. Scalar=string|number|boolean|null; no arbitrary executable script. 
   
| Type | Shape and validation |
\|---\|---\|
| User | {id:ID,email:string,name:string,locale:string,timezone:string,status:string,verified_at:TS\|null}; no hashes |
| Session | {user:User,csrf_token:string,expires_at:TS,workspaces:Workspace[]}; cookie separately |
| Workspace | {id:ID,name:string,slug:string,kind:individual/organization,plane:local/cloud,status:string,revision:Rev} |
| Member | Revisioned+{user_id:ID,name:string,email:string,status:invited/active/suspended/revoked,roles:Role[]} |
| Role | Revisioned+{key:string,label:string,builtin:bool,permissions:string[]} |
| Invite | Base+{email:string,role_id:ID,expires_at:TS,status:pending/accepted/revoked/expired}; token only secure delivery |
| Policy | Base+{version:int,rules:PolicyRules,digest:H}; PolicyRules={allowed_site_ids:ID[],deny_action_kinds:string[],require_review:risk[],separate_reviewer:bool,allowed_privacy_routes:map<string,string[]>,max_bulk:int,limits:Limits} |
| Settings | Revisioned+{policy_id:ID,privacy_default:Privacy,retention:map&lt;string,int&gt;,timezone:string,max_runs:int,free_only:true} |
| Site | Revisioned+{origin:string,label:string,capabilities:ActionKind[],restrictions:{max_pages:int,allow_frames:bool,allowed_paths:string[]},enabled:bool} |
| GrantAssignment | Base+{member_id:ID,resource_kind:string,resource_id:ID,capability:string,expires_at:TS\|null,revoked_at:TS\|null} |
| Consent | Base+{kind:voice/recording/discovery/correction/cloud_egress/live_capture,decision:grant/withdraw,scope:{site_ids?:ID[],resource_id?:ID,provider?:string},expires_at:TS\|null} |
| Device | Base+{owner_id:ID\|null,kind:extension/companion/cloud_runner,name:string,fingerprint:string,capabilities:string[],protocol_version:string,status:pending/active/offline/revoked,last_seen_at:TS\|null} |
| Pairing | Base+{challenge:string,expires_at:TS,device_id:ID\|null,status:pending/approved/consumed/expired}; challenge only initiator, one-time |
| Credential | Revisioned+{owner_id:ID,site_id:ID,label:string,storage_mode:local_keyring/encrypted_cloud,status:active/revoked/missing,last_used_at:TS\|null}; no opaque ref |
| CredentialGrant | Base+{credential_id:ID,member_id:ID,allowed_ops:ActionKind[],expires_at:TS\|null,revoked_at:TS\|null} |
| Model | {id:ID,provider:string,model_key:string,capabilities:string[],free_eligible:bool,enabled:bool,checked_at:TS,availability:ready/blocked/unknown} |
| ModelPreference | Revisioned+{member_id:ID\|null,preference:auto/local/explicit,model_id:ID\|null,inference_mode:Inference,allowed_providers:string[],limits:Limits} |
| Provider | Revisioned+{provider:string,status:disabled/ready/blocked/expired,allowed_classes:Privacy[],verified_at:TS\|null,quota_config:map&lt;string,Dec&gt;}; no keys |
| Privacy | public/internal/confidential/restricted |
| Browser / Inference | local/cloud; local/cloud/auto respectively |
| Limits | {max_steps:int,max_pages:int,max_items:int,timeout_seconds:int,max_model_calls:int,max_browser_seconds:int}; all positive bounded by policy |
| FieldDef | {key:string,label:string,type:string/integer/decimal/boolean/date/datetime,required:bool}; safe unique keys |
| OutputSpec | {fields:FieldDef[],format?:xlsx/csv/pdf/json,filters?:map&lt;string,Scalar&gt;} |
| InputRef | {name:string,kind:value/artifact/credential,privacy:Privacy,value?:Scalar,artifact_id?:ID,credential_id?:ID}; exactly one applicable value/ref |
| TaskIntent | Revisioned+{owner_id:ID,title:string,goal:string,locale:string,privacy:Privacy,browser_mode:Browser,inference_mode:Inference,status:draft/clarifying/planning/planned/archived,site_ids:ID[],inputs:InputRef[],output_spec:OutputSpec,limits:Limits,parent_task_id:ID\|null} |
| Voice | Revisioned+{task_id:ID\|null,locale:string,transcript:string\|null,status:pending/ready/failed/confirmed/deleted,model_id:ID\|null,confirmed_at:TS\|null} |
| Clarification | Base+{task_id:ID,question:string,required:bool,answer:Scalar\|null,answered_at:TS\|null} |
| PlanNode | {key:string,kind:ActionKind/verify/report/branch,depends_on:string[],title:string,site_id:ID\|null,arguments:map<string,Scalar\|InputRef>,expected:Postcondition,risk_hint:Risk}; guidance only, not authorization |
| Graph | {schema_version:int,nodes:PlanNode[]}; bounded DAG, references existing inputs/nodes, branch condition typed comparator |
| PlanVersion | Base+{task_id:ID,version:int,intent_revision:Rev,policy_id:ID,workflow_version_id:ID\|null,graph:Graph,expected_output:OutputSpec,digest:H,confirmation:pending/confirmed/rejected/revoked} |
| PlanConfirmation | Base+{plan_id:ID,member_id:ID,digest:H,decision:confirm/reject/revoke,expires_at:TS\|null} |
| Run | Revisioned+{task_id:ID,plan_id:ID,owner_id:ID,policy_id:ID,parent_run_id:ID\|null,kind:real/dry_run,status:RunState,verification:Verification,browser_mode:Browser,inference_mode:Inference,last_seq:Rev,control_epoch:Rev,cancel_requested_at:TS\|null,started_at:TS\|null,ended_at:TS\|null,deadline:TS,summary:Coverage\|null} |
| RunState | queued/running/awaiting_approval/paused/manual_takeover/retrying/reconciling/verifying/completed/partial/failed/blocked/cancelled/expired |
| Verification / Risk / Effect | pass/fail/unknown; read/reversible_write/sensitive_write/unknown; not_started/no_effect/applied/unknown/compensated |
| RunStep | Revisioned+{run_id:ID,node_key:string,status:pending/running/waiting/completed/failed/skipped/blocked,ordinal:int,attempt_count:int,started_at:TS\|null,ended_at:TS\|null} |
| ItemOutcome | Revisioned+{run_id:ID,step_id:ID\|null,item_key:string,source_ref:SourceRef,state:pending/processing/done/failed/skipped/unknown,verification:Verification,attempt_count:int} |
| SourceRef | {origin:string,page_ref:string,record_key?:string,locator_hint?:string,observed_at:TS}; redact sensitive values, no signed URL |
| Coverage | {expected_count:int\|null,observed_count:int,verified_count:int,failed_count:int,unknown_count:int,missing_fields:string[],limitations:string[]}; expected unknown remains null |
| BrowserSession | Base+{run_id:ID,device_id:ID,site_id:ID\|null,mode:Browser,status:reserved/active/manual/reconciling/closed/expired,control_epoch:Rev,owner_kind:agent/human/none,current_origin:string\|null,expires_at:TS} |
| Frame | {session_id:ID,observation_revision:Rev,artifact_id:ID\|null,viewport:{width:int,height:int},captured_at:TS,expires_at:TS}; ephemeral by default |
| Command | Base+{run_id:ID,command:pause/resume/cancel/takeover/handback,status:pending/applied/rejected/expired,expected_revision:Rev,expected_epoch:Rev,applied_at:TS\|null,result_code:string\|null} |
| Approval | Revisioned+{proposal_id:ID,decision_id:ID,assigned_reviewer:ID\|null,digest:H,diff:ChangeDiff[],status:pending/approved/rejected/expired/revoked/consumed,expires_at:TS,review_nonce?:string}; nonce only authorized reviewer, short lived and hashed at rest |
| ChangeDiff | {record_key:string,field:string,before:Scalar\|null,after:Scalar\|null,privacy:Privacy,effect:Risk}; mask secret/sensitive values |
| ApprovalDecision | Base+{request_id:ID,reviewer_id:ID,decision:approve/reject/request_revision,digest:H,reason:string\|null} |
| FormMapping | Revisioned+{step_id:ID,field_key:string,target:TargetRef,value_ref:InputRef,confidence:Dec,status:proposed/confirmed/rejected/applied}; credential ref label only |
| Dataset | Revisioned+{run_id:ID,name:string,schema_version:int,field_schema:FieldDef[],coverage:Coverage,verification:Verification,status:building/ready/partial/deleted} |
| DatasetRow | Revisioned+{dataset_id:ID,run_id:ID,item_id:ID\|null,source_key:string,values:map&lt;string,Scalar&gt;,missing_fields:string[],source_ref:SourceRef,verification:Verification} |
| Artifact | Base+{kind:string,media_type:string,bytes:Rev,digest:H\|null,privacy:Privacy,status:staged/ready/quarantined/deleted,expires_at:TS\|null}; object key hidden |
| Report | Base+{run_id:ID,dataset_id:ID\|null,artifact_id:ID\|null,format:xlsx/csv/pdf/json,schema_version:int,parameters:OutputSpec,status:pending/ready/failed/deleted,verification:Verification,coverage:Coverage\|null} |
| Workflow | Revisioned+{owner_id:ID,name:string,description:string,status:draft/published/archived} |
| WorkflowVersion | Revisioned+{workflow_id:ID,version:int,graph:Graph,input_schema:FieldDef[],output_schema:FieldDef[],validation:Validation,status:draft/published/retired,digest:H\|null,published_at:TS\|null} |
| Validation | {valid:bool,issues:{path:string,code:string,message:string}[],warnings:string[]} |
| Template | Revisioned+{workflow_version_id:ID,name:string,category:string,description:string,tags:string[],visibility:private/workspace,status:active/retired} |
| Recording | Revisioned+{owner_id:ID,device_id:ID,site_id:ID,name:string,status:recording/stopped/converted/discarded,workflow_id:ID\|null,started_at:TS,stopped_at:TS\|null} |
| RecordingEvent | Base+{recording_id:ID,seq:Rev,action_kind:ActionKind,target:TargetRef,value_placeholder:string\|null,occurred_at:TS} |
| Schedule | Revisioned+{owner_id:ID,workflow_version_id:ID,employee_id:ID\|null,name:string,trigger_type:once/cron/webhook,expression:string\|null,timezone:string,next_due_at:TS\|null,end_at:TS\|null,max_runs:int\|null,config:TriggerConfig,enabled:bool} |
| TriggerConfig | {start_at?:TS,misfire:skip/coalesce,dst:skip_nonexistent_first,inputs:InputRef[],limits:Limits}; schedule requires finite deadline/max occurrences per policy |
| Occurrence | Base+{schedule_id:ID,occurrence_key:string,due_at:TS,status:pending/dispatched/blocked/skipped} |
| Employee | Revisioned+{owner_id:ID,name:string,goal:string,allowed_scope:{site_ids:ID[],workflow_version_ids:ID[]},limits:Limits,status:draft/active/paused/stopped} |
| Goal | Revisioned+{owner_id:ID,employee_id:ID\|null,workflow_version_id:ID,name:string,condition_spec:Condition,interval_seconds:int,deadline:TS,max_checks:int,checks_done:int,next_check_at:TS\|null,status:active/paused/met/expired/stopped/blocked} |
| Condition | {field:string,op:eq/ne/gt/gte/lt/lte/contains,value:Scalar}; no eval; approved workflow output only |
| MonitorCheck | Base+{goal_id:ID,run_id:ID\|null,check_no:int,due_at:TS,result:Verification,status:pending/complete/blocked/failed,condition_result:bool\|null} |
| Candidate | Revisioned+{title:string,rationale:string,proposal:Graph,status:new/accepted/dismissed/expired,workflow_id:ID\|null} |
| Simulation | Base+{run_id:ID,plan_id:ID,predicted_changes:ChangeDiff[],assumptions:string[],limitations:string[],status:pending/ready/failed} |
| Evidence | Base+{run_id:ID,item_id:ID\|null,attempt_id:ID\|null,observation_id:ID\|null,artifact_id:ID\|null,kind:string,source_ref:SourceRef,digest:H,captured_at:TS} |
| VerificationCheck | Base+{run_id:ID,item_id:ID\|null,evidence_id:ID\|null,method:string,expected:Scalar\|Condition,observed:Scalar\|null,outcome:Verification,coverage:Coverage,verifier:string,checked_at:TS} |
| ChangeReceipt | Base+{run_id:ID,attempt_id:ID,item_id:ID\|null,target_ref:SourceRef,effect:Effect,reversible:bool,before_state:ChangeDiff[]\|null,after_state:ChangeDiff[]\|null} |
| Recovery | Revisioned+{change_id:ID,preview:ChangeDiff[],digest:H,recovery_run_id:ID\|null,status:proposed/approved/executing/verified/conflict/failed/rejected} |
| Correction | Revisioned+{run_id:ID,step_id:ID\|null,correction:{description:string,expected:Postcondition,proposed_rule?:string},status:proposed/accepted/rejected/withdrawn} |
| Skill | Revisioned+{owner_id:ID,site_id:ID,name:string,status:draft/active/disabled/archived} |
| SkillVersion | Revisioned+{skill_id:ID,correction_id:ID\|null,version:int,matcher:{site_id:ID,task_kind:string,field_keys:string[]},rules:Graph,tests:Validation,digest:H,status:draft/approved/retired,approved_by:ID\|null,approved_at:TS\|null} |
| AgentSubtask | Revisioned+{run_id:ID,step_id:ID\|null,parent_id:ID\|null,agent_kind:planner/navigator/extractor/verifier/recovery/reporter,scope:{site_ids:ID[],node_keys:string[]},status:pending/running/completed/failed/cancelled,attempt:int,result:Coverage\|null} |
| Exception | Revisioned+{run_id:ID,item_id:ID\|null,attempt_id:ID\|null,assigned_to:ID\|null,code:string,severity:info/warning/error/critical,status:open/assigned/resolving/resolved/skipped,detail:{message:string,effect:Effect,next_actions:string[]},resolved_at:TS\|null} |
| Resolution | Base+{exception_id:ID,member_id:ID,operation:assign/correct/skip/retry/reconcile/escalate,reason:string,result_code:string\|null} |
| Notification | Base+{run_id:ID\|null,exception_id:ID\|null,kind:string,title:string,body:string,read_at:TS\|null,data:{resource_kind?:string,resource_id?:ID}} |
| NotificationPref | Revisioned+{channel:in_app/email/webhook,enabled:bool,config:{frequency:instant/digest,target_label?:string}} |
| RouteRecord | Base+{run_id:ID\|null,task_id:ID\|null,agent_id:ID\|null,model_id:ID,modality:string,privacy:Privacy,route_reason:string,input_tokens:Rev,output_tokens:Rev,latency_ms:int,status:string} |
| Quota | {provider:string,resource:string,unit:string,window_start:TS,window_end:TS,hard_limit:Dec,reserved:Dec,consumed:Dec,source:string,checked_at:TS} |
| Usage | Base+{run_id:ID\|null,metric:string,units:Dec,unit:string,measured:bool,occurred_at:TS,source:string} |
| ROI Baseline | Revisioned+{workflow_id:ID\|null,name:string,manual_minutes:Dec,hourly_rate:Dec\|null,currency:string\|null,source:string,effective_at:TS} |
| ROI Summary | {window_start:TS,window_end:TS,completed:int,partial:int,failed:int,eligible_items:int,manual_baseline_minutes:Dec\|null,human_intervention_minutes:Dec\|null,time_saved_minutes:Dec\|null,elapsed_minutes:Dec,estimated_labor_value:Dec\|null,currency:string\|null,estimated:bool,methodology_version:string,coverage:Coverage} |
| Dashboard | {window_start:TS,window_end:TS,counts:map&lt;RunState,int&gt;,pending_approvals:int,open_exceptions:int,unread_notifications:int,active_runs:Run[],recent_runs:Run[],quota:Quota[],roi:ROI Summary} |
| AuditEvent | Base+{actor_id:ID\|null,device_id:ID\|null,operation:string,resource_kind:string,resource_id:ID\|null,outcome:string,correlation_id:ID,occurred_at:TS,details:{reason_code?:string}} |
| Deletion | Base+{resource_kind:string,resource_id:ID\|null,state:pending/running/blocked/completed/failed,progress:{removed:int,pending:int},completed_at:TS\|null} |
| Operation | {id:ID,kind:string,status:queued/running/complete/failed/blocked/cancelled,result_resource_id:ID\|null,error:Problem\|null} |

**Typed input / preview rules:** all task goals, graph labels, source content are untrusted. User-specified desired effects not authority. Model generates candidates only; policy derived from actual normalized actions. No raw password, card, OTP, token or session data in form values, voice transcript, DOM or report. Credential injection resolved by authorized local vault outside model; cloud only expressly eligible encrypted secret path; manual auth handoff otherwise. File uploads classify and scan before usable. Reports contain source and coverage; unknown not fabricated.

**Storage mapping:** wire values maps to dataset_rows.values_json; artifact output fields hide object_key; policy_id maps directly to policy_versions.id; Run.summary maps to runs.result_summary; all created/updated timestamps and revision are server generated. Run and task snapshots compute joined child IDs from authorized parent rows. Approval reviewer nonce, stream ticket, pairing challenge and device credentials are generated on demand, single-use and never stored plaintext. InputRef kind:value accepts scalars for this API; structured values require a validated versioned artifact or schema extension. Decimal money/units use decimal strings. Public text/enum values are validated against corresponding DB checks.

## 3. REST endpoint catalogue

See §1 conventions for C/R, auth, pagination/error handling and status; endpoint bodies listed as exact request type or inline closed object. All named request DTOs below defined before use or directly in row. A path ID binds parent; nested child cannot be specified from another parent. RD obeys table-specific resource access and redaction.

### 3.1 Global/identity bootstrap (full paths)

| Method & URL | Actor | Request / query | Success |
\|---\|---\|---\|---\|
| GET /api/v1/health/live | public | none | 200 {ok:bool}; no detail |
| GET /api/v1/health/ready | internal | none | 200 {ok:bool,dependencies:map&lt;string,string&gt;} or 503 |
| POST /api/v1/auth/register | public | {email:string,name:string,password:string,locale?:string,timezone?:string}; only enabled pilot | 202 generic {accepted:true} |
| POST /api/v1/auth/login | public | {email:string,password:string}; origin + rate limit | 200 Session + cookie |
| POST /api/v1/auth/renew | U | CSRF, no body | 200 Session + rotated cookie |
| POST /api/v1/auth/logout | U | CSRF, no body | 204 revoke session |
| GET /api/v1/auth/me | U | none | 200 User |
| PATCH /api/v1/auth/me | U | {name?,locale?,timezone?} strings | 200 User |
| POST /api/v1/auth/recovery | public | {email:string} | 202 generic {accepted:true} |
| POST /api/v1/auth/reset | public | {token:string,new_password:string} | 204 single use, revoke all sessions |
| POST /api/v1/auth/verify-email | public | {token:string} | 204 |
| GET /api/v1/workspaces | U | cursor,limit | 200 Page&lt;Workspace&gt; |
| POST /api/v1/workspaces C | U | {name:string,kind:individual/organization}; plane from server | 201 Workspace initial owner/settings |
| POST /api/v1/invitations/accept | U | {token:string} | 200 Member; matching verified identity |
| GET /api/v1/models/catalog | U | capability?,provider? | 200 Page&lt;Model&gt;; safe catalog only |

### 3.2 Workspace, RBAC, site scopes, privacy (F20, F18, F17)
| Method & relative path | Actor | Request / query | Success |
\|---\|---\|---\|---\|
| GET / | U | none | 200 Workspace |
| PATCH / R | AD | {name?:string} | 200 Workspace |
| GET /settings | AD | none | 200 Settings |
| PATCH /settings R | AD | {privacy_default?,retention?,timezone?,max_runs?}:Settings fields; free_only immutable | 200 Settings |
| GET /policies | AD/AP scoped | cursor,limit | 200 Page&lt;Policy&gt; |
| POST /policies C | AD | {rules:PolicyRules,expected_policy_id:ID} | 201 Policy, switches current atomically |
| GET /members | AD | status?,cursor,limit | 200 Page&lt;Member&gt; |
| POST /invitations C | AD | {email:string,role_id:ID,expires_in_seconds:int} | 201 Invite |
| DELETE /invitations/{id} C | AD | none | 204 |
| PATCH /members/{id} R | AD | {status?:active/suspended/revoked} | 200 Member |
| GET /roles | AD | cursor,limit | 200 Page&lt;Role&gt; |
| POST /roles C | AD | {key:string,label:string,permissions:string[]} | 201 Role |
| PATCH /roles/{id} R | AD | {label?:string,permissions?:string[]} nonbuiltin | 200 Role |
| PUT /members/{id}/roles R | AD | {role_ids:ID[]} | 200 Member |
| GET /resource-grants | AD | member_id?,resource_kind?,cursor,limit | 200 Page&lt;GrantAssignment&gt; |
| POST /resource-grants C | AD | {member_id:ID,resource_kind:string,resource_id:ID,capability:string,expires_at?:TS} | 201 GrantAssignment |
| DELETE /resource-grants/{id} C | AD | none | 204 revoke |
| GET /sites | RD | enabled?,cursor,limit | 200 Page&lt;Site&gt; |
| POST /sites C | AD | {origin:string,label:string,capabilities:ActionKind[],restrictions:Site.restrictions} | 201 Site |
| PATCH /sites/{id} R | AD | {label?,capabilities?,restrictions?,enabled?} Site fields | 200 Site |
| GET /consents | U | kind?,cursor,limit | 200 Page&lt;Consent&gt; own |
| POST /consents C | U | {kind:Consent.kind,decision:Consent.decision,scope:Consent.scope,expires_at?:TS} | 201 Consent |
| GET /audit | AD/VW audit.read | resource_kind?,resource_id?,from?,to?,cursor,limit | 200 Page&lt;AuditEvent&gt; |
| POST /deletions C | AD or resource owner | {resource_kind:string,resource_id?:ID,reason:string} | 202 Accepted |
| GET /deletions/{id} | AD or requester | none | 200 Deletion |
| GET /operations/{id} | resource-scoped RD/requester | none | 200 Operation |

### 3.3 Dashboard, assistant, voice, plans (F01–F04)
**TaskCreate** = {title:string,goal:string,locale?:string,privacy:Privacy,browser_mode:Browser,inference_mode:Inference,site_ids:ID[],inputs:InputRef[],output_spec:OutputSpec,limits:Limits}; task patch = partial of TaskCreate, creates new intent revision and invalidates previous plan confirmation. **PlanRequest** = {workflow_version_id?:ID,expected_intent_revision:Rev}; asynchronous planning, clarification if needed; no browser writes.
| Method & relative path | Actor | Request / query | Success |
\|---\|---\|---\|---\|
| GET /dashboard | RD | from?,to? | 200 Dashboard |
| GET /tasks | RD | status?,owner_id?,cursor,limit | 200 Page&lt;TaskIntent&gt; |
| POST /tasks C | OP | TaskCreate | 201 TaskIntent |
| GET /tasks/{id} | RD | none | 200 TaskIntent |
| PATCH /tasks/{id} R | OP | TaskCreate partial | 200 TaskIntent |
| DELETE /tasks/{id} R | OP | none | 204 archive; history retained per policy |
| GET /tasks/{id}/clarifications | RD | cursor,limit | 200 Page&lt;Clarification&gt; |
| POST /tasks/{id}/clarifications/{qid}/answer C,R | OP | {answer:Scalar} (task If-Match) | 200 TaskIntent |
| POST /tasks/{id}/plan C,R | OP | PlanRequest | 202 Accepted |
| GET /tasks/{id}/plans | RD | cursor,limit | 200 Page&lt;PlanVersion&gt; |
| GET /tasks/{id}/plans/{pid} | RD | none | 200 PlanVersion |
| POST /tasks/{id}/plans/{pid}/confirm C,R | OP | {digest:H,decision:confirm/reject/revoke} (task If-Match) | 201 PlanConfirmation |
| POST /voice/transcriptions C | OP | {audio_artifact_id:ID,locale:string,consent_id:ID,task_id?:ID} | 202 Accepted |
| GET /voice/transcriptions/{id} | OP own | none | 200 Voice |
| PATCH /voice/transcriptions/{id} R | OP own | {transcript:string,confirm:bool} | 200 Voice |
| DELETE /voice/transcriptions/{id} R | OP own | none | 202 Accepted erasure |

### 3.4 Execution and live control (F05–F09, F16, F28)
**RunCreate** = {task_id:ID,plan_id:ID,plan_digest:H,kind:real/dry_run,device_id?:ID,deadline:TS}; mode and scope from pinned task, server rechecks. **EventPage**={items:RunEvent[],next_seq:Rev,last_seq:Rev,has_more:bool}; event row projection §5. **Snapshot**={run:Run,steps:RunStep[],session:BrowserSession|null,counts:Coverage,last_seq:Rev}; bounded initial steps, paginate others.
| Method & relative path | Actor | Request / query | Success |
\|---\|---\|---\|---\|
| POST /runs C | OP | RunCreate | 201 Run, queued |
| GET /runs | RD | status?,task_id?,kind?,from?,to?,cursor,limit | 200 Page&lt;Run&gt; |
| GET /runs/{id} | RD | none | 200 Snapshot |
| GET /runs/{id}/steps | RD | cursor,limit | 200 Page&lt;RunStep&gt; |
| GET /runs/{id}/items | RD | state?,verification?,cursor,limit | 200 Page&lt;ItemOutcome&gt; |
| GET /runs/{id}/events | RD | after_seq?:Rev,limit<=500 | 200 EventPage or 410 cursor expired |
| POST /runs/{id}/commands C,R | OP | {command:pause/resume/cancel/takeover/handback,expected_epoch:Rev,reason?:string} | 202 Command (status pending) |
| GET /runs/{id}/commands/{cid} | RD | none | 200 Command |
| POST /runs/{id}/rerun C | OP | {plan_id:ID,plan_digest:H,deadline:TS}; revalidate | 201 Run parent_run_id pinned |
| GET /runs/{id}/sessions | RD | cursor,limit | 200 Page&lt;BrowserSession&gt; |
| POST /runs/{id}/sessions C,R | OP | {device_id:ID,site_id?:ID,credential_id?:ID} (run If-Match); reservation only | 201 BrowserSession |
| GET /sessions/{id} | RD | none | 200 BrowserSession |
| GET /sessions/{id}/frame | RD live permission | none | 200 Frame (may be no capture available) |
| POST /sessions/{id}/capture C | OP | {consent_id:ID,enabled:bool} | 202 Accepted |
| POST /sessions/{id}/auth-handoff C | OP | {site_id:ID,credential_id?:ID} | 202 Accepted, no secret returned |
| POST /sessions/{id}/release C | OP | {reason?:string,expected_epoch:Rev} | 202 Accepted |
| GET /runs/{id}/form-mappings | RD | step_id?,cursor,limit | 200 Page&lt;FormMapping&gt; |
| PATCH /form-mappings/{id} R | OP | {value_ref?:InputRef,decision:confirm/reject} | 200 FormMapping; no submit |
| GET /runs/{id}/agents | RD | status?,cursor,limit | 200 Page&lt;AgentSubtask&gt; |
| GET /runs/{id}/replay | RD | after_seq?:Rev,limit<=500 | 200 EventPage; recorded redacted timeline, never browser dispatch |
| GET /approvals | AP | status?,run_id?,cursor,limit | 200 Page&lt;Approval&gt; |
| GET /approvals/{id} | AP | none | 200 Approval with nonce if eligible |
| POST /approvals/{id}/decisions C,R | AP | {decision:approve/reject/request_revision,digest:H,review_nonce:string,reason?:string} | 201 ApprovalDecision; only grants exact permitted action |

### 3.5 Extraction, artifacts, reports (F10–F11, F25)
| Method & relative path | Actor | Request / query | Success |
\|---\|---\|---\|---\|
| GET /runs/{id}/datasets | RD | cursor,limit | 200 Page&lt;Dataset&gt; |
| GET /datasets/{id} | RD data.read | none | 200 Dataset |
| GET /datasets/{id}/rows | RD data.read | field?,op?,value?,verification?,cursor,limit; typed filter | 200 Page&lt;DatasetRow&gt; |
| POST /artifacts C | OP/ED | multipart {file:binary,kind:string,privacy:Privacy,consent_id?:ID} | 201 Artifact staged/ready; quarantine denial |
| GET /artifacts/{id} | RD owner/parent | none | 200 Artifact |
| GET /artifacts/{id}/download | RD parent | authorized Range optional | 200/206 binary, disposition safe filename |
| DELETE /artifacts/{id} C | authorized owner | none | 202 Accepted |
| POST /runs/{id}/reports C | OP | {dataset_id?:ID,format:xlsx/csv/pdf/json,parameters:OutputSpec} | 202 Accepted |
| GET /runs/{id}/reports | RD | cursor,limit | 200 Page&lt;Report&gt; |
| GET /reports/{id} | RD | none | 200 Report |
| GET /reports/{id}/download | RD | none | 200 binary if ready |
| DELETE /reports/{id} C | authorized owner | none | 202 Accepted |
| GET /runs/{id}/evidence | RD scoped | item_id?,cursor,limit | 200 Page&lt;Evidence&gt; |
| GET /runs/{id}/verification | RD | item_id?,outcome?,cursor,limit | 200 Page&lt;VerificationCheck&gt; |
| POST /runs/{id}/verification C | OP | {item_ids?:ID[],method:read_only_recheck} | 202 Accepted; scoped safe verification job, no original state overwrite |

### 3.6 Workflow, recordings, templates (F12–F14)
**WorkflowDraft**={graph:Graph,input_schema:FieldDef[],output_schema:FieldDef[]}. Validate only, no side effects. Published immutable, clone creates draft.
| Method & relative path | Actor | Request / query | Success |
\|---\|---\|---\|---\|
| GET /workflows | RD | status?,cursor,limit | 200 Page&lt;Workflow&gt; |
| POST /workflows C | ED | {name:string,description:string} | 201 Workflow |
| GET /workflows/{id} | RD | none | 200 Workflow |
| PATCH /workflows/{id} R | ED | {name?:string,description?:string,status?:archived} | 200 Workflow |
| GET /workflows/{id}/versions | RD | cursor,limit | 200 Page&lt;WorkflowVersion&gt; |
| POST /workflows/{id}/versions C | ED | WorkflowDraft | 201 WorkflowVersion |
| GET /workflows/{id}/versions/{vid} | RD | none | 200 WorkflowVersion |
| PATCH /workflows/{id}/versions/{vid} R | ED | WorkflowDraft partial while draft | 200 WorkflowVersion |
| POST /workflows/{id}/versions/{vid}/validate C,R | ED | {} | 200 Validation |
| POST /workflows/{id}/versions/{vid}/publish C,R | ED | {expected_digest?:H} | 200 WorkflowVersion published; no execution |
| POST /workflows/{id}/clone C | ED | {version_id:ID,name:string} | 201 Workflow |
| GET /templates | RD | category?,search?,cursor,limit | 200 Page&lt;Template&gt; |
| POST /templates C | ED | {workflow_version_id:ID,name:string,category:string,description:string,tags:string[],visibility:private/workspace} | 201 Template |
| PATCH /templates/{id} R | ED | {name?,category?,description?,tags?,visibility?,status?:retired} | 200 Template |
| POST /templates/{id}/instantiate C | ED | {name:string} | 201 Workflow draft |
| GET /recordings | ED | cursor,limit | 200 Page&lt;Recording&gt; |
| POST /recordings C | ED | {device_id:ID,site_id:ID,name:string,consent_id:ID} | 201 Recording |
| GET /recordings/{id}/events | ED own/assigned | cursor,limit | 200 Page&lt;RecordingEvent&gt; |
| POST /recordings/{id}/stop C,R | ED | {} | 200 Recording |
| POST /recordings/{id}/convert C,R | ED | {name:string,parameter_fields:FieldDef[]} | 202 Accepted workflow draft |
| DELETE /recordings/{id} R | ED | none | 202 Accepted discard/purge |

### 3.7 Scheduling, digital employee, discovery, goals (F15,F21–F23)
**ScheduleCreate**=Schedule.{workflow_version_id,employee_id?,name,trigger_type,expression?,timezone,end_at?,max_runs?,config}; enabled initially false. **EmployeeCreate**=Employee.{name,goal,allowed_scope,limits}; initially draft. **GoalCreate**=Goal.{employee_id?,workflow_version_id,name,condition_spec,interval_seconds,deadline,max_checks}; paused initially. State change through PATCH, current authorization and finite limits revalidated.
| Method & relative path | Actor | Request / query | Success |
\|---\|---\|---\|---\|
| GET /schedules | OP/RD | enabled?,cursor,limit | 200 Page&lt;Schedule&gt; |
| POST /schedules C | OP | ScheduleCreate | 201 Schedule |
| GET /schedules/{id} | RD | none | 200 Schedule |
| PATCH /schedules/{id} R | OP | partial ScheduleCreate + {enabled?:bool} | 200 Schedule |
| DELETE /schedules/{id} R | OP | none | 204 disable; history retained |
| GET /schedules/{id}/occurrences | RD | cursor,limit | 200 Page&lt;Occurrence&gt; |
| POST /schedules/{id}/test-trigger C,R | OP | {inputs?:InputRef[]} | 202 Accepted dry-run by default |
| POST /schedules/{id}/webhook-key C,R | OP owner | {} | 201 {key_version:int,secret:string}; once only, key stored outside DB; not idempotency-cached |
| POST /triggers/{schedule_id}/webhook | signed machine | raw JSON {event_id:string,occurred_at:TS,inputs:InputRef[]}; signature headers, no cookies; owner scope | 202 Accepted |
| GET /employees | RD | status?,cursor,limit | 200 Page&lt;Employee&gt; |
| POST /employees C | OP | EmployeeCreate | 201 Employee |
| GET /employees/{id} | RD | none | 200 Employee |
| PATCH /employees/{id} R | OP | partial EmployeeCreate + {status?:active/paused/stopped} | 200 Employee |
| GET /employees/{id}/runs | RD | cursor,limit | 200 Page&lt;Run&gt; |
| GET /discovery/candidates | OP own | status?,cursor,limit | 200 Page&lt;Candidate&gt; |
| POST /discovery/candidates/{id}/decision C,R | OP | {decision:accept/dismiss,name?:string} | 200 Candidate; accept safe draft only |
| GET /goals | RD | status?,cursor,limit | 200 Page&lt;Goal&gt; |
| POST /goals C | OP | GoalCreate | 201 Goal |
| GET /goals/{id} | RD | none | 200 Goal |
| PATCH /goals/{id} R | OP | partial GoalCreate + {status?:active/paused/stopped} | 200 Goal |
| GET /goals/{id}/checks | RD | cursor,limit | 200 Page&lt;MonitorCheck&gt; |

Webhook signature design: timestamp + "." + raw UTF-8 body signed HMAC-SHA256 with schedule-specific key; constant-time verify, ±300s window, unique event_id occurrence, bounded replay; origin/IP restrictions where feasible. Caller cannot set owner/scope or arbitrary destination; enable only if safe free HTTPS endpoint; local private mode uses local scheduler and manual fixtures.

### 3.8 Model routing, vault, notifications (F17–F19)
| Method & relative path | Actor | Request / query | Success |
\|---\|---\|---\|---\|
| GET /models/availability | U | modality?,privacy? | 200 Page&lt;Model&gt; |
| GET /models/preferences | U | scope:member/workspace | 200 ModelPreference |
| PUT /models/preferences R | U own/AD workspace | {preference:ModelPreference.preference,model_id?:ID,inference_mode:Inference,allowed_providers:string[],limits:Limits,scope:member/workspace} | 200 ModelPreference; seed default on workspace/member creation |
| GET /providers | AD | cursor,limit | 200 Page&lt;Provider&gt; |
| PUT /providers/{provider} R | AD | {enabled:bool,allowed_classes:Privacy[],quota_config:map&lt;string,Dec&gt;} | 200 Provider; key enrollment separately |
| POST /providers/{provider}/verify C | AD | {} | 202 Accepted eligible quota/privacy check |
| POST /providers/{provider}/secret R | AD + reauth | {secret:string}; secure enrollment, no idempotency cache | 204; disabled unless eligible vault verified |
| GET /runs/{id}/model-routes | RD | cursor,limit | 200 Page&lt;RouteRecord&gt; |
| GET /quota | U | provider? | 200 Quota[] safe aggregate |
| GET /credentials | OP/AD scoped | site_id?,cursor,limit | 200 Page&lt;Credential&gt; |
| POST /credentials C | OP/AD | {site_id:ID,label:string,storage_mode:Credential.storage_mode,device_id?:ID} | 201 Credential missing until vault enrollment |
| PATCH /credentials/{id} R | OP owner/AD | {label?:string} | 200 Credential |
| POST /credentials/{id}/enroll C,R | OP owner/AD | {device_id?:ID}; secure out-of-band vault enrollment, not plaintext JSON | 202 Accepted |
| POST /credentials/{id}/secret R | OP owner/AD + reauth | {secret:string}; encrypted cloud enrollment only, no idempotency cache | 204; disabled unless vault verified |
| DELETE /credentials/{id} R | OP owner/AD | none | 202 Accepted revoke/delete |
| GET /credentials/{id}/grants | OP owner/AD | cursor,limit | 200 Page&lt;CredentialGrant&gt; |
| POST /credentials/{id}/grants C | OP owner/AD with delegation permission | {member_id:ID,allowed_ops:ActionKind[],expires_at?:TS} | 201 CredentialGrant |
| DELETE /credentials/{id}/grants/{gid} C | OP owner/AD | none | 204 |
| GET /notifications | U | unread?,cursor,limit | 200 Page&lt;Notification&gt; |
| POST /notifications/{id}/read C | U own | {} | 200 Notification |
| POST /notifications/read-all C | U | {through:TS} | 200 {updated:int} |
| GET /notification-preferences | U | none | 200 NotificationPref[] |
| PUT /notification-preferences/{channel} R | U | {enabled:bool,config:NotificationPref.config} | 200 NotificationPref; seeded channels, blocked if unavailable |

Provider/vault enrollment: local companion OS-keyring prompt; for expressly permitted cloud storage, dedicated same-origin TLS secure enrollment page/API taking secret as immediate transient input, separate internal envelope encryption path, no logging/token echo. The dedicated secret endpoints in the table require CSRF, If-Match and recent reauthentication; disabled by default unless vault and provider policy verified. Secret never read back. No user secret requested through model prompt or page content script.

### 3.9 Simulation, evidence, recovery, learning, agent exceptions, ROI (F24–F30)
| Method & relative path | Actor | Request / query | Success |
\|---\|---\|---\|---\|
| POST /simulations C | OP | {task_id:ID,plan_id:ID,plan_digest:H,deadline:TS}; dry_run forced | 202 Accepted |
| GET /simulations/{id} | RD | none | 200 Simulation |
| GET /runs/{id}/changes | RD | reversible?,cursor,limit | 200 Page&lt;ChangeReceipt&gt; |
| POST /changes/{id}/recoveries C | OP | {reason:string} | 201 Recovery preview |
| GET /recoveries/{id} | RD | none | 200 Recovery |
| POST /recoveries/{id}/execute C,R | OP | {digest:H,deadline:TS} | 202 Accepted new run; normal approval required, fresh state |
| POST /recoveries/{id}/reject C,R | OP | {reason:string} | 200 Recovery |
| GET /corrections | ED/OP scope | status?,cursor,limit | 200 Page&lt;Correction&gt; |
| POST /corrections C | OP | {run_id:ID,step_id?:ID,consent_id:ID,correction:Correction.correction} | 201 Correction |
| PATCH /corrections/{id} R | ED/OP proper scope | {status:accepted/rejected/withdrawn} | 200 Correction |
| GET /skills | RD | site_id?,cursor,limit | 200 Page&lt;Skill&gt; |
| POST /skills C | ED | {site_id:ID,name:string} | 201 Skill |
| PATCH /skills/{id} R | ED | {name?:string,status?:disabled/archived} | 200 Skill |
| GET /skills/{id}/versions | RD | cursor,limit | 200 Page&lt;SkillVersion&gt; |
| POST /skills/{id}/versions C | ED | {correction_id?:ID,matcher:SkillVersion.matcher,rules:Graph} | 201 SkillVersion draft |
| POST /skills/{id}/versions/{vid}/test C,R | ED | {} | 202 Accepted synthetic/read-only tests |
| POST /skills/{id}/versions/{vid}/approve C,R | ED with approval capability | {digest:H} | 200 SkillVersion approved; only tested rules |
| GET /exceptions | OP/RD | status?,severity?,run_id?,assigned_to?,cursor,limit | 200 Page&lt;Exception&gt; |
| GET /exceptions/{id} | RD | none | 200 Exception |
| POST /exceptions/{id}/resolutions C,R | OP | {operation:assign/correct/skip/retry/reconcile/escalate,reason:string,assignee_id?:ID,patch?:map&lt;string,Scalar&gt;} | 201 Resolution; retry blocked on unknown external effect |
| GET /exceptions/{id}/resolutions | RD | cursor,limit | 200 Page&lt;Resolution&gt; |
| GET /roi/baselines | OP/RD | workflow_id?,cursor,limit | 200 Page&lt;ROI Baseline&gt; |
| POST /roi/baselines C | OP roi.write | {workflow_id?:ID,name:string,manual_minutes:Dec,hourly_rate?:Dec,currency?:string,source:string,effective_at:TS} | 201 ROI Baseline |
| PATCH /roi/baselines/{id} R | OP roi.write | {manual_minutes?,hourly_rate?,currency?,source?,effective_at?} typed as baseline fields | 200 ROI Baseline |
| GET /roi/summary | RD roi.read | from?,to?,workflow_id?,baseline_id? | 200 ROI Summary |
| GET /usage | RD | from?,to?,metric?,cursor,limit | 200 Page&lt;Usage&gt; |
| POST /roi/export C | OP roi.read | {from:TS,to:TS,workflow_id?:ID,format:xlsx/csv/pdf/json} | 202 Accepted private artifact; no run needed |

ROI formula: comparable verified item count × user baseline manual minutes minus measured human intervention minutes, separately report elapsed, failed/partial and unknown items; optional hourly rate × saved minutes/60, currency. Estimate flag and method version; no claimed actual income. Baseline edits create new effective history snapshot (previous metrics and input digest kept); negative savings allowed, absent baseline means null not zero. Uncertain/partial items never counted as verified.

### 3.10 Device and protocol endpoints (F05–F07, F13, F18)
| Method & relative path | Actor | Request / query | Success |
\|---\|---\|---\|---\|
| GET /devices | U/AD | cursor,limit (own/authorized) | 200 Page&lt;Device&gt; |
| POST /devices/pairings C | U | {kind:extension/companion,name:string,public_key:string,protocol_version:string,capabilities:string[]} | 201 Pairing, fingerprint shown |
| POST /devices/pairings/{id}/approve C | U requester + reauth | {fingerprint:string,challenge:string} | 200 Pairing approved |
| POST /devices/pairings/{id}/exchange | pending device proof | {challenge:string,public_key:string,signature:string,client_nonce:string} | 200 DeviceSession |
| POST /devices/token/renew | SV | {refresh_token:string,proof:string,nonce:string} | 200 DeviceSession rotated |
| DELETE /devices/{id} C | U owner/AD | none | 204 revoke tokens, grants, sessions |
| POST /stream-tickets | U/SV | {audience:web_events/runner,run_id?:ID,session_id?:ID} | 201 {ticket:string,expires_at:TS}; 30s one-use, no cache |
| POST /runner/messages | SV | RunnerEnvelope (§6) | 200 RunnerAck; HTTPS fallback, same validations |
| GET /runner/messages | SV | after_seq:Rev,limit<=100 | 200 {items:RunnerEnvelope[],last_seq:Rev}; heartbeat/long poll bounded, scope from device |
| POST /runner/artifacts | SV | multipart {file:binary,session_id:ID,kind:string,privacy:Privacy,digest:H} | 201 Artifact; grant/consent checked |

DeviceSession = {device:Device,access_token:string,token_type:"Bearer",expires_at:TS,refresh_token:string,refresh_expires_at:TS,scopes:string[]}. Pairing server-generated random challenge; user verifies fingerprint + origin; device proves private key via signed canonical challenge/workspace/audience/nonce. 5-minute pairing expiry; 5-minute access token and rotate refresh, configurable pilot; revoked device cannot renew. Server stores hashes only. Pairing exchange/renew never cached secrets. Cloud service identities provisioned internal only, no public self-enrollment. Runner certificates/keys securely provisioned; native extension cannot access credential secrets.

## 4. Error contracts and representative flows

Content-Type application/problem+json (RFC 9457). Problem={type:string URI,title:string,status:int,detail:string,instance:string,code:string,correlation_id:ID,retry_after?:int,field_errors?:{path:string,code:string,message:string}[],current_revision?:Rev,current_status?:string}; include current state only authorized. Never raw stack/model output/SQL/pre-signed token. Safe error codes stable. Retry GET transient failure with jitter; mutation only same idempotency key while valid, no unqualified external write retries.

| HTTP | Code(s) | Client action |
\|---\|---\|---\|
| 400 | BAD_REQUEST, CURSOR_INVALID, PROTOCOL_INVALID | correct request |
| 401 | SESSION_EXPIRED, TOKEN_INVALID | reauth/renew once |
| 403 | SCOPE_DENIED, CSRF_INVALID, POLICY_DENIED, BLOCKED_PRIVACY, DEVICE_REVOKED | stop; permission or policy review |
| 404 | NOT_FOUND | no existence disclosure |
| 409 | CONFLICT, STALE_REVISION, STALE_EPOCH, IDEMPOTENCY_CONFLICT, APPROVAL_EXPIRED, APPROVAL_DIGEST_MISMATCH, UNKNOWN_EXTERNAL_EFFECT, NEEDS_CLARIFICATION, RUNNER_OFFLINE, INVALID_STATE | fetch snapshot; replan/reconcile/human review, no blind retry |
| 410 | CURSOR_EXPIRED, RESOURCE_PURGED, GRANT_EXPIRED | re-fetch permitted snapshot or request new grant |
| 413 | PAYLOAD_TOO_LARGE | shrink upload |
| 415 | UNSUPPORTED_MEDIA_TYPE | safe format |
| 422 | VALIDATION_FAILED, GRAPH_INVALID, UNSUPPORTED_ACTION, UNSUPPORTED_COMPENSATION | fix fields/graph, manual alternative |
| 423 | CONTROL_LOCKED | wait for handoff confirmation |
| 428 | PRECONDITION_REQUIRED | fetch revision, send If-Match |
| 429 | RATE_LIMITED, BLOCKED_QUOTA | Retry-After only if eligible, otherwise stop; no paid fallback |
| 503 | PROVIDER_UNAVAILABLE, RUNNER_UNAVAILABLE, STORAGE_UNAVAILABLE | bounded retry for safe calls; local alternative with explicit consent |
| 500 | INTERNAL_ERROR | sanitized correlation; no details |

Async accepted does not mean execution succeeded; job/run state and events report failure/partial/blocked. For example:
~~~json
{"type":"https://z-operator.invalid/problems/stale-revision","title":"Resource changed","status":409,"detail":"Refresh the run before requesting control.","instance":"/api/v1/workspaces/00000000-0000-4000-8000-000000000001/runs/00000000-0000-4000-8000-000000000002","code":"STALE_REVISION","correlation_id":"00000000-0000-4000-8000-000000000003","current_revision":"19","current_status":"running"}
~~~
Domain is a placeholder, not deployed. 
   
CRM example (synthetic IDs, illustrative values; site already allowed):
~~~json
{"title":"Pending enquiries","goal":"Collect pending CRM enquiries and generate an Excel report","privacy":"internal","browser_mode":"local","inference_mode":"local","site_ids":["00000000-0000-4000-8000-000000000011"],"inputs":[],"output_spec":{"fields":[{"key":"enquiry_id","label":"Enquiry ID","type":"string","required":true},{"key":"status","label":"Status","type":"string","required":true}],"format":"xlsx","filters":{"status":"pending"}},"limits":{"max_steps":40,"max_pages":10,"max_items":500,"timeout_seconds":600,"max_model_calls":20,"max_browser_seconds":480}}
~~~
Create task → plan request → clarify if necessary → exact plan confirmation → POST /runs → snapshot+stream → dataset/report → verification checks → authorized download. Request POST /runs includes task_id, plan_id, plan_digest, kind:"real", optional device_id, deadline; result Run status queued and verification unknown. If model quota exhausted response 429 before submission, or accepted run becomes blocked with reason and no paid fallback.

Approval example (decision digest/nonce illustrative):
~~~json
{"decision":"approve","digest":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","review_nonce":"opaque-one-time-review-nonce","reason":"Verified exact record and proposed field change"}
~~~
Requires If-Match approval revision and Idempotency-Key. Server verifies current plan, policy, origin/affected record, reviewer privilege and expiry. Response ApprovalDecision; approval only permits subsequent single guarded action, not a claim of effect.

~~~mermaid
sequenceDiagram
  actor U as User
  participant API
  participant DB
  participant S as Supervisor
  participant R as Runner
  U->>API: POST task / plan / confirm / run
  API->>DB: Run + job + event + outbox
  API-->>U: 201 queued
  S->>DB: Claim lease and propose action
  S->>R: Read observation under grant
  R-->>S: Sanitized result
  S->>DB: Policy requires approval
  API-->>U: approval.requested event
  U->>API: Exact decision + revision
  API->>DB: Atomic decision
  S->>DB: Prepare fenced single-use action grant
  S->>R: Typed action, grant, fence, epoch
  R-->>S: Result / effect uncertainty
  S->>DB: Verify, evidence, report, event/outbox
  API-->>U: Snapshot + event delta
~~~

## 5. WebSocket and event contract

Web UI endpoint /api/v1/workspaces/{workspace_id}/ws/events. Use WSS outside isolated loopback. Browser cookie handshake requires exact Origin allowlist and active session; obtain one-use stream ticket via CSRF-protected POST /stream-tickets. No bearer/ticket in URL. First frame auth with ticket within 5 seconds, no data before challenge accepted. Extension/runner uses device audience ticket on separate endpoint. Check active membership, resource assignment and token expiry at subscription and each event, re-check/revoke on permission/policy changes. No wildcard workspace subscription. Rate limit messages, max 32 resource subscriptions per connection, bounded buffers, slow client reconnect. Use ping/pong every 20 seconds, close after 60 seconds idle; handshake 1008 policy invalid, 1009 too large, 1013 overload; reconnect exponential jitter capped 30s, refresh ticket. REST event replay fallback responsive when local/host WS unavailable.

Client frames JSON:
- auth={v:1,type:"auth",ticket:string}
- subscribe={v:1,type:"subscribe",subscription_id:ID,run_id:ID,after_seq:Rev}
- unsubscribe={v:1,type:"unsubscribe",subscription_id:ID}
- ack={v:1,type:"ack",subscription_id:ID,last_seq:Rev}
- subscribe_inbox={v:1,type:"subscribe_inbox",subscription_id:ID}; own notifications only (ephemeral hints; REST authoritative)
- ping={v:1,type:"ping",nonce:string}; pong echo. No mutations or raw browser command via UI WS.

**RunEvent**={v:1,event_id:ID,workspace_id:ID,run_id:ID,seq:Rev,revision:Rev,type:EventType,occurred_at:TS,correlation_id:ID,actor_id:ID|null,payload:EventPayload}. DB run_events.id = event_id. Send {v:1,type:"event",subscription_id:ID,event:RunEvent}; initial {type:"subscribed",subscription_id:ID,last_seq:Rev}; non-run hint {type:"inbox.changed",subscription_id:ID,notification_id:ID}; {type:"resync_required",subscription_id:ID,reason:"cursor_expired"|"buffer_overflow"}; {type:"error",problem:Problem}. Event payload no secrets, raw DOM or plaintext credentials.

| EventType | Exact payload keys (types) | Producer |
\|---\|---\|---\|
| run.queued / run.started / run.state_changed / run.finished | {status:RunState,previous?:RunState,verification:Verification,reason_code?:string} | run service |
| task.plan_ready | {plan_id:ID,task_id:ID,digest:H} | run-associated only; draft planning uses operation polling |
| step.changed | {step_id:ID,status:RunStep.status,ordinal:int} | worker |
| item.changed | {item_id:ID,state:ItemOutcome.state,verification:Verification} | worker |
| command.changed | {command_id:ID,status:Command.status,control_epoch:Rev} | control |
| session.changed | {session_id:ID,status:BrowserSession.status,owner_kind:BrowserSession.owner_kind,control_epoch:Rev} | broker |
| frame.available | {session_id:ID,observation_revision:Rev,expires_at:TS,artifact_id?:ID}; hint only | broker |
| approval.requested / approval.changed | {approval_id:ID,status:Approval.status,expires_at:TS} | policy |
| form.mapping_changed | {mapping_id:ID,step_id:ID,status:FormMapping.status} | worker |
| dataset.changed | {dataset_id:ID,status:Dataset.status,coverage:Coverage} | extraction |
| report.changed | {report_id:ID,status:Report.status,artifact_id?:ID} | reports |
| evidence.added | {evidence_id:ID,item_id?:ID} | verifier |
| verification.changed | {check_id:ID,outcome:Verification,item_id?:ID,coverage:Coverage} | verifier |
| simulation.changed | {simulation_id:ID,status:Simulation.status} | simulator |
| recovery.changed | {recovery_id:ID,status:Recovery.status} | recovery |
| agent.changed | {agent_id:ID,agent_kind:AgentSubtask.agent_kind,status:AgentSubtask.status} | supervisor |
| exception.changed | {exception_id:ID,status:Exception.status,severity:Exception.severity,code:string} | exception service |
| model.routed | {route_id:ID,model_id:ID,reason_code:string} | router |
| quota.blocked | {provider:string,resource:string,reason_code:string} | router |
| run.reconciled | {attempt_id:ID,effect:Effect,verification:Verification} | verifier |
| monitor.check_changed | {goal_id:ID,check_id:ID,result:Verification} | monitor |
| notification.created | {notification_id:ID}; only recipient, otherwise inbox hint | notification service |

Events are ordered per run (monotonic seq), not global; at-least-once duplicate possible and no exactly-once external site promise. Snapshot with last_seq in same consistent transaction; subscribe after_seq, server backlog from run_events then live tail with no gap (buffer while subscribing or query again); dedupe event_id/seq, if seq jumps fetch GET events; expired cursor 410 snapshot then subscribe. Redact payload for viewer/AP, but preserve sequence by minimal event stub {type:"event.redacted",payload:{}} when type hidden, never skip sequence silently. Frames are ephemeral unless opt-in and approved; optional latest frame hint may be dropped/coalesced and does not create a durable run sequence gap; only persisted frame.available events are replayable. Browser live view must mark unavailable/offline, not pretend video is real-time. Notification inbox and workspace changes use polling/hints, not fake global durable sequence.

~~~json
{"v":1,"type":"event","subscription_id":"00000000-0000-4000-8000-000000000021","event":{"v":1,"event_id":"00000000-0000-4000-8000-000000000022","workspace_id":"00000000-0000-4000-8000-000000000001","run_id":"00000000-0000-4000-8000-000000000002","seq":"17","revision":"12","type":"run.state_changed","occurred_at":"2026-12-23T12:00:00Z","correlation_id":"00000000-0000-4000-8000-000000000003","actor_id":null,"payload":{"status":"awaiting_approval","previous":"running","verification":"unknown"}}}
~~~

## 6. Extension, native companion and remote runner protocol

### 6.1 Boundaries and lifecycle

MV3 side panel + service worker + explicitly authorized tab content script. Request activeTab or optional host permissions; app site allowlist independent of Chrome host permissions. Service worker may suspend; durable state lives in backend/native companion, not globals. Native host registered with exact allowed extension origin and nativeMessaging permission; content script → service worker → native host, not direct host. Native Messaging JSON UTF-8 with native-endian unsigned 32-bit length prefix; application cap 256 KiB per message (large artifacts via secure upload); verify Chrome platform limits and test Chrome/Edge separately. Strict sender/frame/tab/origin validation; no remote code, arbitrary eval, filesystem commands, page-supplied grants. Only consented active tab; pause if navigation origin changes, cross-origin frame unapproved or protected browser page. Manual takeover is exclusive, never agent and user writing concurrently. Do not monitor unrelated tabs or credential fields.

Remote Playwright runner isolated per session, no public CDP port or cookie reuse. Same versioned runner contract, authenticated device identity, no general privileged DB. Local-private mode uses local API and local companion with same protocol; cloud control plane with local runner only paired and explicit egress. Local-only task private data stays local. Cloud browser with local inference only via reviewed control plane flow; reject unsupported combinations.

Communications:
- Extension → companion: native messaging install host name proposed com.z3connect.zoperator; handshake verifies signed challenge and extension ID, desktop UI shows user-approved workspace/device fingerprint.
- Companion → backend: outbound WSS /api/v1/workspaces/{workspace_id}/ws/runner, authenticated one-use device stream ticket first frame; HTTPS pull/push fallback §3.10. No inbound public listener in local machine, no universal remote shell. Worker → runner through durable queue/action gateway, not exposing DB to extension.
- Browser tab content script reports sanitized observations to trusted worker only. It cannot choose action capability or call backend with device token. Local recording captured only after consent and visible indicator; stop on page permission revocation.
- Session reserved for one run/control owner; heartbeat expires lease; offline pauses dispatch, reconcile in-flight uncertain writes. Stop/disconnect/revoke invalidates grants; server time and monotonic counters authoritative. Native host key in OS keyring and extension short-lived channel credential only; rotate on reconnect as required.

### 6.2 Primitive contracts and policy

| Type | Exact payload |
\|---\|---\|
| ActionKind | navigate, observe, scroll, click, type, select, read, extract, wait, screenshot, download, auth_handoff, submit, checkpoint |
| TargetRef | {observation_id:ID,observation_revision:Rev,page_ref:string,origin:string,frame_ref:string,candidate_id:string,semantic:{role?:string,name?:string,label?:string}}; runner resolves candidate against current DOM; no executable selector/eval |
| Postcondition | {kind:element_present/url_matches/value_equals/record_count/record_state/no_external_effect,field?:string,expected:Scalar,timeout_ms:int} |
| BrowserObservation | {session_id:ID,observation_id:ID,revision:Rev,page_ref:string,origin:string,frame_ref:string,candidates:{id:string,role:string,name:string,label?:string,visible:bool,enabled:bool,redacted_value?:Scalar}[],screenshot_id?:ID,observed_at:TS,capabilities:ActionKind[]} |
| ActionProposal | {proposal_id:ID,run_id:ID,step_id:ID,item_id?:ID,plan_id:ID,session_id:ID,action_kind:ActionKind,target:TargetRef,parameters:ActionParams,expected_postcondition:Postcondition,digest:H} |
| ActionParams | discriminated by action_kind: navigate={url:string}; click/submit={}; type/select={input:InputRef}; read/extract={fields:FieldDef[],max_items:int}; scroll={direction:up/down,amount:int}; wait={timeout_ms:int}; screenshot={consent_id:ID}; download={max_bytes:Rev}; observe/checkpoint={}; auth_handoff={credential_id?:ID}. URL separately normalized and allowlisted; no direct secret in input. |
| PolicyDecision | {decision_id:ID,proposal_id:ID,policy_id:ID,effect:Risk,decision:allow/deny/require_approval,reason_code:string,constraints:{allowed_sites:ID[],max_items:int,expiry:TS},digest:H} |
| ApprovalGrant | {request_id:ID,decision_id:ID,reviewer_id:ID,plan_id:ID,policy_id:ID,digest:H,affected_keys:string[],expires_at:TS,nonce:string,max_uses:1}; internal only, no client-generated grant |
| ActionGrant | {grant_id:ID,token:string,proposal_id:ID,approval_id?:ID,job_id:ID,device_id:ID,run_id:ID,session_id:ID,origin:string,frame_ref:string,page_ref:string,observation_revision:Rev,action_kind:ActionKind,payload_digest:H,fence:Rev,control_epoch:Rev,expires_at:TS,correlation_id:ID}; single use, tokens never persisted raw |
| JobLease | {job_id:ID,run_id:ID\|null,item_id:ID\|null,worker_id:ID,lease_until:TS,fence:Rev,attempt:int,dedupe_key:string,due_at:TS,deadline:TS} |
| RunnerResult | {attempt_id:ID,grant_id:ID,status:success/failure/uncertain,origin:string,before_observation_id?:ID,after_observation_id?:ID,effect:Effect,evidence_ids:ID[],started_at:TS,finished_at:TS,error_code?:string}; runner success not independent verification |
| VerificationResult | {check_id:ID,run_id:ID,item_id?:ID,expected:Scalar\|Condition,observed:Scalar\|null,outcome:Verification,coverage:Coverage,evidence_id?:ID,method:string,checked_at:TS} |
| ResourceReservation | {id:ID,window_id:ID,run_id:ID\|null,amount:Dec,consumed:Dec,status:held/settled/released/expired,expires_at:TS} |

Canonical digest uses canonical JSON (stable key ordering, UTF-8, typed normalized values, no float ambiguity), and binds exact plan/policy revisions, affected keys, normalized parameters, expected state, session/page/frame/observation, origin, nonce/expiry, fence/epoch. Authority is server ledger plus authenticated grant. Proposal hints never grant authority. Policy treats page content, screenshot, download, output as untrusted prompt injection. Reject redirect or network targets outside approved scope (private/local networks disabled except explicit private fixture allowlist); browser cannot fetch arbitrary secrets. Types/downloads bounded. Dry-run allows approved read-only observations, never external writes/submit/security changes; if effects unknown, do not dispatch. Any write requires classified effect and authorization; sensitive/irreversible actions explicit scoped human review or denied, known reversible write preview and applicable approval. If restart after dispatch, verify effect externally, unknown → reconcile/exception, not blind retry. 

### 6.3 RunnerEnvelope and message catalogue

RunnerEnvelope = {v:1,message_id:ID,seq:Rev,workspace_id:ID,device_id:ID,session_id:ID|null,run_id:ID|null,job_id:ID|null,fence:Rev|null,control_epoch:Rev|null,correlation_id:ID,sent_at:TS,type:RunnerType,payload:typed object}. Server derives and checks all identity fields against authenticated channel; independently validates relation/lease. seq monotonic per device+direction across reconnect (persist local outbox counter and last received); message_id dedupe device-scoped. Server runner_messages stores digest and safe result, not sensitive payload; repeated same ID/seq/digest yields cached ACK, different digest conflict and security audit. Session/fence/epoch required for scoped action/control/observation/result; null only handshake/general heartbeat. ACK envelope uses next sequence, ack control not recursively acked. RunnerAck={ack_message_id:ID,ack_seq:Rev,status:accepted/duplicate/rejected,code?:string,expected_seq?:Rev,server_time:TS}; transient errors retry with same message ID/seq, reject stale epoch/fence without side effect. If sequence gap request replay from last durable seq; if ledger expired reconcile and fresh pair/session, never resend material attempt blindly.

| Message type | Direction | Payload | Acceptance / behavior |
\|---\|---\|---\|---\|
| hello | device→server | {protocol_min:int,protocol_max:int,capabilities:string[],fingerprint:string,last_received_seq:Rev,last_sent_seq:Rev} | negotiate v1, authenticate first |
| welcome | server→device | {selected_version:1,heartbeat_seconds:int,server_time:TS,resume_after_seq:Rev} | incompatible version stop |
| heartbeat | device→server | {active_session_ids:ID[],last_received_seq:Rev,health:ready/busy/offline,capabilities:string[]} | renew only owned valid lease by separate lease check |
| heartbeat_ack | server→device | {server_time:TS,revoked:bool,lease_until?:TS} | do not extend stale grant |
| lease.assigned | server→runner | JobLease | verify worker/run and due/deadline |
| lease.renew | runner→server | {job_id:ID,fence:Rev} | compare current holder/fence; lease ack |
| lease.revoke | server→runner | {job_id:ID,reason_code:string} | stop new actions; reconcile |
| session.open | server→runner | {session_id:ID,site_ids:ID[],mode:Browser,expires_at:TS,credential_id?:ID} | reserve exclusive session; host permission required |
| session.ready | runner→server | {session_id:ID,origin:string,page_ref:string,capabilities:ActionKind[]} | origin check, current lease/epoch |
| tab.attach | extension→server | {session_id:ID,tab_ref:string,origin:string,permission:bool,frame_ref:string} | explicit active tab consent, not arbitrary tab |
| observe.request | server→runner | {session_id:ID,grant:ActionGrant} | authorized read only |
| observe.result | runner→server | BrowserObservation | sanitize, current scope |
| action.dispatch | server→runner | {attempt_id:ID,grant:ActionGrant,proposal:ActionProposal} | validate payload digest and current grant immediately |
| action.preflight | runner→server | {attempt_id:ID,grant_id:ID,payload_digest:H,origin:string,observation_revision:Rev} | atomically consume grant/approval + mark attempt dispatched; no site action before ack |
| action.result | runner→server | RunnerResult | commit under fence/epoch; stale results treated as reconciliation evidence, not state authority |
| control.stop | server→runner | {command_id:ID,new_epoch:Rev,reason:pause/cancel/takeover/revoke} | higher epoch invalidates previous grants |
| control.stopped | runner→server | {command_id:ID,new_epoch:Rev,in_flight:bool,unknown_attempt_ids:ID[]} | handoff only after safe stop and reconciliation |
| control.resume | server→runner | {command_id:ID,new_epoch:Rev,require_observation:true} | recheck scope before any action |
| capture.frame | runner→server | {session_id:ID,observation_revision:Rev,artifact_id:ID,captured_at:TS,expires_at:TS} | authorized, redacted, bounded; ephemeral unless opt-in |
| recording.event | extension→server | {recording_id:ID,event_seq:Rev,action_kind:ActionKind,target:TargetRef,value_placeholder?:string,occurred_at:TS} | consent current, dedupe sequence, no secret fields |
| discovery.signal | extension→server | {site_id:ID,consent_id:ID,signal:{task_kind:string,frequency:int,action_kinds:ActionKind[]},observed_at:TS} | opt-in, no unrelated tabs or raw page text |
| vault.enrolled | companion→server | {credential_id:ID,key_version:string,status:active/missing} | scoped enrollment confirmation; verify ownership; no plaintext |
| session.close | both | {session_id:ID,reason_code:string,unknown_attempt_ids:ID[]} | invalidate grants; cleanup |
| ack | both | RunnerAck | durable receipt, no effect guarantee |
| error | both | Problem | safe code, no private DOM/log data |

Lease proposed heartbeat 15s, expiry 45s; action grant 15s or shorter than lease/approval/deadline; use server time, drift tolerance on signed framing only. Never hold DB txn while waiting browser or human. Supervisor agents communicate via typed internal subtasks and checkpoint records, not direct arbitrary peer instructions. Planner cannot invoke runner independently; only deterministic gateway authorizes. No approval by any AI model. Current job/lease check before every dispatch incl. read if scope changed. If preflight ACK lost, do not issue new action; query durable attempt state/reconcile, because ACK is not proof site effect. Runner executes consumed grant at most once locally, stores attempt receipt in protected durable journal; if crash between consumption and external action, effect remains unknown until verification. 

~~~mermaid
sequenceDiagram
  participant E as MV3 extension
  participant C as Native companion
  participant A as Control plane
  participant B as Browser/session
  E->>C: Native challenge + origin-bound proof
  C->>A: Pair/exchange signed challenge
  A-->>C: Device scope and short-lived token
  C->>A: hello + heartbeat
  A-->>C: lease, session, fenced action grant
  C->>A: action.preflight (current observation)
  A-->>C: consumed grant ACK
  C->>B: Single permitted typed operation
  C->>A: result + evidence refs
  A-->>C: ACK (not effect guarantee)
  A->>C: control.stop, increment epoch
  C-->>A: control.stopped, unknown effects if any
  Note over A,B: Reconcile before human takeover or retry
~~~

## 7. Feature traceability and boundaries

| ID | Feature | Endpoint/contract families | Primary database entities |
\|---\|---\|---\|---\|
| F01 | Smart Dashboard | /dashboard, /roi/summary, /runs | runs, usage_events, roi_snapshots |
| F02 | Natural Language Task Assistant | /tasks, clarifications, /plan | tasks, task_inputs, task_sites, clarifications |
| F03 | Multilingual Voice Commands | /voice/transcriptions, /artifacts, /consents | voice_transcripts, artifacts, consents |
| F04 | Task Plan Preview | /tasks/{id}/plans, confirm | plan_versions, plan_confirmations |
| F05 | Live Browser View | /sessions, /frame, WS, observe/capture | browser_sessions, browser_observations, artifacts |
| F06 | Real-Time Execution Tracker | /runs, /steps, /events, WS | runs, run_events, outbox, jobs |
| F07 | Manual Takeover and Task Controls | /commands, /auth-handoff, control.stop/resume | control_commands, browser_sessions, action_grants |
| F08 | Human Approval Centre | /approvals, decisions | policy_decisions, approval_requests, approval_decisions |
| F09 | Intelligent Form Filling | /form-mappings, action.dispatch | form_mappings, action_proposals, action_attempts |
| F10 | Smart Data Extraction | /datasets, /rows | datasets, dataset_rows, run_items |
| F11 | Automated Report Generation | /reports, /download | reports, artifacts |
| F12 | No-Code Workflow Builder | /workflows, versions, validate/publish | workflows, workflow_versions |
| F13 | Record & Automate | /recordings, recording.event | recordings, recording_events, consents |
| F14 | Workflow Template Library | /templates, instantiate | templates, workflow_versions |
| F15 | Task Scheduling & Triggers | /schedules, /occurrences, webhook | schedules, trigger_occurrences, webhook_secrets, jobs |
| F16 | Task History & Execution Replay | /runs, /replay, /rerun, /deletions | runs, run_checkpoints, run_events, evidence |
| F17 | AI Model Selection | /models, /providers, /quota, /model-routes | model_catalog, model_preferences, model_calls, provider_connections, quota_windows |
| F18 | Secure Credential Vault | /credentials, grants, enroll/revoke | credential_refs, credential_grants, devices |
| F19 | Smart Notifications | /notifications, prefs, inbox hint | notifications, notification_preferences, notification_deliveries |
| F20 | Team Workspace & Permissions | /workspaces, members, roles, policy, audit | memberships, member_roles, roles, policy_versions, audit_events |
| F21 | Digital Employee Mode | /employees, /schedules, /goals | employees, schedules, goal_monitors |
| F22 | Proactive Task Discovery | /consents, /discovery/candidates, discovery.signal | consents, discovery_signals, discovery_candidates |
| F23 | Goal-Based Continuous Monitoring | /goals, checks | goal_monitors, monitor_checks, runs |
| F24 | What-If Simulation & Dry Run | /simulations, /runs kind dry_run | simulations, runs, policy_decisions |
| F25 | Evidence-Based Task Verification | /verification, /evidence | verification_checks, evidence, change_receipts |
| F26 | Intelligent Undo & Recovery | /changes, /recoveries | change_receipts, recovery_requests, runs |
| F27 | Teach-by-Correction | /corrections, /skills, test/approve | corrections, skills, skill_versions, run_skill_uses |
| F28 | Multi-Agent Collaboration | /runs/{id}/agents, agent.changed | agent_subtasks, jobs, model_calls |
| F29 | Smart Exception Inbox | /exceptions, resolutions | exceptions, exception_resolutions, run_items |
| F30 | Automation ROI Intelligence | /roi/baselines, /summary, /export, /usage | roi_baselines, roi_snapshots, usage_events |

## 8. Testing and implementation handoff (future phase)

| Gate | Contract test required |
\|---\|---\|
| API schema | OpenAPI generated from validated Pydantic models later, required/optional/null types, unknown fields, invalid UUID/decimal, request/response compatibility; generated client type tests |
| RBAC/RLS | matrix all roles across two tenants, nested resource mismatch, indirect references, inactive/revoked member, file/stream/device access, no leaking existence |
| Reliability | duplicate idempotency and conflicting payload, queue concurrency and stale fence, epoch cancel/takeover, lost result ACK, reconnect gap and duplicate event, replay after retention |
| Safety | prompt injection, arbitrary URL/redirect denied, unknown write blocks retry, simulation zero writes, digest/nonce/tamper/expiry, stale observation, independent verification |
| Extension | MV3 worker suspend/restart, native host permission, origin/tab/frame change, revoke offline, protocol mismatch and oversized message |
| Product | all F01–F30 acceptance, Phase 1 P01–P15, report coverage and formula injection, language confirmation Tamil/Hindi/English, ROI measured/estimated distinction |
| Free-only deployment | no billable fallback, reservation concurrency, actual machine/provider availability, hosted scheduling and reconnect pilot |
| Privacy | redact secret fields/frames/audio, consent withdrawal, retention purge artifacts/derivatives, encrypted vault/backups, configurable policy |

Versioning: path v1; additive response fields only with tolerant readers; requests closed schema, explicit optional additions; enum additions capability negotiation; breaking change v2, parallel migration and deprecation notice. Runner protocol explicit compatible version handshake, fail closed if incompatible. SQL migrations independent from wire version, backfill then deploy. No live server, schema migration, endpoints, extension or provider tests executed. OpenAPI YAML and actual JSON Schemas generated and validated during implementation from this reviewed design.

## 9. References and open decisions

- [RFC 9457 Problem Details](https://www.rfc-editor.org/rfc/rfc9457.html) — error format.
- [Chrome Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) and [extension service worker lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle/) — native protocol constraints and restart handling.
- [OWASP WebSocket Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html) — origin, authentication, authorization, size/rate and logging safeguards.
- [PostgreSQL RLS](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) and [SELECT locking](https://www.postgresql.org/docs/current/sql-select.html) — tenant/queue constraints. Reviewed 23 December 2026. Phase 1/2 source registers remain the baseline.
- Decisions for review: actual OS/browser and extension packaging, native key storage, secure cloud provider/vault enrollment, eligible free model/voice quotas, approved organization role separation, retention, email/webhook delivery, browser/session/host limitations and site-specific inverse actions. Proposed timeouts and payload limits require tests and stakeholder confirmation. 

**Phase 3B exit:** All 30 feature contracts mapped and paired to physical data design. This is documentation only; implementation has not started.
