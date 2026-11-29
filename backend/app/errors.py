"""Ошибки и предупреждения, которые видит пользователь.

Интерфейс на трёх языках (ТЗ §8.4), поэтому сервер отдаёт не готовую фразу, а
code (ключ перевода на фронтенде) + params (подстановки). message — русский текст:
запасной вариант для ключей без перевода, для логов и для клиентов API.
"""

from fastapi import HTTPException


class Problem(Exception):
    def __init__(self, code: str, message: str, **params):
        super().__init__(message)
        self.code = code
        self.message = message
        self.params = params

    def as_dict(self) -> dict:
        return {"code": self.code, "message": self.message, "params": self.params}


def notice(code: str, message: str, **params) -> dict:
    """Предупреждение к задаче (не мешает запуску)."""
    return {"code": code, "message": message, "params": params}


def http_error(status: int, code: str, message: str, **params) -> HTTPException:
    return HTTPException(status, {"code": code, "message": message, "params": params})
