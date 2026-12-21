"""RIS SQLite-to-PostgreSQL migration and integrity verification utility.

Examples:
    # Verify a SQLite database without modifying PostgreSQL
    python migrate_sqlite_to_postgres.py --sqlite data/ris.db --dry-run

    # Migrate data from SQLite to PostgreSQL (target schema must already exist)
    python migrate_sqlite_to_postgres.py --sqlite data/ris.db --postgres postgresql://ris:pass@localhost:5432/ris
"""
from __future__ import annotations

import argparse
import sqlite3
import sys
from pathlib import Path

# Dependency-ordered copy list so foreign keys remain valid.
TABLES_IN_ORDER = [
    "saas_plans",
    "tenants",
    "users",
    "auth_sessions",
    "otp_challenges",
    "otp_delivery_logs",
    "routers",
    "router_secrets",
    "packages",
    "customers",
    "vouchers",
    "invoices",
    "payments",
    "subscriptions",
    "agents",
    "agent_transactions",
    "expenses",
    "support_tickets",
    "usage_sessions",
    "webhook_jobs",
    "audit_logs",
    "tenant_integrations",
    "network_accounts",
    "payment_attempts",
    "webhook_events",
    "captive_portals",
    "portal_demo_orders",
    "portal_sessions",
    "tenant_subscriptions",
    "platform_invoices",
    "platform_payments",
]

TENANT_FK_CHECKS = [
    ("customers", "tenant_id", "tenants", "id"),
    ("packages", "tenant_id", "tenants", "id"),
    ("vouchers", "tenant_id", "tenants", "id"),
    ("vouchers", "package_id", "packages", "id"),
    ("invoices", "tenant_id", "tenants", "id"),
    ("invoices", "customer_id", "customers", "id"),
    ("payments", "tenant_id", "tenants", "id"),
    ("payments", "customer_id", "customers", "id"),
    ("subscriptions", "tenant_id", "tenants", "id"),
    ("subscriptions", "customer_id", "customers", "id"),
    ("subscriptions", "package_id", "packages", "id"),
    ("routers", "tenant_id", "tenants", "id"),
    ("router_secrets", "router_id", "routers", "id"),
    ("agents", "tenant_id", "tenants", "id"),
    ("network_accounts", "customer_id", "customers", "id"),
    ("platform_invoices", "tenant_id", "tenants", "id"),
    ("platform_payments", "invoice_id", "platform_invoices", "id"),
]


def existing_sqlite_tables(conn: sqlite3.Connection) -> set[str]:
    rows = conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
    return {row[0] for row in rows}


def verify_sqlite_integrity(conn: sqlite3.Connection) -> dict:
    """Verify foreign keys, tenant consistency, and row counts in a SQLite DB."""
    tables = existing_sqlite_tables(conn)
    errors: list[str] = []
    counts: dict[str, int] = {}

    fk_issues = conn.execute("PRAGMA foreign_key_check").fetchall()
    for issue in fk_issues:
        errors.append(f"SQLite foreign_key_check violation: {tuple(issue)}")

    for child, child_col, parent, parent_col in TENANT_FK_CHECKS:
        if child not in tables or parent not in tables:
            continue
        orphan = conn.execute(
            f"SELECT COUNT(*) FROM {child} c "
            f"LEFT JOIN {parent} p ON p.{parent_col}=c.{child_col} "
            f"WHERE c.{child_col} IS NOT NULL AND p.{parent_col} IS NULL"
        ).fetchone()[0]
        if orphan:
            errors.append(f"{child}.{child_col} has {orphan} orphan row(s) missing from {parent}.{parent_col}")

    # Cross-tenant reference checks
    cross_checks = [
        ("subscriptions", "customer_id", "customers"),
        ("subscriptions", "package_id", "packages"),
        ("payments", "customer_id", "customers"),
        ("invoices", "customer_id", "customers"),
        ("vouchers", "package_id", "packages"),
        ("network_accounts", "customer_id", "customers"),
    ]
    for child, col, parent in cross_checks:
        if child not in tables or parent not in tables:
            continue
        mismatch = conn.execute(
            f"SELECT COUNT(*) FROM {child} c "
            f"JOIN {parent} p ON p.id=c.{col} "
            f"WHERE c.tenant_id <> p.tenant_id"
        ).fetchone()[0]
        if mismatch:
            errors.append(f"Cross-tenant mismatch: {child}.{col} -> {parent} ({mismatch} row(s))")

    for table in TABLES_IN_ORDER:
        if table in tables:
            counts[table] = int(conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0])

    return {"ok": len(errors) == 0, "counts": counts, "errors": errors}


def migrate(sqlite_path: str, postgres_url: str | None, dry_run: bool = False) -> dict:
    db_file = Path(sqlite_path)
    if not db_file.exists():
        raise FileNotFoundError(f"SQLite database not found: {db_file}")

    sq = sqlite3.connect(str(db_file))
    sq.row_factory = sqlite3.Row
    try:
        report = verify_sqlite_integrity(sq)
        if not report["ok"]:
            return {"migrated": False, **report}
        if dry_run:
            return {"migrated": False, "dry_run": True, **report}
        if not postgres_url:
            raise ValueError("--postgres URL is required unless --dry-run is specified.")

        import psycopg  # imported lazily so --dry-run works without psycopg

        tables = existing_sqlite_tables(sq)
        copied: dict[str, int] = {}
        with psycopg.connect(postgres_url) as pg:
            with pg.cursor() as cur:
                for table in TABLES_IN_ORDER:
                    if table not in tables:
                        continue
                    rows = sq.execute(f"SELECT * FROM {table}").fetchall()
                    if not rows:
                        copied[table] = 0
                        continue
                    cols = list(rows[0].keys())
                    col_sql = ", ".join(cols)
                    placeholders = ", ".join(["%s"] * len(cols))
                    stmt = f"INSERT INTO {table} ({col_sql}) VALUES ({placeholders}) ON CONFLICT DO NOTHING"
                    for row in rows:
                        cur.execute(stmt, tuple(row[c] for c in cols))
                    copied[table] = len(rows)
            pg.commit()

        return {"migrated": True, "copied": copied, **report}
    finally:
        sq.close()


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify and migrate RIS SQLite data to PostgreSQL.")
    parser.add_argument("--sqlite", required=True, help="Path to source SQLite database.")
    parser.add_argument("--postgres", default="", help="Target PostgreSQL connection URL.")
    parser.add_argument("--dry-run", action="store_true", help="Verify SQLite integrity only.")
    args = parser.parse_args()

    result = migrate(args.sqlite, args.postgres or None, dry_run=args.dry_run)
    if result.get("errors"):
        for err in result["errors"]:
            print(f"ERROR: {err}", file=sys.stderr)
        return 1
    if result.get("dry_run"):
        print("SQLite integrity check PASSED. Row counts:")
    else:
        print("Migration completed. Row counts:")
    for table, count in result["counts"].items():
        if count:
            print(f"  {table}: {count}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
