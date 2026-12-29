# Original journeys · Phase 1 checkpoint

IDs and feature names follow the original release assessment. Evidence keys and file paths are in [the fixes register](03-fixes-implemented.md). A dash means no finding or change. Later gates have no new journey result. Component tests do not count as complete journeys.

|ID|Feature|Preconditions|User actions|Expected|Actual|Root cause|Files changed / fix|Local|Hosted|Evidence|Remaining limitation|
|---|---|---|---|---|---|---|---|---|---|---|---|
|1|Registration|New user|Register and verify email|Create one account|Unicode signup and local verification succeeded. Duplicate email rejected|—|C|PASS|NOT TESTED|A,C|Hosted retest pending|
|2|Organization|Signed in|Create organization|Persist membership|API created organization and returned owner membership|—|—|PASS|NOT TESTED|B|Hosted retest pending|
|3|Onboarding|Owner|Continue setup and opt into roles|Enable only selected operational access|Operator and editor enabled explicitly. Schedules appeared|—|—|PASS|NOT TESTED|A|Hosted retest pending|
|4|Team roles|Owner and peer|Assign and replace roles|Enforce distinct rights|Admin had disabled creation. Viewer read workflows. Editor could edit. Operator could not list members|—|T|PASS|NOT TESTED|T,B|Hosted retest pending|
|5|Workspace switcher|Two workspaces|Switch A to B and back|Restore selected workspace|Switched back and managed A membership|—|T|PASS|NOT TESTED|T|Hosted retest pending|
|6|Visible workspace separation|A has exclusive site|Open B security|Hide A records|Exclusive site absent. Foreign membership reads returned 404 both ways|—|T, C|PASS|NOT TESTED|T,C|Hosted retest pending|
|7|Multiple tabs|Two tabs|Sign in as peer in second|Clear first identity|First tab returned to login and removed previous workspace|—|T|PASS|NOT TESTED|T|Hosted retest pending|
|8|Team invitation|Owner|Invite viewer|Deliver join token|Loopback mailbox received invitation|—|T|PASS|NOT TESTED|T|Hosted retest pending|
|9|Dashboard|53 synthetic runs|Read metrics and check denied requests|Count full period and distinguish verification|51 completed, one failed, one blocked, 52 unknown, one open exception. No editor or data-only metric fetch|50-row cap, status conflation, broad UI role|D, T|PARTIAL|NOT TESTED|D,T|Live load and ROI pending|
|10|Profile & session|Active account|Edit name, renew, reload, sign out, reset|Persist name and revoke prior session|CSRF renew returned 200. Name persisted. Code reset revoked only affected session|—|C|PASS|NOT TESTED|A,C|Hosted retest pending|
|11|Invitation acceptance|Invited peer|Paste invitation link|Join with assigned rights|Read-only workflow and schedule controls verified|—|T|PASS|NOT TESTED|T|Hosted retest pending|
|12|Two simultaneous browser profiles|Recovered user|Sign in concurrently|Keep each profile isolated|Fresh browser required login and both sessions returned membership 200|—|C|PASS|NOT TESTED|C|Same account workspace only|
|13|Approver access and restrictions|Approver|Open approvals then task creation|Allow queue and deny creation|Approvals accessible and task creation forbidden|—|T|PASS|NOT TESTED|T|Hosted retest pending|
|14|Approval decisions|Assigned proposal|Review and decide|Persist authorized decision|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|15|Audit log|Owner|Create custom role and inspect log|Show corresponding event|role.create appeared at 390 px|—|T|PARTIAL|NOT TESTED|T|Completeness and redaction pending|
|16|Browser navigation and screen size|Desktop and mobile|Use navigation and protected links|Reach permitted destinations without overflow|Mobile audit menu returned to dashboard. Hosted recovery and signed-out redirects verified at two widths|Stale email selector|T, H|PARTIAL|PARTIAL|T,H|Signed-in hosted and other browsers pending|
|17|Full browser restart|Persisted account|Close and relaunch Chromium|Require login and preserve data|Two fresh launches required login and restored workspace access|—|C|PASS|NOT TESTED|C|Workspace only, no skill persistence check|
|18|Settings and site access|Two workspaces|Inspect site settings|Keep authorized sites separate|A-only site hidden in B|—|T|PARTIAL|NOT TESTED|T|Full settings lifecycle pending|
|19|Inference preference|Eligible account|Change preference and reload|Retain approved setting|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|20|Models|Configured free provider|Inspect model eligibility|Show actual availability|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|21|Connections and Windows companion|Isolated device|Install and pair|Match fingerprint|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|22|Reconnect a device|Paired device|Restart and reconnect|Restore authorized access|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|23|Extension UI|Extension installed|Attach and revoke tab|Stop reads on revocation|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|24|Vault|Synthetic alias|Enroll and revoke|Invalidate reference|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|25|Task drafts|Operator|Create and edit draft|Persist latest revision|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|26|Task status filter|Mixed tasks|Filter and archive|Show only matching rows|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|27|Incomplete instructions|Incomplete task|Submit ambiguous text|Request clarification|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|28|Natural-language planning|Eligible free model|Plan scoped task|Persist validated plan|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|29|Website monitoring|Approved site|Monitor change|Record verified outcome|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|30|Workflow builder|Editor|Validate and publish|Persist version|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|31|Templates|Published workflow|Create and reuse template|Recreate intended steps|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|32|Recordings|Consenting user|Record and stop|Persist allowed steps only|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|33|Form automation|Synthetic form|Review dynamic submission|Verify exact effect|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|34|Schedule controls|Published workflow|Enable and disable|Update due state|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|35|Dry-run trigger|Test schedule|Trigger dry run|Zero external writes|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|36|Unattended schedule|PC off|Observe consecutive due times|Persist single execution per occurrence|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|37|Schedule cleanup|Inactive schedule|Clean up|Prevent future dispatch|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|38|Digital employees|Bounded employee|Activate and reach limit|Enforce limit|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|39|Skills|Skill version|Test then approve|Preserve gated state|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|40|Goals|Finite goal|Repeat measurements|Stop at condition|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|41|Discovery|Synthetic history|Inspect candidate|Trace to source|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|42|Live runs and cancellation|Active run|Cancel and reload|Persist terminal outcome|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|43|History and replay|Historical run|Replay|No mutations|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|44|Evidence and verification|Completed run|Compare evidence to result|Match verification state|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|45|Datasets|Large dataset|Page and filter|No missing or duplicate records|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|46|Reports|Known rows|Export and inspect files|Match formats and contents|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|47|Exceptions|Open exception|Resolve|Persist resolution|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|48|Recovery|Unknown effect|Request recovery|Prevent blind retry|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|49|Analytics|Known baseline|Compare calculations|Match source totals|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
|50|Notifications|Two recipients|Read and reload preferences|Isolate receipts and settings|—|—|—|NOT TESTED|NOT TESTED|—|Later gate|
