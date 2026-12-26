"""Импорт OpenQASM 2/3 → IR с автоматической раскладкой по колонкам (ТЗ §5.2).

Раскладка — тот же жадный алгоритм, что кнопка «Сжать» в редакторе
(frontend/src/composer/layout.ts → compact): каждая операция ставится в самую
раннюю колонку, свободную на всём её диапазоне проводов.
"""

import math
import re

from qiskit import QuantumCircuit, qasm2, qasm3, transpile
from qiskit.circuit import ParameterExpression

from ..errors import Problem
from . import expr
from .gates import GATES
from .schema import COMPOSER_MAX_OPS, COMPOSER_MAX_QUBITS, CircuitIR

# Имена Qiskit, которые совпадают с IR, кроме тождественного гейта.
_QISKIT_TO_IR = {name: name for name in GATES} | {"id": "i"}
_BASIS = sorted({("id" if g == "i" else g) for g in GATES if g not in ("barrier", "initialize")})
_NUMBER = re.compile(r"(?<![\w.])\d+\.\d+(?:[eE][+-]?\d+)?")
_IDENT_BAD = re.compile(r"[^A-Za-z0-9_]")


def pretty_number(v: float) -> str:
    """0.7853981633974483 → pi/4; иначе короткая запись числа."""
    for den in (1, 2, 3, 4, 6, 8, 16):
        num = v * den / math.pi
        if abs(num - round(num)) < 1e-9 and round(num) != 0:
            n = round(num)
            head = "pi" if abs(n) == 1 else f"{abs(n)}*pi"
            sign = "-" if n < 0 else ""
            return f"{sign}{head}" if den == 1 else f"{sign}{head}/{den}"
    return repr(round(v, 12)) if v != int(v) else str(int(v))


_COMMENTS = re.compile(r"//[^\n]*|/\*.*?\*/", re.S)
_INCLUDE = re.compile(r"\binclude\b\s*(?:\"([^\"]*)\")?")
_ALLOWED_INCLUDES = {"qelib1.inc", "stdgates.inc"}
_QREG = re.compile(r"\bqreg\s+\w+\s*\[\s*(\d+)\s*\]")
_QUBIT_ARR = re.compile(r"\bqubit\s*\[\s*(\d+)\s*\]")
_QUBIT_ONE = re.compile(r"\bqubit\s+[A-Za-z_]\w*")
_CREG = re.compile(r"\b(?:creg\s+\w+|bit)\s*\[\s*(\d+)\s*\]")
MAX_CLBITS = 1024


def prescan(source: str) -> None:
    """Проверки ДО qasm2/qasm3.loads: парсер сразу создаёт регистры (qreg q[10**9] съедает память)
    и умеет читать файлы сервера через include."""
    text = _COMMENTS.sub(" ", source)
    for m in _INCLUDE.finditer(text):
        if m.group(1) not in _ALLOWED_INCLUDES:
            raise Problem("QASM_INCLUDE_FORBIDDEN", 'Разрешены только include "qelib1.inc" и "stdgates.inc".')
    qubits = (sum(int(n) for n in _QREG.findall(text)) + sum(int(n) for n in _QUBIT_ARR.findall(text))
              + len(_QUBIT_ONE.findall(text)))
    if qubits > COMPOSER_MAX_QUBITS or sum(int(n) for n in _CREG.findall(text)) > MAX_CLBITS:
        raise Problem("IMPORT_TOO_LARGE", "Схема слишком большая для редактора.", max_qubits=COMPOSER_MAX_QUBITS,
                      max_ops=COMPOSER_MAX_OPS)


def _parse(source: str) -> QuantumCircuit:
    m = re.search(r"OPENQASM\s+(\d)", source)
    if not m:
        raise Problem("IMPORT_NO_HEADER", "Нет заголовка OPENQASM 2.0 или OPENQASM 3.0.")
    prescan(source)
    try:
        return qasm2.loads(source, include_path=()) if m.group(1) == "2" else qasm3.loads(source)
    except Exception as exc:  # noqa: BLE001 — ошибки парсеров разнородны
        raise Problem("IMPORT_PARSE", f"Не удалось разобрать QASM: {exc}", detail=str(exc)) from exc


def _param_names(qc: QuantumCircuit) -> dict[str, str]:
    """Имена параметров Qiskit → допустимые имена IR (theta[0] → theta_0_)."""
    out: dict[str, str] = {}
    taken: set[str] = set()
    for p in sorted(qc.parameters, key=lambda x: x.name):
        name = _IDENT_BAD.sub("_", p.name) or "p"
        if not re.match(r"[A-Za-z_]", name) or name in expr.RESERVED_NAMES:
            name = f"p_{name}"
        base, i = name, 2
        while name in taken:
            name, i = f"{base}_{i}", i + 1
        taken.add(name)
        out[p.name] = name
    return out


def _param_value(value, names: dict[str, str]) -> dict:
    if isinstance(value, ParameterExpression) and value.parameters:
        text = str(value)
        for old in sorted(names, key=len, reverse=True):
            text = re.sub(rf"(?<![\w]){re.escape(old)}(?![\w])", names[old], text)
        text = _NUMBER.sub(lambda m: pretty_number(float(m.group())), text)
        try:
            expr.parse(text)
        except expr.ExprError as exc:
            raise Problem("IMPORT_EXPR", f"Выражение «{text}» не поддерживается редактором.", expr=text) from exc
        return {"expr": text}
    return {"expr": pretty_number(float(value))}


def qasm_to_ir(source: str) -> CircuitIR:
    qc = _parse(source)

    for instr in qc.data:
        if instr.operation.name in ("if_else", "while_loop", "for_loop", "switch_case", "box"):
            raise Problem(
                "IMPORT_CONTROL_FLOW",
                "Условные операции и циклы пока не поддерживаются визуальным редактором — откройте схему как код.",
            )
    if qc.num_qubits > COMPOSER_MAX_QUBITS:
        raise Problem("IMPORT_TOO_LARGE", "Схема слишком большая для редактора.", max_qubits=COMPOSER_MAX_QUBITS,
                      max_ops=COMPOSER_MAX_OPS)

    # Гейты вне палитры (u1, cu1, собственные gate-определения…) раскладываем в базис палитры.
    if any(i.operation.name not in _QISKIT_TO_IR for i in qc.data):
        qc = transpile(qc, basis_gates=_BASIS, optimization_level=0)

    names = _param_names(qc)
    n, nc = qc.num_qubits, qc.num_clbits
    frontier = [0] * n
    cl_frontier: dict[int, int] = {}
    ops = []
    for k, instr in enumerate(qc.data):
        name = instr.operation.name
        if name == "delay":
            continue
        gate = _QISKIT_TO_IR.get(name)
        if gate is None:
            raise Problem("IMPORT_GATE", f"Гейт «{name}» не удалось перевести в палитру редактора.", gate=name)
        qubits = [qc.find_bit(q).index for q in instr.qubits]
        clbits = [qc.find_bit(c).index for c in instr.clbits]
        spec = GATES[gate]
        controls, targets = qubits[: spec.n_controls], qubits[spec.n_controls:]
        if gate == "barrier":
            targets = sorted(qubits)
        lo, hi = min(qubits), max(qubits)
        column = max([*frontier[lo : hi + 1], *(cl_frontier.get(b, 0) for b in clbits)])
        for w in range(lo, hi + 1):
            frontier[w] = column + 1
        for b in clbits:
            cl_frontier[b] = column + 1
        ops.append({
            "id": f"op_{k}",
            "gate": gate,
            "targets": targets,
            "controls": controls,
            "params": [_param_value(p, names) for p in instr.operation.params],
            "clbits": clbits,
            "column": column,
        })

    if len(ops) > COMPOSER_MAX_OPS:
        raise Problem("IMPORT_TOO_LARGE", "Схема слишком большая для редактора.", max_qubits=COMPOSER_MAX_QUBITS,
                      max_ops=COMPOSER_MAX_OPS)

    return CircuitIR.model_validate({
        "version": "1.0",
        "qregs": [{"name": "q", "size": n}],
        "cregs": [{"name": "c", "size": max(nc, n)}],
        "parameters": [{"name": v, "role": "trainable", "value": 0.1} for v in names.values()],
        "ops": ops,
    })
