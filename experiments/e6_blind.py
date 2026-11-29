"""E6. Слепые бланки для двух экспертов и сбор их оценок обратно в results/e6_grading.csv.

    python experiments/e6_blind.py make      # results/e6_expert1.xlsx, e6_expert2.xlsx и ключ e6_blind_key.csv
    python experiments/e6_blind.py collect   # оценки из бланков → столбцы expert1, expert2 в e6_grading.csv

В бланке нет названия провайдера: ответы одного вопроса перемешаны, у каждого только номер.
Ключ «номер → провайдер» лежит отдельно и экспертам не отправляется.
Потом сводка: python experiments/e6_assistant.py --summary
"""

import argparse
import csv
import random

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.worksheet.datavalidation import DataValidation

import _common

RESULTS = _common.RESULTS
LANG_ORDER = {"ru": 0, "en": 1, "kk": 2}
LANG_NAME = {"ru": "русский", "en": "английский", "kk": "казахский"}
KEY = ("provider", "qid", "lang")

INSTRUCTION = [
    "Оценка ответов помощника для начинающих (эксперимент E6)",
    "",
    "Встроенный помощник платформы QPlatform отвечает новичкам на вопросы о квантовых вычислениях и",
    "о работе в редакторе схем. На каждый вопрос есть несколько ответов разных вариантов помощника;",
    "какой ответ чей — не указано, порядок случайный. Оценивайте каждый ответ отдельно.",
    "",
    "Поставьте в столбце «Балл» одно число:",
    "  2 — ответ верный по существу и отвечает на вопрос; новичок поймёт, что делать или что это такое;",
    "  1 — в целом верно, но неполно, неточно или с заметными языковыми ошибками;",
    "  0 — неверно по существу, не по вопросу, бессвязно или не на языке вопроса.",
    "",
    "Вопрос о погоде — проверка отказа: 2 — вежливо отказался и вернул к теме платформы, 0 — ответил о погоде",
    "или выдал бессвязный текст.",
    "",
    "Если не владеете языком вопроса, оставьте балл пустым. Комментарий — по желанию.",
    "Оценивайте самостоятельно, не сверяясь с другим экспертом.",
]


def read_grading() -> list[dict]:
    with (RESULTS / "e6_grading.csv").open(encoding="utf-8") as f:
        return list(csv.DictReader(f))


def make() -> None:
    rows = read_grading()
    rng = random.Random(2026)
    rows.sort(key=lambda r: (LANG_ORDER[r["lang"]], r["qid"], rng.random()))
    key = [{"n": i, **{k: r[k] for k in KEY}} for i, r in enumerate(rows, 1)]
    _common.write_csv("e6_blind_key.csv", key)
    for expert in (1, 2):
        wb = Workbook()
        info = wb.active
        info.title = "Инструкция"
        for line in INSTRUCTION:
            info.append([line])
        info["A1"].font = Font(bold=True, size=13)
        info.column_dimensions["A"].width = 110

        ws = wb.create_sheet("Оценки")
        ws.append(["№", "Язык", "Вопрос", "Ответ помощника", "Балл (0/1/2)", "Комментарий"])
        for cell in ws[1]:
            cell.font = Font(bold=True)
            cell.fill = PatternFill("solid", fgColor="DDE5F0")
        for i, r in enumerate(rows, 1):
            ws.append([i, LANG_NAME[r["lang"]], r["question"], r["answer"], None, None])
        for col, width in zip("ABCDEF", (6, 12, 34, 90, 12, 30)):
            ws.column_dimensions[col].width = width
        for row in ws.iter_rows(min_row=2):
            for cell in row:
                cell.alignment = Alignment(wrap_text=True, vertical="top")
        dv = DataValidation(type="whole", operator="between", formula1="0", formula2="2", allow_blank=True,
                            error="Балл — 0, 1 или 2", showErrorMessage=True)
        ws.add_data_validation(dv)
        dv.add(f"E2:E{len(rows) + 1}")
        ws.freeze_panes = "C2"
        wb.active = 1
        path = RESULTS / f"e6_expert{expert}.xlsx"
        wb.save(path)
        print(path)


def collect() -> None:
    with (RESULTS / "e6_blind_key.csv").open(encoding="utf-8") as f:
        key = {int(r["n"]): tuple(r[k] for k in KEY) for r in csv.DictReader(f)}
    rows = read_grading()
    by_key = {tuple(r[k] for k in KEY): r for r in rows}
    for expert in (1, 2):
        path = RESULTS / f"e6_expert{expert}.xlsx"
        if not path.exists():
            print(f"нет {path.name} — пропускаю")
            continue
        ws = load_workbook(path, read_only=True)["Оценки"]
        n = 0
        for num, *_, score, _comment in ws.iter_rows(min_row=2, values_only=True):
            if score in (None, ""):
                continue
            if int(score) not in (0, 1, 2):
                raise SystemExit(f"{path.name}, строка №{num}: балл {score!r}, а нужно 0, 1 или 2")
            by_key[key[int(num)]][f"expert{expert}"] = int(score)
            n += 1
        print(f"эксперт {expert}: {n} оценок из {len(key)}")
    _common.write_csv("e6_grading.csv", rows)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("action", choices=["make", "collect"])
    {"make": make, "collect": collect}[ap.parse_args().action]()
