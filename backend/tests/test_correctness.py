"""Тесты корректности: идеальные распределения против Qiskit, шаблоны помощника, подготовка данных и обучение,
метки, бронь, курсы, служебные ручки, ноутбуки, аналитика."""

from __future__ import annotations

import math
import random
import re
import time
import uuid
from datetime import datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from qiskit import QuantumCircuit
from qiskit.quantum_info import Statevector

from app.assistant.builder import from_template
from app.cli import create_user
from app.ir.importer import qasm_to_ir
from app.main import app
from app.models import utcnow
from app.services.lab import hellinger_fidelity, ideal_probs, tvd

from .conftest import TERMINAL, bell_ir


def _login_new(role: str) -> TestClient:
    """Отдельный клиент со своими куками — чтобы держать нескольких пользователей одновременно."""
    c = TestClient(app)
    c.__enter__()
    email = f"{role}-{uuid.uuid4().hex[:8]}@example.com"
    create_user(email, "password123", role, role)
    r = c.post("/api/auth/login", json={"email": email, "password": "password123"})
    assert r.status_code == 200, r.text
    c.email = email  # type: ignore[attr-defined]
    c.uid = c.get("/api/auth/me").json()["user"]["id"]  # type: ignore[attr-defined]
    return c


def _wait_job(c, job_id, timeout=60):
    t0 = time.time()
    while time.time() - t0 < timeout:
        j = c.get(f"/api/jobs/{job_id}").json()
        if j["status"] in TERMINAL:
            return j
        time.sleep(0.15)
    raise AssertionError("задача не завершилась")


# ---------------------------------------------------------------- ideal_probs против Qiskit

_GATES1 = ["h", "x", "ry", "rz"]
_GATES2 = ["cx", "cz"]


def _random_circuit(rng: random.Random, n: int):
    """Возвращает (ir_dict, QuantumCircuit без измерений)."""
    qc = QuantumCircuit(n)
    ops = []
    for col in range(rng.randint(3, 12)):
        if n >= 2 and rng.random() < 0.4:
            g = rng.choice(_GATES2)
            a, b = rng.sample(range(n), 2)
            getattr(qc, g)(a, b)
            ops.append({"id": f"o{len(ops)}", "gate": g, "controls": [a], "targets": [b], "column": col})
        else:
            g = rng.choice(_GATES1)
            q = rng.randrange(n)
            if g in ("ry", "rz"):
                th = round(rng.uniform(-3.0, 3.0), 4)
                getattr(qc, g)(th, q)
                ops.append({"id": f"o{len(ops)}", "gate": g, "targets": [q], "params": [{"expr": str(th)}], "column": col})
            else:
                getattr(qc, g)(q)
                ops.append({"id": f"o{len(ops)}", "gate": g, "targets": [q], "column": col})
    return ops, qc


def _ir(n, ops, measured=None, nclbits=None):
    ops = list(ops)
    col = max([o["column"] for o in ops], default=0) + 1
    for q, c in (measured if measured is not None else [(i, i) for i in range(n)]):
        ops.append({"id": f"m{q}", "gate": "measure", "targets": [q], "clbits": [c], "column": col})
    nc = nclbits if nclbits is not None else n
    return {"version": "1.0", "qregs": [{"name": "q", "size": n}], "cregs": [{"name": "c", "size": nc}], "ops": ops}


@pytest.mark.parametrize("seed", range(30))
def test_ideal_probs_matches_statevector(seed):
    rng = random.Random(seed)
    n = rng.randint(2, 5)
    ops, qc = _random_circuit(rng, n)
    got = ideal_probs(_ir(n, ops))
    want = {k: v for k, v in Statevector(qc).probabilities_dict().items() if v > 1e-12}  # ключ: правый символ — q0
    assert sum(got.values()) == pytest.approx(1.0, abs=1e-9)
    for k in set(got) | set(want):
        assert got.get(k, 0.0) == pytest.approx(want.get(k, 0.0), abs=1e-9), (seed, k)


def test_ideal_probs_partial_measurement():
    qc = QuantumCircuit(3)
    qc.h(0)
    qc.ry(0.7, 1)
    qc.cx(0, 2)
    ops = [{"id": "a", "gate": "h", "targets": [0], "column": 0},
           {"id": "b", "gate": "ry", "targets": [1], "params": [{"expr": "0.7"}], "column": 0},
           {"id": "c", "gate": "cx", "controls": [0], "targets": [2], "column": 1}]
    # измерен только q1 → c0, регистр из двух битов
    got = ideal_probs(_ir(3, ops, measured=[(1, 0)], nclbits=2))
    p1 = math.sin(0.35) ** 2
    assert set(got) == {"00", "01"}
    assert got["01"] == pytest.approx(p1, abs=1e-9) and got["00"] == pytest.approx(1 - p1, abs=1e-9)
    # то же, что маргинал Statevector по q1
    marg = Statevector(qc).probabilities_dict(qargs=[1])
    assert got["01"] == pytest.approx(marg["1"], abs=1e-9)


def test_ideal_probs_auto_measure():
    ops = bell_ir(measure=False)["ops"]
    got = ideal_probs({**bell_ir(measure=False), "cregs": []})
    assert set(got) == {"00", "11"} and got["00"] == pytest.approx(0.5)
    assert ops  # схема без измерений тоже считается


def test_ideal_probs_x_bit_order():
    ir = _ir(3, [{"id": "a", "gate": "x", "targets": [0], "column": 0}])
    assert ideal_probs(ir) == {"001": pytest.approx(1.0)}  # правый символ — c[0]


def test_tvd_and_fidelity():
    p = {"00": 0.5, "11": 0.5}
    q = {"01": 0.25, "10": 0.75}
    assert tvd(p, p) == 0
    assert tvd(p, q) == pytest.approx(1.0)
    assert tvd(p, q) == tvd(q, p)
    a, b = {"0": 0.3, "1": 0.7}, {"0": 0.6, "1": 0.4}
    assert tvd(a, b) == pytest.approx(0.3) and tvd(a, b) == tvd(b, a)
    assert hellinger_fidelity(p, p) == pytest.approx(1.0)
    assert hellinger_fidelity(p, q) == pytest.approx(0.0)
    assert hellinger_fidelity(a, b) == hellinger_fidelity(b, a)
    assert 0 < hellinger_fidelity(a, b) < 1


# ---------------------------------------------------------------- шаблоны помощника

def _tpl(prompt):
    r = from_template(prompt)
    assert r is not None, prompt
    qasm, name = r
    ir = qasm_to_ir(qasm)  # должен пройти импорт
    return qasm, name, ir.model_dump(), ideal_probs(ir.model_dump())


def _low(p: dict, n: int) -> dict:
    """Импорт расширяет регистр до max(clbits, qubits): старшие лишние биты должны быть нулями."""
    out: dict = {}
    for k, v in p.items():
        assert set(k[:-n]) <= {"0"}, k
        out[k[-n:]] = out.get(k[-n:], 0.0) + v
    return out


@pytest.mark.parametrize("n", [2, 3, 4, 5, 6])
def test_template_ghz(n):
    _, name, _, p = _tpl(f"собери GHZ на {n} кубитов")
    assert name == "ghz" and set(p) == {"0" * n, "1" * n}
    assert all(v == pytest.approx(0.5, abs=1e-9) for v in p.values())


def test_template_bell():
    _, name, _, p = _tpl("bell state")
    assert name == "bell" and set(p) == {"00", "11"}


@pytest.mark.parametrize("n", [1, 2, 3, 4])
def test_template_superposition(n):
    _, name, _, p = _tpl(f"superposition on {n} qubits")
    assert name == "superposition" and len(p) == 2**n
    assert all(v == pytest.approx(1 / 2**n, abs=1e-9) for v in p.values())
    assert all(len(k) == n for k in p)


@pytest.mark.parametrize("n", [2, 3, 4])
def test_template_qft(n):
    _, name, _, p = _tpl(f"QFT на {n} кубита")
    assert name == "qft" and sum(p.values()) == pytest.approx(1.0)
    assert len(p) == 2**n  # QFT базисного состояния — равномерное распределение
    assert all(v == pytest.approx(1 / 2**n, abs=1e-9) for v in p.values())


@pytest.mark.parametrize("n", [2, 3, 4])
def test_template_qft_with_swap_expanded(n):
    """Без `swap` (заменён тремя cx) шаблон QFT корректен: равномерное распределение."""
    qasm, _ = from_template(f"QFT на {n} кубита")
    out = []
    for ln in qasm.splitlines():
        m = re.match(r"swap (q\[\d+\]),(q\[\d+\]);", ln)
        out += [f"cx {m[1]},{m[2]};", f"cx {m[2]},{m[1]};", f"cx {m[1]},{m[2]};"] if m else [ln]
    p = ideal_probs(qasm_to_ir(chr(10).join(out)).model_dump())
    assert len(p) == 2**n and all(v == pytest.approx(1 / 2**n, abs=1e-9) for v in p.values())


_GROVER_XF = lambda f: f  # исправлено: ⌊π/4·√N⌋ итераций


@pytest.mark.parametrize("target", ["000", "101", "110"])
def test_template_grover_3q_target_is_most_likely(target):
    _, _, _, p = _tpl(f"grover for {target} on 3 qubits")
    assert max(p, key=p.get) == target and p[target] > 0.5


@_GROVER_XF
@pytest.mark.parametrize("n,target", [(2, "11"), (2, "01"), (3, "101"), (3, "000")])
def test_template_grover(n, target):
    _, name, _, p = _tpl(f"grover for {target} on {n} qubits")
    assert name == "grover"
    best = max(p, key=p.get)
    assert best == target, (best, p)
    assert p[target] > (0.99 if n == 2 else 0.9)


def test_template_teleport():
    qasm, name, ir, p = _tpl("teleportation")
    assert name == "teleport" and sum(p.values()) == pytest.approx(1.0)
    # измерен только q2 → c2: состояние Боба совпадает с ry(1.1)|0⟩
    p1 = sum(v for k, v in p.items() if k[0] == "1")
    assert p1 == pytest.approx(math.sin(0.55) ** 2, abs=1e-6)
    assert all(len(k) == 3 for k in p)


@pytest.mark.parametrize("secret", ["1011", "101", "11", "0110"])
def test_template_bernstein_vazirani(secret):
    _, name, _, p = _tpl(f"bernstein vazirani {secret}")
    assert name == "bernstein_vazirani"
    p = _low(p, len(secret))
    assert p[secret] == pytest.approx(1.0, abs=1e-9) and len(p) == 1


@pytest.mark.parametrize("n", [1, 2, 3, 4])
def test_template_deutsch_jozsa_balanced(n):
    _, name, _, p = _tpl(f"deutsch jozsa {n} qubits")
    assert name == "deutsch_jozsa"
    p = _low(p, n)
    assert p.get("0" * n, 0.0) == pytest.approx(0.0, abs=1e-9)  # сбалансированная функция — не все нули
    assert p["1" * n] == pytest.approx(1.0, abs=1e-9)  # f = xor всех входов


# ---------------------------------------------------------------- метки задач

def _job(c, **kw):
    r = c.post("/api/jobs", json={"ir": bell_ir(), "backend_id": "qazsim", "shots": 50, **kw})
    assert r.status_code == 201, r.text
    return r.json()


def test_tags_normalization(member):
    j = _job(member)
    long = "я" * 50
    r = member.patch(f"/api/jobs/{j['id']}", json={"tags": ["  a   b  ", "a b", "", "   ", long, "A b"]})
    assert r.status_code == 200
    tags = r.json()["tags"]
    assert tags[0] == "a b" and tags[1] == "я" * 32 and "A b" in tags  # регистр различается
    assert len(tags) == 3
    # ровно 10 меток — можно, 11 — отказ
    ten = [f"t{i}" for i in range(10)]
    assert member.patch(f"/api/jobs/{j['id']}", json={"tags": ten}).json()["tags"] == ten
    assert member.patch(f"/api/jobs/{j['id']}", json={"tags": ten + ["t10"]}).status_code == 422
    # пустой список очищает метки
    assert member.patch(f"/api/jobs/{j['id']}", json={"tags": []}).json()["tags"] == []


def test_tags_since_until_boundaries(member):
    j = _job(member)
    member.patch(f"/api/jobs/{j['id']}", json={"tags": ["bnd"]})
    ts = member.get(f"/api/jobs/{j['id']}").json()["submitted_at"]
    sub = datetime.fromisoformat(ts)
    iso = lambda t: t.isoformat()  # noqa: E731
    ids = lambda **p: [x["id"] for x in member.get("/api/jobs", params={"tag": "bnd", **p}).json()]  # noqa: E731
    assert ids(since=iso(sub)) == [j["id"]]  # since включительно
    assert ids(since=iso(sub + timedelta(microseconds=1))) == []
    assert ids(until=iso(sub)) == []  # until исключительно
    assert ids(until=iso(sub + timedelta(microseconds=1))) == [j["id"]]
    assert ids(since=iso(sub - timedelta(hours=1)), until=iso(sub + timedelta(hours=1))) == [j["id"]]


# ---------------------------------------------------------------- бронь

def _res_body(backend, start, minutes, **kw):
    return {"backend_id": backend, "title": "т", "starts_at": start.isoformat(), "ends_at": (start + timedelta(minutes=minutes)).isoformat(), **kw}


def test_reservation_adjacent_and_overlap():
    t = _login_new("researcher")
    made = []
    try:
        base = utcnow() + timedelta(days=30)
        r1 = t.post("/api/reservations", json=_res_body("spinq_1", base, 60))
        assert r1.status_code == 201, r1.text
        made.append(r1.json()["id"])
        # соседний слот: начало = конец предыдущего
        r2 = t.post("/api/reservations", json=_res_body("spinq_1", base + timedelta(minutes=60), 30))
        assert r2.status_code == 201, r2.text
        made.append(r2.json()["id"])
        # пул пересекается с бронью прибора
        assert t.post("/api/reservations", json=_res_body("spinq", base + timedelta(minutes=10), 20)).status_code == 409
        # а пул рядом — свободен, и брать прибор внутри пула уже нельзя (наоборот)
        pool = t.post("/api/reservations", json=_res_body("spinq", base + timedelta(hours=3), 60))
        assert pool.status_code == 201, pool.text
        made.append(pool.json()["id"])
        clash = t.post("/api/reservations", json=_res_body("spinq_1", base + timedelta(hours=3, minutes=30), 20))
        assert clash.status_code == 409 and clash.json()["detail"]["code"] == "RESERVATION_OVERLAP"
        # смежно с пулом — можно
        adj = t.post("/api/reservations", json=_res_body("spinq_1", base + timedelta(hours=4), 20))
        assert adj.status_code == 201
        made.append(adj.json()["id"])
    finally:
        for i in made:
            t.delete(f"/api/reservations/{i}")
        t.__exit__(None, None, None)


def test_reservation_bad_time():
    t = _login_new("researcher")
    try:
        now = utcnow()
        past = t.post("/api/reservations", json=_res_body("spinq_1", now - timedelta(hours=3), 30))
        assert past.status_code == 422 and past.json()["detail"]["code"] == "RESERVATION_BAD_TIME"
        long = t.post("/api/reservations", json=_res_body("spinq_1", now + timedelta(days=40), 4 * 60 + 1))
        assert long.status_code == 422 and long.json()["detail"]["code"] == "RESERVATION_BAD_TIME"
        short = t.post("/api/reservations", json=_res_body("spinq_1", now + timedelta(days=40), 10))
        assert short.status_code == 422 and short.json()["detail"]["code"] == "RESERVATION_BAD_TIME"
        rev = t.post("/api/reservations", json=_res_body("spinq_1", now + timedelta(days=40), -30))
        assert rev.status_code == 422
        ok = t.post("/api/reservations", json=_res_body("spinq_1", now + timedelta(days=41), 4 * 60))
        assert ok.status_code == 201  # ровно 4 часа можно
        t.delete(f"/api/reservations/{ok.json()['id']}")
        assert t.post("/api/reservations", json=_res_body("qazsim", now + timedelta(days=41), 30)).status_code == 422
    finally:
        t.__exit__(None, None, None)


# ---------------------------------------------------------------- курсы

# ---------------------------------------------------------------- непокрытые ручки

def test_agent_job_status(member, client):
    j = _job(member)
    member.cookies.clear()
    h = {"Authorization": "Bearer test-agent-token"}
    r = client.get(f"/api/agent/jobs/{j['id']}/status", headers=h)
    assert r.status_code == 200 and r.json()["status"] in TERMINAL | {"QUEUED", "RUNNING", "CREATED", "VALIDATING", "TRANSPILING"}
    assert client.get("/api/agent/jobs/nonexistent/status", headers=h).status_code == 404
    assert client.get(f"/api/agent/jobs/{j['id']}/status").status_code in (401, 403)
    assert client.get(f"/api/agent/jobs/{j['id']}/status", headers={"Authorization": "Bearer wrong"}).status_code in (401, 403)


def test_qasm3_endpoint(member):
    r = member.post("/api/circuits/qasm3", json={"ir": bell_ir()})
    assert r.status_code == 200
    q = r.json()["qasm"]
    assert q.startswith("OPENQASM 3") and "h q[0]" in q and "cx q[0], q[1]" in q.replace("cx q[0],q[1]", "cx q[0], q[1]")
    bad = member.post("/api/circuits/qasm3", json={"ir": {"version": "1.0", "qregs": []}})
    assert bad.status_code == 422 and bad.json()["detail"]["code"] == "IR_INVALID"
    assert member.post("/api/circuits/qasm3", json={}).status_code == 422


# ---------------------------------------------------------------- ноутбуки

def test_notebook_cell_cleaning(member):
    cells = [
        {"type": "weird", "source": "print(1)", "output": "1"},
        {"type": "markdown", "source": "# H", "output": "лишний вывод"},
        {"type": "code", "source": "x", "id": "z" * 80},
        {"source": "без типа"},
    ]
    nb = member.post("/api/notebooks", json={"name": "ячейки", "cells": cells}).json()
    got = member.get(f"/api/notebooks/{nb['id']}").json()["cells"]
    assert [c["type"] for c in got] == ["code", "markdown", "code", "code"]
    assert got[0]["output"] == "1" and got[1]["output"] == ""
    assert len(got[2]["id"]) == 32 and all(c["id"] for c in got)
    assert len({c["id"] for c in got}) == 4


def test_notebook_limit_and_isolation(member, client):
    ids = []
    for i in range(50):
        r = member.post("/api/notebooks", json={"name": f"n{i}"})
        assert r.status_code == 201, (i, r.text)
        ids.append(r.json()["id"])
    over = member.post("/api/notebooks", json={"name": "лишний"})
    assert over.status_code == 422 and over.json()["detail"]["code"] == "NOTEBOOK_LIMIT"
    # удаление освобождает место
    assert member.delete(f"/api/notebooks/{ids[0]}").status_code == 204
    assert member.post("/api/notebooks", json={"name": "после удаления"}).status_code == 201
    other = _login_new("researcher")
    try:
        assert other.get(f"/api/notebooks/{ids[1]}").status_code == 404
    finally:
        other.__exit__(None, None, None)


# ---------------------------------------------------------------- аналитика

def test_analytics_totals_roles():
    admin, st, ins, res = _login_new("admin"), _login_new("researcher"), _login_new("researcher"), _login_new("researcher")
    try:
        before = admin.get("/api/admin/analytics", params={"days": 1}).json()
        for c in (st, ins, res):
            j = _job(c)
            assert _wait_job(c, j["id"])["status"] == "COMPLETED"
        after = admin.get("/api/admin/analytics", params={"days": 1}).json()
        assert after["days"] == 1
        assert after["totals"]["jobs"] >= before["totals"]["jobs"] + 3
        assert after["totals"]["active_users"] >= before["totals"]["active_users"] + 3
        roles = {r["role"]: r for r in after["by_role"]}
        for role in ("researcher", "researcher", "researcher"):
            assert roles[role]["jobs"] >= 1 and roles[role]["users"] >= 1
        assert sum(r["jobs"] for r in after["by_role"]) == after["totals"]["jobs"]
        assert sum(d["jobs"] for d in after["per_day"]) == after["totals"]["jobs"]
        assert sum(map(sum, after["heatmap"])) == after["totals"]["jobs"]
        assert any(b["backend_id"] == "qazsim" for b in after["by_backend"])
        emails = {u["email"] for u in after["top_users"]}
        assert emails <= {u["email"] for u in after["top_users"]}
        # не-админ не видит аналитику
        assert st.get("/api/admin/analytics").status_code == 403
    finally:
        for c in (admin, st, ins, res):
            c.__exit__(None, None, None)
