# QPlatform — платформа квантовых вычислений лаборатории Quantum AI

Реализация ТЗ v1.0 от 07.08.2026: веб-платформа для проектирования, запуска и анализа квантовых схем
с доступом к симуляторам (CPU/GPU) и к приборам SpinQ лаборатории.

**Статья о платформе — [`paper/`](paper/).**

## Структура

```
backend/            FastAPI + SQLAlchemy + Celery; Qiskit Aer, PennyLane Lightning
  app/ir/           формат схемы (IR), безопасные выражения, компиляция в Qiskit/QASM 3
  app/backends/     адаптеры вычислителей (общий интерфейс §4.6)
  app/services/     жизненный цикл задачи, квоты, валидатор
  alembic/          миграции БД
frontend/           React 18 + TypeScript + Vite + Tailwind + dnd-kit
  src/composer/     визуальный редактор: правила раскладки, шаблоны, кодогенерация, стор с undo/redo
  src/i18n/         kk / ru / en
agents/spinq-agent/ агент для ПК у прибора SpinQ
deploy/             Docker Compose, Dockerfile'ы, GPU-кластер
```

## Запуск для разработки (Windows)

Нужны Python 3.12 и Node 22. Docker, Postgres и Redis для разработки не нужны:
по умолчанию используется SQLite, а задачи исполняются в пуле потоков API (`QP_QUEUE_MODE=inline`).

```powershell
# бэкенд
cd backend
py -3.12 -m venv .venv
.venv\Scripts\pip install -r requirements-dev.txt
.venv\Scripts\alembic upgrade head
.venv\Scripts\python -m app.cli create-user --email you@example.com --role admin
.venv\Scripts\uvicorn app.main:app --reload --port 8000

# фронтенд (второй терминал)
cd frontend
npm install
npm run dev        # http://localhost:5173, /api проксируется на :8000
```

Прибор без железа (третий терминал) — агент в режиме имитации. В `backend/.env` должны быть
`QP_SPINQ_ENABLED=true` и `QP_AGENT_TOKEN=dev-agent-token`.

```powershell
cd agents\spinq-agent
$env:QP_URL="http://127.0.0.1:8000"; $env:QP_AGENT_TOKEN="dev-agent-token"; $env:DEVICE_ID="spinq_1"
..\..\backend\.venv\Scripts\python agent.py --simulate
```

## Помощник для новичков

Кнопка «Помощник» справа внизу на любой странице и кнопки «?» у панелей редактора. Помощник умеет:
- объяснять термины (кубит, гейт, запутанность…);
- рассказывать, что за что отвечает в интерфейсе;
- разбирать текущую схему и последний результат пользователя.

Код: `backend/app/assistant/` (справочник, промпт, провайдеры), `frontend/src/assistant/`.

| `QP_ASSISTANT_PROVIDER` | Что отвечает |
|---|---|
| `offline` (по умолчанию) | Встроенный справочник на kk/ru/en (`knowledge.py`), без модели |
| `ollama` | Локальная модель: `QP_ASSISTANT_OLLAMA_URL`, `QP_ASSISTANT_OLLAMA_MODEL` |
| `claude` | Claude API (`ANTHROPIC_API_KEY`). Модель — `claude-opus-5-5`. Системный промпт кэшируется, при отказе модели включается запасная (`fallbacks: "default"`) |

Если модель недоступна, помощник автоматически отвечает из справочника. Число сообщений в сутки ограничено квотой роли
(`assistant_messages_per_day`, меняется в админ-панели).

## Тесты

```powershell
cd backend;  .venv\Scripts\python -m pytest         # API, валидатор, симуляторы, импорт QASM
cd frontend; npm test; npm run typecheck            # логика редактора, кодогенерация, полнота переводов
cd frontend; npm run e2e                            # браузерные тесты в установленном Chrome
```

`npm run e2e` сам поднимает отдельный стенд: API на :8001 с чистой базой `backend/e2e.db` и Vite на :5174.
Рабочие серверы на :8000/:5173 он не трогает. Скриншоты и трассы упавших тестов сохраняются в `frontend/e2e/.results/`.

## Настройки

Все настройки задаются через переменные окружения с префиксом `QP_`: `backend/app/config.py`, пример — `deploy/.env.example`.

Основные:

| Переменная | Назначение |
|---|---|
| `QP_DATABASE_URL` | SQLite (dev) или `postgresql+psycopg://…` |
| `QP_QUEUE_MODE` | `inline` (dev) или `celery` (prod) |
| `QP_GPU_ENABLED`, `QP_GPU_MEMORY_GB` | GPU-бэкенды (RTX 4060 Ti через WSL2, см. `deploy/GPU.md`) |
| `QP_SPINQ_ENABLED`, `QP_SPINQ_DEVICES`, `QP_AGENT_TOKEN` | Приборы SpinQ и токен агента |

## Продакшен

`deploy/docker-compose.yml` — на одной Linux-машине: nginx + API + CPU-воркер + Postgres + Redis.

GPU-воркер на RTX 4060 Ti 16 ГБ (до 29 кубитов) работает в WSL2: `deploy/GPU.md`.
