"""Use the shared six-stage workflow for every technology solution deal."""
from alembic import op
import sqlalchemy as sa


revision = "20261206_0006"
down_revision = "20261205_0005"
branch_labels = None
depends_on = None


def upgrade():
    connection = op.get_bind()
    connection.execute(sa.text(
        "UPDATE deals SET stage = 'L2 Demo' "
        "WHERE workflow IN ('AI Transformation', 'AI Foundry') AND stage = 'L2 Assessment'"
    ))
    connection.execute(sa.text(
        "UPDATE deals SET stage = 'L3 Pilot scope' "
        "WHERE workflow IN ('AI Transformation', 'AI Foundry') AND stage = 'L3 Proposal'"
    ))


def downgrade():
    connection = op.get_bind()
    connection.execute(sa.text(
        "UPDATE deals SET stage = 'L2 Assessment' "
        "WHERE workflow IN ('AI Transformation', 'AI Foundry') AND stage = 'L2 Demo'"
    ))
    connection.execute(sa.text(
        "UPDATE deals SET stage = 'L3 Proposal' "
        "WHERE workflow IN ('AI Transformation', 'AI Foundry') AND stage = 'L3 Pilot scope'"
    ))
