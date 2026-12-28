"""E2: поправка запуска, сделанного до исправления агента (перестановка кубитов).

До коммита «spinq-agent: учитывать перестановку кубитов из measure» агент отдавал вероятности
по физическим кубитам, а транспилятор иногда переставлял кубиты и записывал это только в measure.
Скрипт берёт перестановку из transpiled_qasm каждой задачи (база платформы) и переводит counts
в порядок классических битов. Пишет e2_<name>_remapped.jsonl: counts — после поправки,
counts_device — как отдал агент, measure_map — {классический бит: физический кубит}.

    backend/.venv/bin/python experiments/e2_remap.py --name spinq_1 --db backend/qplatform.db
    backend/.venv/bin/python experiments/e2_spinq.py report --name spinq_1_remapped
"""

import argparse
import json
import re
import sqlite3
from pathlib import Path

RESULTS = Path(__file__).resolve().parent / "results"


def remap(counts: dict, mapping: dict[int, int]) -> dict:
    out: dict[str, int] = {}
    for key, value in counts.items():
        n = len(key)
        new = "".join(key[n - 1 - mapping.get(j, j)] for j in reversed(range(n)))
        out[new] = out.get(new, 0) + value
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--name", required=True)
    ap.add_argument("--db", required=True, help="SQLite платформы, где лежат задачи этого запуска")
    a = ap.parse_args()
    db = sqlite3.connect(f"file:{a.db}?mode=ro", uri=True)
    lines, moved = [], 0
    for raw in (RESULTS / f"e2_{a.name}.jsonl").read_text(encoding="utf-8").splitlines():
        r = json.loads(raw)
        if r.get("counts"):
            row = db.execute("select transpiled_qasm from jobs where id = ?", (r["job"],)).fetchone()
            if row is None:
                raise SystemExit(f"задачи {r['job']} нет в базе {a.db}")
            mapping = {int(c): int(q) for c, q in re.findall(r"c\[(\d+)\] = measure \$(\d+);", row[0])}
            if len(mapping) != len(next(iter(r["counts"]))):
                raise SystemExit(f"задача {r['job']}: не удалось прочитать measure")
            r["counts_device"], r["counts"] = r["counts"], remap(r["counts"], mapping)
            r["measure_map"] = {str(c): q for c, q in sorted(mapping.items())}
            moved += any(c != q for c, q in mapping.items())
        lines.append(json.dumps(r, ensure_ascii=False))
    (RESULTS / f"e2_{a.name}_remapped.jsonl").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"запусков {len(lines)}, с перестановкой кубитов {moved}")


if __name__ == "__main__":
    main()
