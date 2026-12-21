# Security policy

## Reporting a vulnerability

Do not publish passwords, API keys, router credentials, customer information or exploit details in public issues. Contact the RIS project maintainer privately and include the affected release, impact and reproducible steps. Rotate any credential that may have been exposed.

## Deployment requirements

- Never commit or distribute `.env`, database files, backups or runtime logs.
- Use unique production secrets for every deployment. Keep `RIS_SECRET_KEY`, `RIS_PASSWORD_PEPPER`, `RIS_OTP_PEPPER` and `RIS_CREDENTIALS_KEY` in a secrets manager where possible.
- Put production traffic behind HTTPS and a trusted reverse proxy.
- Disable development OTP previews and simulated payments in production.
- Restrict database, router-management and FreeRADIUS ports to trusted networks.
- Use least-privilege database and router accounts; do not reuse administrator credentials.
- Back up databases and encryption keys separately, encrypt backups, and test restoration.
- Do not treat application-level tenant filters as a substitute for database-level tenant isolation and an independent security review.

## Scope

RIS v1.3.0 includes comprehensive application- and database-layer hardening:

- **V1 (#17):** Agent voucher/ledger BOLA isolation and atomic prepaid wallet deduction without double-crediting commission.
- **V2 (#18):** Unique case-insensitive `custom_domain` enforcement (blocking reserved platform hosts) and unambiguous multi-tenant password reset (blocking single-channel reset for privileged roles in production).
- **V3 (#19):** SMS webhook transaction replay protection (`webhook_events`), header-only tokens in production, recency-bounded phone+amount matching, strict `validate_provider_id()` path-segment validation, rate limiting across all webhooks, and retry-queue deduplication.
- **V4 (#20):** Request body size limit (`RIS_MAX_BODY_BYTES`, HTTP 413), HSTS/COOP/CORP headers, CSP `form-action`, opt-in trusted proxy `X-Forwarded-For` parsing (`RIS_TRUST_PROXY_HEADERS`), and `status_token` wiring on public captive-portal verification.
- **V5 (#21):** Suspended/archived subscriber self-reactivation blocked across portal voucher/purchase/checkout/verify flows, and multi-subscription safe expiry in the maintenance worker.
- **V6 (#22):** Non-root Docker container (`ris`, UID 10001), automatic PostgreSQL RLS session context (`rls_scope` + `ContextVar`) plus RLS policies on `otp_challenges` and `platform_payments`, CSV formula neutralization (`csvCell`), and RFC 5176 MD5 Response Authenticator verification with retries in `send_radius_disconnect()`.
- **Roadmap Security & Operations (#12, #13, #14):** Versioned idempotent schema migration runner (`backend/migrations_runner.py`), payment refunds (`POST /api/payments/{id}/refund`) and reconciliation report (`GET /api/payments/reconciliation`), and RFC 6238 TOTP MFA (`/api/auth/mfa/{setup,enable,disable}`).

This release does not replace live hardware/payment merchant certification or an independent third-party penetration test. See `CODE-AUDIT-AND-ROADMAP.md` for deployment verification steps.
