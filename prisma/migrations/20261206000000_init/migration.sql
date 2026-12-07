-- SaffatMail Initial PostgreSQL Migration
-- Mirrors prisma/schema.prisma for both production PostgreSQL and embedded PGlite local execution.

CREATE TABLE IF NOT EXISTS "users" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "email" TEXT NOT NULL UNIQUE,
  "name" TEXT NOT NULL,
  "password_hash" TEXT NOT NULL,
  "global_role" TEXT NOT NULL DEFAULT 'DEVELOPER',
  "status" TEXT NOT NULL DEFAULT 'PENDING_VERIFICATION',
  "email_verified_at" TIMESTAMPTZ,
  "mfa_enabled" BOOLEAN NOT NULL DEFAULT false,
  "mfa_secret_encrypted" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS "sessions" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "user_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "refresh_token_hash" TEXT NOT NULL UNIQUE,
  "token_family" TEXT NOT NULL,
  "user_agent" TEXT,
  "ip_address" TEXT,
  "expires_at" TIMESTAMPTZ NOT NULL,
  "revoked_at" TIMESTAMPTZ,
  "last_active_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_sessions_user_id" ON "sessions"("user_id");
CREATE INDEX IF NOT EXISTS "idx_sessions_token_family" ON "sessions"("token_family");

CREATE TABLE IF NOT EXISTS "email_verification_tokens" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "user_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "token_hash" TEXT NOT NULL UNIQUE,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "expires_at" TIMESTAMPTZ NOT NULL,
  "used_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE "email_verification_tokens" ADD COLUMN IF NOT EXISTS "attempts" INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS "idx_evt_user_id" ON "email_verification_tokens"("user_id");

CREATE TABLE IF NOT EXISTS "password_reset_tokens" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "user_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "token_hash" TEXT NOT NULL UNIQUE,
  "expires_at" TIMESTAMPTZ NOT NULL,
  "used_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_prt_user_id" ON "password_reset_tokens"("user_id");

CREATE TABLE IF NOT EXISTS "organizations" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "slug" TEXT NOT NULL UNIQUE,
  "suspended" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS "memberships" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "organization_id" TEXT NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "user_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "role" TEXT NOT NULL DEFAULT 'MEMBER',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE ("organization_id", "user_id")
);
CREATE INDEX IF NOT EXISTS "idx_memberships_user_id" ON "memberships"("user_id");

CREATE TABLE IF NOT EXISTS "projects" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "organization_id" TEXT NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "daily_quota_limit" INTEGER NOT NULL DEFAULT 250,
  "monthly_quota_limit" INTEGER NOT NULL DEFAULT 5000,
  "suspended" BOOLEAN NOT NULL DEFAULT false,
  "retention_days" INTEGER NOT NULL DEFAULT 14,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE ("organization_id", "slug")
);
CREATE INDEX IF NOT EXISTS "idx_projects_organization_id" ON "projects"("organization_id");

CREATE TABLE IF NOT EXISTS "api_keys" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "project_id" TEXT NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "name" TEXT NOT NULL,
  "key_prefix" TEXT NOT NULL,
  "key_hash" TEXT NOT NULL UNIQUE,
  "scopes" TEXT[] NOT NULL DEFAULT ARRAY['emails:send','emails:read'],
  "expires_at" TIMESTAMPTZ,
  "revoked_at" TIMESTAMPTZ,
  "last_used_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_api_keys_project_id" ON "api_keys"("project_id");

CREATE TABLE IF NOT EXISTS "smtp_credentials" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "project_id" TEXT NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "label" TEXT NOT NULL,
  "username" TEXT NOT NULL UNIQUE,
  "secret_hash" TEXT NOT NULL,
  "expires_at" TIMESTAMPTZ,
  "revoked_at" TIMESTAMPTZ,
  "last_used_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_smtp_credentials_project_id" ON "smtp_credentials"("project_id");

CREATE TABLE IF NOT EXISTS "domains" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "project_id" TEXT NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "domain_name" TEXT NOT NULL,
  "verification_token" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "spf_valid" BOOLEAN NOT NULL DEFAULT false,
  "dkim_valid" BOOLEAN NOT NULL DEFAULT false,
  "dmarc_valid" BOOLEAN NOT NULL DEFAULT false,
  "verified_at" TIMESTAMPTZ,
  "last_checked_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE ("project_id", "domain_name")
);
CREATE INDEX IF NOT EXISTS "idx_domains_project_id" ON "domains"("project_id");

CREATE TABLE IF NOT EXISTS "domain_dns_records" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "domain_id" TEXT NOT NULL REFERENCES "domains"("id") ON DELETE CASCADE,
  "purpose" TEXT NOT NULL,
  "record_type" TEXT NOT NULL,
  "host" TEXT NOT NULL,
  "value" TEXT NOT NULL,
  "verified" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_domain_dns_records_domain_id" ON "domain_dns_records"("domain_id");

CREATE TABLE IF NOT EXISTS "email_templates" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "project_id" TEXT NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "name" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "html_body" TEXT NOT NULL,
  "text_body" TEXT,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE ("project_id", "slug")
);
CREATE INDEX IF NOT EXISTS "idx_email_templates_project_id" ON "email_templates"("project_id");

CREATE TABLE IF NOT EXISTS "emails" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "project_id" TEXT NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "template_id" TEXT REFERENCES "email_templates"("id") ON DELETE SET NULL,
  "idempotency_key" TEXT,
  "channel" TEXT NOT NULL,
  "from_address" TEXT NOT NULL,
  "from_domain" TEXT NOT NULL,
  "to_addresses" TEXT[] NOT NULL,
  "subject" TEXT NOT NULL,
  "html_body" TEXT,
  "text_body" TEXT,
  "status" TEXT NOT NULL DEFAULT 'queued',
  "provider_name" TEXT,
  "provider_message_id" TEXT,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "last_error" TEXT,
  "request_id" TEXT NOT NULL,
  "body_expires_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS "idx_emails_project_idempotency" ON "emails"("project_id", "idempotency_key") WHERE "idempotency_key" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "idx_emails_project_created" ON "emails"("project_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_emails_project_status" ON "emails"("project_id", "status");

CREATE TABLE IF NOT EXISTS "email_events" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "email_id" TEXT NOT NULL REFERENCES "emails"("id") ON DELETE CASCADE,
  "status" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "metadata" JSONB,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_email_events_email_created" ON "email_events"("email_id", "created_at");

CREATE TABLE IF NOT EXISTS "usage_counters" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "project_id" TEXT NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "period_type" TEXT NOT NULL,
  "period_key" TEXT NOT NULL,
  "used_count" INTEGER NOT NULL DEFAULT 0,
  "quota_limit" INTEGER NOT NULL,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE ("project_id", "period_type", "period_key")
);

CREATE TABLE IF NOT EXISTS "webhook_endpoints" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "project_id" TEXT NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "url" TEXT NOT NULL,
  "description" TEXT,
  "events" TEXT[] NOT NULL,
  "secret_encrypted" TEXT NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_webhook_endpoints_project_id" ON "webhook_endpoints"("project_id");

CREATE TABLE IF NOT EXISTS "webhook_deliveries" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "endpoint_id" TEXT NOT NULL REFERENCES "webhook_endpoints"("id") ON DELETE CASCADE,
  "event_id" TEXT NOT NULL,
  "event_type" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "response_status" INTEGER,
  "response_body" TEXT,
  "attempt" INTEGER NOT NULL DEFAULT 1,
  "success" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_webhook_deliveries_endpoint_created" ON "webhook_deliveries"("endpoint_id", "created_at" DESC);

CREATE TABLE IF NOT EXISTS "suppression_entries" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "project_id" TEXT REFERENCES "projects"("id") ON DELETE CASCADE,
  "email" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "source" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_suppression_project_email" ON "suppression_entries"("project_id", "email");
CREATE INDEX IF NOT EXISTS "idx_suppression_email" ON "suppression_entries"("email");

CREATE TABLE IF NOT EXISTS "provider_accounts" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL UNIQUE,
  "provider_type" TEXT NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT false,
  "config_public" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "credentials_encrypted" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS "sandbox_messages" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "email_id" TEXT,
  "project_id" TEXT,
  "from_address" TEXT NOT NULL,
  "to_addresses" TEXT[] NOT NULL,
  "subject" TEXT NOT NULL,
  "html_body" TEXT,
  "text_body" TEXT,
  "headers" JSONB,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_sandbox_messages_created" ON "sandbox_messages"("created_at" DESC);

CREATE TABLE IF NOT EXISTS "queue_jobs" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "queue_name" TEXT NOT NULL,
  "job_key" TEXT NOT NULL UNIQUE,
  "payload" JSONB NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "max_attempts" INTEGER NOT NULL DEFAULT 4,
  "run_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "locked_at" TIMESTAMPTZ,
  "last_error" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_queue_jobs_poll" ON "queue_jobs"("queue_name", "status", "run_at");

CREATE TABLE IF NOT EXISTS "audit_logs" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "actor_id" TEXT REFERENCES "users"("id") ON DELETE SET NULL,
  "actor_email" TEXT,
  "action" TEXT NOT NULL,
  "target_type" TEXT NOT NULL,
  "target_id" TEXT NOT NULL,
  "metadata" JSONB,
  "ip_address" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_audit_logs_created" ON "audit_logs"("created_at" DESC);

CREATE TABLE IF NOT EXISTS "security_events" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "user_id" TEXT REFERENCES "users"("id") ON DELETE SET NULL,
  "event_type" TEXT NOT NULL,
  "ip_address" TEXT,
  "user_agent" TEXT,
  "metadata" JSONB,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_security_events_user_created" ON "security_events"("user_id", "created_at" DESC);

CREATE TABLE IF NOT EXISTS "platform_settings" (
  "key" TEXT NOT NULL PRIMARY KEY,
  "value" JSONB NOT NULL,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS "gmail_smtp_accounts" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "email_address" TEXT NOT NULL UNIQUE,
  "encrypted_app_password" TEXT NOT NULL,
  "sender_name" TEXT NOT NULL,
  "account_label" TEXT,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "daily_limit" INTEGER NOT NULL DEFAULT 400,
  "sent_today" INTEGER NOT NULL DEFAULT 0,
  "quota_date" TEXT NOT NULL DEFAULT '',
  "connection_status" TEXT NOT NULL DEFAULT 'untested',
  "last_success_at" TIMESTAMPTZ,
  "last_error" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_gmail_smtp_pool" ON "gmail_smtp_accounts"("enabled", "quota_date", "sent_today");

