"""Atomic PostgreSQL quota reservation, crash-safe expiry recovery, settlement, release, and usage accounting."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import UUID

from sqlalchemy import Connection, text

from z_operator.api.errors import ApiProblem


@dataclass(frozen=True)
class QuotaReservation:
    reservation_id: UUID
    window_id: UUID
    provider: str
    resource: str
    amount: Decimal


def reclaim_expired_reservations(conn: Connection, *, workspace_id: UUID) -> int:
    """Release held quota reservations whose expires_at has passed (crash recovery)."""
    expired = conn.execute(
        text(
            "SELECT id, window_id, amount FROM zo.resource_reservations "
            "WHERE workspace_id = :ws AND status = 'held' AND expires_at < now() "
            "FOR UPDATE"
        ),
        {"ws": str(workspace_id)},
    ).mappings().all()

    count = 0
    for row in expired:
        conn.execute(
            text(
                "UPDATE zo.quota_windows "
                "SET reserved = GREATEST(0, reserved - :amt), checked_at = now() "
                "WHERE workspace_id = :ws AND id = :wid"
            ),
            {"ws": str(workspace_id), "wid": str(row["window_id"]), "amt": row["amount"]},
        )
        conn.execute(
            text(
                "UPDATE zo.resource_reservations SET status = 'expired' "
                "WHERE workspace_id = :ws AND id = :rid"
            ),
            {"ws": str(workspace_id), "rid": str(row["id"])},
        )
        count += 1
    return count


def ensure_default_quota_window(
    conn: Connection,
    *,
    workspace_id: UUID,
    provider: str,
    resource: str = "requests",
    unit: str = "count",
    hard_limit: Decimal = Decimal("50.000000"),
) -> UUID:
    """Ensure an active daily quota window exists for (workspace, provider, resource)."""
    now = datetime.now(UTC)
    window_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    window_end = window_start + timedelta(days=1)

    row = conn.execute(
        text(
            "INSERT INTO zo.quota_windows "
            "(workspace_id, provider, resource, unit, window_start, window_end, "
            " hard_limit, reserved, consumed, source, checked_at) "
            "VALUES (:ws, :prov, :res, :unit, :ws_start, :ws_end, :hl, 0, 0, 'workspace_free_budget', now()) "
            "ON CONFLICT (workspace_id, provider, resource, window_start) DO UPDATE "
            "SET checked_at = now() "
            "RETURNING id"
        ),
        {
            "ws": str(workspace_id),
            "prov": provider,
            "res": resource,
            "unit": unit,
            "ws_start": window_start,
            "ws_end": window_end,
            "hl": hard_limit,
        },
    ).mappings().one()
    return UUID(str(row["id"]))


def reserve_quota(
    conn: Connection,
    *,
    workspace_id: UUID,
    provider: str,
    resource: str,
    amount: Decimal,
    dedupe_key: str,
    run_id: UUID | None = None,
    ttl_seconds: int = 120,
    configured_hard_limit: Decimal | None = None,
) -> QuotaReservation:
    """Atomically lock the active quota window, reclaim expired holds, and reserve free-tier units.

    Raises 429 BLOCKED_QUOTA if reserved + consumed + amount > hard_limit (no paid fallback).
    """
    if amount <= Decimal("0"):
        raise ValueError("Quota reservation amount must be positive.")

    reclaim_expired_reservations(conn, workspace_id=workspace_id)

    # Idempotent check on dedupe_key first
    existing = conn.execute(
        text(
            "SELECT id, window_id, amount, status FROM zo.resource_reservations "
            "WHERE workspace_id = :ws AND dedupe_key = :dk"
        ),
        {"ws": str(workspace_id), "dk": dedupe_key},
    ).mappings().first()
    if existing is not None:
        return QuotaReservation(
            reservation_id=existing["id"],
            window_id=existing["window_id"],
            provider=provider,
            resource=resource,
            amount=Decimal(str(existing["amount"])),
        )

    now = datetime.now(UTC)
    window = conn.execute(
        text(
            "SELECT id, hard_limit, reserved, consumed FROM zo.quota_windows "
            "WHERE workspace_id = :ws AND provider = :prov AND resource = :res "
            "  AND window_start <= :now AND window_end > :now "
            "ORDER BY window_start DESC LIMIT 1 FOR UPDATE"
        ),
        {"ws": str(workspace_id), "prov": provider, "res": resource, "now": now},
    ).mappings().first()

    if window is None:
        win_id = ensure_default_quota_window(
            conn,
            workspace_id=workspace_id,
            provider=provider,
            resource=resource,
            hard_limit=configured_hard_limit or Decimal("50.000000"),
        )
        window = conn.execute(
            text(
                "SELECT id, hard_limit, reserved, consumed FROM zo.quota_windows "
                "WHERE workspace_id = :ws AND id = :wid FOR UPDATE"
            ),
            {"ws": str(workspace_id), "wid": str(win_id)},
        ).mappings().one()

    hard_limit = Decimal(str(window["hard_limit"]))
    if configured_hard_limit is not None and configured_hard_limit < hard_limit:
        hard_limit = configured_hard_limit
    reserved = Decimal(str(window["reserved"]))
    consumed = Decimal(str(window["consumed"]))

    if reserved + consumed + amount > hard_limit:
        raise ApiProblem(
            status=429,
            code="BLOCKED_QUOTA",
            title="Free quota exhausted",
            detail=f"Free quota exhausted for provider '{provider}' ({resource}); paid fallback is disabled.",
            retry_after=60,
        )

    conn.execute(
        text(
            "UPDATE zo.quota_windows SET reserved = reserved + :amt, checked_at = now() "
            "WHERE workspace_id = :ws AND id = :wid"
        ),
        {"ws": str(workspace_id), "wid": str(window["id"]), "amt": amount},
    )

    res_row = conn.execute(
        text(
            "INSERT INTO zo.resource_reservations "
            "(workspace_id, window_id, run_id, amount, consumed, status, expires_at, dedupe_key) "
            "VALUES (:ws, :wid, :rid, :amt, 0, 'held', :exp, :dk) "
            "RETURNING id"
        ),
        {
            "ws": str(workspace_id),
            "wid": str(window["id"]),
            "rid": str(run_id) if run_id else None,
            "amt": amount,
            "exp": now + timedelta(seconds=ttl_seconds),
            "dk": dedupe_key,
        },
    ).mappings().one()

    return QuotaReservation(
        reservation_id=res_row["id"],
        window_id=window["id"],
        provider=provider,
        resource=resource,
        amount=amount,
    )


def settle_quota(
    conn: Connection,
    *,
    workspace_id: UUID,
    reservation: QuotaReservation,
    actual_consumed: Decimal,
    run_id: UUID | None = None,
    metric: str = "model_calls",
    unit: str = "count",
    measured: bool = False,
) -> None:
    """Settle a held reservation, releasing unused reserved units and recording an immutable usage_event.

    measured=False explicitly marks synthetic test adapter attribution so it is never conflated
    with real measured provider spend.
    """
    clamped = min(max(actual_consumed, Decimal("0")), reservation.amount)
    res_row = conn.execute(
        text(
            "SELECT status, amount FROM zo.resource_reservations "
            "WHERE workspace_id = :ws AND id = :rid FOR UPDATE"
        ),
        {"ws": str(workspace_id), "rid": str(reservation.reservation_id)},
    ).mappings().first()
    if res_row is None or res_row["status"] != "held":
        return

    held_amt = Decimal(str(res_row["amount"]))
    conn.execute(
        text(
            "UPDATE zo.quota_windows "
            "SET reserved = GREATEST(0, reserved - :held), consumed = consumed + :used, checked_at = now() "
            "WHERE workspace_id = :ws AND id = :wid"
        ),
        {
            "ws": str(workspace_id),
            "wid": str(reservation.window_id),
            "held": held_amt,
            "used": clamped,
        },
    )
    conn.execute(
        text(
            "UPDATE zo.resource_reservations SET status = 'settled', consumed = :used "
            "WHERE workspace_id = :ws AND id = :rid"
        ),
        {"ws": str(workspace_id), "rid": str(reservation.reservation_id), "used": clamped},
    )
    conn.execute(
        text(
            "INSERT INTO zo.usage_events "
            "(workspace_id, run_id, reservation_id, metric, units, unit, measured, occurred_at, source, dedupe_key) "
            "VALUES (:ws, :rid, :resid, :met, :units, :unit, :meas, now(), :src, :dk) "
            "ON CONFLICT (workspace_id, dedupe_key) DO NOTHING"
        ),
        {
            "ws": str(workspace_id),
            "rid": str(run_id) if run_id else None,
            "resid": str(reservation.reservation_id),
            "met": metric,
            "units": clamped,
            "unit": unit,
            "meas": measured,
            "src": f"{'measured' if measured else 'synthetic'}:provider:{reservation.provider}",
            "dk": f"settle:{reservation.reservation_id}",
        },
    )


def release_quota(
    conn: Connection,
    *,
    workspace_id: UUID,
    reservation: QuotaReservation,
) -> None:
    """Release a held reservation back to the quota window on provider failure."""
    res_row = conn.execute(
        text(
            "SELECT status, amount FROM zo.resource_reservations "
            "WHERE workspace_id = :ws AND id = :rid FOR UPDATE"
        ),
        {"ws": str(workspace_id), "rid": str(reservation.reservation_id)},
    ).mappings().first()
    if res_row is None or res_row["status"] != "held":
        return

    held_amt = Decimal(str(res_row["amount"]))
    conn.execute(
        text(
            "UPDATE zo.quota_windows "
            "SET reserved = GREATEST(0, reserved - :held), checked_at = now() "
            "WHERE workspace_id = :ws AND id = :wid"
        ),
        {"ws": str(workspace_id), "wid": str(reservation.window_id), "held": held_amt},
    )
    conn.execute(
        text(
            "UPDATE zo.resource_reservations SET status = 'released' "
            "WHERE workspace_id = :ws AND id = :rid"
        ),
        {"ws": str(workspace_id), "rid": str(reservation.reservation_id)},
    )
