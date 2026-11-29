"""Конфигурация — только через переменные окружения (ТЗ §4.7, 12-factor).

Значения по умолчанию рассчитаны на локальную разработку под Windows:
SQLite вместо Postgres и исполнение задач внутри процесса API вместо Celery.
В продакшене всё переопределяется через .env / docker-compose.
"""

from functools import lru_cache
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_prefix="QP_", extra="ignore")

    env: Literal["dev", "prod"] = "dev"
    secret_key: str = "dev-only-secret-change-me-in-production-0000"
    database_url: str = "sqlite:///./qplatform.db"
    redis_url: str = "redis://localhost:6379/0"

    # inline — задача исполняется в пуле потоков процесса API (только для разработки);
    # celery — задача уходит в очередь Redis и забирается воркером.
    queue_mode: Literal["inline", "celery"] = "inline"

    access_token_minutes: int = 15
    refresh_token_days: int = 7
    login_max_failures: int = 5  # неверных паролей подряд — и вход в эту учётную запись закрыт
    login_lock_minutes: int = 5
    cookie_secure: bool = False
    allow_registration: bool = True
    # Общий секрет spinq-agent ↔ платформа. Пустой — агентский API выключен.
    agent_token: str = ""

    # Ресурсы вычислителей. API не обязан стоять на машине с GPU:
    # GPU-воркер может работать на кластере и смотреть в те же Redis/Postgres.
    cpu_memory_gb: float | None = None  # None — определить по объёму RAM этой машины
    gpu_enabled: bool = False
    gpu_memory_gb: float = 16.0  # RTX 4060 Ti
    lightning_enabled: bool = True

    spinq_enabled: bool = False
    spinq_devices: str = "spinq_1"  # через запятую: spinq_1,spinq_2,...
    spinq_qubits: int = 2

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


@lru_cache
def get_settings() -> Settings:
    return Settings()
