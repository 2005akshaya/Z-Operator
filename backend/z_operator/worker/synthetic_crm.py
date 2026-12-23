"""Clearly labelled Synthetic CRM Read-Only Execution Adapter (B2 — zero external writes).

Used strictly during B2 before the Phase 7 Playwright/MV3 runner phases are approved.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

ADAPTER_ID = "synthetic_crm_readonly_v1"
SYNTHETIC_LIMITATION = (
    "Executed via deterministic read-only synthetic CRM fixture adapter "
    "(synthetic_crm_readonly_v1); no live external website was contacted."
)


@dataclass(frozen=True)
class SyntheticRecord:
    item_key: str
    values: dict[str, str | int | float | bool | None]
    missing_fields: list[str]
    verification: str  # "pass" | "fail" | "unknown"
    page_ref: str
    locator_hint: str


def extract_synthetic_crm_records(
    *,
    origin: str,
    goal: str,
    output_spec: dict[str, Any],
    max_items: int,
) -> tuple[list[SyntheticRecord], int | None, list[str]]:
    """Return deterministic synthetic CRM enquiries matching output_spec filters.

    Supports partial/unknown outcomes when filters.mode == 'partial' or goal mentions 'partial'.
    Also includes a formula-like string in one field when filters.mode == 'formula_test' to test
    spreadsheet formula-injection sanitization end-to-end.
    """
    filters = output_spec.get("filters") or {}
    mode = str(filters.get("mode", "")).lower()
    is_partial = mode == "partial" or "partial" in goal.lower()
    is_formula = mode == "formula_test"

    base_records: list[dict[str, Any]] = [
        {
            "item_key": "ENQ-1001",
            "enquiry_id": "ENQ-1001",
            "customer": "=SUM(A1:A2)" if is_formula else "Arun Traders",
            "status": "pending",
            "amount": 12500,
            "missing": [],
            "verification": "pass",
            "page_ref": "/enquiries?page=1",
            "locator_hint": "table.enquiries tr[data-id='ENQ-1001']",
        },
        {
            "item_key": "ENQ-1002",
            "enquiry_id": "ENQ-1002",
            "customer": "Meena Logistics",
            "status": "pending",
            "amount": 8400,
            "missing": [],
            "verification": "pass",
            "page_ref": "/enquiries?page=1",
            "locator_hint": "table.enquiries tr[data-id='ENQ-1002']",
        },
        {
            "item_key": "ENQ-1003",
            "enquiry_id": "ENQ-1003",
            "customer": "Kaveri Components",
            "status": "pending",
            "amount": None if is_partial else 19250,
            "missing": ["amount"] if is_partial else [],
            "verification": "unknown" if is_partial else "pass",
            "page_ref": "/enquiries?page=2",
            "locator_hint": "table.enquiries tr[data-id='ENQ-1003']",
        },
    ]

    status_filter = filters.get("status")
    filtered = [
        r for r in base_records
        if not status_filter or r["status"] == status_filter
    ][:max_items]

    fields = output_spec.get("fields") or []
    requested_keys = [str(f["key"]) for f in fields] if fields else ["enquiry_id", "customer", "status", "amount"]

    records: list[SyntheticRecord] = []
    for raw in filtered:
        vals: dict[str, str | int | float | bool | None] = {}
        missing = list(raw["missing"])
        for k in requested_keys:
            if k in raw:
                vals[k] = raw[k]
                if raw[k] is None and k not in missing:
                    missing.append(k)
            else:
                vals[k] = None
                if k not in missing:
                    missing.append(k)
        verif = "unknown" if missing else str(raw["verification"])
        records.append(
            SyntheticRecord(
                item_key=str(raw["item_key"]),
                values=vals,
                missing_fields=sorted(set(missing)),
                verification=verif,
                page_ref=str(raw["page_ref"]),
                locator_hint=str(raw["locator_hint"]),
            )
        )

    limitations = [SYNTHETIC_LIMITATION]
    if is_partial:
        limitations.append("One synthetic record had missing 'amount' field; marked unknown without fabrication.")
    return records, len(filtered), limitations


def build_source_ref(origin: str, rec: SyntheticRecord) -> dict[str, Any]:
    return {
        "origin": origin,
        "page_ref": rec.page_ref,
        "record_key": rec.item_key,
        "locator_hint": rec.locator_hint,
        "observed_at": datetime.now(UTC).isoformat(),
    }
