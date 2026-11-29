"""Database initialisation.

Local development and tests use SQLite created from the SQLAlchemy models. Because there is no
Alembic history for that file, columns added to existing tables are applied by an additive sync
(nullable columns only, never drops or rewrites). PostgreSQL/Supabase deployments apply the SQL
files in ``supabase/migrations`` instead.
"""
import logging

from sqlalchemy import inspect, text
from sqlalchemy.engine import Engine

from app.database import models  # noqa: F401  (registers tables on Base.metadata)
from app.database.session import Base, engine

logger = logging.getLogger("averity.db")

_SQLITE_AUDIT_TRIGGERS = (
    """
    CREATE TRIGGER IF NOT EXISTS audit_logs_block_update
    BEFORE UPDATE ON audit_logs
    BEGIN
        SELECT RAISE(ABORT, 'audit_logs rows are append-only');
    END
    """,
    """
    CREATE TRIGGER IF NOT EXISTS audit_logs_block_delete
    BEFORE DELETE ON audit_logs
    BEGIN
        SELECT RAISE(ABORT, 'audit_logs rows are append-only');
    END
    """,
)


_POSTGRES_AUDIT_TRIGGERS = (
    """
    CREATE OR REPLACE FUNCTION audit_logs_append_only() RETURNS trigger AS $$
    BEGIN
        RAISE EXCEPTION 'audit_logs rows are append-only';
    END;
    $$ LANGUAGE plpgsql
    """,
    "DROP TRIGGER IF EXISTS audit_logs_block_update ON audit_logs",
    "CREATE TRIGGER audit_logs_block_update BEFORE UPDATE ON audit_logs FOR EACH ROW EXECUTE FUNCTION audit_logs_append_only()",
    "DROP TRIGGER IF EXISTS audit_logs_block_delete ON audit_logs",
    "CREATE TRIGGER audit_logs_block_delete BEFORE DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION audit_logs_append_only()",
)


def _sync_missing_columns(bind: Engine) -> None:
    inspector = inspect(bind)
    existing_tables = set(inspector.get_table_names())
    with bind.begin() as conn:
        for table in Base.metadata.sorted_tables:
            if table.name not in existing_tables:
                continue
            present = {c["name"] for c in inspector.get_columns(table.name)}
            for column in table.columns:
                if column.name in present:
                    continue
                if not column.nullable:
                    raise RuntimeError(
                        f"Column {table.name}.{column.name} is NOT NULL and cannot be added automatically; "
                        "write an explicit migration."
                    )
                col_type = column.type.compile(dialect=bind.dialect)
                conn.execute(text(f'ALTER TABLE "{table.name}" ADD COLUMN "{column.name}" {col_type}'))
                logger.info("Added column %s.%s", table.name, column.name)


def _detach_legacy_platform_key(bind: Engine) -> None:
    """Keys created before per-organization keys have no stored private key.

    They signed offers for every organization, so they are kept as verify-only platform keys
    (organization_id NULL, status ROTATED) and can never sign again.
    """
    with bind.begin() as conn:
        conn.execute(
            text(
                "UPDATE signing_keys SET organization_id = NULL, status = 'ROTATED' "
                "WHERE encrypted_private_key IS NULL AND status = 'ACTIVE'"
            )
        )


def init_database(bind: Engine = engine) -> None:
    Base.metadata.create_all(bind=bind)
    _sync_missing_columns(bind)
    triggers = {"sqlite": _SQLITE_AUDIT_TRIGGERS, "postgresql": _POSTGRES_AUDIT_TRIGGERS}.get(bind.dialect.name, ())
    with bind.begin() as conn:
        for ddl in triggers:
            conn.execute(text(ddl))
    _detach_legacy_platform_key(bind)
