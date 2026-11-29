from datetime import timedelta, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..backends import get_registry
from ..db import get_db
from ..deps import current_user
from ..models import ROLE_RANK, DeviceStatus, Job, JobStatus, Role, User, utcnow

router = APIRouter(prefix="/api/backends", tags=["backends"])

HEARTBEAT_STALE = timedelta(seconds=90)  # агент шлёт статус каждые 30 с


@router.get("")
def list_backends(user: User = Depends(current_user), db: Session = Depends(get_db)):
    queued = dict(
        db.execute(
            select(Job.backend_id, func.count()).where(Job.status == JobStatus.queued).group_by(Job.backend_id)
        ).all()
    )
    devices = {d.backend_id: d for d in db.scalars(select(DeviceStatus))}
    out = []
    for b in get_registry().values():
        if not b.enabled:
            st = "disabled"
        elif b.kind == "local_hw":
            d = devices.get(b.id)
            fresh = d is not None and utcnow() - (d.updated_at if d.updated_at.tzinfo else d.updated_at.replace(tzinfo=timezone.utc)) < HEARTBEAT_STALE
            st = d.status if fresh else "offline"
        else:
            st = "online"
        out.append({
            **b.capabilities(),
            "status": st,
            "queue_length": int(queued.get(b.id, 0)),
            "allowed": b.enabled and ROLE_RANK[user.role] >= ROLE_RANK[Role(b.min_role)],
        })
    return out
