"""Безопасный разбор параметрических выражений (ТЗ §5.4).

eval() не используется: строка разбирается через ast, и вычисляется только
белый список узлов — числа, имена объявленных параметров, pi/e,
операторы + - * / ** и функции sin cos tan sqrt exp abs.
"""

import ast
import math
from collections.abc import Callable, Mapping
from typing import Any

MAX_EXPR_LEN = 200

CONSTANTS = {"pi": math.pi, "e": math.e}
FUNCTIONS = ("sin", "cos", "tan", "sqrt", "exp", "abs")
RESERVED_NAMES = frozenset(CONSTANTS) | frozenset(FUNCTIONS)

_BINOPS: dict[type, Callable[[Any, Any], Any]] = {
    ast.Add: lambda a, b: a + b,
    ast.Sub: lambda a, b: a - b,
    ast.Mult: lambda a, b: a * b,
    ast.Div: lambda a, b: a / b,
    ast.Pow: lambda a, b: a**b,
}


class ExprError(ValueError):
    pass


def _apply_func(name: str, x: Any) -> Any:
    if isinstance(x, (int, float)):
        if name == "sqrt":
            return math.sqrt(x)
        if name == "abs":
            return abs(x)
        return getattr(math, name)(x)
    # qiskit ParameterExpression
    if name == "sqrt":
        return x**0.5
    if name == "abs":
        return x.abs()
    return getattr(x, name)()


def _walk(node: ast.AST, env: Mapping[str, Any]) -> Any:
    if isinstance(node, ast.Expression):
        return _walk(node.body, env)
    if isinstance(node, ast.Constant):
        if isinstance(node.value, bool) or not isinstance(node.value, (int, float)):
            raise ExprError("допустимы только числа")
        # float, а не int: иначе 9**9**9 считался бы как огромное целое и повесил процесс.
        return float(node.value)
    if isinstance(node, ast.Name):
        if node.id in CONSTANTS:
            return CONSTANTS[node.id]
        if node.id in env:
            return env[node.id]
        raise ExprError(f"неизвестный параметр «{node.id}»")
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.UAdd, ast.USub)):
        v = _walk(node.operand, env)
        return -v if isinstance(node.op, ast.USub) else v
    if isinstance(node, ast.BinOp) and type(node.op) in _BINOPS:
        a, b = _walk(node.left, env), _walk(node.right, env)
        try:
            result = _BINOPS[type(node.op)](a, b)
        except ZeroDivisionError as exc:
            raise ExprError("деление на ноль") from exc
        except OverflowError as exc:
            raise ExprError("слишком большое значение") from exc
        if isinstance(result, complex):  # (-8)**0.5 в Python даёт комплексное число
            raise ExprError("результат не является вещественным числом")
        return result
    if isinstance(node, ast.Call):
        if not isinstance(node.func, ast.Name) or node.func.id not in FUNCTIONS:
            raise ExprError("допустимые функции: " + ", ".join(FUNCTIONS))
        if len(node.args) != 1 or node.keywords:
            raise ExprError(f"{node.func.id}() принимает ровно один аргумент")
        try:
            return _apply_func(node.func.id, _walk(node.args[0], env))
        except (ValueError, OverflowError) as exc:
            raise ExprError(f"{node.func.id}(): недопустимый аргумент") from exc
    raise ExprError("недопустимая конструкция в выражении")


def parse(src: str) -> ast.Expression:
    if not isinstance(src, str) or not src.strip():
        raise ExprError("пустое выражение")
    if len(src) > MAX_EXPR_LEN:
        raise ExprError(f"выражение длиннее {MAX_EXPR_LEN} символов")
    try:
        return ast.parse(src.strip(), mode="eval")
    except SyntaxError as exc:
        raise ExprError("синтаксическая ошибка в выражении") from exc


def referenced_names(tree: ast.Expression) -> set[str]:
    return {n.id for n in ast.walk(tree) if isinstance(n, ast.Name) and n.id not in RESERVED_NAMES}


def evaluate(src: str, env: Mapping[str, Any]) -> Any:
    """Вычисляет выражение. env — числа или qiskit Parameter: результат будет
    float или ParameterExpression соответственно."""
    return _walk(parse(src), env)
