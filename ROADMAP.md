# RIS Product & Engineering Roadmap

**Product:** RIS — Multi-Tenant ISP Billing, Captive Portal & Network Automation SaaS  
**Repository:** https://github.com/arindemaurice/ris

---

## Vision & Strategic Pillars

RIS aims to be the complete operational backbone for independent ISPs, WISPs, and hotspot/PPPoE operators:

1. **Automated Revenue & Mobile-Money Billing:** Frictionless prepaid/postpaid billing, voucher batching, and verified mobile-money/card settlement.
2. **Zero-Touch Network Orchestration:** Branded captive portals, MikroTik RouterOS API-SSL automation, FreeRADIUS SQL provisioning, accounting, and CoA/Disconnect.
3. **Multi-Tenant SaaS & Reseller Operations:** Strict tenant isolation, RBAC staff permissions, agent/reseller commission settlement, and automated SaaS plan billing.
4. **Enterprise Security & Observability:** Defense-in-depth at the application, database, and network layers.

---

## Roadmap Phases

### Phase 1 — Foundation & Security Hardening (Completed)
- [x] Unified public site, platform-admin console (`/super-admin`), ISP workspace, and customer self-service portal (`/portal/{slug}`).
- [x] SQLite local mode and PostgreSQL-compatible connection layer with Docker Compose (`db`, `ris`, `worker`).
- [x] First-run secret generation (`setup.py` + `backend/.env.example`) and Fernet encryption at rest for ISP payment and router credentials.
- [x] Dual-channel email + SMS OTP verification for ISP and customer onboarding.
- [x] Idempotent payment settlement (`settle_customer_payment`) with unique subscription-per-payment constraint.
- [x] **Security Hardening (Issues #5–#11 & v1.1.0 Audit):**
  - Restored `backend/.env.example` for clean setup and Docker builds (#5).
  - Added sliding-window rate limiting on login, OTP registration, and public portal endpoints (#6).
  - Fixed TOCTOU race conditions in voucher redemption, trial confirmation, and demo confirmation (#7, v1.1.0).
  - Prevented Host header injection in `public_base_url()` (#8).
  - Added SSRF host, IPv4-mapped IPv6, metadata hostname, `radius_server`, and DNS-resolution checks (#9, v1.1.0).
  - Added strict finite numeric validation on packages, invoices, expenses, agents, and custom domains (#10, v1.1.0).
  - Hardened webhook JSON parsing, exact `Decimal` amount checks, strict `script-src 'self'` CSP, and suspended-tenant login rejection (#11, v1.1.0).
  - Added cross-tenant FreeRADIUS `nas` & username collision protection and expired session/challenge pruning (v1.1.0).
- [x] **v1.1.0 Workspace & Uganda ISP Modules (Issues #1, #2, #3, #12–#14 foundation):**
  - Direct platform-admin ISP release (`POST /api/platform/tenants`) and plan management, `RIS_COOKIE_SECURE` Docker HTTP fix, and PWA files copied into Docker image (#3).
  - Returning-customer phone reuse, live captive-portal checkout, and live voucher redemption returning Hotspot credentials (#2).
  - Package edit/delete, voucher CSV export/print/revoke/agent batch assignment, manual invoice payment/cancel, agent wallet & commissions, expenses & P&L, support tickets, staff/RBAC management (#1).
  - Airtel Money Uganda adapter, Android SMS Forwarder webhook (`/api/webhooks/sms/{tenant}`), and durable `webhook_jobs` retry queue (code complete; live merchant certification pending #13).
  - RouterOS subscriber provisioning, active session disconnect, RFC 5176 UDP CoA/Disconnect helper, and `radacct` usage sync (code complete; hardware lab certification pending #14).
  - PostgreSQL RLS policy script (`backend/migrations/001_postgresql_rls.sql`) and SQLite-to-PostgreSQL migration CLI (`backend/migrate_sqlite_to_postgres.py`) (#12).
- [x] **v1.2.0 End-to-End Functional Release:**
  - Self-service OTP password recovery (`password-reset/start` & `verify`), staff password reset with session revocation, and `apply_rls_context()` helper.
  - Direct customer network-account lookup, staff provisioning/password rotation, and authenticated customer portal voucher redemption (`/api/portal/redeem-voucher`).
  - RouterOS `use_ssl` toggle (`8729` SSL vs `8728` VPN/LAN plain API), bulk `/sync-subscribers` & `/import-subscribers`, and active Hotspot/PPPoE session ingestion inside `/api/usage/sync`.
  - Complete CSP-clean in-app modal/toast UX (zero `prompt`/`confirm`/`alert`), **Usage & sessions** and **Audit log** views, agent ledger modal, custom-domain auto-detection, live MoMo polling, and MikroTik `link-login-only` Wi-Fi connect form.
  - Updated Windows launchers (`start_windows.ps1`, `run_all_windows.bat`) and live HTTP smoke verification.
- [x] **v1.3.0 Security Penetration Test Remediation & Core Milestones (#12, #13, #14, #17–#22):**
  - Fixed V1–V6 (#17–#22): agent voucher/ledger BOLA & prepaid minting, custom-domain hijack & password-reset ambiguity, SMS replay & provider path validation & webhook rate limits, body-size DoS limit & HSTS/COOP/CORP & `status_token` wiring, suspended subscriber bypass & multi-subscription safe expiry, non-root Dockerfile, automatic PostgreSQL RLS `ContextVar`, CSV formula neutralization, and RFC 5176 CoA MD5 Response Authenticator verification.
  - Added versioned migration runner (`backend/migrations_runner.py`), extended RLS policies (`otp_challenges`, `platform_payments`), payment refunds & reconciliation report (`POST /api/payments/{id}/refund`, `GET /api/payments/reconciliation`), and RFC 6238 TOTP MFA (`/api/auth/mfa/{setup,enable,disable}`).

---

### Phase 2 — Database Isolation & Schema Governance (Next — Issue #12)
- [ ] **PostgreSQL Row-Level Security (RLS):** Enforce `tenant_id` isolation at the PostgreSQL policy layer in addition to API filters.
- [ ] **Versioned Migrations (Alembic):** Replace ad-hoc additive migrations with formal Alembic migration scripts.
- [ ] **SQLite-to-PostgreSQL Migration Tool:** CLI utility to migrate prototype data with full foreign-key and tenant verification.
- [ ] **Least-Privilege DB Roles & PITR:** Separate roles for `ris_app`, `freeradius`, and `backup`, plus automated encrypted backup/restore drills.

---

### Phase 3 — Live Payment Certification & Finance Operations (Issue #13)
- [ ] **Flutterwave & MTN MoMo Certification:** End-to-end sandbox-to-live merchant certification covering success, failure, cancellation, and late webhooks.
- [ ] **Airtel Money Uganda Adapter:** Implement and certify live collection and signed callback verification against the approved API contract.
- [ ] **Public Captive Portal Live Checkout:** Upgrade `/portal/{slug}` from trial simulation to live mobile-money/card checkout with instant network activation.
- [ ] **Finance & Reconciliation:** Refunds, reversals, chargebacks, partial payments, durable webhook retry queue, and accounting exports (CSV/PDF).

---

### Phase 4 — Network Automation & FreeRADIUS Accounting (Issue #14)
- [ ] **Lab-Verified RouterOS 7 Provisioning:** Full Hotspot and PPPoE subscriber lifecycle, per-package router assignment, and active-session disconnect.
- [ ] **FreeRADIUS `radacct` Ingestion:** Aggregate upload/download usage by subscriber, ISP, router, and time window.
- [ ] **RADIUS CoA / Disconnect:** Automated Change-of-Authorization and Disconnect-Request delivery with retry/acknowledgement when quotas or validity expire.
- [ ] **Voucher & Reseller Lifecycle:** Live voucher authentication, QR/printable batch export, agent stock allocation, and commission settlement.

---

### Phase 5 — SaaS Scale, Access Governance & Observability
- [ ] **Access & Identity:** Staff invitations, granular RBAC permission matrix, MFA, self-service password recovery, and active session/device revocation.
- [ ] **Custom Domains & Branded Comms:** Automated DNS verification and TLS provisioning for ISP custom portal domains; branded email/SMS/WhatsApp notifications.
- [ ] **Distributed Job Queue & Observability:** Replace single-loop worker with Redis + durable task queue, distributed locks, structured logs/metrics/traces, and alerting.
- [ ] **Independent Security Certification:** OWASP ASVS review, SAST/DAST, dependency scanning, load testing, and third-party penetration testing.
