"""API-ключи (для Python SDK), ноутбуки и публичные ссылки на схемы."""

from __future__ import annotations

import secrets

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_user, get_owned, no_api_key
from ..errors import http_error
from ..security import key_hash
from ..models import ApiKey, Circuit, Job, JobStatus, Notebook, Role, User, utcnow

router = APIRouter(tags=["extras"])
MAX_KEYS = 10
MAX_NOTEBOOKS = 50


# ---------- API-ключи ----------

def _k(k: ApiKey) -> dict:
    return {"id": k.id, "name": k.name, "prefix": k.prefix, "created_at": k.created_at, "last_used_at": k.last_used_at}


@router.get("/api/keys")
def list_keys(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return [_k(k) for k in db.scalars(select(ApiKey).where(ApiKey.user_id == user.id, ApiKey.revoked_at.is_(None)).order_by(ApiKey.created_at.desc()))]


@router.post("/api/keys", status_code=201)
def create_key(body: dict, user: User = Depends(current_user), _k_: None = Depends(no_api_key), db: Session = Depends(get_db)):
    if user.role == Role.guest:
        raise http_error(status.HTTP_403_FORBIDDEN, "FORBIDDEN", "Недостаточно прав")
    active = db.scalars(select(ApiKey.id).where(ApiKey.user_id == user.id, ApiKey.revoked_at.is_(None))).all()
    if len(active) >= MAX_KEYS:
        raise http_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "KEY_LIMIT", f"Не больше {MAX_KEYS} ключей.", limit=MAX_KEYS)
    raw = "qp_" + secrets.token_urlsafe(30)
    k = ApiKey(user_id=user.id, name=str(body.get("name") or "SDK")[:100], prefix=raw[:10], key_hash=key_hash(raw))
    db.add(k)
    db.commit()
    return {**_k(k), "key": raw}  # сам ключ показывается только сейчас


@router.delete("/api/keys/{key_id}", status_code=204)
def revoke_key(key_id: int, user: User = Depends(current_user), _k_: None = Depends(no_api_key), db: Session = Depends(get_db)):
    k = db.get(ApiKey, key_id)
    if k is None or k.user_id != user.id:
        raise http_error(status.HTTP_404_NOT_FOUND, "KEY_NOT_FOUND", "Ключ не найден")
    k.revoked_at = utcnow()
    db.commit()


# ---------- ноутбуки ----------

class NotebookIn(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    cells: list[dict] = Field(default_factory=list, max_length=500)


def _nb(n: Notebook, cells: bool = False) -> dict:
    d = {"id": n.id, "name": n.name, "n_cells": len(n.cells or []), "created_at": n.created_at, "updated_at": n.updated_at}
    if cells:
        d["cells"] = n.cells
    return d


def _own_nb(db: Session, user: User, nb_id: int) -> Notebook:
    n = db.get(Notebook, nb_id)
    if n is None or n.owner_id != user.id:
        raise http_error(status.HTTP_404_NOT_FOUND, "NOTEBOOK_NOT_FOUND", "Ноутбук не найден")
    return n


def _clean(cells: list[dict]) -> list[dict]:
    out = []
    for c in cells:
        kind = c.get("type") if c.get("type") in ("code", "markdown") else "code"
        src = str(c.get("source") or "")[:100_000]
        out.append({"id": str(c.get("id") or secrets.token_hex(4))[:32], "type": kind, "source": src,
                    "output": str(c.get("output") or "")[:50_000] if kind == "code" else ""})
    return out


@router.get("/api/notebooks")
def list_notebooks(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return [_nb(n) for n in db.scalars(select(Notebook).where(Notebook.owner_id == user.id).order_by(Notebook.updated_at.desc()))]


@router.post("/api/notebooks", status_code=201)
def create_notebook(body: NotebookIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if len(db.scalars(select(Notebook.id).where(Notebook.owner_id == user.id)).all()) >= MAX_NOTEBOOKS:
        raise http_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "NOTEBOOK_LIMIT", f"Не больше {MAX_NOTEBOOKS} ноутбуков.", limit=MAX_NOTEBOOKS)
    n = Notebook(owner_id=user.id, name=body.name.strip(), cells=_clean(body.cells))
    db.add(n)
    db.commit()
    return _nb(n, True)


@router.get("/api/notebooks/{nb_id}")
def get_notebook(nb_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _nb(_own_nb(db, user, nb_id), True)


@router.put("/api/notebooks/{nb_id}")
def save_notebook(nb_id: int, body: NotebookIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    n = _own_nb(db, user, nb_id)
    n.name, n.cells, n.updated_at = body.name.strip(), _clean(body.cells), utcnow()
    db.commit()
    return _nb(n, True)


@router.delete("/api/notebooks/{nb_id}", status_code=204)
def delete_notebook(nb_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    db.delete(_own_nb(db, user, nb_id))
    db.commit()


# ---------- публичная ссылка на схему ----------

@router.post("/api/circuits/{circuit_id}/share")
def share(circuit_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = get_owned(db, Circuit, circuit_id, user, "CIRCUIT_NOT_FOUND", "Схема не найдена")
    if not c.share_token:
        c.share_token = secrets.token_urlsafe(16)[:22]
        db.commit()
    return {"token": c.share_token}


@router.delete("/api/circuits/{circuit_id}/share", status_code=204)
def unshare(circuit_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = get_owned(db, Circuit, circuit_id, user, "CIRCUIT_NOT_FOUND", "Схема не найдена")
    c.share_token = None
    db.commit()


@router.get("/api/share/{token}")
def shared(token: str, db: Session = Depends(get_db)):
    """Без входа: схема и результат её последнего успешного запуска (без почты автора)."""
    c = db.scalar(select(Circuit).where(Circuit.share_token == token)) if len(token) >= 16 else None
    if c is None:
        raise http_error(status.HTTP_404_NOT_FOUND, "SHARE_NOT_FOUND", "Ссылка недействительна")
    job = db.scalar(select(Job).where(Job.circuit_id == c.id, Job.user_id == c.owner_id, Job.status == JobStatus.completed, Job.job_type != "digital_twin")
                    .order_by(Job.finished_at.desc()).limit(1))
    owner = db.get(User, c.owner_id)
    return {"name": c.name, "ir": c.ir_json, "n_qubits": c.n_qubits, "depth": c.depth, "updated_at": c.updated_at,
            "author": (owner.full_name or "").strip() or None,
            "result": {"backend_id": job.backend_id, "shots": job.shots, "counts": job.result.counts if job.result else None,
                       "finished_at": job.finished_at} if job else None}
