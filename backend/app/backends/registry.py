from functools import lru_cache

from ..config import get_settings
from .base import BaseBackend
from .hardware import QuantumInspireBackend, SpinQBackend
from .qazsim import QazSimBackend, QazSimGeminiBackend
from .simulators import AerBackend, LightningBackend

GB = 1024**3


@lru_cache
def get_registry() -> dict[str, BaseBackend]:
    s = get_settings()
    gpu_mem = s.gpu_memory_gb * GB

    # QazSim · CPU — основной симулятор: на него идут «auto» и цифровой двойник, поэтому он есть всегда.
    backends: list[BaseBackend] = [QazSimBackend()]
    if s.qazsim_enabled:
        backends.append(QazSimGeminiBackend())
    if s.gpu_enabled:
        backends.append(AerBackend("aer_sv_gpu", "Qiskit Aer · GPU", "GPU", gpu_mem, "researcher"))
        backends.append(LightningBackend("lightning_gpu", "PennyLane Lightning · GPU", "GPU", gpu_mem, "researcher"))
    if s.spinq_enabled:
        devices = [d.strip() for d in s.spinq_devices.split(",") if d.strip()]
        # Один пункт для пользователя: задачу возьмёт первый свободный прибор.
        backends.append(SpinQBackend("spinq", "SpinQ Gemini · реальный прибор", members=devices))
        for i, dev in enumerate(devices):
            backends.append(SpinQBackend(dev, f"SpinQ Gemini №{i + 1}", pool="spinq"))
    backends.append(QuantumInspireBackend(enabled=s.quantum_inspire_enabled))
    return {b.id: b for b in backends}


def get_backend(backend_id: str) -> BaseBackend | None:
    return get_registry().get(backend_id)
