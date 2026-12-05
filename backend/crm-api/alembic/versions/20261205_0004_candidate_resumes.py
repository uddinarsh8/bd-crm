"""Store optional PDF resumes on candidate profiles."""
from alembic import op
import sqlalchemy as sa


revision = "20261205_0004"
down_revision = "20261204_0003"
branch_labels = None
depends_on = None


def upgrade():
    columns = {item["name"] for item in sa.inspect(op.get_bind()).get_columns("candidates")}
    if "resume_file_name" not in columns:
        op.add_column("candidates", sa.Column("resume_file_name", sa.String(length=255), nullable=True))
    if "resume_content_type" not in columns:
        op.add_column("candidates", sa.Column("resume_content_type", sa.String(length=100), nullable=True))
    if "resume_data" not in columns:
        op.add_column("candidates", sa.Column("resume_data", sa.LargeBinary(), nullable=True))


def downgrade():
    columns = {item["name"] for item in sa.inspect(op.get_bind()).get_columns("candidates")}
    for column in ("resume_data", "resume_content_type", "resume_file_name"):
        if column in columns:
            op.drop_column("candidates", column)
