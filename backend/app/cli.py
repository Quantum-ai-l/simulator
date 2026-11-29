"""Служебные команды.

  python -m app.cli create-user --email admin@example.com --password ... --role admin
"""

import argparse
import getpass
import sys

from sqlalchemy import select

from .db import SessionLocal
from .models import Role, User
from .security import hash_password
from .services.quotas import ROLE_DEFAULTS, ensure_quota


def create_user(email: str, password: str, role: str, full_name: str) -> None:
    with SessionLocal() as db:
        email = email.lower()
        user = db.scalar(select(User).where(User.email == email))
        if user is None:
            user = User(email=email, password_hash=hash_password(password), full_name=full_name, role=Role(role))
            db.add(user)
            db.flush()
            action = "создан"
        else:
            user.password_hash, user.role, user.is_active = hash_password(password), Role(role), True
            action = "обновлён"
        q = ensure_quota(db, user)
        for f, v in ROLE_DEFAULTS[user.role].items():
            setattr(q, f, v)
        db.commit()
        print(f"Пользователь {email} {action}, роль {role}")


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="python -m app.cli")
    sub = parser.add_subparsers(dest="cmd", required=True)
    cu = sub.add_parser("create-user", help="создать или обновить пользователя")
    cu.add_argument("--email", required=True)
    cu.add_argument("--password", help="если не указан — будет запрошен")
    cu.add_argument("--role", default="student", choices=[r.value for r in Role])
    cu.add_argument("--name", default="")
    args = parser.parse_args(argv)

    if args.cmd == "create-user":
        password = args.password or getpass.getpass("Пароль: ")
        if len(password) < 8:
            sys.exit("Пароль должен быть не короче 8 символов")
        create_user(args.email, password, args.role, args.name)


if __name__ == "__main__":
    main()
