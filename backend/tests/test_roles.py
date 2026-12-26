"""Три роли: гость с минимумом квот, исследователь (повышает админ), админ. Плюс миграция прежних ролей."""

import os
import sqlite3
import subprocess
import sys
import uuid
from datetime import timedelta
from pathlib import Path

from app.models import Role, utcnow
from app.services.quotas import ROLE_DEFAULTS
from fastapi.testclient import TestClient

from .conftest import _login, bell_ir, wait_job


def _guest(client):
    r = client.post("/api/auth/register", json={"email": f"g-{uuid.uuid4().hex[:8]}@example.com", "password": "password123"})
    assert r.status_code == 201 and r.json()["role"] == "guest"
    return r.json()["id"]


def _reservation():
    s = utcnow() + timedelta(days=60)
    return {"backend_id": "spinq_1", "title": "т", "starts_at": s.isoformat(), "ends_at": (s + timedelta(hours=1)).isoformat()}


def test_only_three_roles_and_guest_has_least():
    assert [r.value for r in Role] == ["guest", "researcher", "admin"]
    g, r, a = (ROLE_DEFAULTS[x] for x in Role)
    assert all(g[k] <= r[k] <= a[k] for k in g)
    assert all(g[k] < r[k] for k in g)


def test_guest_gets_all_daily_jobs(client, monkeypatch):
    """Обещано 20 задач в сутки: принимаются ровно 20, проверяемая задача сама себя не вычитает."""
    import app.services.jobs as jobs

    monkeypatch.setattr(jobs, "enqueue", lambda job, limit: None)
    _guest(client)
    codes = []
    for _ in range(21):
        r = client.post("/api/jobs", json={"ir": bell_ir(), "backend_id": "qazsim", "shots": 10})
        codes.append(r.status_code)
        if r.status_code == 201:
            client.post(f"/api/jobs/{r.json()['id']}/cancel")
    assert codes == [201] * 20 + [422]

def test_guest_can_work_but_within_limits(client):
    _guest(client)
    job = client.post("/api/jobs", json={"ir": bell_ir(), "backend_id": "qazsim", "shots": 1000})
    assert wait_job(client, job.json()["id"])["status"] == "COMPLETED"
    assert client.post("/api/circuits", json={"name": "c", "ir": bell_ir()}).status_code == 201
    assert client.post("/api/notebooks", json={"name": "n", "cells": []}).status_code == 201
    assert client.post("/api/jobs", json={"ir": bell_ir(), "backend_id": "qazsim", "shots": 2000}).json()["detail"]["code"] == "SHOTS_LIMIT"
    assert client.post("/api/jobs", json={"ir": bell_ir(), "backend_id": "spinq_1", "shots": 100}).json()["detail"]["code"] == "ROLE_FORBIDDEN"
    assert client.post("/api/reservations", json=_reservation()).status_code == 403
    assert client.post("/api/keys", json={"name": "k"}).status_code == 403


def test_admin_promotes_guest_to_researcher(client):
    from app.main import app

    uid = _guest(client)
    with TestClient(app) as other:
        admin = _login(other, "admin")
        for old in ("student", "instructor"):
            assert admin.patch(f"/api/admin/users/{uid}", json={"role": old}).status_code == 422
        r = admin.patch(f"/api/admin/users/{uid}", json={"role": "researcher"})
        assert r.status_code == 200, r.text
    me = client.get("/api/auth/me").json()
    assert me["user"]["role"] == "researcher"
    assert me["quota"]["max_qubits"] == ROLE_DEFAULTS[Role.researcher]["max_qubits"]
    r = client.post("/api/reservations", json=_reservation())
    assert r.status_code == 201, r.text
    client.delete(f"/api/reservations/{r.json()['id']}")


def test_migration_converts_old_roles(tmp_path):
    """Студент → гость с квотами гостя, преподаватель → исследователь, админ и личные квоты остальных не тронуты."""
    db = tmp_path / "old.db"
    backend = Path(__file__).resolve().parents[1]
    env = {**os.environ, "QP_DATABASE_URL": f"sqlite:///{db.as_posix()}"}

    def alembic(*a):
        p = subprocess.run([sys.executable, "-m", "alembic", *a], cwd=backend, env=env, capture_output=True, text=True)
        assert p.returncode == 0, p.stderr[-1500:]

    alembic("upgrade", "8f2a3b4c5d75")
    con = sqlite3.connect(db)

    def insert(table, **known):
        cols = con.execute(f"PRAGMA table_info({table})").fetchall()
        row = {c[1]: known.get(c[1], "2026-01-01" if "DATE" in c[2].upper() else 7) for c in cols if c[1] in known or (c[3] and c[4] is None)}
        con.execute(f"INSERT INTO {table} ({','.join(row)}) VALUES ({','.join('?' * len(row))})", list(row.values()))

    for i, role in enumerate(("student", "instructor", "researcher", "admin", "guest"), 1):
        insert("users", id=i, email=f"{role}@x.kz", role=role, is_active=1)
        insert("quotas", user_id=i, max_qubits=24)
    con.commit()
    con.close()
    alembic("upgrade", "head")
    con = sqlite3.connect(db)
    got = dict(con.execute("SELECT u.email, u.role || ':' || q.max_qubits FROM users u JOIN quotas q ON q.user_id = u.id"))
    tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    con.close()
    assert got == {"student@x.kz": "guest:8", "instructor@x.kz": "researcher:24", "researcher@x.kz": "researcher:24",
                   "admin@x.kz": "admin:24", "guest@x.kz": "guest:24"}
    assert not tables & {"courses", "course_members", "assignments", "submissions"}
