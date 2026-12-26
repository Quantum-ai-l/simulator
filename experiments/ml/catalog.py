"""Каталог моделей раздела «Данные»: без тяжёлых импортов, чтобы веб-процесс не грузил sklearn и PennyLane."""

MODELS: dict[str, dict] = {
    "logreg": {"family": "classical", "tasks": ["classification"]},
    "linreg": {"family": "classical", "tasks": ["regression"]},
    "knn": {"family": "classical", "tasks": ["classification", "regression"]},
    "tree": {"family": "classical", "tasks": ["classification", "regression"]},
    "forest": {"family": "classical", "tasks": ["classification", "regression"]},
    "gboost": {"family": "classical", "tasks": ["classification", "regression"]},
    "svm": {"family": "classical", "tasks": ["classification", "regression"]},
    "mlp": {"family": "classical", "tasks": ["classification", "regression"]},
    "qsvm": {"family": "quantum", "tasks": ["classification", "regression"]},
    "vqc": {"family": "quantum", "tasks": ["classification", "regression"]},
}
