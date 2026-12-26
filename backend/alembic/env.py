"""Миграции применяются отдельным шагом деплоя (`alembic upgrade head`),
а не при старте приложения (ТЗ §4.7 п.5). URL базы берётся из QP_DATABASE_URL."""

from logging.config import fileConfig

from alembic import context
from sqlalchemy import engine_from_config, pool

from app import models  # noqa: F401 — регистрирует таблицы в Base.metadata
from app.config import get_settings
from app.db import Base, UTCDateTime


def render_item(type_, obj, autogen_context):
    """UTCDateTime — обёртка Python-уровня; в БД это обычный DateTime с часовым поясом."""
    if type_ == "type" and isinstance(obj, UTCDateTime):
        return "sa.DateTime(timezone=True)"
    return False

config = context.config
config.set_main_option("sqlalchemy.url", get_settings().database_url)

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata

# Раздел «Данные и модели» убран из платформы, но таблицы с данными пользователей в базе остались.
KEPT_TABLES = {"datasets", "ml_experiments"}


def include_name(name, type_, parent_names):
    return not (type_ == "table" and name in KEPT_TABLES)


def run_migrations_offline() -> None:
    context.configure(
        url=config.get_main_option("sqlalchemy.url"),
        target_metadata=target_metadata, include_name=include_name,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        render_as_batch=True,
        render_item=render_item,
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    connectable = engine_from_config(config.get_section(config.config_ini_section, {}), prefix="sqlalchemy.", poolclass=pool.NullPool)
    with connectable.connect() as connection:
        # render_as_batch — чтобы ALTER-миграции работали и на SQLite (dev).
        context.configure(
            connection=connection, target_metadata=target_metadata, include_name=include_name, render_as_batch=True, render_item=render_item
        )
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
