"""Seed the current Groq free planner while preserving historical model IDs."""
from alembic import op

revision = "0009_groq_public_planner"
down_revision = "0008_rls_initplan_performance"


def upgrade() -> None:
    op.execute("""
        INSERT INTO zo.model_catalog (provider, model_key, capabilities, enabled, free_eligible, checked_at)
        VALUES ('groq', 'openai/gpt-oss-20b', '["plan"]'::jsonb, true, true, now())
        ON CONFLICT (provider, model_key) DO UPDATE SET enabled = true, checked_at = now()
        WHERE zo.model_catalog.free_eligible
    """)
    op.execute("""
        UPDATE zo.model_catalog SET enabled = false
        WHERE provider = 'groq' AND model_key = 'llama-3.1-8b-instant'
    """)


def downgrade() -> None:
    # Keep referenced IDs and never route new calls to a retired model.
    op.execute("""
        UPDATE zo.model_catalog SET enabled = false
        WHERE provider = 'groq' AND model_key = 'openai/gpt-oss-20b'
    """)
