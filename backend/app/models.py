"""Модель данных (ТЗ §4.3). Реализована часть таблиц, нужная для первого среза:
пользователи, квоты, схемы, задачи, результаты. Остальные (projects, api_keys,
ml_experiments, datasets, courses, audit_log) добавляются миграциями по мере фаз.
"""

import enum
import uuid
from datetime import datetime, timezone

from sqlalchemy import (
    Boolean,
    Enum,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base, JSONType, UTCDateTime


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def new_uuid() -> str:
    return str(uuid.uuid4())


class Role(str, enum.Enum):
    guest = "guest"
    student = "student"
    researcher = "researcher"
    instructor = "instructor"
    admin = "admin"


ROLE_RANK = {Role.guest: 0, Role.student: 1, Role.researcher: 2, Role.instructor: 2, Role.admin: 3}


class JobStatus(str, enum.Enum):
    created = "CREATED"
    validating = "VALIDATING"
    rejected = "REJECTED"
    queued = "QUEUED"
    transpiling = "TRANSPILING"
    running = "RUNNING"
    completed = "COMPLETED"
    failed = "FAILED"
    timeout = "TIMEOUT"
    cancelled = "CANCELLED"


TERMINAL_STATUSES = {
    JobStatus.rejected,
    JobStatus.completed,
    JobStatus.failed,
    JobStatus.timeout,
    JobStatus.cancelled,
}
ACTIVE_STATUSES = {JobStatus.queued, JobStatus.transpiling, JobStatus.running}


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    full_name: Mapped[str] = mapped_column(String(255), default="")
    role: Mapped[Role] = mapped_column(Enum(Role, native_enum=False, length=20), default=Role.student)
    organization: Mapped[str] = mapped_column(String(255), default="")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    last_login_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    # защита от подбора пароля по учётной записи, а не по IP: класс за общим NAT не мешает сам себе (E5)
    failed_logins: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    locked_until: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)

    quota: Mapped["Quota"] = relationship(back_populates="user", uselist=False, cascade="all, delete-orphan")


class Quota(Base):
    """Индивидуальные квоты. Создаются из значений роли при регистрации,
    дальше администратор меняет их без передеплоя (ТЗ §2)."""

    __tablename__ = "quotas"

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    max_qubits: Mapped[int] = mapped_column(Integer)
    max_shots_per_job: Mapped[int] = mapped_column(Integer)
    max_jobs_per_day: Mapped[int] = mapped_column(Integer)
    max_circuit_depth: Mapped[int] = mapped_column(Integer)
    gpu_seconds_per_day: Mapped[int] = mapped_column(Integer)
    remote_shots_per_month: Mapped[int] = mapped_column(Integer)
    max_job_runtime_sec: Mapped[int] = mapped_column(Integer)
    max_concurrent_jobs: Mapped[int] = mapped_column(Integer)
    assistant_messages_per_day: Mapped[int] = mapped_column(Integer, default=100, server_default="100")

    user: Mapped[User] = relationship(back_populates="quota")


class Circuit(Base):
    __tablename__ = "circuits"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(255))
    ir_json: Mapped[dict] = mapped_column(JSONType)
    n_qubits: Mapped[int] = mapped_column(Integer)
    depth: Mapped[int] = mapped_column(Integer, default=0)
    version: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


class Job(Base):
    __tablename__ = "jobs"
    __table_args__ = (
        Index("ix_jobs_user_status_submitted", "user_id", "status", "submitted_at"),
        Index("ix_jobs_status_priority_submitted", "status", "priority", "submitted_at"),
        UniqueConstraint("user_id", "idempotency_key", name="uq_jobs_user_idempotency"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    circuit_id: Mapped[int | None] = mapped_column(ForeignKey("circuits.id", ondelete="SET NULL"), nullable=True)
    backend_id: Mapped[str] = mapped_column(String(64))
    job_type: Mapped[str] = mapped_column(String(32), default="circuit_run")
    shots: Mapped[int] = mapped_column(Integer)
    priority: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[JobStatus] = mapped_column(
        Enum(JobStatus, native_enum=False, length=20), default=JobStatus.created
    )
    # Снимок IR на момент запуска: схема могла измениться после — нужна воспроизводимость.
    ir_json: Mapped[dict] = mapped_column(JSONType)
    params_json: Mapped[dict] = mapped_column(JSONType, default=dict)
    n_qubits: Mapped[int] = mapped_column(Integer, default=0)
    transpiled_qasm: Mapped[str | None] = mapped_column(Text, nullable=True)
    transpile_metrics: Mapped[dict | None] = mapped_column(JSONType, nullable=True)
    provider_job_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    error_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Подстановки для перевода ошибки на фронтенде (error_code — ключ перевода).
    error_params: Mapped[dict | None] = mapped_column(JSONType, nullable=True)
    warnings: Mapped[list | None] = mapped_column(JSONType, nullable=True)
    idempotency_key: Mapped[str | None] = mapped_column(String(128), nullable=True)
    submitted_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    started_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    runtime_ms: Mapped[float | None] = mapped_column(Float, nullable=True)
    retry_count: Mapped[int] = mapped_column(Integer, default=0)

    result: Mapped["Result | None"] = relationship(back_populates="job", uselist=False, cascade="all, delete-orphan")


class Result(Base):
    __tablename__ = "results"

    job_id: Mapped[str] = mapped_column(ForeignKey("jobs.id", ondelete="CASCADE"), primary_key=True)
    counts: Mapped[dict | None] = mapped_column(JSONType, nullable=True)
    # Для малых схем — амплитуды прямо в БД; большие векторы пойдут в MinIO (statevector_uri).
    statevector: Mapped[list | None] = mapped_column(JSONType, nullable=True)
    statevector_uri: Mapped[str | None] = mapped_column(String(512), nullable=True)
    meta: Mapped[dict] = mapped_column("metadata", JSONType, default=dict)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)

    job: Mapped[Job] = relationship(back_populates="result")


class RefreshToken(Base):
    """Выданные refresh-токены — для ротации и отзыва (ТЗ §8.2 п.6)."""

    __tablename__ = "refresh_tokens"

    jti: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime)
    revoked_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)


class AssistantLog(Base):
    """Журнал обращений к помощнику: квота сообщений и статистика для отчёта (текст вопросов не хранится)."""

    __tablename__ = "assistant_log"
    __table_args__ = (Index("ix_assistant_log_user_created", "user_id", "created_at"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    provider: Mapped[str] = mapped_column(String(20))
    fallback: Mapped[bool] = mapped_column(Boolean, default=False)
    question_chars: Mapped[int] = mapped_column(Integer, default=0)
    answer_chars: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class DeviceStatus(Base):
    """Статус реального прибора, который публикует агент (online/busy/offline/calibrating)."""

    __tablename__ = "device_status"

    backend_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    status: Mapped[str] = mapped_column(String(20))
    details: Mapped[dict] = mapped_column(JSONType, default=dict)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
