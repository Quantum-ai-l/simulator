# GPU-вычислители: RTX 4060 Ti 16 ГБ

Решение команды (15.10.2026): кластера с RTX 5090 не будет. Рабочее железо — один ПК:
Intel Core i5-13400F (16 потоков), 32 ГБ RAM, NVIDIA RTX 4060 Ti 16 ГБ (Ada, sm_89), Windows 11.
GPU-сборки Qiskit Aer и PennyLane Lightning существуют только под Linux, поэтому GPU-часть работает в WSL2.

## Установка в WSL2 (проверено 15.10.2026)

Ubuntu 24.04 в WSL2; драйвер NVIDIA ставится только в Windows (591.86), внутри WSL — ничего.
Окружение — в файловой системе Linux (через `/mnt/c` медленно):

```bash
uv venv -p 3.12 ~/qp-venv && export VIRTUAL_ENV=~/qp-venv
cd /mnt/c/projects/qplatform/backend
uv pip install -r requirements-dev.txt && uv pip uninstall qiskit-aer && uv pip install -r requirements-gpu.txt
QP_TEST_GPU=1 ~/qp-venv/bin/python -m pytest -q    # 132 теста, из них 8 GPU (tests/test_gpu.py)
```

Почему `qiskit-aer-gpu-cu11`: на PyPI пакет `qiskit-aer-gpu` (CUDA 12) остановился на 0.15.1,
а 0.17.x выходит только под CUDA 11. CUDA 11.8 поддерживает Ada, для RTX 4060 Ti этого достаточно.
GPU-сборка заменяет модуль `qiskit_aer`, поэтому CPU-пакет `qiskit-aer` удаляется — CPU-режим остаётся в ней же.

## Docker в той же Ubuntu (проверено 23.10.2026)

Продакшен-сборка `docker-compose.yml` запускается в этой же Ubuntu; от установки Docker до входа на сайт — около 20 минут
(`experiments/results/deploy_check.md`).

```bash
# если apt пишет «Hash Sum mismatch» — пакеты портятся по HTTP у провайдера; переключить зеркала на HTTPS:
sudo sed -i 's#http://#https://#g' /etc/apt/sources.list.d/ubuntu.sources
sudo apt-get update && sudo apt-get install -y docker.io docker-compose-v2 docker-buildx
sudo usermod -aG docker $USER && sudo systemctl enable --now docker
```

Сайт открывается из Windows по `http://localhost` — порт 80 WSL2 пробрасывает сам.

## Ёмкость

| Карта | VRAM | Вектор состояния complex128 | Предел платформы |
|---|---|---|---|
| RTX 4060 Ti | 16 ГБ | 29 кубитов = 8 ГиБ; 30 кубитов = 16 ГиБ | 29 кубитов на задачу |

Платформа разрешает занять 90 % памяти карты (`GPU_HEADROOM`), т.е. 14,4 ГиБ: 30 кубитов отклоняются
до очереди с кодом `MEMORY_LIMIT`. Отступление от ТЗ §3.3 (30 кубитов) — следствие железа, а не кода:
на карте с 32 ГБ тот же код пропустит 30 кубитов (`QP_GPU_MEMORY_GB=32`).
Широкие схемы с малой запутанностью можно считать методом MPS на CPU (40+ кубитов, см. тесты).

## Запуск платформы с GPU

В dev-режиме (`QP_QUEUE_MODE=inline`) API сам выполняет задачи, поэтому для GPU весь бэкенд
запускается в WSL:

```bash
cd /mnt/c/projects/qplatform/backend
QP_GPU_ENABLED=true QP_GPU_MEMORY_GB=16 ~/qp-venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000
```

Фронтенд в Windows (`npm run dev`) ходит на `localhost:8000` — WSL2 пробрасывает порт автоматически.

В продакшене (`docker-compose.yml`) GPU-воркер — отдельный процесс с очередью `gpu`;
`concurrency=1` обязателен: две задачи по 8 ГиБ на одной карте → нехватка памяти (ТЗ §4.5):

```bash
QP_QUEUE_MODE=celery QP_GPU_ENABLED=true QP_GPU_MEMORY_GB=16 \
  celery -A app.worker.celery_app worker -Q gpu -c 1 -n gpu0@%h
```

## Если появится карта Blackwell (RTX 50xx)

CUDA 11 не знает sm_120: `qiskit-aer-gpu-cu11` на ней не заработает. Варианты — собрать qiskit-aer 0.17
из исходников с CUDA 12.8 и `-DAER_CUDA_ARCH="12.0"` или пользоваться `lightning_gpu` (собран под CUDA 12).
