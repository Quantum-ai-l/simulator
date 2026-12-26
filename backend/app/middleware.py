"""Защитные заголовки, лимит тела запроса, проверка Origin (CSRF) и лимитер частоты входа."""

from __future__ import annotations

import threading
import time
from urllib.parse import urlparse

from fastapi import Request
from fastapi.responses import JSONResponse

from .config import get_settings

# Та же политика, что в frontend/nginx.conf: Pyodide (ноутбуки) грузится с cdn.jsdelivr.net.
CSP = ("default-src 'self'; script-src 'self' https://cdn.jsdelivr.net 'wasm-unsafe-eval'; "
       "connect-src 'self' https://cdn.jsdelivr.net; worker-src 'self' blob:; img-src 'self' data: blob:; "
       "style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'")
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}
AUTH_LIMITED = {"/api/auth/login", "/api/auth/register"}


class RateLimiter:
    """Скользящее окно 60 с на ключ (IP). Состояние — в памяти процесса."""

    def __init__(self) -> None:
        self._hits: dict[str, list[float]] = {}
        self._lock = threading.Lock()

    def allow(self, key: str, limit: int, window: float = 60.0) -> bool:
        now = time.monotonic()
        with self._lock:
            hits = [t for t in self._hits.get(key, []) if now - t < window]
            ok = len(hits) < limit
            if ok:
                hits.append(now)
            self._hits[key] = hits
            if len(self._hits) > 10_000:  # не растём бесконечно
                self._hits = {k: v for k, v in self._hits.items() if v and now - v[-1] < window}
        return ok

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


auth_limiter = RateLimiter()


def _problem(status: int, code: str, message: str, **params) -> JSONResponse:
    return JSONResponse(status_code=status, content={"detail": {"code": code, "message": message, "params": params}})


def _client_ip(request: Request) -> str:
    # За nginx/прокси настоящий адрес — первый в X-Forwarded-For; иначе адрес сокета.
    xff = request.headers.get("x-forwarded-for")
    if xff:
        return xff.split(",")[0].strip()
    return request.client.host if request.client else "?"


def origin_allowed(request: Request) -> bool:
    """Origin (если есть) должен совпасть с Host запроса или с X-Forwarded-Host (за nginx)."""
    origin = request.headers.get("origin")
    if origin is None:
        return True
    host = urlparse(origin).netloc.lower() if origin != "null" else ""
    allowed = {request.headers.get("host", "").lower(), *(h.strip().lower() for h in get_settings().trusted_origins.split(",") if h.strip())}
    fwd = request.headers.get("x-forwarded-host")
    if fwd:
        allowed.add(fwd.split(",")[0].strip().lower())
    return bool(host) and host in allowed


def add_security_headers(response, request: Request) -> None:
    h = response.headers
    h["Content-Security-Policy"] = CSP
    h["X-Frame-Options"] = "DENY"
    h["X-Content-Type-Options"] = "nosniff"
    h["Referrer-Policy"] = "strict-origin-when-cross-origin"
    if get_settings().cookie_secure:
        h["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"


async def guard(request: Request, call_next):
    s = get_settings()
    path, method = request.url.path, request.method
    rejection = None
    limit = s.max_body_mb * 1024 * 1024
    try:
        size = int(request.headers.get("content-length") or 0)
    except ValueError:
        size = 0
    if size > limit:
        rejection = _problem(413, "BODY_TOO_LARGE", f"Запрос слишком большой (не больше {s.max_body_mb} МБ)", limit_mb=s.max_body_mb)
    elif method == "POST" and path in AUTH_LIMITED and not auth_limiter.allow(_client_ip(request), s.auth_rate_per_min):
        rejection = _problem(429, "RATE_LIMITED", "Слишком много запросов — подождите минуту")
    elif (method not in SAFE_METHODS and path.startswith("/api/") and not request.headers.get("authorization", "").startswith("Bearer ")
          and not origin_allowed(request)):
        rejection = _problem(403, "CSRF_ORIGIN", "Запрос отклонён: чужой источник (Origin)")
    response = rejection if rejection is not None else await call_next(request)
    add_security_headers(response, request)
    return response
