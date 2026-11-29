"""Внутреннее представление схемы (IR) — единственный источник истины (ТЗ §5.2).

OpenQASM 3 — производный экспорт, а не хранимый формат.
"""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from . import expr
from .gates import GATES

IDENT = r"^[A-Za-z_][A-Za-z0-9_]{0,31}$"

# Жёсткие лимиты для любого IR. Для схем из визуального редактора действуют
# более строгие (16 проводов, 200 операций) — см. COMPOSER_LIMITS.
MAX_IR_QUBITS = 64
MAX_IR_OPS = 5000
COMPOSER_MAX_QUBITS = 16
COMPOSER_MAX_OPS = 200
INIT_MAX_QUBITS = 5  # 32 амплитуды — больше студенту руками не ввести
INIT_NORM_TOL = 1e-6


class IRError(ValueError):
    """Ошибка в схеме пользователя: показывается ему как есть, без ретраев."""


class Register(BaseModel):
    name: str = Field(pattern=IDENT)
    size: int = Field(ge=0, le=MAX_IR_QUBITS)


class ParamDef(BaseModel):
    name: str = Field(pattern=IDENT)
    role: Literal["trainable", "input", "fixed"]
    value: float | None = None
    bounds: tuple[float, float] | None = None


class ExprParam(BaseModel):
    expr: str = Field(max_length=expr.MAX_EXPR_LEN)


class Op(BaseModel):
    model_config = ConfigDict(extra="ignore")

    id: str = Field(max_length=64)
    gate: str
    targets: list[int]
    controls: list[int] = []
    params: list[float | ExprParam] = []
    clbits: list[int] = []
    column: int = Field(ge=0, le=100_000)
    group: str | None = Field(default=None, max_length=64)  # id блока-шаблона из CircuitIR.templates

    @property
    def qubits(self) -> list[int]:
        """Порядок как в Qiskit: сначала управляющие, затем целевые."""
        return [*self.controls, *self.targets]


def initialize_amplitudes(op: "Op") -> list[float]:
    """Амплитуды initialize — числа или константные выражения (без параметров схемы)."""
    out = []
    for value in op.params:
        if isinstance(value, ExprParam):
            try:
                tree = expr.parse(value.expr)
                if expr.referenced_names(tree):
                    raise IRError("initialize: амплитуды должны быть числами, без параметров схемы")
                out.append(float(expr.evaluate(value.expr, {})))
            except expr.ExprError as exc:
                raise IRError(f"initialize: {exc}") from exc
        else:
            out.append(float(value))
    return out


def _check_initialize(op: "Op") -> None:
    k = len(op.targets)
    if not 1 <= k <= INIT_MAX_QUBITS:
        raise IRError(f"initialize: от 1 до {INIT_MAX_QUBITS} кубитов")
    if len(op.params) != 2**k:
        raise IRError(f"initialize: для {k} кубитов нужно {2**k} амплитуд")
    norm = sum(a * a for a in initialize_amplitudes(op))
    if abs(norm - 1) > INIT_NORM_TOL:
        raise IRError(f"initialize: вектор не нормирован — сумма квадратов амплитуд {norm:.6g}, а должна быть 1")


def _check_initialize_first(ops: list["Op"]) -> None:
    """Initialize задаёт состояние из |0⟩, поэтому стоит первым на своих проводах (барьеры не в счёт)."""
    for init in (op for op in ops if op.gate == "initialize"):
        wires = set(init.targets)
        for op in ops:
            if op is not init and op.gate != "barrier" and op.column < init.column and wires & set(op.qubits):
                raise IRError("initialize: ставится первым на своих проводах — перед ним уже есть операции")


class CircuitIR(BaseModel):
    model_config = ConfigDict(extra="ignore")

    version: Literal["1.0"] = "1.0"
    qregs: list[Register] = Field(min_length=1, max_length=1)
    cregs: list[Register] = Field(default_factory=list, max_length=1)
    parameters: list[ParamDef] = []
    ops: list[Op] = Field(default_factory=list, max_length=MAX_IR_OPS)
    # блоки-шаблоны {id, name, label, collapsed}: на сетке — один прямоугольник, операции хранятся развёрнутыми
    # (с полем group), поэтому сервер исполняет схему без отдельного шага разворачивания
    templates: list[dict] = Field(default_factory=list, max_length=100)

    @property
    def n_qubits(self) -> int:
        return self.qregs[0].size

    @property
    def n_clbits(self) -> int:
        return self.cregs[0].size if self.cregs else 0

    def ordered_ops(self) -> list[Op]:
        index = {id(op): i for i, op in enumerate(self.ops)}
        return sorted(self.ops, key=lambda op: (op.column, index[id(op)]))

    def has_measurements(self) -> bool:
        return any(op.gate == "measure" for op in self.ops)

    @model_validator(mode="after")
    def _check(self):
        n, nc = self.n_qubits, self.n_clbits
        if n < 1:
            raise IRError("в схеме должен быть хотя бы один кубит")

        names: set[str] = set()
        for p in self.parameters:
            if p.name in expr.RESERVED_NAMES:
                raise IRError(f"имя параметра «{p.name}» зарезервировано")
            if p.name in names:
                raise IRError(f"параметр «{p.name}» объявлен дважды")
            names.add(p.name)

        op_ids: set[str] = set()
        used_in_column: dict[int, set[tuple[str, int]]] = {}
        for op in self.ops:
            spec = GATES.get(op.gate)
            if spec is None:
                raise IRError(f"неизвестный гейт «{op.gate}»")
            if op.id in op_ids:
                raise IRError(f"повторяющийся id операции «{op.id}»")
            op_ids.add(op.id)

            if spec.n_targets is not None and len(op.targets) != spec.n_targets:
                raise IRError(f"{op.gate}: нужно целевых кубитов — {spec.n_targets}")
            if spec.n_targets is None and not op.targets:
                raise IRError(f"{op.gate}: не указаны кубиты")
            if len(op.controls) != spec.n_controls:
                raise IRError(f"{op.gate}: нужно управляющих кубитов — {spec.n_controls}")
            if spec.kind == "init":
                _check_initialize(op)
            elif len(op.params) != spec.n_params:
                raise IRError(f"{op.gate}: нужно параметров — {spec.n_params}")

            wires = op.qubits
            if len(set(wires)) != len(wires):
                raise IRError(f"{op.gate}: один и тот же кубит указан дважды")
            for w in wires:
                if not 0 <= w < n:
                    raise IRError(f"{op.gate}: кубит q[{w}] вне регистра из {n} кубитов")

            if spec.kind == "measure":
                if len(op.clbits) != 1:
                    raise IRError("measure: нужно указать один классический бит")
                if not 0 <= op.clbits[0] < nc:
                    raise IRError(f"measure: бит c[{op.clbits[0]}] вне регистра из {nc} бит")
            elif op.clbits:
                raise IRError(f"{op.gate}: классические биты допустимы только у measure")

            for value in op.params:
                if isinstance(value, ExprParam):
                    try:
                        tree = expr.parse(value.expr)
                    except expr.ExprError as exc:
                        raise IRError(f"{op.gate}: {exc}") from exc
                    unknown = expr.referenced_names(tree) - names
                    if unknown:
                        raise IRError(f"{op.gate}: неизвестный параметр «{sorted(unknown)[0]}»")

            # Операции одной колонки не должны делить кубиты и биты —
            # иначе порядок их исполнения неоднозначен.
            slots = {("q", w) for w in wires} | {("c", b) for b in op.clbits}
            taken = used_in_column.setdefault(op.column, set())
            if taken & slots:
                raise IRError(f"колонка {op.column}: операции пересекаются по кубитам")
            taken |= slots
        _check_initialize_first(self.ops)
        return self

    def check_composer_limits(self) -> None:
        if self.n_qubits > COMPOSER_MAX_QUBITS:
            raise IRError(
                f"в визуальном редакторе не больше {COMPOSER_MAX_QUBITS} кубитов — "
                "для больших схем используйте редактор кода"
            )
        if len(self.ops) > COMPOSER_MAX_OPS:
            raise IRError(
                f"в визуальном редакторе не больше {COMPOSER_MAX_OPS} операций — "
                "для больших схем используйте редактор кода"
            )
