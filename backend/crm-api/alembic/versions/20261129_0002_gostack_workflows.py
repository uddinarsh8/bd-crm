"""Add integrated sales, AI delivery, outreach, marketing, and planning records."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from app.database import Base
from app import models  # noqa: F401

revision = "20261129_0002"
down_revision = "20261124_0001"
branch_labels = None
depends_on = None


def upgrade():
    inspector = sa.inspect(op.get_bind())
    account_columns = {item["name"] for item in inspector.get_columns("accounts")}
    contact_columns = {item["name"] for item in inspector.get_columns("contacts")}
    account_additions = (
        ("segment", sa.Column("segment", sa.String(100), nullable=True)),
        ("sub_segment", sa.Column("sub_segment", sa.String(100), nullable=True)),
        ("city", sa.Column("city", sa.String(100), nullable=True)),
        ("company_size", sa.Column("company_size", sa.String(100), nullable=True)),
        ("aum", sa.Column("aum", sa.Numeric(), nullable=True)),
        ("owner_id", sa.Column("owner_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True)),
        ("workflows", sa.Column("workflows", postgresql.JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb"))),
    )
    for name, column in account_additions:
        if name not in account_columns: op.add_column("accounts", column)
    if "owner_id" not in account_columns: op.create_index("ix_accounts_owner_id", "accounts", ["owner_id"])
    if "linkedin_url" not in contact_columns: op.add_column("contacts", sa.Column("linkedin_url", sa.String(), nullable=True))
    if "source" not in contact_columns: op.add_column("contacts", sa.Column("source", sa.String(100), nullable=True))
    # Create only the new workflow tables; existing CRM tables remain untouched.
    Base.metadata.create_all(bind=op.get_bind(), checkfirst=True)
    op.execute("""
        INSERT INTO outreach_sequences (id, name, workflow, is_active) VALUES
          (gen_random_uuid(), 'Compliance Platform · NBFC', 'Compliance Platform', true),
          (gen_random_uuid(), 'AI Transformation · Operations', 'AI Transformation', true),
          (gen_random_uuid(), 'AI Foundry · Talent', 'AI Foundry', true)
        ON CONFLICT (name) DO NOTHING;
        INSERT INTO sequence_steps (id, sequence_id, step_number, activity_type, days_after_previous)
        SELECT gen_random_uuid(), s.id, v.step_number, v.activity_type, v.days_after_previous
        FROM outreach_sequences s CROSS JOIN (VALUES
          (1, 'Email', 0), (2, 'LinkedIn', 3), (3, 'Call', 4), (4, 'Email', 7)
        ) AS v(step_number, activity_type, days_after_previous)
        WHERE s.name IN ('Compliance Platform · NBFC', 'AI Transformation · Operations', 'AI Foundry · Talent')
        ON CONFLICT (sequence_id, step_number) DO NOTHING;
        INSERT INTO message_templates (id, workflow, channel, sequence_step, name, subject, body, version, is_active)
        VALUES
          (gen_random_uuid(), 'Compliance Platform', 'Email', 1, 'NBFC introduction', 'A practical conversation about compliance operations', 'Hello {{contact_name}},\n\nI am reaching out because {{account_name}} may be reviewing its credit operations. We would be glad to understand your current process and share how our compliance platform supports document review.\n\nWould a short discovery call be useful?\n\n{{sender_name}}', 1, true),
          (gen_random_uuid(), 'AI Transformation', 'Email', 1, 'AI operations introduction', 'Explore measurable process automation', 'Hello {{contact_name}},\n\nWe are speaking with operations teams about manual processes, time spent, and measurable automation opportunities. Could we schedule a short discussion about {{account_name}}’s priorities?\n\n{{sender_name}}', 1, true),
          (gen_random_uuid(), 'AI Foundry', 'Email', 1, 'AI Foundry introduction', 'AI talent and upskilling discussion', 'Hello {{contact_name}},\n\nWe support AI initiatives with delivery talent and practical upskilling. Would a short conversation about {{account_name}}’s AI roadmap be helpful?\n\n{{sender_name}}', 1, true)
        ON CONFLICT DO NOTHING;
        UPDATE sequence_steps step SET template_id = template.id
        FROM outreach_sequences sequence, message_templates template
        WHERE step.sequence_id = sequence.id AND step.step_number = 1 AND template.sequence_step = 1 AND template.channel = 'Email'
          AND ((sequence.workflow = 'Compliance Platform' AND template.workflow = 'Compliance Platform')
            OR (sequence.workflow = 'AI Transformation' AND template.workflow = 'AI Transformation')
            OR (sequence.workflow = 'AI Foundry' AND template.workflow = 'AI Foundry'));
    """)
    if "workflows" not in account_columns: op.alter_column("accounts", "workflows", server_default=None)


def downgrade():
    # Preserve user-entered deal, ROI, outreach, and marketing data on rollback.
    # This app's initial migration creates tables from current model metadata, so
    # dropping these objects here could also remove fields from a fresh install.
    pass
