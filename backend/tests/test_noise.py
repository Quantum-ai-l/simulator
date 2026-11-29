import pytest

from app.backends.noise import PRESETS, normalize

from .conftest import bell_ir, wait_job

NOISY = {"preset": "custom", "p1": 0.0, "p2": 0.1, "readout": 0.03}


def test_preset_expands_to_numbers():
    assert normalize({"preset": "nisq"}) == {"preset": "nisq", **PRESETS["nisq"]}
    assert normalize({"preset": "custom", "p1": 0, "p2": 0, "readout": 0}) is None
    assert normalize(None) is None


@pytest.mark.parametrize("method", ["statevector", "density_matrix"])
def test_noisy_bell_gives_odd_parity(student, method):
    body = {"ir": bell_ir(), "backend_id": "aer_sv_cpu", "shots": 4000,
            "options": {"method": method, "noise": NOISY, "seed_simulator": 11, "seed_transpiler": 5}}
    r = student.post("/api/jobs", json=body)
    assert r.status_code == 201, r.text
    job = wait_job(student, r.json()["id"])
    assert job["status"] == "COMPLETED", job
    counts = job["result"]["counts"]
    odd = (counts.get("01", 0) + counts.get("10", 0)) / 4000
    # CX ошибается в 10% случаев, половина из них меняет чётность (5%), плюс два считывания по 3% — около 10,5%.
    assert 0.07 < odd < 0.14, counts
    assert job["result"]["meta"]["noise"] == NOISY
    assert set(job["transpile_metrics"]["after"]["basis"]) <= {"u", "cx"}


def test_zero_noise_is_ideal(student):
    body = {"ir": bell_ir(), "backend_id": "aer_sv_cpu", "shots": 500,
            "options": {"noise": {"preset": "custom", "p1": 0, "p2": 0, "readout": 0}}}
    job = wait_job(student, student.post("/api/jobs", json=body).json()["id"])
    assert set(job["result"]["counts"]) <= {"00", "11"}
    assert "noise" not in job["result"]["meta"]
    assert job["options"]["noise"] is None


@pytest.mark.parametrize("backend", ["lightning_qubit", "spinq_1"])
def test_noise_only_on_aer(student, backend):
    r = student.post("/api/jobs", json={"ir": bell_ir(), "backend_id": backend, "options": {"noise": {"preset": "nisq"}}})
    assert r.status_code == 422
    assert r.json()["detail"]["code"] == "NOISE_UNSUPPORTED"


def test_noise_needs_statevector_or_density(student):
    r = student.post("/api/jobs", json={"ir": bell_ir(), "backend_id": "aer_sv_cpu",
                                        "options": {"method": "stabilizer", "noise": {"preset": "nisq"}}})
    assert r.json()["detail"]["code"] == "NOISE_METHOD"


def test_noise_probability_bounds(student):
    r = student.post("/api/jobs", json={"ir": bell_ir(), "options": {"noise": {"p2": 0.9}}})
    assert r.status_code == 422


def test_wide_noisy_statevector_warns(student):
    n = 17
    ops = [{"id": "h", "gate": "h", "targets": [0], "column": 0}]
    ops += [{"id": f"c{i}", "gate": "cx", "controls": [i], "targets": [i + 1], "column": i + 1} for i in range(n - 1)]
    ir = {"qregs": [{"name": "q", "size": n}], "ops": ops}
    r = student.post("/api/jobs", json={"ir": ir, "backend_id": "aer_sv_cpu", "shots": 10,
                                        "options": {"noise": {"preset": "nisq"}}})
    assert r.status_code == 201, r.text
    assert [w["code"] for w in r.json()["warnings"]] == ["NOISE_SLOW"]
    assert wait_job(student, r.json()["id"])["status"] == "COMPLETED"
