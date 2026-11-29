# Эксперименты

Каждый скрипт пишет в `results/` сырые данные (CSV), сводку (Markdown) и условия запуска (`*_env.json`:
версии библиотек, процессор, память, дата). Таблицы и графики статьи строятся из этих CSV, поэтому
их можно пересчитать.

Запуск из корня репозитория интерпретатором бэкенда (для `e6_blind.py` ещё `uv pip install -r experiments/requirements.txt`):

```powershell
backend\.venv\Scripts\python experiments\e3_transpile.py
backend\.venv\Scripts\python experiments\e4_validation.py
```

E1 — в Ubuntu (WSL2) с GPU-пакетами, см. `deploy/GPU.md` (около 1,5 часа):

```bash
~/qp-venv/bin/python experiments/e1_performance.py                       # полный прогон
~/qp-venv/bin/python experiments/e1_performance.py --only qft:lightning_qubit   # перемерить одну серию
```

| № | Скрипт | Что измеряет | Нужно |
|---|---|---|---|
| E1 | `e1_performance.py` | время и пик памяти Aer/Lightning на CPU и GPU: GHZ, QFT, случайные схемы на 10–29 кубитах, 5 повторов | Linux + NVIDIA |
| E3 | `e3_transpile.py` | число двухкубитных гейтов, глубину и время транспиляции 10 типовых схем на 4 топологиях, уровни 0–3, 10 зёрен | — |
| E4 | `e4_validation.py` | отклоняются ли невыполнимые задачи до очереди и сколько стоит проверка: 25 сценариев через API, по 20 запросов | — |
| E5 | `e5_load.py` | нагрузка: 1/10/25/50 студентов как в интерфейсе (отправка, опрос раз в 0,7 с, список, профиль), напрямую в API и через nginx с одного IP; p50/p95/p99, отказы 429, время задачи | стенд `docker compose`, 50 пользователей `e5-userNN@load.kz` |
| E6 | `e6_assistant.py` | ответы помощника: справочник, gemma4 и qwen2.5:3b в Ollama на 13 вопросов × 3 языка; автооценка 0–2 и лист для двух экспертов (`--summary` пересчитывает по их оценкам) | запущенная Ollama |
|  | `e6_blind.py` | слепые бланки Excel для двух экспертов (`make`) и сбор их оценок в `e6_grading.csv` (`collect`) | openpyxl |

E5 — на стенде из `deploy/docker-compose.yml` в Ubuntu (WSL2), интерпретатором `~/qp-venv`:

```bash
cd deploy && docker compose exec -T api python -c "from app.cli import create_user
for i in range(1, 51): create_user(f'e5-user{i:02d}@load.kz', 'e5-load-pass', 'student', f'Load {i}')"
API_IP=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' deploy-api-1)
~/qp-venv/bin/python experiments/e5_load.py --direct http://$API_IP:8000 --nginx http://localhost   # ≈ 20 мин
```

Проверка развёртывания с нуля — `results/deploy_check.md`.
