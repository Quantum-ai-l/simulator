import logging

from fastapi import APIRouter, Depends, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import require_role
from ..errors import http_error
from ..models import Role, User
from ..schemas import UserOut, UserPatch
from ..services.quotas import QUOTA_FIELDS, ROLE_DEFAULTS, ensure_quota, usage

log = logging.getLogger("qplatform.audit")
router = APIRouter(prefix="/api/admin", tags=["admin"], dependencies=[Depends(require_role(Role.admin))])


def _user_dict(db: Session, u: User) -> dict:
    q = ensure_quota(db, u)
    return {
        "user": UserOut.model_validate(u),
        "quota": {f: getattr(q, f) for f in QUOTA_FIELDS},
        "usage": usage(db, u.id),
    }


@router.get("/users")
def list_users(db: Session = Depends(get_db)):
    users = db.scalars(select(User).order_by(User.id)).all()
    out = [_user_dict(db, u) for u in users]
    db.commit()
    return out


@router.patch("/users/{user_id}")
def patch_user(user_id: int, body: UserPatch, db: Session = Depends(get_db)):
    """Квоты меняются без перезапуска сервисов (критерий приёмки №11)."""
    u = db.get(User, user_id)
    if u is None:
        raise http_error(status.HTTP_404_NOT_FOUND, "USER_NOT_FOUND", "Пользователь не найден")
    q = ensure_quota(db, u)
    if body.role is not None and Role(body.role) != u.role:
        u.role = Role(body.role)
        for f, v in ROLE_DEFAULTS[u.role].items():
            setattr(q, f, v)
    if body.is_active is not None:
        u.is_active = body.is_active
    if body.quota is not None:
        for f, v in body.quota.model_dump(exclude_none=True).items():
            setattr(q, f, v)
    db.commit()
    return _user_dict(db, u)


# ---------- логины пользователей к приборам SpinQ ----------

@router.get("/spinq-credentials")
def list_spinq_credentials(db: Session = Depends(get_db)):
    """Кто какой логин ввёл для какого прибора. Пароль здесь не отдаём — только по отдельной кнопке."""
    from ..models import SpinqCredential

    rows = db.execute(
        select(SpinqCredential, User.email, User.full_name)
        .join(User, User.id == SpinqCredential.user_id)
        # Сначала те, кто ждёт: их логины админу нужно завести на приборах.
        .order_by(SpinqCredential.activated_at.is_not(None), SpinqCredential.updated_at.desc())
    ).all()
    return [{"id": c.id, "user_id": c.user_id, "email": email, "full_name": name,
             "login": c.login, "updated_at": c.updated_at, "last_used_at": c.last_used_at,
             "activated_at": c.activated_at}
            for c, email, name in rows]


@router.post("/spinq-credentials/{cred_id}/activate")
def activate_spinq_credential(cred_id: int, db: Session = Depends(get_db)):
    """Админ завёл логин на приборах — пользователь может запускать задачи."""
    from ..models import SpinqCredential, utcnow

    c = db.get(SpinqCredential, cred_id)
    if c is None:
        raise http_error(status.HTTP_404_NOT_FOUND, "NOT_FOUND", "Запись не найдена")
    c.activated_at = utcnow()
    db.commit()
    return {"id": c.id, "activated_at": c.activated_at}


@router.get("/spinq-credentials/{cred_id}/password")
def reveal_spinq_password(cred_id: int, admin: User = Depends(require_role(Role.admin)), db: Session = Depends(get_db)):
    from ..models import SpinqCredential
    from ..services.secrets import decrypt

    c = db.get(SpinqCredential, cred_id)
    if c is None:
        raise http_error(status.HTTP_404_NOT_FOUND, "NOT_FOUND", "Запись не найдена")
    pw = decrypt(c.password_enc)
    if pw is None:
        raise http_error(status.HTTP_409_CONFLICT, "CRED_UNREADABLE", "Пароль не расшифровать: сменился ключ шифрования")
    # журнал аудита: кто и чью учётку раскрыл (сам пароль в лог не пишем)
    log.warning("SpinQ-пароль раскрыт: admin_id=%s cred_id=%s", admin.id, c.id)
    return {"password": pw}


@router.get("/analytics")
def analytics(days: int = 30, db: Session = Depends(get_db)):
    """Загрузка платформы за период: по часам недели (время Алматы), по дням, бэкендам, ролям и пользователям."""
    from datetime import timedelta
    from zoneinfo import ZoneInfo

    from ..models import Job, JobStatus, utcnow

    days = max(1, min(365, days))
    tz = ZoneInfo("Asia/Almaty")
    since = utcnow() - timedelta(days=days)
    jobs = db.scalars(select(Job).where(Job.submitted_at >= since, Job.job_type != "digital_twin").limit(50_000)).all()
    users = {u.id: u for u in db.scalars(select(User))}
    heat = [[0] * 24 for _ in range(7)]
    per_day: dict[str, list[int]] = {}
    by_backend: dict[str, dict] = {}
    by_role: dict[str, dict] = {}
    by_user: dict[int, dict] = {}
    for j in jobs:
        loc = j.submitted_at.astimezone(tz)
        heat[loc.weekday()][loc.hour] += 1
        d = per_day.setdefault(loc.date().isoformat(), [0, 0])
        failed = j.status in (JobStatus.failed, JobStatus.timeout, JobStatus.rejected)
        d[0] += 1
        d[1] += failed
        key = j.provider_job_id if j.backend_id.startswith("spinq") and j.provider_job_id else j.backend_id
        b = by_backend.setdefault(key, {"jobs": 0, "failed": 0, "runtime_ms": 0.0})
        b["jobs"] += 1
        b["failed"] += failed
        b["runtime_ms"] += j.runtime_ms or 0
        u = users.get(j.user_id)
        role = u.role.value if u else "unknown"
        r = by_role.setdefault(role, {"jobs": 0, "users": set()})
        r["jobs"] += 1
        r["users"].add(j.user_id)
        x = by_user.setdefault(j.user_id, {"jobs": 0, "runtime_ms": 0.0})
        x["jobs"] += 1
        x["runtime_ms"] += j.runtime_ms or 0
    top = sorted(by_user.items(), key=lambda kv: -kv[1]["jobs"])[:10]
    return {
        "days": days,
        "totals": {
            "users": len(users), "active_users": len(by_user), "jobs": len(jobs),
            "failed": sum(v[1] for v in per_day.values()),
        },
        "heatmap": heat,
        "per_day": [{"day": k, "jobs": v[0], "failed": v[1]} for k, v in sorted(per_day.items())],
        "by_backend": [{"backend_id": k, **v, "runtime_ms": round(v["runtime_ms"], 1)} for k, v in sorted(by_backend.items(), key=lambda kv: -kv[1]["jobs"])],
        "by_role": [{"role": k, "jobs": v["jobs"], "users": len(v["users"])} for k, v in sorted(by_role.items(), key=lambda kv: -kv[1]["jobs"])],
        "top_users": [{"email": users[uid].email if uid in users else "?", "role": users[uid].role.value if uid in users else "", **v,
                       "runtime_ms": round(v["runtime_ms"], 1)} for uid, v in top],
    }
