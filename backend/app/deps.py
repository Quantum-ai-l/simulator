import hmac

from fastapi import Depends, Request, status
from sqlalchemy.orm import Session

from .config import get_settings
from .db import get_db
from .errors import http_error
from .models import ROLE_RANK, Role, User
from .security import decode_token

ACCESS_COOKIE = "qp_access"
REFRESH_COOKIE = "qp_refresh"


def current_user(request: Request, db: Session = Depends(get_db)) -> User:
    token = request.cookies.get(ACCESS_COOKIE)
    payload = decode_token(token, "access") if token else None
    if payload is None:
        raise http_error(status.HTTP_401_UNAUTHORIZED, "UNAUTHORIZED", "Требуется вход")
    user = db.get(User, int(payload["sub"]))
    if user is None or not user.is_active:
        raise http_error(status.HTTP_401_UNAUTHORIZED, "ACCOUNT_DISABLED", "Учётная запись недоступна")
    return user


def require_role(role: Role):
    def dep(user: User = Depends(current_user)) -> User:
        if ROLE_RANK[user.role] < ROLE_RANK[role]:
            raise http_error(status.HTTP_403_FORBIDDEN, "FORBIDDEN", "Недостаточно прав")
        return user

    return dep


def agent_auth(request: Request) -> None:
    expected = get_settings().agent_token
    auth = request.headers.get("authorization", "")
    if not expected or not hmac.compare_digest(auth, f"Bearer {expected}"):
        raise http_error(status.HTTP_401_UNAUTHORIZED, "AGENT_TOKEN", "Неверный токен агента")
