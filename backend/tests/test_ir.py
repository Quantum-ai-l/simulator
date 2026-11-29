import math

import pytest
from qiskit.circuit import Parameter

from app.ir import IRError, ir_to_qasm3, ir_to_qiskit, parse_ir
from app.ir.expr import ExprError, evaluate

from .conftest import bell_ir


@pytest.mark.parametrize(
    "src, expected",
    [("2*theta + pi/4", 2 * 0.5 + math.pi / 4), ("sin(theta)**2", math.sin(0.5) ** 2), ("-sqrt(4)", -2.0),
     ("abs(-3) + exp(0)", 4.0), ("2**3", 8.0)],
)
def test_expr_numeric(src, expected):
    assert evaluate(src, {"theta": 0.5}) == pytest.approx(expected)


@pytest.mark.parametrize(
    "src",
    ["__import__('os').system('x')", "theta.real", "(lambda: 1)()", "[1][0]", "open('f')", "9**9**9", "(-8)**0.5",
     "1/0", "unknown + 1", "sin(1, 2)", "'abc'", "True"],
)
def test_expr_rejects_unsafe_or_invalid(src):
    with pytest.raises(ExprError):
        evaluate(src, {"theta": 0.5})


def test_expr_symbolic():
    a = Parameter("a")
    e = evaluate("2*a + pi/4", {"a": a})
    assert e.parameters == {a}
    assert float(e.assign(a, 1.0)) == pytest.approx(2 + math.pi / 4)


def test_ir_bell_compiles():
    qc = ir_to_qiskit(parse_ir(bell_ir()))
    assert qc.num_qubits == 2 and qc.count_ops()["cx"] == 1 and qc.count_ops()["measure"] == 2


def test_ir_auto_measure_when_no_measurements():
    qc = ir_to_qiskit(parse_ir(bell_ir(measure=False)), auto_measure=True)
    assert qc.count_ops()["measure"] == 2


def test_ir_symbolic_params_to_qasm3():
    ir = bell_ir()
    ir["parameters"] = [{"name": "theta_0", "role": "trainable", "value": 0.1}]
    ir["ops"].append({"id": "r", "gate": "ry", "targets": [0], "params": [{"expr": "2*theta_0 + pi/4"}], "column": 3})
    qasm = ir_to_qasm3(parse_ir(ir))
    assert "input float[64] theta_0;" in qasm
    bound = ir_to_qiskit(parse_ir(ir), bind=True)
    assert not bound.parameters


@pytest.mark.parametrize(
    "mutate, message",
    [
        (lambda ir: ir["ops"].append({"id": "x", "gate": "foo", "targets": [0], "column": 5}), "неизвестный гейт"),
        (lambda ir: ir["ops"].append({"id": "x", "gate": "cx", "targets": [1], "column": 5}), "управляющих"),
        (lambda ir: ir["ops"].append({"id": "x", "gate": "x", "targets": [0], "column": 1}), "пересекаются"),
        (lambda ir: ir["ops"].append({"id": "x", "gate": "h", "targets": [5], "column": 5}), "вне регистра"),
        (lambda ir: ir["ops"].append({"id": "x", "gate": "rx", "targets": [0], "params": [{"expr": "w"}], "column": 5}),
         "неизвестный параметр"),
        (lambda ir: ir.update(parameters=[{"name": "pi", "role": "fixed", "value": 1}]), "зарезервировано"),
    ],
)
def test_ir_validation_errors(mutate, message):
    ir = bell_ir()
    mutate(ir)
    with pytest.raises(IRError, match=message):
        parse_ir(ir)


def test_missing_input_value_rejected_on_bind():
    ir = bell_ir()
    ir["parameters"] = [{"name": "x_0", "role": "input", "value": None}]
    ir["ops"].append({"id": "r", "gate": "rx", "targets": [0], "params": [{"expr": "x_0"}], "column": 3})
    with pytest.raises(IRError, match="не задано значение"):
        ir_to_qiskit(parse_ir(ir), bind=True)


def test_composer_limits():
    ir = {"qregs": [{"name": "q", "size": 17}], "ops": []}
    with pytest.raises(IRError, match="16"):
        parse_ir(ir).check_composer_limits()


# ---------- Initialize (ТЗ v2.0 E3) ----------

def _init_ir(amps, targets=(0, 1), extra_ops=(), n=2):
    ops = [{"id": "init", "gate": "initialize", "targets": list(targets), "params": amps, "column": 1}]
    return {"qregs": [{"name": "q", "size": n}], "ops": [*extra_ops, *ops]}


def test_initialize_compiles_to_state_preparation():
    from qiskit.quantum_info import Statevector

    s = 2**-0.5
    # индекс амплитуды в порядке Qiskit: |q1 q0⟩, состояние Белла (|00⟩+|11⟩)/√2
    ir = parse_ir(_init_ir([s, 0, 0, s]))
    sv = Statevector(ir_to_qiskit(ir))
    assert list(sv.probabilities()) == pytest.approx([0.5, 0, 0, 0.5])


def test_initialize_accepts_constant_expressions():
    ir = parse_ir(_init_ir([{"expr": "1/sqrt(2)"}, {"expr": "-1/sqrt(2)"}], targets=(0,), n=1))
    assert ir.ops[0].gate == "initialize"


@pytest.mark.parametrize(
    "amps, targets, message",
    [
        ([1, 1, 0, 0], (0, 1), "не нормирован"),
        ([1, 0], (0, 1), "нужно 4 амплитуд"),
        ([{"expr": "a"}, 0], (0,), "числами"),
        ([1] + [0] * 63, (0, 1, 2, 3, 4, 5), "от 1 до 5"),
    ],
)
def test_initialize_validation(amps, targets, message):
    with pytest.raises(IRError, match=message):
        parse_ir(_init_ir(amps, targets, n=max(targets) + 1))


def test_initialize_must_be_first_on_its_wires():
    h = {"id": "h", "gate": "h", "targets": [0], "column": 0}
    with pytest.raises(IRError, match="первым"):
        parse_ir(_init_ir([1, 0, 0, 0], extra_ops=[h]))
    barrier = {"id": "b", "gate": "barrier", "targets": [0, 1], "column": 0}
    parse_ir(_init_ir([1, 0, 0, 0], extra_ops=[barrier]))  # барьер не мешает
