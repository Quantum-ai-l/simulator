from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field


class RegisterIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    full_name: str = Field(default="", max_length=255)


class LoginIn(BaseModel):
    email: EmailStr
    password: str = Field(max_length=128)


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    email: str
    full_name: str
    role: str
    organization: str
    is_active: bool


class CircuitIn(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    ir: dict


class QasmImportIn(BaseModel):
    qasm: str = Field(min_length=1, max_length=200_000)


class CircuitSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    n_qubits: int
    depth: int
    version: int
    updated_at: datetime


class CircuitOut(CircuitSummary):
    ir: dict


class NoiseIn(BaseModel):
    """Модель шума Aer: пресет или свои вероятности ошибок (см. backends/noise.py)."""

    preset: Literal["nisq", "custom"] = "custom"
    p1: float = Field(default=0.0, ge=0, le=0.5)
    p2: float = Field(default=0.0, ge=0, le=0.5)
    readout: float = Field(default=0.0, ge=0, le=0.5)


class RunOptionsIn(BaseModel):
    method: Literal["statevector", "density_matrix", "matrix_product_state", "stabilizer"] = "statevector"
    optimization_level: int | None = Field(default=None, ge=0, le=3)
    seed_transpiler: int | None = Field(default=None, ge=0, lt=2**31)
    seed_simulator: int | None = Field(default=None, ge=0, lt=2**31)
    noise: NoiseIn | None = None


class JobIn(BaseModel):
    ir: dict
    backend_id: str = Field(default="auto", max_length=64)
    shots: int = Field(default=1024, ge=1)
    options: RunOptionsIn = RunOptionsIn()
    circuit_id: int | None = None
    idempotency_key: str | None = Field(default=None, max_length=128)


class QuotaPatch(BaseModel):
    max_qubits: int | None = Field(default=None, ge=1, le=64)
    max_shots_per_job: int | None = Field(default=None, ge=1)
    max_jobs_per_day: int | None = Field(default=None, ge=0)
    max_circuit_depth: int | None = Field(default=None, ge=1)
    gpu_seconds_per_day: int | None = Field(default=None, ge=0)
    remote_shots_per_month: int | None = Field(default=None, ge=0)
    max_job_runtime_sec: int | None = Field(default=None, ge=1)
    max_concurrent_jobs: int | None = Field(default=None, ge=1)
    assistant_messages_per_day: int | None = Field(default=None, ge=0)


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=4000)


class ChatContext(BaseModel):
    page: str | None = Field(default=None, max_length=32)
    ir: dict | None = None
    job_id: str | None = Field(default=None, max_length=36)


class ChatIn(BaseModel):
    messages: list[ChatMessage] = Field(min_length=1, max_length=40)
    lang: Literal["ru", "en", "kk"] = "ru"
    context: ChatContext = ChatContext()


class UserPatch(BaseModel):
    role: Literal["guest", "student", "researcher", "instructor", "admin"] | None = None
    is_active: bool | None = None
    quota: QuotaPatch | None = None


class AgentHeartbeat(BaseModel):
    device_id: str = Field(max_length=64)
    status: Literal["online", "busy", "offline", "calibrating"]
    details: dict = {}


class AgentClaim(BaseModel):
    device_id: str = Field(max_length=64)


class AgentResult(BaseModel):
    counts: dict[str, int] | None = None
    error: str | None = Field(default=None, max_length=2000)
    meta: dict = {}
