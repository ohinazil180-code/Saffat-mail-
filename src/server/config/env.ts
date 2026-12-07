import crypto from 'node:crypto';
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const rawEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  APP_ORIGIN: z.string().default('http://localhost:3000'),
  API_ORIGIN: z.string().default('http://localhost:3000'),
  CORS_ALLOWED_ORIGINS: z.string().default(''),
  DATABASE_URL: z.string().optional().default(''),
  REDIS_URL: z.string().optional().default(''),
  SESSION_SECRET: z.string().optional().default(''),
  DATA_ENCRYPTION_KEY: z.string().optional().default(''),
  SMTP_HOST: z.string().default('0.0.0.0'),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(2587),
  SMTP_TLS_MODE: z.enum(['starttls', 'smtps', 'optional']).default('starttls'),
  SMTP_TLS_KEY_PATH: z.string().optional().default(''),
  SMTP_TLS_CERT_PATH: z.string().optional().default(''),
  SMTP_ALLOW_INSECURE_LOCAL: z
    .string()
    .optional()
    .transform((v) => v !== 'false'),
  SMTP_MAX_MESSAGE_BYTES: z.coerce.number().int().positive().default(10 * 1024 * 1024),
  EMAIL_PROVIDER: z.enum(['local_sink', 'smtp_relay', 'http_api', 'gmail_pool']).default('local_sink'),
  EMAIL_PROVIDER_API_KEY: z.string().optional().default(''),
  EMAIL_PROVIDER_API_URL: z.string().optional().default('https://api.resend.com/emails'),
  EMAIL_PROVIDER_SMTP_HOST: z.string().optional().default(''),
  EMAIL_PROVIDER_SMTP_PORT: z.coerce.number().int().default(587),
  EMAIL_PROVIDER_SMTP_USER: z.string().optional().default(''),
  EMAIL_PROVIDER_SMTP_PASS: z.string().optional().default(''),
  SYSTEM_FROM_EMAIL: z.string().optional().default(''),
  EMBED_WORKER: z
    .string()
    .optional()
    .transform((v) => v !== 'false'),
  EMBED_SMTP: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  ALLOW_TEST_DOMAIN_VERIFICATION: z
    .string()
    .optional()
    .transform((v) => v !== 'false'),
  DEFAULT_PROJECT_DAILY_QUOTA: z.coerce.number().int().positive().default(250),
  DEFAULT_PROJECT_MONTHLY_QUOTA: z.coerce.number().int().positive().default(5000),
  PGLITE_DATA_DIR: z.string().default('.data/pglite'),
});

const parsed = rawEnvSchema.parse(process.env);

const ephemeralSessionSecret = crypto.randomBytes(32).toString('hex');
const ephemeralEncryptionKey = crypto.randomBytes(32).toString('hex');

if (parsed.NODE_ENV === 'production') {
  if (!parsed.SESSION_SECRET || parsed.SESSION_SECRET.length < 32) {
    console.warn('[env] Warning: SESSION_SECRET is missing or <32 chars; using ephemeral key (sessions reset on restart).');
  }
  if (!parsed.DATA_ENCRYPTION_KEY || parsed.DATA_ENCRYPTION_KEY.length < 32) {
    console.warn('[env] Warning: DATA_ENCRYPTION_KEY is missing or <32 chars; using ephemeral key.');
  }
}

function normalizeKey32(raw: string, fallbackHex: string): Buffer {
  if (!raw || raw.trim().length === 0) {
    return Buffer.from(fallbackHex, 'hex');
  }
  const trimmed = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }
  // Derive deterministic 32-byte key from high-entropy passphrase via SHA-256
  return crypto.createHash('sha256').update(trimmed, 'utf8').digest();
}

export const env = {
  ...parsed,
  sessionSecret: parsed.SESSION_SECRET.trim() || ephemeralSessionSecret,
  dataEncryptionKey: normalizeKey32(parsed.DATA_ENCRYPTION_KEY, ephemeralEncryptionKey),
  allowedOrigins: new Set(
    [
      parsed.APP_ORIGIN,
      parsed.API_ORIGIN,
      process.env.APP_URL || '',
      process.env.RENDER_EXTERNAL_URL || '',
      ...parsed.CORS_ALLOWED_ORIGINS.split(','),
    ]
      .map((s) => s.trim())
      .filter(Boolean)
  ),
};
