"""E4 на трёх ролях (гость, исследователь, админ), версия платформы с 24.12.2026.

Сценарии и замер взяты из e4_validation.py, изменены только роли и сценарии лимитов.
Результаты: experiments/results/e4_roles.csv, e4_roles.md, e4_roles_env.json.
"""

import e4_validation as e4
import _common

SKIP = {"R6", "R10", "R11"}  # сценарии с лимитами студента
CASES = [(i, d, {"student": "researcher"}.get(r, r), b, x) for i, d, r, b, x in e4.CASES if i not in SKIP] + [
    ("G1", "Гость: схема Белла на QazSim", "guest", {"ir": e4.bell(), "backend_id": "qazsim"}, None),
    ("G2", "Гость: прибор SpinQ", "guest", {"ir": e4.bell(), "backend_id": "spinq_1"}, "ROLE_FORBIDDEN"),
    ("G3", "Гость: 9 кубитов при квоте 8", "guest", {"ir": e4.ghz(9), "backend_id": "qazsim"}, "QUOTA_QUBITS"),
    ("G4", "Гость: 1025 запусков при лимите 1024", "guest", {"ir": e4.bell(), "backend_id": "qazsim", "shots": 1025}, "SHOTS_LIMIT"),
    ("G5", "Исследователь: 24 кубита на QazSim (предел симулятора)", "researcher", {"ir": e4.ghz(24), "backend_id": "qazsim"}, None),
    ("G6", "Исследователь: 100 000 запусков", "researcher", {"ir": e4.bell(), "backend_id": "qazsim", "shots": 100_000}, None),
    ("G7", "Исследователь: схема Белла на GPU", "researcher", {"ir": e4.bell(), "backend_id": "aer_sv_gpu"}, None),
]

CASES.append(CASES.pop(next(i for i, c in enumerate(CASES) if c[0] == "G1")))  # последним: 20 принятых задач исчерпывают суточную квоту гостя
cookies, login = {}, e4.login


def login_once(client, role: str) -> None:
    """Один вход на роль: частые входы платформа ограничивает."""
    if role not in cookies:
        login(client, role)
        cookies[role] = dict(client.cookies)
    client.cookies.update(cookies[role])


e4.login = login_once

if __name__ == "__main__":
    rows = [e4.run_case(c) for c in CASES]
    for r in rows:
        print(f"{r['id']:>4} {'OK ' if r['ok'] else 'FAIL'} {r['code']:<24} {r['http']} {r['median_ms']:>7} мс  {r['description']}")
    _common.write_csv("e4_roles.csv", rows)
    _common.write_json("e4_roles_env.json", _common.environment(repeats=e4.REPEATS, cpu_memory_gb=32, gpu_memory_gb=16, spinq_qubits=2, queue="disabled (validation only)"))
    _common.write_text("e4_roles.md", e4.summary(rows))
    print(f"Совпало: {sum(r['ok'] for r in rows)} из {len(rows)}")
