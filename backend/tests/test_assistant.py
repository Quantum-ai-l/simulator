import asyncio
import json

import httpx
import pytest

from app.assistant import knowledge
from app.assistant.prompt import describe_circuit, system_prompt
from app.assistant.providers import ClaudeProvider, OfflineProvider, OllamaProvider, ProviderUnavailable, Turn
from app.ir import parse_ir

from .conftest import bell_ir, wait_job


def events(resp) -> list[dict]:
    return [json.loads(line) for line in resp.text.splitlines() if line.strip()]


def turn(question: str, lang: str = "ru", circuit: str | None = None, job: str | None = None) -> Turn:
    return Turn(messages=[{"role": "user", "content": question}], question=question, lang=lang,
                circuit_text=circuit, job_text=job, system="system")


@pytest.mark.parametrize(
    "question, entry",
    [("Что такое кубит?", "qubit"), ("what is a qubit", "qubit"), ("Кубит деген не?", "qubit"),
     ("Зачем нужен гейт H?", "hadamard"), ("что такое запутанность", "entanglement"),
     ("как удалить гейт", "editing"), ("что значит seed в панели запуска", "run"),
     ("почему 01 а не 10", "bitorder"), ("сфера блоха", "bloch"), ("С чего начать?", "platform"),
     ("Что показывает панель «Свойства гейта»?", "properties"), ("Как читать вкладку «Результат»?", "results"),
     ("«Іске қосу» панелі не істейді?", "run"), ("Неден бастау керек?", "platform"),
     ("Что такое шум?", "noise"), ("what does the noise model do", "noise"), ("Шу деген не?", "noise"),
     ("почему прибор шумит", "device"), ("Зачем нужна модель шума при запуске?", "noise")],
)
def test_knowledge_search(question, entry):
    assert knowledge.search(question)[0].id == entry


FRONTEND_I18N = __import__("pathlib").Path(__file__).resolve().parents[2] / "frontend" / "src" / "i18n"
TOPIC_ENTRY = {"palette": "editing", "run": "run", "props": "properties", "params": "parameters", "results": "results",
               "backends": "backends"}


@pytest.mark.parametrize("lang", ["ru", "en", "kk"])
def test_ui_questions_reach_the_right_answer(lang):
    """Кнопки «?» и подсказки в интерфейсе задают вопросы, на которые справочник отвечает правильной статьёй."""
    ui = json.loads((FRONTEND_I18N / f"{lang}.json").read_text(encoding="utf-8"))["assistant"]
    for topic, entry in TOPIC_ENTRY.items():
        assert knowledge.search(ui["topics"][topic])[0].id == entry, (lang, topic)
    p = OfflineProvider()
    assert p.answer(turn(ui["chips"]["qubit"], lang)) .startswith(knowledge.BY_ID["qubit"].text[lang][:20])
    assert p.answer(turn(ui["chips"]["circuit"], lang, circuit="CIRCUIT", job="JOB")) == "CIRCUIT"
    assert p.answer(turn(ui["chips"]["result"], lang, circuit="CIRCUIT", job="JOB")) == "JOB"
    assert knowledge.search(ui["chips"]["start"])[0].id == "platform"
    # вопросы о панелях не путаются с «почему такой результат» даже при наличии задачи
    for topic in TOPIC_ENTRY:
        assert p.answer(turn(ui["topics"][topic], lang, job="JOB")) != "JOB", (lang, topic)


def test_every_entry_has_three_languages():
    for e in knowledge.ENTRIES:
        assert set(e.title) == set(e.text) == {"ru", "en", "kk"}, e.id
    assert all(set(h) == {"ru", "en", "kk"} for h in knowledge.GATE_HINTS.values())


def test_describe_bell_circuit_recognises_entanglement():
    text = describe_circuit(parse_ir(bell_ir()), "ru")
    assert "В схеме 2 кубита" in text
    assert "H на q[0]" in text and "CX на управление q[0] → цель q[1]" in text
    assert "состояние Белла" in text
    assert "Bell state" in describe_circuit(parse_ir(bell_ir()), "en")


def test_offline_answers():
    p = OfflineProvider()
    assert p.answer(turn("Что такое кубит?")).startswith("Кубит — квантовый аналог бита")
    assert p.answer(turn("What is a qubit?", "en")).startswith("A qubit is")
    assert p.answer(turn("Объясни мою схему", circuit="СХЕМА")) == "СХЕМА"
    assert "соберите схему" in p.answer(turn("Объясни мою схему"))
    assert p.answer(turn("Почему такой результат?", job="ЗАДАЧА")) == "ЗАДАЧА"
    # общий вопрос о результатах — статья, а не разбор задачи (нашёл эксперимент E6)
    for q, lang in [("Почему в результате биты записаны справа налево?", "ru"),
                    ("Why are the bits in the result written from right to left?", "en"),
                    ("Неге нәтижеде биттер оңнан солға қарай жазылған?", "kk")]:
        assert p.answer(turn(q, lang, job="ЗАДАЧА")).startswith(knowledge.BY_ID["bitorder"].text[lang][:20]), lang
    assert "не нашёл" in p.answer(turn("какая сегодня погода"))


def test_system_prompt_is_stable_and_contains_reference():
    assert system_prompt() is system_prompt()  # одинаковый для всех → кэшируется Claude
    assert "Что умеет платформа" in system_prompt() and "<context>" in system_prompt()


def test_claude_request_shape():
    params = ClaudeProvider("claude-opus-5-5", "medium").request_params(turn("hi"))
    assert params["model"] == "claude-opus-5-5"
    assert params["system"][0]["cache_control"] == {"type": "ephemeral"}
    assert params["fallbacks"] == "default" and params["betas"] == ["server-side-fallback-2026-07-01"]
    assert params["output_config"] == {"effort": "medium"}
    haiku = ClaudeProvider("claude-haiku-4-5", "medium").request_params(turn("hi"))
    assert "fallbacks" not in haiku and "output_config" not in haiku


class _FakeStream:
    def __init__(self, chunks, stop_reason="end_turn"):
        self.chunks, self.stop_reason = chunks, stop_reason

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    @property
    def text_stream(self):
        async def gen():
            for c in self.chunks:
                yield c
        return gen()

    async def get_final_message(self):
        return type("Msg", (), {"stop_reason": self.stop_reason})()


class _FakeClient:
    def __init__(self, stream):
        self.calls = []
        outer = self

        class Messages:
            def stream(self, **params):
                outer.calls.append(params)
                return stream

        self.messages = Messages()
        self.beta = type("Beta", (), {"messages": Messages()})()


async def _collect(agen):
    return [c async for c in agen]


def test_claude_provider_streams_text():
    client = _FakeClient(_FakeStream(["Кубит ", "— это…"]))
    out = asyncio.run(_collect(ClaudeProvider("claude-opus-5-5", "medium", client=client).stream(turn("q"))))
    assert out == ["Кубит ", "— это…"]
    assert client.calls[0]["fallbacks"] == "default"


def test_ollama_provider_streams_ndjson():
    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        assert body["messages"][0] == {"role": "system", "content": "system"} and body["stream"] is True
        assert body["think"] is False and body["options"]["num_ctx"] >= 8192  # см. комментарии в OllamaProvider
        lines = [{"message": {"content": "Привет"}, "done": False}, {"message": {"content": "!"}, "done": True}]
        return httpx.Response(200, text="\n".join(json.dumps(x) for x in lines))

    p = OllamaProvider("http://ollama", "gemma4", transport=httpx.MockTransport(handler))
    assert asyncio.run(_collect(p.stream(turn("q")))) == ["Привет", "!"]


def test_ollama_unreachable_raises_unavailable():
    def handler(request):
        raise httpx.ConnectError("refused")

    p = OllamaProvider("http://ollama", "gemma4", transport=httpx.MockTransport(handler))
    with pytest.raises(ProviderUnavailable):
        asyncio.run(_collect(p.stream(turn("q"))))


def test_chat_endpoint_offline(student):
    r = student.post("/api/assistant/chat", json={"messages": [{"role": "user", "content": "Что такое кубит?"}]})
    assert r.status_code == 200 and r.headers["content-type"].startswith("application/x-ndjson")
    ev = events(r)
    assert ev[0] == {"type": "meta", "provider": "offline", "fallback": False}
    assert "Кубит" in "".join(e["text"] for e in ev if e["type"] == "text")
    assert ev[-1] == {"type": "done"}


def test_chat_explains_my_circuit_and_job(student):
    job = wait_job(student, student.post("/api/jobs", json={"ir": bell_ir(), "backend_id": "aer_sv_cpu", "shots": 100}).json()["id"])
    body = {"messages": [{"role": "user", "content": "Explain my circuit"}], "lang": "en",
            "context": {"page": "composer", "ir": bell_ir(), "job_id": job["id"]}}
    answer = "".join(e.get("text", "") for e in events(student.post("/api/assistant/chat", json=body)))
    assert "Bell state" in answer
    body["messages"] = [{"role": "user", "content": "Why this result?"}]
    answer = "".join(e.get("text", "") for e in events(student.post("/api/assistant/chat", json=body)))
    assert "Latest job: backend aer_sv_cpu" in answer and "Most frequent outcomes" in answer


def test_context_goes_into_last_question_only(student, monkeypatch):
    seen = {}

    class Spy:
        name = "claude"

        async def stream(self, t):
            seen["turn"] = t
            yield "ok"

    monkeypatch.setattr("app.api.assistant.get_provider", lambda: Spy())
    body = {"messages": [{"role": "assistant", "content": "привет"}, {"role": "user", "content": "что такое H?"}],
            "context": {"ir": bell_ir(), "page": "composer"}}
    student.post("/api/assistant/chat", json=body)
    msgs = seen["turn"].messages
    assert msgs[0]["role"] == "user"  # история для модели начинается с вопроса
    assert msgs[-1]["content"].startswith("<context>") and msgs[-1]["content"].endswith("что такое H?")
    assert "current_circuit" in msgs[-1]["content"]


def test_unavailable_model_falls_back_to_reference(student, monkeypatch):
    class Down:
        name = "ollama"

        async def stream(self, t):
            raise ProviderUnavailable("ollama: ConnectError")
            yield  # pragma: no cover

    monkeypatch.setattr("app.api.assistant.get_provider", lambda: Down())
    ev = events(student.post("/api/assistant/chat", json={"messages": [{"role": "user", "content": "что такое кубит"}]}))
    assert ev[1] == {"type": "meta", "provider": "offline", "fallback": True}
    assert "Кубит" in ev[2]["text"]


def test_assistant_quota(admin, client):
    me = admin.get("/api/auth/me").json()
    admin.patch(f"/api/admin/users/{me['user']['id']}", json={"quota": {"assistant_messages_per_day": 1}})
    ok = admin.post("/api/assistant/chat", json={"messages": [{"role": "user", "content": "кубит"}]})
    assert ok.status_code == 200
    over = admin.post("/api/assistant/chat", json={"messages": [{"role": "user", "content": "кубит"}]})
    assert over.status_code == 429 and over.json()["detail"]["code"] == "ASSISTANT_QUOTA"


def test_foreign_job_not_leaked(student, admin, client):
    # задача администратора
    other = admin.post("/api/jobs", json={"ir": bell_ir(), "backend_id": "aer_sv_cpu", "shots": 10}).json()
    # студент (новая сессия в том же клиенте) спрашивает с чужим job_id
    from .conftest import _login

    _login(client, "student")
    body = {"messages": [{"role": "user", "content": "Почему такой результат?"}], "context": {"job_id": other["id"]}}
    answer = "".join(e.get("text", "") for e in events(client.post("/api/assistant/chat", json=body)))
    assert "aer_sv_cpu" not in answer
