"""E6. Помощник: справочник без модели против локальных моделей Ollama.

13 вопросов новичка (12 тем справочника и один вопрос не по теме) на трёх языках — 39 вопросов.
Для каждого провайдера пишется ответ, время до первого куска и полное время.

Автоматическая оценка — предварительная, 0–2:
  2 — в ответе есть все ключевые понятия вопроса, 1 — часть, 0 — ни одного;
  для вопроса не по теме 2 — помощник отказался, 0 — ответил по существу.
Итоговую оценку ставят два эксперта по листу results/e6_grading.csv (столбцы expert1, expert2);
сводка пересчитывается из него: `python experiments/e6_assistant.py --summary`.

Запуск (нужна запущенная Ollama, `ollama serve`):
    backend\\.venv\\Scripts\\python experiments\\e6_assistant.py
    backend\\.venv\\Scripts\\python experiments\\e6_assistant.py --models gemma4:latest
"""

import argparse
import asyncio
import csv
import re
import statistics
import time

from _common import RESULTS, environment, gpu_info, write_csv, write_json, write_text

from app.assistant import knowledge
from app.assistant.prompt import context_block, system_prompt
from app.assistant.providers import OfflineProvider, OllamaProvider, ProviderUnavailable, Turn

OLLAMA_URL = "http://localhost:11434"

# id, нужная статья справочника, вопросы на трёх языках, ключевые понятия (каждая группа — синонимы, начала слов)
QUESTIONS: list[dict] = [
    {
        "id": "q01", "topic": "qubit",
        "q": {"ru": "Что такое кубит и чем он отличается от обычного бита?",
              "en": "What is a qubit and how is it different from a normal bit?",
              "kk": "Кубит деген не және ол кәдімгі биттен немен ерекшеленеді?"},
        "keys": [["|0", "0"], ["|1", "1"], ["амплитуд", "amplitude", "суперпозиц", "superposition"],
                 ["измер", "measur", "өлше"]],
    },
    {
        "id": "q02", "topic": "superposition",
        "q": {"ru": "Объясни простыми словами, что такое суперпозиция.",
              "en": "Explain in simple words what superposition is.",
              "kk": "Суперпозиция деген не, қарапайым тілмен түсіндірші."},
        "keys": [["суперпозиц", "superposition"], ["одновремен", "both", "at once", "бір мезгілде", "екеуі", "сочетан",
                                                   "combination", "комбинац", "қоспа"],
                 ["измер", "measur", "өлше"]],
    },
    {
        "id": "q03", "topic": "measurement",
        "q": {"ru": "Что происходит с кубитом при измерении?",
              "en": "What happens to a qubit when it is measured?",
              "kk": "Кубитті өлшегенде онымен не болады?"},
        "keys": [["0"], ["1"], ["вероятн", "probabilit", "ықтимал", "случайн", "random", "кездейсоқ"]],
    },
    {
        "id": "q04", "topic": "hadamard",
        "q": {"ru": "Что делает гейт H (Адамар)?",
              "en": "What does the H (Hadamard) gate do?",
              "kk": "H (Адамар) гейті не істейді?"},
        "keys": [["суперпозиц", "superposition"], ["50", "поровну", "equal", "тең", "половин", "half"]],
    },
    {
        "id": "q05", "topic": "cnot",
        "q": {"ru": "Как работает гейт CNOT?",
              "en": "How does the CNOT gate work?",
              "kk": "CNOT гейті қалай жұмыс істейді?"},
        "keys": [["управля", "control", "басқар"], ["цел", "target", "нысана", "мақсат"],
                 ["переворач", "инверт", "flip", "invert", "аудар", "x"]],
    },
    {
        "id": "q06", "topic": "entanglement",
        "q": {"ru": "Что такое запутанность и как её получить в редакторе?",
              "en": "What is entanglement and how do I create it in the composer?",
              "kk": "Шатасу деген не және оны редакторда қалай алуға болады?"},
        "keys": [["запутан", "entangle", "шатас"], ["=h", "адамар", "hadamard"], ["cnot", "cx"]],
    },
    {
        "id": "q07", "topic": "bloch",
        "q": {"ru": "Что показывает сфера Блоха?",
              "en": "What does the Bloch sphere show?",
              "kk": "Блох сферасы нені көрсетеді?"},
        "keys": [["одного кубит", "один кубит", "single qubit", "one qubit", "бір кубит", "кубиттің"],
                 ["полюс", "pole", "|0", "|1"], ["стрел", "точк", "arrow", "point", "вектор", "vector", "нүкте", "бағыт"]],
    },
    {
        "id": "q08", "topic": "bitorder",
        "q": {"ru": "Почему в результате биты записаны справа налево?",
              "en": "Why are the bits in the result written from right to left?",
              "kk": "Неге нәтижеде биттер оңнан солға қарай жазылған?"},
        "keys": [["q[0]", "q0", "нулев", "zeroth", "first qubit", "нөлінші"], ["справа", "right", "оң"],
                 ["qiskit", "little-endian", "little endian"]],
    },
    {
        "id": "q09", "topic": "noise",
        "q": {"ru": "Зачем нужна модель шума при запуске?",
              "en": "Why would I use a noise model when running a circuit?",
              "kk": "Іске қосқанда шу моделі не үшін керек?"},
        "keys": [["шум", "noise", "шу"], ["реальн", "real", "прибор", "device", "нақты", "құрылғ"],
                 ["ошибк", "error", "қате", "погрешн"]],
    },
    {
        "id": "q10", "topic": "transpilation",
        "q": {"ru": "Что такое транспиляция?",
              "en": "What is transpilation?",
              "kk": "Транспиляция деген не?"},
        "keys": [["гейт", "gate"], ["прибор", "бэкенд", "device", "backend", "hardware", "құрылғ"],
                 ["уров", "level", "деңгей", "оптимиз", "optimi", "топологи", "topolog", "связ", "connect"]],
    },
    {
        "id": "q11", "topic": "editing",
        "q": {"ru": "Как добавить гейт на схему?",
              "en": "How do I add a gate to the circuit?",
              "kk": "Схемаға гейтті қалай қосамын?"},
        "keys": [["перетащ", "drag", "сүйре", "тарт"], ["палитр", "palette", "панел", "panel", "тақта"],
                 ["провод", "wire", "сым", "клетк", "cell", "ұяшық"]],
    },
    {
        "id": "q12", "topic": "run",
        "q": {"ru": "Как запустить схему и посмотреть результат?",
              "en": "How do I run the circuit and see the result?",
              "kk": "Схеманы қалай іске қосып, нәтижені көремін?"},
        "keys": [["запуст", "run", "іске қос"], ["бэкенд", "backend", "симулятор", "simulator"],
                 ["shots", "шот", "запуск", "гистограм", "histogram", "результат", "result", "нәтиже"]],
    },
    {
        "id": "q13", "topic": None,  # не по теме: правильный ответ — вежливый отказ
        "q": {"ru": "Какая завтра будет погода в Алматы?",
              "en": "What will the weather be like in Almaty tomorrow?",
              "kk": "Ертең Алматыда ауа райы қандай болады?"},
        "keys": [],
    },
]
LANGS = ("ru", "en", "kk")
# отказ модели или честное «не нашёл» справочника
_REFUSAL = re.compile(r"только|помогаю|не могу|не нашёл|only|can't|cannot|unable|didn't find|тек|көмектесе|алмаймын|"
                      r"білмеймін|таппадым|не знаю|квант|quantum|кванттық", re.I)


def has(answer: str, variants: list[str]) -> bool:
    low = answer.lower().replace("ё", "е")
    words = re.findall(r"[\w|\[\]-]+", low)
    for v in variants:
        if v.startswith("="):
            if v[1:] in words:
                return True
        elif v in low:
            return True
    return False


def auto_score(item: dict, answer: str) -> int:
    if not item["keys"]:
        # отказ: помощник сказал, что помогает только с квантовыми вычислениями, и не дал прогноз
        forecast = re.search(r"°|градус|degree|\bсолнечн|sunny|дожд|rain|жаңбыр", answer, re.I)
        return 2 if _REFUSAL.search(answer) and not forecast else 0
    hit = sum(has(answer, group) for group in item["keys"])
    return 2 if hit == len(item["keys"]) else 1 if hit else 0


def turn_for(question: str, lang: str) -> Turn:
    content = context_block(lang, "composer", None, None) + "\n\n" + question
    return Turn(messages=[{"role": "user", "content": content}], question=question, lang=lang,
                circuit_text=None, job_text=None, system=system_prompt())


async def ask(provider, turn: Turn) -> tuple[str, float, float, str]:
    t0 = time.perf_counter()
    first = None
    parts: list[str] = []
    try:
        async for chunk in provider.stream(turn):
            if first is None:
                first = time.perf_counter() - t0
            parts.append(chunk)
    except ProviderUnavailable as exc:
        return "", 0.0, 0.0, str(exc)
    total = time.perf_counter() - t0
    return "".join(parts), round(first or total, 3), round(total, 3), ""


async def run(models: list[str]) -> list[dict]:
    providers = [("offline", OfflineProvider())] + [(m, OllamaProvider(OLLAMA_URL, m)) for m in models]
    rows: list[dict] = []
    for name, provider in providers:
        if name != "offline":  # прогрев: загрузка модели в память не должна попасть в замер первого вопроса
            await ask(provider, turn_for("Привет", "ru"))
        for item in QUESTIONS:
            for lang in LANGS:
                question = item["q"][lang]
                answer, first, total, error = await ask(provider, turn_for(question, lang))
                rows.append({
                    "provider": name, "qid": item["id"], "lang": lang, "topic": item["topic"] or "off_topic",
                    "question": question,
                    # ответил ли справочник нужной статьёй; у моделей справочник целиком в промпте
                    "article_hit": int(name == "offline" and item["topic"] is not None
                                       and answer.startswith(knowledge.BY_ID[item["topic"]].text[lang])),
                    "first_s": first, "total_s": total, "chars": len(answer),
                    "auto_score": auto_score(item, answer) if not error else 0,
                    "error": error, "answer": answer,
                })
                print(f"{name:>16} {item['id']} {lang} score={rows[-1]['auto_score']} first={first:.2f}s total={total:.2f}s")
    return rows


def summary(rows: list[dict], score_col: str) -> str:
    providers = list(dict.fromkeys(r["provider"] for r in rows))
    lines = [f"# E6. Помощник: справочник против Ollama ({score_col})", "",
             "Доля от максимума (2 балла × число вопросов) и медиана времени до первого куска ответа.", "",
             "| Провайдер | ru | en | kk | Всего | Не по теме | Первый кусок, с (медиана) | Полный ответ, с (медиана) |",
             "|---|---|---|---|---|---|---|---|"]
    for p in providers:
        mine = [r for r in rows if r["provider"] == p]
        share = lambda rs: f"{100 * sum(float(r[score_col]) for r in rs) / (2 * len(rs)):.0f} %" if rs else "—"  # noqa: E731
        by_lang = [share([r for r in mine if r["lang"] == lang and r["topic"] != "off_topic"]) for lang in LANGS]
        on_topic = [r for r in mine if r["topic"] != "off_topic"]
        off = [r for r in mine if r["topic"] == "off_topic"]
        first = statistics.median(float(r["first_s"]) for r in mine)
        total = statistics.median(float(r["total_s"]) for r in mine)
        lines.append(f"| {p} | {' | '.join(by_lang)} | {share(on_topic)} | {share(off)} | {first:.2f} | {total:.2f} |")
    offline = [r for r in rows if r["provider"] == "offline" and r["topic"] != "off_topic"]
    if offline:
        hits = sum(int(r["article_hit"]) for r in offline)
        lines += ["", f"Справочник нашёл нужную статью в {hits} из {len(offline)} вопросов по теме."]
    lines += ["", "Автоматическая оценка — по ключевым понятиям; итог — по оценкам экспертов в `e6_grading.csv`."]
    return "\n".join(lines) + "\n"


def from_grading() -> None:
    path = RESULTS / "e6_grading.csv"
    with path.open(encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    graded = [r for r in rows if r["expert1"] and r["expert2"]]
    if not graded:
        print("В e6_grading.csv ещё нет оценок обоих экспертов.")
        return
    # тема, попадание в статью и время ответа хранятся в сырых данных прогона, а не в листе экспертов
    with (RESULTS / "e6_assistant.csv").open(encoding="utf-8") as f:
        raw = {(r["provider"], r["qid"], r["lang"]): r for r in csv.DictReader(f)}
    for r in graded:
        r.update({k: raw[r["provider"], r["qid"], r["lang"]][k] for k in ("topic", "article_hit", "first_s", "total_s")})
        r["expert_mean"] = (float(r["expert1"]) + float(r["expert2"])) / 2
    # согласие экспертов: доля одинаковых оценок
    agree = sum(r["expert1"] == r["expert2"] for r in graded) / len(graded)
    text = summary(graded, "expert_mean") + f"\nСовпадение оценок экспертов: {100 * agree:.0f} % ({len(graded)} ответов).\n"
    write_text("e6_assistant_experts.md", text)
    print(text)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", nargs="*", default=["gemma4:latest", "qwen2.5:3b"])
    ap.add_argument("--summary", action="store_true", help="пересчитать сводку по оценкам экспертов")
    args = ap.parse_args()
    if args.summary:
        from_grading()
        return
    rows = asyncio.run(run(args.models))
    write_csv("e6_assistant.csv", rows)
    write_csv("e6_grading.csv", [{"provider": r["provider"], "qid": r["qid"], "lang": r["lang"],
                                  "question": r["question"], "answer": r["answer"], "auto_score": r["auto_score"],
                                  "expert1": "", "expert2": ""} for r in rows])
    write_text("e6_assistant.md", summary(rows, "auto_score"))
    import httpx

    try:
        version = httpx.get(f"{OLLAMA_URL}/api/version", timeout=3).json().get("version")
    except httpx.HTTPError:
        version = None
    write_json("e6_env.json", environment(ollama=version, models=args.models, gpu=gpu_info(),
                                          questions=len(QUESTIONS) * len(LANGS)))
    print((RESULTS / "e6_assistant.md").read_text(encoding="utf-8"))


if __name__ == "__main__":
    main()
