# Security, Deployment & Production Readiness Guide

## Infrastructure & Hosting Realities

1. **Serverless HTTP Hosting vs. Inbound SMTP TCP**: Standard serverless HTTP platforms (Vercel Functions, Cloud Run HTTP-only services, etc.) only route HTTP(S) traffic and do **not** expose raw inbound TCP ports `587` or `465`. Deploy `src/processes/smtp.ts` (`Dockerfile.smtp`) only on a VM or TCP-capable container host with inbound port `587`/`465` open and valid TLS certificates (`SMTP_TLS_KEY_PATH`, `SMTP_TLS_CERT_PATH`).
2. **Free-Tier Constraints**: Free hosting tiers may sleep, impose compute/connection limits, or block outbound port `25`/`587`. Free-first deployment does not provide unlimited or always-on production SMTP.
3. **Provider Approval & DNS**: Production delivery via `smtp_relay` or `http_api` requires an approved upstream provider account and matching DNS TXT/SPF/DKIM/DMARC records on your sender domains.

## Required Ports & TLS

| Process | Port | Protocol | Notes |
| --- | --- | --- | --- |
| Web / Express API | `3000` (behind HTTPS `443` reverse proxy) | HTTPS | Strict CORS allowlist, Helmet headers, TLS 1.2+ |
| SMTP Gateway | `587` (STARTTLS) / `465` (SMTPS) | TCP + TLS | `SMTP_ALLOW_INSECURE_LOCAL=false` in production |
| PostgreSQL | `5432` | TCP (private VPC) | Never expose publicly |
| Redis | `6379` | TCP (private VPC) | Used by BullMQ queue/worker |

## Security Architecture Summary

- **Passwords & SMTP Verifiers**: Hashed using `argon2id` (`memoryCost: 19456`, `timeCost: 2`).
- **API Keys & Tokens**: High-entropy CSPRNG secrets displayed once; SHA-256 hashes stored in DB (`api_keys`, `sessions`, `email_verification_tokens`, `password_reset_tokens`).
- **Reversible Secrets**: Upstream provider credentials and webhook signing secrets are encrypted at rest with **AES-256-GCM** (`DATA_ENCRYPTION_KEY`) and redacted from logs/errors.
- **Tenant Isolation**: Every project query verifies workspace membership from authenticated user/key principals on the server (`assertProjectAccess`), never trusting client-supplied owner IDs.
- **Abuse Controls**: Mandatory email verification, verified-domain sender enforcement, atomic quota transactions, sliding-window rate limits, SSRF host blocking on webhooks, HTML-escaped template rendering, and immutable audit logs.

## PostgreSQL Backup & Restore Runbook

### Backup (Logical Dump)
```bash
pg_dump --format=custom --no-owner --no-privileges "$DATABASE_URL" > "saffatmail_$(date -u +%Y%m%dT%H%M%SZ).dump"
```

### Restore & Verify
```bash
pg_restore --clean --if-exists --no-owner --no-privileges --dbname="$TARGET_DATABASE_URL" saffatmail_backup.dump
npx prisma migrate deploy
```
Rehearse restores in a staging database monthly and verify `SELECT COUNT(*) FROM emails;` and `SELECT COUNT(*) FROM audit_logs;`.

## Production Readiness Checklist

- [ ] `NODE_ENV=production`, `SESSION_SECRET` (32+ random bytes), and `DATA_ENCRYPTION_KEY` (32+ random bytes) configured in secret manager.
- [ ] External PostgreSQL (`DATABASE_URL`) and Redis (`REDIS_URL`) provisioned with automated daily backups.
- [ ] `npx prisma migrate deploy` applied cleanly.
- [ ] `SMTP_ALLOW_INSECURE_LOCAL=false` and valid TLS certificates mounted for `Dockerfile.smtp` on TCP `587`/`465`.
- [ ] `ALLOW_TEST_DOMAIN_VERIFICATION=false` in production so only real DNS verification is accepted.
- [ ] `CORS_ALLOWED_ORIGINS`, `APP_ORIGIN`, and `API_ORIGIN` restricted to production HTTPS domains.
- [ ] Upstream provider account configured via Owner Console (`http_api` or `smtp_relay`) and acceptable-use policy reviewed.
- [ ] Health endpoint (`/health`) monitored with alerting on 5xx spikes and DLQ growth.
