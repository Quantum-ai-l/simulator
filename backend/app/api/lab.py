"""Паспорт прибора (ежедневная калибровка) и бронь приборов на занятия."""

from __future__ import annotations

import csv
import io
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Query, status
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..backends.registry import get_backend
from ..db import get_db
from ..deps import current_user, require_role
from ..errors import http_error
from ..text import csv_safe, safe_name
from ..models import CalibrationRun, DeviceStatus, Reservation, Role, User, utcnow
from ..services import lab

router = APIRouter(tags=["lab"])


def _run(r: CalibrationRun) -> dict:
    return {"id": r.id, "slot": r.slot, "status": r.status, "fidelity": r.fidelity, "tvd": r.tvd, "counts": r.counts,
            "error": r.error, "job_id": r.job_id, "created_at": r.created_at, "finished_at": r.finished_at}


def _runs(db: Session, backend_id: str, days: int) -> list[CalibrationRun]:
    since = utcnow() - timedelta(days=days)
    runs = list(db.scalars(select(CalibrationRun).where(CalibrationRun.backend_id == backend_id, CalibrationRun.created_at >= since)
                           .order_by(CalibrationRun.created_at)))
    for r in runs:
        lab.refresh(db, r)
    return runs


@router.get("/api/backends/{backend_id}/calibration")
def calibration(backend_id: str, days: int = Query(default=30, ge=1, le=365), user: User = Depends(current_user), db: Session = Depends(get_db)):
    if get_backend(backend_id) is None:
        raise http_error(status.HTTP_404_NOT_FOUND, "BACKEND_UNKNOWN", "Бэкенд не найден")
    runs = _runs(db, backend_id, days)
    done = [r for r in runs if r.status == "COMPLETED" and r.fidelity is not None]
    week = [r.fidelity for r in done if r.created_at >= utcnow() - timedelta(days=7)]
    st = db.get(DeviceStatus, backend_id)
    last = done[-1] if done else None
    return {
        "backend_id": backend_id,
        "calibrated": backend_id in lab.calibrated_backends(),
        "threshold": lab.FIDELITY_WARN,
        "last": _run(last) if last else None,
        "mean_7d": round(sum(week) / len(week), 5) if week else None,
        "warning": bool(last and last.fidelity < lab.FIDELITY_WARN),
        "properties": (st.details or {}).get("properties") if st else None,  # T1, T2, точность гейтов — если агент их публикует
        "status_updated_at": st.updated_at if st else None,
        "runs": [_run(r) for r in runs],
    }


@router.get("/api/backends/{backend_id}/calibration.csv")
def calibration_csv(backend_id: str, days: int = Query(default=90, ge=1, le=365), user: User = Depends(current_user), db: Session = Depends(get_db)):
    if get_backend(backend_id) is None:
        raise http_error(status.HTTP_404_NOT_FOUND, "BACKEND_UNKNOWN", "Бэкенд не найден")
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["slot", "status", "fidelity", "tvd", "p00", "p01", "p10", "p11", "job_id", "finished_at", "error"])
    for r in _runs(db, backend_id, days):
        tot = sum((r.counts or {}).values()) or 1
        p = {k: round((r.counts or {}).get(k, 0) / tot, 5) for k in ("00", "01", "10", "11")}
        w.writerow([csv_safe(v) for v in (r.slot, r.status, r.fidelity, r.tvd, p["00"], p["01"], p["10"], p["11"], r.job_id,
                                          r.finished_at.isoformat() if r.finished_at else "", r.error or "")])
    return Response(buf.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="calibration-{safe_name(backend_id)}.csv"'})


@router.post("/api/backends/{backend_id}/calibration", status_code=201)
def calibrate_now(backend_id: str, user: User = Depends(require_role(Role.admin)), db: Session = Depends(get_db)):
    if backend_id not in lab.calibrated_backends():
        raise http_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "NOT_CALIBRATED", "Этот бэкенд не калибруется.")
    run = lab.start_run(db, backend_id, utcnow().strftime("%Y-%m-%dT%H:%M:%S"), user)
    if run is None:
        raise http_error(status.HTTP_409_CONFLICT, "CALIBRATION_EXISTS", "Проверка уже запущена.")
    return _run(run)


# ---------- бронь ----------

class ReservationIn(BaseModel):
    backend_id: str = Field(max_length=64)
    title: str = Field(default="", max_length=255)
    starts_at: datetime
    ends_at: datetime


def _res(db: Session, r: Reservation, me: User) -> dict:
    owner = db.get(User, r.user_id)
    return {"id": r.id, "backend_id": r.backend_id, "title": r.title, "starts_at": r.starts_at, "ends_at": r.ends_at,
            "owner": (owner.full_name or (owner.email if me.role == Role.admin else "—")) if owner else "", "mine": r.user_id == me.id,
            "allowed": r.user_id == me.id}


@router.get("/api/reservations")
def list_reservations(start: datetime | None = None, end: datetime | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    start = start or utcnow() - timedelta(days=1)
    end = end or start + timedelta(days=14)
    q = select(Reservation).where(Reservation.ends_at > start, Reservation.starts_at < end).order_by(Reservation.starts_at)
    return [_res(db, r, user) for r in db.scalars(q)]


@router.get("/api/reservations/active")
def my_active(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Действующие сейчас брони пользователя — для плашки в шапке."""
    now = utcnow()
    rs = db.scalars(select(Reservation).where(Reservation.user_id == user.id, Reservation.starts_at <= now, Reservation.ends_at > now))
    return [_res(db, r, user) for r in rs]


@router.post("/api/reservations", status_code=201)
def create_reservation(body: ReservationIn, user: User = Depends(require_role(Role.researcher)), db: Session = Depends(get_db)):
    from ..services.jobs import POOL_ID

    b = get_backend(body.backend_id)
    if b is None or (b.queue != "spinq" and body.backend_id != POOL_ID):
        raise http_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "RESERVATION_BAD_DEVICE", "Бронировать можно только приборы SpinQ.")
    s, e = body.starts_at.astimezone(timezone.utc), body.ends_at.astimezone(timezone.utc)
    if e <= s or e - s > lab.MAX_RESERVATION:
        raise http_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "RESERVATION_BAD_TIME", "Бронь — от 15 минут до 4 часов.", hours=4)
    if e - s < timedelta(minutes=15) or e < utcnow():
        raise http_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "RESERVATION_BAD_TIME", "Бронь — от 15 минут до 4 часов.", hours=4)
    clash = lab.overlaps(db, body.backend_id, s, e)
    if clash is not None:
        raise http_error(status.HTTP_409_CONFLICT, "RESERVATION_OVERLAP", f"Пересекается с бронью «{clash.title}».", title=clash.title)
    r = Reservation(backend_id=body.backend_id, user_id=user.id, title=body.title.strip(), starts_at=s, ends_at=e)
    db.add(r)
    db.commit()
    return _res(db, r, user)


@router.delete("/api/reservations/{res_id}", status_code=204)
def delete_reservation(res_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    r = db.get(Reservation, res_id)
    if r is None or (r.user_id != user.id and user.role != Role.admin):
        raise http_error(status.HTTP_404_NOT_FOUND, "RESERVATION_NOT_FOUND", "Бронь не найдена")
    db.delete(r)
    db.commit()
