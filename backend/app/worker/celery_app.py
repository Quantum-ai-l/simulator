"""Celery: очереди cpu / gpu / remote / system (ТЗ §4.5).

Запуск воркеров (Linux):
  celery -A app.worker.celery_app worker -Q cpu    -c 8  -n cpu@%h
  celery -A app.worker.celery_app worker -Q gpu    -c 1  -n gpu@%h
concurrency=1 на GPU обязательна: две задачи по 8 ГиБ на RTX 4060 Ti 16 ГБ — нехватка памяти (deploy/GPU.md).
"""

from celery import Celery

from ..config import get_settings

settings = get_settings()

celery_app = Celery("qplatform", broker=settings.redis_url, backend=None, include=["app.worker.tasks"])
celery_app.conf.update(
    task_acks_late=True,
    worker_prefetch_multiplier=1,
    task_reject_on_worker_lost=True,
    task_default_queue="cpu",
    broker_connection_retry_on_startup=True,
)
