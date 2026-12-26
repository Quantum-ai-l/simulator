import hmac

from fastapi import Depends, Request, status
from sqlalchemy.orm import Session

from .config import get_settings
from .db import get_db
from .errors import http_error
from .models import ROLE_RANK, Role, User
from .security import decode_token, key_hash

ACCESS_COOKIE = "qp_access"
REFRESH_COOKIE = "qp_refresh"


def _api_key_user(request: Request, db: Session) -> User | None:
    """Authorization: Bearer qp_… — ключ Python SDK (api/extras.py). Хранится только SHA-256."""
    auth = request.headers.get("authorization", "")
    if not auth.startswith("Bearer qp_"):
        return None
    from .models import ApiKey, utcnow

    k = db.query(ApiKey).filter(ApiKey.key_hash == key_hash(auth[7:].strip()), ApiKey.revoked_at.is_(None)).first()
    if k is None:
        raise http_error(status.HTTP_401_UNAUTHORIZED, "BAD_API_KEY", "Неверный или отозванный API-ключ")
    now = utcnow()
    if k.last_used_at is None or (now - k.last_used_at).total_seconds() > 60:
        k.last_used_at = now
        db.commit()
    return db.get(User, k.user_id)


def current_user(request: Request, db: Session = Depends(get_db)) -> User:
    key_user = _api_key_user(request, db)
    if key_user is not None:
        if not key_user.is_active:
            raise http_error(status.HTTP_401_UNAUTHORIZED, "ACCOUNT_DISABLED", "Учётная запись недоступна")
        request.state.via_api_key = True
        return key_user
    token = request.cookies.get(ACCESS_COOKIE)
    payload = decode_token(token, "access") if token else None
    if payload is None:
        raise http_error(status.HTTP_401_UNAUTHORIZED, "UNAUTHORIZED", "Требуется вход")
    user = db.get(User, int(payload["sub"]))
    if user is None or not user.is_active:
        raise http_error(status.HTTP_401_UNAUTHORIZED, "ACCOUNT_DISABLED", "Учётная запись недоступна")
    return user


def no_api_key(request: Request) -> None:
    """Зависимость: эндпоинты управления доступом недоступны запросам, подписанным API-ключом.
    Должна идти после current_user (он выставляет флаг)."""
    if getattr(request.state, "via_api_key", False):
        raise http_error(status.HTTP_403_FORBIDDEN, "API_KEY_FORBIDDEN", "Это действие недоступно с API-ключом")


def require_role(role: Role):
    def dep(request: Request, user: User = Depends(current_user)) -> User:
        if role == Role.admin:
            no_api_key(request)
        if ROLE_RANK[user.role] < ROLE_RANK[role]:
            raise http_error(status.HTTP_403_FORBIDDEN, "FORBIDDEN", "Недостаточно прав")
        return user

    return dep


def agent_auth(request: Request) -> None:
    expected = get_settings().agent_token
    auth = request.headers.get("authorization", "")
    if not expected or not hmac.compare_digest(auth.encode(), f"Bearer {expected}".encode()):
        raise http_error(status.HTTP_401_UNAUTHORIZED, "AGENT_TOKEN", "Неверный токен агента")


def get_owned(db: Session, model, obj_id, user: User, code: str, message: str, owner_attr: str = "owner_id"):
    """Объект по id, если он принадлежит пользователю (админ видит всё); иначе 404 с кодом."""
    obj = db.get(model, obj_id)
    if obj is None or (getattr(obj, owner_attr) != user.id and user.role != Role.admin):
        raise http_error(status.HTTP_404_NOT_FOUND, code, message)
    return obj
