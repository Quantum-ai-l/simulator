"""Логин и пароль пользователя к приборам SpinQ (вторая авторизация, кроме входа в платформу).

Один логин подходит ко всем 7 приборам. Новый или изменённый логин админ должен завести
на приборах и отметить это в «Админ» — до этого задачи на прибор не принимаются.
Пароль хранится зашифрованным; расшифровывается только для агента прибора и для админа."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import SpinqCredential, utcnow
from .secrets import decrypt, encrypt

SHARED = "spinq"  # backend_id записи: логин общий для всех приборов


def get_cred(db: Session, user_id: int) -> SpinqCredential | None:
    return db.scalar(select(SpinqCredential).where(SpinqCredential.user_id == user_id))


def save_cred(db: Session, user_id: int, login: str, password: str) -> SpinqCredential:
    cred = get_cred(db, user_id)
    if cred is None:
        cred = SpinqCredential(user_id=user_id, backend_id=SHARED)
        db.add(cred)
    elif cred.login == login and decrypt(cred.password_enc) == password:
        return cred  # ничего не поменялось — подтверждение админа не сбрасываем
    cred.login, cred.password_enc, cred.updated_at = login, encrypt(password), utcnow()
    cred.activated_at = None  # новый логин или пароль админ должен заново завести на приборах
    db.commit()
    return cred


def use_cred(db: Session, user_id: int) -> tuple[str, str] | None:
    """Логин и пароль для агента. Отмечает время использования."""
    cred = get_cred(db, user_id)
    if cred is None or cred.activated_at is None:
        return None
    password = decrypt(cred.password_enc)
    if password is None:
        return None
    cred.last_used_at = utcnow()
    db.commit()
    return cred.login, password
