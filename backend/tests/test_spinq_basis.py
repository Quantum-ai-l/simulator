"""Регрессия E2 (26.12.2026): прибор SpinQ не принимает cy («Gate "YCON" Unsupported»).

Транспилятор на уровне 3 без seed выбирал cy для схемы Гровера не каждый раз, поэтому проверяем много seed.
"""
from qiskit import QuantumCircuit, transpile
from qiskit.transpiler import CouplingMap

from app.backends.hardware import SPINQ_BASIS

GROVER11 = """OPENQASM 2.0;
include "qelib1.inc";
qreg q[2];
creg c[2];
h q[0]; h q[1]; cz q[0],q[1]; h q[0]; h q[1]; x q[0]; x q[1]; cz q[0],q[1]; x q[0]; x q[1]; h q[0]; h q[1];
measure q -> c;
"""


def test_spinq_basis_has_no_cy():
    assert "cy" not in SPINQ_BASIS


def test_grover_never_compiles_to_cy_for_spinq():
    qc = QuantumCircuit.from_qasm_str(GROVER11)
    for seed in range(40):
        out = transpile(qc, basis_gates=SPINQ_BASIS, coupling_map=CouplingMap([[0, 1], [1, 0]]),
                        optimization_level=3, seed_transpiler=seed)
        assert "cy" not in out.count_ops(), f"seed {seed}: {dict(out.count_ops())}"
