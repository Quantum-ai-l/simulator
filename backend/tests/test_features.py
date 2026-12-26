"""Пункты с похожих платформ: метки и CSV задач, ссылка на схему, API-ключи, курсы с автопроверкой, бронь,
калибровка, ноутбуки, помощник строит схему, аналитика."""

import time
from datetime import timedelta

from app.models import utcnow

from .conftest import TERMINAL, _login, bell_ir


def _done(client, job_id, timeout=60):
    t0 = time.time()
    while time.time() - t0 < timeout:
        j = client.get(f"/api/jobs/{job_id}").json()
        if j["status"] in TERMINAL:
            return j
        time.sleep(0.2)
    raise AssertionError("задача не завершилась")


def test_tags_filter_csv(member):
    j = member.post("/api/jobs", json={"ir": bell_ir(), "backend_id": "qazsim", "shots": 100}).json()
    r = member.patch(f"/api/jobs/{j['id']}", json={"tags": ["лаб-3", " лаб-3 ", "e2"]})
    assert r.json()["tags"] == ["лаб-3", "e2"]
    assert [x["id"] for x in member.get("/api/jobs", params={"tag": "лаб-3"}).json()] == [j["id"]]
    assert member.get("/api/jobs", params={"tag": "нет"}).json() == []
    since = (utcnow() + timedelta(hours=1)).isoformat()
    assert member.get("/api/jobs", params={"since": since}).json() == []
    assert {"tag": "e2", "count": 1} in member.get("/api/jobs/tags").json()
    csv_text = member.get("/api/jobs/export.csv", params={"tag": "e2"}).text
    assert j["id"] in csv_text and "лаб-3;e2" in csv_text


def test_share_link(member, client):
    c = member.post("/api/circuits", json={"name": "Белл", "ir": bell_ir()}).json()
    token = member.post(f"/api/circuits/{c['id']}/share").json()["token"]
    member.cookies.clear()
    r = client.get(f"/api/share/{token}")
    assert r.status_code == 200 and r.json()["name"] == "Белл" and "email" not in str(r.json())


def test_api_key_auth(member, client):
    k = member.post("/api/keys", json={"name": "ноутбук"}).json()
    assert k["key"].startswith("qp_")
    member.cookies.clear()
    h = {"Authorization": f"Bearer {k['key']}"}
    assert client.get("/api/auth/me", headers=h).status_code == 200
    j = client.post("/api/jobs", headers=h, json={"ir": bell_ir(), "backend_id": "qazsim", "shots": 64})
    assert j.status_code == 201
    assert client.get("/api/auth/me", headers={"Authorization": "Bearer qp_wrong"}).status_code == 401


def test_reservation_blocks_others(client):
    teacher = _login(client, "researcher")
    now = utcnow()
    r = teacher.post("/api/reservations", json={"backend_id": "spinq_1", "title": "Лаба", "starts_at": (now - timedelta(minutes=5)).isoformat(),
                                                "ends_at": (now + timedelta(hours=1)).isoformat()})
    assert r.status_code == 201, r.text
    clash = teacher.post("/api/reservations", json={"backend_id": "spinq", "starts_at": now.isoformat(), "ends_at": (now + timedelta(minutes=30)).isoformat()})
    assert clash.status_code == 409
    client.cookies.clear()
    st = _login(client, "researcher")
    bad = st.post("/api/jobs", json={"ir": bell_ir(), "backend_id": "spinq_1", "shots": 100})
    assert bad.status_code == 422 and bad.json()["detail"]["code"] == "DEVICE_RESERVED"
    client.cookies.clear()
    teacher = _login(client, "admin")
    assert teacher.delete(f"/api/reservations/{r.json()['id']}").status_code == 204  # не мешать другим тестам


def test_calibration_on_emulator(admin):
    r = admin.post("/api/backends/qazsim_gemini/calibration")
    assert r.status_code == 201, r.text
    _done(admin, r.json()["job_id"], timeout=120)
    cal = admin.get("/api/backends/qazsim_gemini/calibration").json()
    assert cal["calibrated"] and cal["last"]["fidelity"] > 0.5 and cal["runs"]
    assert "fidelity" in admin.get("/api/backends/qazsim_gemini/calibration.csv").text


def test_notebook_crud(member):
    nb = member.post("/api/notebooks", json={"name": "Первый", "cells": [{"type": "code", "source": "print(1)"}]}).json()
    nb["cells"].append({"type": "markdown", "source": "# Заголовок"})
    r = member.put(f"/api/notebooks/{nb['id']}", json={"name": "Первый", "cells": nb["cells"]}).json()
    assert len(r["cells"]) == 2 and r["cells"][1]["type"] == "markdown"


def test_assistant_builds_circuit(member):
    r = member.post("/api/assistant/build", json={"prompt": "собери GHZ на 4 кубита"}).json()
    assert r["source"] == "template" and r["ir"]["qregs"][0]["size"] == 4
    r = member.post("/api/assistant/build", json={"prompt": "Grover for 11 on 2 qubits"}).json()
    assert r["name"] == "grover"
    assert member.post("/api/assistant/build", json={"prompt": "что-то непонятное"}).status_code == 422


def test_admin_analytics(admin):
    a = admin.get("/api/admin/analytics", params={"days": 7}).json()
    assert len(a["heatmap"]) == 7 and len(a["heatmap"][0]) == 24 and "totals" in a


def test_daily_calibration_skips_stale(admin):
    """Ежедневная проверка создаётся один раз в сутки; вчерашняя, не выполненная прибором, снимается."""
    from datetime import datetime, timezone

    from app.db import SessionLocal
    from app.models import CalibrationRun
    from app.services.lab import ensure_daily

    day1 = datetime(2030, 1, 1, 12, tzinfo=timezone.utc)
    with SessionLocal() as db:
        assert ensure_daily(db, day1) >= 1
        assert ensure_daily(db, day1) == 0  # повторно — без дублей
        old = db.query(CalibrationRun).filter(CalibrationRun.backend_id == "spinq_1", CalibrationRun.slot == "2030-01-01").one()
        old.status, old.error = "QUEUED", None  # как будто прибор принял задачу, но агент офлайн
        db.commit()
        ensure_daily(db, day1 + timedelta(days=1))
        db.refresh(old)
        assert old.status == "FAILED" and old.error == "SKIPPED_OFFLINE"
