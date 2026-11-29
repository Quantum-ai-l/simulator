"""Локальные симуляторы: Qiskit Aer (CPU/GPU) и PennyLane Lightning (CPU/GPU), ТЗ §3.1."""

import time

from qiskit import QuantumCircuit, qasm3, transpile

from ..errors import notice
from ..quantum import (
    CLIFFORD_GATES,
    density_matrix_bytes,
    format_bytes,
    max_statevector_qubits,
    plural_qubits,
    statevector_bytes,
    transpile_report,
)
from .base import BackendError, BaseBackend, CircuitInfo, ProviderJobHandle, ResultPayload, RunOptions, TranspiledCircuit
from .noise import NOISE_METHODS, NOISE_SLOW_QUBITS, build_noise_model

DENSITY_MATRIX_MAX_QUBITS = 14  # 4^n × 16 байт: 14 кубитов = 4 ГБ (ТЗ §3.1)
MPS_MAX_QUBITS = 64
STABILIZER_MAX_QUBITS = 64

# Доля памяти устройства, которую разрешено занять вектором состояния.
# 0.9 для GPU даёт на RTX 4060 Ti (16 ГБ) 29 кубитов: 30 кубитов — это 16 ГиБ, вся память карты.
CPU_HEADROOM = 0.8
GPU_HEADROOM = 0.9


class _MemoryBoundBackend(BaseBackend):
    memory_bytes: float
    headroom: float
    # Во сколько раз пик памяти при запуске больше самого вектора 16·2ⁿ (замер E1).
    memory_overhead: float = 1.0

    def _where(self) -> str:
        return "на GPU" if self.device == "GPU" else "в RAM"

    def _check_statevector_memory(self, n: int) -> None:
        need = int(statevector_bytes(n) * self.memory_overhead)
        have = self.memory_bytes * self.headroom
        if need > have:
            raise BackendError(
                "MEMORY_LIMIT",
                f"Схема на {plural_qubits(n)} требует {format_bytes(need)} памяти. "
                f"Доступно {format_bytes(have)} {self._where()}. "
                "Попробуйте метод MPS или уменьшите число кубитов.",
                n=n, need_bytes=need, have_bytes=int(have), device=self.device,
            )


class AerBackend(_MemoryBoundBackend):
    provider = "qiskit-aer"
    methods = ("statevector", "density_matrix", "matrix_product_state", "stabilizer")
    supports_noise = True
    default_optimization_level = 1  # Aer исполняет почти любой набор гейтов (ТЗ §6.1)

    def __init__(self, backend_id: str, display_name: str, device: str, memory_bytes: float, min_role: str):
        self.id = backend_id
        self.display_name = display_name
        self.kind = "simulator"
        self.device = device
        self.queue = "gpu" if device == "GPU" else "cpu"
        self.min_role = min_role
        self.memory_bytes = memory_bytes
        self.headroom = GPU_HEADROOM if device == "GPU" else CPU_HEADROOM
        self.n_qubits = max_statevector_qubits(memory_bytes, self.headroom)
        if device == "GPU":
            self.methods = ("statevector", "density_matrix")

    def validate(self, info: CircuitInfo, options: RunOptions) -> list[dict]:
        method, n = options.method, info.n_qubits
        if method not in self.methods:
            raise BackendError(
                "METHOD_UNSUPPORTED", f"Метод «{method}» недоступен на {self.display_name}.",
                method=method, backend=self.display_name,
            )
        if method == "statevector":
            self._check_statevector_memory(n)
        elif method == "density_matrix":
            if n > DENSITY_MATRIX_MAX_QUBITS:
                raise BackendError(
                    "DENSITY_LIMIT",
                    f"Матрица плотности на {plural_qubits(n)} требует {format_bytes(density_matrix_bytes(n))}. "
                    f"Лимит метода density_matrix — {DENSITY_MATRIX_MAX_QUBITS} кубитов.",
                    n=n, need_bytes=density_matrix_bytes(n), max=DENSITY_MATRIX_MAX_QUBITS,
                )
        elif method == "matrix_product_state" and n > MPS_MAX_QUBITS:
            raise BackendError("MPS_LIMIT", f"MPS поддерживает до {MPS_MAX_QUBITS} кубитов.", max=MPS_MAX_QUBITS)
        elif method == "stabilizer":
            non_clifford = sorted(info.gate_names - CLIFFORD_GATES - {"measure", "reset", "barrier"})
            if non_clifford:
                raise BackendError(
                    "NOT_CLIFFORD",
                    "Метод stabilizer работает только с клиффордовыми гейтами (H, S, CNOT, …). "
                    f"В схеме есть: {', '.join(non_clifford)}.",
                    gates=", ".join(non_clifford),
                )
        if options.noise:
            if method not in NOISE_METHODS:
                raise BackendError(
                    "NOISE_METHOD", "Шум моделируется только методами «вектор состояния» и «матрица плотности».",
                    method=method,
                )
            if method == "statevector" and n > NOISE_SLOW_QUBITS:
                return [notice(
                    "NOISE_SLOW",
                    "С шумом каждый shot моделируется отдельно — для широкой схемы задача будет заметно дольше.",
                    n=n,
                )]
        return []

    def _simulator(self, options: RunOptions):
        from qiskit_aer import AerSimulator

        kwargs = {"method": options.method, "device": self.device}
        if self.device == "GPU":
            kwargs["cuStateVec_enable"] = True
        if options.noise:
            # Модель задаёт и базис {U, CX}: transpile() под этот симулятор раскладывает схему так,
            # чтобы ошибку получил каждый гейт.
            kwargs["noise_model"] = build_noise_model(options.noise)
        return AerSimulator(**kwargs)

    def transpile(self, qc: QuantumCircuit, options: RunOptions) -> TranspiledCircuit:
        level = self.default_optimization_level if options.optimization_level is None else options.optimization_level
        out = transpile(qc, self._simulator(options), optimization_level=level, seed_transpiler=options.seed_transpiler)
        return TranspiledCircuit(out, qasm3.dumps(out), transpile_report(qc, out), options.seed_transpiler)

    def submit(self, tc: TranspiledCircuit, shots: int, options: RunOptions) -> ProviderJobHandle:
        sim = self._simulator(options)
        result = sim.run(tc.circuit, shots=shots, seed_simulator=options.seed_simulator).result()
        if not result.success:
            raise BackendError("SIMULATION_FAILED", f"Ошибка симулятора: {result.status}", detail=str(result.status))
        counts = {str(k): int(v) for k, v in result.get_counts().items()}
        meta = {"time_taken_s": result.time_taken, "method": options.method, "device": self.device}
        if options.noise:
            meta["noise"] = options.noise
        return ProviderJobHandle(self.id, payload=ResultPayload(counts, meta))


# Соответствие имён Qiskit → операции PennyLane. U3(θ, φ, δ) совпадает с U(θ, φ, λ) Qiskit,
# IsingXX/YY/ZZ — с RXX/RYY/RZZ (exp(-iθ/2 P⊗P)).
_PL_OPS = {
    "id": "Identity", "x": "PauliX", "y": "PauliY", "z": "PauliZ", "h": "Hadamard",
    "s": "S", "t": "T", "sx": "SX",
    "rx": "RX", "ry": "RY", "rz": "RZ", "p": "PhaseShift", "u": "U3",
    "cx": "CNOT", "cy": "CY", "cz": "CZ", "ch": "CH",
    "crx": "CRX", "cry": "CRY", "crz": "CRZ", "cp": "ControlledPhaseShift",
    "swap": "SWAP", "iswap": "ISWAP",
    "rxx": "IsingXX", "ryy": "IsingYY", "rzz": "IsingZZ",
    "ccx": "Toffoli", "cswap": "CSWAP",
}
_PL_ADJOINT = {"sdg": "S", "tdg": "T"}
LIGHTNING_BASIS = sorted([*_PL_OPS, *_PL_ADJOINT])


class LightningBackend(_MemoryBoundBackend):
    provider = "pennylane"
    methods = ("statevector",)
    supports_gradients = True
    supports_midcircuit_measure = False
    default_optimization_level = 0

    def __init__(self, backend_id: str, display_name: str, device: str, memory_bytes: float, min_role: str):
        self.id = backend_id
        self.display_name = display_name
        self.kind = "simulator"
        self.device = device
        self.queue = "gpu" if device == "GPU" else "cpu"
        self.min_role = min_role
        self.memory_bytes = memory_bytes
        self.headroom = GPU_HEADROOM if device == "GPU" else CPU_HEADROOM
        self.pl_device = "lightning.gpu" if device == "GPU" else "lightning.qubit"
        # lightning.qubit при выборке counts держит рядом с вектором ещё копии: пик ≈ 2,75 вектора (E1, 28 кубитов)
        self.memory_overhead = 3.0 if device == "CPU" else 1.0
        self.n_qubits = max_statevector_qubits(memory_bytes / self.memory_overhead, self.headroom)

    def validate(self, info: CircuitInfo, options: RunOptions) -> list[dict]:
        if options.method != "statevector":
            raise BackendError(
                "METHOD_UNSUPPORTED", f"Метод «{options.method}» недоступен на {self.display_name}.",
                method=options.method, backend=self.display_name,
            )
        if info.nonterminal:
            raise BackendError(
                "MIDCIRCUIT_UNSUPPORTED",
                f"{self.display_name} не поддерживает reset и операции после измерения — выберите Qiskit Aer.",
                backend=self.display_name,
            )
        self._check_statevector_memory(info.n_qubits)
        return []

    def transpile(self, qc: QuantumCircuit, options: RunOptions) -> TranspiledCircuit:
        level = self.default_optimization_level if options.optimization_level is None else options.optimization_level
        out = transpile(
            qc, basis_gates=LIGHTNING_BASIS, optimization_level=level, seed_transpiler=options.seed_transpiler
        )
        return TranspiledCircuit(out, qasm3.dumps(out), transpile_report(qc, out), options.seed_transpiler)

    def submit(self, tc: TranspiledCircuit, shots: int, options: RunOptions) -> ProviderJobHandle:
        import pennylane as qml

        qc = tc.circuit
        measured: dict[int, int] = {}  # clbit -> qubit
        for instr in qc.data:
            if instr.operation.name == "measure":
                measured[qc.find_bit(instr.clbits[0]).index] = qc.find_bit(instr.qubits[0]).index
        n_clbits = qc.num_clbits
        # Ключи counts в соглашении Qiskit: c[n-1] … c[0] слева направо.
        order = sorted(measured, reverse=True)
        wires = [measured[c] for c in order]

        def circuit():
            for instr in qc.data:
                name = instr.operation.name
                if name in ("barrier", "measure"):
                    continue
                qubits = [qc.find_bit(q).index for q in instr.qubits]
                params = [float(p) for p in instr.operation.params]
                if name in _PL_ADJOINT:
                    qml.adjoint(getattr(qml, _PL_ADJOINT[name]))(wires=qubits[0])
                elif name in _PL_OPS:
                    getattr(qml, _PL_OPS[name])(*params, wires=qubits if len(qubits) > 1 else qubits[0])
                else:
                    raise BackendError(
                        "GATE_UNSUPPORTED", f"Гейт «{name}» не поддерживается {self.display_name}.",
                        gate=name, backend=self.display_name,
                    )
            return qml.counts(wires=wires)

        if not wires:
            raise BackendError("NO_MEASUREMENTS", "В схеме нет измерений.")
        dev = qml.device(self.pl_device, wires=max(qc.num_qubits, 1), seed=options.seed_simulator)
        qnode = qml.set_shots(qml.QNode(circuit, dev), shots=shots)
        t0 = time.perf_counter()
        raw = qnode()
        elapsed = time.perf_counter() - t0

        counts: dict[str, int] = {}
        for bits, value in raw.items():
            by_clbit = dict(zip(order, str(bits)))
            key = "".join(by_clbit.get(c, "0") for c in range(n_clbits - 1, -1, -1))
            counts[key] = counts.get(key, 0) + int(value)
        meta = {"time_taken_s": elapsed, "method": "statevector", "device": self.device, "pl_device": self.pl_device}
        return ProviderJobHandle(self.id, payload=ResultPayload(counts, meta))
