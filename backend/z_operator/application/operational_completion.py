"""B7 Domain Services: Deduplicated In-App Notifications, Exact Decimal ROI Engine, and Retry-Safe Retention Cleanup.

Non-negotiable invariants:
- Notifications are strictly recipient-scoped (`member_id`), deduplicated by `UNIQUE (workspace_id, member_id, dedupe_key)`,
  and use safe summaries (never leaking secrets or raw PII). External email/webhook channels remain gated (`403 CHANNEL_UNAVAILABLE`).
- ROI uses exact `Decimal` arithmetic (`ROUND_HALF_UP`), aggregates only comparable verified outcomes within the caller's
  authorized run scope (`zo.can_read_run`), keeps `elapsed_minutes`, `human_intervention_minutes`, and `time_saved_minutes`
  strictly distinct, and returns `None` (never fabricated savings) when no baseline is configured.
- Retention deletion jobs are retry-safe/idempotent (re-running on already-erased blobs/rows succeeds without error)
  and always emit redacted `audit_events`.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import Connection, text

from z_operator.api.security import canonical_json_sha256
from z_operator.infrastructure.storage import ArtifactStore

METHODOLOGY_VERSION = "roi_v1.0_gross_labor_only"
TWO_PLACES = Decimal("0.01")
SIX_PLACES = Decimal("0.000001")


def _fmt_dec(val: Decimal, quant: Decimal = TWO_PLACES) -> str:
    return str(val.quantize(quant, rounding=ROUND_HALF_UP))


# --- 1. Deduplicated In-App Notification Delivery ---


def deliver_in_app_notification(
    conn: Connection,
    *,
    workspace_id: UUID,
    member_id: UUID,
    kind: str,
    title: str,
    body: str,
    dedupe_key: str,
    run_id: UUID | None = None,
    exception_id: UUID | None = None,
    data: dict[str, Any] | None = None,
) -> UUID | None:
    """Create a recipient-scoped, deduplicated in-app notification + delivery record. Returns notification ID or None if deduped."""
    safe_title = title.strip()[:160]
    safe_body = body.strip()[:500]
    ins = (
        conn.execute(
            text(
                "INSERT INTO zo.notifications "
                "(workspace_id, member_id, run_id, exception_id, kind, title, body, data, dedupe_key) "
                "VALUES (:ws, :mid, :rid, :eid, :k, :ttl, :bd, CAST(:dt AS jsonb), :dk) "
                "ON CONFLICT (workspace_id, member_id, dedupe_key) DO NOTHING "
                "RETURNING id"
            ),
            {
                "ws": str(workspace_id),
                "mid": str(member_id),
                "rid": str(run_id) if run_id else None,
                "eid": str(exception_id) if exception_id else None,
                "k": kind[:64],
                "ttl": safe_title,
                "bd": safe_body,
                "dt": json.dumps(data or {}),
                "dk": dedupe_key[:200],
            },
        )
        .mappings()
        .first()
    )
    if ins is None:
        return None
    notif_id = UUID(str(ins["id"]))
    conn.execute(
        text(
            "INSERT INTO zo.notification_deliveries "
            "(workspace_id, notification_id, channel, status, attempts, sent_at) "
            "VALUES (:ws, :nid, 'in_app', 'sent', 1, now()) "
            "ON CONFLICT (workspace_id, notification_id, channel) DO NOTHING"
        ),
        {"ws": str(workspace_id), "nid": str(notif_id)},
    )
    return notif_id


# --- 2. Exact Decimal ROI Computation ---


def compute_roi_summary(
    conn: Connection,
    *,
    workspace_id: UUID,
    window_start: datetime,
    window_end: datetime,
    workflow_id: UUID | None = None,
    persist_snapshot: bool = False,
) -> dict[str, Any]:
    """Compute exact Decimal ROI summary strictly over caller-readable runs (FORCE RLS enforces `zo.can_read_run`)."""
    # Query runs within window (optionally filtered to a workflow_id via plan_versions -> workflow_versions)
    if workflow_id is not None:
        run_rows = (
            conn.execute(
                text(
                    "SELECT r.id, r.status, r.verification, r.started_at, r.ended_at, r.result_summary "
                    "FROM zo.runs r "
                    "JOIN zo.plan_versions pv ON pv.workspace_id = r.workspace_id AND pv.id = r.plan_id "
                    "JOIN zo.workflow_versions wv ON wv.workspace_id = pv.workspace_id AND wv.id = pv.workflow_version_id "
                    "WHERE r.workspace_id = :ws AND wv.workflow_id = :wfid "
                    "AND r.created_at >= :ws_start AND r.created_at <= :ws_end "
                    "AND r.kind = 'real'"
                ),
                {"ws": str(workspace_id), "wfid": str(workflow_id), "ws_start": window_start, "ws_end": window_end},
            )
            .mappings()
            .all()
        )
    else:
        run_rows = (
            conn.execute(
                text(
                    "SELECT r.id, r.status, r.verification, r.started_at, r.ended_at, r.result_summary "
                    "FROM zo.runs r "
                    "WHERE r.workspace_id = :ws "
                    "AND r.created_at >= :ws_start AND r.created_at <= :ws_end "
                    "AND r.kind = 'real'"
                ),
                {"ws": str(workspace_id), "ws_start": window_start, "ws_end": window_end},
            )
            .mappings()
            .all()
        )

    completed = 0
    partial = 0
    failed = 0
    eligible_runs = 0
    eligible_items = 0
    elapsed_seconds = Decimal("0")
    run_ids: list[str] = []

    for r in run_rows:
        st = str(r["status"])
        verif = str(r["verification"])
        run_ids.append(str(r["id"]))
        if st == "completed":
            completed += 1
            if verif == "pass":
                eligible_runs += 1
                summary = r["result_summary"] if isinstance(r["result_summary"], dict) else {}
                eligible_items += max(1, int(summary.get("verified_count") or 0))
        elif st == "partial":
            partial += 1
        elif st in ("failed", "blocked", "expired"):
            failed += 1

        if r["started_at"] is not None and r["ended_at"] is not None:
            delta_s = Decimal(str(max(0.0, (r["ended_at"] - r["started_at"]).total_seconds())))
            elapsed_seconds += delta_s

    elapsed_minutes = elapsed_seconds / Decimal("60")

    # Compute distinct human intervention minutes from approval review durations & exception resolutions on those runs
    human_seconds = Decimal("0")
    if run_ids:
        app_rows = (
            conn.execute(
                text(
                    "SELECT ar.created_at AS req_at, ad.created_at AS dec_at "
                    "FROM zo.approval_requests ar "
                    "JOIN zo.action_proposals ap ON ap.workspace_id = ar.workspace_id AND ap.id = ar.proposal_id "
                    "JOIN zo.approval_decisions ad ON ad.workspace_id = ar.workspace_id AND ad.request_id = ar.id "
                    "WHERE ar.workspace_id = :ws AND ap.run_id = ANY(:rids)"
                ),
                {"ws": str(workspace_id), "rids": run_ids},
            )
            .mappings()
            .all()
        )
        for ar in app_rows:
            if ar["req_at"] is not None and ar["dec_at"] is not None:
                # Cap individual review window to 60 min to avoid idle-overnight skew
                sec = min(3600.0, max(0.0, (ar["dec_at"] - ar["req_at"]).total_seconds()))
                human_seconds += Decimal(str(sec))
    human_intervention_minutes = human_seconds / Decimal("60")

    # Resolve applicable ROI baseline (workflow-specific preferred, then workspace default)
    if workflow_id is not None:
        bl = (
            conn.execute(
                text(
                    "SELECT id, manual_minutes, hourly_rate, currency "
                    "FROM zo.roi_baselines "
                    "WHERE workspace_id = :ws AND (workflow_id = :wfid OR workflow_id IS NULL) "
                    "ORDER BY (workflow_id IS NOT NULL) DESC, effective_at DESC LIMIT 1"
                ),
                {"ws": str(workspace_id), "wfid": str(workflow_id)},
            )
            .mappings()
            .first()
        )
    else:
        bl = (
            conn.execute(
                text(
                    "SELECT id, manual_minutes, hourly_rate, currency "
                    "FROM zo.roi_baselines "
                    "WHERE workspace_id = :ws "
                    "ORDER BY (workflow_id IS NULL) DESC, effective_at DESC LIMIT 1"
                ),
                {"ws": str(workspace_id)},
            )
            .mappings()
            .first()
        )

    manual_baseline_minutes: Decimal | None = None
    time_saved_minutes: Decimal | None = None
    estimated_labor_value: Decimal | None = None
    currency: str | None = None
    baseline_id: UUID | None = None

    if bl is not None:
        baseline_id = UUID(str(bl["id"]))
        per_run_manual = Decimal(str(bl["manual_minutes"]))
        manual_baseline_minutes = per_run_manual * Decimal(eligible_runs)
        # Saved time = max(0, manual baseline - human intervention); elapsed wall time is reported separately
        raw_saved = manual_baseline_minutes - human_intervention_minutes
        time_saved_minutes = raw_saved if raw_saved > Decimal("0") else Decimal("0")
        if bl["hourly_rate"] is not None and bl["currency"] is not None:
            hourly_rate = Decimal(str(bl["hourly_rate"]))
            currency = str(bl["currency"])
            estimated_labor_value = (time_saved_minutes / Decimal("60")) * hourly_rate

    result: dict[str, Any] = {
        "window_start": window_start,
        "window_end": window_end,
        "completed": completed,
        "partial": partial,
        "failed": failed,
        "eligible_items": eligible_items,
        "manual_baseline_minutes": _fmt_dec(manual_baseline_minutes) if manual_baseline_minutes is not None else None,
        "human_intervention_minutes": _fmt_dec(human_intervention_minutes) if bl is not None else None,
        "time_saved_minutes": _fmt_dec(time_saved_minutes) if time_saved_minutes is not None else None,
        "elapsed_minutes": _fmt_dec(elapsed_minutes),
        "estimated_labor_value": _fmt_dec(estimated_labor_value) if estimated_labor_value is not None else None,
        "currency": currency,
        "estimated": True,
        "methodology_version": METHODOLOGY_VERSION,
        "net_savings_note": "Net savings unavailable (costs not provided)",
    }

    if persist_snapshot and window_end > window_start:
        snap_payload = {
            "completed": completed,
            "partial": partial,
            "failed": failed,
            "eligible_items": eligible_items,
            "manual_baseline_minutes": result["manual_baseline_minutes"],
            "human_intervention_minutes": result["human_intervention_minutes"],
            "time_saved_minutes": result["time_saved_minutes"],
            "elapsed_minutes": result["elapsed_minutes"],
            "estimated_labor_value": result["estimated_labor_value"],
            "currency": currency,
        }
        digest = canonical_json_sha256(snap_payload)
        conn.execute(
            text(
                "INSERT INTO zo.roi_snapshots "
                "(workspace_id, baseline_id, window_start, window_end, metrics, methodology_version, input_digest, estimated) "
                "VALUES (:ws, :bid, :wstart, :wend, CAST(:m AS jsonb), :mv, :dig, true)"
            ),
            {
                "ws": str(workspace_id),
                "bid": str(baseline_id) if baseline_id else None,
                "wstart": window_start,
                "wend": window_end,
                "m": json.dumps(snap_payload),
                "mv": METHODOLOGY_VERSION,
                "dig": digest,
            },
        )

    return result


# --- 3. Retry-Safe Retention / Deletion Cleanup ---


def execute_deletion_job(
    conn: Connection,
    *,
    workspace_id: UUID,
    deletion_job_id: UUID,
    artifact_store: ArtifactStore,
) -> dict[str, Any]:
    """Execute a retention deletion job idempotently (retry-safe on crash/restart) and record redacted audit."""
    dj = (
        conn.execute(
            text(
                "SELECT id, requester_id, resource_kind, resource_id, reason, state, progress "
                "FROM zo.deletion_jobs WHERE workspace_id = :ws AND id = :did FOR UPDATE"
            ),
            {"ws": str(workspace_id), "did": str(deletion_job_id)},
        )
        .mappings()
        .first()
    )
    if dj is None:
        return {"found": False}
    if dj["state"] == "completed":
        prev_prog = dict(dj["progress"]) if isinstance(dj["progress"], dict) else {}
        return {"found": True, "state": "completed", "removed_count": int(prev_prog.get("removed_count", 0)), "idempotent_replay": True}

    conn.execute(
        text("UPDATE zo.deletion_jobs SET state = 'running' WHERE workspace_id = :ws AND id = :did"),
        {"ws": str(workspace_id), "did": str(deletion_job_id)},
    )

    kind = str(dj["resource_kind"])
    res_id = UUID(str(dj["resource_id"])) if dj["resource_id"] else None
    removed_count = 0
    blobs_erased = 0

    if kind == "artifact":
        if res_id is not None:
            rows = (
                conn.execute(
                    text(
                        "SELECT id, object_key, status FROM zo.artifacts "
                        "WHERE workspace_id = :ws AND id = :aid"
                    ),
                    {"ws": str(workspace_id), "aid": str(res_id)},
                )
                .mappings()
                .all()
            )
        else:
            rows = (
                conn.execute(
                    text(
                        "SELECT id, object_key, status FROM zo.artifacts "
                        "WHERE workspace_id = :ws AND status <> 'deleted' AND expires_at IS NOT NULL AND expires_at <= now()"
                    ),
                    {"ws": str(workspace_id)},
                )
                .mappings()
                .all()
            )
        for row in rows:
            if row["object_key"]:
                if artifact_store.read_bytes(str(row["object_key"])) is not None:
                    artifact_store.delete_object(str(row["object_key"]))
                    blobs_erased += 1
            if row["status"] != "deleted":
                conn.execute(
                    text("UPDATE zo.artifacts SET status = 'deleted', bytes = 0 WHERE workspace_id = :ws AND id = :aid"),
                    {"ws": str(workspace_id), "aid": str(row["id"])},
                )
                removed_count += 1

    elif kind == "report":
        if res_id is not None:
            rep = (
                conn.execute(
                    text("SELECT id, artifact_id, status FROM zo.reports WHERE workspace_id = :ws AND id = :rid"),
                    {"ws": str(workspace_id), "rid": str(res_id)},
                )
                .mappings()
                .first()
            )
            if rep is not None:
                if rep["artifact_id"] is not None:
                    sk = conn.execute(
                        text("SELECT object_key FROM zo.artifacts WHERE workspace_id = :ws AND id = :aid"),
                        {"ws": str(workspace_id), "aid": str(rep["artifact_id"])},
                    ).scalar_one_or_none()
                    if sk and artifact_store.read_bytes(str(sk)) is not None:
                        artifact_store.delete_object(str(sk))
                        blobs_erased += 1
                    conn.execute(
                        text("UPDATE zo.artifacts SET status = 'deleted', bytes = 0 WHERE workspace_id = :ws AND id = :aid"),
                        {"ws": str(workspace_id), "aid": str(rep["artifact_id"])},
                    )
                if rep["status"] != "deleted":
                    conn.execute(
                        text("UPDATE zo.reports SET status = 'deleted', revision = revision + 1 WHERE workspace_id = :ws AND id = :rid"),
                        {"ws": str(workspace_id), "rid": str(rep["id"])},
                    )
                    removed_count += 1

    elif kind == "voice_transcript":
        if res_id is not None:
            vt = (
                conn.execute(
                    text("SELECT id, audio_id, status FROM zo.voice_transcripts WHERE workspace_id = :ws AND id = :vid"),
                    {"ws": str(workspace_id), "vid": str(res_id)},
                )
                .mappings()
                .first()
            )
            if vt is not None:
                if vt["audio_id"] is not None:
                    sk = conn.execute(
                        text("SELECT object_key FROM zo.artifacts WHERE workspace_id = :ws AND id = :aid"),
                        {"ws": str(workspace_id), "aid": str(vt["audio_id"])},
                    ).scalar_one_or_none()
                    if sk and artifact_store.read_bytes(str(sk)) is not None:
                        artifact_store.delete_object(str(sk))
                        blobs_erased += 1
                    conn.execute(
                        text("UPDATE zo.artifacts SET status = 'deleted', bytes = 0 WHERE workspace_id = :ws AND id = :aid"),
                        {"ws": str(workspace_id), "aid": str(vt["audio_id"])},
                    )
                if vt["status"] != "deleted":
                    conn.execute(
                        text(
                            "UPDATE zo.voice_transcripts SET status = 'deleted', transcript = NULL, revision = revision + 1 "
                            "WHERE workspace_id = :ws AND id = :vid"
                        ),
                        {"ws": str(workspace_id), "vid": str(vt["id"])},
                    )
                    removed_count += 1

    elif kind == "recording":
        if res_id is not None:
            del_ev = conn.execute(
                text("DELETE FROM zo.recording_events WHERE workspace_id = :ws AND recording_id = :rid"),
                {"ws": str(workspace_id), "rid": str(res_id)},
            )
            upd = conn.execute(
                text(
                    "UPDATE zo.recordings SET status = 'discarded', revision = revision + 1 "
                    "WHERE workspace_id = :ws AND id = :rid AND status <> 'discarded'"
                ),
                {"ws": str(workspace_id), "rid": str(res_id)},
            )
            removed_count += int(del_ev.rowcount or 0) + int(upd.rowcount or 0)

    elif kind == "discovery_signals" and (res_id is not None or dj["requester_id"] is not None):
        # Lock exactly the signals to erase. The composite FK restricts deletion
        # while a suggestion references its source, even after draft acceptance.
        signal_ids = conn.execute(
            text(
                "SELECT id FROM zo.discovery_signals WHERE workspace_id = :ws AND "
                + ("id = :target" if res_id is not None else "member_id = :target")
                + " ORDER BY id FOR UPDATE"
            ),
            {"ws": workspace_id, "target": res_id if res_id is not None else dj["requester_id"]},
        ).scalars().all()
        if signal_ids:
            scope = {"ws": workspace_id, "ids": list(signal_ids)}
            conn.execute(
                text(
                    "UPDATE zo.discovery_candidates SET signal_id = NULL, revision = revision + 1 "
                    "WHERE workspace_id = :ws AND signal_id = ANY(CAST(:ids AS uuid[]))"
                ),
                scope,
            )
            d = conn.execute(
                text("DELETE FROM zo.discovery_signals WHERE workspace_id = :ws AND id = ANY(CAST(:ids AS uuid[]))"),
                scope,
            )
            removed_count += int(d.rowcount or 0)

    elif kind == "dataset":
        if res_id is not None:
            d_rows = conn.execute(
                text("DELETE FROM zo.dataset_rows WHERE workspace_id = :ws AND dataset_id = :dsid"),
                {"ws": str(workspace_id), "dsid": str(res_id)},
            )
            removed_count += int(d_rows.rowcount or 0)

    progress = {
        "removed_count": removed_count,
        "blobs_erased": blobs_erased,
        "resource_kind": kind,
        "retry_safe": True,
    }
    conn.execute(
        text(
            "UPDATE zo.deletion_jobs SET state = 'completed', progress = CAST(:pg AS jsonb), completed_at = now() "
            "WHERE workspace_id = :ws AND id = :did"
        ),
        {"ws": str(workspace_id), "did": str(deletion_job_id), "pg": json.dumps(progress)},
    )

    # Redacted audit event (never records deleted raw payloads or secrets)
    conn.execute(
        text(
            "INSERT INTO zo.audit_events "
            "(workspace_id, actor_id, operation, resource_kind, resource_id, outcome, correlation_id, details, occurred_at) "
            "VALUES (:ws, :act, 'retention.deletion.completed', :rk, :rid, 'success', gen_random_uuid(), CAST(:dt AS jsonb), now())"
        ),
        {
            "ws": str(workspace_id),
            "act": str(dj["requester_id"]) if dj["requester_id"] else None,
            "rk": kind,
            "rid": str(res_id) if res_id else None,
            "dt": json.dumps({"deletion_job_id": str(deletion_job_id), "removed_count": removed_count, "blobs_erased": blobs_erased}),
        },
    )
    return {"found": True, "state": "completed", "removed_count": removed_count, "blobs_erased": blobs_erased}


def default_roi_window(from_at: datetime | None, to_at: datetime | None) -> tuple[datetime, datetime]:
    end = to_at or datetime.now(UTC)
    start = from_at or (end - timedelta(days=30))
    return start, end
