"""Сервер для браузерных e2e-тестов: чистая SQLite-база, миграции, тестовые пользователи.

Запускается Playwright-ом (frontend/playwright.config.ts), вручную не нужен.
"""

import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DB = ROOT / "e2e.db"

os.environ.update(
    QP_DATABASE_URL=f"sqlite:///{DB.as_posix()}",
    QP_QUEUE_MODE="inline",
    QP_SPINQ_ENABLED="true",
    QP_SPINQ_DEVICES="spinq_1",
    QP_AGENT_TOKEN="e2e-agent-token",
    QP_ALLOW_REGISTRATION="true",
    QP_AUTH_RATE_PER_MIN="100000",
    QP_ASSISTANT_PROVIDER="offline",
)
os.chdir(ROOT)
sys.path.insert(0, str(ROOT))

DB.unlink(missing_ok=True)

from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402

command.upgrade(Config(str(ROOT / "alembic.ini")), "head")

from app.cli import create_user  # noqa: E402
from app.db import SessionLocal  # noqa: E402
from app.models import User  # noqa: E402
from sqlalchemy import select  # noqa: E402

create_user("admin@e2e.kz", "e2e-admin-pass", "admin", "E2E Admin")
create_user("student@e2e.kz", "e2e-student-pass", "researcher", "E2E Student")
create_user("guest@e2e.kz", "e2e-guest-pass", "guest", "E2E Guest")
with SessionLocal() as db:  # гость с поднятой квотой кубитов: проверяем правило роли, а не квоту
    db.scalar(select(User).where(User.email == "guest@e2e.kz")).quota.max_qubits = 24
    db.commit()

import uvicorn  # noqa: E402

uvicorn.run("app.main:app", host="127.0.0.1", port=int(os.environ.get("E2E_API_PORT", "8001")), log_level="warning")
