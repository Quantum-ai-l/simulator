"""Конфигурация — только через переменные окружения (ТЗ §4.7, 12-factor).

Значения по умолчанию рассчитаны на локальную разработку под Windows:
SQLite вместо Postgres и исполнение задач внутри процесса API вместо Celery.
В продакшене всё переопределяется через .env / docker-compose.
"""

import logging
from functools import lru_cache
from typing import Literal

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

log = logging.getLogger(__name__)

DEFAULT_SECRET = "dev-only-secret-change-me-in-production-0000"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_prefix="QP_", extra="ignore")

    env: Literal["dev", "prod"] = "dev"
    secret_key: str = DEFAULT_SECRET
    cred_key: str = ""  # ключ шифрования паролей к приборам SpinQ; пусто — выводится из secret_key
    database_url: str = "sqlite:///./qplatform.db"
    redis_url: str = "redis://localhost:6379/0"

    # inline — задача исполняется в пуле потоков процесса API (только для разработки);
    # celery — задача уходит в очередь Redis и забирается воркером.
    queue_mode: Literal["inline", "celery"] = "inline"

    access_token_minutes: int = 15
    refresh_token_days: int = 7
    login_max_failures: int = 5  # неверных паролей подряд — и вход в эту учётную запись закрыт
    login_lock_minutes: int = 5
    # None — выбрать по среде: Secure-куки в prod, без Secure в dev (http://localhost).
    cookie_secure: bool | None = None
    # Грубый лимит частоты входа/регистрации с одного IP (запросов в минуту, на процесс).
    auth_rate_per_min: int = 20
    max_body_mb: int = 8
    # Доп. хосты (через запятую), с которых допустим заголовок Origin, если прокси перед API подменяет Host
    # и не шлёт X-Forwarded-Host: QP_TRUSTED_ORIGINS=quantum.example.com
    trusted_origins: str = ""
    # Собранный фронтенд (npm run build). Если папка есть — платформа отдаёт его сама,
    # и один процесс обслуживает и сайт, и API (так работает quantum.example.com).
    frontend_dist: str = "../frontend/dist"
    allow_registration: bool = True
    # Общий секрет spinq-agent ↔ платформа. Пустой — агентский API выключен.
    agent_token: str = ""

    # Ресурсы вычислителей. API не обязан стоять на машине с GPU:
    # GPU-воркер может работать на кластере и смотреть в те же Redis/Postgres.
    gpu_enabled: bool = False
    gpu_memory_gb: float = 16.0  # RTX 4060 Ti

    spinq_enabled: bool = True
    spinq_devices: str = "spinq_1,spinq_2,spinq_3,spinq_4,spinq_5,spinq_6,spinq_7"  # 7 приборов лаборатории
    qazsim_enabled: bool = True
    # ежедневная проверка приборов схемой Белла (services/lab.py); час — по UTC (2 = 07:00 Алматы)
    calibration_enabled: bool = True
    calibration_hour_utc: int = 2

    quantum_inspire_enabled: bool = False

    auto_gpu_threshold_qubits: int = 20

    # Помощник. offline — только встроенный справочник (работает всегда, без модели);
    # ollama — локальная модель; claude — Claude API (ключ из ANTHROPIC_API_KEY).
    # Если модель недоступна, помощник автоматически отвечает из справочника.
    assistant_provider: Literal["offline", "ollama", "claude"] = "offline"
    assistant_claude_model: str = "claude-opus-5-5"
    assistant_claude_effort: Literal["low", "medium", "high"] = "medium"
    assistant_ollama_url: str = "http://127.0.0.1:11434"
    assistant_ollama_model: str = "gemma4:latest"
    assistant_ollama_num_ctx: int = 8192  # системный промпт ~3,8 тыс. токенов; стандартных 4096 не хватает
    assistant_max_history: int = 12


    @model_validator(mode="after")
    def _cookie_default(self):
        if self.cookie_secure is None:
            self.cookie_secure = self.env == "prod"
        return self


def check_production_settings(s: Settings) -> None:
    """В prod слабые секреты — отказ запуска (RuntimeError); в dev — только предупреждение в лог."""
    problems = []
    if s.secret_key == DEFAULT_SECRET or len(s.secret_key) < 32:
        problems.append("QP_SECRET_KEY: значение по умолчанию или короче 32 символов")
    if s.env == "prod" and not s.cred_key:
        # не отказ: ключ выводится из сильного secret_key, а смена ключа сделала бы сохранённые пароли SpinQ нечитаемыми
        log.warning("QP_CRED_KEY не задан: пароли SpinQ шифруются ключом, выведенным из QP_SECRET_KEY")
    if not problems:
        return
    hint = 'Сгенерируйте: python -c "import secrets;print(secrets.token_urlsafe(48))"'
    if s.env == "prod":
        msg = "Небезопасная конфигурация, запуск отменён: " + "; ".join(problems) + ". " + hint
        log.error(msg)
        raise RuntimeError(msg)
    log.warning("Небезопасные настройки (допустимо только в dev): %s", "; ".join(problems[:1]))


@lru_cache
def get_settings() -> Settings:
    return Settings()
