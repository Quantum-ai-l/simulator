"""Помощник для новичков: объясняет термины, интерфейс, схему и результат пользователя.

Ответ отдаётся потоком NDJSON — по строке JSON на событие:
  {"type": "meta", "provider": "claude"|"ollama"|"offline", "fallback": bool}
  {"type": "text", "text": "..."}            — кусок ответа (их много)
  {"type": "error", "code": "...", "message": "..."}
  {"type": "done"}
"""

import json
import logging
from collections.abc import AsyncIterator
from datetime import timedelta

from fastapi import APIRouter, Depends, status
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..assistant.prompt import context_block, describe_circuit, describe_job, system_prompt
from ..assistant.providers import OfflineProvider, ProviderRefused, ProviderUnavailable, Turn, get_provider
from ..config import get_settings
from ..db import SessionLocal, get_db
from ..deps import current_user
from ..errors import http_error
from ..ir import IRError, parse_ir
from ..models import AssistantLog, Job, User, utcnow
from ..schemas import ChatIn
from ..services.quotas import ensure_quota

router = APIRouter(prefix="/api/assistant", tags=["assistant"])
log = logging.getLogger(__name__)


def _line(**event) -> bytes:
    return (json.dumps(event, ensure_ascii=False) + "\n").encode()


def build_turn(db: Session, user: User, body: ChatIn) -> Turn:
    lang = body.lang
    circuit_text = None
    if body.context.ir is not None:
        try:
            circuit_text = describe_circuit(parse_ir(body.context.ir), lang)
        except IRError:
            circuit_text = None
    job_text = None
    if body.context.job_id:
        job = db.get(Job, body.context.job_id)
        if job is not None and job.user_id == user.id:  # чужие задачи в контекст не попадают
            twin_counts = None
            if twin_id := job.params_json.get("twin_job_id"):
                twin = db.get(Job, twin_id)
                twin_counts = twin.result.counts if twin is not None and twin.result is not None else None
            job_text = describe_job(job, lang, twin_counts)

    history = [m.model_dump() for m in body.messages][-get_settings().assistant_max_history:]
    while history and history[0]["role"] != "user":  # история для модели должна начинаться с вопроса
        history.pop(0)
    if not history or history[-1]["role"] != "user":
        raise http_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "ASSISTANT_NO_QUESTION", "Нет вопроса.")
    question = history[-1]["content"]
    # Контекст (схема, результат) — только в последнем вопросе, после кэшируемого системного промпта.
    history[-1] = {"role": "user", "content": context_block(lang, body.context.page, circuit_text, job_text) + "\n\n" + question}
    return Turn(messages=history, question=question, lang=lang, circuit_text=circuit_text, job_text=job_text,
                system=system_prompt())


@router.post("/chat")
def chat(body: ChatIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    quota = ensure_quota(db, user)
    since = utcnow() - timedelta(days=1)
    used = db.scalar(
        select(func.count()).select_from(AssistantLog).where(AssistantLog.user_id == user.id, AssistantLog.created_at >= since)
    ) or 0
    if used >= quota.assistant_messages_per_day:
        raise http_error(
            status.HTTP_429_TOO_MANY_REQUESTS, "ASSISTANT_QUOTA",
            f"Исчерпан лимит сообщений помощнику на сутки ({quota.assistant_messages_per_day}).",
            max=quota.assistant_messages_per_day,
        )
    turn = build_turn(db, user, body)
    db.commit()
    provider = get_provider()
    user_id = user.id

    async def events() -> AsyncIterator[bytes]:
        used_provider, fallback, answer_chars = provider.name, False, 0
        yield _line(type="meta", provider=provider.name, fallback=False)
        try:
            async for chunk in provider.stream(turn):
                answer_chars += len(chunk)
                yield _line(type="text", text=chunk)
        except ProviderUnavailable as exc:
            log.warning("assistant provider unavailable: %s", exc)
            if answer_chars:  # модель оборвалась посреди ответа — честно сообщаем
                yield _line(type="error", code="ASSISTANT_INTERRUPTED", message="Ответ прервался.")
            else:  # модель недоступна — отвечаем из справочника
                used_provider, fallback = "offline", True
                yield _line(type="meta", provider="offline", fallback=True)
                answer = OfflineProvider().answer(turn)
                answer_chars = len(answer)
                yield _line(type="text", text=answer)
        except ProviderRefused:
            yield _line(type="error", code="ASSISTANT_REFUSED", message="Помощник не может ответить на этот вопрос.")
        except Exception:  # noqa: BLE001 — любой сбой должен закончиться понятным событием, а не обрывом потока
            log.exception("assistant failed")
            yield _line(type="error", code="ASSISTANT_FAILED", message="Не удалось получить ответ.")
        yield _line(type="done")
        with SessionLocal() as s:
            s.add(AssistantLog(user_id=user_id, provider=used_provider, fallback=fallback,
                               question_chars=len(turn.question), answer_chars=answer_chars))
            s.commit()

    return StreamingResponse(events(), media_type="application/x-ndjson", headers={"Cache-Control": "no-store"})
