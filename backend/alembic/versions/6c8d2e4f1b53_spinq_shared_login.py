"""spinq: один логин на все приборы + подтверждение админом

Revision ID: 6c8d2e4f1b53
Revises: 5b7e3f1a9c42
Create Date: 2026-12-03 14:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = '6c8d2e4f1b53'
down_revision: Union[str, Sequence[str], None] = '5b7e3f1a9c42'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table('spinq_credentials') as b:
        b.add_column(sa.Column('activated_at', sa.DateTime(timezone=True), nullable=True))
    conn = op.get_bind()
    # Оставляем у каждого пользователя один логин — самый свежий.
    rows = conn.execute(sa.text(
        "SELECT id, user_id FROM spinq_credentials ORDER BY user_id, updated_at DESC, id DESC")).all()
    seen: set[int] = set()
    for cid, uid in rows:
        if uid in seen:
            conn.execute(sa.text("DELETE FROM spinq_credentials WHERE id = :i"), {"i": cid})
        seen.add(uid)
    # Старые логины уже работали на приборах — считаем их подтверждёнными.
    conn.execute(sa.text("UPDATE spinq_credentials SET backend_id = 'spinq', activated_at = updated_at"))


def downgrade() -> None:
    with op.batch_alter_table('spinq_credentials') as b:
        b.drop_column('activated_at')
