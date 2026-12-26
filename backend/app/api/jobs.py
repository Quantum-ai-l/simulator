import csv
import io
from datetime import datetime

from fastapi import APIRouter, Depends, Query, status
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_user, get_owned
from ..models import Job, JobStatus, User
from ..schemas import JobIn
from ..services.jobs import cancel_job, submit_job
from ..text import csv_safe

router = APIRouter(prefix="/api/jobs", tags=["jobs"])


def job_dict(job: Job, detail: bool = False) -> dict:
    d = {
        "id": job.id,
        "backend_id": job.backend_id,
        "job_type": job.job_type,
        "status": job.status.value,
        "shots": job.shots,
        "n_qubits": job.n_qubits,
        "circuit_id": job.circuit_id,
        "submitted_at": job.submitted_at,
        "started_at": job.started_at,
        "finished_at": job.finished_at,
        "runtime_ms": job.runtime_ms,
        "error_code": job.error_code,
        "error_message": job.error_message,
        "error_params": job.error_params or {},
        # старые записи хранили предупреждения строками — приводим к {code, message, params}
        "warnings": [w if isinstance(w, dict) else {"code": None, "message": w, "params": {}} for w in job.warnings or []],
        "options": job.params_json.get("options", {}),
        "twin_job_id": job.params_json.get("twin_job_id"),
        "twin_of": job.params_json.get("twin_of"),
        # на каком приборе SpinQ считали (агент записывает свой id при взятии задачи)
        "device_id": job.provider_job_id if job.backend_id.startswith("spinq") else None,
        "tags": job.tags or [],
    }
    if detail:
        d["transpile_metrics"] = job.transpile_metrics
        d["transpiled_qasm"] = job.transpiled_qasm
        d["ir"] = job.ir_json
        r = job.result
        d["result"] = (
            {"counts": r.counts, "statevector": r.statevector, "meta": r.meta} if r is not None else None
        )
    return d


@router.post("", status_code=201)
def create_job(body: JobIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    job = submit_job(
        db,
        user,
        ir_data=body.ir,
        backend_id=body.backend_id,
        shots=body.shots,
        options=body.options.model_dump(),
        circuit_id=body.circuit_id,
        idempotency_key=body.idempotency_key,
    )
    return job_dict(job)


def _filtered(db: Session, user: User, status_, backend_id, tag, since, until, limit: int) -> list[Job]:
    q = select(Job).where(Job.user_id == user.id)
    if status_ is not None:
        q = q.where(Job.status == status_)
    if backend_id:
        q = q.where(Job.backend_id == backend_id)
    if since is not None:
        q = q.where(Job.submitted_at >= since)
    if until is not None:
        q = q.where(Job.submitted_at < until)
    q = q.order_by(Job.submitted_at.desc())
    if not tag:
        return list(db.scalars(q.limit(limit)))
    # метки — JSON-список: фильтруем в Python (у лаборатории тысячи задач, не миллионы)
    return [j for j in db.scalars(q.limit(5000)) if tag in (j.tags or [])][:limit]


@router.get("")
def list_jobs(
    status_: JobStatus | None = Query(default=None, alias="status"),
    backend_id: str | None = None,
    tag: str | None = None,
    since: datetime | None = None,
    until: datetime | None = None,
    limit: int = Query(default=50, ge=1, le=500),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    return [job_dict(j) for j in _filtered(db, user, status_, backend_id, tag, since, until, limit)]


@router.get("/tags")
def my_tags(user: User = Depends(current_user), db: Session = Depends(get_db)):
    seen: dict[str, int] = {}
    for tags in db.scalars(select(Job.tags).where(Job.user_id == user.id, Job.tags.is_not(None)).limit(5000)):
        for t in tags or []:
            seen[t] = seen.get(t, 0) + 1
    return [{"tag": t, "count": n} for t, n in sorted(seen.items(), key=lambda x: (-x[1], x[0]))]


@router.get("/export.csv")
def export_csv(
    status_: JobStatus | None = Query(default=None, alias="status"),
    backend_id: str | None = None,
    tag: str | None = None,
    since: datetime | None = None,
    until: datetime | None = None,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["id", "submitted_at", "finished_at", "backend_id", "device_id", "job_type", "status", "n_qubits", "shots",
                "runtime_ms", "tags", "error_code"])
    for j in _filtered(db, user, status_, backend_id, tag, since, until, 5000):
        d = job_dict(j)
        w.writerow([csv_safe(v) for v in (j.id, j.submitted_at.isoformat(), j.finished_at.isoformat() if j.finished_at else "", j.backend_id,
                                          d["device_id"] or "", j.job_type, j.status.value, j.n_qubits, j.shots, j.runtime_ms or "",
                                          ";".join(j.tags or []), j.error_code or "")])
    return Response("﻿" + buf.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": 'attachment; filename="qplatform-jobs.csv"'})


class TagsIn(BaseModel):
    tags: list[str] = Field(default_factory=list, max_length=10)


@router.patch("/{job_id}")
def set_tags(job_id: str, body: TagsIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    job = get_owned(db, Job, job_id, user, "JOB_NOT_FOUND", "Задача не найдена", "user_id")
    clean: list[str] = []
    for t in body.tags:
        t = " ".join(str(t).split())[:32]
        if t and t not in clean:
            clean.append(t)
    job.tags = clean or None
    db.commit()
    return job_dict(job)


@router.get("/{job_id}")
def get_job(job_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return job_dict(get_owned(db, Job, job_id, user, "JOB_NOT_FOUND", "Задача не найдена", "user_id"), detail=True)


@router.post("/{job_id}/cancel")
def cancel(job_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return job_dict(cancel_job(db, get_owned(db, Job, job_id, user, "JOB_NOT_FOUND", "Задача не найдена", "user_id")))
