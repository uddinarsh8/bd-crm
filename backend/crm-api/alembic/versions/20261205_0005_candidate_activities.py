"""Store structured interactions against candidate profiles."""
from alembic import op
import sqlalchemy as sa


revision = "20261205_0005"
down_revision = "20261205_0004"
branch_labels = None
depends_on = None


def upgrade():
    if sa.inspect(op.get_bind()).has_table("candidate_activities"):
        return
    op.create_table(
        "candidate_activities",
        sa.Column("id", sa.Uuid(), primary_key=True, nullable=False),
        sa.Column("candidate_id", sa.Uuid(), sa.ForeignKey("candidates.id", ondelete="CASCADE"), nullable=False),
        sa.Column("application_id", sa.Uuid(), sa.ForeignKey("requirement_candidates.id", ondelete="SET NULL"), nullable=True),
        sa.Column("type", sa.String(length=40), nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("duration_minutes", sa.Integer(), nullable=True),
        sa.Column("status", sa.String(length=24), nullable=False, server_default="Completed"),
        sa.Column("summary", sa.String(length=500), nullable=False),
        sa.Column("next_action", sa.Text(), nullable=True),
        sa.Column("next_action_due_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("assigned_to_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("logged_by_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
    )
    for name, column in (("candidate_id", "candidate_id"), ("application_id", "application_id"), ("occurred_at", "occurred_at"), ("assigned_to_id", "assigned_to_id"), ("logged_by_id", "logged_by_id")):
        op.create_index(f"ix_candidate_activities_{name}", "candidate_activities", [column])


def downgrade():
    if sa.inspect(op.get_bind()).has_table("candidate_activities"):
        op.drop_table("candidate_activities")
