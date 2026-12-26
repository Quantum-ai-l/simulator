"""Пароли — Argon2id, сессии — JWT: access 15 мин + refresh 7 дней с ротацией (ТЗ §8.2)."""

import hashlib
import uuid
from datetime import datetime, timedelta, timezone

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError

from .config import get_settings

_hasher = PasswordHasher()  # по умолчанию Argon2id
ALGORITHM = "HS256"


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password_hash: str, password: str) -> bool:
    try:
        return _hasher.verify(password_hash, password)
    except (VerificationError, InvalidHashError):
        return False


def create_token(user_id: int, kind: str) -> tuple[str, str, datetime]:
    s = get_settings()
    now = datetime.now(timezone.utc)
    ttl = timedelta(minutes=s.access_token_minutes) if kind == "access" else timedelta(days=s.refresh_token_days)
    jti = str(uuid.uuid4())
    exp = now + ttl
    token = jwt.encode({"sub": str(user_id), "type": kind, "jti": jti, "iat": now, "exp": exp}, s.secret_key, ALGORITHM)
    return token, jti, exp


def decode_token(token: str, kind: str) -> dict | None:
    try:
        payload = jwt.decode(token, get_settings().secret_key, algorithms=[ALGORITHM])
    except jwt.PyJWTError:
        return None
    return payload if payload.get("type") == kind else None


def key_hash(raw: str) -> str:
    """SHA-256 API-ключа: в базе хранится только он."""
    return hashlib.sha256(raw.encode()).hexdigest()
