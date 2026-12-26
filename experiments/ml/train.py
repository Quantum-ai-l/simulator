"""Обучение моделей на наборе данных: классические (scikit-learn) и квантовые (qml.py).

run() возвращает метрики, данные для графиков и сериализованную модель (joblib) — всё, что сохраняется в эксперименте.
"""

from __future__ import annotations

import io
import time
from typing import Any

import joblib
import numpy as np
import pandas as pd
from sklearn import metrics as M
from sklearn.ensemble import GradientBoostingClassifier, GradientBoostingRegressor, RandomForestClassifier, RandomForestRegressor
from sklearn.linear_model import LinearRegression, LogisticRegression, Ridge
from sklearn.model_selection import train_test_split
from sklearn.neighbors import KNeighborsClassifier, KNeighborsRegressor
from sklearn.neural_network import MLPClassifier, MLPRegressor
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.svm import SVC, SVR
from sklearn.tree import DecisionTreeClassifier, DecisionTreeRegressor

from . import qml as Q
from .data import DataError

from .catalog import MODELS  # noqa: E402  (модель → семейство и задачи; параметры из формы, лишние игнорируются)

TIME_BUDGET_SEC = 240  # квантовое обучение останавливается раньше, если не укладывается


def _i(p: dict, k: str, d: int, lo: int, hi: int) -> int:
    try:
        return max(lo, min(hi, int(p.get(k, d))))
    except (TypeError, ValueError):
        return d


def _f(p: dict, k: str, d: float, lo: float, hi: float) -> float:
    try:
        return max(lo, min(hi, float(p.get(k, d))))
    except (TypeError, ValueError):
        return d


def _depth(p: dict):
    v = p.get("max_depth")
    return None if v in (None, "", 0, "0") else _i(p, "max_depth", 5, 1, 50)


def classical_estimator(model: str, task: str, p: dict):
    clf = task == "classification"
    if model == "logreg":
        return LogisticRegression(C=_f(p, "C", 1.0, 1e-4, 1e4), max_iter=_i(p, "max_iter", 500, 50, 5000))
    if model == "linreg":
        a = _f(p, "alpha", 0.0, 0.0, 1e4)
        return Ridge(alpha=a) if a > 0 else LinearRegression()
    if model == "knn":
        k = _i(p, "n_neighbors", 5, 1, 100)
        return KNeighborsClassifier(n_neighbors=k) if clf else KNeighborsRegressor(n_neighbors=k)
    if model == "tree":
        kw = dict(max_depth=_depth(p), min_samples_leaf=_i(p, "min_samples_leaf", 1, 1, 100), random_state=0)
        return DecisionTreeClassifier(**kw) if clf else DecisionTreeRegressor(**kw)
    if model == "forest":
        kw = dict(n_estimators=_i(p, "n_estimators", 100, 10, 500), max_depth=_depth(p), random_state=0, n_jobs=1)
        return RandomForestClassifier(**kw) if clf else RandomForestRegressor(**kw)
    if model == "gboost":
        kw = dict(n_estimators=_i(p, "n_estimators", 100, 10, 500), learning_rate=_f(p, "learning_rate", 0.1, 1e-3, 1.0),
                  max_depth=_i(p, "max_depth", 3, 1, 10), random_state=0)
        return GradientBoostingClassifier(**kw) if clf else GradientBoostingRegressor(**kw)
    if model == "svm":
        kw = dict(C=_f(p, "C", 1.0, 1e-4, 1e4), kernel=p.get("kernel", "rbf") if p.get("kernel") in ("rbf", "linear", "poly", "sigmoid") else "rbf")
        return SVC(**kw) if clf else SVR(**kw)
    if model == "mlp":
        layers = [max(1, min(512, int(x))) for x in (p.get("hidden_layers") or [32, 16])][:5]
        act = p.get("activation") if p.get("activation") in ("relu", "tanh", "logistic") else "relu"
        kw = dict(hidden_layer_sizes=tuple(layers), activation=act, learning_rate_init=_f(p, "lr", 1e-3, 1e-5, 1.0),
                  max_iter=_i(p, "epochs", 300, 10, 2000), random_state=0)
        return MLPClassifier(**kw) if clf else MLPRegressor(**kw)
    raise DataError("ML_BAD_MODEL", f"Неизвестная модель «{model}».")


def prepare(df: pd.DataFrame, target: str, features: list[str], task: str):
    for c in [target, *features]:
        if c not in df.columns:
            raise DataError("DATA_NO_COLUMN", f"Нет колонки «{c}».", column=c)
    if not features:
        raise DataError("ML_NO_FEATURES", "Выберите хотя бы один признак.")
    if target in features:
        raise DataError("ML_TARGET_IN_FEATURES", "Целевая колонка не может быть признаком.")
    d = df[[*features, target]].dropna()
    notes = []
    if len(d) < len(df):
        notes.append(f"ML_DROPPED_NA:{len(df) - len(d)}")
    X = d[features]
    cat = [c for c in features if not pd.api.types.is_numeric_dtype(X[c])]
    if cat:
        X = pd.get_dummies(X, columns=cat, drop_first=True, dtype=float)
        notes.append("ML_AUTO_ONEHOT:" + ",".join(cat))
    y_raw = d[target]
    classes: list[str] | None = None
    if task == "classification":
        classes = sorted(y_raw.astype(str).unique())
        if len(classes) < 2:
            raise DataError("ML_ONE_CLASS", "В целевой колонке только один класс.")
        if len(classes) > 50:
            raise DataError("ML_TOO_MANY_CLASSES", "Больше 50 классов — это похоже на регрессию.")
        y = y_raw.astype(str).map({c: i for i, c in enumerate(classes)}).to_numpy()
    else:
        if not pd.api.types.is_numeric_dtype(y_raw):
            raise DataError("ML_TARGET_NOT_NUMERIC", "Для регрессии целевая колонка должна быть числовой.")
        y = y_raw.astype(float).to_numpy()
    if len(d) < 10:
        raise DataError("ML_TOO_FEW_ROWS", "Слишком мало строк для обучения (нужно хотя бы 10).")
    return X.astype(float).to_numpy(), y, list(X.columns), classes, notes


def _clf_metrics(y, pred, n_classes: int) -> dict:
    avg = "binary" if n_classes == 2 else "macro"
    return {"accuracy": round(M.accuracy_score(y, pred), 4),
            "f1": round(M.f1_score(y, pred, average=avg, zero_division=0), 4),
            "precision": round(M.precision_score(y, pred, average=avg, zero_division=0), 4),
            "recall": round(M.recall_score(y, pred, average=avg, zero_division=0), 4)}


def _reg_metrics(y, pred) -> dict:
    return {"r2": round(M.r2_score(y, pred), 4), "mae": round(M.mean_absolute_error(y, pred), 4),
            "rmse": round(float(np.sqrt(M.mean_squared_error(y, pred))), 4)}


def run(df: pd.DataFrame, *, task: str, target: str, features: list[str], model: str, params: dict,
        test_size: float = 0.2) -> dict:
    if model not in MODELS:
        raise DataError("ML_BAD_MODEL", f"Неизвестная модель «{model}».")
    if task not in MODELS[model]["tasks"]:
        raise DataError("ML_TASK_MISMATCH", "Эта модель не решает такую задачу.", model=model, task=task)
    X, y, feat_names, classes, notes = prepare(df, target, features, task)
    test_size = max(0.1, min(0.5, float(test_size)))
    strat = y if task == "classification" and np.bincount(y.astype(int)).min() >= 2 else None
    X_tr, X_te, y_tr, y_te = train_test_split(X, y, test_size=test_size, random_state=42, stratify=strat)
    t0 = time.monotonic()
    art: dict[str, Any] = {"features": feat_names, "classes": classes, "n_train": len(X_tr), "n_test": len(X_te)}
    family = MODELS[model]["family"]
    n_classes = len(classes) if classes else 0
    metric_fn = (lambda a, b: M.accuracy_score(a, b)) if task == "classification" else (lambda a, b: M.r2_score(a, b))

    if family == "classical":
        est = classical_estimator(model, task, params)
        pipe = Pipeline([("scale", StandardScaler()), ("model", est)]) if params.get("scale", True) else Pipeline([("model", est)])
        pipe.fit(X_tr, y_tr)
        pred = pipe.predict(X_te)
        bundle = {"kind": "sklearn", "pipeline": pipe}
        if hasattr(est, "feature_importances_"):
            art["importance"] = [round(float(v), 5) for v in est.feature_importances_]
        elif hasattr(est, "coef_") and np.ndim(est.coef_) <= 2:
            coef = np.abs(np.atleast_2d(est.coef_)).mean(axis=0)
            art["importance"] = [round(float(v), 5) for v in coef / (coef.sum() or 1)]
        if model == "mlp" and hasattr(est, "loss_curve_"):
            art["history"] = {"loss": [round(float(v), 6) for v in est.loss_curve_]}
    else:
        n_q = _i(params, "n_qubits", min(4, X.shape[1]), 1, Q.MAX_QUBITS)
        Q.check_qubits(n_q)
        cfg = Q.QConfig(n_qubits=n_q, embedding=params.get("embedding", "angle") if params.get("embedding") in ("angle", "iqp") else "angle",
                        ansatz=params.get("ansatz", "strong") if params.get("ansatz") in ("strong", "basic") else "strong",
                        layers=_i(params, "layers", 2, 1, 6), epochs=_i(params, "epochs", 30, 1, 200),
                        lr=_f(params, "lr", 0.05, 1e-4, 1.0), batch_size=_i(params, "batch_size", 16, 1, 256),
                        C=_f(params, "C", 1.0, 1e-3, 1e3))
        enc = Q.Encoder(n_q)
        if X.shape[1] < n_q:
            raise DataError("QML_FEW_FEATURES", f"Признаков ({X.shape[1]}) меньше, чем кубитов ({n_q}).", features=X.shape[1], qubits=n_q)
        if X.shape[1] > n_q:
            notes.append(f"QML_PCA:{X.shape[1]}:{n_q}")
        y_mu, y_sd = (float(np.mean(y_tr)), float(np.std(y_tr) or 1.0)) if task == "regression" else (0.0, 1.0)
        if model == "qsvm":
            X_tr, y_tr = Q._subsample(X_tr, y_tr, Q.MAX_KERNEL_TRAIN, cfg.seed, notes)
            A_tr = enc.fit_transform(X_tr)
            A_te = enc.transform(X_te)
            qk = Q.QuantumKernel(cfg)
            S_tr = qk.states(A_tr)
            K_tr = np.abs(S_tr @ S_tr.conj().T) ** 2
            K_te = qk.matrix(A_te, SB=S_tr)
            svm = SVC(kernel="precomputed", C=cfg.C) if task == "classification" else SVR(kernel="precomputed", C=cfg.C)
            svm.fit(K_tr, y_tr)
            pred = svm.predict(K_te)
            k_show = K_tr[:40, :40]
            art["kernel"] = [[round(float(v), 4) for v in row] for row in k_show]
            art["qasm"] = Q.embedding_qasm(cfg, A_te[0])
            bundle = {"kind": "qsvm", "config": cfg.__dict__, "encoder": enc, "svm": svm, "train_angles": A_tr, "task": task}
        else:
            X_tr, y_tr = Q._subsample(X_tr, y_tr, Q.MAX_VQC_TRAIN, cfg.seed, notes)
            A_tr = enc.fit_transform(X_tr)
            A_te = enc.transform(X_te)
            vm = Q.VariationalModel(cfg, task, n_classes or 2)
            yt = (y_tr - y_mu) / y_sd if task == "regression" else y_tr
            yv = (y_te - y_mu) / y_sd if task == "regression" else y_te
            hist = vm.fit(A_tr, yt, A_te, yv, metric=metric_fn, deadline=t0 + TIME_BUDGET_SEC)
            if hist.pop("stopped_early", False):
                notes.append("QML_TIME_BUDGET")
            art["history"] = hist
            pred = vm.predict(A_te)
            if task == "regression":
                pred = pred * y_sd + y_mu
            art["qasm"] = vm.qasm(A_te[0])
            bundle = {"kind": "vqc", "config": cfg.__dict__, "encoder": enc, "state": vm.state_dict(), "task": task,
                      "n_classes": n_classes or 2, "y_norm": [y_mu, y_sd]}
        art["circuit"] = {"n_qubits": n_q, "embedding": cfg.embedding, "ansatz": cfg.ansatz if model == "vqc" else None,
                          "layers": cfg.layers if model == "vqc" else None,
                          "n_params": int(np.prod(Q.weight_shape(cfg))) if model == "vqc" else 0}

    if task == "classification":
        mets = _clf_metrics(y_te, pred, n_classes)
        art["confusion"] = M.confusion_matrix(y_te, pred, labels=list(range(n_classes))).tolist()
    else:
        mets = _reg_metrics(y_te, pred)
        k = min(400, len(y_te))
        art["pred"] = [[round(float(a), 5), round(float(b), 5)] for a, b in zip(y_te[:k], pred[:k])]
    bundle.update(features=feat_names, raw_features=features, classes=classes, task=task, model=model)
    buf = io.BytesIO()
    joblib.dump(bundle, buf, compress=3)
    return {"metrics": mets, "artifacts": art, "notes": notes, "model_blob": buf.getvalue(),
            "runtime_ms": round((time.monotonic() - t0) * 1000, 1)}


def predict(blob: bytes, rows: list[dict]) -> list:
    b = joblib.load(io.BytesIO(blob))
    df = pd.DataFrame(rows)
    missing = [c for c in b["raw_features"] if c not in df.columns]
    if missing:
        raise DataError("ML_MISSING_FEATURES", "Не хватает признаков: " + ", ".join(missing), columns=missing)
    X = df[b["raw_features"]]
    cat = [c for c in b["raw_features"] if not pd.api.types.is_numeric_dtype(X[c])]
    if cat:
        X = pd.get_dummies(X, columns=cat, drop_first=True, dtype=float)
    X = X.reindex(columns=b["features"], fill_value=0.0).astype(float).to_numpy()
    if b["kind"] == "sklearn":
        out = b["pipeline"].predict(X)
    elif b["kind"] == "qsvm":
        cfg = Q.QConfig(**b["config"])
        out = b["svm"].predict(Q.QuantumKernel(cfg).matrix(b["encoder"].transform(X), b["train_angles"]))
    else:
        cfg = Q.QConfig(**b["config"])
        vm = Q.VariationalModel(cfg, b["task"], b["n_classes"])
        vm.load(b["state"])
        out = vm.predict(b["encoder"].transform(X))
        if b["task"] == "regression":
            out = out * b["y_norm"][1] + b["y_norm"][0]
    if b["task"] == "classification" and b["classes"]:
        return [str(b["classes"][int(i)]) for i in out]
    return [round(float(v), 6) for v in out]
