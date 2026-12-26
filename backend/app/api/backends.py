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
    reg = get_registry()

    def hw_status(b) -> str:
        d = devices.get(b.id)
        fresh = d is not None and utcnow() - (d.updated_at if d.updated_at.tzinfo else d.updated_at.replace(tzinfo=timezone.utc)) < HEARTBEAT_STALE
        return d.status if fresh else "offline"

    out = []
    for b in reg.values():
        members = getattr(b, "members", [])
        extra: dict = {}
        qlen = int(queued.get(b.id, 0))
        if not b.enabled:
            st = "disabled"
        elif members:
            # Общий бэкенд SpinQ: свободен, если свободен хоть один прибор.
            sts = [hw_status(reg[m]) for m in members if m in reg]
            st = "online" if "online" in sts else "busy" if {"busy", "calibrating"} & set(sts) else "offline"
            extra = {"members": members, "devices_free": sts.count("online"), "devices_total": len(sts)}
            qlen = sum(int(queued.get(i, 0)) for i in [b.id, *members])
        elif b.kind == "local_hw":
            st = hw_status(b)
            if getattr(b, "pool", None):
                extra = {"pool": b.pool}
        else:
            st = "online"
        out.append({
            **b.capabilities(),
            **extra,
            "status": st,
            "queue_length": qlen,
            "allowed": b.enabled and ROLE_RANK[user.role] >= ROLE_RANK[Role(b.min_role)],
        })
    return out
