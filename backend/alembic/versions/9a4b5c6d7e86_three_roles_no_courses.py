"""Три роли (guest, researcher, admin), без курсов

Студенты становятся гостями с квотами гостя, преподаватели — исследователями (квоты у них и были исследовательские).
Курсы и задания убраны из платформы вместе с таблицами.
"""
from typing import Sequence, Union

from alembic import op

revision: str = "9a4b5c6d7e86"
down_revision: Union[str, Sequence[str], None] = "8f2a3b4c5d75"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

GUEST = ("max_qubits=8, max_shots_per_job=1024, max_jobs_per_day=20, max_circuit_depth=200, gpu_seconds_per_day=0, "
         "remote_shots_per_month=0, max_job_runtime_sec=60, max_concurrent_jobs=1, assistant_messages_per_day=20")


def upgrade() -> None:
    op.execute(f"UPDATE quotas SET {GUEST} WHERE user_id IN (SELECT id FROM users WHERE role = 'student')")
    op.execute("UPDATE users SET role = 'guest' WHERE role = 'student'")
    op.execute("UPDATE users SET role = 'researcher' WHERE role = 'instructor'")
    with op.batch_alter_table("reservations") as b:
        b.drop_column("course_id")
    for table in ("submissions", "assignments", "course_members", "courses"):
        op.drop_table(table)


def downgrade() -> None:
    raise NotImplementedError("Прежние роли и курсы не восстановить: верните резервную копию базы")
