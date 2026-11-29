from functools import lru_cache

import psutil

from ..config import get_settings
from .base import BaseBackend
from .hardware import QuantumInspireBackend, SpinQBackend
from .simulators import AerBackend, LightningBackend

GB = 1024**3


@lru_cache
def get_registry() -> dict[str, BaseBackend]:
    s = get_settings()
    cpu_mem = (s.cpu_memory_gb * GB) if s.cpu_memory_gb else psutil.virtual_memory().total
    gpu_mem = s.gpu_memory_gb * GB

    backends: list[BaseBackend] = [AerBackend("aer_sv_cpu", "Qiskit Aer · CPU", "CPU", cpu_mem, "guest")]
    if s.lightning_enabled:
        backends.append(LightningBackend("lightning_qubit", "PennyLane Lightning · CPU", "CPU", cpu_mem, "guest"))
    if s.gpu_enabled:
        backends.append(AerBackend("aer_sv_gpu", "Qiskit Aer · GPU", "GPU", gpu_mem, "student"))
        backends.append(LightningBackend("lightning_gpu", "PennyLane Lightning · GPU", "GPU", gpu_mem, "student"))
    if s.spinq_enabled:
        for i, dev in enumerate(d.strip() for d in s.spinq_devices.split(",") if d.strip()):
            backends.append(SpinQBackend(dev, f"SpinQ ЯМР №{i + 1}", s.spinq_qubits))
    backends.append(QuantumInspireBackend(enabled=s.quantum_inspire_enabled))
    return {b.id: b for b in backends}


def get_backend(backend_id: str) -> BaseBackend | None:
    return get_registry().get(backend_id)
