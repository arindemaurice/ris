"""Versioned, idempotent schema migration runner for RIS (SQLite & PostgreSQL)."""
from __future__ import annotations

import hashlib
import os
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _column_exists(conn, table: str, column: str, is_postgres: bool) -> bool:
    if is_postgres:
        row = conn.execute(
            "SELECT 1 FROM information_schema.columns WHERE table_name=? AND column_name=?",
            (table, column),
        ).fetchone()
        return bool(row)
    rows = conn.execute(f"PRAGMA table_info({table})").fetchall()
    return any((r["name"] if isinstance(r, dict) or hasattr(r, "keys") else r[1]) == column for r in rows)


def _add_column_if_missing(conn, table: str, column: str, col_def: str, is_postgres: bool) -> None:
    if not _column_exists(conn, table, column, is_postgres):
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {col_def}")


def _mig_001_v120_baseline(conn, is_postgres: bool) -> None:
    """Ensure baseline indexes from v1.2.0 are present."""
    conn.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS ux_subscriptions_payment "
        "ON subscriptions(payment_id) WHERE payment_id IS NOT NULL"
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS ix_subscriptions_customer_status "
        "ON subscriptions(tenant_id,customer_id,status,expires_at)"
    )


def _mig_002_v130_security_mfa_refunds(conn, is_postgres: bool) -> None:
    """Add TOTP MFA columns, payment refund columns, and unique custom_domain index."""
    _add_column_if_missing(conn, "users", "mfa_secret_encrypted", "TEXT", is_postgres)
    _add_column_if_missing(conn, "users", "mfa_enabled", "INTEGER NOT NULL DEFAULT 0", is_postgres)
    _add_column_if_missing(conn, "users", "mfa_last_step", "INTEGER", is_postgres)

    _add_column_if_missing(conn, "payments", "refunded_at", "TEXT", is_postgres)
    _add_column_if_missing(conn, "payments", "refund_reason", "TEXT DEFAULT ''", is_postgres)
    _add_column_if_missing(conn, "payments", "refunded_by", "TEXT", is_postgres)

    # Normalize existing custom_domain values and clear duplicates before creating unique index
    rows = conn.execute(
        "SELECT id, custom_domain FROM tenants "
        "WHERE custom_domain IS NOT NULL AND custom_domain <> '' "
        "ORDER BY created_at ASC, id ASC"
    ).fetchall()
    seen: set[str] = set()
    for row in rows:
        raw = row["custom_domain"] if isinstance(row, dict) or hasattr(row, "keys") else row[1]
        tid = row["id"] if isinstance(row, dict) or hasattr(row, "keys") else row[0]
        norm = str(raw or "").strip().lower()
        if not norm or norm in seen:
            conn.execute("UPDATE tenants SET custom_domain=NULL WHERE id=?", (tid,))
        else:
            if norm != raw:
                conn.execute("UPDATE tenants SET custom_domain=? WHERE id=?", (norm, tid))
            seen.add(norm)

    conn.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS ux_tenants_custom_domain "
        "ON tenants(lower(custom_domain)) "
        "WHERE custom_domain IS NOT NULL AND custom_domain <> ''"
    )


MIGRATIONS: list[tuple[str, str, Callable]] = [
    ("001_v120_baseline", "Ensure v1.2.0 baseline indexes", _mig_001_v120_baseline),
    ("002_v130_security_mfa_refunds", "Add MFA columns, refund columns, and unique custom_domain index", _mig_002_v130_security_mfa_refunds),
]


def _ensure_migrations_table(conn) -> None:
    conn.execute(
        "CREATE TABLE IF NOT EXISTS schema_migrations ("
        "version TEXT PRIMARY KEY, "
        "description TEXT NOT NULL, "
        "checksum TEXT NOT NULL, "
        "applied_at TEXT NOT NULL"
        ")"
    )


def _checksum(version: str, description: str) -> str:
    return hashlib.sha256(f"{version}:{description}".encode("utf-8")).hexdigest()[:16]


def run_migrations(conn, is_postgres: bool | None = None) -> list[str]:
    """Apply all pending migrations idempotently and return newly applied version IDs."""
    if is_postgres is None:
        is_postgres = bool(os.getenv("DATABASE_URL", "").strip())
    _ensure_migrations_table(conn)
    existing_rows = conn.execute("SELECT version FROM schema_migrations").fetchall()
    applied_set = {
        (r["version"] if isinstance(r, dict) or hasattr(r, "keys") else r[0])
        for r in existing_rows
    }
    newly_applied: list[str] = []
    for version, description, fn in MIGRATIONS:
        if version in applied_set:
            continue
        fn(conn, is_postgres)
        conn.execute(
            "INSERT INTO schema_migrations(version,description,checksum,applied_at) VALUES(?,?,?,?)",
            (version, description, _checksum(version, description), _now_iso()),
        )
        newly_applied.append(version)
    return newly_applied


def migration_status(conn) -> list[dict]:
    _ensure_migrations_table(conn)
    rows = conn.execute("SELECT version,applied_at FROM schema_migrations").fetchall()
    applied = {
        (r["version"] if isinstance(r, dict) or hasattr(r, "keys") else r[0]):
        (r["applied_at"] if isinstance(r, dict) or hasattr(r, "keys") else r[1])
        for r in rows
    }
    return [
        {"version": v, "description": d, "applied": v in applied, "applied_at": applied.get(v)}
        for v, d, _ in MIGRATIONS
    ]


def main() -> None:
    here = str(Path(__file__).resolve().parent)
    if here not in sys.path:
        sys.path.insert(0, here)
    import app as ris_app

    cmd = sys.argv[1].lower() if len(sys.argv) > 1 else "status"
    with ris_app.rls_scope(is_platform_admin=True):
        with ris_app.db_conn() as conn:
            if cmd == "upgrade":
                applied = run_migrations(conn, is_postgres=bool(ris_app.DATABASE_URL))
                print(f"Applied migrations: {applied}" if applied else "Schema is up to date.")
            elif cmd == "status":
                for item in migration_status(conn):
                    flag = "APPLIED" if item["applied"] else "PENDING"
                    print(f"[{flag}] {item['version']} - {item['description']}")
            else:
                raise SystemExit("Usage: python migrations_runner.py [status|upgrade]")


if __name__ == "__main__":
    main()
