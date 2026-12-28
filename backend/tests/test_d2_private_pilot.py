"""Opt-in D2 check against the configured pilot. Uses only a newly generated test object."""
from __future__ import annotations

import os
from hashlib import sha256
from pathlib import Path
from uuid import uuid4

import httpx
import pytest
from dotenv import dotenv_values
from pydantic import SecretStr
from z_operator.config import Settings
from z_operator.infrastructure.storage import SupabaseArtifactStore


@pytest.mark.skipif(os.getenv("ZO_D2_STORAGE_SMOKE") != "true", reason="opt-in private pilot storage round trip")
def test_private_pilot_storage(test_settings: Settings) -> None:
    default_env = Path(__file__).resolve().parents[1] / ".env.hosted.local"
    values = dotenv_values(Path(os.environ.get("ZO_D2_STORAGE_ENV", str(default_env))), interpolate=False)
    base = "https://xxefcbvepqmnzwqxvlae.supabase.co"
    bucket = "z-operator-artifacts"
    if (values.get("ZO_SUPABASE_PROJECT_URL") or "").rstrip("/") != base or values.get("ZO_SUPABASE_STORAGE_BUCKET") != bucket:
        pytest.fail("Expected the reviewed Supabase pilot and artifact bucket")
    settings = test_settings.model_copy(update={
        "zo_supabase_project_url": base,
        "zo_supabase_storage_bucket": bucket,
        "zo_supabase_publishable_key": values["ZO_SUPABASE_PUBLISHABLE_KEY"],
        "zo_supabase_storage_email": values["ZO_SUPABASE_STORAGE_EMAIL"],
        "zo_supabase_storage_password": SecretStr(values["ZO_SUPABASE_STORAGE_PASSWORD"] or ""),
    })
    writer = SupabaseArtifactStore(settings)
    payload = b"Z-Operator staging verification " + uuid4().bytes
    workspace = uuid4()
    key, size, digest = writer.put_bytes(workspace, payload)
    try:
        assert key.startswith(f"{workspace}/")
        assert (size, digest) == (len(payload), sha256(payload).digest())
        reader = SupabaseArtifactStore(settings)
        assert reader.read_bytes(key) == payload
        with httpx.Client(timeout=10, trust_env=False) as client:
            public = client.get(f"{base}/storage/v1/object/public/{bucket}/{key}")
            assert public.status_code in (400, 401, 403, 404)
            anonymous = client.get(
                f"{base}/storage/v1/object/authenticated/{bucket}/{key}",
                headers={"apikey": settings.zo_supabase_publishable_key},
            )
            assert anonymous.status_code in (400, 401, 403, 404)
    finally:
        writer.delete_object(key)
    assert writer.read_bytes(key) is None
