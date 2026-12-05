"""Add structured engagement, pipeline history, requirements, and candidates."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from app import models

revision = "20261204_0003"
down_revision = "20261129_0002"
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
    inspector = sa.inspect(bind)

    def add_column(table, column):
        existing = {row["name"] for row in sa.inspect(bind).get_columns(table)}
        if column.name not in existing:
            op.add_column(table, column)

    add_column("accounts", sa.Column("comments", sa.Text(), nullable=True))
    add_column("contacts", sa.Column("notes", sa.Text(), nullable=True))
    add_column("activities", sa.Column("account_id", sa.Uuid(), nullable=True))
    add_column("activities", sa.Column("duration_minutes", sa.Integer(), nullable=True))
    add_column("activities", sa.Column("status", sa.String(length=24), server_default="Completed", nullable=False))
    add_column("activities", sa.Column("assigned_to_id", sa.Uuid(), nullable=True))
    add_column("requirements", sa.Column("requirement_type", sa.String(length=24), server_default="Staffing", nullable=False))
    add_column("requirements", sa.Column("business_needs", sa.Text(), nullable=True))
    add_column("requirements", sa.Column("commercial_expectations", sa.Text(), nullable=True))
    add_column("requirements", sa.Column("technical_stack", postgresql.JSONB(), server_default=sa.text("'[]'::jsonb"), nullable=False))
    add_column("requirements", sa.Column("technical_specifications", sa.Text(), nullable=True))
    add_column("requirements", sa.Column("technical_deliverables", sa.Text(), nullable=True))

    inspector = sa.inspect(bind)
    foreign_keys = inspector.get_foreign_keys("activities")
    if not any(row.get("constrained_columns") == ["account_id"] and row.get("referred_table") == "accounts" for row in foreign_keys):
        op.create_foreign_key("fk_activities_account_id_accounts", "activities", "accounts", ["account_id"], ["id"], ondelete="RESTRICT")
    if not any(row.get("constrained_columns") == ["assigned_to_id"] and row.get("referred_table") == "users" for row in foreign_keys):
        op.create_foreign_key("fk_activities_assigned_to_id_users", "activities", "users", ["assigned_to_id"], ["id"], ondelete="SET NULL")
    existing_indexes = {row["name"] for row in inspector.get_indexes("activities")}
    for index, column in (("ix_activities_account_id", "account_id"), ("ix_activities_assigned_to_id", "assigned_to_id")):
        if index not in existing_indexes: op.create_index(index, "activities", [column])
    op.execute("UPDATE activities a SET account_id = c.account_id FROM contacts c WHERE a.contact_id = c.id AND a.account_id IS NULL")
    activity_columns = {row["name"]: row for row in sa.inspect(bind).get_columns("activities")}
    if activity_columns["account_id"]["nullable"]: op.alter_column("activities", "account_id", existing_type=sa.Uuid(), nullable=False)
    req_columns = {row["name"]: row for row in sa.inspect(bind).get_columns("requirements")}
    if req_columns["source_meeting_id"]["nullable"] is False: op.alter_column("requirements", "source_meeting_id", existing_type=sa.Uuid(), nullable=True)
    for table in ("account_comments", "activity_participants", "pipeline_stage_history", "candidates", "requirement_candidates", "candidate_stage_history"):
        models.Base.metadata.tables[table].create(bind=bind, checkfirst=True)


def downgrade():
    bind = op.get_bind()
    for table in ("candidate_stage_history", "requirement_candidates", "candidates", "pipeline_stage_history", "activity_participants", "account_comments"):
        if sa.inspect(bind).has_table(table): op.drop_table(table)
    constraints = {row["name"] for row in sa.inspect(bind).get_foreign_keys("activities")}
    for name in ("fk_activities_assigned_to_id_users", "fk_activities_account_id_accounts"):
        if name in constraints: op.drop_constraint(name, "activities", type_="foreignkey")
    for table, names in (("activities", ("assigned_to_id", "status", "duration_minutes", "account_id")), ("requirements", ("technical_deliverables", "technical_specifications", "technical_stack", "commercial_expectations", "business_needs", "requirement_type")), ("contacts", ("notes",)), ("accounts", ("comments",))):
        existing = {row["name"] for row in sa.inspect(bind).get_columns(table)}
        for column in names:
            if column in existing: op.drop_column(table, column)
    req_columns = {row["name"]: row for row in sa.inspect(bind).get_columns("requirements")}
    if "source_meeting_id" in req_columns and req_columns["source_meeting_id"]["nullable"]: op.alter_column("requirements", "source_meeting_id", existing_type=sa.Uuid(), nullable=False)
