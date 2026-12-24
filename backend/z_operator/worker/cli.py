"""Standalone operational PostgreSQL worker process with bounded polling and graceful shutdown."""
from __future__ import annotations

import argparse
import logging
import signal
import sys
import threading
import time
from types import FrameType

from z_operator.config import get_settings
from z_operator.infrastructure.db import DatabaseRegistry
from z_operator.worker.engine import WorkerEngine

logger = logging.getLogger("z_operator.worker")


def run_worker_loop(
    *,
    poll_interval: float = 0.25,
    lease_seconds: int = 45,
    reclaim_interval: float = 10.0,
    schedule_poll_interval: float = 0.5,
    max_jobs: int = 0,
) -> int:
    """Run bounded PostgreSQL worker loop until SIGINT/SIGTERM or max_jobs reached."""
    settings = get_settings()
    db = DatabaseRegistry(settings)
    engine = WorkerEngine(db)
    stop_event = threading.Event()

    def _handle_signal(signum: int, _frame: FrameType | None) -> None:
        logger.info("Received signal %s; finishing current job and shutting down cleanly.", signum)
        stop_event.set()

    signal.signal(signal.SIGINT, _handle_signal)
    signal.signal(signal.SIGTERM, _handle_signal)

    logger.info(
        "Z-Operator worker started (worker_id=%s, poll=%.2fs, lease=%ds).",
        engine.worker_id,
        poll_interval,
        lease_seconds,
    )

    processed = 0
    last_reclaim = 0.0
    last_schedule_poll = 0.0
    try:
        while not stop_event.is_set():
            now = time.monotonic()
            if now - last_reclaim >= reclaim_interval:
                reclaimed = engine.reclaim_expired()
                if reclaimed > 0:
                    logger.info("Reclaimed %d expired job lease(s).", reclaimed)
                last_reclaim = now

            if now - last_schedule_poll >= schedule_poll_interval:
                dispatched = engine.poll_due_schedules_and_goals()
                if dispatched > 0:
                    logger.info("Dispatched %d due schedule/goal item(s).", dispatched)
                last_schedule_poll = now

            job_id = engine.process_one(lease_seconds=lease_seconds)
            if job_id is not None:
                processed += 1
                logger.info("Processed job %s (total=%d).", job_id, processed)
                if max_jobs > 0 and processed >= max_jobs:
                    break
                continue

            stop_event.wait(timeout=poll_interval)
    finally:
        db.dispose()
        logger.info("Z-Operator worker stopped cleanly (processed=%d).", processed)
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Z-Operator durable PostgreSQL job worker")
    parser.add_argument("--poll-interval", type=float, default=0.25, help="Idle poll interval in seconds")
    parser.add_argument("--lease-seconds", type=int, default=45, help="Job lease duration in seconds")
    parser.add_argument("--reclaim-interval", type=float, default=10.0, help="Expired lease reclaim interval in seconds")
    parser.add_argument("--schedule-poll-interval", type=float, default=0.5, help="Due schedule & goal poll interval in seconds")
    parser.add_argument("--max-jobs", type=int, default=0, help="Stop after N jobs (0 = run until signal)")
    args = parser.parse_args(argv)

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
    )
    return run_worker_loop(
        poll_interval=max(0.05, args.poll_interval),
        lease_seconds=max(5, args.lease_seconds),
        reclaim_interval=max(1.0, args.reclaim_interval),
        schedule_poll_interval=max(0.1, args.schedule_poll_interval),
        max_jobs=max(0, args.max_jobs),
    )


if __name__ == "__main__":
    sys.exit(main())
