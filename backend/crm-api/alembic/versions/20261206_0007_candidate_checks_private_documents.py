"""Add candidate background-check metadata and encrypted ID/photo files."""
from alembic import op
import sqlalchemy as sa


revision = "20261206_0007"
down_revision = "20261206_0006"
branch_labels = None
depends_on = None


def upgrade():
    if not sa.inspect(op.get_bind()).has_table("candidate_background_checks"):
        op.create_table(
            "candidate_background_checks",
            sa.Column("id", sa.Uuid(), primary_key=True, nullable=False),
            sa.Column("candidate_id", sa.Uuid(), sa.ForeignKey("candidates.id", ondelete="CASCADE"), nullable=False, unique=True),
            sa.Column("check_type", sa.String(length=60), nullable=False, server_default="Full background verification"),
            sa.Column("status", sa.String(length=24), nullable=False, server_default="Not started"),
            sa.Column("provider", sa.String(length=160), nullable=True),
            sa.Column("initiated_at", sa.Date(), nullable=True),
            sa.Column("completed_at", sa.Date(), nullable=True),
            sa.Column("notes", sa.String(length=1000), nullable=True),
            sa.Column("updated_by_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_candidate_background_checks_candidate_id", "candidate_background_checks", ["candidate_id"])
        op.create_index("ix_candidate_background_checks_status", "candidate_background_checks", ["status"])
        op.create_index("ix_candidate_background_checks_updated_by_id", "candidate_background_checks", ["updated_by_id"])
    if not sa.inspect(op.get_bind()).has_table("candidate_private_documents"):
        op.create_table(
            "candidate_private_documents",
            sa.Column("id", sa.Uuid(), primary_key=True, nullable=False),
            sa.Column("candidate_id", sa.Uuid(), sa.ForeignKey("candidates.id", ondelete="CASCADE"), nullable=False),
            sa.Column("category", sa.String(length=16), nullable=False),
            sa.Column("document_type", sa.String(length=80), nullable=True),
            sa.Column("file_name", sa.String(length=255), nullable=False),
            sa.Column("content_type", sa.String(length=100), nullable=False),
            sa.Column("encrypted_data", sa.LargeBinary(), nullable=False),
            sa.Column("uploaded_by_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("uploaded_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint("candidate_id", "category", name="uq_candidate_private_document_category"),
        )
        op.create_index("ix_candidate_private_documents_candidate_id", "candidate_private_documents", ["candidate_id"])
        op.create_index("ix_candidate_private_documents_uploaded_by_id", "candidate_private_documents", ["uploaded_by_id"])


def downgrade():
    if sa.inspect(op.get_bind()).has_table("candidate_private_documents"):
        op.drop_table("candidate_private_documents")
    if sa.inspect(op.get_bind()).has_table("candidate_background_checks"):
        op.drop_table("candidate_background_checks")
