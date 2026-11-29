import pytest

from app.errors import Problem
from app.ir import ir_to_qiskit
from app.ir.importer import pretty_number, qasm_to_ir

BELL2 = """OPENQASM 2.0;
include "qelib1.inc";
qreg q[2];
creg c[2];
h q[0];
cx q[0],q[1];
measure q -> c;
"""


@pytest.mark.parametrize("v, s", [(3.141592653589793, "pi"), (1.5707963267948966, "pi/2"), (-2.356194490192345, "-3*pi/4"),
                                  (0.5, "0.5"), (2.0, "2")])
def test_pretty_number(v, s):
    assert pretty_number(v) == s


def test_qasm2_bell_layout():
    ir = qasm_to_ir(BELL2)
    assert ir.n_qubits == 2
    cols = [(op.gate, op.column) for op in ir.ops]
    assert cols == [("h", 0), ("cx", 1), ("measure", 2), ("measure", 2)]
    assert ir.ops[1].controls == [0] and ir.ops[1].targets == [1]


def test_qasm3_symbolic_parameters():
    src = 'OPENQASM 3.0; include "stdgates.inc"; input float[64] theta; qubit[2] q; ry(2*theta + pi/4) q[1]; cp(pi/8) q[0], q[1];'
    ir = qasm_to_ir(src)
    assert [p.name for p in ir.parameters] == ["theta"]
    ry, cp = ir.ops
    assert ry.params[0].expr.replace(" ", "") in ("pi/4+2*theta", "2*theta+pi/4")
    assert cp.params[0].expr == "pi/8"
    ir_to_qiskit(ir, bind=True)  # параметр получил значение по умолчанию — схема запускается


def test_custom_gates_and_multiple_registers_are_unrolled():
    src = 'OPENQASM 2.0; include "qelib1.inc"; gate foo a,b { h a; cx a,b; } qreg q[2]; qreg r[1]; foo q[0],q[1]; u1(pi/2) r[0];'
    ir = qasm_to_ir(src)
    assert ir.n_qubits == 3
    gates = {op.gate for op in ir.ops}
    assert {"h", "cx"} <= gates and gates - {"h", "cx"} <= {"p", "u"}  # u1 → эквивалентный P или U


@pytest.mark.parametrize(
    "src, code",
    [
        ("qreg q[1];", "IMPORT_NO_HEADER"),
        ('OPENQASM 2.0; include "qelib1.inc"; qreg q[1]; foo q[0];', "IMPORT_PARSE"),
        ('OPENQASM 2.0; include "qelib1.inc"; qreg q[1]; creg c[1]; measure q[0] -> c[0]; if(c==1) x q[0];',
         "IMPORT_CONTROL_FLOW"),
        ('OPENQASM 2.0; include "qelib1.inc"; qreg q[17];', "IMPORT_TOO_LARGE"),
    ],
)
def test_import_errors(src, code):
    with pytest.raises(Problem) as exc:
        qasm_to_ir(src)
    assert exc.value.code == code


def test_import_endpoint(student):
    r = student.post("/api/circuits/import", json={"qasm": BELL2})
    assert r.status_code == 200, r.text
    assert len(r.json()["ir"]["ops"]) == 4
    bad = student.post("/api/circuits/import", json={"qasm": "hello"})
    assert bad.status_code == 422 and bad.json()["detail"]["code"] == "IMPORT_NO_HEADER"
