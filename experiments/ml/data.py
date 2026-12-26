"""Наборы данных: чтение CSV, профиль колонок, операции подготовки и встроенные примеры.

Текущее состояние набора = исходный CSV + список операций. Отмена — убрать последнюю операцию и проиграть
остальные заново: операции детерминированы, поэтому стек версий хранить не нужно.
"""

from __future__ import annotations

import csv
import gzip
import io
import logging
import math
from typing import Any

import numpy as np
import pandas as pd

MAX_BYTES = 5 * 1024 * 1024
MAX_ROWS = 50_000
MAX_COLS = 200
PREVIEW_ROWS = 100
SNIFF_BYTES = 64 * 1024
log = logging.getLogger(__name__)


class DataError(ValueError):
    """Ошибка пользователя: плохой файл, нет колонки, неподходящая операция."""

    def __init__(self, code: str, message: str, **params):
        super().__init__(message)
        self.code, self.message, self.params = code, message, params


# ---------- хранение ----------

def pack(df: pd.DataFrame) -> bytes:
    return gzip.compress(df.to_csv(index=False).encode("utf-8"), compresslevel=6)


def unpack(blob: bytes) -> pd.DataFrame:
    return pd.read_csv(io.BytesIO(gzip.decompress(blob)))


def _sniff_sep(text: str) -> str:
    sample = text[:SNIFF_BYTES]
    if len(text) > SNIFF_BYTES and "\n" in sample:
        sample = sample[: sample.rindex("\n")]  # без оборванной последней строки
    try:
        return csv.Sniffer().sniff(sample, delimiters=",;\t|").delimiter
    except csv.Error:
        return ","


def _too_large() -> DataError:
    return DataError("DATA_TOO_LARGE_SHAPE", f"Не больше {MAX_ROWS} строк и {MAX_COLS} колонок.", rows=MAX_ROWS, cols=MAX_COLS)


def read_csv_text(text: str) -> pd.DataFrame:
    if len(text.encode("utf-8")) > MAX_BYTES:
        raise DataError("DATA_TOO_LARGE", "Файл больше 5 МБ.", limit_mb=5)
    # Размеры проверяются ДО разбора: CSV из одной строки на миллионы колонок иначе занимает CPU на десятки секунд.
    sep = _sniff_sep(text)
    head = text.split("\n", 1)[0]
    try:
        n_cols = len(next(csv.reader([head], delimiter=sep)))
    except (csv.Error, StopIteration):
        n_cols = head.count(sep) + 1
    n_lines = text.count("\n") + (0 if text.endswith("\n") else 1)
    if n_cols > MAX_COLS or n_lines - 1 > MAX_ROWS:
        raise _too_large()
    try:
        df = pd.read_csv(io.StringIO(text), sep=sep, engine="c", nrows=MAX_ROWS + 1)
    except Exception as exc:  # noqa: BLE001
        log.info("CSV не разобран: %s", exc)  # текст исключения pandas клиенту не отдаём
        raise DataError("DATA_BAD_CSV", "Не удалось прочитать CSV.") from exc
    if df.empty or df.shape[1] == 0:
        raise DataError("DATA_EMPTY", "В файле нет данных.")
    if len(df) > MAX_ROWS or df.shape[1] > MAX_COLS:
        raise DataError("DATA_TOO_LARGE_SHAPE", f"Не больше {MAX_ROWS} строк и {MAX_COLS} колонок.",
                        rows=MAX_ROWS, cols=MAX_COLS)
    df.columns = [str(c).strip() or f"col{i}" for i, c in enumerate(df.columns)]
    if df.columns.duplicated().any():
        raise DataError("DATA_DUP_COLUMNS", "В файле повторяются названия колонок.")
    return df


# ---------- профиль ----------

def _num(x: Any) -> float | None:
    try:
        f = float(x)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(f) or math.isinf(f) else round(f, 6)


def kind(s: pd.Series) -> str:
    if pd.api.types.is_bool_dtype(s):
        return "bool"
    if pd.api.types.is_numeric_dtype(s):
        return "numeric"
    return "categorical"


def profile(df: pd.DataFrame) -> list[dict]:
    out = []
    for c in df.columns:
        s = df[c]
        k = kind(s)
        p: dict[str, Any] = {"name": c, "kind": k, "dtype": str(s.dtype), "nulls": int(s.isna().sum()),
                             "unique": int(s.nunique(dropna=True))}
        if k == "numeric":
            v = s.dropna().astype(float)
            if len(v):
                d = v.describe()
                p.update(mean=_num(d["mean"]), std=_num(d["std"]), min=_num(d["min"]), q25=_num(d["25%"]),
                         median=_num(d["50%"]), q75=_num(d["75%"]), max=_num(d["max"]))
                counts, edges = np.histogram(v, bins=min(20, max(5, int(np.sqrt(len(v))))))
                p["hist"] = {"counts": counts.tolist(), "edges": [round(float(e), 6) for e in edges]}
        else:
            vc = s.astype(str).where(s.notna()).value_counts().head(12)
            p["top"] = [{"value": str(k_), "count": int(n)} for k_, n in vc.items()]
        out.append(p)
    return out


def preview(df: pd.DataFrame, n: int = PREVIEW_ROWS) -> list[list]:
    head = df.head(n).astype(object).where(df.head(n).notna(), None)
    rows = []
    for r in head.itertuples(index=False):
        rows.append([(_num(v) if isinstance(v, (int, float, np.number)) and not isinstance(v, bool) else
                      (bool(v) if isinstance(v, (bool, np.bool_)) else v)) for v in r])
    return rows


def correlation(df: pd.DataFrame, limit: int = 30) -> dict | None:
    num = df.select_dtypes(include=[np.number]).iloc[:, :limit]
    if num.shape[1] < 2:
        return None
    m = num.corr().round(4)
    return {"columns": list(m.columns), "matrix": [[_num(x) for x in row] for row in m.to_numpy()]}


def scatter(df: pd.DataFrame, x: str, y: str, color: str | None, limit: int = 2000) -> dict:
    for c in (x, y, color):
        if c and c not in df.columns:
            raise DataError("DATA_NO_COLUMN", f"Нет колонки «{c}».", column=c)
    cols = [x, y] + ([color] if color else [])
    d = df[cols].dropna()
    if len(d) > limit:
        d = d.sample(limit, random_state=0)
    xs = pd.to_numeric(d[x], errors="coerce")
    ys = pd.to_numeric(d[y], errors="coerce")
    ok = xs.notna() & ys.notna()
    pts = [[_num(a), _num(b)] for a, b in zip(xs[ok], ys[ok])]
    groups = [str(v) for v in d[color][ok]] if color else None
    return {"points": pts, "groups": groups}


# ---------- операции подготовки ----------

def _cols(df: pd.DataFrame, params: dict, numeric: bool = False) -> list[str]:
    cols = params.get("columns") or []
    if not cols:
        raise DataError("DATA_NO_COLUMNS", "Выберите колонки.")
    for c in cols:
        if c not in df.columns:
            raise DataError("DATA_NO_COLUMN", f"Нет колонки «{c}».", column=c)
        if numeric and kind(df[c]) != "numeric":
            raise DataError("DATA_NOT_NUMERIC", f"Колонка «{c}» не числовая.", column=c)
    return cols


def apply_op(df: pd.DataFrame, op: dict) -> pd.DataFrame:
    name, p = op.get("op"), op.get("params") or {}
    df = df.copy()
    if name == "drop_columns":
        return df.drop(columns=_cols(df, p))
    if name == "drop_na_rows":
        cols = p.get("columns") or None
        return df.dropna(subset=cols).reset_index(drop=True)
    if name == "drop_duplicates":
        return df.drop_duplicates().reset_index(drop=True)
    if name == "rename":
        old, new = p.get("column"), str(p.get("to") or "").strip()
        if old not in df.columns or not new or new in df.columns:
            raise DataError("DATA_BAD_RENAME", "Нельзя так переименовать колонку.")
        return df.rename(columns={old: new})
    if name == "fill_na":
        strategy = p.get("strategy", "median")
        for c in _cols(df, p, numeric=strategy in ("median", "mean")):
            if strategy == "median":
                df[c] = df[c].fillna(df[c].median())
            elif strategy == "mean":
                df[c] = df[c].fillna(df[c].mean())
            elif strategy == "mode":
                m = df[c].mode(dropna=True)
                if len(m):
                    df[c] = df[c].fillna(m.iloc[0])
            elif strategy == "value":
                v = p.get("value")
                df[c] = df[c].fillna(pd.to_numeric(v) if kind(df[c]) == "numeric" else v)
            else:
                raise DataError("DATA_BAD_OP", f"Неизвестный способ «{strategy}».")
        return df
    if name == "encode":
        method, cols = p.get("method", "onehot"), _cols(df, p)
        if method == "onehot":
            if sum(df[c].nunique() for c in cols) > 100:
                raise DataError("DATA_TOO_MANY_CATEGORIES", "Слишком много категорий для one-hot (больше 100).")
            return pd.get_dummies(df, columns=cols, drop_first=bool(p.get("drop_first", True)), dtype=int)
        if method in ("label", "ordinal"):
            for c in cols:
                cats = sorted(df[c].dropna().astype(str).unique())
                df[c] = df[c].astype(str).where(df[c].notna()).map({v: i for i, v in enumerate(cats)})
            return df
        raise DataError("DATA_BAD_OP", f"Неизвестный способ «{method}».")
    if name == "scale":
        method, cols = p.get("method", "standard"), _cols(df, p, numeric=True)
        for c in cols:
            v = df[c].astype(float)
            if method == "standard":
                sd = v.std() or 1.0
                df[c] = (v - v.mean()) / sd
            elif method == "minmax":
                rng = (v.max() - v.min()) or 1.0
                df[c] = (v - v.min()) / rng
            else:
                raise DataError("DATA_BAD_OP", f"Неизвестный способ «{method}».")
        return df
    if name == "log":
        for c in _cols(df, p, numeric=True):
            if (df[c].dropna() < 0).any():
                raise DataError("DATA_LOG_NEGATIVE", f"В колонке «{c}» есть отрицательные значения.", column=c)
            df[c] = np.log1p(df[c].astype(float))
        return df
    raise DataError("DATA_BAD_OP", f"Неизвестная операция «{name}».")


def replay(original: pd.DataFrame, ops: list[dict]) -> pd.DataFrame:
    df = original
    for op in ops:
        df = apply_op(df, op)
    return df


# ---------- встроенные примеры ----------

SAMPLES = {
    "iris": {"title": "Iris", "task": "classification", "target": "species"},
    "wine": {"title": "Wine", "task": "classification", "target": "class"},
    "breast_cancer": {"title": "Breast cancer", "task": "classification", "target": "diagnosis"},
    "diabetes": {"title": "Diabetes", "task": "regression", "target": "progression"},
    "moons": {"title": "Two moons", "task": "classification", "target": "label"},
    "circles": {"title": "Circles", "task": "classification", "target": "label"},
}


def load_sample(key: str) -> pd.DataFrame:
    from sklearn import datasets as skd

    if key == "iris":
        b = skd.load_iris(as_frame=True)
        df = b.frame.rename(columns=lambda c: c.replace(" (cm)", "").replace(" ", "_"))
        df["species"] = [b.target_names[i] for i in b.target]
        return df.drop(columns=["target"])
    if key == "wine":
        b = skd.load_wine(as_frame=True)
        return b.frame.rename(columns={"target": "class"})
    if key == "breast_cancer":
        b = skd.load_breast_cancer(as_frame=True)
        df = b.frame.rename(columns=lambda c: c.replace(" ", "_"))
        df["diagnosis"] = ["malignant" if t == 0 else "benign" for t in b.target]
        return df.drop(columns=["target"])
    if key == "diabetes":
        b = skd.load_diabetes(as_frame=True, scaled=False)
        return b.frame.rename(columns={"target": "progression"})
    if key in ("moons", "circles"):
        if key == "moons":
            X, y = skd.make_moons(n_samples=200, noise=0.15, random_state=7)
        else:
            X, y = skd.make_circles(n_samples=200, noise=0.08, factor=0.45, random_state=7)
        return pd.DataFrame({"x1": X[:, 0].round(4), "x2": X[:, 1].round(4), "label": y})
    raise DataError("DATA_NO_SAMPLE", f"Нет примера «{key}».")
