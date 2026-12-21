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

RIS v1.1.0 includes application-layer hardening (strict `script-src 'self'` CSP, DNS-rebinding & IPv4-mapped IPv6 SSRF checks, finite numeric validation, role-checked atomic payment settlement, cross-tenant RADIUS `nas`/username isolation, OTP rate limiting, and session/challenge pruning) plus PostgreSQL RLS SQL templates (`backend/migrations/001_postgresql_rls.sql`). It is not a substitute for an independent third-party penetration test or live hardware/payment certification. See `CODE-AUDIT-AND-ROADMAP.md` for known gaps and required validation.
