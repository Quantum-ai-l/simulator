"""[Воспроизводить на коммите b851da7: дальше роли student и instructor убраны из платформы.]

E4. Проверка задач до постановки в очередь: всё ли невыполнимое отклоняется и сколько стоит проверка.

Задачи отправляются через настоящий API (POST /api/jobs) в процессе, с временной SQLite-базой.
Очередь отключена: измеряется только приём и проверка задачи, а не вычисление.
Конфигурация вычислителей — как на рабочем железе лаборатории: 32 ГБ ОЗУ, GPU RTX 4060 Ti 16 ГБ, SpinQ на 2 кубита.

Результаты: experiments/results/e4_validation.csv, e4_validation.md, e4_env.json.
"""
# Результаты в отчёте получены на конфигурации до 05.12.2026 (Qiskit Aer CPU, PennyLane Lightning CPU); скрипт обновлён под текущие бэкенды

import os
import statistics
import tempfile
import time
import uuid

import _common

_tmp = tempfile.mkdtemp(prefix="qplatform-e4-")
os.environ.update(
    QP_DATABASE_URL=f"sqlite:///{_tmp}/e4.db",
    QP_QUEUE_MODE="inline",
    QP_GPU_ENABLED="true",
    QP_GPU_MEMORY_GB="16",
    QP_SPINQ_ENABLED="true",
    QP_SPINQ_DEVICES="spinq_1",
    QP_SPINQ_QUBITS="2",
    QP_ASSISTANT_PROVIDER="offline",
)

from fastapi.testclient import TestClient  # noqa: E402

import app.services.jobs as jobs_service  # noqa: E402
from app.cli import create_user  # noqa: E402
from app.db import Base, SessionLocal, engine  # noqa: E402
from app.models import User, utcnow  # noqa: E402
from app.services.spinq_creds import save_cred  # noqa: E402
from sqlalchemy import select  # noqa: E402
from app.main import app  # noqa: E402

jobs_service.enqueue = lambda job, limit: None  # в эксперименте задачи не исполняются
Base.metadata.create_all(engine)

REPEATS = 20


# ---------- построение IR ----------

def ir(n: int, ops: list[dict], n_clbits: int | None = None, parameters: list | None = None) -> dict:
    for i, op in enumerate(ops):
        op.setdefault("id", f"op{i}")
    return {
        "version": "1.0",
        "qregs": [{"name": "q", "size": n}],
        "cregs": [{"name": "c", "size": n if n_clbits is None else n_clbits}],
        "parameters": parameters or [],
        "ops": ops,
    }


def measure_all(n: int, column: int) -> list[dict]:
    return [{"gate": "measure", "targets": [q], "clbits": [q], "column": column} for q in range(n)]


def ghz(n: int) -> dict:
    ops = [{"gate": "h", "targets": [0], "column": 0}]
    ops += [{"gate": "cx", "controls": [q], "targets": [q + 1], "column": q + 1} for q in range(n - 1)]
    return ir(n, ops + measure_all(n, n))


def bell() -> dict:
    return ghz(2)


def single(gate: str, params: list, n: int = 1) -> dict:
    return ir(n, [{"gate": gate, "targets": [0], "params": params, "column": 0}] + measure_all(n, 1))


def with_idle_wire() -> dict:
    """Белл на q[0], q[1] и пустой q[2] — как новая схема в редакторе по умолчанию."""
    ops = [{"gate": "h", "targets": [0], "column": 0}, {"gate": "cx", "controls": [0], "targets": [1], "column": 1}]
    ops += [{"gate": "measure", "targets": [q], "clbits": [q], "column": 2} for q in range(2)]
    return ir(3, ops, n_clbits=2)


def three_used_qubits() -> dict:
    return ghz(3)


def midcircuit() -> dict:
    ops = [
        {"gate": "h", "targets": [0], "column": 0},
        {"gate": "measure", "targets": [0], "clbits": [0], "column": 1},
        {"gate": "x", "targets": [0], "column": 2},
        {"gate": "measure", "targets": [0], "clbits": [0], "column": 3},
    ]
    return ir(1, ops)


def deep(depth: int) -> dict:
    ops = [{"gate": "x", "targets": [0], "column": c} for c in range(depth)]
    return ir(1, ops + measure_all(1, depth))



# ---------- сценарии ----------
# (id, описание, роль, тело запроса, ожидаемый код: None = задача принята)

CASES = [
    ("A1", "Схема Белла на QazSim (CPU)", "student", {"ir": bell(), "backend_id": "qazsim"}, None),
    ("A2", "Схема Белла на приборе SpinQ (создаётся двойник)", "student", {"ir": bell(), "backend_id": "spinq_1"}, None),
    ("A3", "Пустой провод на SpinQ отбрасывается с предупреждением", "student", {"ir": with_idle_wire(), "backend_id": "spinq_1"}, None),
    ("A4", "GHZ на 29 кубитов на GPU (8 ГиБ из 16)", "admin", {"ir": ghz(29), "backend_id": "aer_sv_gpu"}, None),
    ("R1", "GHZ на 34 кубита на QazSim: выше лимита кубитов вычислителя", "admin", {"ir": ghz(34), "backend_id": "qazsim"}, "QUBIT_LIMIT"),
    ("R2", "GHZ на 30 кубитов на GPU: нужно 16 ГиБ, доступно 14,4", "admin", {"ir": ghz(30), "backend_id": "aer_sv_gpu"}, "MEMORY_LIMIT"),
    ("R3", "Три кубита на двухкубитном SpinQ", "student", {"ir": three_used_qubits(), "backend_id": "spinq_1"}, "QUBIT_LIMIT"),
    ("R4", "Измерение в середине схемы на SpinQ", "student", {"ir": midcircuit(), "backend_id": "spinq_1"}, "MIDCIRCUIT_UNSUPPORTED"),
    ("R5", "Измерение в середине схемы на QazSim", "student", {"ir": midcircuit(), "backend_id": "qazsim"}, "MIDCIRCUIT_UNSUPPORTED"),
    ("R6", "Матрица плотности на 12 кубитов для студента", "student",
     {"ir": ghz(12), "backend_id": "qazsim", "options": {"method": "density_matrix"}}, "QUOTA_DENSITY"),
    ("R7", "Матрица плотности на 16 кубитов (лимит метода 14)", "admin",
     {"ir": ghz(16), "backend_id": "aer_sv_gpu", "options": {"method": "density_matrix"}}, "DENSITY_LIMIT"),
    ("R9", "Метод MPS на GPU", "admin",
     {"ir": bell(), "backend_id": "aer_sv_gpu", "options": {"method": "matrix_product_state"}}, "METHOD_UNSUPPORTED"),
    ("R10", "25 кубитов при квоте студента 24", "student", {"ir": ghz(25), "backend_id": "qazsim"}, "QUOTA_QUBITS"),
    ("R11", "100 000 запусков при лимите студента 8192", "student",
     {"ir": bell(), "backend_id": "qazsim", "shots": 100_000}, "SHOTS_LIMIT"),
    ("R12", "Глубина 250 при лимите гостя 200", "guest", {"ir": deep(250), "backend_id": "qazsim"}, "QUOTA_DEPTH"),
    ("R13", "Гость запускает задачу на GPU", "guest", {"ir": bell(), "backend_id": "aer_sv_gpu"}, "ROLE_FORBIDDEN"),
    ("R14", "Несуществующий вычислитель", "student", {"ir": bell(), "backend_id": "ibm_kyiv"}, "BACKEND_UNKNOWN"),
    ("R15", "Quantum Inspire, ещё не подключён", "admin", {"ir": bell(), "backend_id": "quantum_inspire_tuna"}, "BACKEND_DISABLED"),
    ("R16", "Неизвестный гейт", "student", {"ir": ir(1, [{"gate": "foo", "targets": [0], "column": 0}]), "backend_id": "qazsim"}, "IR_INVALID"),
    ("R17", "Кубит вне регистра", "student", {"ir": ir(2, [{"gate": "h", "targets": [5], "column": 0}]), "backend_id": "qazsim"}, "IR_INVALID"),
    ("R18", "Две операции на одном кубите в одной колонке", "student",
     {"ir": ir(1, [{"gate": "h", "targets": [0], "column": 0}, {"gate": "x", "targets": [0], "column": 0}]), "backend_id": "qazsim"},
     "IR_INVALID"),
    ("R19", "Попытка выполнить код в выражении параметра", "student",
     {"ir": single("rx", [{"expr": "__import__('os').system('dir')"}]), "backend_id": "qazsim"}, "IR_INVALID"),
    ("R20", "Необъявленный параметр в выражении", "student",
     {"ir": single("rx", [{"expr": "2*theta"}]), "backend_id": "qazsim"}, "IR_INVALID"),
    ("R21", "Деление на ноль в выражении параметра", "student",
     {"ir": single("rx", [{"expr": "1/0"}]), "backend_id": "qazsim"}, "IR_INVALID"),
]


def login(client: TestClient, role: str) -> None:
    email = f"e4-{role}-{uuid.uuid4().hex[:8]}@example.com"
    create_user(email, "password123", role, role)
    r = client.post("/api/auth/login", json={"email": email, "password": "password123"})
    assert r.status_code == 200, r.text
    # вторая авторизация SpinQ: логин заведён и подтверждён админом, иначе задачи на прибор не принимаются
    with SessionLocal() as db:
        uid = db.scalar(select(User.id).where(User.email == email))
        save_cred(db, uid, "e4-spinq", "e4-spinq-password").activated_at = utcnow()
        db.commit()


def cancel(client: TestClient, job: dict) -> None:
    """Принятые задачи отменяются, чтобы не упереться в квоту одновременных задач."""
    for job_id in (job["id"], job.get("twin_job_id")):
        if job_id:
            client.post(f"/api/jobs/{job_id}/cancel")


def run_case(case) -> dict:
    cid, desc, role, body, expected = case
    times, statuses, codes, messages, warnings = [], set(), set(), set(), set()
    with TestClient(app, raise_server_exceptions=False) as client:
        login(client, role)
        for _ in range(REPEATS):
            t0 = time.perf_counter()
            r = client.post("/api/jobs", json=body)
            times.append((time.perf_counter() - t0) * 1000)
            statuses.add(r.status_code)
            data = r.json() if r.headers.get("content-type", "").startswith("application/json") else {}
            if r.status_code == 201:
                codes.add(None)
                warnings.update(w["code"] for w in data.get("warnings", []))
                cancel(client, data)
            else:
                detail = data.get("detail", {}) if isinstance(data.get("detail"), dict) else {}
                codes.add(detail.get("code"))
                messages.add(detail.get("message") or r.text[:200])
    code = codes.pop() if len(codes) == 1 else "/".join(sorted(str(c) for c in codes))
    times.sort()
    return {
        "id": cid,
        "description": desc,
        "role": role,
        "expected": expected or "принята",
        "http": "/".join(str(s) for s in sorted(statuses)),
        "code": code or "принята",
        "ok": (code == expected) and len(statuses) == 1,
        "warnings": ", ".join(sorted(warnings)),
        "median_ms": round(statistics.median(times), 1),
        "p95_ms": round(times[int(0.95 * (len(times) - 1))], 1),
        "message_ru": " | ".join(sorted(m for m in messages if m)),
    }


def summary(rows: list[dict]) -> str:
    ok = sum(r["ok"] for r in rows)
    lines = [
        "# E4. Проверка задач до постановки в очередь", "",
        f"Сценариев: {len(rows)}, совпало с ожиданием: {ok}. По {REPEATS} запросов на сценарий, время — полный HTTP-запрос в процессе.", "",
        "| № | Сценарий | Роль | Ожидалось | HTTP | Ответ | Верно | Медиана, мс | p95, мс |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ]
    for r in rows:
        answer = r["code"] + (f" ({r['warnings']})" if r["warnings"] else "")
        lines.append(
            f"| {r['id']} | {r['description']} | {r['role']} | {r['expected']} | {r['http']} | {answer} | "
            f"{'да' if r['ok'] else '**нет**'} | {r['median_ms']:g} | {r['p95_ms']:g} |"
        )
    lines += ["", "## Сообщения пользователю (русский текст по умолчанию)", ""]
    lines += [f"- **{r['id']}** {r['message_ru']}" for r in rows if r["message_ru"]]
    return "\n".join(lines) + "\n"


def main() -> None:
    rows = []
    for case in CASES:
        row = run_case(case)
        rows.append(row)
        print(f"{row['id']:>4} {'OK ' if row['ok'] else 'FAIL'} {row['code']:<24} {row['median_ms']:>7} мс  {row['description']}")
    _common.write_csv("e4_validation.csv", rows)
    _common.write_json("e4_env.json", _common.environment(
        repeats=REPEATS, cpu_memory_gb=32, gpu_memory_gb=16, spinq_qubits=2, queue="disabled (validation only)",
    ))
    _common.write_text("e4_validation.md", summary(rows))
    print(f"Совпало: {sum(r['ok'] for r in rows)} из {len(rows)}")


if __name__ == "__main__":
    main()
