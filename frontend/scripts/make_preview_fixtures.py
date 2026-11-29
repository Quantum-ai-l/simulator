"""Эталоны для предпросмотра состояния (src/composer/simulate.ts): случайные схемы из всех
гейтов палитры и их векторы состояния, посчитанные Qiskit.

Запуск из корня репозитория интерпретатором бэкенда:
    backend\\.venv\\Scripts\\python frontend\\scripts\\make_preview_fixtures.py
"""

import json
import random
from pathlib import Path

from qiskit import QuantumCircuit
from qiskit.quantum_info import Statevector

OUT = Path(__file__).resolve().parents[1] / "src" / "composer" / "preview.fixtures.json"

ONE = ["i", "x", "y", "z", "h", "s", "sdg", "t", "tdg", "sx"]
ROT = ["rx", "ry", "rz", "p"]
CTRL = ["cx", "cy", "cz", "ch", "crx", "cry", "crz", "cp"]
TWO = ["swap", "iswap", "rxx", "ryy", "rzz"]


def random_circuit(rng: random.Random, n: int, depth: int):
    qc = QuantumCircuit(n)
    ops = []
    for col in range(depth):
        kinds = ["one", "rot", "u"] + (["ctrl", "two"] if n >= 2 else []) + (["ccx", "cswap"] if n >= 3 else [])
        kind = rng.choice(kinds)
        wires = rng.sample(range(n), {"ccx": 3, "cswap": 3, "ctrl": 2, "two": 2}.get(kind, 1))
        angle = lambda: round(rng.uniform(-3.2, 3.2), 4)  # noqa: E731
        if kind == "one":
            g = rng.choice(ONE)
            getattr(qc, "id" if g == "i" else g)(wires[0])
            ops.append({"gate": g, "targets": wires, "controls": [], "params": []})
        elif kind == "rot":
            g, a = rng.choice(ROT), angle()
            getattr(qc, g)(a, wires[0])
            ops.append({"gate": g, "targets": wires, "controls": [], "params": [str(a)]})
        elif kind == "u":
            a, b, c = angle(), angle(), angle()
            qc.u(a, b, c, wires[0])
            ops.append({"gate": "u", "targets": wires, "controls": [], "params": [str(a), str(b), str(c)]})
        elif kind == "ctrl":
            g = rng.choice(CTRL)
            if g in ("crx", "cry", "crz", "cp"):
                a = angle()
                getattr(qc, g)(a, wires[0], wires[1])
                ops.append({"gate": g, "targets": [wires[1]], "controls": [wires[0]], "params": [str(a)]})
            else:
                getattr(qc, g)(wires[0], wires[1])
                ops.append({"gate": g, "targets": [wires[1]], "controls": [wires[0]], "params": []})
        elif kind == "two":
            g = rng.choice(TWO)
            if g in ("rxx", "ryy", "rzz"):
                a = angle()
                getattr(qc, g)(a, wires[0], wires[1])
                ops.append({"gate": g, "targets": wires, "controls": [], "params": [str(a)]})
            else:
                getattr(qc, g)(wires[0], wires[1])
                ops.append({"gate": g, "targets": wires, "controls": [], "params": []})
        elif kind == "ccx":
            qc.ccx(wires[0], wires[1], wires[2])
            ops.append({"gate": "ccx", "targets": [wires[2]], "controls": wires[:2], "params": []})
        else:
            qc.cswap(wires[0], wires[1], wires[2])
            ops.append({"gate": "cswap", "targets": wires[1:], "controls": [wires[0]], "params": []})
        ops[-1]["column"] = col
    return qc, ops


def main() -> None:
    rng = random.Random(2026)
    cases = []
    for k in range(40):
        n = rng.choice([1, 2, 3, 4])
        qc, ops = random_circuit(rng, n, rng.randint(3, 12))
        sv = Statevector.from_instruction(qc).data
        cases.append({"n": n, "ops": ops, "sv": [[round(a.real, 12), round(a.imag, 12)] for a in sv]})
    OUT.write_text(json.dumps(cases, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{len(cases)} схем → {OUT}")


if __name__ == "__main__":
    main()
