import uuid

import pytest

from app.cli import create_user

from .conftest import bell_ir, wait_job

AGENT = {"Authorization": "Bearer test-agent-token"}


def test_register_login_me(client):
    r = client.post("/api/auth/register", json={"email": "new@example.com", "password": "password123"})
    assert r.status_code == 201, r.text
    me = client.get("/api/auth/me").json()
    assert me["user"]["role"] == "student"
    assert me["quota"]["max_qubits"] == 24


def test_requires_login(client):
    assert client.get("/api/jobs").status_code == 401


def test_refresh_rotation_and_reuse_detection(student):
    old = student.cookies.get("qp_refresh")
    assert student.post("/api/auth/refresh").status_code == 200
    new = student.cookies.get("qp_refresh")
    assert new != old
    # Повтор уже ротированного токена → отзываются все сессии, включая новую.
    assert student.post("/api/auth/refresh", headers={"Cookie": f"qp_refresh={old}"}).status_code == 401
    assert student.post("/api/auth/refresh", headers={"Cookie": f"qp_refresh={new}"}).status_code == 401


@pytest.mark.parametrize("backend", ["aer_sv_cpu", "lightning_qubit"])
def test_bell_run(student, backend):
    r = student.post("/api/jobs", json={"ir": bell_ir(), "backend_id": backend, "shots": 2000})
    assert r.status_code == 201, r.text
    job = wait_job(student, r.json()["id"])
    assert job["status"] == "COMPLETED", job
    counts = job["result"]["counts"]
    assert set(counts) <= {"00", "11"}
    assert abs(counts.get("00", 0) / 2000 - 0.5) < 0.06
    assert job["transpile_metrics"]["before"]["two_qubit_gates"] == 1
    sv = job["result"]["statevector"]
    assert sv[0][0] == pytest.approx(2**-0.5) and sv[3][0] == pytest.approx(2**-0.5)
    assert job["options"]["seed_transpiler"] is not None


@pytest.mark.parametrize("backend", ["aer_sv_cpu", "lightning_qubit"])
@pytest.mark.parametrize("clbit_for_q0, expected", [(0, "01"), (1, "10")])
def test_bit_order_matches_qiskit(student, backend, clbit_for_q0, expected):
    ir = {
        "qregs": [{"name": "q", "size": 2}],
        "cregs": [{"name": "c", "size": 2}],
        "ops": [
            {"id": "x", "gate": "x", "targets": [0], "column": 0},
            {"id": "m0", "gate": "measure", "targets": [0], "clbits": [clbit_for_q0], "column": 1},
            {"id": "m1", "gate": "measure", "targets": [1], "clbits": [1 - clbit_for_q0], "column": 1},
        ],
    }
    r = student.post("/api/jobs", json={"ir": ir, "backend_id": backend, "shots": 50})
    job = wait_job(student, r.json()["id"])
    assert job["result"]["counts"] == {expected: 50}


def test_same_seed_reproducible(student):
    body = {"ir": bell_ir(), "backend_id": "aer_sv_cpu", "shots": 500,
            "options": {"seed_simulator": 7, "seed_transpiler": 3}}
    a = wait_job(student, student.post("/api/jobs", json=body).json()["id"])
    b = wait_job(student, student.post("/api/jobs", json=body).json()["id"])
    assert a["result"]["counts"] == b["result"]["counts"]


def test_memory_rejected_before_queue(admin):
    ir = {"qregs": [{"name": "q", "size": 34}], "ops": [{"id": "h", "gate": "h", "targets": [0], "column": 0}]}
    r = admin.post("/api/jobs", json={"ir": ir, "backend_id": "aer_sv_cpu", "shots": 10})
    assert r.status_code == 422
    detail = r.json()["detail"]
    assert detail["code"] == "MEMORY_LIMIT"
    assert "Схема на 34 кубита требует 256 ГБ памяти" in detail["message"]
    assert admin.get(f"/api/jobs/{detail['job_id']}").json()["status"] == "REJECTED"


def test_mps_allows_wide_circuit(admin):
    ops = [{"id": "h", "gate": "h", "targets": [0], "column": 0}]
    ops += [{"id": f"c{i}", "gate": "cx", "controls": [i], "targets": [i + 1], "column": i + 1} for i in range(39)]
    ir = {"qregs": [{"name": "q", "size": 40}], "ops": ops}
    r = admin.post("/api/jobs", json={"ir": ir, "backend_id": "aer_sv_cpu", "shots": 100,
                                      "options": {"method": "matrix_product_state"}})
    job = wait_job(admin, r.json()["id"])
    assert job["status"] == "COMPLETED", job
    assert set(job["result"]["counts"]) == {"0" * 40, "1" * 40}


def test_student_quota_qubits(student):
    ir = {"qregs": [{"name": "q", "size": 25}], "ops": []}
    r = student.post("/api/jobs", json={"ir": ir, "backend_id": "aer_sv_cpu"})
    assert r.json()["detail"]["code"] == "QUOTA_QUBITS"


def test_stabilizer_rejects_non_clifford(student):
    ir = bell_ir()
    ir["ops"].append({"id": "t", "gate": "t", "targets": [0], "column": 3})
    r = student.post("/api/jobs", json={"ir": ir, "options": {"method": "stabilizer"}})
    assert r.json()["detail"]["code"] == "NOT_CLIFFORD"


def test_idempotency(student):
    body = {"ir": bell_ir(), "backend_id": "aer_sv_cpu", "shots": 10, "idempotency_key": "k1"}
    a = student.post("/api/jobs", json=body).json()
    b = student.post("/api/jobs", json=body).json()
    assert a["id"] == b["id"]


def test_circuit_crud(student):
    r = student.post("/api/circuits", json={"name": "Белл", "ir": bell_ir()})
    assert r.status_code == 201, r.text
    cid = r.json()["id"]
    r = student.put(f"/api/circuits/{cid}", json={"name": "Белл 2", "ir": bell_ir(measure=False)})
    assert r.json()["version"] == 2
    assert [c["id"] for c in student.get("/api/circuits").json()] == [cid]
    assert student.delete(f"/api/circuits/{cid}").status_code == 204


def test_spinq_agent_flow_with_digital_twin(student, client):
    assert client.post("/api/agent/heartbeat", json={"device_id": "spinq_1", "status": "online"}, headers=AGENT).status_code == 204
    spinq = next(b for b in student.get("/api/backends").json() if b["id"] == "spinq_1")
    assert spinq["status"] == "online" and spinq["allowed"]

    r = student.post("/api/jobs", json={"ir": bell_ir(), "backend_id": "spinq_1", "shots": 1000})
    assert r.status_code == 201, r.text
    job = r.json()
    assert job["twin_job_id"]

    claim = client.post("/api/agent/claim", json={"device_id": "spinq_1"}, headers=AGENT)
    assert claim.status_code == 200
    payload = claim.json()
    assert payload["job_id"] == job["id"] and "OPENQASM 2.0" in payload["qasm2"]
    assert client.post("/api/agent/claim", json={"device_id": "spinq_1"}, headers=AGENT).status_code == 204

    r = client.post(f"/api/agent/jobs/{job['id']}/result", json={"counts": {"00": 480, "11": 470, "01": 50}}, headers=AGENT)
    assert r.json()["status"] == "COMPLETED"
    done = wait_job(student, job["id"])
    assert done["result"]["counts"]["01"] == 50
    assert done["transpile_metrics"] is not None
    twin = wait_job(student, job["twin_job_id"])
    assert twin["status"] == "COMPLETED" and twin["twin_of"] == job["id"]


def test_agent_counts_must_match_circuit_width(student, client):
    job = student.post("/api/jobs", json={"ir": bell_ir(), "backend_id": "spinq_1", "shots": 100}).json()
    assert client.post("/api/agent/claim", json={"device_id": "spinq_1"}, headers=AGENT).json()["job_id"] == job["id"]
    client.post(f"/api/agent/jobs/{job['id']}/result", json={"counts": {"000": 100}}, headers=AGENT)
    done = wait_job(student, job["id"])
    assert done["status"] == "FAILED"
    assert done["error_code"] == "BAD_DEVICE_COUNTS"
    assert done["error_params"] == {"key": "000", "expected": 2}


def test_spinq_rejects_wide_circuit(student):
    ir = {"qregs": [{"name": "q", "size": 3}], "ops": [{"id": "h", "gate": "h", "targets": [2], "column": 0}]}
    r = student.post("/api/jobs", json={"ir": ir, "backend_id": "spinq_1"})
    detail = r.json()["detail"]
    assert detail["code"] == "QUBIT_LIMIT"
    assert detail["params"] == {"backend": "SpinQ ЯМР №1", "max": 2, "n": 3}


def test_spinq_trims_idle_trailing_wires(student):
    # Редактор по умолчанию даёт 3 провода; пустой q[2] не должен мешать 2-кубитному прибору.
    ir = bell_ir()
    ir["qregs"][0]["size"] = 3
    ir["cregs"][0]["size"] = 3
    r = student.post("/api/jobs", json={"ir": ir, "backend_id": "spinq_1", "shots": 100})
    assert r.status_code == 201, r.text
    job = r.json()
    assert job["n_qubits"] == 2
    assert [w["code"] for w in job["warnings"]] == ["IDLE_QUBITS_TRIMMED"]
    assert job["warnings"][0]["params"] == {"n": 1}


def test_rejection_carries_params_for_translation(admin):
    ir = {"qregs": [{"name": "q", "size": 34}], "ops": [{"id": "h", "gate": "h", "targets": [0], "column": 0}]}
    detail = admin.post("/api/jobs", json={"ir": ir, "backend_id": "aer_sv_cpu"}).json()["detail"]
    assert detail["params"]["need_bytes"] == 2**34 * 16
    assert detail["params"]["device"] == "CPU"
    job = admin.get(f"/api/jobs/{detail['job_id']}").json()
    assert job["error_params"]["n"] == 34


def test_http_errors_have_codes(client):
    r = client.post("/api/auth/login", json={"email": "nobody@example.com", "password": "wrong-pass"})
    assert r.status_code == 401
    assert r.json()["detail"]["code"] == "BAD_CREDENTIALS"
    assert client.get("/api/jobs").json()["detail"]["code"] == "UNAUTHORIZED"


def test_login_lockout_is_per_account(client):
    # 5 неверных паролей закрывают вход в эту учётную запись, даже с верным паролем; соседям с того же IP — нет (E5)
    victim, neighbour = (f"lock-{uuid.uuid4().hex[:8]}@example.com" for _ in range(2))
    create_user(victim, "password123", "student", "")
    create_user(neighbour, "password123", "student", "")
    for _ in range(5):
        assert client.post("/api/auth/login", json={"email": victim, "password": "wrong-pass"}).status_code == 401
    r = client.post("/api/auth/login", json={"email": victim, "password": "password123"})
    assert r.status_code == 429
    assert r.json()["detail"]["code"] == "LOGIN_LOCKED"
    assert r.json()["detail"]["params"]["minutes"] == 5
    assert client.post("/api/auth/login", json={"email": neighbour, "password": "password123"}).status_code == 200


def test_datetimes_are_utc_aware(student):
    job = student.post("/api/jobs", json={"ir": bell_ir(), "backend_id": "aer_sv_cpu", "shots": 10}).json()
    assert job["submitted_at"].endswith("+00:00")


def test_agent_requires_token(client):
    assert client.post("/api/agent/claim", json={"device_id": "spinq_1"}).status_code == 401


def test_admin_changes_quota_without_restart(admin, client):
    users = admin.get("/api/admin/users").json()
    target = next(u for u in users if u["user"]["role"] == "student")
    r = admin.patch(f"/api/admin/users/{target['user']['id']}", json={"quota": {"max_qubits": 5}})
    assert r.json()["quota"]["max_qubits"] == 5


def test_lightning_cpu_memory_includes_sampling_overhead(admin):
    # QP_CPU_MEMORY_GB=16 → 12,8 ГиБ: вектора на 29 кубитов (8 ГиБ) Aer хватает, Lightning CPU — нет (пик ≈ 3 вектора)
    from app.backends.registry import get_registry

    reg = get_registry()
    assert reg["aer_sv_cpu"].n_qubits == 29
    assert reg["lightning_qubit"].n_qubits == 28  # 3 × 4 ГиБ ≤ 12,8 ГиБ
    ir = {"qregs": [{"name": "q", "size": 29}], "ops": [{"id": "h", "gate": "h", "targets": [0], "column": 0}]}
    r = admin.post("/api/jobs", json={"ir": ir, "backend_id": "lightning_qubit", "shots": 10})
    assert r.status_code == 422
    assert r.json()["detail"]["code"] == "MEMORY_LIMIT"


@pytest.mark.parametrize("backend", ["aer_sv_cpu", "lightning_qubit"])
def test_initialize_runs_on_simulators(student, backend):
    # |01⟩ в порядке Qiskit: q0 = 1, q1 = 0 — проверяет и нормировку, и порядок амплитуд
    ir = {
        "qregs": [{"name": "q", "size": 2}],
        "cregs": [{"name": "c", "size": 2}],
        "ops": [
            {"id": "init", "gate": "initialize", "targets": [0, 1], "params": [0, 1, 0, 0], "column": 0},
            {"id": "m0", "gate": "measure", "targets": [0], "clbits": [0], "column": 1},
            {"id": "m1", "gate": "measure", "targets": [1], "clbits": [1], "column": 1},
        ],
    }
    job = wait_job(student, student.post("/api/jobs", json={"ir": ir, "backend_id": backend, "shots": 100}).json()["id"])
    assert job["status"] == "COMPLETED", job
    assert job["result"]["counts"] == {"01": 100}


def test_qaoa_maxcut_example_finds_optimal_cuts(student):
    """Та же схема, что пример qaoa_maxcut в редакторе: оптимальные разрезы 0101 и 1010 — больше половины запусков."""
    edges = [(0, 1), (1, 2), (2, 3), (3, 0)]
    ops = [{"id": f"h{q}", "gate": "h", "targets": [q], "column": 0} for q in range(4)]
    ops += [{"id": f"zz{k}", "gate": "rzz", "targets": [i, j], "params": [{"expr": "2*gamma"}], "column": 1 + k}
            for k, (i, j) in enumerate(edges)]
    ops += [{"id": f"rx{q}", "gate": "rx", "targets": [q], "params": [{"expr": "2*beta"}], "column": 5} for q in range(4)]
    ops += [{"id": f"m{q}", "gate": "measure", "targets": [q], "clbits": [q], "column": 6} for q in range(4)]
    ir = {
        "qregs": [{"name": "q", "size": 4}], "cregs": [{"name": "c", "size": 4}], "ops": ops,
        "parameters": [{"name": "gamma", "role": "trainable", "value": 1.152}, {"name": "beta", "role": "trainable", "value": 1.99}],
    }
    body = {"ir": ir, "backend_id": "aer_sv_cpu", "shots": 4000, "options": {"seed_simulator": 1}}
    job = wait_job(student, student.post("/api/jobs", json=body).json()["id"])
    counts = job["result"]["counts"]
    assert (counts.get("0101", 0) + counts.get("1010", 0)) / 4000 > 0.5


def test_template_block_survives_save(student):
    ir = bell_ir()
    for op in ir["ops"][:2]:
        op["group"] = "blk1"
    ir["templates"] = [{"id": "blk1", "name": "bell", "label": "Bell", "collapsed": True}]
    cid = student.post("/api/circuits", json={"name": "Блок", "ir": ir}).json()["id"]
    saved = student.get(f"/api/circuits/{cid}").json()["ir"]
    assert [op["group"] for op in saved["ops"]] == ["blk1", "blk1", None, None]
    assert saved["templates"] == ir["templates"]
