"""Шифрование паролей к приборам SpinQ (Fernet: AES-128 + HMAC).

Ключ берётся из QP_CRED_KEY, а если его нет — выводится из QP_SECRET_KEY.
Если ключ поменять, старые пароли расшифровать не получится — пользователям придётся ввести их заново."""

import base64
import hashlib

from cryptography.fernet import Fernet, InvalidToken

from ..config import get_settings


def _fernet() -> Fernet:
    s = get_settings()
    raw = s.cred_key or s.secret_key
    key = base64.urlsafe_b64encode(hashlib.sha256(("spinq-cred:" + raw).encode()).digest())
    return Fernet(key)


def encrypt(text: str) -> str:
    return _fernet().encrypt(text.encode()).decode()


def decrypt(token: str) -> str | None:
    try:
        return _fernet().decrypt(token.encode()).decode()
    except InvalidToken:
        return None
