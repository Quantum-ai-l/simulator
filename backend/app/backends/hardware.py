"""Реальное железо: локальные ЯМР-приборы SpinQ (ТЗ §3.5) и удалённые QPU (ТЗ §3.6).

Задачи на SpinQ исполняет не воркер платформы, а spinq-agent на ПК в сети прибора:
агент сам забирает задачи через /api/agent/* (только исходящие соединения,
Redis наружу не открывается). Поэтому submit() здесь не вызывается.
"""

from .base import BackendError, BaseBackend, CircuitInfo, ProviderJobHandle, RunOptions, TranspiledCircuit

# Без ccx: Qiskit не допускает 3-кубитные гейты в базисе вместе с coupling_map — Тоффоли раскладывается на CX.
SPINQ_BASIS = ["h", "x", "y", "z", "rx", "ry", "rz", "s", "sdg", "t", "tdg", "p", "u", "cx", "cy", "cz", "swap"]


class SpinQBackend(BaseBackend):
    kind = "local_hw"
    provider = "spinq"
    device = "NMR"
    queue = "spinq"
    min_role = "student"
    max_shots = 100_000
    supports_midcircuit_measure = False
    default_optimization_level = 3  # реальное железо — всегда уровень 3 (ТЗ §6.1)

    def __init__(self, backend_id: str, display_name: str, n_qubits: int):
        self.id = backend_id
        self.display_name = display_name
        self.n_qubits = n_qubits
        self.basis_gates = SPINQ_BASIS
        # ЯМР-молекула — все спины взаимодействуют попарно.
        self.coupling_map = [(a, b) for a in range(n_qubits) for b in range(n_qubits) if a != b]

    def validate(self, info: CircuitInfo, options: RunOptions) -> list[dict]:
        if info.n_qubits > self.n_qubits:
            raise BackendError(
                "QUBIT_LIMIT",
                f"{self.display_name} — ЯМР-система на {self.n_qubits} кубита. "
                f"Схема использует {info.n_qubits}: уменьшите число кубитов или выберите симулятор.",
                backend=self.display_name, max=self.n_qubits, n=info.n_qubits,
            )
        if info.nonterminal:
            raise BackendError(
                "MIDCIRCUIT_UNSUPPORTED",
                "ЯМР-прибор измеряет только в конце схемы — уберите reset и операции после измерения.",
                backend=self.display_name,
            )
        return []

    def submit(self, tc: TranspiledCircuit, shots: int, options: RunOptions) -> ProviderJobHandle:
        raise BackendError("AGENT_ONLY", "Задачи SpinQ исполняет spinq-agent.")


class QuantumInspireBackend(BaseBackend):
    """Заготовка под фазу 5. Сначала нужно подтвердить доступ с казахстанского IP."""

    kind = "remote_qpu"
    provider = "quantum-inspire"
    device = "QPU"
    queue = "remote"
    min_role = "researcher"
    default_optimization_level = 3

    def __init__(self, enabled: bool):
        self.id = "quantum_inspire_tuna"
        self.display_name = "Quantum Inspire (Tuna)"
        self.n_qubits = 17
        self.enabled = enabled

    def validate(self, info: CircuitInfo, options: RunOptions) -> list[dict]:
        raise BackendError("NOT_CONNECTED", "Quantum Inspire ещё не подключён.", backend=self.display_name)

    def submit(self, tc: TranspiledCircuit, shots: int, options: RunOptions) -> ProviderJobHandle:
        raise BackendError("NOT_CONNECTED", "Quantum Inspire ещё не подключён.", backend=self.display_name)
