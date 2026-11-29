from ..services.jobs import execute_job
from .celery_app import celery_app


@celery_app.task(name="qplatform.run_job")
def run_job(job_id: str) -> None:
    # Ошибки пользователя не ретраятся: execute_job сам переводит задачу в FAILED/TIMEOUT.
    execute_job(job_id)
