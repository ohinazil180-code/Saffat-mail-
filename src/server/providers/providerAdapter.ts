import nodemailer from 'nodemailer';
import { env } from '../config/env.ts';
import { getDb, newId } from '../db/client.ts';
import { decryptSecret } from '../security/crypto.ts';
import { deliverViaGmailPool } from '../services/gmailSmtpService.ts';

export interface OutboundEmailPayload {
  emailId: string;
  projectId: string;
  idempotencyKey?: string | null;
  from: string;
  to: string[];
  subject: string;
  html?: string | null;
  text?: string | null;
  requestId: string;
  preferredGmailAccountId?: string | null;
  senderNameOverride?: string | null;
}

export interface ProviderSendResult {
  outcome: 'accepted' | 'deferred' | 'bounced' | 'rejected' | 'uncertain_timeout';
  providerName: string;
  providerMessageId?: string;
  reason?: string;
}

interface ActiveProviderRecord {
  [key: string]: unknown;
  name: string;
  provider_type: 'local_sink' | 'smtp_relay' | 'http_api' | 'gmail_pool';
  config_public: Record<string, unknown>;
  credentials_encrypted: string | null;
}

async function resolveActiveProvider(): Promise<ActiveProviderRecord> {
  const db = await getDb();
  const res = await db.query<ActiveProviderRecord>(
    `SELECT name, provider_type, config_public, credentials_encrypted
     FROM provider_accounts
     WHERE is_active = true
     ORDER BY updated_at DESC
     LIMIT 1`
  );
  if (res.rows.length > 0) {
    return res.rows[0];
  }
  return {
    name: 'Env Configured Provider',
    provider_type: env.EMAIL_PROVIDER,
    config_public: {
      apiUrl: env.EMAIL_PROVIDER_API_URL,
      smtpHost: env.EMAIL_PROVIDER_SMTP_HOST,
      smtpPort: env.EMAIL_PROVIDER_SMTP_PORT,
      smtpUser: env.EMAIL_PROVIDER_SMTP_USER,
    },
    credentials_encrypted: null,
  };
}

export async function deliverSystemEmail(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<void> {
  const provider = await resolveActiveProvider();
  if (provider.provider_type === 'local_sink') {
    return;
  }
  if (provider.provider_type !== 'gmail_pool' && !env.SYSTEM_FROM_EMAIL.trim()) {
    return;
  }
  const res = await deliverViaActiveProvider({
    emailId: newId('sys'),
    projectId: 'system',
    from: env.SYSTEM_FROM_EMAIL.trim() || 'SaffatMail <system@saffatmail.local>',
    to: [params.to],
    subject: params.subject,
    html: params.html,
    text: params.text,
    requestId: newId('req'),
  });
  if (res.outcome !== 'accepted') {
    console.warn(`[auth-mail] System email to ${params.to} returned ${res.outcome}: ${res.reason || 'unknown'}`);
  }
}

export async function deliverViaActiveProvider(payload: OutboundEmailPayload): Promise<ProviderSendResult> {
  const provider = await resolveActiveProvider();

  if (payload.preferredGmailAccountId || provider.provider_type === 'gmail_pool') {
    return deliverViaGmailPool({
      emailId: payload.emailId,
      to: payload.to,
      subject: payload.subject,
      html: payload.html,
      text: payload.text,
      idempotencyKey: payload.idempotencyKey,
      preferredGmailAccountId: payload.preferredGmailAccountId,
      senderNameOverride: payload.senderNameOverride,
    });
  }

  let decryptedCreds: Record<string, string> = {};
  if (provider.credentials_encrypted) {
    try {
      decryptedCreds = JSON.parse(decryptSecret(provider.credentials_encrypted)) as Record<string, string>;
    } catch {
      return {
        outcome: 'rejected',
        providerName: provider.name,
        reason: 'Provider credentials could not be decrypted with current DATA_ENCRYPTION_KEY.',
      };
    }
  }

  if (provider.provider_type === 'local_sink') {
    const db = await getDb();
    const sboxId = newId('sbox');
    await db.query(
      `INSERT INTO sandbox_messages (id, email_id, project_id, from_address, to_addresses, subject, html_body, text_body, headers)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)`,
      [
        sboxId,
        payload.emailId,
        payload.projectId,
        payload.from,
        payload.to,
        payload.subject,
        payload.html || null,
        payload.text || null,
        JSON.stringify({
          'X-SaffatMail-Email-Id': payload.emailId,
          'X-SaffatMail-Request-Id': payload.requestId,
          'X-SaffatMail-Provider': 'local_sink',
        }),
      ]
    );
    return {
      outcome: 'accepted',
      providerName: provider.name,
      providerMessageId: sboxId,
    };
  }

  if (provider.provider_type === 'smtp_relay') {
    const host = String(provider.config_public.smtpHost || env.EMAIL_PROVIDER_SMTP_HOST || '');
    const port = Number(provider.config_public.smtpPort || env.EMAIL_PROVIDER_SMTP_PORT || 587);
    const user = String(provider.config_public.smtpUser || env.EMAIL_PROVIDER_SMTP_USER || '');
    const pass = decryptedCreds.smtpPass || env.EMAIL_PROVIDER_SMTP_PASS || '';

    if (!host) {
      return {
        outcome: 'rejected',
        providerName: provider.name,
        reason: 'SMTP relay host is not configured.',
      };
    }

    const transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      requireTLS: port === 587,
      auth: user ? { user, pass } : undefined,
      connectionTimeout: 8000,
      greetingTimeout: 8000,
      socketTimeout: 12000,
    });

    try {
      const info = await transporter.sendMail({
        from: payload.from,
        to: payload.to,
        subject: payload.subject,
        html: payload.html || undefined,
        text: payload.text || undefined,
        headers: {
          'X-SaffatMail-Email-Id': payload.emailId,
          ...(payload.idempotencyKey ? { 'X-Idempotency-Key': payload.idempotencyKey } : {}),
        },
      });
      return {
        outcome: 'accepted',
        providerName: provider.name,
        providerMessageId: info.messageId,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'SMTP relay failure';
      if (/timeout|ETIMEDOUT/i.test(msg)) {
        return { outcome: 'uncertain_timeout', providerName: provider.name, reason: msg };
      }
      if (/4\d\d|ECONNREFUSED|EAI_AGAIN/i.test(msg)) {
        return { outcome: 'deferred', providerName: provider.name, reason: msg };
      }
      if (/550|554|rejected/i.test(msg)) {
        return { outcome: 'bounced', providerName: provider.name, reason: msg };
      }
      return { outcome: 'deferred', providerName: provider.name, reason: msg };
    }
  }

  // HTTP API Adapter (Resend / Postmark-compatible JSON API with Idempotency-Key)
  const apiUrl = String(provider.config_public.apiUrl || env.EMAIL_PROVIDER_API_URL || '');
  const apiKey = decryptedCreds.apiKey || env.EMAIL_PROVIDER_API_KEY || '';
  if (!apiUrl || !apiKey) {
    return {
      outcome: 'rejected',
      providerName: provider.name,
      reason: 'HTTP email provider API URL or API key is not configured.',
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'Idempotency-Key': payload.idempotencyKey || payload.emailId,
      },
      body: JSON.stringify({
        from: payload.from,
        to: payload.to,
        subject: payload.subject,
        html: payload.html || undefined,
        text: payload.text || undefined,
      }),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    const data = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (res.ok) {
      return {
        outcome: 'accepted',
        providerName: provider.name,
        providerMessageId: data.id || newId('http'),
      };
    }
    if (res.status === 429 || res.status >= 500) {
      return {
        outcome: 'deferred',
        providerName: provider.name,
        reason: data.message || `Provider returned HTTP ${res.status}`,
      };
    }
    return {
      outcome: 'rejected',
      providerName: provider.name,
      reason: data.message || `Provider rejected with HTTP ${res.status}`,
    };
  } catch (err) {
    clearTimeout(timeout);
    const msg = err instanceof Error ? err.message : 'HTTP provider timeout';
    if (err instanceof Error && err.name === 'AbortError') {
      return {
        outcome: 'uncertain_timeout',
        providerName: provider.name,
        reason: 'Provider request timed out after acceptance window; avoiding blind duplicate resend.',
      };
    }
    return { outcome: 'deferred', providerName: provider.name, reason: msg };
  }
}
