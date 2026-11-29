"""Квоты по ролям (ТЗ §2) и учёт расхода.

Сейчас расход считается запросом к таблице jobs по скользящему окну 24 ч —
для 100 пользователей этого достаточно. Счётчики в Redis (ТЗ §2) — следующий шаг,
если запросы станут заметны в профиле.
"""

from datetime import timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..backends import get_registry
from ..models import ACTIVE_STATUSES, Job, JobStatus, Quota, Role, User, utcnow

UNLIMITED = 10**9

ROLE_DEFAULTS: dict[Role, dict[str, int]] = {
    Role.guest: dict(
        max_qubits=8, max_shots_per_job=1024, max_jobs_per_day=20, max_circuit_depth=200,
        gpu_seconds_per_day=0, remote_shots_per_month=0, max_job_runtime_sec=60, max_concurrent_jobs=1,
        assistant_messages_per_day=20,
    ),
    Role.student: dict(
        max_qubits=24, max_shots_per_job=8192, max_jobs_per_day=200, max_circuit_depth=2000,
        gpu_seconds_per_day=600, remote_shots_per_month=0, max_job_runtime_sec=300, max_concurrent_jobs=3,
        assistant_messages_per_day=100,
    ),
    Role.researcher: dict(
        max_qubits=32, max_shots_per_job=100_000, max_jobs_per_day=1000, max_circuit_depth=20_000,
        gpu_seconds_per_day=UNLIMITED, remote_shots_per_month=100_000, max_job_runtime_sec=1800,
        max_concurrent_jobs=5, assistant_messages_per_day=300,
    ),
    Role.admin: dict(
        max_qubits=64, max_shots_per_job=1_000_000, max_jobs_per_day=UNLIMITED, max_circuit_depth=UNLIMITED,
        gpu_seconds_per_day=UNLIMITED, remote_shots_per_month=UNLIMITED, max_job_runtime_sec=7200,
        max_concurrent_jobs=20, assistant_messages_per_day=UNLIMITED,
    ),
}
ROLE_DEFAULTS[Role.instructor] = dict(ROLE_DEFAULTS[Role.researcher])

QUOTA_FIELDS = tuple(ROLE_DEFAULTS[Role.student])


def default_quota(user: User) -> Quota:
    return Quota(user_id=user.id, **ROLE_DEFAULTS[user.role])


def ensure_quota(db: Session, user: User) -> Quota:
    if user.quota is None:
        user.quota = default_quota(user)
        db.flush()
    return user.quota


def usage(db: Session, user_id: int) -> dict:
    since = utcnow() - timedelta(days=1)
    counted = Job.status.notin_([JobStatus.rejected])
    jobs_24h = db.scalar(
        select(func.count()).select_from(Job).where(Job.user_id == user_id, Job.submitted_at >= since, counted)
    )
    active = db.scalar(
        select(func.count()).select_from(Job).where(Job.user_id == user_id, Job.status.in_(ACTIVE_STATUSES))
    )
    gpu_ids = [b.id for b in get_registry().values() if b.device == "GPU"]
    gpu_ms = db.scalar(
        select(func.coalesce(func.sum(Job.runtime_ms), 0)).where(
            Job.user_id == user_id, Job.submitted_at >= since, Job.backend_id.in_(gpu_ids)
        )
    ) if gpu_ids else 0
    return {"jobs_24h": int(jobs_24h or 0), "active_jobs": int(active or 0), "gpu_seconds_24h": float(gpu_ms or 0) / 1000}
