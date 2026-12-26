"""API для spinq-agent. Агент стоит на ПК в сети прибора и сам ходит сюда
(только исходящие соединения), авторизуясь общим токеном QP_AGENT_TOKEN."""

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import agent_auth
from ..errors import http_error
from ..models import DeviceStatus, Job, JobStatus, utcnow
from ..schemas import AgentClaim, AgentHeartbeat, AgentResult
from ..services.jobs import agent_claim, agent_report

router = APIRouter(prefix="/api/agent", tags=["agent"], dependencies=[Depends(agent_auth)])


@router.post("/heartbeat", status_code=204)
def heartbeat(body: AgentHeartbeat, db: Session = Depends(get_db)):
    d = db.get(DeviceStatus, body.device_id) or DeviceStatus(backend_id=body.device_id)
    d.status, d.details, d.updated_at = body.status, body.details, utcnow()
    db.add(d)
    db.commit()


@router.post("/claim")
def claim(body: AgentClaim, db: Session = Depends(get_db)):
    claimed = agent_claim(db, body.device_id)
    if claimed is None:
        return Response(status_code=204)
    job, qasm2, cred = claimed
    # Прибор пускает по логину и паролю того, кто отправил задачу (вторая авторизация).
    return {"job_id": job.id, "shots": job.shots, "n_qubits": job.n_qubits, "qasm2": qasm2,
            "spinq_user": cred[0] if cred else None, "spinq_password": cred[1] if cred else None}


@router.get("/jobs/{job_id}/status")
def job_status(job_id: str, db: Session = Depends(get_db)):
    """Агент спрашивает во время исполнения: не отменил ли пользователь задачу."""
    job = db.get(Job, job_id)
    if job is None:
        raise http_error(status.HTTP_404_NOT_FOUND, "NOT_FOUND", "Задача не найдена")
    return {"status": job.status.value}


@router.post("/jobs/{job_id}/result")
def result(job_id: str, body: AgentResult, db: Session = Depends(get_db)):
    job = db.get(Job, job_id)
    if job is None or job.status != JobStatus.running:
        raise http_error(status.HTTP_409_CONFLICT, "JOB_NOT_AWAITING", "Задача не ожидает результата")
    job = agent_report(db, job, body.counts, body.error, body.meta)
    return {"status": job.status.value}
