"""Квантовые модели для табличных данных (PennyLane, симулятор default.qubit).

Признаки сначала стандартизуются, при необходимости сжимаются PCA до числа кубитов и переводятся в углы [0, π].
- QSVC / QSVR — квантовое ядро k(x, x') = |⟨ψ(x)|ψ(x')⟩|², ψ(x) — состояние после схемы кодирования.
  Векторы состояний считаются один раз на образец, ядро — произведением матриц; дальше обычный SVM.
- VQC / QNN — вариационная схема: кодирование → обучаемый анзац → ⟨Z⟩. Градиенты — backprop, оптимизатор Adam.
"""

from __future__ import annotations

import time
from dataclasses import dataclass, field

import numpy as np
import pennylane as qml
from pennylane import numpy as pnp
from sklearn.decomposition import PCA
from sklearn.preprocessing import MinMaxScaler, StandardScaler

from .data import DataError

MAX_QUBITS = 8
MAX_KERNEL_TRAIN = 400
MAX_VQC_TRAIN = 600


@dataclass
class QConfig:
    n_qubits: int = 4
    embedding: str = "angle"  # angle | iqp
    ansatz: str = "strong"  # strong | basic
    layers: int = 2
    epochs: int = 30
    lr: float = 0.05
    batch_size: int = 16
    C: float = 1.0
    seed: int = 42
    extra: dict = field(default_factory=dict)


class Encoder:
    """Стандартизация → PCA до n_qubits (если признаков больше) → углы [0, π]."""

    def __init__(self, n_qubits: int):
        self.n_qubits = n_qubits
        self.std = StandardScaler()
        self.pca: PCA | None = None
        self.mm = MinMaxScaler(feature_range=(0, np.pi))

    def fit_transform(self, X: np.ndarray) -> np.ndarray:
        z = self.std.fit_transform(X)
        if z.shape[1] > self.n_qubits:
            self.pca = PCA(n_components=self.n_qubits, random_state=0)
            z = self.pca.fit_transform(z)
        elif z.shape[1] < self.n_qubits:
            raise DataError("QML_FEW_FEATURES", f"Признаков ({z.shape[1]}) меньше, чем кубитов ({self.n_qubits}).",
                            features=z.shape[1], qubits=self.n_qubits)
        return self.mm.fit_transform(z)

    def transform(self, X: np.ndarray) -> np.ndarray:
        z = self.std.transform(X)
        if self.pca is not None:
            z = self.pca.transform(z)
        return np.clip(self.mm.transform(z), 0, np.pi)


def _embed(cfg: QConfig, x) -> None:
    wires = range(cfg.n_qubits)
    if cfg.embedding == "iqp":
        qml.IQPEmbedding(x, wires=wires, n_repeats=1)
    else:
        qml.AngleEmbedding(x, wires=wires, rotation="Y")


def _ansatz(cfg: QConfig, w) -> None:
    if cfg.ansatz == "basic":
        qml.BasicEntanglerLayers(w, wires=range(cfg.n_qubits), rotation=qml.RY)
    else:
        qml.StronglyEntanglingLayers(w, wires=range(cfg.n_qubits))


def weight_shape(cfg: QConfig) -> tuple:
    if cfg.ansatz == "basic":
        return (cfg.layers, cfg.n_qubits)
    return qml.StronglyEntanglingLayers.shape(n_layers=cfg.layers, n_wires=cfg.n_qubits)


def check_qubits(n: int) -> None:
    if not 1 <= n <= MAX_QUBITS:
        raise DataError("QML_QUBITS", f"Число кубитов — от 1 до {MAX_QUBITS}.", max=MAX_QUBITS)


def _subsample(X, y, limit: int, seed: int, notes: list[str]):
    if len(X) <= limit:
        return X, y
    idx = np.random.default_rng(seed).choice(len(X), size=limit, replace=False)
    notes.append(f"QML_SUBSAMPLE:{limit}")
    return X[idx], y[idx]


# ---------- квантовое ядро ----------

class QuantumKernel:
    def __init__(self, cfg: QConfig):
        self.cfg = cfg
        dev = qml.device("default.qubit", wires=cfg.n_qubits)

        @qml.qnode(dev)
        def state(x):
            _embed(cfg, x)
            return qml.state()

        self._state = state

    def states(self, A: np.ndarray) -> np.ndarray:
        return np.asarray(self._state(A)).reshape(len(A), -1)

    def matrix(self, A: np.ndarray, B: np.ndarray | None = None, SB: np.ndarray | None = None) -> np.ndarray:
        SA = self.states(A)
        SB = SA if B is None and SB is None else (SB if SB is not None else self.states(B))
        return np.abs(SA @ SB.conj().T) ** 2


# ---------- вариационная схема ----------

class VariationalModel:
    """VQC (классификация: 2 класса — ⟨Z0⟩, C>2 — ⟨Z_i⟩ на первых C кубитах + softmax) и QNN-регрессия."""

    def __init__(self, cfg: QConfig, task: str, n_classes: int = 2):
        self.cfg, self.task, self.n_classes = cfg, task, n_classes
        if task == "classification" and n_classes > 2 and n_classes > cfg.n_qubits:
            raise DataError("QML_TOO_MANY_CLASSES", f"Классов ({n_classes}) больше, чем кубитов ({cfg.n_qubits}).",
                            classes=n_classes, qubits=cfg.n_qubits)
        self.n_out = n_classes if (task == "classification" and n_classes > 2) else 1
        dev = qml.device("default.qubit", wires=cfg.n_qubits)

        @qml.qnode(dev, interface="autograd", diff_method="backprop")
        def circuit(x, w):
            _embed(cfg, x)
            _ansatz(cfg, w)
            return [qml.expval(qml.PauliZ(i)) for i in range(self.n_out)]

        self.circuit = circuit
        rng = np.random.default_rng(cfg.seed)
        self.w = pnp.array(rng.uniform(0, 2 * np.pi, size=weight_shape(cfg)), requires_grad=True)
        self.scale = pnp.array(np.ones(self.n_out) * (3.0 if self.n_out > 1 else 1.0), requires_grad=True)
        self.bias = pnp.array(np.zeros(self.n_out), requires_grad=True)

    def _raw(self, X, w, scale, bias):
        out = self.circuit(X, w)
        z = pnp.stack(out, axis=-1) if self.n_out > 1 else pnp.reshape(pnp.stack(out), (-1,))
        return z * scale + bias if self.n_out > 1 else z * scale[0] + bias[0]

    def _loss(self, X, y, w, scale, bias):
        z = self._raw(X, w, scale, bias)
        if self.task == "regression":
            return pnp.mean((z - y) ** 2)
        if self.n_out == 1:
            p = pnp.clip((1 - z) / 2, 1e-6, 1 - 1e-6)  # ⟨Z⟩ = +1 → класс 0, −1 → класс 1
            return -pnp.mean(y * pnp.log(p) + (1 - y) * pnp.log(1 - p))
        z = z - pnp.max(z, axis=1, keepdims=True)
        logp = z - pnp.log(pnp.sum(pnp.exp(z), axis=1, keepdims=True))
        onehot = np.eye(self.n_out)[y.astype(int)]
        return -pnp.mean(pnp.sum(onehot * logp, axis=1))

    def predict_raw(self, X: np.ndarray) -> np.ndarray:
        return np.asarray(self._raw(X, self.w, self.scale, self.bias), dtype=float)

    def predict(self, X: np.ndarray) -> np.ndarray:
        z = self.predict_raw(X)
        if self.task == "regression":
            return z
        if self.n_out == 1:
            return ((1 - z) / 2 > 0.5).astype(int)
        return np.argmax(z, axis=1)

    def fit(self, X, y, X_val=None, y_val=None, metric=None, deadline: float | None = None):
        cfg = self.cfg
        opt = qml.AdamOptimizer(stepsize=cfg.lr)
        rng = np.random.default_rng(cfg.seed)
        history = {"loss": [], "train": [], "val": []}
        params = [self.w, self.scale, self.bias]
        for _epoch in range(cfg.epochs):
            order = rng.permutation(len(X))
            losses = []
            for i in range(0, len(X), cfg.batch_size):
                b = order[i:i + cfg.batch_size]
                Xb, yb = pnp.array(X[b], requires_grad=False), pnp.array(y[b], requires_grad=False)
                params, loss = opt.step_and_cost(lambda w, s, bi: self._loss(Xb, yb, w, s, bi), *params)
                losses.append(float(loss))
            self.w, self.scale, self.bias = params
            history["loss"].append(round(float(np.mean(losses)), 6))
            if metric is not None:
                history["train"].append(round(float(metric(y, self.predict(X))), 4))
                if X_val is not None:
                    history["val"].append(round(float(metric(y_val, self.predict(X_val))), 4))
            if deadline is not None and time.monotonic() > deadline:
                history["stopped_early"] = True
                break
        return history

    def qasm(self, x: np.ndarray) -> str | None:
        """Схема для одного образца с обученными весами — её можно открыть в редакторе платформы."""
        try:
            return qml.to_openqasm(self.circuit, measure_all=True)(x, np.asarray(self.w))
        except Exception:  # noqa: BLE001
            return None

    def state_dict(self) -> dict:
        return {"w": np.asarray(self.w), "scale": np.asarray(self.scale), "bias": np.asarray(self.bias)}

    def load(self, sd: dict) -> None:
        self.w, self.scale, self.bias = (pnp.array(sd[k]) for k in ("w", "scale", "bias"))


def embedding_qasm(cfg: QConfig, x: np.ndarray) -> str | None:
    dev = qml.device("default.qubit", wires=cfg.n_qubits)

    @qml.qnode(dev)
    def c(x):
        _embed(cfg, x)
        return qml.state()

    try:
        return qml.to_openqasm(c, measure_all=True)(x)
    except Exception:  # noqa: BLE001
        return None
