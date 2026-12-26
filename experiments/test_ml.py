"""Проверки ядра experiments/ml. Запуск из корня: backend\\.venv\\Scripts\\python -m pytest experiments/test_ml.py"""

import math

import numpy as np
import pandas as pd
import pytest
from ml import data as D
from ml import train as T

# ---------------------------------------------------------------- ml/data.py

DF_SRC = pd.DataFrame({
    "a": [1.0, 2.0, 2.0, None, 5.0, 6.0, 7.0, 8.0],
    "b": [10, 20, 20, 40, 50, 60, 70, 80],
    "c": ["x", "y", "y", "x", None, "y", "x", "y"],
    "d": [1.0, 1.0, 1.0, 2.0, 3.0, 4.0, 5.0, 6.0],
})
CSV_SRC = DF_SRC.to_csv(index=False)

OPS = [
    {"op": "drop_columns", "params": {"columns": ["d"]}},
    {"op": "drop_na_rows", "params": {"columns": ["a"]}},
    {"op": "drop_na_rows", "params": {}},
    {"op": "drop_duplicates", "params": {}},
    {"op": "rename", "params": {"column": "b", "to": "bb"}},
    {"op": "fill_na", "params": {"columns": ["a"], "strategy": "median"}},
    {"op": "fill_na", "params": {"columns": ["a"], "strategy": "mean"}},
    {"op": "fill_na", "params": {"columns": ["c"], "strategy": "mode"}},
    {"op": "fill_na", "params": {"columns": ["c"], "strategy": "value", "value": "z"}},
    {"op": "encode", "params": {"columns": ["c"], "method": "onehot"}},
    {"op": "encode", "params": {"columns": ["c"], "method": "label"}},
    {"op": "scale", "params": {"columns": ["a", "b"], "method": "standard"}},
    {"op": "scale", "params": {"columns": ["a", "b"], "method": "minmax"}},
    {"op": "log", "params": {"columns": ["b"]}},
]


@pytest.mark.parametrize("op", OPS, ids=lambda o: f"{o['op']}-{o['params'].get('strategy') or o['params'].get('method') or ''}")
def test_data_op_replay_equals_apply(op):
    out = D.apply_op(DF_SRC, op)
    assert D.replay(DF_SRC, [op]).equals(out)
    # исходный датафрейм не изменён
    pd.testing.assert_frame_equal(DF_SRC, pd.DataFrame({
        "a": [1.0, 2.0, 2.0, None, 5.0, 6.0, 7.0, 8.0], "b": [10, 20, 20, 40, 50, 60, 70, 80],
        "c": ["x", "y", "y", "x", None, "y", "x", "y"], "d": [1.0, 1.0, 1.0, 2.0, 3.0, 4.0, 5.0, 6.0]}))


def test_data_replay_chain_equals_sequential():
    chain = [OPS[5], OPS[7], OPS[9], OPS[12], OPS[13]]
    seq = DF_SRC
    for op in chain:
        seq = D.apply_op(seq, op)
    pd.testing.assert_frame_equal(D.replay(DF_SRC, chain), seq)
    assert not D.replay(DF_SRC, chain).isna().any().any()


def test_data_op_semantics():
    assert list(D.apply_op(DF_SRC, OPS[0]).columns) == ["a", "b", "c"]
    assert len(D.apply_op(DF_SRC, OPS[1])) == 7
    assert len(D.apply_op(DF_SRC, OPS[3])) == 7  # строка (2,20,y,1) дублируется
    assert "bb" in D.apply_op(DF_SRC, OPS[4]).columns
    assert D.apply_op(DF_SRC, OPS[5])["a"].iloc[3] == 5.0  # медиана
    s = D.apply_op(DF_SRC, OPS[11])
    assert abs(s["a"].mean()) < 1e-9 and s["a"].std() == pytest.approx(1.0)
    m = D.apply_op(DF_SRC, OPS[12])
    assert m["b"].min() == 0 and m["b"].max() == 1
    assert D.apply_op(DF_SRC, OPS[13])["b"].iloc[0] == pytest.approx(math.log1p(10))


EXPECTED_SHAPES = {"iris": (150, 5), "wine": (178, 14), "breast_cancer": (569, 31), "diabetes": (442, 11),
                   "moons": (200, 3), "circles": (200, 3)}


@pytest.mark.parametrize("key", list(D.SAMPLES))
def test_load_sample(key):
    df = D.load_sample(key)
    assert df.shape == EXPECTED_SHAPES[key]
    assert D.SAMPLES[key]["target"] in df.columns
    assert D.SAMPLES[key]["task"] in ("classification", "regression")
    assert not df.isna().any().any()


def test_load_sample_unknown():
    with pytest.raises(D.DataError) as e:
        D.load_sample("nope")
    assert e.value.code == "DATA_NO_SAMPLE"


@pytest.mark.parametrize("sep", [";", "\t", ","])
def test_read_csv_text_separators(sep):
    text = sep.join(["x", "y", "z"]) + "\n" + "\n".join(sep.join(map(str, r)) for r in [(1, 2.5, "a"), (2, 3.5, "b"), (3, 4.5, "c")]) + "\n"
    df = D.read_csv_text(text)
    assert list(df.columns) == ["x", "y", "z"] and df.shape == (3, 3)
    assert df["y"].tolist() == [2.5, 3.5, 4.5]


def test_read_csv_text_errors():
    with pytest.raises(D.DataError) as e:
        D.read_csv_text("a,b\n")
    assert e.value.code == "DATA_EMPTY"
    with pytest.raises(D.DataError) as e:
        D.read_csv_text("a, a\n1,2\n3,4\n")  # после обрезки пробелов имена совпадают
    assert e.value.code == "DATA_DUP_COLUMNS"
    with pytest.raises(D.DataError) as e:
        D.apply_op(pd.DataFrame({"v": [1.0, -2.0]}), {"op": "log", "params": {"columns": ["v"]}})
    assert e.value.code == "DATA_LOG_NEGATIVE"
    with pytest.raises(D.DataError) as e:
        D.apply_op(DF_SRC, {"op": "bogus", "params": {}})
    assert e.value.code == "DATA_BAD_OP"


# ---------------------------------------------------------------- ml/train.py

_SAMPLE_CACHE: dict[str, pd.DataFrame] = {}


def _sample(key):
    if key not in _SAMPLE_CACHE:
        _SAMPLE_CACHE[key] = D.load_sample(key)
    return _SAMPLE_CACHE[key]


def _feats(key):
    return [c for c in _sample(key).columns if c != D.SAMPLES[key]["target"]]


FAST = {"forest": {"n_estimators": 20}, "gboost": {"n_estimators": 30}, "mlp": {"hidden_layers": [16], "epochs": 400, "lr": 0.01}}

CLF_MODELS = ["logreg", "knn", "tree", "forest", "gboost", "svm", "mlp"]
REG_MODELS = ["linreg", "knn", "tree", "forest", "gboost", "svm", "mlp"]


@pytest.mark.parametrize("model", CLF_MODELS)
def test_train_classification_iris(model):
    df, f = _sample("iris"), _feats("iris")
    res = T.run(df, task="classification", target="species", features=f, model=model, params=FAST.get(model, {}))
    m = res["metrics"]
    for k in ("accuracy", "f1", "precision", "recall"):
        assert 0.0 <= m[k] <= 1.0, (k, m)
    assert m["accuracy"] > 0.6
    conf = np.array(res["artifacts"]["confusion"])
    assert conf.shape == (3, 3) and conf.sum() == res["artifacts"]["n_test"]
    rows = df.head(7)[f].to_dict("records")
    out = T.predict(res["model_blob"], rows)
    assert len(out) == 7 and all(isinstance(x, str) for x in out)
    assert set(out) <= {"setosa", "versicolor", "virginica"}


@pytest.mark.parametrize("model", REG_MODELS)
def test_train_regression_diabetes(model):
    df, f = _sample("diabetes"), _feats("diabetes")
    res = T.run(df, task="regression", target="progression", features=f, model=model, params=FAST.get(model, {}))
    m = res["metrics"]
    assert m["r2"] <= 1.0 and m["mae"] >= 0 and m["rmse"] >= m["mae"] - 1e-6
    out = T.predict(res["model_blob"], df.head(5)[f].to_dict("records"))
    assert len(out) == 5 and all(isinstance(x, float) for x in out)
    assert all(math.isfinite(x) for x in out)


@pytest.mark.parametrize("model", ["qsvm", "vqc"])
def test_train_quantum_moons(model):
    df = _sample("moons")
    res = T.run(df, task="classification", target="label", features=["x1", "x2"], model=model,
                params={"n_qubits": 2, "epochs": 3, "layers": 1})
    m = res["metrics"]
    assert all(0.0 <= m[k] <= 1.0 for k in ("accuracy", "f1", "precision", "recall"))
    assert res["artifacts"]["qasm"].startswith("OPENQASM 2.0")
    out = T.predict(res["model_blob"], df.head(4)[["x1", "x2"]].to_dict("records"))
    assert len(out) == 4 and all(isinstance(x, str) and x in ("0", "1") for x in out)


def test_train_qml_pca_note():
    df, f = _sample("wine"), _feats("wine")
    res = T.run(df, task="classification", target="class", features=f, model="qsvm", params={"n_qubits": 3})
    assert any(n.startswith("QML_PCA:13:3") for n in res["notes"]), res["notes"]
    out = T.predict(res["model_blob"], df.head(3)[f].to_dict("records"))
    assert len(out) == 3 and set(out) <= {"0", "1", "2"}


def test_train_forest_deterministic():
    df, f = _sample("iris"), _feats("iris")
    a = T.run(df, task="classification", target="species", features=f, model="forest", params={"n_estimators": 25})
    b = T.run(df, task="classification", target="species", features=f, model="forest", params={"n_estimators": 25})
    assert a["metrics"] == b["metrics"]
    assert a["artifacts"]["importance"] == b["artifacts"]["importance"]
    assert a["artifacts"]["confusion"] == b["artifacts"]["confusion"]


def test_train_errors():
    df = _sample("iris")
    for kw, code in (
        (dict(model="nope", task="classification", target="species", features=["sepal_length"]), "ML_BAD_MODEL"),
        (dict(model="linreg", task="classification", target="species", features=["sepal_length"]), "ML_TASK_MISMATCH"),
        (dict(model="knn", task="classification", target="species", features=[]), "ML_NO_FEATURES"),
        (dict(model="knn", task="classification", target="species", features=["species"]), "ML_TARGET_IN_FEATURES"),
        (dict(model="knn", task="regression", target="species", features=["sepal_length"]), "ML_TARGET_NOT_NUMERIC"),
    ):
        with pytest.raises(D.DataError) as e:
            T.run(df, params={}, **kw)
        assert e.value.code == code, (kw, e.value.code)


def test_predict_missing_features():
    df, f = _sample("iris"), _feats("iris")
    res = T.run(df, task="classification", target="species", features=f, model="knn", params={})
    with pytest.raises(D.DataError) as e:
        T.predict(res["model_blob"], [{"sepal_length": 1.0}])
    assert e.value.code == "ML_MISSING_FEATURES"
