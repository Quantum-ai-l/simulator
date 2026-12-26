"""Мелкие помощники для вывода: CSV без формул и безопасные имена файлов."""

import re

_FORMULA = ("=", "+", "-", "@", "\t", "\r")


def csv_safe(value):
    """Ячейка, начинающаяся с = + - @ (или \t \r), в Excel исполнилась бы как формула — ставим апостроф.
    Числа (в том числе отрицательные) не трогаем: они не строки."""
    if isinstance(value, str) and value.startswith(_FORMULA):
        return "'" + value
    return value


def safe_name(name: str, limit: int = 60) -> str:
    return re.sub(r"[^A-Za-z0-9_-]", "_", name)[:limit] or "file"
