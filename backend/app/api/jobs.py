from fastapi import APIRouter, Depends, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_user
from ..errors import http_error
from ..models import Job, JobStatus, Role, User
from ..schemas import JobIn
from ..services.jobs import cancel_job, submit_job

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


def _own(db: Session, user: User, job_id: str) -> Job:
    job = db.get(Job, job_id)
    if job is None or (job.user_id != user.id and user.role != Role.admin):
        raise http_error(status.HTTP_404_NOT_FOUND, "JOB_NOT_FOUND", "Задача не найдена")
    return job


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


@router.get("")
def list_jobs(
    status_: JobStatus | None = Query(default=None, alias="status"),
    backend_id: str | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    q = select(Job).where(Job.user_id == user.id)
    if status_ is not None:
        q = q.where(Job.status == status_)
    if backend_id:
        q = q.where(Job.backend_id == backend_id)
    return [job_dict(j) for j in db.scalars(q.order_by(Job.submitted_at.desc()).limit(limit))]


@router.get("/{job_id}")
def get_job(job_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return job_dict(_own(db, user, job_id), detail=True)


@router.post("/{job_id}/cancel")
def cancel(job_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return job_dict(cancel_job(db, _own(db, user, job_id)))
