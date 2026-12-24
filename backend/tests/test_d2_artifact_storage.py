from hashlib import sha256
from uuid import uuid4

import httpx
import pytest
from pydantic import SecretStr
from z_operator.config import get_settings
from z_operator.infrastructure.storage import ArtifactStorageError, SupabaseArtifactStore


def test_supabase_artifact_round_trip_and_private_access() -> None:
    settings = get_settings().model_copy(update={
        "zo_supabase_project_url": "https://projectref.supabase.co",
        "zo_supabase_publishable_key": "sb_publishable_test",
        "zo_supabase_storage_bucket": "artifacts",
        "zo_supabase_storage_email": "storage@example.test",
        "zo_supabase_storage_password": SecretStr("mock-storage-user"),
    })
    objects: dict[str, bytes] = {}
    auth_calls = 0
    bucket_public = False

    def transport(request: httpx.Request) -> httpx.Response:
        nonlocal auth_calls
        assert request.headers["apikey"] == "sb_publishable_test"
        if request.url.path == "/auth/v1/token":
            auth_calls += 1
            return httpx.Response(200, json={"access_token": "test-token", "expires_in": 3600})
        assert request.headers["Authorization"] == "Bearer test-token"
        if request.url.path == "/storage/v1/bucket/artifacts":
            return httpx.Response(200, json={"public": bucket_public})
        if request.method == "GET":
            prefix = "/storage/v1/object/authenticated/artifacts/"
            assert request.url.path.startswith(prefix)
            body = objects.get(request.url.path.removeprefix(prefix))
            return httpx.Response(200, content=body) if body is not None else httpx.Response(404)
        prefix = "/storage/v1/object/artifacts/"
        assert request.url.path.startswith(prefix)
        key = request.url.path.removeprefix(prefix)
        if request.method == "POST":
            assert request.headers["x-upsert"] == "false"
            objects[key] = request.content
        else:
            assert request.method == "DELETE"
            objects.pop(key, None)
        return httpx.Response(200)

    store = SupabaseArtifactStore(settings, transport=httpx.MockTransport(transport))
    workspace = uuid4()
    content = b"sample private export"
    key, size, digest = store.put_bytes(workspace, content, "xlsx")
    assert key.startswith(f"{workspace}/") and key.endswith(".xlsx")
    assert (size, digest) == (len(content), sha256(content).digest())
    assert store.read_bytes(key) == content
    store.delete_object(key)
    assert store.read_bytes(key) is None
    assert auth_calls == 1

    with pytest.raises(ValueError, match="Invalid artifact"):
        store.read_bytes(f"{workspace}/../outside.bin")

    bucket_public = True
    unverified = SupabaseArtifactStore(settings, transport=httpx.MockTransport(transport))
    with pytest.raises(ArtifactStorageError, match="must be private"):
        unverified.put_bytes(workspace, content)
    assert not objects
