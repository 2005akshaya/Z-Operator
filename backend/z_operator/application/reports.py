"""Report binary generators (XLSX, CSV, PDF, JSON) with formula-injection neutralization and provenance."""
from __future__ import annotations

import csv
import io
import json
from typing import Any

from openpyxl import Workbook

_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def sanitize_spreadsheet_cell(value: Any) -> Any:
    """Neutralize CSV/Excel formula injection (OWASP / Document 04 §4)."""
    if isinstance(value, str) and value and value[0] in _FORMULA_PREFIXES:
        return f"'{value}"
    return value


def _build_minimal_pdf(lines: list[str]) -> bytes:
    """Generate a valid, dependency-free PDF 1.4 document with Helvetica text lines."""
    def _esc(s: str) -> str:
        ascii_safe = s.encode("latin-1", "replace").decode("latin-1")
        return ascii_safe.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")

    content_ops = ["BT", "/F1 10 Tf", "50 760 Td", "14 TL"]
    for idx, line in enumerate(lines[:48]):
        prefix = "" if idx == 0 else "T* "
        content_ops.append(f"{prefix}({_esc(line[:105])}) Tj")
    content_ops.append("ET")
    stream_bytes = ("\n".join(content_ops) + "\n").encode("latin-1")

    objs: list[bytes] = [
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        (
            b"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            b"/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n"
        ),
        b"4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
        (
            f"5 0 obj\n<< /Length {len(stream_bytes)} >>\nstream\n".encode("ascii")
            + stream_bytes
            + b"endstream\nendobj\n"
        ),
    ]

    buf = io.BytesIO()
    buf.write(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets: list[int] = [0]
    for obj in objs:
        offsets.append(buf.tell())
        buf.write(obj)
    xref_pos = buf.tell()
    buf.write(f"xref\n0 {len(objs) + 1}\n".encode("ascii"))
    buf.write(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        buf.write(f"{off:010d} 00000 n \n".encode("ascii"))
    buf.write(
        f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("ascii")
    )
    return buf.getvalue()


def generate_report_bytes(
    *,
    fmt: str,
    title: str,
    fields: list[dict[str, Any]],
    rows: list[dict[str, Any]],
    coverage: dict[str, Any],
    verification: str,
    include_verification_summary: bool = True,
) -> tuple[bytes, str, str]:
    """Return (binary_bytes, media_type, file_extension)."""
    field_keys = [str(f["key"]) for f in fields] if fields else []
    if not field_keys and rows:
        field_keys = sorted({k for r in rows for k in (r.get("values") or {}).keys()})

    if fmt == "json":
        payload: dict[str, Any] = {
            "title": title,
            "fields": fields,
            "include_verification_summary": include_verification_summary,
            "rows": [
                {
                    "source_key": r["source_key"],
                    "values": {k: (r.get("values") or {}).get(k) for k in field_keys}
                    if field_keys
                    else r["values"],
                    **(
                        {
                            "missing_fields": r["missing_fields"],
                            "verification": r["verification"],
                        }
                        if include_verification_summary
                        else {}
                    ),
                    "source_ref": r["source_ref"],
                }
                for r in rows
            ],
        }
        if include_verification_summary:
            payload["verification"] = verification
            payload["coverage"] = coverage
        return (
            json.dumps(payload, indent=2, default=str).encode("utf-8"),
            "application/json",
            "json",
        )

    if fmt == "csv":
        sio = io.StringIO()
        writer = csv.writer(sio)
        headers = (
            ["source_key", *field_keys, "verification", "missing_fields", "source_origin"]
            if include_verification_summary
            else ["source_key", *field_keys, "source_origin"]
        )
        writer.writerow(headers)
        for r in rows:
            vals = r.get("values") or {}
            src = r.get("source_ref") or {}
            row_out = [
                sanitize_spreadsheet_cell(r.get("source_key", "")),
                *[sanitize_spreadsheet_cell(vals.get(k, "")) for k in field_keys],
                *(
                    [
                        sanitize_spreadsheet_cell(r.get("verification", "unknown")),
                        sanitize_spreadsheet_cell(",".join(r.get("missing_fields") or [])),
                    ]
                    if include_verification_summary
                    else []
                ),
                sanitize_spreadsheet_cell(src.get("origin", "")),
            ]
            writer.writerow(row_out)
        return (
            sio.getvalue().encode("utf-8"),
            "text/csv; charset=utf-8",
            "csv",
        )

    if fmt == "xlsx":
        wb = Workbook()
        ws = wb.active
        assert ws is not None
        ws.title = "Extracted Data"
        headers = (
            ["source_key", *field_keys, "verification", "missing_fields", "source_origin"]
            if include_verification_summary
            else ["source_key", *field_keys, "source_origin"]
        )
        ws.append(headers)
        for r in rows:
            vals = r.get("values") or {}
            src = r.get("source_ref") or {}
            ws.append([
                sanitize_spreadsheet_cell(r.get("source_key", "")),
                *[sanitize_spreadsheet_cell(vals.get(k, "")) for k in field_keys],
                *(
                    [
                        sanitize_spreadsheet_cell(r.get("verification", "unknown")),
                        sanitize_spreadsheet_cell(",".join(r.get("missing_fields") or [])),
                    ]
                    if include_verification_summary
                    else []
                ),
                sanitize_spreadsheet_cell(src.get("origin", "")),
            ])
        if include_verification_summary:
            ws_cov = wb.create_sheet(title="Coverage & Provenance")
            ws_cov.append(["Metric", "Value"])
            ws_cov.append(["Title", sanitize_spreadsheet_cell(title)])
            ws_cov.append(["Verification", verification])
            for k, v in coverage.items():
                ws_cov.append([str(k), sanitize_spreadsheet_cell(json.dumps(v) if isinstance(v, list) else v)])
        bio = io.BytesIO()
        wb.save(bio)
        return (
            bio.getvalue(),
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "xlsx",
        )

    if fmt == "pdf":
        header_cols = ["source_key", *field_keys[:4], *(["verification"] if include_verification_summary else [])]
        lines = [f"Z-Operator Report: {title}"]
        if include_verification_summary:
            lines.extend([
                f"Verification: {verification} | Observed: {coverage.get('observed_count', 0)} | "
                f"Verified: {coverage.get('verified_count', 0)} | Unknown: {coverage.get('unknown_count', 0)}",
                f"Limitations: {', '.join(coverage.get('limitations') or ['None'])}",
            ])
        lines.extend([
            "-" * 90,
            " | ".join(header_cols),
            "-" * 90,
        ])
        for r in rows:
            vals = r.get("values") or {}
            cells = [str(r.get("source_key", ""))]
            for k in field_keys[:4]:
                cells.append(str(vals.get(k, "")))
            if include_verification_summary:
                cells.append(str(r.get("verification", "unknown")))
            lines.append(" | ".join(cells))
        return _build_minimal_pdf(lines), "application/pdf", "pdf"

    raise ValueError(f"Unsupported report format: {fmt}")
