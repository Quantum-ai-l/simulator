"""Лабораторные службы: ежедневная калибровка приборов, бронь приборов, идеальные распределения для проверки заданий."""

from __future__ import annotations

import logging
import math
import threading
from datetime import datetime, timedelta

from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..backends.registry import get_backend, get_registry
from ..config import get_settings
from ..db import SessionLocal
from ..ir import parse_ir
from ..models import (
    TERMINAL_STATUSES,
    CalibrationRun,
    Job,
    JobStatus,
    Reservation,
    Role,
    User,
    utcnow,
)

log = logging.getLogger(__name__)

# ---------- идеальное распределение схемы ----------


def ideal_probs(ir_data: dict) -> dict[str, float]:
    """Точные вероятности исходов (ключи — битовые строки классических регистров, как у counts)."""
    from qiskit.quantum_info import Statevector

    from ..ir import ir_to_qiskit

    ir = parse_ir(ir_data)
    qc = ir_to_qiskit(ir, bind=True, auto_measure=True)
    width = qc.num_clbits
    meas = {}  # clbit → qubit (последнее измерение побеждает)
    body = qc.copy_empty_like()
    for inst in qc.data:
        if inst.operation.name == "measure":
            meas[qc.find_bit(inst.clbits[0]).index] = qc.find_bit(inst.qubits[0]).index
        elif inst.operation.name != "barrier":
            body.append(inst)
    body.remove_final_measurements(inplace=True)
    probs = Statevector(body).probabilities_dict(qargs=[meas[c] for c in sorted(meas)]) if meas else {"": 1.0}
    order = sorted(meas)
    out: dict[str, float] = {}
    for key, p in probs.items():
        if p < 1e-12:
            continue
        bits = ["0"] * width
        for i, c in enumerate(order):  # key: правый символ — первый qarg
            bits[width - 1 - c] = key[len(key) - 1 - i]
        k = "".join(bits)
        out[k] = out.get(k, 0.0) + float(p)
    return out


def normalize(counts: dict) -> dict[str, float]:
    total = sum(counts.values()) or 1
    return {str(k): v / total for k, v in counts.items()}


def tvd(p: dict[str, float], q: dict[str, float]) -> float:
    return 0.5 * sum(abs(p.get(k, 0.0) - q.get(k, 0.0)) for k in set(p) | set(q))


def hellinger_fidelity(p: dict[str, float], q: dict[str, float]) -> float:
    return sum(math.sqrt(p.get(k, 0.0) * q.get(k, 0.0)) for k in set(p) | set(q)) ** 2


# ---------- калибровка ----------

BELL_IR = {
    "version": "1.0", "qregs": [{"name": "q", "size": 2}], "cregs": [{"name": "c", "size": 2}],
    "ops": [
        {"id": "h", "gate": "h", "targets": [0], "column": 0},
        {"id": "cx", "gate": "cx", "targets": [1], "controls": [0], "column": 1},
        {"id": "m0", "gate": "measure", "targets": [0], "clbits": [0], "column": 2},
        {"id": "m1", "gate": "measure", "targets": [1], "clbits": [1], "column": 2},
    ],
}
BELL_IDEAL = {"00": 0.5, "11": 0.5}
FIDELITY_WARN = 0.9


def calibrated_backends() -> list[str]:
    """Реальные приборы SpinQ (по одному, не пул) и эмулятор Gemini — для сравнения «прибор против эмулятора»."""
    out = [b.id for b in get_registry().values() if b.queue == "spinq" and getattr(b, "pool", None)]
    if get_backend("qazsim_gemini") is not None:
        out.append("qazsim_gemini")
    return out


def _system_user(db: Session) -> User | None:
    return db.scalar(select(User).where(User.role == Role.admin, User.is_active.is_(True)).order_by(User.id).limit(1))


def start_run(db: Session, backend_id: str, slot: str, user: User | None = None) -> CalibrationRun | None:
    """Создаёт запись калибровки и задачу. None — такой слот уже есть (другой воркер успел раньше)."""
    from .jobs import Rejection, submit_job

    run = CalibrationRun(backend_id=backend_id, slot=slot)
    db.add(run)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        return None
    user = user or _system_user(db)
    if user is None:
        run.status, run.error, run.finished_at = "FAILED", "NO_ADMIN", utcnow()
        db.commit()
        return run
    try:
        job = submit_job(db, user, ir_data=BELL_IR, backend_id=backend_id, shots=1024, job_type="calibration")
        run.job_id = job.id
    except Rejection as exc:
        run.status, run.error, run.finished_at = "FAILED", exc.code, utcnow()
    db.commit()
    return run


def refresh(db: Session, run: CalibrationRun) -> CalibrationRun:
    """Дописывает результат, когда задача калибровки завершилась."""
    if run.status != "QUEUED" or not run.job_id:
        return run
    job = db.get(Job, run.job_id)
    if job is None:
        run.status, run.error, run.finished_at = "FAILED", "JOB_DELETED", utcnow()
    elif job.status == JobStatus.completed and job.result and job.result.counts:
        p = normalize(job.result.counts)
        run.counts, run.fidelity, run.tvd = job.result.counts, round(hellinger_fidelity(p, BELL_IDEAL), 5), round(tvd(p, BELL_IDEAL), 5)
        run.status, run.finished_at = "COMPLETED", job.finished_at or utcnow()
    elif job.status in TERMINAL_STATUSES:
        run.status, run.error, run.finished_at = "FAILED", job.error_code or job.status.value, job.finished_at or utcnow()
    else:
        return run
    db.commit()
    return run


def ensure_daily(db: Session, now: datetime | None = None) -> int:
    """Раз в сутки (после часа QP_CALIBRATION_HOUR по UTC) — по одной проверке на прибор. Возвращает число новых."""
    now = now or utcnow()
    if now.hour < get_settings().calibration_hour_utc:
        return 0
    slot = now.date().isoformat()
    made = 0
    from .jobs import cancel_job

    for bid in calibrated_backends():
        # агент был офлайн — вчерашняя проверка так и стоит в очереди: снимаем её, чтобы не копились старые
        for old in db.scalars(select(CalibrationRun).where(CalibrationRun.backend_id == bid, CalibrationRun.status == "QUEUED",
                                                           CalibrationRun.slot < slot, ~CalibrationRun.slot.contains("T"))):
            job = db.get(Job, old.job_id) if old.job_id else None
            if job is not None and job.status not in TERMINAL_STATUSES:
                cancel_job(db, job)
            old.status, old.error, old.finished_at = "FAILED", "SKIPPED_OFFLINE", utcnow()
            db.commit()
        exists = db.scalar(select(CalibrationRun.id).where(CalibrationRun.backend_id == bid, CalibrationRun.slot == slot))
        if exists is None and start_run(db, bid, slot) is not None:
            made += 1
    return made


_started = False


def start_scheduler() -> None:
    """Фоновый поток в процессе API. Несколько воркеров uvicorn не создадут дубликатов: слот уникален в БД."""
    global _started
    if _started or not get_settings().calibration_enabled:
        return
    _started = True

    def loop():
        import time

        while True:
            try:
                with SessionLocal() as db:
                    ensure_daily(db)
                    for run in db.scalars(select(CalibrationRun).where(CalibrationRun.status == "QUEUED")):
                        refresh(db, run)
            except Exception:  # noqa: BLE001
                log.exception("calibration scheduler")
            time.sleep(600)

    threading.Thread(target=loop, name="qp-calibration", daemon=True).start()


# ---------- бронь ----------

MAX_RESERVATION = timedelta(hours=4)


def active_reservations(db: Session, backend_id: str, at: datetime | None = None) -> list[Reservation]:
    """Брони, действующие сейчас для прибора: на сам прибор и на весь пул SpinQ."""
    at = at or utcnow()
    from .jobs import POOL_ID

    ids = {backend_id, POOL_ID} if backend_id.startswith("spinq") else {backend_id}
    return list(db.scalars(select(Reservation).where(Reservation.backend_id.in_(ids), Reservation.starts_at <= at, Reservation.ends_at > at)))


def may_use(db: Session, user_id: int, backend_id: str, job_type: str = "circuit_run") -> Reservation | None:
    """None — можно; иначе бронь, которая мешает."""
    if job_type == "calibration":
        return None
    for r in active_reservations(db, backend_id):
        if user_id != r.user_id:
            return r
    return None


def overlaps(db: Session, backend_id: str, start: datetime, end: datetime, skip_id: int | None = None) -> Reservation | None:
    from .jobs import POOL_ID

    q = select(Reservation).where(Reservation.starts_at < end, Reservation.ends_at > start)
    if backend_id == POOL_ID:
        q = q.where(Reservation.backend_id.like("spinq%"))
    else:
        q = q.where(or_(Reservation.backend_id == backend_id, Reservation.backend_id == POOL_ID))
    if skip_id:
        q = q.where(Reservation.id != skip_id)
    return db.scalar(q.limit(1))


def blocking_reservation(db: Session, user_id: int, backend_id: str, job_type: str = "circuit_run") -> Reservation | None:
    """Для пула SpinQ задача не принимается, только если заняты все приборы; для прибора — если занят он."""
    from .jobs import POOL_ID

    if backend_id != POOL_ID:
        return may_use(db, user_id, backend_id, job_type)
    devices = [b.id for b in get_registry().values() if getattr(b, "pool", None) == POOL_ID]
    blocks = [may_use(db, user_id, d, job_type) for d in devices]
    return blocks[0] if devices and all(blocks) else None
