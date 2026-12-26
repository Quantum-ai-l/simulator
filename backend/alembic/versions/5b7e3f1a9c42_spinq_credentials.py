"""spinq credentials (вторая авторизация для реального прибора)

Revision ID: 5b7e3f1a9c42
Revises: 4a1d2c9e7f30
Create Date: 2026-12-03 12:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = '5b7e3f1a9c42'
down_revision: Union[str, Sequence[str], None] = '4a1d2c9e7f30'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'spinq_credentials',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('user_id', sa.Integer(), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
        sa.Column('backend_id', sa.String(64), nullable=False),
        sa.Column('login', sa.String(255), nullable=False),
        sa.Column('password_enc', sa.Text(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('last_used_at', sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint('user_id', 'backend_id', name='uq_spinq_cred_user_backend'),
    )
    op.create_index('ix_spinq_credentials_user_id', 'spinq_credentials', ['user_id'])


def downgrade() -> None:
    op.drop_index('ix_spinq_credentials_user_id', 'spinq_credentials')
    op.drop_table('spinq_credentials')
