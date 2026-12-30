"""Durable PostgreSQL SKIP LOCKED worker with lease fencing, checkpoints, and synthetic CRM adapter."""
from __future__ import annotations

import asyncio
import json
from dataclasses import dataclass, replace
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import Connection, text

from z_operator.api.errors import ApiProblem
from z_operator.api.security import canonical_json_sha256, sha256_bytes
from z_operator.application import public_page
from z_operator.application.events import emit_run_event
from z_operator.application.fixture_write import execute_fixture_dispatch, prepare_fixture_approval
from z_operator.application.fixture_write_browser import PAGE as FIXTURE_STATUS_PAGE
from z_operator.application.fixture_write_browser import browser_fixture_status
from z_operator.application.local_browser import ADAPTER_ID as LOCAL_BROWSER_ADAPTER_ID
from z_operator.application.local_browser import PILOT_ORIGIN, READABLE_FIELDS, FixtureBrowserError, FixtureResult, FixtureScope, extract_fixture
from z_operator.application.model_router import GroqPlanner, ModelRouter, ProviderRateLimitedError, ProviderUnavailableError
from z_operator.application.operational_completion import deliver_in_app_notification, execute_deletion_job
from z_operator.application.planner_graph import PlannerState, run_langgraph_planner
from z_operator.application.quotas import ensure_default_quota_window
from z_operator.application.reports import generate_report_bytes
from z_operator.application.scheduling_monitoring import (
    claim_due_goal_check_and_enqueue_run,
    claim_due_schedule_occurrences,
    complete_agent_subtask,
    ensure_agent_subtask,
    fail_open_subtasks,
    finalize_goal_check_from_run,
    pilot_crm_allowed,
    pilot_crm_graph,
    propagate_parent_cancellation_to_subtasks,
)
from z_operator.application.voice import VoiceTranscriptionError, transcribe_audio_bytes
from z_operator.config import get_settings
from z_operator.infrastructure.db import DatabaseRegistry
from z_operator.infrastructure.storage import DEFAULT_ARTIFACT_ROOT, ArtifactStore, LocalArtifactStore, get_artifact_store
from z_operator.worker.synthetic_crm import (
    ADAPTER_ID,
    build_source_ref,
    extract_synthetic_crm_records,
)


@dataclass(frozen=True)
class ClaimedJob:
    workspace_id: UUID
    id: UUID
    kind: str
    run_id: UUID | None
    item_id: UUID | None
    payload: dict[str, Any]
    fence: int
    attempts: int
    max_attempts: int
    dedupe_key: str


class PermanentJobError(Exception):
    """Raised when a job fails due to policy, consent, or validation error that must not retry."""


@dataclass
class LocalFixtureRun:
    scope: FixtureScope | None = None
    result: FixtureResult | None = None
    write_requested: bool = False
    observed_status: str | None = None
    error_detail: str | None = None


class WorkerEngine:
    def __init__(
        self,
        db: DatabaseRegistry,
        *,
        artifact_store: ArtifactStore | None = None,
        worker_id: UUID | None = None,
        model_router: ModelRouter | None = None,
        allow_synthetic_adapters: bool | None = None,
    ) -> None:
        self.db = db
        self.artifact_store = artifact_store or get_artifact_store()
        local_root = self.artifact_store.root if isinstance(self.artifact_store, LocalArtifactStore) else DEFAULT_ARTIFACT_ROOT
        self.fixture_state_root = local_root.parent / "fixture-state"
        self.worker_id = worker_id or uuid4()
        settings = get_settings()
        self.local_fixture_port = settings.zo_r1_fixture_port if settings.zo_plane == "local" and settings.zo_env != "production" else None
        self.allow_synthetic_adapters = (
            get_settings().zo_allow_synthetic_adapters
            if allow_synthetic_adapters is None
            else allow_synthetic_adapters
        )
        cfg = get_settings()
        self.model_router = model_router or ModelRouter.configured(
            synthetic=self.allow_synthetic_adapters, live=cfg.zo_allow_live_providers and cfg.zo_free_only,
            key=cfg.zo_groq_api_key.get_secret_value() if cfg.zo_groq_api_key else None,
        )

    def reclaim_expired(self) -> int:
        with self.db.worker_claim_tx() as conn:
            val = conn.execute(text("SELECT zo.worker_reclaim_expired_leases()")).scalar_one()
            return int(val)

    def poll_due_schedules_and_goals(self, *, limit: int = 20) -> int:
        """Discover due schedules & goal monitors via least-privilege helpers, then dispatch inside tenant worker_tx."""
        dispatched = 0
        with self.db.worker_claim_tx() as conn:
            sched_ws_ids = [
                UUID(str(r))
                for r in conn.execute(
                    text("SELECT workspace_id FROM zo.worker_list_due_schedule_workspaces(:lim)"),
                    {"lim": limit},
                )
                .scalars()
                .all()
            ]
            due_goals = [
                (UUID(str(r["workspace_id"])), UUID(str(r["goal_id"])))
                for r in conn.execute(
                    text("SELECT workspace_id, goal_id FROM zo.worker_list_due_goal_monitors(:lim)"),
                    {"lim": limit},
                )
                .mappings()
                .all()
            ]

        for ws_id in sched_ws_ids:
            with self.db.worker_tx(workspace_id=ws_id) as conn:
                claimed = claim_due_schedule_occurrences(conn, workspace_id=ws_id, limit=limit)
                dispatched += len(claimed)

        for ws_id, goal_id in due_goals:
            with self.db.worker_tx(workspace_id=ws_id) as conn:
                res = claim_due_goal_check_and_enqueue_run(conn, workspace_id=ws_id, goal_id=goal_id)
                if res.get("claimed"):
                    dispatched += 1

        return dispatched

    def claim_next(self, *, lease_seconds: int = 45) -> ClaimedJob | None:
        with self.db.worker_claim_tx() as conn:
            row = conn.execute(
                text("SELECT * FROM zo.worker_claim_next_job(:wid, :lease)"),
                {"wid": str(self.worker_id), "lease": lease_seconds},
            ).mappings().first()
        if row is None:
            return None
        return ClaimedJob(
            workspace_id=row["workspace_id"],
            id=row["id"],
            kind=str(row["kind"]),
            run_id=row["run_id"],
            item_id=row["item_id"],
            payload=dict(row["payload"]) if isinstance(row["payload"], dict) else {},
            fence=int(row["fence"]),
            attempts=int(row["attempts"]),
            max_attempts=int(row["max_attempts"]),
            dedupe_key=str(row["dedupe_key"]),
        )

    def _check_fence(self, conn: Connection, job: ClaimedJob) -> bool:
        """Verify this worker still holds the active fence on the job (prevents stale overwrite)."""
        row = conn.execute(
            text(
                "SELECT status, fence FROM zo.jobs "
                "WHERE workspace_id = :ws AND id = :jid FOR UPDATE"
            ),
            {"ws": str(job.workspace_id), "jid": str(job.id)},
        ).mappings().first()
        return row is not None and row["status"] == "leased" and int(row["fence"]) == job.fence

    def _local_browser_lease_seconds(self, conn: Connection, job: ClaimedJob) -> int:
        remaining = conn.execute(
            text(
                "SELECT EXTRACT(EPOCH FROM LEAST(lease_until, deadline) - clock_timestamp()) FROM zo.jobs "
                "WHERE workspace_id = :ws AND id = :id AND status = 'leased' "
                "AND fence = :fence AND payload->>'claimed_by' = :worker AND lease_until IS NOT NULL "
                "AND LEAST(lease_until, deadline) > clock_timestamp() FOR UPDATE"
            ),
            {"ws": job.workspace_id, "id": job.id, "fence": job.fence, "worker": str(self.worker_id)},
        ).scalar_one_or_none()
        return int(remaining) if remaining is not None else 0

    def _mark_job_done(self, conn: Connection, job: ClaimedJob) -> bool:
        updated = conn.execute(
            text(
                "UPDATE zo.jobs SET status = 'done', lease_until = NULL "
                "WHERE workspace_id = :ws AND id = :jid AND status = 'leased' AND fence = :f "
                "RETURNING id"
            ),
            {"ws": str(job.workspace_id), "jid": str(job.id), "f": job.fence},
        ).first()
        return updated is not None

    def _mark_job_failed(self, conn: Connection, job: ClaimedJob, reason: str, *, permanent: bool = False) -> None:
        next_status = "dead" if (permanent or job.attempts >= job.max_attempts) else "queued"
        failed = conn.execute(
            text(
                "UPDATE zo.jobs SET status = :st, lease_until = NULL, worker_id = NULL, "
                "payload = payload || CAST(:err AS jsonb) "
                "WHERE workspace_id = :ws AND id = :jid AND fence = :f AND status = 'leased' RETURNING id"
            ),
            {
                "ws": str(job.workspace_id),
                "jid": str(job.id),
                "f": job.fence,
                "st": next_status,
                "err": json.dumps({"last_error": reason[:300]}),
            },
        ).first()
        if failed is None:
            return
        if job.kind == "plan.compile" and next_status == "dead":
            conn.execute(
                text(
                    "UPDATE zo.tasks SET status = 'draft' WHERE workspace_id = :ws AND id = :tid "
                    "AND status = 'planning' AND NOT EXISTS (SELECT 1 FROM zo.jobs WHERE workspace_id = :ws "
                    "AND kind = 'plan.compile' AND payload->>'task_id' = :task AND status IN ('queued', 'leased'))"
                ),
                {"ws": job.workspace_id, "tid": UUID(str(job.payload["task_id"])), "task": str(job.payload["task_id"])},
            )
        if job.kind == "voice.transcribe" and "voice_id" in job.payload:
            self._mark_voice_failed(conn, job.workspace_id, UUID(str(job.payload["voice_id"])))
        elif job.kind == "provider.verify" and "provider" in job.payload and not self.allow_synthetic_adapters:
            conn.execute(
                text(
                    "UPDATE zo.provider_connections SET status = 'blocked', verified_at = NULL, revision = revision + 1 "
                    "WHERE workspace_id = :ws AND provider = :prov"
                ),
                {"ws": str(job.workspace_id), "prov": str(job.payload["provider"])},
            )

    def execute_claimed(self, job: ClaimedJob) -> bool:
        """Execute a previously claimed job under its tenant worker_tx. Returns True if committed."""
        try:
            if job.kind == "action.dispatch" and self.local_fixture_port is not None:
                path = self.fixture_state_root / f"{job.workspace_id}.sqlite"
                return execute_fixture_dispatch(self.db, job, self.worker_id, self.local_fixture_port, path)
            local_run: LocalFixtureRun | None = None
            hosted_crm = job.payload.get("pilot_crm") is True and pilot_crm_allowed(get_settings(), job.workspace_id)
            public_read = job.payload.get("public_read") is True and public_page.enabled(get_settings())
            if job.kind == "run.execute" and (self.local_fixture_port is not None or hosted_crm or public_read):
                local_run = LocalFixtureRun()
                with self.db.worker_tx(workspace_id=job.workspace_id) as conn:
                    if self._local_browser_lease_seconds(conn, job) <= 0:
                        return False
                    self._handle_run_execute(conn, job, local_run=local_run, prepare_only=True)
                    remaining = self._local_browser_lease_seconds(conn, job)
                if local_run.scope is not None and remaining > 1:
                    try:
                        # Chromium is never started while a database transaction is open.
                        bounded = replace(local_run.scope, timeout_seconds=min(local_run.scope.timeout_seconds, remaining - 1))
                        if public_read:
                            if bounded.public_origin in public_page.PAGES and list(bounded.fields) == public_page.FIELDS:
                                local_run.result = asyncio.run(public_page.read_page(bounded.timeout_seconds, bounded.public_origin))
                            else:
                                local_run.result = asyncio.run(public_page.read_page(
                                    bounded.timeout_seconds, bounded.public_origin, fields=bounded.fields, path=bounded.allowed_paths[0],
                                ))
                        elif local_run.write_requested:
                            status_path = self.fixture_state_root / f"{job.workspace_id}.sqlite"
                            status_path.parent.mkdir(parents=True, exist_ok=True)
                            local_run.observed_status = asyncio.run(browser_fixture_status(
                                bounded.port, status_path, submit=False, budget=bounded.timeout_seconds,
                            ))
                        else:
                            local_run.result = asyncio.run(extract_fixture(bounded))
                    except (FixtureBrowserError, ImportError, OSError) as exc:
                        local_run.error_detail = f"{type(exc).__name__}: {str(exc)[:180]}"
            with self.db.worker_tx(workspace_id=job.workspace_id) as conn:
                if local_run is not None and self._local_browser_lease_seconds(conn, job) <= 0:
                    return False
                if local_run is None and not self._check_fence(conn, job):
                    return False

                if job.kind == "plan.compile":
                    self._handle_plan_compile(conn, job)
                elif job.kind == "run.execute":
                    self._handle_run_execute(conn, job, local_run=local_run)
                elif job.kind == "report.generate":
                    self._handle_report_generate(conn, job)
                elif job.kind == "verification.recheck":
                    self._handle_verification_recheck(conn, job)
                elif job.kind == "voice.transcribe":
                    self._handle_voice_transcribe(conn, job)
                elif job.kind == "provider.verify":
                    self._handle_provider_verify(conn, job)
                elif job.kind == "simulation.run":
                    self._handle_simulation_run(conn, job)
                elif job.kind == "recovery.execute":
                    self._handle_recovery_execute(conn, job)
                elif job.kind == "deletion.execute":
                    self._handle_deletion_execute(conn, job)
                else:
                    raise ValueError(f"Unsupported job kind: {job.kind}")

                return self._mark_job_done(conn, job)
        except PermanentJobError as exc:
            with self.db.worker_tx(workspace_id=job.workspace_id) as conn:
                self._mark_job_failed(conn, job, str(exc), permanent=True)
            return False
        except Exception as exc:
            with self.db.worker_tx(workspace_id=job.workspace_id) as conn:
                self._mark_job_failed(conn, job, str(exc), permanent=False)
            return False

    def process_one(self, *, lease_seconds: int = 45) -> UUID | None:
        job = self.claim_next(lease_seconds=lease_seconds)
        if job is None:
            return None
        self.execute_claimed(job)
        return job.id

    def drain(self, *, max_jobs: int = 50, lease_seconds: int = 45) -> int:
        self.poll_due_schedules_and_goals()
        processed = 0
        for _ in range(max_jobs):
            jid = self.process_one(lease_seconds=lease_seconds)
            if jid is None:
                break
            processed += 1
        return processed

    # --- Job Handlers ---

    def _handle_plan_compile(self, conn: Connection, job: ClaimedJob) -> None:
        task_id = UUID(str(job.payload["task_id"]))
        trow = conn.execute(
            text(
                "SELECT id, owner_id, title, goal, privacy, inference_mode, output_spec, limits, revision "
                "FROM zo.tasks WHERE workspace_id = :ws AND id = :tid FOR UPDATE"
            ),
            {"ws": str(job.workspace_id), "tid": str(task_id)},
        ).mappings().first()
        if trow is None:
            return

        unanswered_req = int(
            conn.execute(
                text(
                    "SELECT COUNT(*) FROM zo.clarifications "
                    "WHERE workspace_id = :ws AND task_id = :tid AND required = true AND answered_at IS NULL"
                ),
                {"ws": str(job.workspace_id), "tid": str(task_id)},
            ).scalar_one()
        )
        already_answered = int(
            conn.execute(
                text(
                    "SELECT COUNT(*) FROM zo.clarifications "
                    "WHERE workspace_id = :ws AND task_id = :tid AND answered_at IS NOT NULL"
                ),
                {"ws": str(job.workspace_id), "tid": str(task_id)},
            ).scalar_one()
        )

        site_rows = conn.execute(
            text(
                "SELECT s.id, s.origin, s.capabilities FROM zo.task_sites ts "
                "JOIN zo.site_scopes s ON s.workspace_id = ts.workspace_id AND s.id = ts.site_id "
                "WHERE ts.workspace_id = :ws AND ts.task_id = :tid AND s.enabled = true "
                "ORDER BY ts.created_at ASC"
            ),
            {"ws": str(job.workspace_id), "tid": str(task_id)},
        ).mappings().all()
        if not site_rows:
            raise ValueError("Task has no enabled site scopes; refusing to compile plan without permitted origin.")
        frozen_site_ids = [str(sr["id"]) for sr in site_rows]
        frozen_origins = {str(sr["id"]): str(sr["origin"]) for sr in site_rows}
        site_capabilities = {
            str(sr["id"]): [str(c) for c in (sr["capabilities"] or [])]
            for sr in site_rows
        }

        input_rows = conn.execute(
            text(
                "SELECT name, kind, value, artifact_id, credential_id, privacy "
                "FROM zo.task_inputs WHERE workspace_id = :ws AND task_id = :tid ORDER BY name ASC"
            ),
            {"ws": str(job.workspace_id), "tid": str(task_id)},
        ).mappings().all()
        frozen_inputs = [
            {
                "name": str(ir["name"]),
                "kind": str(ir["kind"]),
                "value": ir["value"],
                "artifact_id": str(ir["artifact_id"]) if ir["artifact_id"] else None,
                "credential_id": str(ir["credential_id"]) if ir["credential_id"] else None,
                "privacy": str(ir["privacy"]),
            }
            for ir in input_rows
        ]
        frozen_limits = dict(trow["limits"]) if isinstance(trow["limits"], dict) else {}
        expected_output = dict(trow["output_spec"]) if isinstance(trow["output_spec"], dict) else {"fields": []}

        pol_row = conn.execute(
            text(
                "SELECT ws.policy_id, pv.rules FROM zo.workspace_settings ws "
                "JOIN zo.policy_versions pv ON pv.workspace_id = ws.workspace_id AND pv.id = ws.policy_id "
                "WHERE ws.workspace_id = :ws"
            ),
            {"ws": str(job.workspace_id)},
        ).mappings().one()
        policy_id = str(pol_row["policy_id"])
        pol_rules = pol_row["rules"] if isinstance(pol_row["rules"], dict) else {}
        deny_kinds = [str(k) for k in (pol_rules.get("deny_action_kinds") or [])]

        wf_ver_id_raw = job.payload.get("workflow_version_id")
        pinned_wf_ver_id: str | None = None
        compiled_graph: dict[str, Any] | None = None
        plan_digest: bytes | None = None
        model_id: str | None = None

        if wf_ver_id_raw:
            wv_row = conn.execute(
                text(
                    "SELECT id, graph, output_schema, status, digest "
                    "FROM zo.workflow_versions WHERE workspace_id = :ws AND id = :wvid"
                ),
                {"ws": str(job.workspace_id), "wvid": str(wf_ver_id_raw)},
            ).mappings().first()
            if wv_row is None or wv_row["status"] != "published":
                raise PermanentJobError(
                    "Plan compilation rejected: referenced workflow_version_id does not exist or is not published."
                )
            pinned_wf_ver_id = str(wv_row["id"])
            wv_graph = dict(wv_row["graph"]) if isinstance(wv_row["graph"], dict) else {"schema_version": 1, "nodes": []}
            frozen_scope = {
                "title": str(trow["title"]),
                "goal": str(trow["goal"]),
                "intent_revision": int(trow["revision"]),
                "owner_id": str(trow["owner_id"]),
                "site_ids": frozen_site_ids,
                "site_origins": frozen_origins,
                "inputs": frozen_inputs,
                "limits": frozen_limits,
                "workflow_version_id": pinned_wf_ver_id,
            }
            wv_nodes: list[dict[str, Any]] = []
            for idx_n, raw_n in enumerate(wv_graph.get("nodes") or []):
                if not isinstance(raw_n, dict):
                    continue
                n_args = dict(raw_n.get("arguments") or {})
                if idx_n == 0:
                    n_args["frozen_scope"] = frozen_scope
                if "branches" in raw_n:
                    n_args["branches"] = raw_n["branches"]
                n_kind = str(raw_n.get("kind", "observe"))
                if n_kind == "branch":
                    n_kind = "observe"
                wv_nodes.append(
                    {
                        "key": str(raw_n.get("key", f"step_{idx_n}")),
                        "kind": n_kind,
                        "depends_on": [str(d) for d in (raw_n.get("depends_on") or [])],
                        "title": str(raw_n.get("title") or f"Workflow step {idx_n + 1}")[:200],
                        "site_id": str(raw_n.get("site_id") or frozen_site_ids[0]),
                        "arguments": n_args,
                        "expected": dict(raw_n.get("expected") or {
                            "kind": "element_present",
                            "field": "enquiries_table",
                            "expected": True,
                            "timeout_ms": 5000,
                        }),
                        "risk_hint": str(raw_n.get("risk_hint") or "read"),
                    }
                )
            compiled_graph = {"schema_version": 1, "nodes": wv_nodes}
            plan_digest = canonical_json_sha256(
                {
                    "task_id": str(task_id),
                    "intent_revision": int(trow["revision"]),
                    "policy_id": policy_id,
                    "workflow_version_id": pinned_wf_ver_id,
                    "graph": compiled_graph,
                    "expected_output": expected_output,
                }
            )
        else:
            # Run bounded LangGraph planning pipeline (treats model output as untrusted proposal)
            task_max_calls_raw = frozen_limits.get("max_model_calls")
            task_max_calls = int(task_max_calls_raw) if task_max_calls_raw is not None else None
            init_state: PlannerState = {
                "workspace_id": job.workspace_id,
                "task_id": task_id,
                "title": str(trow["title"]),
                "goal": str(trow["goal"]),
                "privacy": str(trow["privacy"]),
                "inference_mode": str(trow["inference_mode"]),
                "intent_revision": int(trow["revision"]),
                "owner_id": str(trow["owner_id"]),
                "policy_id": policy_id,
                "deny_action_kinds": deny_kinds,
                "frozen_site_ids": frozen_site_ids,
                "frozen_origins": frozen_origins,
                "site_capabilities": site_capabilities,
                "frozen_inputs": frozen_inputs,
                "frozen_limits": frozen_limits,
                "task_max_model_calls": task_max_calls,
                "expected_output": expected_output,
                "unanswered_required_clarifications": unanswered_req,
                "already_answered_clarifications": already_answered,
            }
            try:
                plan_state = run_langgraph_planner(conn, router=self.model_router, initial_state=init_state)
            except ApiProblem as exc:
                if exc.code in {"PROVIDER_UNAVAILABLE", "BLOCKED_PRIVACY", "BLOCKED_QUOTA", "RATE_LIMITED"}:
                    raise PermanentJobError(exc.code) from exc
                raise

            if plan_state.get("needs_clarification"):
                if unanswered_req == 0 and plan_state.get("clarification_question"):
                    conn.execute(
                        text(
                            "INSERT INTO zo.clarifications (workspace_id, task_id, question, required) "
                            "VALUES (:ws, :tid, :q, true)"
                        ),
                        {
                            "ws": str(job.workspace_id),
                            "tid": str(task_id),
                            "q": str(plan_state["clarification_question"]),
                        },
                    )
                    conn.execute(
                        text(
                            "UPDATE zo.tasks SET status = 'clarifying', revision = revision + 1 "
                            "WHERE workspace_id = :ws AND id = :tid"
                        ),
                        {"ws": str(job.workspace_id), "tid": str(task_id)},
                    )
                else:
                    conn.execute(
                        text("UPDATE zo.tasks SET status = 'clarifying' WHERE workspace_id = :ws AND id = :tid"),
                        {"ws": str(job.workspace_id), "tid": str(task_id)},
                    )
                return

            compiled_graph = plan_state.get("compiled_graph")
            plan_digest = plan_state.get("plan_digest")
            if not plan_state.get("proposal_valid") or compiled_graph is None or plan_digest is None:
                errs = "; ".join(plan_state.get("validation_errors") or ["Invalid plan proposal"])
                raise ValueError(f"LangGraph plan validation rejected untrusted proposal: {errs}")

            model_res = plan_state.get("model_result")
            model_id = str(model_res.model_id) if model_res is not None else None

        max_ver = conn.execute(
            text(
                "SELECT COALESCE(MAX(version), 0) FROM zo.plan_versions "
                "WHERE workspace_id = :ws AND task_id = :tid"
            ),
            {"ws": str(job.workspace_id), "tid": str(task_id)},
        ).scalar_one()

        pv = conn.execute(
            text(
                "INSERT INTO zo.plan_versions "
                "(workspace_id, task_id, version, intent_revision, policy_id, workflow_version_id, "
                "graph, expected_output, digest, authored_by, model_id) "
                "VALUES (:ws, :tid, :ver, :irev, :pid, :wvid, CAST(:g AS jsonb), CAST(:eo AS jsonb), :dig, :auth, :mid) "
                "RETURNING id"
            ),
            {
                "ws": str(job.workspace_id),
                "tid": str(task_id),
                "ver": int(max_ver) + 1,
                "irev": int(trow["revision"]),
                "pid": policy_id,
                "wvid": pinned_wf_ver_id,
                "g": json.dumps(compiled_graph),
                "eo": json.dumps(expected_output),
                "dig": plan_digest,
                "auth": str(trow["owner_id"]),
                "mid": model_id,
            },
        ).mappings().one()

        conn.execute(
            text("UPDATE zo.tasks SET status = 'planned' WHERE workspace_id = :ws AND id = :tid"),
            {"ws": str(job.workspace_id), "tid": str(task_id)},
        )
        conn.execute(
            text(
                "UPDATE zo.jobs SET payload = payload || CAST(:res AS jsonb) "
                "WHERE workspace_id = :ws AND id = :jid"
            ),
            {
                "ws": str(job.workspace_id),
                "jid": str(job.id),
                "res": json.dumps({"result_resource_id": str(pv["id"])}),
            },
        )

    def _check_and_apply_cancel_command(
        self, conn: Connection, workspace_id: UUID, run_id: UUID
    ) -> bool:
        cmd = conn.execute(
            text(
                "SELECT id, command, expected_epoch FROM zo.control_commands "
                "WHERE workspace_id = :ws AND run_id = :rid AND status = 'pending' AND command = 'cancel' "
                "ORDER BY created_at ASC LIMIT 1 FOR UPDATE"
            ),
            {"ws": str(workspace_id), "rid": str(run_id)},
        ).mappings().first()
        if cmd is None:
            return False

        run_row = conn.execute(
            text(
                "UPDATE zo.runs SET status = 'cancelled'::zo.run_state, "
                "control_epoch = control_epoch + 1, "
                "cancel_requested_at = COALESCE(cancel_requested_at, now()), "
                "ended_at = now() "
                "WHERE workspace_id = :ws AND id = :rid "
                "RETURNING control_epoch, verification"
            ),
            {"ws": str(workspace_id), "rid": str(run_id)},
        ).mappings().one()

        conn.execute(
            text(
                "UPDATE zo.control_commands SET status = 'applied', applied_at = now(), "
                "result = '{\"code\": \"CANCELLED_AT_SAFE_BOUNDARY\"}'::jsonb "
                "WHERE workspace_id = :ws AND id = :cid"
            ),
            {"ws": str(workspace_id), "cid": str(cmd["id"])},
        )
        emit_run_event(
            conn,
            workspace_id=workspace_id,
            run_id=run_id,
            event_type="command.changed",
            payload={
                "command_id": str(cmd["id"]),
                "status": "applied",
                "control_epoch": str(run_row["control_epoch"]),
            },
            bump_revision=False,
        )
        emit_run_event(
            conn,
            workspace_id=workspace_id,
            run_id=run_id,
            event_type="run.finished",
            payload={
                "status": "cancelled",
                "verification": str(run_row["verification"]),
                "reason_code": "USER_CANCELLED_SAFE_BOUNDARY",
            },
            bump_revision=True,
        )
        propagate_parent_cancellation_to_subtasks(conn, workspace_id=workspace_id, run_id=run_id)
        finalize_goal_check_from_run(conn, workspace_id=workspace_id, run_id=run_id)
        return True

    def _block_run(
        self,
        conn: Connection,
        *,
        workspace_id: UUID,
        run_id: UUID,
        previous_status: str,
        reason_code: str,
        detail: str,
    ) -> None:
        coverage = {
            "expected_count": None,
            "observed_count": 0,
            "verified_count": 0,
            "failed_count": 0,
            "unknown_count": 0,
            "missing_fields": [],
            "limitations": [detail],
        }
        conn.execute(
            text(
                "UPDATE zo.runs SET status = 'blocked'::zo.run_state, "
                "verification = 'unknown'::zo.verification_state, "
                "result_summary = CAST(:cov AS jsonb), ended_at = now() "
                "WHERE workspace_id = :ws AND id = :rid"
            ),
            {"ws": str(workspace_id), "rid": str(run_id), "cov": json.dumps(coverage)},
        )
        emit_run_event(
            conn,
            workspace_id=workspace_id,
            run_id=run_id,
            event_type="run.finished",
            payload={
                "status": "blocked",
                "previous": previous_status,
                "verification": "unknown",
                "reason_code": reason_code,
            },
            bump_revision=True,
        )
        fail_open_subtasks(conn, workspace_id=workspace_id, run_id=run_id, reason=reason_code)
        finalize_goal_check_from_run(conn, workspace_id=workspace_id, run_id=run_id)

    def _handle_run_execute(
        self, conn: Connection, job: ClaimedJob, *, local_run: LocalFixtureRun | None = None, prepare_only: bool = False,
    ) -> None:
        assert job.run_id is not None
        run_id = job.run_id
        ws_id = job.workspace_id

        rrow = conn.execute(
            text(
                "SELECT id, task_id, plan_id, owner_id, kind, status, verification, last_seq, deadline, "
                "browser_mode, control_epoch, occurrence_id, goal_id "
                "FROM zo.runs WHERE workspace_id = :ws AND id = :rid FOR UPDATE"
            ),
            {"ws": str(ws_id), "rid": str(run_id)},
        ).mappings().first()
        if rrow is None:
            return
        if rrow["status"] in ("completed", "partial", "failed", "blocked", "cancelled", "expired"):
            return

        # Safe cancellation check before starting
        if self._check_and_apply_cancel_command(conn, ws_id, run_id):
            return

        # Load immutable execution scope STRICTLY from pinned plan_versions (never live mutable tasks/task_sites)
        pv = conn.execute(
            text(
                "SELECT id, graph, expected_output, policy_id, digest "
                "FROM zo.plan_versions WHERE workspace_id = :ws AND id = :pid"
            ),
            {"ws": str(ws_id), "pid": str(rrow["plan_id"])},
        ).mappings().first()
        if pv is None:
            self._block_run(
                conn,
                workspace_id=ws_id,
                run_id=run_id,
                previous_status=str(rrow["status"]),
                reason_code="SCOPE_INVALIDATED",
                detail="Pinned plan version is missing; execution blocked.",
            )
            return

        graph_obj = pv["graph"] if isinstance(pv["graph"], dict) else {}
        nodes_list = graph_obj.get("nodes") or []
        frozen_scope = (
            nodes_list[0].get("arguments", {}).get("frozen_scope", {})
            if nodes_list and isinstance(nodes_list[0], dict)
            else {}
        )
        pinned_site_ids = [str(s) for s in (frozen_scope.get("site_ids") or [])]
        pinned_origins: dict[str, str] = dict(frozen_scope.get("site_origins") or {})
        pinned_title = str(frozen_scope.get("title") or f"Run {run_id}")
        pinned_goal = str(frozen_scope.get("goal") or "")
        output_spec = dict(pv["expected_output"]) if isinstance(pv["expected_output"], dict) else {}
        limits = dict(frozen_scope.get("limits") or {})
        max_items = int(limits.get("max_items", 500))

        # Revalidate current authorization & scope BEFORE executing:
        # 1. Owner membership must still be active and hold run.start
        owner_ok = conn.execute(
            text(
                "SELECT EXISTS ("
                "  SELECT 1 FROM zo.memberships m "
                "  JOIN zo.member_roles mr ON mr.workspace_id = m.workspace_id AND mr.member_id = m.id "
                "  JOIN zo.role_permissions rp ON rp.workspace_id = mr.workspace_id AND rp.role_id = mr.role_id "
                "  JOIN zo.permissions p ON p.id = rp.permission_id "
                "  WHERE m.workspace_id = :ws AND m.id = :own AND m.status = 'active' AND p.code = 'run.start'"
                ")"
            ),
            {"ws": str(ws_id), "own": str(rrow["owner_id"])},
        ).scalar_one()
        if not owner_ok:
            self._block_run(
                conn,
                workspace_id=ws_id,
                run_id=run_id,
                previous_status=str(rrow["status"]),
                reason_code="AUTHORIZATION_REVOKED",
                detail="Run owner membership or run.start capability was revoked before execution.",
            )
            return

        # 2. Pinned sites must be non-empty and still enabled in site_scopes (never fall back to a hardcoded origin)
        if not pinned_site_ids:
            self._block_run(
                conn,
                workspace_id=ws_id,
                run_id=run_id,
                previous_status=str(rrow["status"]),
                reason_code="SCOPE_INVALIDATED",
                detail="Pinned plan contains no permitted site scopes; refusing fallback origin.",
            )
            return

        active_site_rows = conn.execute(
            text(
                "SELECT id, origin, capabilities, restrictions FROM zo.site_scopes "
                "WHERE workspace_id = :ws AND id = ANY(:sids) AND enabled = true"
            ),
            {"ws": str(ws_id), "sids": pinned_site_ids},
        ).mappings().all()
        active_origin_by_id = {str(sr["id"]): str(sr["origin"]) for sr in active_site_rows}
        if len(active_origin_by_id) != len(set(pinned_site_ids)):
            self._block_run(
                conn,
                workspace_id=ws_id,
                run_id=run_id,
                previous_status=str(rrow["status"]),
                reason_code="SCOPE_INVALIDATED",
                detail="One or more site scopes pinned by the plan were disabled or removed.",
            )
            return

        # 3. Check active workspace policy allowed_site_ids if explicitly restricted
        pol_rules = conn.execute(
            text(
                "SELECT pv.rules FROM zo.workspace_settings ws "
                "JOIN zo.policy_versions pv ON pv.workspace_id = ws.workspace_id AND pv.id = ws.policy_id "
                "WHERE ws.workspace_id = :ws"
            ),
            {"ws": str(ws_id)},
        ).scalar_one_or_none()
        if isinstance(pol_rules, dict):
            allowed_list = [str(s) for s in (pol_rules.get("allowed_site_ids") or [])]
            if allowed_list and not set(pinned_site_ids).issubset(set(allowed_list)):
                self._block_run(
                    conn,
                    workspace_id=ws_id,
                    run_id=run_id,
                    previous_status=str(rrow["status"]),
                    reason_code="POLICY_DENIED",
                    detail="Current workspace policy no longer permits one or more pinned sites.",
                )
                return

        origin = active_origin_by_id.get(pinned_site_ids[0]) or pinned_origins.get(pinned_site_ids[0])
        if not origin:
            self._block_run(
                conn,
                workspace_id=ws_id,
                run_id=run_id,
                previous_status=str(rrow["status"]),
                reason_code="SCOPE_INVALIDATED",
                detail="Pinned origin could not be resolved from enabled site scopes.",
            )
            return

        # An isolated R1 fixture can collect read-only evidence. Never dispatch
        # a write-capable plan or an external adapter during a simulation.
        read_actions = {"navigate", "observe", "scroll", "read", "extract", "verify", "report", "wait", "checkpoint"}
        fixture_inspection = (
            local_run is not None and bool(nodes_list)
            and all(isinstance(node, dict) and node.get("kind") in read_actions for node in nodes_list)
        )
        if rrow["kind"] == "dry_run" and not fixture_inspection:
            conn.execute(text("UPDATE zo.runs SET status = 'completed', verification = 'pass', ended_at = now() "
                              "WHERE workspace_id = :ws AND id = :run"), {"ws": ws_id, "run": run_id})
            emit_run_event(conn, workspace_id=ws_id, run_id=run_id, event_type="run.state_changed",
                           payload={"status": "completed", "verification": "pass", "reason": "dry_run_no_write"},
                           bump_revision=True)
            return

        adapter_id = ADAPTER_ID
        if local_run is not None:
            public_read = job.payload.get("public_read") is True
            hosted = job.payload.get("pilot_crm") is True or public_read
            adapter_id = "hosted_chromium_packaged_crm_v1" if hosted else LOCAL_BROWSER_ADAPTER_ID
            port = self.local_fixture_port
            site = active_site_rows[0]
            filters = output_spec.get("filters") or {}
            allowed_actions = read_actions
            denied_actions = set(pol_rules.get("deny_action_kinds") or ()) if isinstance(pol_rules, dict) else set()
            status_filter = filters.get("status")
            restrictions = site["restrictions"] or {}
            write_requested = (
                len(nodes_list) == 1 and nodes_list[0].get("kind") == "submit"
                and nodes_list[0].get("site_id") == pinned_site_ids[0]
                and set(nodes_list[0].get("arguments") or {}) == {"frozen_scope"}
                and nodes_list[0].get("expected") == {
                    "kind": "value_equals", "field": "status", "expected": "contacted", "timeout_ms": 5000,
                }
            )
            required_actions = {"observe", "select", "submit"} if write_requested else {"navigate", "observe", "read", "extract"}
            if write_requested:
                allowed_actions = {"submit"}
            if public_read:
                port = 0
                adapter_id = "hosted_chromium_public_page_v1"
                path = public_page.approved_path(origin, restrictions.get("allowed_paths") or [])
                pinned_path = (nodes_list[0].get("arguments") or {}).get("frozen_scope", {}).get("public_path")
                expected_fields = public_page.FIELDS if job.payload.get("confirmed_read") else (
                    nodes_list[1].get("fields") if len(nodes_list) == 3 else None
                )
                valid_target = (
                    public_page.enabled(get_settings()) and rrow["browser_mode"] == "cloud"
                    and rrow["kind"] == "real" and path is not None
                    and (pinned_path == path or (origin in public_page.PAGES and pinned_path is None))
                    and (
                        (rrow["occurrence_id"] is not None
                         and str(rrow["occurrence_id"]) == job.payload.get("occurrence_id")
                         and public_page.matches(nodes_list, pinned_site_ids[0]))
                        or (rrow["goal_id"] is not None and rrow["occurrence_id"] is None
                            and str(rrow["goal_id"]) == job.payload.get("goal_id")
                            and public_page.matches(nodes_list, pinned_site_ids[0]))
                        or (rrow["occurrence_id"] is None and rrow["goal_id"] is None and job.payload.get("confirmed_read") is True
                            and public_page.confirmed_read(nodes_list, pinned_site_ids[0], origin))
                    )
                    and [f.get("key") for f in output_spec.get("fields", [])] == expected_fields
                    and not filters and "verify" not in denied_actions and max_items >= 1
                    and min(int(limits.get("max_pages", 1)), int(restrictions.get("max_pages", 1))) >= 1
                )
            elif hosted:
                port = 0
                valid_target = (
                    pilot_crm_allowed(get_settings(), ws_id) and rrow["browser_mode"] == "cloud"
                    and rrow["kind"] == "real" and rrow["occurrence_id"] is not None
                    and str(rrow["occurrence_id"]) == job.payload.get("occurrence_id")
                    and origin == PILOT_ORIGIN and not write_requested
                    and pilot_crm_graph(nodes_list, pinned_site_ids[0])
                    and [f.get("key") for f in output_spec.get("fields", [])] == ["enquiry_id", "status"]
                    and not filters and not denied_actions.intersection({"navigate", "extract", "verify"})
                )
            else:
                valid_target = origin == f"http://127.0.0.1:{port}" and rrow["browser_mode"] == "local"
            if (
                port is None or not valid_target or len(active_site_rows) != 1
                or pinned_origins.get(pinned_site_ids[0]) != origin
                or not required_actions.issubset(site["capabilities"])
                or any(node.get("kind") not in allowed_actions for node in nodes_list)
                or required_actions.intersection(denied_actions)
                or (write_requested and not {"/", FIXTURE_STATUS_PAGE}.intersection(restrictions.get("allowed_paths") or []))
                or set(filters) - {"status"} or (status_filter is not None and not isinstance(status_filter, str))
                or rrow["deadline"] <= datetime.now(UTC)
            ):
                self._block_run(
                    conn, workspace_id=ws_id, run_id=run_id, previous_status=str(rrow["status"]),
                    reason_code="SCOPE_INVALIDATED", detail=("Check approved page, read permissions and workflow fields." if public_read
                            else "R1 execution requires the authorized local CRM fixture and a supported plan."),
                )
                return
            next_scope = FixtureScope(
                port=port, max_pages=min(int(limits.get("max_pages", 3)), int(restrictions.get("max_pages", 3))),
                max_items=max_items, allowed_paths=tuple(restrictions.get("allowed_paths") or ()),
                fields=tuple(str(f["key"]) for f in (output_spec.get("fields") or [])) or READABLE_FIELDS,
                status_filter=status_filter, hosted=hosted, public_origin=origin if public_read else "",
                capture=not hosted and "screenshot" in site["capabilities"] and "screenshot" not in denied_actions,
                timeout_seconds=min(int(limits.get("timeout_seconds", 20)), int(limits.get("max_browser_seconds", 20))),
                field_types=tuple((str(f["key"]), str(f["type"])) for f in (output_spec.get("fields") or []))
                or (("amount", "integer"),),
            )
            if prepare_only:
                local_run.scope = next_scope
                local_run.write_requested = write_requested
                return
            if (local_run.scope != next_scope or local_run.write_requested != write_requested
                or (local_run.observed_status is None if write_requested else local_run.result is None)):
                diag = (
                    f"The browser failed or its permitted scope changed ({local_run.error_detail})."
                    if local_run.error_detail
                    else "The browser failed or its permitted scope changed."
                )
                self._block_run(
                    conn, workspace_id=ws_id, run_id=run_id, previous_status=str(rrow["status"]),
                    reason_code="RUNNER_NOT_CONNECTED", detail=diag,
                )
                return
            if write_requested:
                if local_run.observed_status != "pending":
                    self._block_run(
                        conn, workspace_id=ws_id, run_id=run_id, previous_status=str(rrow["status"]),
                        reason_code="STALE_FIXTURE_TARGET", detail="The fixture record is no longer pending.",
                    )
                    return
                write_step_id = conn.execute(text("SELECT id FROM zo.run_steps WHERE workspace_id = :ws AND run_id = :run"),
                                             {"ws": ws_id, "run": run_id}).scalar_one()
                prepare_fixture_approval(conn, workspace_id=ws_id, run_id=run_id, owner_id=rrow["owner_id"],
                                         site_id=UUID(pinned_site_ids[0]), step_id=write_step_id, port=next_scope.port,
                                         epoch=int(rrow["control_epoch"]))
                return

        elif not self.allow_synthetic_adapters:
            if rrow["browser_mode"] == "cloud":
                self._block_run(
                    conn,
                    workspace_id=ws_id,
                    run_id=run_id,
                    previous_status=str(rrow["status"]),
                    reason_code="REMOTE_BROWSER_GATED",
                    detail="Remote cloud browser execution is unavailable in this deployment; refusing synthetic fallback.",
                )
            else:
                self._block_run(
                    conn,
                    workspace_id=ws_id,
                    run_id=run_id,
                    previous_status=str(rrow["status"]),
                    reason_code="RUNNER_NOT_CONNECTED",
                    detail=(
                        "User-authorized browser device (paired MV3 extension or desktop companion) "
                        "is offline. Connect a paired device to execute browser steps; synthetic fallback is disabled."
                    ),
                )
            return

        # Transition queued -> running
        if rrow["status"] == "queued":
            conn.execute(
                text(
                    "UPDATE zo.runs SET status = 'running'::zo.run_state, started_at = COALESCE(started_at, now()) "
                    "WHERE workspace_id = :ws AND id = :rid"
                ),
                {"ws": str(ws_id), "rid": str(run_id)},
            )
            emit_run_event(
                conn,
                workspace_id=ws_id,
                run_id=run_id,
                event_type="run.started",
                payload={"status": "running", "previous": "queued", "verification": "unknown"},
                bump_revision=True,
            )

        steps = conn.execute(
            text(
                "SELECT id, node_key, ordinal, status FROM zo.run_steps "
                "WHERE workspace_id = :ws AND run_id = :rid ORDER BY ordinal ASC"
            ),
            {"ws": str(ws_id), "rid": str(run_id)},
        ).mappings().all()

        # Step 1: observe (tracked via bounded 'planner' specialist subtask)
        obs_step_id = UUID(str(steps[0]["id"])) if steps else None
        planner_subtask_id = ensure_agent_subtask(
            conn,
            workspace_id=ws_id,
            run_id=run_id,
            agent_kind="planner",
            scope={"stage": "observe", "origin": origin, "site_ids": pinned_site_ids},
            step_id=obs_step_id,
        )
        if steps:
            s_obs = steps[0]
            if s_obs["status"] != "completed":
                conn.execute(
                    text(
                        "UPDATE zo.run_steps SET status = 'completed', attempt_count = attempt_count + 1, "
                        "started_at = COALESCE(started_at, now()), ended_at = now(), revision = revision + 1 "
                        "WHERE workspace_id = :ws AND id = :sid"
                    ),
                    {"ws": str(ws_id), "sid": str(s_obs["id"])},
                )
                _, seq, _ = emit_run_event(
                    conn,
                    workspace_id=ws_id,
                    run_id=run_id,
                    event_type="step.changed",
                    payload={"step_id": str(s_obs["id"]), "status": "completed", "ordinal": int(s_obs["ordinal"])},
                )
                self._write_checkpoint(conn, ws_id, run_id, seq, {"step": s_obs["node_key"], "adapter": adapter_id})
        complete_agent_subtask(
            conn,
            workspace_id=ws_id,
            subtask_id=planner_subtask_id,
            status="completed",
            result={"stage": "observe", "origin": origin, "adapter": adapter_id},
        )

        # Safe cancellation boundary between steps
        if self._check_and_apply_cancel_command(conn, ws_id, run_id):
            return

        # Step 2: extract synthetic CRM records (tracked via bounded 'extractor' specialist subtask)
        extract_step_id = steps[1]["id"] if len(steps) > 1 else (steps[0]["id"] if steps else None)
        extractor_subtask_id = ensure_agent_subtask(
            conn,
            workspace_id=ws_id,
            run_id=run_id,
            agent_kind="extractor",
            scope={"stage": "extract", "origin": origin, "max_items": max_items},
            step_id=UUID(str(extract_step_id)) if extract_step_id else None,
            parent_id=planner_subtask_id,
        )
        if local_run is not None and local_run.result is not None:
            records, expected_count, limitations = local_run.result.records, local_run.result.expected_count, local_run.result.limitations
        else:
            records, expected_count, limitations = extract_synthetic_crm_records(
                origin=origin, goal=pinned_goal, output_spec=output_spec, max_items=max_items,
            )

        raw_field_schema = output_spec.get("fields") or [
            {"key": "enquiry_id", "label": "Enquiry ID", "type": "string", "required": True},
            {"key": "customer", "label": "Customer", "type": "string", "required": True},
            {"key": "status", "label": "Status", "type": "string", "required": True},
            {"key": "amount", "label": "Amount", "type": "integer", "required": False},
        ]
        from z_operator.contracts.b2 import normalize_stored_field_defs

        field_schema = [fd.model_dump(mode="json") for fd in normalize_stored_field_defs(raw_field_schema)]

        if local_run is not None and local_run.result is not None and local_run.result.screenshot is not None:
            screenshot = local_run.result.screenshot
            key, size, digest = self.artifact_store.put_bytes(ws_id, screenshot, ext="png")
            storage_backend = getattr(self.artifact_store, "backend_name", "local_fs")
            artifact_id = conn.execute(
                text(
                    "INSERT INTO zo.artifacts (workspace_id, owner_id, kind, storage_backend, object_key, "
                    "media_type, bytes, digest, privacy, status, expires_at) "
                    "VALUES (:ws, :owner, 'screenshot', :sb, :key, 'image/png', :size, :digest, "
                    "'internal', 'ready', now() + interval '1 hour') RETURNING id"
                ),
                {"ws": ws_id, "owner": rrow["owner_id"], "sb": storage_backend, "key": key, "size": size, "digest": digest},
            ).scalar_one()
            conn.execute(
                text(
                    "INSERT INTO zo.evidence (workspace_id, run_id, artifact_id, kind, source_ref, digest, captured_at) "
                    "VALUES (:ws, :run, :artifact, 'playwright_fixture_screenshot', CAST(:source AS jsonb), :digest, now())"
                ),
                {
                    "ws": ws_id, "run": run_id, "artifact": artifact_id, "digest": digest,
                    "source": json.dumps({"origin": origin, "page_ref": "/index.html", "observed_at": datetime.now(UTC).isoformat()}),
                },
            )

        # Ensure single dataset per run (idempotent on worker restart)
        ds_row = conn.execute(
            text("SELECT id FROM zo.datasets WHERE workspace_id = :ws AND run_id = :rid LIMIT 1"),
            {"ws": str(ws_id), "rid": str(run_id)},
        ).mappings().first()
        if ds_row is None:
            ds_row = conn.execute(
                text(
                    "INSERT INTO zo.datasets "
                    "(workspace_id, run_id, name, schema_version, field_schema, coverage, verification, status, revision) "
                    "VALUES (:ws, :rid, :nm, 1, CAST(:fs AS jsonb), CAST(:cov AS jsonb), 'unknown'::zo.verification_state, 'building', 1) "
                    "RETURNING id"
                ),
                {
                    "ws": str(ws_id),
                    "rid": str(run_id),
                    "nm": f"{pinned_title} Dataset",
                    "fs": json.dumps(field_schema),
                    "cov": json.dumps(
                        {
                            "observed_count": 0,
                            "verified_count": 0,
                            "failed_count": 0,
                            "unknown_count": 0,
                            "missing_fields": [],
                            "limitations": limitations,
                        }
                    ),
                },
            ).mappings().one()
        dataset_id: UUID = ds_row["id"]

        verified_count = 0
        failed_count = 0
        unknown_count = 0
        all_missing: set[str] = set()

        for rec in records:
            src_ref = build_source_ref(origin, rec)
            item_state = "unknown" if rec.verification == "unknown" else "done"
            item_row = conn.execute(
                text(
                    "INSERT INTO zo.run_items "
                    "(workspace_id, run_id, step_id, item_key, source_ref, state, verification, attempt_count, revision) "
                    "VALUES (:ws, :rid, :sid, :ik, CAST(:sr AS jsonb), :st, CAST(:vf AS zo.verification_state), 1, 1) "
                    "ON CONFLICT (workspace_id, run_id, item_key) DO UPDATE "
                    "SET state = EXCLUDED.state, verification = EXCLUDED.verification, "
                    "    source_ref = EXCLUDED.source_ref, revision = zo.run_items.revision + 1 "
                    "RETURNING id"
                ),
                {
                    "ws": str(ws_id),
                    "rid": str(run_id),
                    "sid": str(extract_step_id) if extract_step_id else None,
                    "ik": rec.item_key,
                    "sr": json.dumps(src_ref),
                    "st": item_state,
                    "vf": rec.verification,
                },
            ).mappings().one()
            item_id: UUID = item_row["id"]

            conn.execute(
                text(
                    "INSERT INTO zo.dataset_rows "
                    "(workspace_id, dataset_id, run_id, item_id, source_key, values_json, missing_fields, source_ref, verification, revision) "
                    "VALUES (:ws, :dsid, :rid, :iid, :sk, CAST(:vj AS jsonb), "
                    "CAST(:mf AS jsonb), CAST(:sr AS jsonb), CAST(:vf AS zo.verification_state), 1) "
                    "ON CONFLICT (workspace_id, dataset_id, source_key) DO UPDATE "
                    "SET values_json = EXCLUDED.values_json, missing_fields = EXCLUDED.missing_fields, "
                    "    verification = EXCLUDED.verification, revision = zo.dataset_rows.revision + 1"
                ),
                {
                    "ws": str(ws_id),
                    "dsid": str(dataset_id),
                    "rid": str(run_id),
                    "iid": str(item_id),
                    "sk": rec.item_key,
                    "vj": json.dumps(rec.values),
                    "mf": json.dumps(rec.missing_fields),
                    "sr": json.dumps(src_ref),
                    "vf": rec.verification,
                },
            )

            ev_digest = sha256_bytes(json.dumps({"item_key": rec.item_key, "values": rec.values}, sort_keys=True))
            ev_row = conn.execute(
                text(
                    "INSERT INTO zo.evidence "
                    "(workspace_id, run_id, item_id, kind, source_ref, digest, captured_at) "
                    "VALUES (:ws, :rid, :iid, :kind, CAST(:sr AS jsonb), :dig, now()) "
                    "RETURNING id"
                ),
                {
                    "ws": str(ws_id),
                    "rid": str(run_id),
                    "iid": str(item_id),
                    "kind": "playwright_dom_extract" if local_run is not None else "synthetic_dom_extract",
                    "sr": json.dumps(src_ref),
                    "dig": ev_digest,
                },
            ).mappings().one()

            if rec.verification == "pass":
                verified_count += 1
            elif rec.verification == "fail":
                failed_count += 1
            else:
                unknown_count += 1
            all_missing.update(rec.missing_fields)

            emit_run_event(
                conn,
                workspace_id=ws_id,
                run_id=run_id,
                event_type="item.changed",
                payload={"item_id": str(item_id), "state": item_state, "verification": rec.verification},
            )
            emit_run_event(
                conn,
                workspace_id=ws_id,
                run_id=run_id,
                event_type="evidence.added",
                payload={"evidence_id": str(ev_row["id"]), "item_id": str(item_id)},
            )

        if len(steps) > 1 and steps[1]["status"] != "completed":
            conn.execute(
                text(
                    "UPDATE zo.run_steps SET status = 'completed', attempt_count = attempt_count + 1, "
                    "started_at = COALESCE(started_at, now()), ended_at = now(), revision = revision + 1 "
                    "WHERE workspace_id = :ws AND id = :sid"
                ),
                {"ws": str(ws_id), "sid": str(steps[1]["id"])},
            )
            _, seq, _ = emit_run_event(
                conn,
                workspace_id=ws_id,
                run_id=run_id,
                event_type="step.changed",
                payload={"step_id": str(steps[1]["id"]), "status": "completed", "ordinal": int(steps[1]["ordinal"])},
            )
            self._write_checkpoint(conn, ws_id, run_id, seq, {"step": steps[1]["node_key"], "observed": len(records)})

        complete_agent_subtask(
            conn,
            workspace_id=ws_id,
            subtask_id=extractor_subtask_id,
            status="completed",
            result={"stage": "extract", "dataset_id": str(dataset_id), "observed_count": len(records)},
        )

        # Safe cancellation boundary before verification
        if self._check_and_apply_cancel_command(conn, ws_id, run_id):
            return

        # Step 3: independent verification & terminal status (tracked via bounded 'verifier' specialist subtask)
        verify_step_id = UUID(str(steps[2]["id"])) if len(steps) > 2 else None
        verifier_subtask_id = ensure_agent_subtask(
            conn,
            workspace_id=ws_id,
            run_id=run_id,
            agent_kind="verifier",
            scope={"stage": "verify", "dataset_id": str(dataset_id)},
            step_id=verify_step_id,
            parent_id=extractor_subtask_id,
        )
        conn.execute(
            text("UPDATE zo.runs SET status = 'verifying'::zo.run_state WHERE workspace_id = :ws AND id = :rid"),
            {"ws": str(ws_id), "rid": str(run_id)},
        )
        emit_run_event(
            conn,
            workspace_id=ws_id,
            run_id=run_id,
            event_type="run.state_changed",
            payload={"status": "verifying", "previous": "running", "verification": "unknown"},
            bump_revision=True,
        )

        coverage = {
            "expected_count": expected_count,
            "observed_count": len(records),
            "verified_count": verified_count,
            "failed_count": failed_count,
            "unknown_count": unknown_count,
            "missing_fields": sorted(all_missing),
            "limitations": limitations,
        }

        if failed_count > 0:
            final_verif = "fail"
            final_status = "partial" if verified_count > 0 else "failed"
            ds_status = "partial"
        elif unknown_count > 0 or len(all_missing) > 0 or (
            local_run is not None and (expected_count is None or expected_count != len(records))
        ):
            final_verif = "unknown"
            final_status = "partial"
            ds_status = "partial"
        else:
            final_verif = "pass"
            final_status = "completed"
            ds_status = "ready"

        conn.execute(
            text(
                "UPDATE zo.datasets SET coverage = CAST(:cov AS jsonb), "
                "verification = CAST(:vf AS zo.verification_state), status = :ds, revision = revision + 1 "
                "WHERE workspace_id = :ws AND id = :dsid"
            ),
            {
                "ws": str(ws_id),
                "dsid": str(dataset_id),
                "cov": json.dumps(coverage),
                "vf": final_verif,
                "ds": ds_status,
            },
        )
        emit_run_event(
            conn,
            workspace_id=ws_id,
            run_id=run_id,
            event_type="dataset.changed",
            payload={"dataset_id": str(dataset_id), "status": ds_status, "coverage": coverage},
        )

        vc_row = conn.execute(
            text(
                "INSERT INTO zo.verification_checks "
                "(workspace_id, run_id, method, expected, observed, outcome, coverage, verifier, checked_at) "
                "VALUES (:ws, :rid, 'independent_schema_and_source_check', CAST(:exp AS jsonb), "
                "CAST(:obs AS jsonb), CAST(:out AS zo.verification_state), CAST(:cov AS jsonb), :verif, now()) "
                "RETURNING id"
            ),
            {
                "ws": str(ws_id),
                "rid": str(run_id),
                "exp": json.dumps({"expected_count": expected_count, "missing_fields": []}),
                "obs": json.dumps({"verified_count": verified_count, "unknown_count": unknown_count}),
                "out": final_verif,
                "cov": json.dumps(coverage),
                "verif": "z_operator_verifier_v1",
            },
        ).mappings().one()

        emit_run_event(
            conn,
            workspace_id=ws_id,
            run_id=run_id,
            event_type="verification.changed",
            payload={"check_id": str(vc_row["id"]), "outcome": final_verif, "coverage": coverage},
        )

        if len(steps) > 2 and steps[2]["status"] != "completed":
            conn.execute(
                text(
                    "UPDATE zo.run_steps SET status = 'completed', attempt_count = attempt_count + 1, "
                    "started_at = COALESCE(started_at, now()), ended_at = now(), revision = revision + 1 "
                    "WHERE workspace_id = :ws AND id = :sid"
                ),
                {"ws": str(ws_id), "sid": str(steps[2]["id"])},
            )
            emit_run_event(
                conn,
                workspace_id=ws_id,
                run_id=run_id,
                event_type="step.changed",
                payload={"step_id": str(steps[2]["id"]), "status": "completed", "ordinal": int(steps[2]["ordinal"])},
            )

        conn.execute(
            text(
                "UPDATE zo.runs SET status = CAST(:st AS zo.run_state), "
                "verification = CAST(:vf AS zo.verification_state), "
                "result_summary = CAST(:cov AS jsonb), ended_at = now() "
                "WHERE workspace_id = :ws AND id = :rid"
            ),
            {
                "ws": str(ws_id),
                "rid": str(run_id),
                "st": final_status,
                "vf": final_verif,
                "cov": json.dumps(coverage),
            },
        )
        complete_agent_subtask(
            conn,
            workspace_id=ws_id,
            subtask_id=verifier_subtask_id,
            status="completed",
            result={
                "stage": "verify",
                "verified_count": verified_count,
                "failed_count": failed_count,
                "unknown_count": unknown_count,
                "verification": final_verif,
            },
        )
        _, seq, _ = emit_run_event(
            conn,
            workspace_id=ws_id,
            run_id=run_id,
            event_type="run.finished",
            payload={"status": final_status, "previous": "verifying", "verification": final_verif},
            bump_revision=True,
        )
        self._write_checkpoint(conn, ws_id, run_id, seq, {"terminal": final_status, "verification": final_verif})
        finalize_goal_check_from_run(conn, workspace_id=ws_id, run_id=run_id)
        deliver_in_app_notification(
            conn,
            workspace_id=ws_id,
            member_id=UUID(str(rrow["owner_id"])),
            kind=f"run.{final_status}",
            title=f"Run {final_status}: {pinned_title[:100]}",
            body=f"Verification: {final_verif} ({verified_count} verified, {failed_count} failed).",
            dedupe_key=f"run:{run_id}:terminal:{final_status}",
            run_id=run_id,
            data={"resource_kind": "run", "resource_id": str(run_id)},
        )

    def _handle_deletion_execute(self, conn: Connection, job: ClaimedJob) -> None:
        del_id = UUID(str(job.payload["deletion_job_id"]))
        execute_deletion_job(
            conn,
            workspace_id=job.workspace_id,
            deletion_job_id=del_id,
            artifact_store=self.artifact_store,
        )

    def _write_checkpoint(
        self, conn: Connection, workspace_id: UUID, run_id: UUID, seq: int, state: dict[str, Any]
    ) -> None:
        digest = canonical_json_sha256(state)
        conn.execute(
            text(
                "INSERT INTO zo.run_checkpoints (workspace_id, run_id, seq, state, digest) "
                "VALUES (:ws, :rid, :seq, CAST(:st AS jsonb), :dig) "
                "ON CONFLICT (workspace_id, run_id, seq) DO NOTHING"
            ),
            {
                "ws": str(workspace_id),
                "rid": str(run_id),
                "seq": seq,
                "st": json.dumps(state, default=str),
                "dig": digest,
            },
        )

    def _handle_report_generate(self, conn: Connection, job: ClaimedJob) -> None:
        report_id = UUID(str(job.payload["report_id"]))
        ws_id = job.workspace_id

        rep = conn.execute(
            text(
                "SELECT id, run_id, dataset_id, format, parameters "
                "FROM zo.reports WHERE workspace_id = :ws AND id = :repid AND status <> 'deleted' FOR UPDATE"
            ),
            {"ws": str(ws_id), "repid": str(report_id)},
        ).mappings().first()
        if rep is None:
            return

        run_id: UUID = rep["run_id"]
        ds_id: UUID | None = rep["dataset_id"]
        if ds_id is None:
            ds_lookup = conn.execute(
                text(
                    "SELECT id, name, field_schema, coverage, verification "
                    "FROM zo.datasets WHERE workspace_id = :ws AND run_id = :rid "
                    "ORDER BY created_at DESC LIMIT 1"
                ),
                {"ws": str(ws_id), "rid": str(run_id)},
            ).mappings().first()
        else:
            ds_lookup = conn.execute(
                text(
                    "SELECT id, name, field_schema, coverage, verification "
                    "FROM zo.datasets WHERE workspace_id = :ws AND id = :dsid"
                ),
                {"ws": str(ws_id), "dsid": str(ds_id)},
            ).mappings().first()

        if ds_lookup is not None:
            ds_id = ds_lookup["id"]
            title = str(ds_lookup["name"])
            ds_fields = list(ds_lookup["field_schema"]) if isinstance(ds_lookup["field_schema"], list) else []
            coverage = dict(ds_lookup["coverage"]) if isinstance(ds_lookup["coverage"], dict) else {}
            verification = str(ds_lookup["verification"])
            rows_raw = conn.execute(
                text(
                    "SELECT source_key, values_json, missing_fields, source_ref, verification "
                    "FROM zo.dataset_rows WHERE workspace_id = :ws AND dataset_id = :dsid "
                    "ORDER BY source_key ASC, created_at ASC, id ASC"
                ),
                {"ws": str(ws_id), "dsid": str(ds_id)},
            ).mappings().all()
            rows = [
                {
                    "source_key": str(r["source_key"]),
                    "values": dict(r["values_json"]) if isinstance(r["values_json"], dict) else {},
                    "missing_fields": list(r["missing_fields"]) if isinstance(r["missing_fields"], list) else [],
                    "source_ref": dict(r["source_ref"]) if isinstance(r["source_ref"], dict) else {},
                    "verification": str(r["verification"]),
                }
                for r in rows_raw
            ]
        else:
            title = f"Run {run_id} Report"
            ds_fields = []
            coverage = {
                "observed_count": 0,
                "verified_count": 0,
                "failed_count": 0,
                "unknown_count": 0,
                "missing_fields": [],
                "limitations": ["No dataset present for run."],
            }
            verification = "unknown"
            rows = []

        raw_params = rep["parameters"] if isinstance(rep["parameters"], dict) else {}
        requested_fields = raw_params.get("fields") if isinstance(raw_params.get("fields"), list) else []
        if requested_fields:
            by_key = {
                str(f.get("key")): f
                for f in ds_fields
                if isinstance(f, dict) and f.get("key")
            }
            fields = [
                by_key.get(str(rf.get("key")), rf)
                for rf in requested_fields
                if isinstance(rf, dict) and rf.get("key")
            ]
        else:
            fields = ds_fields

        filt_candidate = raw_params.get("filters")
        raw_filters: dict[str, Any] = filt_candidate if isinstance(filt_candidate, dict) else {}
        raw_inc_summary = raw_filters.get(
            "include_verification_summary",
            raw_params.get("include_verification_summary", True),
        )
        include_verification_summary = raw_inc_summary is not False

        blob, media_type, ext = generate_report_bytes(
            fmt=str(rep["format"]),
            title=title,
            fields=fields,
            rows=rows,
            coverage=coverage,
            verification=verification,
            include_verification_summary=include_verification_summary,
        )
        obj_key, nbytes, digest = self.artifact_store.put_bytes(ws_id, blob, ext=ext)
        storage_backend = getattr(self.artifact_store, "backend_name", "local_fs")

        art_row = conn.execute(
            text(
                "INSERT INTO zo.artifacts "
                "(workspace_id, kind, storage_backend, object_key, media_type, bytes, digest, privacy, status) "
                "VALUES (:ws, 'report', :sb, :ok, :mt, :sz, :dig, 'internal'::zo.privacy_class, 'ready') "
                "RETURNING id"
            ),
            {
                "ws": str(ws_id),
                "sb": storage_backend,
                "ok": obj_key,
                "mt": media_type,
                "sz": nbytes,
                "dig": digest,
            },
        ).mappings().one()
        artifact_id: UUID = art_row["id"]

        conn.execute(
            text(
                "UPDATE zo.reports SET dataset_id = :dsid, artifact_id = :aid, status = 'ready', "
                "verification = CAST(:vf AS zo.verification_state), coverage = CAST(:cov AS jsonb) "
                "WHERE workspace_id = :ws AND id = :repid"
            ),
            {
                "ws": str(ws_id),
                "repid": str(report_id),
                "dsid": str(ds_id) if ds_id else None,
                "aid": str(artifact_id),
                "vf": verification,
                "cov": json.dumps(coverage),
            },
        )
        emit_run_event(
            conn,
            workspace_id=ws_id,
            run_id=run_id,
            event_type="report.changed",
            payload={"report_id": str(report_id), "status": "ready", "artifact_id": str(artifact_id)},
        )

    def _handle_verification_recheck(self, conn: Connection, job: ClaimedJob) -> None:
        assert job.run_id is not None
        ws_id = job.workspace_id
        run_id = job.run_id
        items = conn.execute(
            text(
                "SELECT id, verification FROM zo.run_items WHERE workspace_id = :ws AND run_id = :rid"
            ),
            {"ws": str(ws_id), "rid": str(run_id)},
        ).mappings().all()

        verified = sum(1 for i in items if i["verification"] == "pass")
        failed = sum(1 for i in items if i["verification"] == "fail")
        unknown = sum(1 for i in items if i["verification"] == "unknown")
        outcome = "fail" if failed > 0 else ("unknown" if unknown > 0 else "pass")
        coverage = {
            "expected_count": len(items),
            "observed_count": len(items),
            "verified_count": verified,
            "failed_count": failed,
            "unknown_count": unknown,
            "missing_fields": [],
            "limitations": ["Read-only verification recheck completed without mutating original state."],
        }
        vc_row = conn.execute(
            text(
                "INSERT INTO zo.verification_checks "
                "(workspace_id, run_id, method, expected, observed, outcome, coverage, verifier, checked_at) "
                "VALUES (:ws, :rid, 'read_only_recheck', CAST(:exp AS jsonb), CAST(:obs AS jsonb), "
                "CAST(:out AS zo.verification_state), CAST(:cov AS jsonb), 'z_operator_verifier_v1', now()) "
                "RETURNING id"
            ),
            {
                "ws": str(ws_id),
                "rid": str(run_id),
                "exp": json.dumps({"method": "read_only_recheck"}),
                "obs": json.dumps({"verified": verified, "failed": failed, "unknown": unknown}),
                "out": outcome,
                "cov": json.dumps(coverage),
            },
        ).mappings().one()
        emit_run_event(
            conn,
            workspace_id=ws_id,
            run_id=run_id,
            event_type="verification.changed",
            payload={"check_id": str(vc_row["id"]), "outcome": outcome, "coverage": coverage},
        )

    def _mark_voice_failed(self, conn: Connection, ws_id: UUID, voice_id: UUID) -> None:
        conn.execute(
            text(
                "UPDATE zo.voice_transcripts SET transcript = NULL, status = 'failed', revision = revision + 1 "
                "WHERE workspace_id = :ws AND id = :vid AND status NOT IN ('deleted', 'confirmed')"
            ),
            {"ws": str(ws_id), "vid": str(voice_id)},
        )

    def _handle_voice_transcribe(self, conn: Connection, job: ClaimedJob) -> None:
        voice_id = UUID(str(job.payload["voice_id"]))
        ws_id = job.workspace_id
        now_utc = datetime.now(UTC)

        vrow = conn.execute(
            text(
                "SELECT id, owner_id, audio_id, locale, status FROM zo.voice_transcripts "
                "WHERE workspace_id = :ws AND id = :vid FOR UPDATE"
            ),
            {"ws": str(ws_id), "vid": str(voice_id)},
        ).mappings().first()
        # Never overwrite deleted or already-confirmed transcripts
        if vrow is None or vrow["status"] in ("deleted", "confirmed"):
            return

        owner_id = vrow["owner_id"]
        # 1. Revalidate active membership and task.write capability immediately before processing
        member_ok = conn.execute(
            text(
                "SELECT EXISTS ("
                "  SELECT 1 FROM zo.memberships m "
                "  JOIN zo.member_roles mr ON mr.workspace_id = m.workspace_id AND mr.member_id = m.id "
                "  JOIN zo.role_permissions rp ON rp.workspace_id = mr.workspace_id AND rp.role_id = mr.role_id "
                "  JOIN zo.permissions p ON p.id = rp.permission_id "
                "  WHERE m.workspace_id = :ws AND m.id = :own AND m.status = 'active' AND p.code = 'task.write'"
                ")"
            ),
            {"ws": str(ws_id), "own": str(owner_id)},
        ).scalar_one()
        if not member_ok:
            raise PermanentJobError("Voice transcription blocked: member authorization revoked.")

        # 2. Revalidate current voice consent (must be latest 'grant' and unexpired)
        latest_consent = conn.execute(
            text(
                "SELECT decision, expires_at FROM zo.consents "
                "WHERE workspace_id = :ws AND member_id = :own AND kind = 'voice' "
                "ORDER BY created_at DESC LIMIT 1"
            ),
            {"ws": str(ws_id), "own": str(owner_id)},
        ).mappings().first()
        if (
            latest_consent is None
            or latest_consent["decision"] != "grant"
            or (latest_consent["expires_at"] is not None and latest_consent["expires_at"] <= now_utc)
        ):
            raise PermanentJobError("Voice transcription blocked: voice consent withdrawn or expired.")

        # 3. Revalidate bound audio artifact ownership, kind, media_type, status, expiry & SHA-256 integrity
        if vrow["audio_id"] is None:
            raise PermanentJobError("Voice transcription failed: missing audio artifact binding.")

        arow = conn.execute(
            text(
                "SELECT owner_id, kind, media_type, status, bytes, digest, expires_at, object_key "
                "FROM zo.artifacts WHERE workspace_id = :ws AND id = :aid"
            ),
            {"ws": str(ws_id), "aid": str(vrow["audio_id"])},
        ).mappings().first()
        if (
            arow is None
            or arow["status"] != "ready"
            or (arow["owner_id"] is not None and str(arow["owner_id"]) != str(owner_id))
            or str(arow["kind"]) not in ("audio", "voice_audio")
            or not str(arow["media_type"] or "").lower().startswith("audio/")
            or int(arow["bytes"] or 0) <= 0
            or arow["digest"] is None
            or (arow["expires_at"] is not None and arow["expires_at"] <= now_utc)
        ):
            raise PermanentJobError("Voice transcription failed: audio artifact invalid, unauthorized, deleted, or expired.")

        audio_bytes = self.artifact_store.read_bytes(str(arow["object_key"]))
        if not audio_bytes or sha256_bytes(audio_bytes) != bytes(arow["digest"]):
            raise PermanentJobError("Voice transcription failed: audio bytes missing or digest mismatch.")

        # 4. Run ASR strictly without fabricated fallbacks
        try:
            result = transcribe_audio_bytes(
                audio_bytes=audio_bytes,
                locale=str(vrow["locale"]),
                allow_synthetic_asr=self.allow_synthetic_adapters,
            )
        except VoiceTranscriptionError as exc:
            raise PermanentJobError(f"Voice transcription failed: {exc}") from exc

        asr_model_id = conn.execute(
            text(
                "SELECT id FROM zo.model_catalog "
                "WHERE provider = 'ollama' AND model_key = 'whisper-small-local' LIMIT 1"
            )
        ).scalar_one_or_none()

        conn.execute(
            text(
                "UPDATE zo.voice_transcripts SET "
                "transcript = :tr, status = 'ready', model_id = :mid, revision = revision + 1 "
                "WHERE workspace_id = :ws AND id = :vid AND status NOT IN ('deleted', 'confirmed')"
            ),
            {
                "ws": str(ws_id),
                "vid": str(voice_id),
                "tr": result.transcript,
                "mid": str(asr_model_id) if asr_model_id else None,
            },
        )

    def _handle_provider_verify(self, conn: Connection, job: ClaimedJob) -> None:
        provider = str(job.payload["provider"])
        ws_id = job.workspace_id
        if not self.allow_synthetic_adapters:
            adapter = self.model_router.adapters.get(provider)
            if provider == "groq" and self.model_router.allow_live_providers and isinstance(adapter, GroqPlanner):
                from decimal import Decimal

                from z_operator.application.quotas import reserve_quota, settle_quota

                row = conn.execute(text(
                    "SELECT status, quota_config FROM zo.provider_connections "
                    "WHERE workspace_id = :ws AND provider = 'groq' FOR UPDATE"
                ), {"ws": ws_id}).mappings().one()
                if row["status"] != "ready":
                    raise PermanentJobError("ENABLE_PROVIDER")
                try:
                    reservation = reserve_quota(
                        conn, workspace_id=ws_id, provider="groq", resource="requests", amount=Decimal(1),
                        dedupe_key=f"verify:{job.id}", configured_hard_limit=Decimal(str(row["quota_config"].get("daily_requests", 50))),
                    )
                    adapter.invoke(model_key=adapter.model, prompt="Read the public homepage title, headings and links.", modality="plan")
                    settle_quota(conn, workspace_id=ws_id, reservation=reservation, actual_consumed=Decimal(1))
                except (ProviderUnavailableError, ProviderRateLimitedError, ApiProblem) as exc:
                    raise PermanentJobError("GROQ_CHECK_FAILED") from exc
                conn.execute(text(
                    "UPDATE zo.provider_connections SET verified_at = now(), revision = revision + 1, "
                    "quota_config = quota_config || jsonb_build_object('verification_mode', 'live') "
                    "WHERE workspace_id = :ws AND provider = 'groq'"
                ), {"ws": ws_id})
                return
            # Normal HTTP mode NEVER claims live verification without actual external verification
            raise PermanentJobError(
                f"Live provider verification for '{provider}' is disabled until separately approved."
            )
        ensure_default_quota_window(conn, workspace_id=ws_id, provider=provider)
        conn.execute(
            text(
                "UPDATE zo.provider_connections "
                "SET verified_at = now(), "
                "quota_config = quota_config || '{\"verification_mode\": \"synthetic\"}'::jsonb, "
                "revision = revision + 1 "
                "WHERE workspace_id = :ws AND provider = :prov"
            ),
            {"ws": str(ws_id), "prov": provider},
        )

    def _handle_simulation_run(self, conn: Connection, job: ClaimedJob) -> None:
        """Execute zero-write dry-run simulation from pinned plan_versions (ZERO external mutations)."""
        sim_id = UUID(str(job.payload["simulation_id"]))
        ws_id = job.workspace_id
        srow = conn.execute(
            text("SELECT id, plan_id FROM zo.simulations WHERE workspace_id = :ws AND id = :sid FOR UPDATE"),
            {"ws": str(ws_id), "sid": str(sim_id)},
        ).mappings().first()
        if srow is None:
            return

        pv = conn.execute(
            text("SELECT graph, expected_output FROM zo.plan_versions WHERE workspace_id = :ws AND id = :pid"),
            {"ws": str(ws_id), "pid": str(srow["plan_id"])},
        ).mappings().first()
        nodes = (pv["graph"] or {}).get("nodes", []) if (pv and isinstance(pv["graph"], dict)) else []
        predicted = [
            {
                "step_key": str(n.get("key", f"step_{idx}")),
                "action_kind": str(n.get("kind", "observe")),
                "title": str(n.get("title", "")),
                "risk_hint": str(n.get("risk_hint", "read")),
                "external_writes": 0,
                "would_require_approval": str(n.get("risk_hint", "read")) in ("write", "sensitive_write"),
            }
            for idx, n in enumerate(nodes)
            if isinstance(n, dict)
        ]
        conn.execute(
            text(
                "UPDATE zo.simulations SET predicted_changes = CAST(:pc AS jsonb), "
                "assumptions = CAST(:asmp AS jsonb), limitations = CAST(:lim AS jsonb), status = 'ready' "
                "WHERE workspace_id = :ws AND id = :sid"
            ),
            {
                "ws": str(ws_id),
                "sid": str(sim_id),
                "pc": json.dumps(predicted),
                "asmp": json.dumps(["Dry-run simulation performed zero external writes."]),
                "lim": json.dumps(["Live DOM verification requires R1 native browser runner."]),
            },
        )

    def _handle_recovery_execute(self, conn: Connection, job: ClaimedJob) -> None:
        """Complete authorized compensation run cleanly without mutating or deleting original history."""
        rec_id = UUID(str(job.payload["recovery_id"]))
        ws_id = job.workspace_id
        rec = conn.execute(
            text(
                "SELECT id, change_id, recovery_run_id, preview, status "
                "FROM zo.recovery_requests WHERE workspace_id = :ws AND id = :rid FOR UPDATE"
            ),
            {"ws": str(ws_id), "rid": str(rec_id)},
        ).mappings().first()
        if rec is None or rec["recovery_run_id"] is None:
            return
        comp_run_id: UUID = rec["recovery_run_id"]

        if not self.allow_synthetic_adapters:
            conn.execute(
                text("UPDATE zo.recovery_requests SET status = 'failed', revision = revision + 1 WHERE workspace_id = :ws AND id = :rid"),
                {"ws": str(ws_id), "rid": str(rec_id)},
            )
            conn.execute(
                text("UPDATE zo.runs SET status = 'blocked'::zo.run_state, ended_at = now() WHERE workspace_id = :ws AND id = :crid"),
                {"ws": str(ws_id), "crid": str(comp_run_id)},
            )
            raise PermanentJobError("Live browser runner required to execute compensation outside synthetic mode.")

        conn.execute(
            text(
                "UPDATE zo.runs SET status = 'completed'::zo.run_state, "
                "verification = 'pass'::zo.verification_state, started_at = COALESCE(started_at, now()), "
                "ended_at = now() WHERE workspace_id = :ws AND id = :crid"
            ),
            {"ws": str(ws_id), "crid": str(comp_run_id)},
        )
        conn.execute(
            text(
                "UPDATE zo.recovery_requests SET status = 'verified', revision = revision + 1 "
                "WHERE workspace_id = :ws AND id = :rid"
            ),
            {"ws": str(ws_id), "rid": str(rec_id)},
        )
        emit_run_event(
            conn,
            workspace_id=ws_id,
            run_id=comp_run_id,
            event_type="run.finished",
            payload={"status": "completed", "verification": "pass", "recovery_id": str(rec_id)},
            bump_revision=True,
        )
