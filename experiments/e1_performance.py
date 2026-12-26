"""E1. Производительность симуляторов: время и память от числа кубитов, CPU против GPU.

Схемы: GHZ, QFT и случайная схема глубины 20 (seed фиксирован). Вычислители — адаптеры платформы
(AerBackend, LightningBackend), т.е. замеряется ровно то, что выполняет воркер: transpile() один раз,
затем submit() REPEATS раз, в таблицу идёт медиана. Время — только submit() (симуляция + выборка).

Память: пик во время прогона минус уровень до него. CPU — RSS процесса, GPU — занятая память карты
по nvidia-smi (в WSL память по процессам недоступна). Опрос идёт из отдельного процесса. Сравнивается с формулой 16·2ⁿ байт (1.11).

Запуск — в Linux/WSL с GPU-пакетами (deploy/GPU.md):
    ~/qp-venv/bin/python experiments/e1_performance.py            # полный прогон
    ~/qp-venv/bin/python experiments/e1_performance.py --quick    # проверка скрипта, до 16 кубитов

Результаты: experiments/results/e1_performance.csv, e1_performance.md, e1_env.json.
"""
# Результаты в отчёте получены на конфигурации до 05.12.2026 (Qiskit Aer CPU, PennyLane Lightning CPU); скрипт обновлён под текущие бэкенды

import argparse
import csv
import gc
import multiprocessing
import os
import statistics
import subprocess
import time

import _common
import psutil
from qiskit import QuantumCircuit
from qiskit.circuit.library import QFTGate
from qiskit.circuit.random import random_circuit

from app.backends.base import RunOptions
from app.backends.simulators import AerBackend, LightningBackend
from app.quantum import statevector_bytes

GB = 1024**3
REPEATS = 5
SHOTS = 1000
RANDOM_DEPTH = 20
# Если медиана на n кубитах дольше, больше n для этой пары «схема × вычислитель» не пробуем:
# время растёт ~вдвое на кубит, следующий шаг занял бы минуты на каждый повтор.
STOP_AFTER_S = 30.0


# ---------- схемы ----------

def ghz(n: int) -> QuantumCircuit:
    qc = QuantumCircuit(n)
    qc.h(0)
    for i in range(n - 1):
        qc.cx(i, i + 1)
    qc.measure_all()
    return qc


def qft(n: int) -> QuantumCircuit:
    qc = QuantumCircuit(n)
    qc.h(range(n))  # не нулевое состояние на входе, иначе QFT тривиальна
    qc.append(QFTGate(n), range(n))
    qc.measure_all()
    return qc


def random(n: int) -> QuantumCircuit:
    qc = random_circuit(n, RANDOM_DEPTH, max_operands=2, seed=1000 + n)
    qc.measure_all()
    return qc


CIRCUITS = {"ghz": ghz, "qft": qft, "random": random}


# ---------- замер памяти ----------

def gpu_used_bytes() -> int:
    out = subprocess.run(
        ["nvidia-smi", "--query-gpu=memory.used", "--format=csv,noheader,nounits"],
        capture_output=True, text=True, timeout=10,
    )
    return int(out.stdout.split()[0]) * 1024**2


def _monitor(conn, pid: int, interval: float) -> None:
    """Отдельный процесс: Aer держит GIL всё время расчёта, и поток в том же процессе пик не увидит."""
    proc = psutil.Process(pid)
    while True:
        msg = conn.recv()
        if msg == "quit":
            return
        read = gpu_used_bytes if msg == "GPU" else (lambda: proc.memory_info().rss)
        base = peak = read()
        conn.send("ready")
        while not conn.poll(interval):
            peak = max(peak, read())
        conn.recv()  # "stop"
        conn.send((base, peak))


class PeakMemory:
    """Пик памяти за время прогона: RSS процесса (CPU) или занятая память карты (GPU)."""

    def __init__(self, interval: float = 0.02):
        ctx = multiprocessing.get_context("spawn")
        self.conn, child = ctx.Pipe()
        self.proc = ctx.Process(target=_monitor, args=(child, os.getpid(), interval), daemon=True)
        self.proc.start()

    def measure(self, device: str):
        return _Measure(self.conn, device)

    def close(self):
        self.conn.send("quit")
        self.proc.join()


class _Measure:
    def __init__(self, conn, device: str):
        self.conn, self.device = conn, device

    def __enter__(self):
        self.conn.send(self.device)
        self.conn.recv()  # базовый уровень снят до начала прогона
        return self

    def __exit__(self, *exc):
        self.conn.send("stop")
        base, peak = self.conn.recv()
        self.used = max(peak - base, 0)


# ---------- прогон ----------

def backends(gpu_gb: float) -> list:
    cpu_mem = psutil.virtual_memory().total
    out = [
        AerBackend("aer_sv_cpu", "Qiskit Aer · CPU", "CPU", cpu_mem, "guest"),
        LightningBackend("lightning_qubit", "PennyLane Lightning · CPU", "CPU", cpu_mem, "guest"),
    ]
    if gpu_gb:
        out += [
            AerBackend("aer_sv_gpu", "Qiskit Aer · GPU", "GPU", gpu_gb * GB, "researcher"),
            LightningBackend("lightning_gpu", "PennyLane Lightning · GPU", "GPU", gpu_gb * GB, "researcher"),
        ]
    return out


def run_once(monitor: PeakMemory, backend, tc, opts) -> tuple[float, int]:
    gc.collect()
    with monitor.measure(backend.device) as mem:
        t0 = time.perf_counter()
        backend.submit(tc, SHOTS, opts)
        elapsed = time.perf_counter() - t0
    return elapsed, mem.used


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--quick", action="store_true", help="до 16 кубитов, 2 повтора — проверка скрипта")
    ap.add_argument("--gpu-gb", type=float, default=16.0, help="память GPU; 0 — только CPU")
    ap.add_argument("--max-qubits", type=int, default=29)
    # WSL видит 15 ГБ из 32: на 29 кубитах Lightning CPU (вектор 8 ГиБ + выборка) убивается OOM-killer
    ap.add_argument("--cpu-max-qubits", type=int, default=28)
    ap.add_argument("--only", nargs="*", default=[], metavar="СХЕМА:ВЫЧИСЛИТЕЛЬ",
                    help="перемерить только эти серии (qft:lightning_qubit) и заменить их в готовом CSV")
    args = ap.parse_args()

    repeats = 2 if args.quick else REPEATS
    max_n = 16 if args.quick else args.max_qubits
    sizes = [n for n in (*range(10, 25, 2), *range(25, 31)) if n <= max_n]
    sims = backends(args.gpu_gb)

    # прогрев: инициализация CUDA и загрузка библиотек не должны попасть в первый замер
    for b in sims:
        opts = RunOptions(seed_transpiler=0, seed_simulator=0)
        b.submit(b.transpile(ghz(4), opts), 10, opts)

    suffix = "_quick" if args.quick else ""
    monitor = PeakMemory()
    only = {tuple(x.split(":")) for x in args.only}
    rows = []
    if only:  # остальные серии берём из прошлого полного прогона
        with (_common.RESULTS / f"e1_performance{suffix}.csv").open(encoding="utf-8") as f:
            rows = [_typed(r) for r in csv.DictReader(f) if (r["circuit"], r["backend"]) not in only]
    for name, make in CIRCUITS.items():
        for b in sims:
            if only and (name, b.id) not in only:
                continue
            for n in sizes:
                if b.device == "CPU" and n > args.cpu_max_qubits:
                    break
                if statevector_bytes(n) > b.memory_bytes * b.headroom:
                    print(f"{name:6} {b.id:16} n={n}: не помещается в память — дальше не идём")
                    break
                opts = RunOptions(seed_transpiler=0, seed_simulator=0)
                tc = b.transpile(make(n), opts)
                samples = [run_once(monitor, b, tc, opts) for _ in range(repeats)]
                times = [t for t, _ in samples]
                med = statistics.median(times)
                row = {
                    "circuit": name, "backend": b.id, "device": b.device, "n_qubits": n,
                    "gates": len(tc.circuit.data), "depth": tc.circuit.depth(),
                    "time_median_s": round(med, 4), "time_min_s": round(min(times), 4),
                    "time_max_s": round(max(times), 4), "repeats": repeats,
                    "mem_peak_mb": round(max(m for _, m in samples) / 1024**2, 1),
                    "mem_formula_mb": round(statevector_bytes(n) / 1024**2, 1),
                }
                rows.append(row)
                _common.write_csv(f"e1_performance{suffix}.csv", rows)  # после каждого замера — на случай падения
                print(f"{name:6} {b.id:16} n={n:2}  {med:8.3f} s  mem {row['mem_peak_mb']:8.1f} MB "
                      f"(формула {row['mem_formula_mb']:.1f})", flush=True)
                del tc
                if med > STOP_AFTER_S:
                    print(f"{name:6} {b.id:16} медиана > {STOP_AFTER_S:.0f} с — дальше не идём")
                    break

    monitor.close()
    order = [b.id for b in sims]
    rows.sort(key=lambda r: (list(CIRCUITS).index(r["circuit"]), order.index(r["backend"]), r["n_qubits"]))
    _common.write_csv(f"e1_performance{suffix}.csv", rows)
    _common.write_json(f"e1_env{suffix}.json", _common.environment(
        gpu=_common.gpu_info(), repeats=repeats, shots=SHOTS, random_depth=RANDOM_DEPTH,
        stop_after_s=STOP_AFTER_S, gpu_memory_gb=args.gpu_gb, cpu_max_qubits=args.cpu_max_qubits, remeasured=args.only,
        qiskit_aer=_version("qiskit-aer-gpu-cu11") or _version("qiskit-aer"),
        pennylane_lightning=_version("pennylane-lightning"),
        pennylane_lightning_gpu=_version("pennylane-lightning-gpu"),
    ))
    _common.write_text(f"e1_performance{suffix}.md", summary(rows))
    print("готово:", _common.RESULTS)


def _typed(r: dict) -> dict:
    ints = ("n_qubits", "gates", "depth", "repeats")
    return {k: int(v) if k in ints else v if k in ("circuit", "backend", "device") else float(v) for k, v in r.items()}


def _version(pkg: str) -> str | None:
    from importlib.metadata import PackageNotFoundError, version

    try:
        return version(pkg)
    except PackageNotFoundError:
        return None


def summary(rows: list[dict]) -> str:
    """Таблица ускорения GPU относительно CPU того же фреймворка, по каждой схеме."""
    t = {(r["circuit"], r["backend"], r["n_qubits"]): r["time_median_s"] for r in rows}
    sizes = sorted({r["n_qubits"] for r in rows})
    lines = ["# E1. Производительность симуляторов", "",
             "Медиана времени submit(), секунды. «×» — ускорение GPU относительно CPU того же фреймворка.", ""]
    for circ in CIRCUITS:
        lines += [f"## {circ}", "",
                  "| n | Aer CPU | Aer GPU | × | Lightning CPU | Lightning GPU | × |",
                  "|---|---|---|---|---|---|---|"]
        for n in sizes:
            cells = []
            for cpu, gpu in (("aer_sv_cpu", "aer_sv_gpu"), ("lightning_qubit", "lightning_gpu")):
                a, b = t.get((circ, cpu, n)), t.get((circ, gpu, n))
                cells += [f"{a:.3f}" if a else "—", f"{b:.3f}" if b else "—",
                          f"{a / b:.1f}" if a and b else "—"]
            lines.append(f"| {n} | " + " | ".join(cells) + " |")
        lines.append("")
    return "\n".join(lines)


if __name__ == "__main__":
    main()
