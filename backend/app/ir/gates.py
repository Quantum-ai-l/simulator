"""Палитра гейтов MVP (ТЗ §5.5) — единый справочник для валидации IR и компиляции.

Тот же список продублирован на фронтенде (frontend/src/composer/gates.ts);
при добавлении гейта нужно обновить оба места.
"""

from dataclasses import dataclass
from typing import Literal

Kind = Literal["unitary", "measure", "reset", "barrier", "init"]


@dataclass(frozen=True)
class GateSpec:
    name: str
    n_targets: int | None  # None — произвольное число (barrier, initialize)
    n_controls: int
    n_params: int
    kind: Kind = "unitary"


def _g(name, t, c=0, p=0, kind: Kind = "unitary"):
    return GateSpec(name, t, c, p, kind)


GATES: dict[str, GateSpec] = {
    g.name: g
    for g in [
        # однокубитные
        _g("i", 1), _g("x", 1), _g("y", 1), _g("z", 1), _g("h", 1),
        _g("s", 1), _g("sdg", 1), _g("t", 1), _g("tdg", 1), _g("sx", 1),
        # вращения
        _g("rx", 1, p=1), _g("ry", 1, p=1), _g("rz", 1, p=1), _g("p", 1, p=1), _g("u", 1, p=3),
        # двухкубитные
        _g("cx", 1, 1), _g("cy", 1, 1), _g("cz", 1, 1), _g("ch", 1, 1),
        _g("swap", 2), _g("iswap", 2),
        _g("crx", 1, 1, 1), _g("cry", 1, 1, 1), _g("crz", 1, 1, 1), _g("cp", 1, 1, 1),
        _g("rxx", 2, p=1), _g("ryy", 2, p=1), _g("rzz", 2, p=1),
        # трёхкубитные
        _g("ccx", 1, 2), _g("cswap", 2, 1),
        # служебные
        _g("measure", 1, kind="measure"),
        _g("reset", 1, kind="reset"),
        _g("barrier", None, kind="barrier"),
        # начальное состояние: 2^k амплитуд на k проводах (ТЗ v2.0 E3), число параметров переменное
        _g("initialize", None, kind="init"),
    ]
}
