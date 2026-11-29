"""Провайдеры ответов помощника: Claude API, локальная модель Ollama, справочник без модели.

Все три отдают ответ потоком (async-генератор кусков текста), чтобы интерфейс
показывал ответ по мере генерации. Если модель недоступна (нет ключа, Ollama не
запущена, сеть), провайдер бросает ProviderUnavailable, и API отвечает из справочника.
"""

import json
import re
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Protocol

import httpx

from ..config import get_settings
from . import knowledge
from .prompt import text


class ProviderUnavailable(Exception):
    """Модель недоступна — можно ответить из справочника."""


class ProviderRefused(Exception):
    """Модель отказалась отвечать на запрос (stop_reason == "refusal")."""


@dataclass
class Turn:
    """Запрос к помощнику: история (последнее сообщение — вопрос с блоком <context>)."""

    messages: list[dict]  # [{"role": "user"|"assistant", "content": str}]
    question: str  # последний вопрос без контекста — для поиска по справочнику
    lang: str
    circuit_text: str | None  # описание текущей схемы на языке пользователя
    job_text: str | None  # описание последней задачи на языке пользователя
    system: str


class Provider(Protocol):
    name: str

    def stream(self, turn: Turn) -> AsyncIterator[str]: ...


# ---------- Claude ----------

# Модели, которые принимают server-side fallbacks в форме "default".
_FALLBACK_MODELS = {"claude-opus-5-5", "claude-opus-5", "claude-fable-5-1", "claude-sonnet-5-5"}


class ClaudeProvider:
    name = "claude"

    def __init__(self, model: str, effort: str, client=None):
        self.model = model
        self.effort = effort
        self._client = client

    def _get_client(self):
        if self._client is None:
            import anthropic

            # Ключ берётся из окружения (ANTHROPIC_API_KEY); в коде его нет.
            self._client = anthropic.AsyncAnthropic()
        return self._client

    def request_params(self, turn: Turn) -> dict:
        params: dict = {
            "model": self.model,
            "max_tokens": 16000,
            # Системный промпт одинаков для всех — кэшируется, повторные запросы дешевле.
            "system": [{"type": "text", "text": turn.system, "cache_control": {"type": "ephemeral"}}],
            "messages": turn.messages,
        }
        if not self.model.startswith("claude-haiku"):
            params["output_config"] = {"effort": self.effort}
        if self.model in _FALLBACK_MODELS:
            # При отказе модели API сам повторяет запрос на рекомендованной запасной модели.
            params["betas"] = ["server-side-fallback-2026-07-01"]
            params["fallbacks"] = "default"
        return params

    async def stream(self, turn: Turn) -> AsyncIterator[str]:
        import anthropic

        try:
            client = self._get_client()
            params = self.request_params(turn)
            stream_ctx = (
                client.beta.messages.stream(**params) if "betas" in params else client.messages.stream(**params)
            )
            async with stream_ctx as stream:
                async for chunk in stream.text_stream:
                    yield chunk
                final = await stream.get_final_message()
        except (anthropic.AuthenticationError, anthropic.PermissionDeniedError, anthropic.NotFoundError) as exc:
            raise ProviderUnavailable(f"claude: {exc.__class__.__name__}") from exc
        except (anthropic.RateLimitError, anthropic.APIConnectionError) as exc:
            raise ProviderUnavailable(f"claude: {exc.__class__.__name__}") from exc
        except anthropic.APIStatusError as exc:
            raise ProviderUnavailable(f"claude: HTTP {exc.status_code}") from exc
        except anthropic.AnthropicError as exc:  # например, не задан ключ
            raise ProviderUnavailable(f"claude: {exc}") from exc
        if final.stop_reason == "refusal":
            raise ProviderRefused()
        if final.stop_reason == "max_tokens":
            yield " …"


# ---------- Ollama ----------


class OllamaProvider:
    name = "ollama"

    def __init__(self, url: str, model: str, num_ctx: int = 8192, transport: httpx.AsyncBaseTransport | None = None):
        self.url = url.rstrip("/")
        self.model = model
        self.num_ctx = num_ctx
        self.transport = transport

    async def stream(self, turn: Turn) -> AsyncIterator[str]:
        payload = {
            "model": self.model,
            "messages": [{"role": "system", "content": turn.system}, *turn.messages],
            "stream": True,
            # «Думающие» модели (gemma4, qwen3…) иначе пишут ответ в поле thinking, а content оставляют пустым.
            "think": False,
            # По умолчанию у Ollama контекст 4096 токенов, а один системный промпт со справочником — ~3,8 тыс.
            "options": {"temperature": 0.3, "num_ctx": self.num_ctx},
        }
        timeout = httpx.Timeout(180.0, connect=3.0)
        try:
            async with httpx.AsyncClient(timeout=timeout, transport=self.transport) as client:
                async with client.stream("POST", f"{self.url}/api/chat", json=payload) as resp:
                    if resp.status_code != 200:
                        body = (await resp.aread()).decode(errors="replace")[:200]
                        raise ProviderUnavailable(f"ollama: HTTP {resp.status_code} {body}")
                    async for line in resp.aiter_lines():
                        if not line.strip():
                            continue
                        data = json.loads(line)
                        if data.get("error"):
                            raise ProviderUnavailable(f"ollama: {data['error']}")
                        chunk = data.get("message", {}).get("content")
                        if chunk:
                            yield chunk
                        if data.get("done"):
                            if data.get("done_reason") == "length":
                                yield " …"
                            break
        except httpx.HTTPError as exc:
            raise ProviderUnavailable(f"ollama: {exc.__class__.__name__}") from exc


# ---------- Справочник без модели ----------

_EXPLAIN = re.compile(r"объясн|разбер|explain|түсінд|талда", re.I)
_CIRCUIT = re.compile(r"схем|circuit", re.I)
# Вопрос именно о своей задаче («почему такой результат?»): нужны и «почему», и упоминание результата/задачи.
# Иначе «Why do circuit parameters have roles?» ушёл бы в разбор задачи вместо статьи о параметрах.
_WHY = re.compile(r"почему|why|неге|отклон|reject|ошибк|failed|қате|қабылданба", re.I)
_ABOUT_RESULT = re.compile(
    r"результат|result|нәтиже|задач|job|тапсырма|выпал|гистограм|histogram|отклон|reject|ошибк|error|қате|қабылданба",
    re.I,
)
# «Почему» о свойствах любого результата, а не о своей задаче: «почему биты справа налево», «почему прибор шумит».
_GENERAL_WHY = {"bitorder", "noise", "device", "transpilation"}


class OfflineProvider:
    name = "offline"

    def answer(self, turn: Turn) -> str:
        q, lang = turn.question, turn.lang
        if _EXPLAIN.search(q) and _CIRCUIT.search(q):
            return turn.circuit_text or text(lang, "no_circuit")
        found = knowledge.search(q)
        if _WHY.search(q) and _ABOUT_RESULT.search(q) and not (found and found[0].id in _GENERAL_WHY):
            return turn.job_text or text(lang, "no_job")
        if not found:
            topics = ", ".join(knowledge.BY_ID[i].title[lang] for i in ("qubit", "gate", "entanglement", "run", "bloch"))
            return text(lang, "not_found", topics=topics)
        answer = found[0].text[lang]
        if len(found) > 1:
            answer += "\n\n" + text(lang, "see_also", topics=", ".join(e.title[lang] for e in found[1:]))
        return answer

    async def stream(self, turn: Turn) -> AsyncIterator[str]:
        yield self.answer(turn)


def get_provider() -> Provider:
    s = get_settings()
    if s.assistant_provider == "claude":
        return ClaudeProvider(s.assistant_claude_model, s.assistant_claude_effort)
    if s.assistant_provider == "ollama":
        return OllamaProvider(s.assistant_ollama_url, s.assistant_ollama_model, s.assistant_ollama_num_ctx)
    return OfflineProvider()
