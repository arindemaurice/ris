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
- [x] **Security Hardening (Issues #5–#11):**
  - Restored `backend/.env.example` for clean setup and Docker builds (#5).
  - Added sliding-window rate limiting on login and public portal endpoints (#6).
  - Fixed TOCTOU race conditions in voucher redemption and trial checkout confirmation (#7).
  - Prevented Host header injection in `public_base_url()` (#8).
  - Added SSRF host validation for RouterOS host registration (#9).
  - Added strict input validation on package updates and tenant custom domains (#10).
  - Hardened webhook JSON parsing, exact `Decimal` amount checks, `Content-Security-Policy` headers, and suspended-tenant login rejection (#11).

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
