# SaffatMail

Multi-tenant transactional email delivery SaaS with a React + Tailwind developer console, Express REST API, authenticated TLS SMTP submission gateway, and durable queue worker.

## Architecture (4 Independently Runnable Processes)

1. **Web Console & Public Site (`src/App.tsx`, served via `server.ts` or static `dist/`)**
2. **Express REST API (`src/processes/api.ts` or `server.ts`)**
3. **SMTP TCP Submission Gateway (`src/processes/smtp.ts`)**
4. **Queue Worker (`src/processes/worker.ts`)**

Both REST (`/v1/emails/send`) and SMTP (`AUTH` + `DATA`) call the exact same shared domain pipeline (`src/server/services/emailPipelineService.ts`) for credential authentication, tenant isolation, verified sender-domain checks, suppression filtering, atomic quota reservation, and queue submission.

## Local Development

### Instant Zero-Dependency Preview Mode
When `DATABASE_URL` and `REDIS_URL` are unset, SaffatMail runs the canonical PostgreSQL DDL (`prisma/migrations/20261206000000_init/migration.sql`) inside embedded PostgreSQL (`@electric-sql/pglite`) and uses the durable PostgreSQL `queue_jobs` fallback with `local_sink` capture:

```bash
cp .env.example .env
npm install
npm run dev
```

Visit `http://localhost:3000`. The first registered account claims the `OWNER` role and locks first-run owner setup automatically.

### Running Processes Independently
```bash
npm run dev:api      # Standalone Express API (API_PORT=3001)
npm run dev:smtp     # Standalone SMTP TCP Gateway (SMTP_PORT=2587)
npm run dev:worker   # Standalone Queue Worker (BullMQ or DB queue)
```

### Full PostgreSQL + Redis Stack (Docker Compose)
```bash
docker compose up --build
```
Run Prisma migrations against external PostgreSQL:
```bash
npx prisma migrate deploy
npx prisma contract emit
```

## Automated Tests
```bash
npm test
```
Covers unit security/crypto/template escaping, REST API integration, cross-tenant isolation denial, concurrent atomic quota reservation, authenticated SMTP submission (including open-relay & spoofing rejection), and queue idempotency/retry/dead-letter handling.
