"""Модели шума для симуляторов Qiskit Aer (ТЗ §3.1).

Модель намеренно простая и объяснимая на занятии:
  p1      — деполяризующая ошибка каждого однокубитного гейта;
  p2      — деполяризующая ошибка каждого CX;
  readout — вероятность перепутать 0 и 1 при считывании.
Схема транспилируется в базис {U, CX}, поэтому шум получает каждый гейт после транспиляции.
"""

from qiskit_aer.noise import NoiseModel, ReadoutError, depolarizing_error

NOISE_BASIS = ["u", "cx"]
NOISE_METHODS = ("statevector", "density_matrix")
# На векторе состояния шум моделируется отдельным прогоном на каждый shot — для широких схем это долго.
NOISE_SLOW_QUBITS = 16

# Значения порядка опубликованных ошибок сверхпроводящих процессоров; для приборов SpinQ
# параметры будут подобраны по результатам эксперимента E2.
PRESETS = {
    "nisq": {"p1": 0.002, "p2": 0.006, "readout": 0.04},
}


def normalize(spec: dict | None) -> dict | None:
    """Пресет раскрывается в числа; модель без ошибок считается «без шума»."""
    if not spec:
        return None
    preset = spec.get("preset", "custom")
    values = PRESETS[preset] if preset in PRESETS else spec
    out = {"preset": preset, **{k: float(values.get(k) or 0.0) for k in ("p1", "p2", "readout")}}
    if not any(out[k] for k in ("p1", "p2", "readout")):
        return None
    return out


def build_noise_model(spec: dict) -> NoiseModel:
    model = NoiseModel(basis_gates=NOISE_BASIS)
    if spec["p1"]:
        model.add_all_qubit_quantum_error(depolarizing_error(spec["p1"], 1), ["u"])
    if spec["p2"]:
        model.add_all_qubit_quantum_error(depolarizing_error(spec["p2"], 2), ["cx"])
    if spec["readout"]:
        p = spec["readout"]
        model.add_all_qubit_readout_error(ReadoutError([[1 - p, p], [p, 1 - p]]))
    return model


# На QazSim шум идёт через матрицу плотности (память 4^n) — ширина схемы ограничена.
QAZSIM_NOISE_MAX_QUBITS = 12


def build_qazsim_noise_model(spec: dict):
    """Та же модель, что для Aer (p1 на U, p2 на CX, readout), но на qazsim.NoiseModel."""
    import qazsim

    model = qazsim.NoiseModel(basis_gates=NOISE_BASIS)
    if spec["p1"]:
        model.add_all_qubit_quantum_error(qazsim.depolarizing_error(spec["p1"], 1), ["u"])
    if spec["p2"]:
        model.add_all_qubit_quantum_error(qazsim.depolarizing_error(spec["p2"], 2), ["cx"])
    if spec["readout"]:
        p = spec["readout"]
        model.add_all_qubit_readout_error(qazsim.ReadoutError([[1 - p, p], [p, 1 - p]]))
    return model
