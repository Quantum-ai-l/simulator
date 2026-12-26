"""E5. Нагрузка: выдерживает ли платформа 25 одновременно работающих студентов (ТЗ, таблица 2.2: p95 API < 300 мс).

Стенд — продакшен-сборка deploy/docker-compose.yml (nginx, 4 процесса uvicorn, Celery на 8 потоков, PostgreSQL, Redis).
Каждый виртуальный студент ведёт себя как интерфейс:
  вход → [отправить схему → опрашивать задачу раз в 0,7 с до конца → обновить список задач и профиль → пауза 3–8 с] × …
На каждом уровне все студенты входят одновременно — как в начале занятия.

Два пути до API:
  nginx  — все запросы с одного IP, как из компьютерного класса за общим NAT; действуют лимиты nginx;
  direct — прямо в контейнер API, минуя nginx: так выглядит нагрузка, когда у каждого студента свой адрес.

    python experiments/e5_load.py --nginx http://localhost --direct http://172.18.0.5:8000

Пользователи e5-userNN@load.kz с паролем e5-load-pass заводятся заранее через CLI (см. README экспериментов).
Результаты: experiments/results/e5_load.csv (каждый запрос), e5_load.md, e5_env.json.
"""
# Результаты в отчёте получены на конфигурации до 05.12.2026 (Qiskit Aer CPU, PennyLane Lightning CPU); скрипт обновлён под текущие бэкенды

import argparse
import asyncio
import random
import statistics
import time

import httpx

import _common

PASSWORD = "e5-load-pass"
POLL_S = 0.7  # как refetchInterval в интерфейсе
TERMINAL = {"COMPLETED", "FAILED", "REJECTED", "TIMEOUT", "CANCELLED"}


def email(i: int) -> str:
    return f"e5-user{i:02d}@load.kz"


def circuit(n: int) -> dict:
    ops = [{"id": "h", "gate": "h", "targets": [0], "column": 0}]
    ops += [{"id": f"cx{q}", "gate": "cx", "controls": [q], "targets": [q + 1], "column": q + 1} for q in range(n - 1)]
    ops += [{"id": f"m{q}", "gate": "measure", "targets": [q], "clbits": [q], "column": n} for q in range(n)]
    return {"version": "1.0", "qregs": [{"name": "q", "size": n}], "cregs": [{"name": "c", "size": n}],
            "parameters": [], "ops": ops}


class Recorder:
    def __init__(self, path: str, users: int):
        self.rows: list[dict] = []
        self.jobs: list[dict] = []
        self.path, self.users = path, users

    async def call(self, client: httpx.AsyncClient, method: str, url: str, name: str, **kw) -> httpx.Response | None:
        t = time.perf_counter()
        try:
            r = await client.request(method, url, **kw)
            status = r.status_code
        except httpx.HTTPError as e:
            r, status = None, type(e).__name__
        self.rows.append({"path": self.path, "users": self.users, "endpoint": name, "status": status,
                          "ms": round(1000 * (time.perf_counter() - t), 2)})
        return r


async def login(rec: Recorder, client: httpx.AsyncClient, i: int) -> int:
    """Вход с повтором после 429, как сделал бы человек. Возвращает число отказов 429."""
    refused = 0
    while True:
        r = await rec.call(client, "POST", "/api/auth/login", "login", json={"email": email(i), "password": PASSWORD})
        if r is not None and r.status_code == 200:
            # cookie выдаются с флагом Secure (за внешним nginx — HTTPS), стенд — HTTP: передаём их сами
            client.headers["Cookie"] = "; ".join(f"{k}={v}" for k, v in r.cookies.items())
            return refused
        refused += 1
        await asyncio.sleep(6)


async def student(rec: Recorder, base: str, i: int, until: float, qubits: int) -> dict:
    async with httpx.AsyncClient(base_url=base, timeout=60) as client:
        t0 = time.perf_counter()
        refused = await login(rec, client, i)
        login_s = time.perf_counter() - t0
        await asyncio.sleep(random.uniform(0, 3))  # студенты начинают не в одну и ту же миллисекунду
        while time.perf_counter() < until:
            body = {"ir": circuit(qubits), "backend_id": "qazsim", "shots": 1024}
            t_job = time.perf_counter()
            r = await rec.call(client, "POST", "/api/jobs", "submit", json=body)
            if r is not None and r.status_code == 201:
                job_id, status = r.json()["id"], r.json()["status"]
                while status not in TERMINAL:
                    await asyncio.sleep(POLL_S)
                    p = await rec.call(client, "GET", f"/api/jobs/{job_id}", "poll")
                    if p is not None and p.status_code == 200:
                        status = p.json()["status"]
                rec.jobs.append({"path": rec.path, "users": rec.users, "status": status,
                                 "s": time.perf_counter() - t_job})
            await rec.call(client, "GET", "/api/jobs?limit=50", "list")
            await rec.call(client, "GET", "/api/auth/me", "me")
            await asyncio.sleep(random.uniform(3, 8))
        return {"refused": refused, "login_s": login_s}


def pct(xs: list[float], p: float) -> float:
    xs = sorted(xs)
    return xs[min(len(xs) - 1, int(round(p / 100 * (len(xs) - 1))))]


async def level(path: str, base: str, users: int, seconds: float, qubits: int) -> tuple[Recorder, list[dict]]:
    rec = Recorder(path, users)
    until = time.perf_counter() + seconds
    stats = await asyncio.gather(*(student(rec, base, i, until, qubits) for i in range(1, users + 1)))
    return rec, stats


def summarize(results: list[tuple[Recorder, list[dict], float]]) -> str:
    lines = ["# E5. Нагрузка: одновременные студенты", "",
             "Время — полный HTTP-запрос с клиента, мс. «429» — отказ лимита nginx. Задача — от отправки до готового",
             "результата, с (схема GHZ, 1024 запуска, Aer CPU).", "",
             "| Путь | Студентов | Запросов в с | p50 | p95 | p99 | 429 | Ошибки | Задач | Задача, с (медиана / p95) | Вход: отказов 429 / дольше 10 с |",
             "|---|---|---|---|---|---|---|---|---|---|---|"]
    for rec, stats, seconds in results:
        ok = [r["ms"] for r in rec.rows if r["status"] == 200 or r["status"] == 201]
        n429 = sum(r["status"] == 429 for r in rec.rows)
        errors = sum(not isinstance(r["status"], int) or r["status"] >= 500 for r in rec.rows)
        done = [j["s"] for j in rec.jobs if j["status"] == "COMPLETED"]
        refused = sum(s["refused"] for s in stats)
        slow_login = sum(s["login_s"] > 10 for s in stats)
        job = f"{statistics.median(done):.2f} / {pct(done, 95):.2f}" if done else "—"
        lines.append(f"| {rec.path} | {rec.users} | {len(rec.rows) / seconds:.1f} | {pct(ok, 50):.0f} | {pct(ok, 95):.0f} | "
                     f"{pct(ok, 99):.0f} | {n429} | {errors} | {len(done)} | {job} | {refused} / {slow_login} |")
    lines += ["", "p95 по видам запросов (мс):", "", "| Путь | Студентов | submit | poll | list | me | login |", "|---|---|---|---|---|---|---|"]
    for rec, _, _ in results:
        cell = []
        for ep in ("submit", "poll", "list", "me", "login"):
            xs = [r["ms"] for r in rec.rows if r["endpoint"] == ep and r["status"] in (200, 201)]
            cell.append(f"{pct(xs, 95):.0f}" if xs else "—")
        lines.append(f"| {rec.path} | {rec.users} | {' | '.join(cell)} |")
    return "\n".join(lines) + "\n"


async def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--nginx", help="адрес через nginx, например http://localhost")
    ap.add_argument("--direct", help="адрес контейнера API, например http://172.18.0.5:8000")
    ap.add_argument("--levels", type=int, nargs="+", default=[1, 10, 25, 50])
    ap.add_argument("--seconds", type=float, default=90)
    ap.add_argument("--qubits", type=int, default=5)
    ap.add_argument("--tag", default="", help="приставка файлов результатов, например before_")
    args = ap.parse_args()
    results = []
    for path, base in (("direct", args.direct), ("nginx", args.nginx)):
        if not base:
            continue
        for users in args.levels:
            rec, stats = await level(path, base, users, args.seconds, args.qubits)
            results.append((rec, stats, args.seconds))
            print(summarize([results[-1]]).splitlines()[7], flush=True)
            await asyncio.sleep(70)  # окно лимита входа nginx (10 в минуту) — следующий уровень с чистого листа
    rows = [r for rec, _, _ in results for r in rec.rows]
    _common.write_csv(f"e5_{args.tag}load.csv", rows)
    _common.write_csv(f"e5_{args.tag}jobs.csv", [j for rec, _, _ in results for j in rec.jobs])
    text = summarize(results)
    _common.write_text(f"e5_{args.tag}load.md", text)
    _common.write_json(f"e5_{args.tag}env.json", _common.environment(
        stand="deploy/docker-compose.yml: nginx, uvicorn ×4, celery -c 8, postgres 16, redis 7 (Docker в WSL2)",
        levels=args.levels, seconds=args.seconds, qubits=args.qubits, poll_s=POLL_S))
    print(text)


if __name__ == "__main__":
    asyncio.run(main())
