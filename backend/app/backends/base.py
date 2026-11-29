"""Единый контракт адаптера бэкенда (ТЗ §4.6).

Новый провайдер = новый класс-наследник + строка в registry.py.
API, планировщик и фронтенд при этом не меняются.
"""

import time
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any, Literal

from qiskit import QuantumCircuit, qasm3

from ..errors import Problem
from ..quantum import transpile_report

BackendKind = Literal["simulator", "local_hw", "remote_qpu"]


class BackendError(Problem):
    """Отказ бэкенда принять или исполнить задачу (code + params переводятся на фронтенде)."""


@dataclass
class RunOptions:
    method: str = "statevector"
    optimization_level: int | None = None
    seed_transpiler: int | None = None
    seed_simulator: int | None = None
    noise: dict | None = None  # {"preset", "p1", "p2", "readout"} — см. noise.py


@dataclass
class CircuitInfo:
    """То, что валидатор знает о схеме до постановки в очередь."""

    n_qubits: int
    depth: int
    gate_names: set[str]
    nonterminal: bool  # есть reset / операции после измерения


@dataclass
class TranspiledCircuit:
    circuit: QuantumCircuit
    qasm: str
    metrics: dict
    seed_transpiler: int | None = None


@dataclass
class ProviderJobHandle:
    backend_id: str
    provider_job_id: str | None = None
    payload: Any = None


@dataclass
class ResultPayload:
    counts: dict[str, int]
    meta: dict = field(default_factory=dict)


class BaseBackend(ABC):
    id: str
    display_name: str
    kind: BackendKind
    provider: str
    device: str = "CPU"
    queue: str = "cpu"
    min_role: str = "guest"
    n_qubits: int = 0
    methods: tuple[str, ...] = ("statevector",)
    basis_gates: list[str] | None = None
    coupling_map: list[tuple[int, int]] | None = None
    supports_gradients: bool = False
    supports_midcircuit_measure: bool = True
    supports_noise: bool = False
    max_shots: int = 100_000
    default_optimization_level: int = 1
    enabled: bool = True

    def capabilities(self) -> dict:
        return {
            "id": self.id,
            "display_name": self.display_name,
            "kind": self.kind,
            "provider": self.provider,
            "device": self.device,
            "queue": self.queue,
            "min_role": self.min_role,
            "n_qubits": self.n_qubits,
            "methods": list(self.methods),
            "basis_gates": self.basis_gates,
            "coupling_map": self.coupling_map,
            "supports_gradients": self.supports_gradients,
            "supports_midcircuit_measure": self.supports_midcircuit_measure,
            "supports_noise": self.supports_noise,
            "max_shots": self.max_shots,
            "enabled": self.enabled,
        }

    @abstractmethod
    def validate(self, info: CircuitInfo, options: RunOptions) -> list[dict]:
        """Проверка ДО постановки в очередь. Быстрая, без запуска.
        Возвращает предупреждения (errors.notice); при отказе бросает BackendError."""

    def transpile(self, qc: QuantumCircuit, options: RunOptions) -> TranspiledCircuit:
        from qiskit import transpile
        from qiskit.transpiler import CouplingMap

        level = self.default_optimization_level if options.optimization_level is None else options.optimization_level
        out = transpile(
            qc,
            basis_gates=self.basis_gates,
            coupling_map=CouplingMap(self.coupling_map) if self.coupling_map else None,
            optimization_level=level,
            seed_transpiler=options.seed_transpiler,
        )
        return TranspiledCircuit(out, qasm3.dumps(out), transpile_report(qc, out), options.seed_transpiler)

    @abstractmethod
    def submit(self, tc: TranspiledCircuit, shots: int, options: RunOptions) -> ProviderJobHandle: ...

    def poll(self, handle: ProviderJobHandle) -> str:
        return "COMPLETED"

    def fetch_result(self, handle: ProviderJobHandle) -> ResultPayload:
        return handle.payload

    def cancel(self, handle: ProviderJobHandle) -> bool:
        return False

    def estimate_cost(self, info: CircuitInfo, shots: int) -> dict:
        """Оценка расхода квоты/денег, показывается пользователю до запуска."""
        return {"jobs": 1, "shots": shots, "remote_shots": shots if self.kind == "remote_qpu" else 0}

    def run(self, tc: TranspiledCircuit, shots: int, options: RunOptions, poll_interval: float = 2.0) -> ResultPayload:
        handle = self.submit(tc, shots, options)
        while (status := self.poll(handle)) not in ("COMPLETED", "FAILED", "CANCELLED"):
            time.sleep(poll_interval)
        if status != "COMPLETED":
            raise BackendError("PROVIDER_STATUS", f"Провайдер вернул статус {status}.", status=status)
        return self.fetch_result(handle)
