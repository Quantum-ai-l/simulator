"""Регрессия E2 (26.12.2026): агент SpinQ терял перестановку кубитов.

Транспилятор переставлял кубиты и записывал перестановку только в measure («c[1] = measure $0»).
Агент удалял measure, а прибор отдаёт вероятности по физическим кубитам, поэтому X на q1
выглядел как X на q0. Проверяем всю цепочку: транспиляция → QASM 2 для агента →
вероятности по физическим кубитам (как у прибора) → ключи по классическим битам.
"""
import importlib.util
from pathlib import Path

import pytest
from qiskit import QuantumCircuit, qasm2, transpile
from qiskit.quantum_info import Statevector
from qiskit.transpiler import CouplingMap

from app.backends.hardware import SPINQ_BASIS

AGENT = Path(__file__).resolve().parents[2] / "agents" / "spinq-agent" / "agent.py"
spec = importlib.util.spec_from_file_location("spinq_agent", AGENT)
agent = importlib.util.module_from_spec(spec)
spec.loader.exec_module(agent)

HEAD = 'OPENQASM 2.0;\ninclude "qelib1.inc";\nqreg q[2];\ncreg c[2];\n'
CIRCUITS = {
    "x1": "rz(0.3) q[0];\nx q[1];\n",  # именно эта схема из E2 дала X на «чужом» кубите
    "x0": "x q[0];\nrz(0.3) q[1];\n",
    "tilt": "ry(pi/3) q[0];\nry(2*pi/5) q[1];\n",
    "swap": "x q[0];\nry(pi/3) q[1];\nswap q[0],q[1];\n",  # SWAP транспилятор может убрать в перестановку measure
    "grover01": "h q[0];\nh q[1];\nx q[1];\ncz q[0],q[1];\nx q[1];\nh q[0];\nh q[1];\n"
                "x q[0];\nx q[1];\ncz q[0],q[1];\nx q[0];\nx q[1];\nh q[0];\nh q[1];\n",
}
SHOTS = 4096


def device_counts(out: QuantumCircuit) -> dict:
    """Как отвечает прибор: вероятности по физическим кубитам, measure он не видит."""
    p = Statevector(out.remove_final_measurements(inplace=False)).probabilities_dict()
    return {k: round(v * SHOTS) for k, v in p.items() if round(v * SHOTS) > 0}


@pytest.mark.parametrize("name", CIRCUITS)
def test_counts_follow_classical_bits_after_layout(name):
    qc = QuantumCircuit.from_qasm_str(HEAD + CIRCUITS[name] + "measure q -> c;\n")
    want = {k: round(v * SHOTS) for k, v in Statevector(qc.remove_final_measurements(inplace=False))
            .probabilities_dict().items() if round(v * SHOTS) > 0}
    for seed in range(10):
        out = transpile(qc, basis_gates=SPINQ_BASIS, coupling_map=CouplingMap([[0, 1], [1, 0]]),
                        optimization_level=3, seed_transpiler=seed)
        got = agent.to_clbits(device_counts(out), agent.measure_map(qasm2.dumps(out)))
        assert got == want, f"{name}, seed {seed}"


def test_x1_layout_is_really_permuted():
    """Без исправления этот тест не имел бы смысла: проверяем, что перестановка действительно есть."""
    qc = QuantumCircuit.from_qasm_str(HEAD + CIRCUITS["x1"] + "measure q -> c;\n")
    out = transpile(qc, basis_gates=SPINQ_BASIS, coupling_map=CouplingMap([[0, 1], [1, 0]]),
                    optimization_level=3, seed_transpiler=0)
    assert agent.measure_map(qasm2.dumps(out))[1] != {0: 0, 1: 1}


def test_measure_map_forms():
    assert agent.measure_map("creg c[2];\nmeasure q -> c;") == (2, {0: 0, 1: 1})
    assert agent.measure_map("creg c[2];\nmeasure q[0] -> c[1];\nmeasure q[1] -> c[0];") == (2, {1: 0, 0: 1})
    assert agent.to_clbits({"01": 10}, (2, {0: 1, 1: 0})) == {"10": 10}
    assert agent.to_clbits({"01": 10}, (3, {0: 0})) == {"001": 10}  # неизмеренные биты остаются 0
    with pytest.raises(ValueError):
        agent.measure_map("creg a[1];\ncreg b[1];\nmeasure q[0] -> a[0];")
