from datetime import timedelta

from fastapi import APIRouter, Depends, Request, Response, status
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import get_db
from ..errors import http_error
from ..deps import ACCESS_COOKIE, REFRESH_COOKIE, current_user
from ..models import RefreshToken, Role, User, utcnow
from ..schemas import LoginIn, RegisterIn, UserOut
from ..security import create_token, decode_token, hash_password, verify_password
from ..services.quotas import QUOTA_FIELDS, ensure_quota, usage

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _issue(response: Response, db: Session, user: User) -> None:
    s = get_settings()
    access, _, _ = create_token(user.id, "access")
    refresh, jti, exp = create_token(user.id, "refresh")
    db.add(RefreshToken(jti=jti, user_id=user.id, expires_at=exp))
    db.commit()
    common = {"httponly": True, "secure": s.cookie_secure, "samesite": "strict"}
    response.set_cookie(ACCESS_COOKIE, access, max_age=s.access_token_minutes * 60, path="/api", **common)
    response.set_cookie(REFRESH_COOKIE, refresh, max_age=s.refresh_token_days * 86400, path="/api/auth", **common)


def _clear(response: Response) -> None:
    response.delete_cookie(ACCESS_COOKIE, path="/api")
    response.delete_cookie(REFRESH_COOKIE, path="/api/auth")


@router.post("/register", response_model=UserOut, status_code=201)
def register(body: RegisterIn, response: Response, db: Session = Depends(get_db)):
    if not get_settings().allow_registration:
        raise http_error(status.HTTP_403_FORBIDDEN, "REGISTRATION_CLOSED", "Регистрация закрыта — обратитесь к администратору")
    email = body.email.lower()
    if db.scalar(select(User).where(User.email == email)):
        raise http_error(status.HTTP_409_CONFLICT, "EMAIL_TAKEN", "Пользователь с таким email уже есть")
    user = User(email=email, password_hash=hash_password(body.password), full_name=body.full_name, role=Role.student)
    db.add(user)
    db.flush()
    ensure_quota(db, user)
    db.commit()
    _issue(response, db, user)
    return user


@router.post("/login", response_model=UserOut)
def login(body: LoginIn, response: Response, db: Session = Depends(get_db)):
    s = get_settings()
    user = db.scalar(select(User).where(User.email == body.email.lower()))
    now = utcnow()
    if user is not None and user.locked_until is not None and user.locked_until > now:
        # пока учётная запись закрыта, пароль даже не проверяется — подбор не продвигается
        minutes = max(1, round((user.locked_until - now).total_seconds() / 60))
        raise http_error(status.HTTP_429_TOO_MANY_REQUESTS, "LOGIN_LOCKED",
                         f"Слишком много неверных паролей. Вход в учётную запись закрыт на {minutes} мин", minutes=minutes)
    if user is None or not user.is_active or not verify_password(user.password_hash, body.password):
        if user is not None:
            user.failed_logins += 1
            if user.failed_logins >= s.login_max_failures:
                user.failed_logins = 0
                user.locked_until = now + timedelta(minutes=s.login_lock_minutes)
            db.commit()
        raise http_error(status.HTTP_401_UNAUTHORIZED, "BAD_CREDENTIALS", "Неверный email или пароль")
    user.failed_logins = 0
    user.locked_until = None
    user.last_login_at = now
    db.commit()
    _issue(response, db, user)
    return user


@router.post("/refresh", response_model=UserOut)
def refresh(request: Request, response: Response, db: Session = Depends(get_db)):
    token = request.cookies.get(REFRESH_COOKIE)
    payload = decode_token(token, "refresh") if token else None
    if payload is None:
        raise http_error(status.HTTP_401_UNAUTHORIZED, "SESSION_EXPIRED", "Сессия истекла")
    record = db.get(RefreshToken, payload["jti"])
    user = db.get(User, int(payload["sub"]))
    if record is None or user is None or not user.is_active:
        raise http_error(status.HTTP_401_UNAUTHORIZED, "SESSION_EXPIRED", "Сессия истекла")
    if record.revoked_at is not None:
        # Повторное использование уже ротированного токена — признак кражи: отзываем все сессии.
        db.execute(update(RefreshToken).where(RefreshToken.user_id == user.id).values(revoked_at=utcnow()))
        db.commit()
        _clear(response)
        raise http_error(status.HTTP_401_UNAUTHORIZED, "SESSION_REVOKED", "Сессия отозвана")
    record.revoked_at = utcnow()
    db.commit()
    _issue(response, db, user)
    return user


@router.post("/logout", status_code=204)
def logout(request: Request, response: Response, db: Session = Depends(get_db)):
    token = request.cookies.get(REFRESH_COOKIE)
    payload = decode_token(token, "refresh") if token else None
    if payload and (record := db.get(RefreshToken, payload["jti"])):
        record.revoked_at = utcnow()
        db.commit()
    _clear(response)


@router.get("/me")
def me(user: User = Depends(current_user), db: Session = Depends(get_db)):
    quota = ensure_quota(db, user)
    db.commit()
    return {
        "user": UserOut.model_validate(user),
        "quota": {f: getattr(quota, f) for f in QUOTA_FIELDS},
        "usage": usage(db, user.id),
    }
