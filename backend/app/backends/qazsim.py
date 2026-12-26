"""Симуляторы qazsim (ядро на Rust): идеальный QazSim и цифровой двойник прибора SpinQ Gemini Mini Pro.

Схема из Qiskit переводится в OpenQASM 2 и загружается в qazsim.qasm2. Порядок битов в counts
у qazsim такой же, как у Qiskit (c[n-1]…c[0]), поэтому ключи не переставляем.
"""

import time

from qiskit import QuantumCircuit, qasm2, transpile
from qiskit.qasm3 import dumps as qasm3_dumps
from qiskit.transpiler import CouplingMap
from qiskit.transpiler.passes import RemoveBarriers

from .base import (
    BackendError,
    BaseBackend,
    CircuitInfo,
    ProviderJobHandle,
    ResultPayload,
    RunOptions,
    TranspiledCircuit,
)
from ..quantum import transpile_report
from .noise import QAZSIM_NOISE_MAX_QUBITS, build_qazsim_noise_model

QAZSIM_MAX_QUBITS = 24
QAZSIM_BASIS = ["id", "x", "y", "z", "h", "s", "sdg", "t", "tdg", "sx", "rx", "ry", "rz", "p", "u",
                "cx", "cy", "cz", "swap", "ccx"]
GEMINI_BASIS = ["id", "x", "y", "z", "h", "rx", "ry", "rz", "cx", "cz"]


class _QazSimBase(BaseBackend):
    kind = "simulator"
    provider = "qazsim"
    device = "CPU"
    queue = "cpu"
    methods = ("statevector",)
    supports_midcircuit_measure = False

    def _device(self):
        raise NotImplementedError

    def _check_common(self, info: CircuitInfo, options: RunOptions) -> None:
        if options.method not in self.methods:
            raise BackendError(
                "METHOD_UNSUPPORTED", f"{self.display_name} не поддерживает метод {options.method}.",
                method=options.method, backend=self.display_name,
            )
        if info.n_qubits > self.n_qubits:
            raise BackendError(
                "QUBIT_LIMIT", f"{self.display_name}: максимум {self.n_qubits} кубитов, в схеме {info.n_qubits}.",
                backend=self.display_name, max=self.n_qubits, n=info.n_qubits,
            )
        if info.nonterminal:
            raise BackendError(
                "MIDCIRCUIT_UNSUPPORTED", "Измерения только в конце схемы, без reset.",
                backend=self.display_name,
            )

    def validate(self, info: CircuitInfo, options: RunOptions) -> list[dict]:
        self._check_common(info, options)
        return []

    def _basis(self, options: RunOptions) -> list[str]:
        return self.basis_gates

    def transpile(self, qc: QuantumCircuit, options: RunOptions) -> TranspiledCircuit:
        level = self.default_optimization_level if options.optimization_level is None else options.optimization_level
        out = transpile(
            qc, basis_gates=self._basis(options),
            coupling_map=CouplingMap(self.coupling_map) if self.coupling_map else None,
            optimization_level=level, seed_transpiler=options.seed_transpiler,
        )
        out = RemoveBarriers()(out)
        return TranspiledCircuit(out, qasm3_dumps(out), transpile_report(qc, out), options.seed_transpiler)

    def _load(self, circuit: QuantumCircuit):
        from qazsim import qasm2 as qz_qasm2

        try:
            return qz_qasm2.loads(qasm2.dumps(circuit))
        except Exception as exc:  # парсер qazsim отклонил схему
            raise BackendError("SIMULATION_FAILED", f"qazsim не принял схему: {exc}", detail=str(exc)) from exc

    def _run(self, qz_circuit, shots: int, options: RunOptions):
        return self._device().run(qz_circuit, shots=shots).result()

    def submit(self, tc: TranspiledCircuit, shots: int, options: RunOptions) -> ProviderJobHandle:
        qz = self._load(tc.circuit)
        start = time.perf_counter()
        try:
            result = self._run(qz, shots, options)
        except BackendError:
            raise
        except Exception as exc:
            raise BackendError("SIMULATION_FAILED", f"Ошибка qazsim: {exc}", detail=str(exc)) from exc
        counts = {str(k): int(v) for k, v in result.get_counts().items()}
        meta = {"time_taken_s": round(time.perf_counter() - start, 4), "method": "statevector",
                "device": self.device, "engine": "qazsim"}
        return ProviderJobHandle(self.id, payload=ResultPayload(counts, meta))


class QazSimBackend(_QazSimBase):
    """Идеальный симулятор вектора состояния без шума."""

    default_optimization_level = 1
    supports_noise = True

    def __init__(self, backend_id: str = "qazsim", display_name: str = "QazSim · CPU", min_role: str = "guest"):
        self.id = backend_id
        self.display_name = display_name
        self.min_role = min_role
        self.n_qubits = QAZSIM_MAX_QUBITS
        self.basis_gates = QAZSIM_BASIS

    def _device(self):
        from qazsim import QazSim

        return QazSim()

    def _basis(self, options: RunOptions) -> list[str]:
        # С шумом схема раскладывается в {U, CX}: ошибку получает каждый гейт (как для Aer).
        return ["u", "cx"] if options.noise else self.basis_gates

    def validate(self, info: CircuitInfo, options: RunOptions) -> list[dict]:
        self._check_common(info, options)
        if options.noise and info.n_qubits > QAZSIM_NOISE_MAX_QUBITS:
            raise BackendError(
                "QUBIT_LIMIT",
                f"{self.display_name}: с шумом максимум {QAZSIM_NOISE_MAX_QUBITS} кубитов, в схеме {info.n_qubits}.",
                backend=self.display_name, max=QAZSIM_NOISE_MAX_QUBITS, n=info.n_qubits,
            )
        return []

    def _run(self, qz_circuit, shots: int, options: RunOptions):
        from qazsim import QazSim

        if options.noise:
            sim = QazSim(method="density_matrix", noise_model=build_qazsim_noise_model(options.noise))
        else:
            sim = QazSim()
        return sim.run(qz_circuit, shots=shots, seed_simulator=options.seed_simulator).result()

    def submit(self, tc: TranspiledCircuit, shots: int, options: RunOptions) -> ProviderJobHandle:
        handle = super().submit(tc, shots, options)
        if options.noise:
            handle.payload.meta["noise"] = options.noise
            handle.payload.meta["method"] = "density_matrix"
        return handle


class QazSimGeminiBackend(_QazSimBase):
    """Эмулятор ЯМР-прибора SpinQ Gemini Mini Pro: 2 кубита, нативные гейты и шум прибора.

    Позволяет отладить схему «как на железе», не занимая реальный прибор."""

    default_optimization_level = 3  # как для реального прибора

    def __init__(self, backend_id: str = "qazsim_gemini",
                 display_name: str = "QazSim · эмулятор Gemini Mini Pro", min_role: str = "guest"):
        self.id = backend_id
        self.display_name = display_name
        self.min_role = min_role
        self.n_qubits = 2
        self.basis_gates = GEMINI_BASIS
        self.coupling_map = [(0, 1), (1, 0)]

    def _device(self):
        from qazsim import GeminiMiniPro

        return GeminiMiniPro()

    def submit(self, tc: TranspiledCircuit, shots: int, options: RunOptions) -> ProviderJobHandle:
        dev = self._device()
        qz = self._load(tc.circuit)
        try:
            dev.check_limits(qz)
        except Exception as exc:
            raise BackendError(
                "SIMULATION_FAILED",
                f"Схема слишком длинная для Gemini Mini Pro (до {dev.max_1q_ops} однокубитных "
                f"и {dev.max_2q_ops} двухкубитных операций): {exc}",
                detail=str(exc),
            ) from exc
        handle = super().submit(tc, shots, options)
        handle.payload.meta["device"] = "Gemini Mini Pro (эмуляция)"
        handle.payload.meta["noise"] = {"preset": "gemini_mini_pro"}
        return handle
