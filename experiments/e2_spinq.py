"""E2. Набор схем для настольного ЯМР-прибора SpinQ: измерения через платформу и их разбор.

1. Проверить набор без прибора и сервера (идеальные ответы, число запусков, оценка времени):
       backend\\.venv\\Scripts\\python experiments\\e2_spinq.py plan
2. Измерить (ключ создаётся в кабинете, «Ключи доступа»; логин SpinQ должен быть сохранён на платформе):
       $env:QP_API_KEY = "qp_..."
       backend\\.venv\\Scripts\\python experiments\\e2_spinq.py run --url http://localhost:8080 --backend spinq_1
   Прервали или прибор завис: та же команда продолжит с места остановки. --quick: короткая проба на 15 запусков.
3. Разобрать:
       backend\\.venv\\Scripts\\python experiments\\e2_spinq.py report --name spinq_1

Как устроено измерение
- Блоки: в каждом блоке все схемы по разу в случайном порядке (зерно записано). ЯМР-прибор меняется от часа к часу,
  и если мерить по одной схеме подряд, разницу схем не отличить от разницы времени (arXiv:2611.34433).
- Единица повторения — блок, а не shot: прибор отдаёт населённости ансамбля, shots не уменьшает его ошибку.
- Сравнение идёт с точным ответом, посчитанным здесь же. Двойник платформы записывается рядом как проверка.
"""

import argparse
import json
import math
import os
import random
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "sdk" / "python"))
from _common import RESULTS, environment, write_csv  # noqa: E402

BLOCKS, SHOTS, SEED, MINUTES = 10, 4096, 2026, 2.1  # минут на запуск: оценка из arXiv:2611.34433, на своём приборе уточнить
STATES = ("00", "01", "10", "11")  # старший кубит слева, как в Qiskit
HEAD = 'OPENQASM 2.0;\ninclude "qelib1.inc";\nqreg q[2];\ncreg c[2];\n'


def ladder(n: int) -> str:
    """n вентилей CX подряд; барьеры не дают компилятору сократить пары. Нечётное n: идеальный ответ всегда Белл."""
    return "h q[0];\n" + "barrier q;\n".join(["cx q[0],q[1];\n"] * n)


CIRCUITS = {  # имя: (группа, что проверяем, тело)
    "x0": ("basis", "порядок битов: должно быть 01", "x q[0];\nrz(0.3) q[1];\n"),
    "x1": ("basis", "порядок битов: должно быть 10", "rz(0.3) q[0];\nx q[1];\n"),
    "x0x1": ("basis", "оба кубита в 1", "x q[0];\nx q[1];\n"),
    "uniform": ("product", "равные вероятности четырёх состояний", "h q[0];\nh q[1];\n"),
    "tilt": ("product", "несимметричные вероятности: ловит перепутанные кубиты", "ry(pi/3) q[0];\nry(2*pi/5) q[1];\n"),
    "bell": ("entangled", "запутанность, один CX", ladder(1)),
    "psi": ("entangled", "другое состояние Белла: 01 и 10", "x q[1];\nh q[0];\ncx q[0],q[1];\n"),
    "cx3": ("depth", "три CX, ответ тот же, что у bell", ladder(3)),
    "cx5": ("depth", "пять CX", ladder(5)),
    "cx9": ("depth", "девять CX", ladder(9)),
    "deutsch": ("algorithm", "Дойч, сбалансированная функция: кубит 0 всегда 1", "x q[1];\nh q[0];\nh q[1];\ncx q[0],q[1];\nh q[0];\nh q[1];\n"),
    "grover11": ("algorithm", "Гровер, ищем 11", "h q[0];\nh q[1];\ncz q[0],q[1];\nh q[0];\nh q[1];\nx q[0];\nx q[1];\ncz q[0],q[1];\nx q[0];\nx q[1];\nh q[0];\nh q[1];\n"),
    "grover01": ("algorithm", "Гровер, ищем 01", "h q[0];\nh q[1];\nx q[1];\ncz q[0],q[1];\nx q[1];\nh q[0];\nh q[1];\nx q[0];\nx q[1];\ncz q[0],q[1];\nx q[0];\nx q[1];\nh q[0];\nh q[1];\n"),
}
QUICK = ("x0", "x1", "bell", "cx9", "grover11")
DEPTH = {"bell": 1, "cx3": 3, "cx5": 5, "cx9": 9}


def qasm(name: str) -> str:
    return HEAD + CIRCUITS[name][2] + "measure q -> c;\n"


def ideal(name: str) -> dict[str, float]:
    from qiskit import QuantumCircuit
    from qiskit.quantum_info import Statevector

    p = Statevector(QuantumCircuit.from_qasm_str(HEAD + CIRCUITS[name][2])).probabilities_dict()
    return {s: float(p.get(s, 0.0)) for s in STATES}


def tvd(p: dict, q: dict) -> float:
    return sum(abs(p.get(s, 0) - q.get(s, 0)) for s in STATES) / 2


def fidelity(p: dict, q: dict) -> float:
    return min(1.0, sum(math.sqrt(p.get(s, 0) * q.get(s, 0)) for s in STATES) ** 2)


def share(counts: dict | None) -> dict[str, float]:
    if not counts:
        raise ValueError("пустой ответ")
    bad = set(counts) - set(STATES)
    if bad:
        raise ValueError(f"неожиданные состояния {sorted(bad)}")
    n = sum(counts.values())
    return {s: counts.get(s, 0) / n for s in STATES}


def schedule(names, blocks: int, seed: int) -> list[tuple[int, int, str]]:
    rng, out = random.Random(seed), []
    for b in range(1, blocks + 1):
        order = list(names)
        rng.shuffle(order)
        out += [(b, i, n) for i, n in enumerate(order, 1)]
    return out


# ---------- команды ----------

def plan(a) -> None:
    from qiskit import QuantumCircuit

    print(f"{'схема':9} {'группа':10} {'CX/CZ':>5}  {'00':>6} {'01':>6} {'10':>6} {'11':>6}  что проверяем")
    for n, (group, why, _) in CIRCUITS.items():
        ops = QuantumCircuit.from_qasm_str(qasm(n)).count_ops()
        print(f"{n:9} {group:10} {ops.get('cx', 0) + ops.get('cz', 0):5}  " + " ".join(f"{v:6.3f}" for v in ideal(n).values()) + f"  {why}")
    for title, k, b in (("полный набор", len(CIRCUITS), BLOCKS), ("проба --quick", len(QUICK), 3)):
        print(f"{title}: {k} схем × {b} блоков = {k * b} запусков, около {k * b * MINUTES / 60:.1f} ч на один прибор")


def run(a) -> None:
    from qplatform import Client, QPlatformError

    key = os.environ.get("QP_API_KEY")
    if not key:
        sys.exit("Не задан ключ: $env:QP_API_KEY = \"qp_...\"")
    qp, name = Client(a.url, key, timeout=60), a.name or a.backend
    todo = schedule(QUICK if a.quick else CIRCUITS, 3 if a.quick else a.blocks, a.seed)
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    log, setup = out / f"e2_{name}.jsonl", {"backend": a.backend, "shots": a.shots, "seed": a.seed, "quick": a.quick}
    lines = [json.loads(x) for x in log.read_text(encoding="utf-8").splitlines()] if log.exists() else []
    if lines and lines[0]["setup"] != setup:
        sys.exit(f"{log.name} начат с другими настройками: {lines[0]['setup']}. Задайте другое --name.")
    done = {(r["block"], r["circuit"]) for r in lines if "counts" in r}
    if not lines:
        (out / f"e2_{name}_env.json").write_text(json.dumps(environment(**setup, url=a.url), ensure_ascii=False, indent=2), encoding="utf-8")
    fails = 0
    for i, (block, pos, circ) in enumerate(todo, 1):
        if (block, circ) in done:
            continue
        rec = {"setup": setup, "block": block, "position": pos, "circuit": circ, "sent": datetime.now(timezone.utc).isoformat(timespec="seconds")}
        t0 = time.perf_counter()
        try:
            job = qp.run(qasm(circ), backend=a.backend, shots=a.shots, seed=a.seed, timeout=a.timeout)
            rec["seconds"] = round(time.perf_counter() - t0, 2)
            share(job.counts)
            rec |= {"counts": job.counts, "job": job.id, "device": job.device_id, "runtime_ms": job.runtime_ms, "meta": (job.raw.get("result") or {}).get("meta")}
            if job.twin_job_id:
                rec["twin"] = qp.wait(job.twin_job_id, timeout=120).counts
            fails = 0
            note = f"TVD {tvd(share(job.counts), ideal(circ)):.3f}"
        except (QPlatformError, TimeoutError, ValueError, OSError) as e:
            fails += 1
            rec["error"], note = str(e)[:300], f"ОШИБКА {e}"
        with log.open("a", encoding="utf-8") as f:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")
        print(f"[{i}/{len(todo)}] блок {block} {circ:9} {time.perf_counter() - t0:6.1f} с  {note}", flush=True)
        if fails >= 3:
            sys.exit("Три ошибки подряд. Проверьте прибор и запустите ту же команду: готовые запуски сохранены.")
    print("Готово. Разбор: report --name", name)


def mean_ci(v: list[float]) -> tuple[float, float]:
    from scipy import stats

    n, m = len(v), sum(v) / len(v)
    if n < 2:
        return m, float("nan")
    return m, float(stats.t.ppf(0.975, n - 1)) * math.sqrt(sum((x - m) ** 2 for x in v) / (n - 1) / n)


def analyse(lines: list[dict]) -> tuple[list[dict], list[str]]:
    from scipy import stats

    rows, notes = [], []
    for k, r in enumerate(x for x in lines if "counts" in x):
        p, q = share(r["counts"]), ideal(r["circuit"])
        rows.append({"order": k + 1, "block": r["block"], "position": r["position"], "circuit": r["circuit"], "group": CIRCUITS[r["circuit"]][0], "sent": r["sent"], "device": r.get("device"),
                     **{f"p{s}": round(p[s], 5) for s in STATES}, "tvd": round(tvd(p, q), 5), "fidelity": round(fidelity(p, q), 5),
                     "twin_tvd": round(tvd(share(r["twin"]), q), 5) if r.get("twin") else None, "seconds": r.get("seconds"), "device_seconds": (r.get("meta") or {}).get("device_seconds")})
    by = {c: [r for r in rows if r["circuit"] == c] for c in CIRCUITS}
    # порядок битов: перепутанные кубиты делают все остальные сравнения бессмысленными
    for c, want in (("x0", "01"), ("x1", "10")):
        if by[c]:
            m = {s: sum(r[f"p{s}"] for r in by[c]) / len(by[c]) for s in STATES}
            top = max(m, key=m.get)
            notes.append(f"Порядок битов, {c}: чаще всего {top} (ожидали {want}), " + ("верно." if top == want else "НЕВЕРНО: проверьте SPINQ_BITORDER у агента, остальным числам верить нельзя."))
    # дрейф: отклонение TVD от среднего своей схемы в зависимости от порядка запуска
    if len(rows) > 10:
        mean = {c: sum(r["tvd"] for r in v) / len(v) for c, v in by.items() if v}
        rho, p = stats.spearmanr([r["order"] for r in rows], [r["tvd"] - mean[r["circuit"]] for r in rows])
        notes.append(f"Дрейф за время измерения: ρ Спирмена = {rho:+.2f}, p = {p:.3f}. " + ("Ошибка заметно менялась со временем, в статье это надо указать." if p < 0.05 else "Заметного тренда нет."))
    # ошибка на один CX: наклон по каждому блоку отдельно, затем интервал по блокам
    slopes = []
    for b in sorted({r["block"] for r in rows}):
        pts = [(DEPTH[r["circuit"]], r["tvd"]) for r in rows if r["block"] == b and r["circuit"] in DEPTH]
        if len(pts) == len(DEPTH):
            slopes.append(float(stats.linregress(*zip(*pts)).slope))
    if len(slopes) > 1:
        m, h = mean_ci(slopes)
        notes.append(f"Прирост TVD на один дополнительный CX: {m:+.4f} ± {h:.4f} (95 % интервал по {len(slopes)} блокам).")
    bad = sum("error" in x for x in lines)
    notes.append(f"Успешных запусков {len(rows)}, ошибок {bad}. Приборы: {', '.join(sorted({str(r['device']) for r in rows}))}.")
    return rows, notes


def report(a) -> None:
    out = Path(a.out)
    lines = [json.loads(x) for x in (out / f"e2_{a.name}.jsonl").read_text(encoding="utf-8").splitlines()]
    rows, notes = analyse(lines)
    if not rows:
        sys.exit("Успешных запусков нет.")
    if out.resolve() == RESULTS.resolve():
        write_csv(f"e2_{a.name}.csv", rows)
    md = [f"# E2, {a.name}", "", "Единица повторения: блок. ± — 95 % интервал среднего (t-распределение).", "",
          "| Схема | Группа | n | TVD | Верность Хеллингера | TVD двойника | Время задачи, с |", "|---|---|---|---|---|---|---|"]
    show = lambda v, d=3: "нет" if not v else (lambda m, h: f"{m:.{d}f}" + ("" if math.isnan(h) else f" ± {h:.{d}f}"))(*mean_ci(v))  # noqa: E731
    for c in CIRCUITS:
        v = [r for r in rows if r["circuit"] == c]
        if v:
            md.append(f"| {c} | {v[0]['group']} | {len(v)} | {show([r['tvd'] for r in v])} | {show([r['fidelity'] for r in v])} | {show([r['twin_tvd'] for r in v if r['twin_tvd'] is not None])} | {show([r['seconds'] for r in v if r['seconds']], 1)} |")
    md += ["", *[f"- {n}" for n in notes], ""]
    (out / f"e2_{a.name}.md").write_text("\n".join(md), encoding="utf-8")
    print("\n".join(md))


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("plan")
    r = sub.add_parser("run")
    r.add_argument("--url", default="http://localhost:8080")
    r.add_argument("--backend", default="spinq_1", help="id прибора; общий пул spinq брать нельзя: смешает разные приборы")
    r.add_argument("--name", help="имя файла результатов, по умолчанию id прибора")
    r.add_argument("--blocks", type=int, default=BLOCKS)
    r.add_argument("--shots", type=int, default=SHOTS)
    r.add_argument("--seed", type=int, default=SEED)
    r.add_argument("--timeout", type=float, default=1800, help="сколько ждать одну задачу, с")
    r.add_argument("--quick", action="store_true")
    p = sub.add_parser("report")
    p.add_argument("--name", required=True)
    for x in (r, p):
        x.add_argument("--out", default=str(RESULTS))
    a = ap.parse_args()
    if a.cmd == "run" and a.backend == "spinq":
        ap.error("spinq это общий пул. Укажите один прибор, например spinq_1.")
    {"plan": plan, "run": run, "report": report}[a.cmd](a)


if __name__ == "__main__":
    main()
