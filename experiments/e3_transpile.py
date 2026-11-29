"""E3. Транспиляция: во что превращаются типовые схемы на разных топологиях и уровнях оптимизации.

Для каждой схемы и цели — уровни 0–3, по 10 зёрен (эвристики размещения случайны).
Метрики считаются той же функцией, что и отчёт транспиляции на платформе (app.quantum._stats).

Результаты: experiments/results/e3_transpile.csv (сырые данные), e3_transpile.md (сводка), e3_env.json.
"""

import statistics
import time

import _common  # noqa: F401  — путь к backend
from qiskit import QuantumCircuit, transpile
from qiskit.circuit.library import QFTGate
from qiskit.circuit.random import random_circuit
from qiskit.transpiler import CouplingMap

from app.backends.hardware import SPINQ_BASIS
from app.quantum import _stats

SEEDS = range(10)
LEVELS = (0, 1, 2, 3)
IBM_BASIS = ["rz", "sx", "x", "cx"]


# ---------- схемы ----------

def bell() -> QuantumCircuit:
    qc = QuantumCircuit(2)
    qc.h(0)
    qc.cx(0, 1)
    return qc


def ghz(n: int) -> QuantumCircuit:
    qc = QuantumCircuit(n)
    qc.h(0)
    for i in range(n - 1):
        qc.cx(i, i + 1)
    return qc


def qft(n: int) -> QuantumCircuit:
    qc = QuantumCircuit(n)
    qc.append(QFTGate(n), range(n))
    return qc


def toffoli() -> QuantumCircuit:
    qc = QuantumCircuit(3)
    qc.ccx(0, 1, 2)
    return qc


def grover3() -> QuantumCircuit:
    """Одна итерация Гровера на 3 кубитах, помечено состояние |111⟩."""
    qc = QuantumCircuit(3)
    qc.h(range(3))
    qc.h(2)
    qc.ccx(0, 1, 2)
    qc.h(2)
    qc.h(range(3))
    qc.x(range(3))
    qc.h(2)
    qc.ccx(0, 1, 2)
    qc.h(2)
    qc.x(range(3))
    qc.h(range(3))
    return qc


def qaoa_ring4(gamma: float = 0.4, beta: float = 0.7) -> QuantumCircuit:
    """QAOA p=1 для MaxCut на кольце из 4 вершин."""
    qc = QuantumCircuit(4)
    qc.h(range(4))
    for a, b in ((0, 1), (1, 2), (2, 3), (3, 0)):
        qc.cx(a, b)
        qc.rz(2 * gamma, b)
        qc.cx(a, b)
    qc.rx(2 * beta, range(4))
    return qc


def hea4(layers: int = 2) -> QuantumCircuit:
    """Аппаратно-эффективный анзац VQE: слои RY и цепочка CX."""
    qc = QuantumCircuit(4)
    angle = 0.1
    for _ in range(layers):
        for q in range(4):
            qc.ry(angle, q)
            angle += 0.1
        for q in range(3):
            qc.cx(q, q + 1)
    for q in range(4):
        qc.ry(angle, q)
        angle += 0.1
    return qc


CIRCUITS = {
    "bell": bell(),
    "toffoli": toffoli(),
    "grover3": grover3(),
    "ghz5": ghz(5),
    "qft5": qft(5),
    "qaoa_ring4": qaoa_ring4(),
    "hea4": hea4(),
    "random5": random_circuit(5, depth=10, max_operands=2, seed=7),
    "ghz8": ghz(8),
    "qft8": qft(8),
}

# ---------- цели ----------

TARGETS = {
    "all_to_all": {"label": "Без ограничений связности, базис IBM", "basis": IBM_BASIS, "coupling": None, "max_qubits": 99},
    "line8": {"label": "Линейная цепочка из 8 кубитов, базис IBM", "basis": IBM_BASIS,
              "coupling": CouplingMap.from_line(8), "max_qubits": 8},
    "heavy_hex19": {"label": "Heavy-hex из 19 кубитов, базис IBM", "basis": IBM_BASIS,
                    "coupling": CouplingMap.from_heavy_hex(3), "max_qubits": 19},
    "spinq3": {"label": "SpinQ, 3 кубита (текущая конфигурация платформы)", "basis": SPINQ_BASIS,
               "coupling": CouplingMap([(a, b) for a in range(3) for b in range(3) if a != b]), "max_qubits": 3},
}


def logical(qc: QuantumCircuit) -> dict:
    """Схема без ограничений прибора: разложена в {U, CX}, без оптимизации."""
    return _stats(transpile(qc, basis_gates=["u", "cx"], optimization_level=0))


def main() -> None:
    rows = []
    for cname, qc in CIRCUITS.items():
        base = logical(qc)
        for tname, target in TARGETS.items():
            if qc.num_qubits > target["max_qubits"]:
                continue
            for level in LEVELS:
                for seed in SEEDS:
                    t0 = time.perf_counter()
                    out = transpile(
                        qc, basis_gates=target["basis"], coupling_map=target["coupling"],
                        optimization_level=level, seed_transpiler=seed,
                    )
                    ms = (time.perf_counter() - t0) * 1000
                    s = _stats(out)
                    rows.append({
                        "circuit": cname, "n_qubits": qc.num_qubits, "target": tname, "level": level, "seed": seed,
                        "logical_depth": base["depth"], "logical_2q": base["two_qubit_gates"],
                        "depth": s["depth"], "gates": s["gates"], "two_qubit": s["two_qubit_gates"],
                        "time_ms": round(ms, 2),
                    })
        print(f"{cname}: готово")

    path = _common.write_csv("e3_transpile.csv", rows)
    _common.write_json("e3_env.json", _common.environment(seeds=len(SEEDS), levels=list(LEVELS)))
    _common.write_text("e3_transpile.md", summary(rows))
    print(f"Сырые данные: {path}")


def summary(rows: list[dict]) -> str:
    """Медиана по зёрнам: двухкубитные гейты по уровням, глубина L0/L3, время L3."""

    def med(values):
        return statistics.median(values)

    def fmt(v):
        return f"{v:g}"

    lines = ["# E3. Транспиляция типовых схем", "",
             "Медиана по 10 зёрнам. 2q — двухкубитные гейты; «логич.» — схема в базисе {U, CX} без ограничений прибора.", ""]
    for tname, target in TARGETS.items():
        lines += [f"## {target['label']}", "",
                  "| Схема | Кубитов | 2q логич. | 2q L0 | 2q L1 | 2q L2 | 2q L3 | Глубина логич. | Глубина L0 | Глубина L3 | Время L3, мс |",
                  "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |"]
        for cname in CIRCUITS:
            sel = [r for r in rows if r["circuit"] == cname and r["target"] == tname]
            if not sel:
                continue
            by = {lv: [r for r in sel if r["level"] == lv] for lv in LEVELS}
            first = sel[0]
            cells = [cname, first["n_qubits"], first["logical_2q"]]
            cells += [fmt(med([r["two_qubit"] for r in by[lv]])) for lv in LEVELS]
            cells += [first["logical_depth"], fmt(med([r["depth"] for r in by[0]])), fmt(med([r["depth"] for r in by[3]]))]
            cells += [fmt(round(med([r["time_ms"] for r in by[3]]), 1))]
            lines.append("| " + " | ".join(str(c) for c in cells) + " |")
        lines.append("")
    return "\n".join(lines)


if __name__ == "__main__":
    main()
