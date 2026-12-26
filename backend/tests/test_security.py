"""Тесты-атаки по результатам аудита безопасности (S-01 … S-25): каждое исправление проверено атакой."""

import csv
import io
import logging
import subprocess
import sys
import time
import uuid
from datetime import timedelta
from pathlib import Path

import jwt
import pytest
from fastapi.testclient import TestClient

from app.cli import create_user
from app.config import DEFAULT_SECRET, Settings, check_production_settings, get_settings
from app.db import SessionLocal
from app.main import app
from app.models import Job, utcnow
from app.services.spinq_creds import save_cred
from app.text import csv_safe, safe_name

from .conftest import bell_ir, wait_job

STRONG = "k" * 40


def make_user(role: str = "researcher", name: str | None = None) -> tuple[TestClient, str, int]:
    """Новый пользователь со своим клиентом (отдельные cookie). Возвращает (клиент, email, id)."""
    email = f"{role}-{uuid.uuid4().hex[:8]}@example.com"
    create_user(email, "password123", role, role if name is None else name)
    c = TestClient(app)
    r = c.post("/api/auth/login", json={"email": email, "password": "password123"})
    assert r.status_code == 200, r.text
    return c, email, r.json()["id"]


def code(r) -> str:
    return r.json()["detail"]["code"]


def run_job(c: TestClient, **extra) -> dict:
    r = c.post("/api/jobs", json={"ir": bell_ir(), "backend_id": "qazsim", "shots": 64, **extra})
    assert r.status_code == 201, r.text
    return wait_job(c, r.json()["id"])


# ---------- S-01: секреты в prod ----------

def test_prod_refuses_default_or_short_secret(caplog):
    with caplog.at_level(logging.ERROR):
        for bad in (DEFAULT_SECRET, "change-me", "x" * 31):
            with pytest.raises(RuntimeError):
                check_production_settings(Settings(env="prod", secret_key=bad, cred_key=STRONG))
    check_production_settings(Settings(env="prod", secret_key=STRONG, cred_key=""))  # без cred_key — только предупреждение
    check_production_settings(Settings(env="prod", secret_key=STRONG, cred_key=STRONG))  # нормальная конфигурация
    assert "token_urlsafe" in caplog.text  # подсказка, как сгенерировать


def test_dev_only_warns_about_default_secret(caplog):
    with caplog.at_level(logging.WARNING):
        check_production_settings(Settings(env="dev", secret_key=DEFAULT_SECRET))
    assert "Небезопасные настройки" in caplog.text


def test_cookie_secure_defaults_by_env():
    assert Settings(env="prod", secret_key=STRONG, cred_key=STRONG).cookie_secure is True
    assert Settings(env="dev", cookie_secure=None).cookie_secure is False


def test_forged_tokens_rejected(client):
    now = utcnow()
    claims = {"sub": "1", "type": "access", "exp": now + timedelta(minutes=5)}
    forged = jwt.encode(claims, "attacker-secret-" * 3, "HS256")
    assert client.get("/api/auth/me", headers={"Cookie": f"qp_access={forged}"}).status_code == 401
    none_alg = jwt.encode(claims, None, algorithm="none")
    assert client.get("/api/auth/me", headers={"Cookie": f"qp_access={none_alg}"}).status_code == 401
    # refresh-токен не годится как access
    c, _, _ = make_user()
    refresh = c.cookies.get("qp_refresh", path="/api/auth")
    assert refresh and client.get("/api/auth/me", headers={"Cookie": f"qp_access={refresh}"}).status_code == 401


def test_docs_closed_in_prod():
    backend = Path(__file__).resolve().parents[1]
    env = {"QP_ENV": "prod", "QP_SECRET_KEY": STRONG, "QP_CRED_KEY": STRONG, "QP_DATABASE_URL": "sqlite://",
           "SYSTEMROOT": __import__("os").environ.get("SYSTEMROOT", ""), "PATH": __import__("os").environ.get("PATH", "")}
    out = subprocess.run([sys.executable, "-c", "from app.main import app; print(app.docs_url, app.redoc_url, app.openapi_url)"],
                         cwd=backend, env=env, capture_output=True, text=True, timeout=120, stdin=subprocess.DEVNULL)
    assert out.stdout.split()[-3:] == ["None", "None", "None"], out.stderr[-500:]


# ---------- S-03 / S-07: QASM ----------

@pytest.mark.parametrize("src", [
    'OPENQASM 2.0;\ninclude "qelib1.inc";\nqreg q[10000000];\n',
    'OPENQASM 2.0;\nqreg q[1000000000];\n',
    'OPENQASM 2.0;\nqreg a[10]; qreg b[10];\n',
    'OPENQASM 3.0;\ninclude "stdgates.inc";\nqubit[10000000] q;\n',
])
def test_qasm_giant_register_rejected_fast(member, src):
    t0 = time.perf_counter()
    r = member.post("/api/circuits/import", json={"qasm": src})
    assert r.status_code == 422 and code(r) == "IMPORT_TOO_LARGE"
    assert time.perf_counter() - t0 < 1


@pytest.mark.parametrize("src", [
    'OPENQASM 2.0;\ninclude "/etc/passwd";\nqreg q[1];\n',
    'OPENQASM 2.0; include "../../.env"; qreg q[1];',
    'OPENQASM 2.0;\ninclude "C:\\\\Windows\\\\win.ini";\nqreg q[1];\n',
    'OPENQASM 3.0;\ninclude "foo";\nqubit q;\n',
])
def test_qasm_include_forbidden(member, src):
    r = member.post("/api/circuits/import", json={"qasm": src})
    assert r.status_code == 422 and code(r) == "QASM_INCLUDE_FORBIDDEN"
    assert "root:" not in r.text and "win.ini" not in r.text.split("message")[0]


def test_qasm_allowed_includes_and_comments_still_work(member):
    ok = 'OPENQASM 2.0;\n// include "/etc/passwd"\ninclude "qelib1.inc";\nqreg q[2];\ncreg c[2];\nh q[0];\ncx q[0],q[1];\n'
    assert member.post("/api/circuits/import", json={"qasm": ok}).status_code == 200
    ok3 = 'OPENQASM 3.0;\ninclude "stdgates.inc";\nqubit[2] q;\nh q[0];\n'
    assert member.post("/api/circuits/import", json={"qasm": ok3}).status_code == 200


# ---------- S-05 / S-15: фронтенд (проверка исходников) ----------

def test_frontend_pyodide_sri_and_csp():
    root = Path(__file__).resolve().parents[2] / "frontend"
    nb = (root / "src/pages/NotebooksPages.tsx").read_text(encoding="utf-8")
    assert "sha384-" in nb and 'crossOrigin = "anonymous"' in nb and "DOMPurify.sanitize" in nb
    assert "DOMPurify.sanitize" in (root / "src/pages/GuidesPage.tsx").read_text(encoding="utf-8")
    ng = (root / "nginx.conf").read_text(encoding="utf-8")
    assert "script-src 'self' https://cdn.jsdelivr.net 'wasm-unsafe-eval'" in ng and "worker-src 'self' blob:" in ng


# ---------- S-06 / S-11 / S-12: заголовки, тело, лимитер, Origin ----------

def test_security_headers_present(client, monkeypatch):
    for path in ("/api/health", "/api/auth/me", "/"):
        r = client.get(path)
        assert "script-src 'self' https://cdn.jsdelivr.net 'wasm-unsafe-eval'" in r.headers["content-security-policy"], path
        assert "frame-ancestors 'none'" in r.headers["content-security-policy"]
        assert r.headers["x-frame-options"] == "DENY"
        assert r.headers["x-content-type-options"] == "nosniff"
        assert r.headers["referrer-policy"] == "strict-origin-when-cross-origin"
    assert "strict-transport-security" not in client.get("/api/health").headers
    monkeypatch.setattr(get_settings(), "cookie_secure", True)
    assert "max-age" in client.get("/api/health").headers["strict-transport-security"]


def test_body_over_8mb_rejected(member):
    r = member.post("/api/jobs", content=b"0" * (8 * 1024 * 1024 + 16), headers={"content-type": "application/json"})
    assert r.status_code == 413 and code(r) == "BODY_TOO_LARGE"
    assert "content-security-policy" in r.headers  # заголовки есть и у отказа


def test_login_rate_limit(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "auth_rate_per_min", 3)
    statuses = [client.post("/api/auth/login", json={"email": f"nobody{i}@example.com", "password": "wrongpass1"}).status_code for i in range(5)]
    assert statuses[:3] == [401, 401, 401] and statuses[3:] == [429, 429]
    r = client.post("/api/auth/register", json={"email": "x@example.com", "password": "password123", "full_name": "x"})
    assert r.status_code == 429 and code(r) == "RATE_LIMITED"


def test_csrf_origin_check(member):
    j = run_job(member)
    url = f"/api/jobs/{j['id']}/cancel"
    evil = member.post(url, headers={"Origin": "https://evil.example"})
    assert evil.status_code == 403 and code(evil) == "CSRF_ORIGIN"
    assert member.post(url, headers={"Origin": "null"}).status_code == 403
    assert member.post(url, headers={"Origin": "http://testserver"}).status_code == 422  # свой Origin — до обработчика дошли
    assert member.post(url).status_code == 422  # без Origin (curl, SDK) — тоже
    # за nginx Host может быть внутренним — сверяем с X-Forwarded-Host
    assert member.post(url, headers={"Origin": "https://qrun.example", "X-Forwarded-Host": "qrun.example"}).status_code == 422
    # чтение не блокируется
    assert member.get("/api/jobs", headers={"Origin": "https://evil.example"}).status_code == 200
    # Bearer-ключ с чужим Origin — не CSRF (cookie не используются)
    key = member.post("/api/keys", json={"name": "t"}).json()["key"]
    anon = TestClient(app)
    r = anon.post(url, headers={"Authorization": f"Bearer {key}", "Origin": "https://evil.example"})
    assert r.status_code == 422


# ---------- S-14: API-ключ не открывает управление доступом ----------

def test_api_key_cannot_manage_access():
    user, _, _ = make_user("researcher")
    key = user.post("/api/keys", json={"name": "t"}).json()
    anon = TestClient(app)
    h = {"Authorization": f"Bearer {key['key']}"}
    assert anon.get("/api/auth/me", headers=h).status_code == 200  # обычная работа ключом остаётся
    for r in (anon.post("/api/keys", headers=h, json={"name": "x"}),
              anon.delete(f"/api/keys/{key['id']}", headers=h),
              anon.put("/api/spinq/credential", headers=h, json={"login": "a", "password": "b"}),
              anon.delete("/api/spinq/credential", headers=h)):
        assert r.status_code == 403 and code(r) == "API_KEY_FORBIDDEN", r.request.url
    # то же с cookie — можно
    assert user.put("/api/spinq/credential", json={"login": "a", "password": "b"}).status_code == 200


def test_admin_api_key_cannot_use_admin_routes():
    adm, _, _ = make_user("admin")
    key = adm.post("/api/keys", json={"name": "t"}).json()["key"]
    anon = TestClient(app)
    r = anon.get("/api/admin/users", headers={"Authorization": f"Bearer {key}"})
    assert r.status_code == 403 and code(r) == "API_KEY_FORBIDDEN"
    assert adm.get("/api/admin/users").status_code == 200


# ---------- S-08: чужой circuit_id, share ----------

def test_foreign_circuit_id_rejected_and_share_ignores_foreign_jobs():
    a, _, _ = make_user()
    b, _, _ = make_user()
    circ = a.post("/api/circuits", json={"name": "A", "ir": bell_ir()}).json()
    token = a.post(f"/api/circuits/{circ['id']}/share").json()["token"]
    r = b.post("/api/jobs", json={"ir": bell_ir(), "backend_id": "qazsim", "shots": 64, "circuit_id": circ["id"]})
    assert r.status_code == 404 and code(r) == "CIRCUIT_NOT_FOUND"
    assert b.post("/api/jobs", json={"ir": bell_ir(), "backend_id": "qazsim", "shots": 64, "circuit_id": 99999999}).status_code == 404
    # задача B, привязанная к схеме A напрямую в БД, на публичной странице не появляется
    jb = run_job(b)
    with SessionLocal() as db:
        db.get(Job, jb["id"]).circuit_id = circ["id"]
        db.commit()
    anon = TestClient(app)
    assert anon.get(f"/api/share/{token}").json()["result"] is None
    ja = run_job(a, circuit_id=circ["id"])
    res = anon.get(f"/api/share/{token}").json()["result"]
    assert res is not None and res["counts"] == a.get(f"/api/jobs/{ja['id']}").json()["result"]["counts"]


# ---------- S-16 … S-18: бронь ----------

def test_email_not_leaked_in_reservations():
    t_named, t_named_email, _ = make_user("researcher", name="Иванов И.")
    t_anon, t_anon_email, _ = make_user("researcher", name="")
    member, _, _ = make_user("researcher", name="")
    now = utcnow()
    for i, teacher in enumerate((t_named, t_anon)):
        r = teacher.post("/api/reservations", json={"backend_id": "spinq_1", "title": f"L{i}",
                                                    "starts_at": (now + timedelta(days=2 + i)).isoformat(),
                                                    "ends_at": (now + timedelta(days=2 + i, hours=1)).isoformat()})
        assert r.status_code == 201, r.text
    start = (now + timedelta(days=1)).isoformat()
    end = (now + timedelta(days=10)).isoformat()
    res = member.get("/api/reservations", params={"start": start, "end": end})
    for email in (t_named_email, t_anon_email):
        assert email not in res.text
    owners = {r["owner"] for r in res.json()}
    assert "Иванов И." in owners and "—" in owners


# ---------- S-19: ошибки без деталей ----------

def test_internal_error_hides_details(monkeypatch):
    from app.backends import get_backend

    c, _, _ = make_user()

    def boom(*a, **k):
        raise RuntimeError(r"leak C:\app\secret.py")

    monkeypatch.setattr(get_backend("qazsim"), "transpile", boom)
    j = run_job(c)
    assert j["status"] == "FAILED" and j["error_code"] == "INTERNAL"
    assert "secret.py" not in str(j) and "leak" not in str(j)


# ---------- S-20 / S-21: CSV ----------

def test_csv_safe_unit():
    for v in ("=1+1", "+1", "-1", "@SUM(A1)", "\tx", "\rx"):
        assert csv_safe(v) == "'" + v
    assert csv_safe("abc") == "abc" and csv_safe(5) == 5 and csv_safe(-1.5) == -1.5
    assert safe_name('x"\r\nbad/../name') == "x___bad_.._name"[:60] or set(safe_name('x"\r\n/')) <= set("x_")


def test_jobs_export_neutralizes_formulas(member):
    j = run_job(member)
    member.patch(f"/api/jobs/{j['id']}", json={"tags": ["=1+1", "@evil"]})
    text = member.get("/api/jobs/export.csv").text.lstrip("\ufeff")
    rows = list(csv.DictReader(io.StringIO(text)))
    tags = next(r["tags"] for r in rows if r["id"] == j["id"])
    assert tags.startswith("'=1+1")  # ячейка начинается с апострофа, а не с «=»
    assert not any(cell.startswith(("=", "@")) for r in rows for cell in r.values())


def test_calibration_csv_unknown_backend_404(member):
    for name in ("nope", 'x"y', "a%0d%0ab"):
        r = member.get(f"/api/backends/{name}/calibration.csv")
        assert r.status_code == 404, name
    ok = member.get("/api/backends/qazsim_gemini/calibration.csv")
    assert ok.status_code == 200 and 'filename="calibration-qazsim_gemini.csv"' in ok.headers["content-disposition"]


# ---------- S-23: аудит раскрытия пароля ----------

def test_admin_password_reveal_is_logged(caplog):
    adm, _, adm_id = make_user("admin")
    _, _, uid = make_user("researcher")
    with SessionLocal() as db:
        cred = save_cred(db, uid, "lab-login", "Sup3rSecret!")
        cid = cred.id
    with caplog.at_level(logging.WARNING, logger="qplatform.audit"):
        r = adm.get(f"/api/admin/spinq-credentials/{cid}/password")
    assert r.status_code == 200 and r.json()["password"] == "Sup3rSecret!"
    assert f"admin_id={adm_id}" in caplog.text and f"cred_id={cid}" in caplog.text
    assert "Sup3rSecret" not in caplog.text


# ---------- IDOR: второй пользователь получает 404 ----------

def test_idor_second_user_gets_404():
    a, _, _ = make_user()
    b, _, _ = make_user()
    nb = a.post("/api/notebooks", json={"name": "n", "cells": []}).json()["id"]
    key = a.post("/api/keys", json={"name": "k"}).json()["id"]
    circ = a.post("/api/circuits", json={"name": "c", "ir": bell_ir()}).json()["id"]
    job = run_job(a)["id"]
    teacher, _, _ = make_user("researcher")
    now = utcnow()
    res = teacher.post("/api/reservations", json={"backend_id": "spinq_1", "title": "x", "starts_at": (now + timedelta(days=5)).isoformat(),
                                                  "ends_at": (now + timedelta(days=5, hours=1)).isoformat()}).json()["id"]
    checks = [
        b.get(f"/api/notebooks/{nb}"), b.put(f"/api/notebooks/{nb}", json={"name": "x", "cells": []}), b.delete(f"/api/notebooks/{nb}"),
        b.delete(f"/api/keys/{key}"),
        b.get(f"/api/circuits/{circ}"), b.delete(f"/api/circuits/{circ}"), b.post(f"/api/circuits/{circ}/share"),
        b.delete(f"/api/circuits/{circ}/share"),
        b.get(f"/api/jobs/{job}"), b.post(f"/api/jobs/{job}/cancel"), b.patch(f"/api/jobs/{job}", json={"tags": ["x"]}),
        b.delete(f"/api/reservations/{res}"),
    ]
    for r in checks:
        assert r.status_code == 404, f"{r.request.method} {r.request.url.path} -> {r.status_code}"
    # списки не содержат чужого
    assert b.get("/api/jobs").json() == [] and b.get("/api/notebooks").json() == []
    # у владельца всё на месте
    assert a.get(f"/api/jobs/{job}").status_code == 200


def test_researcher_cannot_use_admin_routes():
    s, _, _ = make_user()
    assert s.get("/api/admin/users").status_code == 403
    assert s.post("/api/backends/qazsim_gemini/calibration").status_code == 403
    assert TestClient(app).get("/api/admin/users").status_code == 401


def test_trusted_origins_setting(member, monkeypatch):
    j = run_job(member)
    url = f"/api/jobs/{j['id']}/cancel"
    assert member.post(url, headers={"Origin": "https://qrun.example"}).status_code == 403
    monkeypatch.setattr(get_settings(), "trusted_origins", "qrun.example")
    assert member.post(url, headers={"Origin": "https://qrun.example"}).status_code == 422
