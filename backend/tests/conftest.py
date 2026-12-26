import os
import tempfile
import time
import uuid

_tmp = tempfile.mkdtemp(prefix="qplatform-test-")
os.environ.update(
    QP_DATABASE_URL=f"sqlite:///{_tmp}/test.db",
    QP_QUEUE_MODE="inline",
    QP_SPINQ_ENABLED="true",
    QP_SPINQ_DEVICES="spinq_1",
    QP_AGENT_TOKEN="test-agent-token",
    # тесты не зависят от backend/.env и запущенной Ollama
    QP_ASSISTANT_PROVIDER="offline",
    QP_CALIBRATION_ENABLED="false",
    QP_AUTH_RATE_PER_MIN="1000000",
)
# GPU-тесты (tests/test_gpu.py) — только на машине с NVIDIA и GPU-пакетами: QP_TEST_GPU=1 pytest
if os.environ.get("QP_TEST_GPU") == "1":
    os.environ.update(QP_GPU_ENABLED="true", QP_GPU_MEMORY_GB=os.environ.get("QP_GPU_MEMORY_GB", "16"))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.cli import create_user  # noqa: E402
from app.db import Base, engine  # noqa: E402
from app.main import app  # noqa: E402

Base.metadata.create_all(engine)

TERMINAL = {"COMPLETED", "FAILED", "TIMEOUT", "CANCELLED", "REJECTED"}


def bell_ir(measure: bool = True) -> dict:
    ops = [
        {"id": "op1", "gate": "h", "targets": [0], "column": 0},
        {"id": "op2", "gate": "cx", "targets": [1], "controls": [0], "column": 1},
    ]
    if measure:
        ops += [
            {"id": "m0", "gate": "measure", "targets": [0], "clbits": [0], "column": 2},
            {"id": "m1", "gate": "measure", "targets": [1], "clbits": [1], "column": 2},
        ]
    return {"version": "1.0", "qregs": [{"name": "q", "size": 2}], "cregs": [{"name": "c", "size": 2}], "ops": ops}


@pytest.fixture()
def client():
    with TestClient(app) as c:
        yield c


def _login(client: TestClient, role: str) -> TestClient:
    email = f"{role}-{uuid.uuid4().hex[:8]}@example.com"
    create_user(email, "password123", role, role)
    r = client.post("/api/auth/login", json={"email": email, "password": "password123"})
    assert r.status_code == 200, r.text
    return client


@pytest.fixture()
def member(client):
    return _login(client, "researcher")


@pytest.fixture()
def admin(client):
    return _login(client, "admin")


def wait_job(client: TestClient, job_id: str, timeout: float = 60) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        job = client.get(f"/api/jobs/{job_id}").json()
        if job["status"] in TERMINAL:
            return job
        time.sleep(0.1)
    raise AssertionError(f"job {job_id} не завершилась: {job['status']}")


@pytest.fixture(autouse=True)
def _reset_auth_limiter():
    """Лимитер входа держит состояние в памяти процесса — между тестами его сбрасываем."""
    from app.middleware import auth_limiter

    auth_limiter.reset()
    yield
