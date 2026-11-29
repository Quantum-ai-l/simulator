"""Оценка памяти (ТЗ §3.2) и отчёт о транспиляции (ТЗ §6.2)."""

from qiskit import QuantumCircuit

NON_GATES = {"barrier", "measure", "reset", "delay"}

CLIFFORD_GATES = {"i", "id", "x", "y", "z", "h", "s", "sdg", "sx", "cx", "cy", "cz", "swap", "iswap"}


def plural_qubits(n: int) -> str:
    if n % 10 == 1 and n % 100 != 11:
        return f"{n} кубит"
    if n % 10 in (2, 3, 4) and n % 100 not in (12, 13, 14):
        return f"{n} кубита"
    return f"{n} кубитов"


def format_bytes(b: float) -> str:
    for unit, size in (("ТБ", 1024**4), ("ГБ", 1024**3), ("МБ", 1024**2), ("КБ", 1024)):
        if b >= size:
            v = b / size
            return f"{v:.0f} {unit}" if v >= 10 or v == int(v) else f"{v:.1f} {unit}"
    return f"{b:.0f} Б"


def statevector_bytes(n_qubits: int, precision: str = "double") -> int:
    return (2**n_qubits) * (16 if precision == "double" else 8)


def density_matrix_bytes(n_qubits: int) -> int:
    return (4**n_qubits) * 16


def max_statevector_qubits(memory_bytes: float, headroom: float) -> int:
    n = 0
    while statevector_bytes(n + 1) <= memory_bytes * headroom:
        n += 1
    return n


def _stats(qc: QuantumCircuit) -> dict:
    ops = {k: v for k, v in qc.count_ops().items() if k not in ("barrier",)}
    gates = [i for i in qc.data if i.operation.name not in NON_GATES]
    return {
        "num_qubits": qc.num_qubits,
        "depth": qc.depth(filter_function=lambda i: i.operation.name not in NON_GATES),
        "gates": len(gates),
        "two_qubit_gates": sum(1 for i in gates if i.operation.num_qubits == 2),
        "basis": sorted(k for k in ops if k not in NON_GATES),
        "count_ops": dict(ops),
    }


def transpile_report(before: QuantumCircuit, after: QuantumCircuit) -> dict:
    report = {"before": _stats(before), "after": _stats(after), "layout": None, "estimated_fidelity": None}
    if after.layout is not None:
        try:
            report["layout"] = after.layout.final_index_layout()
        except Exception:  # у тривиальной раскладки симулятора её может не быть
            report["layout"] = None
    return report
