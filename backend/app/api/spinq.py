"""Логин и пароль пользователя к приборам SpinQ — один на все приборы."""

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_user, no_api_key
from ..models import SpinqCredential, User
from ..services.spinq_creds import get_cred, save_cred

router = APIRouter(prefix="/api/spinq", tags=["spinq"])


class CredIn(BaseModel):
    login: str = Field(min_length=1, max_length=255)
    password: str = Field(min_length=1, max_length=255)


def _out(c: SpinqCredential | None):
    if c is None:
        return None
    return {"login": c.login, "updated_at": c.updated_at, "last_used_at": c.last_used_at,
            "activated": c.activated_at is not None}


@router.get("/credential")
def my_credential(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _out(get_cred(db, user.id))


@router.put("/credential")
def put_credential(body: CredIn, user: User = Depends(current_user), _k_: None = Depends(no_api_key), db: Session = Depends(get_db)):
    return _out(save_cred(db, user.id, body.login.strip(), body.password))


@router.delete("/credential", status_code=204)
def delete_credential(user: User = Depends(current_user), _k_: None = Depends(no_api_key), db: Session = Depends(get_db)):
    c = get_cred(db, user.id)
    if c is not None:
        db.delete(c)
        db.commit()
