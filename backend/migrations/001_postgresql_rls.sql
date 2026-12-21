-- RIS PostgreSQL Row-Level Security (RLS) & Least-Privilege Roles
-- Issue #12: Database-level multi-tenant isolation for PostgreSQL deployments.
--
-- Usage:
--   1. Apply the RIS application schema first.
--   2. Run this script as a PostgreSQL superuser or database owner.
--   3. Have the RIS backend execute:
--        SELECT set_config('app.current_tenant_id', $1, true);
--      inside each tenant-scoped transaction (or set 'app.is_platform_admin' = 'true'
--      strictly inside platform-admin transactions).

-- ---------------------------------------------------------------------------
-- 1. Least-privilege roles (set passwords outside version control via ALTER ROLE)
-- ---------------------------------------------------------------------------
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ris_app') THEN
        CREATE ROLE ris_app NOINHERIT LOGIN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ris_radius') THEN
        CREATE ROLE ris_radius NOINHERIT LOGIN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ris_backup') THEN
        CREATE ROLE ris_backup NOINHERIT LOGIN;
    END IF;
END
$$;

-- Application role: standard DML without DDL or superuser privileges
GRANT USAGE ON SCHEMA public TO ris_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ris_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ris_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ris_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT USAGE, SELECT ON SEQUENCES TO ris_app;

-- Backup role: read-only
GRANT USAGE ON SCHEMA public TO ris_backup;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO ris_backup;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT SELECT ON TABLES TO ris_backup;

-- FreeRADIUS role: grant strictly on RADIUS tables when present
DO $$
DECLARE
    tbl TEXT;
BEGIN
    GRANT USAGE ON SCHEMA public TO ris_radius;
    FOREACH tbl IN ARRAY ARRAY['radcheck', 'radreply', 'radgroupcheck', 'radgroupreply', 'radusergroup', 'nas', 'nasreload']
    LOOP
        IF to_regclass('public.' || tbl) IS NOT NULL THEN
            EXECUTE format('GRANT SELECT ON TABLE public.%I TO ris_radius', tbl);
        END IF;
    END LOOP;
    FOREACH tbl IN ARRAY ARRAY['radacct', 'radpostauth']
    LOOP
        IF to_regclass('public.' || tbl) IS NOT NULL THEN
            EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO ris_radius', tbl);
        END IF;
    END LOOP;
END
$$;

-- ---------------------------------------------------------------------------
-- 2. Enable & enforce Row-Level Security on all tenant-scoped tables
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'customers',
        'packages',
        'vouchers',
        'invoices',
        'payments',
        'subscriptions',
        'routers',
        'router_secrets',
        'agents',
        'agent_transactions',
        'expenses',
        'support_tickets',
        'usage_sessions',
        'webhook_jobs',
        'tenant_integrations',
        'network_accounts',
        'payment_attempts',
        'webhook_events',
        'captive_portals',
        'portal_demo_orders',
        'portal_sessions',
        'tenant_subscriptions',
        'platform_invoices'
    ]
    LOOP
        IF to_regclass('public.' || tbl) IS NOT NULL THEN
            EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
            EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', tbl);
            EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON public.%I', tbl);
            EXECUTE format(
                'CREATE POLICY tenant_isolation_policy ON public.%I '
                'USING ('
                '  current_setting(''app.is_platform_admin'', true) = ''true'' '
                '  OR tenant_id = current_setting(''app.current_tenant_id'', true)'
                ') '
                'WITH CHECK ('
                '  current_setting(''app.is_platform_admin'', true) = ''true'' '
                '  OR tenant_id = current_setting(''app.current_tenant_id'', true)'
                ')',
                tbl
            );
        END IF;
    END LOOP;
END
$$;

-- Platform-owned tables with nullable tenant_id
DO $$
BEGIN
    IF to_regclass('public.users') IS NOT NULL THEN
        ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
        ALTER TABLE public.users FORCE ROW LEVEL SECURITY;
        DROP POLICY IF EXISTS users_tenant_policy ON public.users;
        CREATE POLICY users_tenant_policy ON public.users
            USING (
                current_setting('app.is_platform_admin', true) = 'true'
                OR tenant_id = current_setting('app.current_tenant_id', true)
            )
            WITH CHECK (
                current_setting('app.is_platform_admin', true) = 'true'
                OR tenant_id = current_setting('app.current_tenant_id', true)
            );
    END IF;

    IF to_regclass('public.audit_logs') IS NOT NULL THEN
        ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
        ALTER TABLE public.audit_logs FORCE ROW LEVEL SECURITY;
        DROP POLICY IF EXISTS audit_logs_tenant_policy ON public.audit_logs;
        CREATE POLICY audit_logs_tenant_policy ON public.audit_logs
            USING (
                current_setting('app.is_platform_admin', true) = 'true'
                OR tenant_id = current_setting('app.current_tenant_id', true)
            )
            WITH CHECK (
                current_setting('app.is_platform_admin', true) = 'true'
                OR tenant_id = current_setting('app.current_tenant_id', true)
            );
    END IF;
END
$$;

-- Additional RLS policies for otp_challenges and platform_payments (v1.3.0 / V6)
DO $$
BEGIN
    IF to_regclass('public.otp_challenges') IS NOT NULL THEN
        ALTER TABLE public.otp_challenges ENABLE ROW LEVEL SECURITY;
        ALTER TABLE public.otp_challenges FORCE ROW LEVEL SECURITY;
        DROP POLICY IF EXISTS otp_challenges_tenant_policy ON public.otp_challenges;
        CREATE POLICY otp_challenges_tenant_policy ON public.otp_challenges
            USING (
                current_setting('app.is_platform_admin', true) = 'true'
                OR tenant_id IS NULL
                OR tenant_id = current_setting('app.current_tenant_id', true)
            )
            WITH CHECK (
                current_setting('app.is_platform_admin', true) = 'true'
                OR tenant_id IS NULL
                OR tenant_id = current_setting('app.current_tenant_id', true)
            );
    END IF;

    IF to_regclass('public.platform_payments') IS NOT NULL THEN
        ALTER TABLE public.platform_payments ENABLE ROW LEVEL SECURITY;
        ALTER TABLE public.platform_payments FORCE ROW LEVEL SECURITY;
        DROP POLICY IF EXISTS platform_payments_tenant_policy ON public.platform_payments;
        CREATE POLICY platform_payments_tenant_policy ON public.platform_payments
            USING (
                current_setting('app.is_platform_admin', true) = 'true'
                OR EXISTS (
                    SELECT 1 FROM public.platform_invoices pi
                    WHERE pi.id = platform_payments.invoice_id
                      AND pi.tenant_id = current_setting('app.current_tenant_id', true)
                )
            )
            WITH CHECK (
                current_setting('app.is_platform_admin', true) = 'true'
                OR EXISTS (
                    SELECT 1 FROM public.platform_invoices pi
                    WHERE pi.id = platform_payments.invoice_id
                      AND pi.tenant_id = current_setting('app.current_tenant_id', true)
                )
            );
    END IF;
END
$$;
