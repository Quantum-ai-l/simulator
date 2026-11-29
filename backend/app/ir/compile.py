"""IR → Qiskit QuantumCircuit / OpenQASM 3."""

from typing import Any

from pydantic import ValidationError
from qiskit import QuantumCircuit, qasm3
from qiskit.circuit import ClassicalRegister, Parameter, QuantumRegister
from qiskit.circuit.library import StatePreparation

from . import expr
from .schema import CircuitIR, ExprParam, IRError, initialize_amplitudes


def parse_ir(data: Any) -> CircuitIR:
    """Валидирует IR и превращает ошибки pydantic в короткое сообщение для пользователя."""
    if isinstance(data, CircuitIR):
        return data
    try:
        return CircuitIR.model_validate(data)
    except ValidationError as exc:
        err = exc.errors()[0]
        msg = str(err.get("msg", "некорректная схема")).removeprefix("Value error, ")
        loc = ".".join(str(p) for p in err.get("loc", ()))
        if err.get("type") != "value_error" and loc:
            msg = f"{loc}: {msg}"
        raise IRError(msg) from exc


def trim_idle_qubits(ir: CircuitIR) -> tuple[CircuitIR, int]:
    """Убирает пустые провода в конце регистра (на них нет ни одного гейта).

    Нужно для приборов: схема из редактора по умолчанию на 3 провода, а у ЯМР-прибора
    их 2 — пустой q[2] не должен мешать запуску. Индексы оставшихся проводов не меняются.
    """
    used = [w for op in ir.ops if op.gate != "barrier" for w in op.qubits]
    n_new = max(used, default=0) + 1
    removed = ir.n_qubits - n_new
    if removed <= 0:
        return ir, 0
    data = ir.model_dump(mode="json")
    data["qregs"][0]["size"] = n_new
    ops = []
    for op in data["ops"]:
        if op["gate"] == "barrier":
            op["targets"] = [w for w in op["targets"] if w < n_new]
            if not op["targets"]:
                continue
        ops.append(op)
    data["ops"] = ops
    if data["cregs"]:
        clbits = [b for op in ops for b in op["clbits"]]
        data["cregs"][0]["size"] = max(clbits) + 1 if clbits else min(data["cregs"][0]["size"], n_new)
    return CircuitIR.model_validate(data), removed


def _param_symbols(ir: CircuitIR) -> dict[str, Parameter]:
    return {p.name: Parameter(p.name) for p in ir.parameters}


def _resolve(value: float | ExprParam, symbols: dict[str, Parameter]):
    if isinstance(value, ExprParam):
        try:
            return expr.evaluate(value.expr, symbols)
        except expr.ExprError as exc:
            raise IRError(str(exc)) from exc
    return float(value)


def ir_to_qiskit(ir: CircuitIR, *, bind: bool = True, auto_measure: bool = False) -> QuantumCircuit:
    """Строит схему Qiskit.

    bind=True — подставляет значения всех параметров (нужно для запуска);
    bind=False — оставляет символьные параметры (для экспорта в QASM).
    auto_measure=True — если в схеме нет измерений, измеряет все кубиты
    в новый регистр (иначе симулятор не вернёт counts).
    """
    n = ir.n_qubits
    qreg = QuantumRegister(n, ir.qregs[0].name)
    add_measure = auto_measure and not ir.has_measurements()
    if add_measure:
        creg = ClassicalRegister(n, "c")
    else:
        creg = ClassicalRegister(ir.n_clbits, ir.cregs[0].name) if ir.cregs else None
    qc = QuantumCircuit(qreg, creg) if creg is not None and creg.size else QuantumCircuit(qreg)

    symbols = _param_symbols(ir)
    for op in ir.ordered_ops():
        if op.gate == "initialize":
            # StatePreparation — унитарная подготовка из |0⟩ без reset: работает и на симуляторах, и на приборах.
            # Индекс амплитуды — в порядке Qiskit: targets[0] — младший бит.
            amps = initialize_amplitudes(op)
            norm = sum(a * a for a in amps) ** 0.5
            qc.append(StatePreparation([a / norm for a in amps]), op.targets)
            continue
        params = [_resolve(v, symbols) for v in op.params]
        q = op.qubits
        g = op.gate
        if g == "measure":
            qc.measure(op.targets[0], op.clbits[0])
        elif g == "reset":
            qc.reset(op.targets[0])
        elif g == "barrier":
            qc.barrier(*op.targets)
        elif g == "i":
            qc.id(q[0])
        else:
            # Имена гейтов IR совпадают с методами QuantumCircuit (h, cx, crx, rzz, ccx, cswap, ...).
            getattr(qc, g)(*params, *q)

    if add_measure:
        qc.barrier()
        qc.measure(range(n), range(n))

    if bind and symbols:
        missing = [p.name for p in ir.parameters if p.value is None]
        if missing:
            raise IRError(f"параметру «{missing[0]}» не задано значение")
        values = {symbols[p.name]: p.value for p in ir.parameters if symbols[p.name] in qc.parameters}
        qc = qc.assign_parameters(values)
    return qc


def ir_to_qasm3(ir: CircuitIR) -> str:
    return qasm3.dumps(ir_to_qiskit(ir, bind=False))


def has_nonterminal_ops(qc: QuantumCircuit) -> bool:
    """True, если схема не сводится к «унитарная часть + финальные измерения»:
    есть reset или после измерения на том же кубите идут другие операции.
    Такие схемы умеет исполнять только Aer."""
    done: set = set()
    for instr in qc.data:
        name = instr.operation.name
        if name == "barrier":
            continue
        if any(q in done for q in instr.qubits):
            return True
        if name == "reset":
            return True
        if name == "measure":
            done.update(instr.qubits)
    return False
