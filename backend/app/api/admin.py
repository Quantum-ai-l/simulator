from fastapi import APIRouter, Depends, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import require_role
from ..errors import http_error
from ..models import Role, User
from ..schemas import UserOut, UserPatch
from ..services.quotas import QUOTA_FIELDS, ROLE_DEFAULTS, ensure_quota, usage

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
