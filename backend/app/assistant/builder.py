"""Помощник строит схему по описанию («собери Гровера на 3 кубита»).

Сначала — встроенные шаблоны известных алгоритмов (работают без модели, на трёх языках). Если шаблона нет, а модель
подключена (Claude или Ollama), она пишет OpenQASM 2.0; код проверяется импортом в IR платформы.
"""

from __future__ import annotations

import math
import re

from .providers import Turn

_N = re.compile(r"(\d{1,2})\s*(?:-?х\s*)?(?:кубит|qubit|кубиттік|кубитт|q\b)", re.I)
_BITS = re.compile(r"\b([01]{2,8})\b")


def _n(prompt: str, default: int, lo: int, hi: int) -> int:
    m = _N.search(prompt) or re.search(r"\b(\d{1,2})\b", prompt)
    n = int(m.group(1)) if m else default
    return max(lo, min(hi, n))


def _head(n: int) -> list[str]:
    return ["OPENQASM 2.0;", 'include "qelib1.inc";', f"qreg q[{n}];", f"creg c[{n}];"]


def _measure(n: int) -> list[str]:
    return [f"measure q[{i}] -> c[{i}];" for i in range(n)]


def bell(_: str):
    return _head(2) + ["h q[0];", "cx q[0],q[1];"] + _measure(2), "bell"


def ghz(p: str):
    n = _n(p, 3, 2, 10)
    return _head(n) + ["h q[0];"] + [f"cx q[{i}],q[{i + 1}];" for i in range(n - 1)] + _measure(n), "ghz"


def superposition(p: str):
    n = _n(p, 3, 1, 10)
    return _head(n) + [f"h q[{i}];" for i in range(n)] + _measure(n), "superposition"


def qft(p: str):
    n = _n(p, 3, 2, 8)
    lines = _head(n) + ["x q[0];"]  # вход |0…01⟩, чтобы результат не был тривиальным
    for j in range(n - 1, -1, -1):
        lines.append(f"h q[{j}];")
        for k in range(j - 1, -1, -1):
            lines.append(f"cu1(pi/{2 ** (j - k)}) q[{k}],q[{j}];")
    for i in range(n // 2):
        a, b = i, n - 1 - i  # swap через три CX: в qelib1.inc гейта swap нет
        lines += [f"cx q[{a}],q[{b}];", f"cx q[{b}],q[{a}];", f"cx q[{a}],q[{b}];"]
    return lines + _measure(n), "qft"


def grover(p: str):
    n = _n(p, 2, 2, 3)
    m = _BITS.search(p)
    target = m.group(1)[-n:].rjust(n, "1") if m else "1" * n
    lines = _head(n) + [f"h q[{i}];" for i in range(n)]
    iters = max(1, int(math.pi / 4 * math.sqrt(2**n)))  # ⌊π/4·√N⌋: 1 итерация для N=4, 2 — для N=8
    flips = [f"x q[{i}];" for i, b in enumerate(reversed(target)) if b == "0"]  # q[0] — младший бит
    for _ in range(iters):
        lines += flips + (["cz q[0],q[1];"] if n == 2 else ["h q[2];", "ccx q[0],q[1],q[2];", "h q[2];"]) + flips
        lines += [f"h q[{i}];" for i in range(n)] + [f"x q[{i}];" for i in range(n)]
        lines += ["cz q[0],q[1];"] if n == 2 else ["h q[2];", "ccx q[0],q[1],q[2];", "h q[2];"]
        lines += [f"x q[{i}];" for i in range(n)] + [f"h q[{i}];" for i in range(n)]
    return lines + _measure(n), "grover"


def teleport(_: str):
    return _head(3) + ["ry(1.1) q[0];", "h q[1];", "cx q[1],q[2];", "cx q[0],q[1];", "h q[0];",
                       "cx q[1],q[2];", "cz q[0],q[2];", "measure q[2] -> c[2];"], "teleport"


def bernstein(p: str):
    m = _BITS.search(p)
    s = m.group(1) if m else "101"
    n = len(s)
    lines = _head(n + 1)[:3] + [f"creg c[{n}];", f"x q[{n}];"] + [f"h q[{i}];" for i in range(n + 1)]
    lines += [f"cx q[{i}],q[{n}];" for i, b in enumerate(reversed(s)) if b == "1"]
    lines += [f"h q[{i}];" for i in range(n)] + [f"measure q[{i}] -> c[{i}];" for i in range(n)]
    return lines, "bernstein_vazirani"


def deutsch(p: str):
    n = _n(p, 3, 1, 6)
    lines = _head(n + 1)[:3] + [f"creg c[{n}];", f"x q[{n}];"] + [f"h q[{i}];" for i in range(n + 1)]
    lines += [f"cx q[{i}],q[{n}];" for i in range(n)]  # сбалансированная функция f(x) = x0 ⊕ x1 ⊕ …
    lines += [f"h q[{i}];" for i in range(n)] + [f"measure q[{i}] -> c[{i}];" for i in range(n)]
    return lines, "deutsch_jozsa"


TEMPLATES = [
    (re.compile(r"гровер|grover|гроувер", re.I), grover),
    (re.compile(r"телепорт|teleport", re.I), teleport),
    (re.compile(r"бернштейн|вазиран|bernstein|vazirani", re.I), bernstein),
    (re.compile(r"дойч|джож|deutsch|jozsa", re.I), deutsch),
    (re.compile(r"\bqft\b|фурье|fourier|кфп", re.I), qft),
    (re.compile(r"\bghz\b|гхз|грин", re.I), ghz),
    (re.compile(r"белл|bell|\bepr\b|запутан|entangl|шатасу", re.I), bell),
    (re.compile(r"суперпозиц|superposition|адамар|hadamard|равномерн|uniform", re.I), superposition),
]


def from_template(prompt: str) -> tuple[str, str] | None:
    for rx, fn in TEMPLATES:
        if rx.search(prompt):
            lines, name = fn(prompt)
            return "\n".join(lines) + "\n", name
    return None


SYSTEM = (
    "You write quantum circuits for a teaching platform. Reply with ONE OpenQASM 2.0 program and nothing else: "
    'start with OPENQASM 2.0; include "qelib1.inc"; one qreg q[n] (n ≤ 10) and one creg c[n]. '
    "Use only gates h x y z s sdg t tdg sx rx ry rz p u cx cy cz ch swap ccx cswap crx cry crz cp rzz rxx; "
    "angles as numbers or pi expressions. End with measurements into c. No comments, no prose, no markdown."
)


def llm_turn(prompt: str, lang: str) -> Turn:
    return Turn(messages=[{"role": "user", "content": prompt}], question=prompt, lang=lang,
                circuit_text=None, job_text=None, system=SYSTEM)


def extract_qasm(text: str) -> str | None:
    m = re.search(r"```(?:qasm|openqasm)?\s*(.*?)```", text, re.S | re.I)
    body = m.group(1) if m else text
    i = body.find("OPENQASM")
    return body[i:].strip() + "\n" if i >= 0 else None
