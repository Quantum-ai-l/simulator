import uuid

import pytest

from app.cli import create_user

from .conftest import _login, bell_ir, wait_job

AGENT = {"Authorization": "Bearer test-agent-token"}


def test_register_login_me(client):
    r = client.post("/api/auth/register", json={"email": "new@example.com", "password": "password123"})
    assert r.status_code == 201, r.text
    me = client.get("/api/auth/me").json()
    assert me["user"]["role"] == "guest"
    assert me["quota"]["max_qubits"] == 8


def test_requires_login(client):
    assert client.get("/api/jobs").status_code == 401


def test_refresh_rotation_and_reuse_detection(member):
    old = member.cookies.get("qp_refresh")
    assert member.post("/api/auth/refresh").status_code == 200
    new = member.cookies.get("qp_refresh")
    assert new != old
    # Повтор уже ротированного токена → отзываются все сессии, включая новую.
    assert member.post("/api/auth/refresh", headers={"Cookie": f"qp_refresh={old}"}).status_code == 401
    assert member.post("/api/auth/refresh", headers={"Cookie": f"qp_refresh={new}"}).status_code == 401


@pytest.mark.parametrize("backend", ["qazsim"])
@pytest.mark.parametrize("clbit_for_q0, expected", [(0, "01"), (1, "10")])
def test_bit_order_matches_qiskit(member, backend, clbit_for_q0, expected):
    ir = {
        "qregs": [{"name": "q", "size": 2}],
        "cregs": [{"name": "c", "size": 2}],
        "ops": [
            {"id": "x", "gate": "x", "targets": [0], "column": 0},
            {"id": "m0", "gate": "measure", "targets": [0], "clbits": [clbit_for_q0], "column": 1},
            {"id": "m1", "gate": "measure", "targets": [1], "clbits": [1 - clbit_for_q0], "column": 1},
        ],
    }
    r = member.post("/api/jobs", json={"ir": ir, "backend_id": backend, "shots": 50})
    job = wait_job(member, r.json()["id"])
    assert job["result"]["counts"] == {expected: 50}


def test_same_seed_reproducible(member):
    body = {"ir": bell_ir(), "backend_id": "qazsim", "shots": 500,
            "options": {"seed_simulator": 7, "seed_transpiler": 3}}
    a = wait_job(member, member.post("/api/jobs", json=body).json()["id"])
    b = wait_job(member, member.post("/api/jobs", json=body).json()["id"])
    assert a["result"]["counts"] == b["result"]["counts"]


def test_guest_quota_qubits(client):
    member = _login(client, "guest")
    ir = {"qregs": [{"name": "q", "size": 25}], "ops": []}
    r = member.post("/api/jobs", json={"ir": ir, "backend_id": "qazsim"})
    assert r.json()["detail"]["code"] == "QUOTA_QUBITS"


def test_idempotency(member):
    body = {"ir": bell_ir(), "backend_id": "qazsim", "shots": 10, "idempotency_key": "k1"}
    a = member.post("/api/jobs", json=body).json()
    b = member.post("/api/jobs", json=body).json()
    assert a["id"] == b["id"]


def test_circuit_crud(member):
    r = member.post("/api/circuits", json={"name": "Белл", "ir": bell_ir()})
    assert r.status_code == 201, r.text
    cid = r.json()["id"]
    r = member.put(f"/api/circuits/{cid}", json={"name": "Белл 2", "ir": bell_ir(measure=False)})
    assert r.json()["version"] == 2
    assert [c["id"] for c in member.get("/api/circuits").json()] == [cid]
    assert member.delete(f"/api/circuits/{cid}").status_code == 204


def spinq_login(member, login="lab", password="pw"):
    """Пользователь вводит логин SpinQ, админ подтверждает, что завёл его на приборах."""
    from app.db import SessionLocal
    from app.models import SpinqCredential, utcnow

    assert member.put("/api/spinq/credential", json={"login": login, "password": password}).status_code == 200
    with SessionLocal() as db:
        for c in db.query(SpinqCredential).filter_by(login=login):
            c.activated_at = utcnow()
        db.commit()


def test_spinq_agent_flow_with_digital_twin(member, client):
    assert client.post("/api/agent/heartbeat", json={"device_id": "spinq_1", "status": "online"}, headers=AGENT).status_code == 204
    spinq = next(b for b in member.get("/api/backends").json() if b["id"] == "spinq_1")
    assert spinq["status"] == "online" and spinq["allowed"]

    r = member.post("/api/jobs", json={"ir": bell_ir(), "backend_id": "spinq_1", "shots": 1000})
    assert r.json()["detail"]["code"] == "SPINQ_LOGIN_REQUIRED"
    spinq_login(member, "lab", "s3cret")

    r = member.post("/api/jobs", json={"ir": bell_ir(), "backend_id": "spinq_1", "shots": 1000})
    assert r.status_code == 201, r.text
    job = r.json()
    assert job["twin_job_id"]

    claim = client.post("/api/agent/claim", json={"device_id": "spinq_1"}, headers=AGENT)
    assert claim.status_code == 200
    payload = claim.json()
    assert payload["job_id"] == job["id"] and "OPENQASM 2.0" in payload["qasm2"]
    assert (payload["spinq_user"], payload["spinq_password"]) == ("lab", "s3cret")
    assert client.post("/api/agent/claim", json={"device_id": "spinq_1"}, headers=AGENT).status_code == 204

    r = client.post(f"/api/agent/jobs/{job['id']}/result", json={"counts": {"00": 480, "11": 470, "01": 50}}, headers=AGENT)
    assert r.json()["status"] == "COMPLETED"
    done = wait_job(member, job["id"])
    assert done["result"]["counts"]["01"] == 50
    assert done["transpile_metrics"] is not None
    twin = wait_job(member, job["twin_job_id"])
    assert twin["status"] == "COMPLETED" and twin["twin_of"] == job["id"]


def test_agent_counts_must_match_circuit_width(member, client):
    spinq_login(member)
    job = member.post("/api/jobs", json={"ir": bell_ir(), "backend_id": "spinq_1", "shots": 100}).json()
    assert client.post("/api/agent/claim", json={"device_id": "spinq_1"}, headers=AGENT).json()["job_id"] == job["id"]
    client.post(f"/api/agent/jobs/{job['id']}/result", json={"counts": {"000": 100}}, headers=AGENT)
    done = wait_job(member, job["id"])
    assert done["status"] == "FAILED"
    assert done["error_code"] == "BAD_DEVICE_COUNTS"
    assert done["error_params"] == {"key": "000", "expected": 2}


def test_spinq_rejects_wide_circuit(member):
    ir = {"qregs": [{"name": "q", "size": 3}], "ops": [{"id": "h", "gate": "h", "targets": [2], "column": 0}]}
    r = member.post("/api/jobs", json={"ir": ir, "backend_id": "spinq_1"})
    detail = r.json()["detail"]
    assert detail["code"] == "QUBIT_LIMIT"
    assert detail["params"] == {"backend": "SpinQ Gemini №1", "max": 2, "n": 3}


def test_spinq_trims_idle_trailing_wires(member):
    spinq_login(member)
    # Редактор по умолчанию даёт 3 провода; пустой q[2] не должен мешать 2-кубитному прибору.
    ir = bell_ir()
    ir["qregs"][0]["size"] = 3
    ir["cregs"][0]["size"] = 3
    r = member.post("/api/jobs", json={"ir": ir, "backend_id": "spinq_1", "shots": 100})
    assert r.status_code == 201, r.text
    job = r.json()
    assert job["n_qubits"] == 2
    assert [w["code"] for w in job["warnings"]] == ["IDLE_QUBITS_TRIMMED"]
    assert job["warnings"][0]["params"] == {"n": 1}


def test_qubit_limit_rejected_before_queue(admin):
    ir = {"qregs": [{"name": "q", "size": 30}], "ops": [{"id": "h", "gate": "h", "targets": [0], "column": 0}]}
    r = admin.post("/api/jobs", json={"ir": ir, "backend_id": "qazsim", "shots": 10})
    assert r.status_code == 422
    detail = r.json()["detail"]
    assert detail["code"] == "QUBIT_LIMIT"
    assert detail["params"]["max"] == 24 and detail["params"]["n"] == 30
    job = admin.get(f"/api/jobs/{detail['job_id']}").json()
    assert job["status"] == "REJECTED"
    assert job["error_params"]["n"] == 30


def test_http_errors_have_codes(client):
    r = client.post("/api/auth/login", json={"email": "nobody@example.com", "password": "wrong-pass"})
    assert r.status_code == 401
    assert r.json()["detail"]["code"] == "BAD_CREDENTIALS"
    assert client.get("/api/jobs").json()["detail"]["code"] == "UNAUTHORIZED"


def test_login_lockout_is_per_account(client):
    # 5 неверных паролей закрывают вход в эту учётную запись, даже с верным паролем; соседям с того же IP — нет (E5)
    victim, neighbour = (f"lock-{uuid.uuid4().hex[:8]}@example.com" for _ in range(2))
    create_user(victim, "password123", "researcher", "")
    create_user(neighbour, "password123", "researcher", "")
    for _ in range(5):
        assert client.post("/api/auth/login", json={"email": victim, "password": "wrong-pass"}).status_code == 401
    r = client.post("/api/auth/login", json={"email": victim, "password": "password123"})
    assert r.status_code == 429
    assert r.json()["detail"]["code"] == "LOGIN_LOCKED"
    assert r.json()["detail"]["params"]["minutes"] == 5
    assert client.post("/api/auth/login", json={"email": neighbour, "password": "password123"}).status_code == 200


def test_datetimes_are_utc_aware(member):
    job = member.post("/api/jobs", json={"ir": bell_ir(), "backend_id": "qazsim", "shots": 10}).json()
    assert job["submitted_at"].endswith("+00:00")


def test_agent_requires_token(client):
    assert client.post("/api/agent/claim", json={"device_id": "spinq_1"}).status_code == 401


def test_admin_changes_quota_without_restart(admin, client):
    users = admin.get("/api/admin/users").json()
    target = next(u for u in users if u["user"]["role"] == "researcher")
    r = admin.patch(f"/api/admin/users/{target['user']['id']}", json={"quota": {"max_qubits": 5}})
    assert r.json()["quota"]["max_qubits"] == 5


@pytest.mark.parametrize("backend", ["qazsim"])
def test_initialize_runs_on_simulators(member, backend):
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
    job = wait_job(member, member.post("/api/jobs", json={"ir": ir, "backend_id": backend, "shots": 100}).json()["id"])
    assert job["status"] == "COMPLETED", job
    assert job["result"]["counts"] == {"01": 100}


def test_qaoa_maxcut_example_finds_optimal_cuts(member):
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
    body = {"ir": ir, "backend_id": "qazsim", "shots": 4000, "options": {"seed_simulator": 1}}
    job = wait_job(member, member.post("/api/jobs", json=body).json()["id"])
    counts = job["result"]["counts"]
    assert (counts.get("0101", 0) + counts.get("1010", 0)) / 4000 > 0.5


def test_template_block_survives_save(member):
    ir = bell_ir()
    for op in ir["ops"][:2]:
        op["group"] = "blk1"
    ir["templates"] = [{"id": "blk1", "name": "bell", "label": "Bell", "collapsed": True}]
    cid = member.post("/api/circuits", json={"name": "Блок", "ir": ir}).json()["id"]
    saved = member.get(f"/api/circuits/{cid}").json()["ir"]
    assert [op["group"] for op in saved["ops"]] == ["blk1", "blk1", None, None]
    assert saved["templates"] == ir["templates"]


@pytest.mark.parametrize("backend", ["qazsim", "qazsim_gemini"])
def test_bell_run_qazsim(member, backend):
    r = member.post("/api/jobs", json={"ir": bell_ir(), "backend_id": backend, "shots": 2000})
    assert r.status_code == 201, r.text
    job = wait_job(member, r.json()["id"])
    assert job["status"] == "COMPLETED", job
    counts = job["result"]["counts"]
    assert sum(counts.values()) == 2000
    # эмулятор прибора шумит, но Белл всё равно почти весь в 00 и 11
    assert (counts.get("00", 0) + counts.get("11", 0)) / 2000 > 0.9


def test_qazsim_gemini_qubit_limit(member):
    ir = {"version": "1.0", "qregs": [{"name": "q", "size": 3}], "cregs": [], "ops": [
        {"id": "a", "gate": "h", "targets": [2], "column": 0}]}
    r = member.post("/api/jobs", json={"ir": ir, "backend_id": "qazsim_gemini", "shots": 10})
    assert r.status_code >= 400 and "QUBIT_LIMIT" in r.text


def test_spinq_password_stored_encrypted_and_visible_to_admin(member):
    from sqlalchemy import select

    from app.db import SessionLocal
    from app.models import SpinqCredential

    assert member.put("/api/spinq/credential", json={"login": "ivanov", "password": "Pa$$w0rd"}).status_code == 200
    mine = member.get("/api/spinq/credential").json()
    assert mine["login"] == "ivanov" and mine["activated"] is False and "password" not in mine
    # пока админ не завёл логин на приборах — запускать нельзя
    r = member.post("/api/jobs", json={"ir": bell_ir(), "backend_id": "spinq", "shots": 100})
    assert r.json()["detail"]["code"] == "SPINQ_LOGIN_PENDING"
    with SessionLocal() as db:
        enc = db.scalar(select(SpinqCredential.password_enc).where(SpinqCredential.login == "ivanov"))
    assert enc and "Pa$$w0rd" not in enc

    assert member.get("/api/admin/spinq-credentials").status_code == 403
    from fastapi.testclient import TestClient

    from app.main import app

    with TestClient(app) as c:
        admin = _login(c, "admin")
        rows = admin.get("/api/admin/spinq-credentials").json()
        mine = [r for r in rows if r["login"] == "ivanov"]
        assert mine and mine[0]["activated_at"] is None and rows[0]["activated_at"] is None  # ждущие сверху
        assert admin.get(f"/api/admin/spinq-credentials/{mine[0]['id']}/password").json() == {"password": "Pa$$w0rd"}
        assert admin.post(f"/api/admin/spinq-credentials/{mine[0]['id']}/activate").status_code == 200

    assert member.get("/api/spinq/credential").json()["activated"] is True
    r = member.post("/api/jobs", json={"ir": bell_ir(), "backend_id": "spinq", "shots": 100})
    assert r.status_code == 201, r.text
    # тот же логин и пароль — подтверждение не сбрасывается; новый пароль — снова ждёт админа
    member.put("/api/spinq/credential", json={"login": "ivanov", "password": "Pa$$w0rd"})
    assert member.get("/api/spinq/credential").json()["activated"] is True
    member.put("/api/spinq/credential", json={"login": "ivanov", "password": "new"})
    assert member.get("/api/spinq/credential").json()["activated"] is False


def test_spinq_pool_any_free_device(member, client):
    """«Любой свободный»: задачу берёт первый агент, который спросил; в задаче виден прибор."""
    client.post("/api/agent/heartbeat", json={"device_id": "spinq_1", "status": "online"}, headers=AGENT)
    backends = {b["id"]: b for b in member.get("/api/backends").json()}
    pool = backends["spinq"]
    assert pool["status"] == "online" and pool["devices_free"] == 1 and pool["members"] == ["spinq_1"]
    assert backends["spinq_1"]["pool"] == "spinq"

    spinq_login(member)
    job = member.post("/api/jobs", json={"ir": bell_ir(), "backend_id": "spinq", "shots": 100}).json()
    # в очереди могут лежать задачи прошлых тестов — разбираем, пока не дойдём до нашей
    for _ in range(20):
        r = client.post("/api/agent/claim", json={"device_id": "spinq_1"}, headers=AGENT)
        if r.status_code != 200 or r.json()["job_id"] == job["id"]:
            break
    assert r.status_code == 200 and r.json()["job_id"] == job["id"]
    assert member.get(f"/api/jobs/{job['id']}").json()["device_id"] == "spinq_1"
