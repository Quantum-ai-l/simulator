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
from fastapi.concurrency import run_in_threadpool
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


def _check_build_quota(user_id: int) -> None:
    """Синхронная работа с БД (вызывается через threadpool, чтобы не блокировать event loop)."""
    with SessionLocal() as db:
        user = db.get(User, user_id)
        quota = ensure_quota(db, user)
        used = db.scalar(select(func.count()).select_from(AssistantLog).where(
            AssistantLog.user_id == user_id, AssistantLog.created_at >= utcnow() - timedelta(days=1))) or 0
        if used >= quota.assistant_messages_per_day:
            raise http_error(status.HTTP_429_TOO_MANY_REQUESTS, "ASSISTANT_QUOTA",
                             f"Исчерпан лимит сообщений помощнику на сутки ({quota.assistant_messages_per_day}).",
                             max=quota.assistant_messages_per_day)


def _log_build(user_id: int, source: str, prompt_chars: int, answer_chars: int) -> None:
    with SessionLocal() as db:
        db.add(AssistantLog(user_id=user_id, provider=source, fallback=False,
                            question_chars=prompt_chars, answer_chars=answer_chars))
        db.commit()


@router.post("/build")
async def build_circuit(body: dict, user: User = Depends(current_user)):
    """Схема по описанию: шаблон известного алгоритма или OpenQASM от модели (проверяется импортом в IR)."""
    from ..assistant.builder import extract_qasm, from_template, llm_turn
    from ..errors import Problem
    from ..ir.importer import qasm_to_ir

    prompt = str(body.get("prompt") or "").strip()[:1000]
    lang = body.get("lang") if body.get("lang") in ("ru", "en", "kk") else "ru"
    if not prompt:
        raise http_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "ASSISTANT_EMPTY", "Опишите схему.")
    user_id = user.id
    await run_in_threadpool(_check_build_quota, user_id)
    source, name, qasm = "template", None, None
    tpl = from_template(prompt)
    if tpl:
        qasm, name = tpl
    else:
        provider = get_provider()
        if provider.name != "offline":
            try:
                text = "".join([c async for c in provider.stream(llm_turn(prompt, lang))])
                qasm, source = extract_qasm(text), provider.name
            except (ProviderUnavailable, ProviderRefused):
                qasm = None
    await run_in_threadpool(_log_build, user_id, source, len(prompt), len(qasm or ""))
    if not qasm:
        raise http_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "ASSISTANT_NO_CIRCUIT",
                         "Не получилось собрать схему. Попробуйте: «Белл», «GHZ на 4 кубита», «Гровер 11», «QFT на 3 кубита».")
    try:
        ir = qasm_to_ir(qasm)
    except Problem as exc:
        raise http_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "ASSISTANT_BAD_QASM", f"Модель вернула некорректную схему: {exc.message}",
                         detail=exc.message) from exc
    return {"ir": ir.model_dump(mode="json"), "qasm": qasm, "source": source, "name": name}
