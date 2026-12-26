"""Реальное железо: локальные ЯМР-приборы SpinQ (ТЗ §3.5) и удалённые QPU (ТЗ §3.6).

Задачи на SpinQ исполняет не воркер платформы, а spinq-agent на ПК в сети прибора:
агент сам забирает задачи через /api/agent/* (только исходящие соединения,
Redis наружу не открывается). Поэтому submit() здесь не вызывается.
"""

from .base import BackendError, BaseBackend, CircuitInfo, ProviderJobHandle, RunOptions, TranspiledCircuit

# Без ccx: Qiskit не допускает 3-кубитные гейты в базисе вместе с coupling_map — Тоффоли раскладывается на CX.
SPINQ_QUBITS = 2
# Без cy: прибор SpinQ Gemini Mini Pro (ПО GEMINI-H 3.02.42) отвечает «Gate "YCON" Unsupported» (E2, 26.12.2026).
# Транспилятор на уровне 3 без seed выбирает cy не каждый раз, поэтому ошибка проявлялась случайно.
SPINQ_BASIS = ["h", "x", "y", "z", "rx", "ry", "rz", "s", "sdg", "t", "tdg", "p", "u", "cx", "cz", "swap"]


class SpinQBackend(BaseBackend):
    kind = "local_hw"
    provider = "spinq"
    device = "NMR"
    queue = "spinq"
    min_role = "researcher"
    max_shots = 100_000
    supports_midcircuit_measure = False
    default_optimization_level = 3  # реальное железо — всегда уровень 3 (ТЗ §6.1)

    # Gemini Mini Pro — ЯМР-прибор ровно на 2 кубита. Число зашито в код, а не в настройки:
    # схему больше 2 кубитов прибор выполнить физически не может.
    n_qubits = SPINQ_QUBITS
    coupling_map = [(0, 1), (1, 0)]  # оба спина молекулы взаимодействуют друг с другом

    def __init__(self, backend_id: str, display_name: str, members: list[str] | None = None, pool: str | None = None):
        self.id = backend_id
        self.display_name = display_name
        self.basis_gates = SPINQ_BASIS
        self.members = members or []  # у общего бэкенда — id приборов
        self.pool = pool  # у прибора — id общего бэкенда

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
