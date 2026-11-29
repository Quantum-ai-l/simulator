"""Сквозные проверки GPU-вычислителей (ТЗ §3.1, §4.5). Запуск: QP_TEST_GPU=1 pytest tests/test_gpu.py"""

import os

import pytest

from .conftest import bell_ir, wait_job

pytestmark = pytest.mark.skipif(os.environ.get("QP_TEST_GPU") != "1", reason="нужен GPU: QP_TEST_GPU=1")


def ghz_ir(n: int) -> dict:
    ops = [{"id": "h", "gate": "h", "targets": [0], "column": 0}]
    ops += [{"id": f"c{i}", "gate": "cx", "controls": [i], "targets": [i + 1], "column": i + 1} for i in range(n - 1)]
    ops += [{"id": f"m{i}", "gate": "measure", "targets": [i], "clbits": [i], "column": n} for i in range(n)]
    return {"qregs": [{"name": "q", "size": n}], "cregs": [{"name": "c", "size": n}], "ops": ops}


@pytest.mark.parametrize("backend", ["aer_sv_gpu", "lightning_gpu"])
def test_bell_on_gpu(student, backend):
    r = student.post("/api/jobs", json={"ir": bell_ir(), "backend_id": backend, "shots": 2000})
    assert r.status_code == 201, r.text
    job = wait_job(student, r.json()["id"])
    assert job["status"] == "COMPLETED", job
    counts = job["result"]["counts"]
    assert set(counts) <= {"00", "11"}
    assert abs(counts.get("00", 0) / 2000 - 0.5) < 0.06
    sv = job["result"]["statevector"]
    assert sv[0][0] == pytest.approx(2**-0.5) and sv[3][0] == pytest.approx(2**-0.5)


@pytest.mark.parametrize("backend", ["aer_sv_gpu", "lightning_gpu"])
def test_bit_order_on_gpu(student, backend):
    ir = {
        "qregs": [{"name": "q", "size": 2}],
        "cregs": [{"name": "c", "size": 2}],
        "ops": [
            {"id": "x", "gate": "x", "targets": [0], "column": 0},
            {"id": "m0", "gate": "measure", "targets": [0], "clbits": [0], "column": 1},
            {"id": "m1", "gate": "measure", "targets": [1], "clbits": [1], "column": 1},
        ],
    }
    job = wait_job(student, student.post("/api/jobs", json={"ir": ir, "backend_id": backend, "shots": 50}).json()["id"])
    assert job["result"]["counts"] == {"01": 50}


def test_auto_picks_gpu_for_wide_circuit(student):
    r = student.post("/api/jobs", json={"ir": ghz_ir(22), "backend_id": "auto", "shots": 200})
    job = wait_job(student, r.json()["id"])
    assert job["status"] == "COMPLETED", job
    assert job["backend_id"] == "aer_sv_gpu"
    assert set(job["result"]["counts"]) == {"0" * 22, "1" * 22}


@pytest.mark.parametrize("backend", ["aer_sv_gpu", "lightning_gpu"])
def test_largest_circuit_fits(admin, backend):
    n = int(os.environ.get("QP_TEST_GPU_QUBITS", "28"))
    r = admin.post("/api/jobs", json={"ir": ghz_ir(n), "backend_id": backend, "shots": 100})
    assert r.status_code == 201, r.text
    job = wait_job(admin, r.json()["id"], timeout=300)
    assert job["status"] == "COMPLETED", job
    assert set(job["result"]["counts"]) == {"0" * n, "1" * n}


def test_gpu_memory_rejected_before_queue(admin):
    r = admin.post("/api/jobs", json={"ir": ghz_ir(31), "backend_id": "aer_sv_gpu", "shots": 10})
    assert r.status_code == 422
    detail = r.json()["detail"]
    assert detail["code"] == "MEMORY_LIMIT"
    assert detail["params"]["device"] == "GPU"
