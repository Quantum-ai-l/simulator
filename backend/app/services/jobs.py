"""Жизненный цикл задачи (ТЗ §4.4) и маршрутизация по очередям (ТЗ §4.5).

CREATED → VALIDATING → QUEUED → TRANSPILING → RUNNING → COMPLETED
              ↓           ↓           ↓            ↓→ FAILED / TIMEOUT / CANCELLED
          REJECTED    CANCELLED     FAILED
"""

import logging
import random
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict

import qiskit
import qiskit_aer
from qiskit import QuantumCircuit, qasm2
from qiskit.quantum_info import Statevector
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from ..backends import BackendError, BaseBackend, CircuitInfo, RunOptions, get_backend, get_registry
from ..backends.noise import normalize as normalize_noise
from ..config import get_settings
from ..db import SessionLocal
from ..errors import Problem, http_error, notice
from ..ir import IRError, has_nonterminal_ops, ir_to_qiskit, parse_ir, trim_idle_qubits
from ..models import ROLE_RANK, TERMINAL_STATUSES, Circuit, Job, JobStatus, Quota, Result, Role, User, utcnow
from ..quantum import NON_GATES
from .quotas import ensure_quota, usage

POOL_ID = "spinq"  # общий бэкенд SpinQ: задачу берёт первый свободный прибор
log = logging.getLogger(__name__)

STATEVECTOR_DISPLAY_MAX_QUBITS = 10
GUEST_DENSITY_MAX_QUBITS = 10
_inline_pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="qp-inline")
# GPU одна: две задачи по 8 ГиБ на 16-гигабайтной карте не помещаются — как concurrency=1 у GPU-воркера (ТЗ §4.5)
_inline_gpu_pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="qp-inline-gpu")


class Rejection(Problem):
    """Задача не прошла проверку и в очередь не попадает."""

    def __init__(self, code: str, message: str, job_id: str | None = None, **params):
        super().__init__(code, message, **params)
        self.job_id = job_id


def circuit_info(qc: QuantumCircuit) -> CircuitInfo:
    return CircuitInfo(
        n_qubits=qc.num_qubits,
        depth=qc.depth(filter_function=lambda i: i.operation.name not in NON_GATES),
        gate_names={i.operation.name for i in qc.data},
        nonterminal=has_nonterminal_ops(qc),
    )


DEFAULT_CPU_BACKEND = "qazsim"  # основной CPU-симулятор: «auto» и цифровой двойник


def choose_backend(requested: str, n_qubits: int) -> tuple[BaseBackend, list[dict]]:
    """Автовыбор устройства по числу кубитов (ТЗ §4.5)."""
    if requested != "auto":
        backend = get_backend(requested)
        if backend is None:
            raise Rejection("BACKEND_UNKNOWN", f"Бэкенд «{requested}» не найден.", backend=requested)
        return backend, []
    if n_qubits > get_settings().auto_gpu_threshold_qubits:
        gpu = get_backend("aer_sv_gpu")
        if gpu is not None:
            return gpu, []
        return get_backend(DEFAULT_CPU_BACKEND), [
            notice("GPU_FALLBACK", "GPU недоступен — задача выполнится на CPU, это может быть долго.")
        ]
    return get_backend(DEFAULT_CPU_BACKEND), []


def validate(
    db: Session, user: User, quota: Quota, backend: BaseBackend, info: CircuitInfo, opts: RunOptions, shots: int,
    job_type: str,
) -> list[dict]:
    """Синхронная проверка до постановки в очередь. Бросает Rejection с кодом и параметрами."""
    name = backend.display_name
    if not backend.enabled:
        raise Rejection("BACKEND_DISABLED", f"{name} сейчас недоступен.", backend=name)
    if ROLE_RANK[user.role] < ROLE_RANK[Role(backend.min_role)]:
        raise Rejection("ROLE_FORBIDDEN", f"{name} недоступен для вашей роли.", backend=name)
    if opts.noise and not backend.supports_noise:
        raise Rejection(
            "NOISE_UNSUPPORTED", f"Модель шума задаётся только для симуляторов QazSim и Aer, а не для {name}.", backend=name
        )
    if job_type == "vqc_training" and backend.kind == "remote_qpu":
        # parameter-shift требует 2P прогонов на шаг — квота кончится за один запуск (ТЗ §3.7).
        raise Rejection("TRAINING_ON_QPU", "Обучение на удалённых QPU запрещено: обучайте на симуляторе, на QPU — только инференс.")
    max_shots = min(quota.max_shots_per_job, backend.max_shots)
    if not 1 <= shots <= max_shots:
        raise Rejection("SHOTS_LIMIT", f"Число shots должно быть от 1 до {max_shots}.", max=max_shots)
    if info.n_qubits > quota.max_qubits:
        raise Rejection(
            "QUOTA_QUBITS", f"Кубитов в схеме: {info.n_qubits}, а ваша квота — до {quota.max_qubits}.",
            max=quota.max_qubits, n=info.n_qubits,
        )
    if info.depth > quota.max_circuit_depth:
        raise Rejection(
            "QUOTA_DEPTH", f"Глубина схемы {info.depth} больше лимита {quota.max_circuit_depth}.",
            depth=info.depth, max=quota.max_circuit_depth,
        )
    if opts.method == "density_matrix" and user.role == Role.guest and info.n_qubits > GUEST_DENSITY_MAX_QUBITS:
        raise Rejection(
            "QUOTA_DENSITY", f"Для гостя метод density_matrix ограничен {GUEST_DENSITY_MAX_QUBITS} кубитами.",
            max=GUEST_DENSITY_MAX_QUBITS,
        )

    used = usage(db, user.id)
    if used["jobs_24h"] > quota.max_jobs_per_day:  # проверяемая задача уже записана и посчитана
        raise Rejection("QUOTA_JOBS", f"Исчерпан лимит {quota.max_jobs_per_day} задач за сутки.", max=quota.max_jobs_per_day)
    if used["active_jobs"] >= quota.max_concurrent_jobs:
        raise Rejection(
            "QUOTA_CONCURRENT", f"Одновременно можно запускать не больше {quota.max_concurrent_jobs} задач.",
            max=quota.max_concurrent_jobs,
        )
    if backend.device == "GPU" and used["gpu_seconds_24h"] >= quota.gpu_seconds_per_day:
        raise Rejection("QUOTA_GPU", "Исчерпана суточная квота GPU-времени.")

    try:
        warnings = backend.validate(info, opts)
    except BackendError as exc:
        raise Rejection(exc.code, exc.message, **exc.params) from exc
    # Схема подходит прибору — теперь нужна вторая авторизация: логин и пароль от SpinQ.
    if backend.kind == "local_hw":
        from .spinq_creds import get_cred

        cred = get_cred(db, user.id)
        if cred is None:
            raise Rejection(
                "SPINQ_LOGIN_REQUIRED",
                f"Для {name} нужен ваш логин и пароль от прибора SpinQ.", backend=name, backend_id=backend.id,
            )
        if cred.activated_at is None:
            raise Rejection(
                "SPINQ_LOGIN_PENDING",
                "Ваш логин SpinQ ещё не заведён на приборах. Администратор добавит его — тогда можно будет запускать.",
                backend=name, backend_id=backend.id,
            )
    return warnings


def submit_job(
    db: Session,
    user: User,
    *,
    ir_data: dict,
    backend_id: str = "auto",
    shots: int = 1024,
    options: dict | None = None,
    circuit_id: int | None = None,
    idempotency_key: str | None = None,
    job_type: str = "circuit_run",
) -> Job:
    if circuit_id is not None:
        # чужую схему к задаче привязать нельзя: иначе результат подменит публичную страницу автора
        circ = db.get(Circuit, circuit_id)
        if circ is None or (circ.owner_id != user.id and user.role != Role.admin):
            raise http_error(404, "CIRCUIT_NOT_FOUND", "Схема не найдена")
    if idempotency_key:
        existing = db.scalar(select(Job).where(Job.user_id == user.id, Job.idempotency_key == idempotency_key))
        if existing is not None:
            return existing

    warnings: list[dict] = []
    try:
        ir = parse_ir(ir_data)
        target = get_backend(backend_id) if backend_id != "auto" else None
        if target is not None and target.kind != "simulator":
            ir, removed = trim_idle_qubits(ir)
            if removed:
                warnings.append(notice(
                    "IDLE_QUBITS_TRIMMED", f"Пустые провода в конце схемы ({removed}) не отправлены на прибор.", n=removed
                ))
        qc = ir_to_qiskit(ir, bind=True, auto_measure=True)
    except IRError as exc:
        raise Rejection("IR_INVALID", f"Ошибка в схеме: {exc}", detail=str(exc)) from exc

    opts = RunOptions(**(options or {}))
    opts.noise = normalize_noise(opts.noise)
    # Seed фиксируется всегда и хранится с задачей — иначе повторный запуск даст другой результат (ТЗ §6.1).
    if opts.seed_transpiler is None:
        opts.seed_transpiler = random.randrange(2**31)
    if opts.seed_simulator is None:
        opts.seed_simulator = random.randrange(2**31)

    info = circuit_info(qc)
    backend, route_warnings = choose_backend(backend_id, info.n_qubits)
    warnings += route_warnings
    from .lab import blocking_reservation

    busy = blocking_reservation(db, user.id, backend.id, job_type)
    if busy is not None:
        raise Rejection("DEVICE_RESERVED", f"Прибор забронирован до {busy.ends_at:%H:%M} UTC: {busy.title}".strip(),
                        until=busy.ends_at.isoformat(), title=busy.title)
    quota = ensure_quota(db, user)

    job = Job(
        user_id=user.id,
        circuit_id=circuit_id,
        backend_id=backend.id,
        job_type=job_type,
        shots=shots,
        status=JobStatus.validating,
        ir_json=ir.model_dump(mode="json"),
        params_json={"options": asdict(opts)},
        n_qubits=info.n_qubits,
        idempotency_key=idempotency_key,
    )
    db.add(job)
    db.flush()

    try:
        warnings += validate(db, user, quota, backend, info, opts, shots, job_type)
    except Rejection as exc:
        job.status = JobStatus.rejected
        job.error_code, job.error_message, job.error_params = exc.code, exc.message, exc.params
        job.finished_at = utcnow()
        db.commit()
        exc.job_id = job.id
        raise

    job.warnings = warnings or None
    job.status = JobStatus.queued
    to_enqueue = [job]

    # «Цифровой двойник»: перед реальным прибором та же схема идёт на идеальный симулятор,
    # и результаты показываются рядом (ТЗ §3.5).
    if backend.kind in ("local_hw", "remote_qpu"):
        twin = Job(
            user_id=user.id,
            circuit_id=circuit_id,
            backend_id=DEFAULT_CPU_BACKEND,
            job_type="digital_twin",
            shots=shots,
            status=JobStatus.queued,
            ir_json=job.ir_json,
            params_json={
                "options": asdict(RunOptions(seed_transpiler=opts.seed_transpiler, seed_simulator=opts.seed_simulator)),
                "twin_of": job.id,
            },
            n_qubits=info.n_qubits,
        )
        db.add(twin)
        db.flush()
        job.params_json = {**job.params_json, "twin_job_id": twin.id}
        to_enqueue.append(twin)

    db.commit()
    for j in to_enqueue:
        enqueue(j, quota.max_job_runtime_sec)
    return job


def enqueue(job: Job, runtime_limit_sec: int) -> None:
    backend = get_backend(job.backend_id)
    if backend is None or backend.queue == "spinq":
        return  # SpinQ-задачи забирает агент через /api/agent/claim
    if get_settings().queue_mode == "inline":
        (_inline_gpu_pool if backend.queue == "gpu" else _inline_pool).submit(execute_job, job.id)
        return
    from ..worker.tasks import run_job

    run_job.apply_async(
        args=[job.id],
        task_id=job.id,
        queue=backend.queue,
        soft_time_limit=runtime_limit_sec,
        time_limit=runtime_limit_sec + 30,
    )


def display_statevector(ir_json: dict) -> list[list[float]] | None:
    ir = parse_ir(ir_json)
    if ir.n_qubits > STATEVECTOR_DISPLAY_MAX_QUBITS:
        return None
    qc = ir_to_qiskit(ir, bind=True, auto_measure=False)
    if has_nonterminal_ops(qc):
        return None
    sv = Statevector(qc.remove_final_measurements(inplace=False))
    return [[round(float(a.real), 12), round(float(a.imag), 12)] for a in sv.data]


def _set_status(db: Session, job: Job, status: JobStatus, **fields) -> bool:
    """Меняет статус, только если задачу не отменили параллельно."""
    db.refresh(job)
    if job.status in TERMINAL_STATUSES:
        return False
    job.status = status
    for k, v in fields.items():
        setattr(job, k, v)
    db.commit()
    return True


def _fail(db: Session, job: Job, status: JobStatus, problem: Problem, t0: float) -> None:
    db.rollback()
    _set_status(
        db, job, status,
        error_code=problem.code, error_message=problem.message, error_params=problem.params,
        finished_at=utcnow(), runtime_ms=(time.perf_counter() - t0) * 1000,
    )


def execute_job(job_id: str) -> None:
    """Исполнение задачи. Вызывается inline-пулом (dev) или Celery-воркером (prod)."""
    from celery.exceptions import SoftTimeLimitExceeded

    with SessionLocal() as db:
        job = db.get(Job, job_id)
        if job is None or job.status != JobStatus.queued:
            return
        backend = get_backend(job.backend_id)
        t0 = time.perf_counter()
        try:
            if backend is None:
                raise BackendError(
                    "BACKEND_UNKNOWN", f"Бэкенд «{job.backend_id}» не настроен на этом воркере.", backend=job.backend_id
                )
            if not _set_status(db, job, JobStatus.transpiling, started_at=utcnow()):
                return
            opts = RunOptions(**job.params_json.get("options", {}))
            qc = ir_to_qiskit(parse_ir(job.ir_json), bind=True, auto_measure=True)
            tc = backend.transpile(qc, opts)
            if not _set_status(db, job, JobStatus.running, transpiled_qasm=tc.qasm, transpile_metrics=tc.metrics):
                return
            payload = backend.run(tc, job.shots, opts)
            statevector = display_statevector(job.ir_json) if backend.kind == "simulator" else None
            db.refresh(job)
            if job.status in TERMINAL_STATUSES:
                return  # отменили, пока считали — результат не сохраняем
            meta = {
                **payload.meta,
                "backend": backend.id,
                "shots": job.shots,
                "seed_transpiler": opts.seed_transpiler,
                "seed_simulator": opts.seed_simulator,
                "versions": {"qiskit": qiskit.__version__, "qiskit_aer": qiskit_aer.__version__},
            }
            job.result = Result(job_id=job.id, counts=payload.counts, statevector=statevector, meta=meta)
            job.status = JobStatus.completed
            job.finished_at = utcnow()
            job.runtime_ms = (time.perf_counter() - t0) * 1000
            db.commit()
        except SoftTimeLimitExceeded:
            _fail(db, job, JobStatus.timeout, Problem("TIMEOUT", "Превышено время выполнения."), t0)
        except BackendError as exc:
            _fail(db, job, JobStatus.failed, exc, t0)
        except IRError as exc:
            _fail(db, job, JobStatus.failed, Problem("IR_INVALID", f"Ошибка в схеме: {exc}", detail=str(exc)), t0)
        except Exception as exc:  # noqa: BLE001 — любая ошибка должна закончиться статусом FAILED
            log.exception("job %s failed", job_id)
            _fail(db, job, JobStatus.failed, Problem("INTERNAL", "Внутренняя ошибка"), t0)


def cancel_job(db: Session, job: Job) -> Job:
    if job.status in TERMINAL_STATUSES:
        raise Rejection("ALREADY_FINISHED", "Задача уже завершена.")
    was = job.status
    job.status = JobStatus.cancelled
    job.finished_at = utcnow()
    db.commit()
    if get_settings().queue_mode == "celery" and was in (JobStatus.queued, JobStatus.transpiling, JobStatus.running):
        from ..worker.celery_app import celery_app

        celery_app.control.revoke(job.id, terminate=True)
    return job


def recover_inline_jobs() -> None:
    """Dev-режим: задачи, прерванные перезапуском API, помечаются FAILED, очередь — перезапускается."""
    if get_settings().queue_mode != "inline":
        return
    with SessionLocal() as db:
        db.execute(
            update(Job)
            .where(Job.status.in_([JobStatus.transpiling, JobStatus.running]),
                   Job.backend_id.in_([b.id for b in get_registry().values() if b.queue != "spinq"]))
            .values(status=JobStatus.failed, error_code="INTERRUPTED", error_message="Прервано перезапуском сервера.",
                    finished_at=utcnow())
        )
        db.commit()
        for job in db.scalars(select(Job).where(Job.status == JobStatus.queued)):
            enqueue(job, 300)


# ---------- spinq-agent ----------

def agent_claim(db: Session, device_id: str) -> tuple[Job, str, tuple[str, str] | None] | None:
    """Атомарно забирает следующую задачу прибора и транспилирует её (уровень 3)."""
    backend = get_backend(device_id)
    if backend is None or backend.queue != "spinq":
        raise Rejection("BACKEND_UNKNOWN", f"Прибор «{device_id}» не настроен.", backend=device_id)
    from .lab import active_reservations, may_use

    while True:
        candidates = db.scalars(
            select(Job)
            .where(Job.backend_id.in_([device_id, POOL_ID]), Job.status == JobStatus.queued)
            .order_by(Job.priority.desc(), Job.submitted_at)
            .limit(50)
        ).all()
        if active_reservations(db, device_id):  # бронь: берём только задачи тех, кому она разрешает
            candidates = [j for j in candidates if may_use(db, j.user_id, device_id, j.job_type) is None]
        job = candidates[0] if candidates else None
        if job is None:
            return None
        claimed = db.execute(
            update(Job).where(Job.id == job.id, Job.status == JobStatus.queued)
            .values(status=JobStatus.transpiling, started_at=utcnow(), provider_job_id=device_id)  # на каком приборе считали
        ).rowcount
        db.commit()
        if claimed:
            break
    db.refresh(job)
    try:
        opts = RunOptions(**job.params_json.get("options", {}))
        qc = ir_to_qiskit(parse_ir(job.ir_json), bind=True, auto_measure=True)
        tc = backend.transpile(qc, opts)
        job.transpiled_qasm, job.transpile_metrics = tc.qasm, tc.metrics
        job.status = JobStatus.running
        db.commit()
        from .spinq_creds import use_cred

        return job, qasm2.dumps(tc.circuit), use_cred(db, job.user_id)
    except Exception as exc:  # noqa: BLE001
        log.exception("agent claim %s failed", job.id)
        job.status, job.error_code = JobStatus.failed, "TRANSPILE_FAILED"
        job.error_message, job.error_params = f"Ошибка транспиляции: {exc}", {"detail": str(exc)}
        job.finished_at = utcnow()
        db.commit()
        return None


def agent_report(db: Session, job: Job, counts: dict | None, error: str | None, meta: dict) -> Job:
    db.refresh(job)
    if job.status in TERMINAL_STATUSES:
        return job
    job.finished_at = utcnow()
    if job.started_at:
        job.runtime_ms = (job.finished_at - job.started_at).total_seconds() * 1000
    # Ключи counts должны быть битовыми строками той же ширины, что у цифрового двойника,
    # иначе сравнение «прибор vs симулятор» молча покажет мусор (например, при ошибке порядка битов в агенте).
    ir = parse_ir(job.ir_json)
    width = ir.n_clbits if ir.has_measurements() else ir.n_qubits
    bad = next((k for k in (counts or {}) if len(str(k)) != width or set(str(k)) - {"0", "1"}), None)
    if error:
        job.status, job.error_code = JobStatus.failed, "DEVICE_ERROR"
        job.error_message, job.error_params = error, {"detail": error}
    elif bad is not None:
        job.status, job.error_code = JobStatus.failed, "BAD_DEVICE_COUNTS"
        job.error_message = f"Прибор вернул результат «{bad}», а ожидались строки из {width} бит."
        job.error_params = {"key": str(bad), "expected": width}
    else:
        job.result = Result(job_id=job.id, counts={str(k): int(v) for k, v in (counts or {}).items()}, meta=meta)
        job.status = JobStatus.completed
    db.commit()
    return job
