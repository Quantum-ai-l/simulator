"""E7. Квантовые модели против классических на табличных данных (ядро experiments/ml, раньше раздел «Данные и модели» платформы).

Классификация: moons, circles, iris, breast_cancer, wine; регрессия: diabetes.
Каждая конфигурация — на 3 разбиениях: перед ml.train.run датафрейм перемешивается с seed 0, 1, 2
(внутри run random_state=42, поэтому разные разбиения получаются перемешиванием).
Для квантовых моделей признаки сверх n_qubits сжимаются PCA внутри run.

Результаты: experiments/results/e7_qml.csv (все прогоны), e7_summary.md (сводка), e7_env.json.
"""

import json
import platform
import statistics as st
import time
from datetime import date
from importlib import metadata

import _common  # noqa: F401  — путь к backend
from ml import data as D
from ml import train as T

SEEDS = (0, 1, 2)
VQC = dict(embedding="angle", ansatz="strong", layers=2, epochs=30, lr=0.05)

CLF = {  # датасет: (цель, n_qubits)
    "moons": ("label", 2), "circles": ("label", 2), "iris": ("species", 4),
    "breast_cancer": ("diagnosis", 4), "wine": ("class", 4),
}


def configs():
    out = []
    for ds, (target, nq) in CLF.items():
        out += [
            (ds, "classification", target, "logreg", "logreg", {}, None),
            (ds, "classification", target, "svm", "svm rbf", {"kernel": "rbf"}, None),
            (ds, "classification", target, "forest", "forest 100", {"n_estimators": 100}, None),
            (ds, "classification", target, "mlp", "mlp", {}, None),
            (ds, "classification", target, "qsvm", "qsvm angle", {"n_qubits": nq, "embedding": "angle"}, nq),
            (ds, "classification", target, "qsvm", "qsvm iqp", {"n_qubits": nq, "embedding": "iqp"}, nq),
            (ds, "classification", target, "vqc", "vqc angle+strong", {**VQC, "n_qubits": nq}, nq),
        ]
    t = "progression"
    out += [
        ("diabetes", "regression", t, "linreg", "linreg", {}, None),
        ("diabetes", "regression", t, "forest", "forest 100", {"n_estimators": 100}, None),
        ("diabetes", "regression", t, "svm", "svm rbf", {"kernel": "rbf"}, None),
        ("diabetes", "regression", t, "qsvm", "qsvm angle", {"n_qubits": 4, "embedding": "angle"}, 4),
        ("diabetes", "regression", t, "vqc", "vqc angle+strong", {**VQC, "n_qubits": 4, "epochs": 20}, 4),
    ]
    return out


def ver(pkg):
    try:
        return metadata.version(pkg)
    except metadata.PackageNotFoundException:
        return "не установлен"


def main():
    t_all = time.monotonic()
    frames = {k: D.load_sample(k) for k in [*CLF, "diabetes"]}
    rows = []
    for ds, task, target, model, variant, params, nq in configs():
        base = frames[ds]
        feats = [c for c in base.columns if c != target]
        for seed in SEEDS:
            df = base.sample(frac=1, random_state=seed).reset_index(drop=True)
            t0 = time.monotonic()
            res = T.run(df, task=task, target=target, features=feats, model=model, params=dict(params))
            circ = res["artifacts"].get("circuit") or {}
            m = res["metrics"]
            row = {"dataset": ds, "task": task, "model": model, "variant": variant, "seed": seed,
                   "n_features": len(feats), "n_qubits": circ.get("n_qubits", ""), "n_params": circ.get("n_params", ""),
                   "accuracy": m.get("accuracy", ""), "f1": m.get("f1", ""), "r2": m.get("r2", ""), "rmse": m.get("rmse", ""),
                   "runtime_ms": res["runtime_ms"], "notes": ";".join(map(str, res["notes"]))}
            rows.append(row)
            print(f"{ds:14s} {variant:18s} seed={seed} acc={row['accuracy']} r2={row['r2']} "
                  f"{res['runtime_ms']:.0f} мс ({time.monotonic() - t0:.1f} с) {row['notes']}", flush=True)
    total = time.monotonic() - t_all
    _common.write_csv("e7_qml.csv", rows)

    env = _common.environment(
        pennylane=ver("pennylane"), scikit_learn=ver("scikit-learn"), qazsim=ver("qazsim"),
        platform_processor=platform.processor(), total_runtime_s=round(total, 1), runs=len(rows),
        seeds=list(SEEDS), vqc_params=VQC)
    _common.write_json("e7_env.json", env)
    _common.write_text("e7_summary.md", summary(rows, env))
    print(f"Готово: {len(rows)} прогонов, {total:.0f} с")


def ms(vals, nd=3):
    mu = st.mean(vals)
    sd = st.stdev(vals) if len(vals) > 1 else 0.0
    return f"{mu:.{nd}f} ± {sd:.{nd}f}"


def summary(rows, env):
    L = ["# E7. Квантовые модели против классических на табличных данных", "",
         f"Дата: {date.today().isoformat()}. Python {env['python']}, qiskit {env['qiskit']}, pennylane {env['pennylane']}, "
         f"scikit-learn {env['scikit_learn']}, qazsim {env['qazsim']}. "
         f"CPU: {env['cpu']} (platform.processor(): {env['platform_processor']}), {env['cpu_threads']} потоков.", "",
         f"Прогонов: {len(rows)}, общее время {env['total_runtime_s']} с. Три разбиения (перемешивание df с seed 0, 1, 2, "
         "затем train_test_split 80/20 с random_state=42 внутри run). Значения: среднее ± ст. откл. по 3 разбиениям. "
         "VQC: embedding angle, ansatz strong, layers 2, epochs 30, lr 0.05 (diabetes — epochs 20). "
         "Время — runtime_ms из run (обучение и предсказание, без загрузки данных).", ""]
    order = []
    for r in rows:
        if r["dataset"] not in order:
            order.append(r["dataset"])
    for ds in order:
        sub = [r for r in rows if r["dataset"] == ds]
        reg = sub[0]["task"] == "regression"
        L += [f"## {ds} ({'регрессия' if reg else 'классификация'}, признаков {sub[0]['n_features']})", ""]
        L.append("| Модель | " + ("R² | RMSE" if reg else "Accuracy | F1") + " | Время, мс | Кубитов | Обуч. параметров | Заметки |")
        L.append("|---|---|---|---|---|---|---|")
        variants = []
        for r in sub:
            if r["variant"] not in variants:
                variants.append(r["variant"])
        for v in variants:
            g = [r for r in sub if r["variant"] == v]
            a, b = ("r2", "rmse") if reg else ("accuracy", "f1")
            q = g[0]["n_qubits"]
            p = g[0]["n_params"]
            notes = sorted({n for r in g for n in r["notes"].split(";") if n})
            L.append(f"| {v} | {ms([r[a] for r in g])} | {ms([r[b] for r in g], 3 if not reg else 2)} | "
                     f"{st.mean(r['runtime_ms'] for r in g):.0f} | {q if q != '' else '—'} | "
                     f"{p if q != '' else '—'}{' (ядро)' if q != '' and p == 0 else ''} | {', '.join(notes) or '—'} |")
        L.append("")
    L += ["## Наблюдения", ""] + observations(rows) + [""]
    return "\n".join(L)


def observations(rows):
    out = []
    key = lambda r: (r["dataset"], r["variant"])
    groups = {}
    for r in rows:
        groups.setdefault(key(r), []).append(r)
    for ds in dict.fromkeys(r["dataset"] for r in rows):
        reg = groups[(ds, next(v for d, v in groups if d == ds))][0]["task"] == "regression"
        met = "r2" if reg else "accuracy"
        sc = {v: st.mean(r[met] for r in g) for (d, v), g in groups.items() if d == ds}
        tm = {v: st.mean(r["runtime_ms"] for r in g) for (d, v), g in groups.items() if d == ds}
        best = max(sc, key=sc.get)
        bq = max((v for v in sc if v.startswith(("qsvm", "vqc"))), key=sc.get)
        bc = max((v for v in sc if not v.startswith(("qsvm", "vqc"))), key=sc.get)
        out.append(f"- {ds}: лучший по {met} — {best} ({sc[best]:.3f}); лучший классический — {bc} ({sc[bc]:.3f}, {tm[bc]:.0f} мс); "
                   f"лучший квантовый — {bq} ({sc[bq]:.3f}, {tm[bq]:.0f} мс).")
    flagged = sorted({(r["dataset"], r["variant"], n) for r in rows for n in r["notes"].split(";") if n.startswith("QML_TIME")})
    if flagged:
        out.append("- Обучение остановлено по лимиту времени (QML_TIME_BUDGET): " + ", ".join(f"{d}/{v}" for d, v, _ in flagged) + ".")
    return out


if __name__ == "__main__":
    main()
