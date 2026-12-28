"""Supervised embedded PostgreSQL worker for single-container hosted web deployments."""
from __future__ import annotations

import logging
import threading
import time

from z_operator.config import Settings
from z_operator.infrastructure.db import DatabaseRegistry
from z_operator.infrastructure.storage import ArtifactStore, LocalArtifactStore, SupabaseArtifactStore
from z_operator.worker.engine import WorkerEngine

logger = logging.getLogger("z_operator.worker.supervisor")


def _build_store_for_settings(settings: Settings) -> ArtifactStore:
    if settings.zo_artifact_backend == "supabase":
        return SupabaseArtifactStore(settings)
    return LocalArtifactStore()


class EmbeddedWorkerSupervisor:
    """Runs WorkerEngine in a supervised background thread during FastAPI lifespan."""

    def __init__(self, settings: Settings, *, db: DatabaseRegistry | None = None) -> None:
        self._settings = settings
        self._owns_db = db is None
        self._db = db or DatabaseRegistry(settings)
        self._store = _build_store_for_settings(settings)
        self._engine = WorkerEngine(
            self._db,
            artifact_store=self._store,
            allow_synthetic_adapters=settings.zo_allow_synthetic_adapters,
        )
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None
        self._last_heartbeat = 0.0
        self._processed_jobs = 0
        self._last_error: str | None = None

    @property
    def worker_id(self) -> str:
        return str(self._engine.worker_id)

    @property
    def processed_jobs(self) -> int:
        return self._processed_jobs

    def is_healthy(self) -> bool:
        if self._thread is None or not self._thread.is_alive() or self._stop_event.is_set():
            return False
        if not self._last_heartbeat or self._last_error is not None:
            return False
        max_lag = max(30.0, self._settings.zo_worker_lease_seconds * 2.0)
        return (time.monotonic() - self._last_heartbeat) <= max_lag

    def start(self) -> None:
        if self._thread is not None and self._thread.is_alive():
            return
        self._stop_event.clear()
        self._last_heartbeat = 0.0
        self._thread = threading.Thread(
            target=self._run_loop,
            name=f"zo-embedded-worker-{str(self._engine.worker_id)[:8]}",
            daemon=True,
        )
        self._thread.start()
        logger.info("Embedded PostgreSQL worker started (worker_id=%s).", self._engine.worker_id)

    def stop(self, *, timeout: float = 10.0) -> None:
        self._stop_event.set()
        if self._thread is not None and self._thread.is_alive():
            self._thread.join(timeout=timeout)
        if self._owns_db:
            self._db.dispose()
        logger.info(
            "Embedded PostgreSQL worker stopped (worker_id=%s, processed=%d).",
            self._engine.worker_id,
            self._processed_jobs,
        )

    def _run_loop(self) -> None:
        poll_s = self._settings.zo_worker_poll_interval
        sched_s = self._settings.zo_worker_schedule_poll_interval
        reclaim_s = self._settings.zo_worker_reclaim_interval
        lease_s = self._settings.zo_worker_lease_seconds

        last_reclaim = 0.0
        last_sched = 0.0
        while not self._stop_event.is_set():
            now = time.monotonic()
            try:
                if now - last_reclaim >= reclaim_s:
                    self._engine.reclaim_expired()
                    last_reclaim = now
                if now - last_sched >= sched_s:
                    self._engine.poll_due_schedules_and_goals()
                    last_sched = now
                job_id = self._engine.process_one(lease_seconds=lease_s)
                # Only a successful queue iteration establishes worker readiness.
                self._last_heartbeat = time.monotonic()
                self._last_error = None
                if job_id is not None:
                    self._processed_jobs += 1
                    continue
            except Exception as exc:  # noqa: BLE001 — isolate transient DB/network errors from Uvicorn process
                self._last_error = type(exc).__name__
                logger.warning("Embedded worker iteration error (%s); retrying after backoff.", type(exc).__name__)
                self._stop_event.wait(timeout=min(5.0, max(1.0, poll_s * 2.0)))
                continue

            self._stop_event.wait(timeout=poll_s)
