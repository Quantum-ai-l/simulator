"""Проверки набора E2 без прибора: идеальные ответы, расписание, меры, разбор."""
import math
import random

import e2_spinq as e
import pytest


def test_ideal_answers():
    want = {"x0": {"01": 1}, "x1": {"10": 1}, "x0x1": {"11": 1}, "uniform": dict.fromkeys(e.STATES, .25), "psi": {"01": .5, "10": .5}, "grover11": {"11": 1}, "grover01": {"01": 1}}
    for c in e.DEPTH:
        want[c] = {"00": .5, "11": .5}
    for c, w in want.items():
        assert e.tvd(e.ideal(c), w) < 1e-9, c
    assert e.ideal("deutsch")["01"] + e.ideal("deutsch")["11"] == pytest.approx(1)
    t = e.ideal("tilt")
    assert len({round(v, 3) for v in t.values()}) == 4  # перепутанные кубиты дали бы другой ответ


def test_schedule_is_balanced_and_repeatable():
    s = e.schedule(e.CIRCUITS, 10, 1)
    assert s == e.schedule(e.CIRCUITS, 10, 1) and len(set(s)) == 130
    for b in range(1, 11):
        assert {c for x, _, c in s if x == b} == set(e.CIRCUITS)
    assert len({tuple(c for x, _, c in s if x == b) for b in range(1, 11)}) > 1


def test_measures():
    p, q = {"00": .5, "11": .5}, {"00": 1}
    assert e.tvd(p, q) == .5 and e.fidelity(p, q) == pytest.approx(.5) and e.fidelity(p, p) == pytest.approx(1)
    with pytest.raises(ValueError):
        e.share({"000": 1})
    with pytest.raises(ValueError):
        e.share({})


def fake(noise, swap=False, drift=0.0):
    rng, out = random.Random(0), []
    for k, (b, i, c) in enumerate(e.schedule(e.CIRCUITS, 10, 3)):
        lam = min(.9, noise * e.DEPTH.get(c, 1) + drift * k + rng.uniform(0, .01))
        n = {(s[::-1] if swap else s): round(10000 * ((1 - lam) * v + lam / 4)) for s, v in e.ideal(c).items()}
        out.append({"block": b, "position": i, "circuit": c, "sent": "", "counts": n})
    return out


def test_analysis_finds_what_was_put_in():
    rows, notes = e.analyse(fake(.03))
    text = "\n".join(notes)
    assert len(rows) == 130 and text.count("верно.") == 2 and "Заметного тренда нет" in text
    slope = float(text.split("дополнительный CX: ")[1].split(" ")[0])
    assert math.isclose(slope, .015, abs_tol=.001)  # lam/2 на один CX
    assert "НЕВЕРНО" in "\n".join(e.analyse(fake(.03, swap=True))[1])
    assert "заметно менялась" in "\n".join(e.analyse(fake(.03, drift=.002))[1])
