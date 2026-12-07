import nodemailer from 'nodemailer';
import { getDb, newId } from '../db/client.ts';
import { decryptSecret, encryptSecret } from '../security/crypto.ts';
import { recordAuditLog } from './auditService.ts';
import { DomainError, type GlobalRole } from './tenantService.ts';

const GMAIL_SMTP_HOST = 'smtp.gmail.com';
const GMAIL_SMTP_PORT_TLS = 465;
const GMAIL_SMTP_PORT_STARTTLS = 587;

export interface GmailSmtpAccountRow {
  [key: string]: unknown;
  id: string;
  email_address: string;
  encrypted_app_password: string;
  sender_name: string;
  account_label: string | null;
  enabled: boolean;
  daily_limit: number;
  sent_today: number;
  quota_date: string;
  connection_status: string;
  last_success_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface GmailAccountPublicView {
  id: string;
  emailAddress: string;
  senderName: string;
  accountLabel: string | null;
  enabled: boolean;
  dailyLimit: number;
  sentToday: number;
  remainingToday: number;
  quotaDate: string;
  connectionStatus: string;
  lastSuccessAt: string | null;
  lastError: string | null;
  createdAt: string;
}

function getTodayUtcKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function toPublicView(row: GmailSmtpAccountRow, todayKey = getTodayUtcKey()): GmailAccountPublicView {
  const effectiveSent = row.quota_date === todayKey ? Number(row.sent_today) : 0;
  const limit = Number(row.daily_limit);
  return {
    id: row.id,
    emailAddress: row.email_address,
    senderName: row.sender_name,
    accountLabel: row.account_label,
    enabled: Boolean(row.enabled),
    dailyLimit: limit,
    sentToday: effectiveSent,
    remainingToday: Math.max(0, limit - effectiveSent),
    quotaDate: todayKey,
    connectionStatus: row.connection_status,
    lastSuccessAt: row.last_success_at,
    lastError: row.last_error,
    createdAt: row.created_at,
  };
}

function mapGmailSmtpError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (/535-5\.7\.8|InvalidSecondFactor|Application-specific password required/i.test(raw)) {
    return 'Gmail requires 2-Step Verification and a valid 16-character Gmail App Password.';
  }
  if (/535|Username and Password not accepted|Invalid login/i.test(raw)) {
    return 'Incorrect Gmail address or Gmail App Password.';
  }
  if (/550.*5\.4\.5|Daily user sending quota exceeded/i.test(raw)) {
    return 'Gmail daily sending quota reached for this account.';
  }
  if (/ETIMEDOUT|timeout/i.test(raw)) {
    return 'Connection to smtp.gmail.com timed out (check outbound port 465/587 availability on your host).';
  }
  if (/ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ENETUNREACH/i.test(raw)) {
    return 'Network connection to smtp.gmail.com failed or outbound SMTP port is blocked by hosting.';
  }
  return 'SMTP error while communicating with Gmail.';
}

function buildGmailTransport(emailAddress: string, appPassword: string, port = GMAIL_SMTP_PORT_TLS) {
  return nodemailer.createTransport({
    host: GMAIL_SMTP_HOST,
    port,
    secure: port === GMAIL_SMTP_PORT_TLS,
    requireTLS: port === GMAIL_SMTP_PORT_STARTTLS,
    auth: {
      user: emailAddress,
      pass: appPassword,
    },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 12000,
  });
}

export async function listGmailAccounts(): Promise<{
  accounts: GmailAccountPublicView[];
  summary: {
    totalAccounts: number;
    enabledAccounts: number;
    totalSentToday: number;
    totalDailyLimit: number;
    remainingEstimatedQuota: number;
  };
}> {
  const db = await getDb();
  const res = await db.query<GmailSmtpAccountRow>(
    `SELECT id, email_address, encrypted_app_password, sender_name, account_label, enabled,
            daily_limit, sent_today, quota_date, connection_status, last_success_at, last_error,
            created_at, updated_at
     FROM gmail_smtp_accounts
     ORDER BY created_at ASC`
  );
  const todayKey = getTodayUtcKey();
  const accounts = res.rows.map((r) => toPublicView(r, todayKey));
  const enabledAccounts = accounts.filter((a) => a.enabled);

  return {
    accounts,
    summary: {
      totalAccounts: accounts.length,
      enabledAccounts: enabledAccounts.length,
      totalSentToday: accounts.reduce((acc, a) => acc + a.sentToday, 0),
      totalDailyLimit: enabledAccounts.reduce((acc, a) => acc + a.dailyLimit, 0),
      remainingEstimatedQuota: enabledAccounts.reduce((acc, a) => acc + a.remainingToday, 0),
    },
  };
}

export async function createGmailAccount(params: {
  actorId: string;
  actorEmail: string;
  actorRole: GlobalRole;
  emailAddress: string;
  appPassword: string;
  senderName?: string;
  accountLabel?: string;
  dailyLimit?: number;
}): Promise<GmailAccountPublicView> {
  if (!['OWNER', 'ADMIN'].includes(params.actorRole)) {
    throw new DomainError(403, 'ADMIN_REQUIRED', 'Administrator privileges required.');
  }

  const normalizedEmail = params.emailAddress.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    throw new DomainError(422, 'INVALID_EMAIL', 'Provide a valid Gmail email address.');
  }
  const cleanPassword = params.appPassword.replace(/\s+/g, '').trim();
  if (cleanPassword.length < 8) {
    throw new DomainError(422, 'INVALID_APP_PASSWORD', 'Provide a valid Gmail App Password.');
  }

  const senderName = params.senderName?.trim() || 'SaffatMail';
  const dailyLimit = Math.min(Math.max(Number(params.dailyLimit || 400), 1), 2000);
  const encrypted = encryptSecret(cleanPassword);
  const id = newId('gmail');
  const todayKey = getTodayUtcKey();

  const db = await getDb();
  const existing = await db.query<{ id: string }>(
    `SELECT id FROM gmail_smtp_accounts WHERE email_address = $1`,
    [normalizedEmail]
  );
  if (existing.rows.length > 0) {
    throw new DomainError(409, 'GMAIL_ACCOUNT_EXISTS', 'This Gmail address is already connected.');
  }

  const inserted = await db.query<GmailSmtpAccountRow>(
    `INSERT INTO gmail_smtp_accounts (
       id, email_address, encrypted_app_password, sender_name, account_label, enabled,
       daily_limit, sent_today, quota_date, connection_status
     ) VALUES ($1, $2, $3, $4, $5, true, $6, 0, $7, 'untested')
     RETURNING *`,
    [id, normalizedEmail, encrypted, senderName, params.accountLabel?.trim() || null, dailyLimit, todayKey]
  );

  await recordAuditLog({
    actorId: params.actorId,
    actorEmail: params.actorEmail,
    action: 'admin.gmail_account_added',
    targetType: 'gmail_smtp_account',
    targetId: id,
    metadata: { emailAddress: normalizedEmail, dailyLimit },
  });

  return toPublicView(inserted.rows[0], todayKey);
}

export async function updateGmailAccount(params: {
  actorId: string;
  actorEmail: string;
  actorRole: GlobalRole;
  accountId: string;
  senderName?: string;
  accountLabel?: string | null;
  enabled?: boolean;
  dailyLimit?: number;
  appPassword?: string;
}): Promise<GmailAccountPublicView> {
  if (!['OWNER', 'ADMIN'].includes(params.actorRole)) {
    throw new DomainError(403, 'ADMIN_REQUIRED', 'Administrator privileges required.');
  }

  const db = await getDb();
  const existing = await db.query<GmailSmtpAccountRow>(
    `SELECT * FROM gmail_smtp_accounts WHERE id = $1`,
    [params.accountId]
  );
  if (existing.rows.length === 0) {
    throw new DomainError(404, 'GMAIL_ACCOUNT_NOT_FOUND', 'Gmail SMTP account not found.');
  }
  const cur = existing.rows[0];

  const nextSenderName =
    params.senderName !== undefined ? params.senderName.trim() || 'SaffatMail' : cur.sender_name;
  const nextLabel = params.accountLabel !== undefined ? params.accountLabel?.trim() || null : cur.account_label;
  const nextEnabled = params.enabled !== undefined ? params.enabled : cur.enabled;
  const nextLimit =
    params.dailyLimit !== undefined ? Math.min(Math.max(Number(params.dailyLimit), 1), 2000) : Number(cur.daily_limit);
  const nextEncrypted =
    params.appPassword && params.appPassword.replace(/\s+/g, '').trim().length > 0
      ? encryptSecret(params.appPassword.replace(/\s+/g, '').trim())
      : cur.encrypted_app_password;

  const updated = await db.query<GmailSmtpAccountRow>(
    `UPDATE gmail_smtp_accounts
     SET sender_name = $1, account_label = $2, enabled = $3, daily_limit = $4,
         encrypted_app_password = $5, updated_at = NOW()
     WHERE id = $6
     RETURNING *`,
    [nextSenderName, nextLabel, nextEnabled, nextLimit, nextEncrypted, params.accountId]
  );

  await recordAuditLog({
    actorId: params.actorId,
    actorEmail: params.actorEmail,
    action: 'admin.gmail_account_updated',
    targetType: 'gmail_smtp_account',
    targetId: params.accountId,
    metadata: { enabled: nextEnabled, dailyLimit: nextLimit },
  });

  return toPublicView(updated.rows[0]);
}

export async function deleteGmailAccount(params: {
  actorId: string;
  actorEmail: string;
  actorRole: GlobalRole;
  accountId: string;
}): Promise<void> {
  if (!['OWNER', 'ADMIN'].includes(params.actorRole)) {
    throw new DomainError(403, 'ADMIN_REQUIRED', 'Administrator privileges required.');
  }
  const db = await getDb();
  const res = await db.query<{ id: string; email_address: string }>(
    `DELETE FROM gmail_smtp_accounts WHERE id = $1 RETURNING id, email_address`,
    [params.accountId]
  );
  if (res.rows.length === 0) {
    throw new DomainError(404, 'GMAIL_ACCOUNT_NOT_FOUND', 'Gmail SMTP account not found.');
  }

  await recordAuditLog({
    actorId: params.actorId,
    actorEmail: params.actorEmail,
    action: 'admin.gmail_account_deleted',
    targetType: 'gmail_smtp_account',
    targetId: params.accountId,
    metadata: { emailAddress: res.rows[0].email_address },
  });
}

export async function testGmailAccountConnection(params: {
  actorId: string;
  actorEmail: string;
  actorRole: GlobalRole;
  accountId: string;
  sendTestTo?: string;
}): Promise<{ ok: boolean; message: string; messageId?: string }> {
  if (!['OWNER', 'ADMIN'].includes(params.actorRole)) {
    throw new DomainError(403, 'ADMIN_REQUIRED', 'Administrator privileges required.');
  }

  const db = await getDb();
  const res = await db.query<GmailSmtpAccountRow>(
    `SELECT * FROM gmail_smtp_accounts WHERE id = $1`,
    [params.accountId]
  );
  if (res.rows.length === 0) {
    throw new DomainError(404, 'GMAIL_ACCOUNT_NOT_FOUND', 'Gmail SMTP account not found.');
  }
  const account = res.rows[0];

  let appPassword: string;
  try {
    appPassword = decryptSecret(account.encrypted_app_password);
  } catch {
    await db.query(
      `UPDATE gmail_smtp_accounts SET connection_status = 'error', last_error = $1, updated_at = NOW() WHERE id = $2`,
      ['Stored App Password could not be decrypted with current DATA_ENCRYPTION_KEY.', account.id]
    );
    return {
      ok: false,
      message: 'Stored App Password could not be decrypted with current DATA_ENCRYPTION_KEY.',
    };
  }

  let transport = buildGmailTransport(account.email_address, appPassword, GMAIL_SMTP_PORT_TLS);
  try {
    try {
      await transport.verify();
    } catch {
      // Retry STARTTLS port 587 if SSL port 465 is blocked/refused
      transport = buildGmailTransport(account.email_address, appPassword, GMAIL_SMTP_PORT_STARTTLS);
      await transport.verify();
    }

    let messageId: string | undefined;
    if (params.sendTestTo && params.sendTestTo.trim().length > 0) {
      const info = await transport.sendMail({
        from: `"${account.sender_name.replace(/"/g, '')}" <${account.email_address}>`,
        to: params.sendTestTo.trim(),
        subject: 'SaffatMail Gmail SMTP Connection Test',
        html: `<p>Your Gmail SMTP account (<strong>${account.email_address}</strong>) is connected and verified via SaffatMail.</p>`,
        text: `Your Gmail SMTP account (${account.email_address}) is connected and verified via SaffatMail.`,
      });
      messageId = info.messageId;
    }

    await db.query(
      `UPDATE gmail_smtp_accounts
       SET connection_status = 'connected', last_success_at = NOW(), last_error = NULL, updated_at = NOW()
       WHERE id = $1`,
      [account.id]
    );

    await recordAuditLog({
      actorId: params.actorId,
      actorEmail: params.actorEmail,
      action: 'admin.gmail_account_tested',
      targetType: 'gmail_smtp_account',
      targetId: account.id,
      metadata: { ok: true, sentTest: Boolean(params.sendTestTo) },
    });

    return {
      ok: true,
      message: params.sendTestTo
        ? `Connected to smtp.gmail.com and sent test email to ${params.sendTestTo.trim()}.`
        : 'Successfully connected and authenticated with smtp.gmail.com.',
      messageId,
    };
  } catch (err) {
    const safeReason = mapGmailSmtpError(err);
    await db.query(
      `UPDATE gmail_smtp_accounts
       SET connection_status = 'error', last_error = $1, updated_at = NOW()
       WHERE id = $2`,
      [safeReason, account.id]
    );
    await recordAuditLog({
      actorId: params.actorId,
      actorEmail: params.actorEmail,
      action: 'admin.gmail_account_tested',
      targetType: 'gmail_smtp_account',
      targetId: account.id,
      metadata: { ok: false, reason: safeReason },
    });
    return { ok: false, message: safeReason };
  } finally {
    transport.close();
  }
}

export async function selectAndReserveGmailAccount(
  preferredAccountId?: string | null
): Promise<GmailSmtpAccountRow | null> {
  const db = await getDb();
  const todayKey = getTodayUtcKey();

  return db.transaction(async (tx) => {
    // Roll over stale daily counters atomically for enabled accounts
    await tx.query(
      `UPDATE gmail_smtp_accounts
       SET sent_today = 0,
           quota_date = $1,
           connection_status = CASE WHEN connection_status = 'quota_reached' THEN 'connected' ELSE connection_status END,
           updated_at = NOW()
       WHERE quota_date <> $1`,
      [todayKey]
    );

    const specificId =
      preferredAccountId && preferredAccountId !== 'auto' ? preferredAccountId.trim() : null;

    const querySql = specificId
      ? `SELECT * FROM gmail_smtp_accounts
         WHERE id = $1 AND enabled = true AND sent_today < daily_limit
         FOR UPDATE`
      : `SELECT * FROM gmail_smtp_accounts
         WHERE enabled = true AND sent_today < daily_limit
         ORDER BY sent_today ASC, last_success_at ASC NULLS FIRST
         LIMIT 1
         FOR UPDATE SKIP LOCKED`;

    const res = await tx.query<GmailSmtpAccountRow>(querySql, specificId ? [specificId] : []);
    if (res.rows.length === 0) {
      return null;
    }

    const chosen = res.rows[0];
    const nextSent = Number(chosen.sent_today) + 1;
    const nextStatus = nextSent >= Number(chosen.daily_limit) ? 'quota_reached' : chosen.connection_status;

    const updated = await tx.query<GmailSmtpAccountRow>(
      `UPDATE gmail_smtp_accounts
       SET sent_today = $1, quota_date = $2, connection_status = $3, updated_at = NOW()
       WHERE id = $4
       RETURNING *`,
      [nextSent, todayKey, nextStatus, chosen.id]
    );

    return updated.rows[0];
  });
}

export async function deliverViaGmailPool(payload: {
  emailId: string;
  to: string[];
  subject: string;
  html?: string | null;
  text?: string | null;
  idempotencyKey?: string | null;
  preferredGmailAccountId?: string | null;
  senderNameOverride?: string | null;
}): Promise<{
  outcome: 'accepted' | 'deferred' | 'bounced' | 'rejected' | 'uncertain_timeout';
  providerName: string;
  providerMessageId?: string;
  reason?: string;
}> {
  const account = await selectAndReserveGmailAccount(payload.preferredGmailAccountId);
  if (!account) {
    return {
      outcome: 'deferred',
      providerName: 'Gmail SMTP Pool',
      reason: 'No enabled Gmail SMTP account with remaining estimated daily quota is available.',
    };
  }

  let appPassword: string;
  try {
    appPassword = decryptSecret(account.encrypted_app_password);
  } catch {
    return {
      outcome: 'rejected',
      providerName: `Gmail (${account.email_address})`,
      reason: 'Gmail App Password could not be decrypted with current DATA_ENCRYPTION_KEY.',
    };
  }

  const displayName = (payload.senderNameOverride?.trim() || account.sender_name || 'SaffatMail').replace(
    /["\r\n]/g,
    ''
  );
  const transport = buildGmailTransport(account.email_address, appPassword, GMAIL_SMTP_PORT_TLS);
  const db = await getDb();

  try {
    const info = await transport.sendMail({
      from: `"${displayName}" <${account.email_address}>`,
      to: payload.to,
      subject: payload.subject,
      html: payload.html || undefined,
      text: payload.text || undefined,
      headers: {
        'X-SaffatMail-Email-Id': payload.emailId,
        ...(payload.idempotencyKey ? { 'X-Idempotency-Key': payload.idempotencyKey } : {}),
      },
    });

    await db.query(
      `UPDATE gmail_smtp_accounts
       SET connection_status = CASE WHEN sent_today >= daily_limit THEN 'quota_reached' ELSE 'connected' END,
           last_success_at = NOW(),
           last_error = NULL,
           updated_at = NOW()
       WHERE id = $1`,
      [account.id]
    );

    return {
      outcome: 'accepted',
      providerName: `Gmail (${account.email_address})`,
      providerMessageId: info.messageId,
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Gmail SMTP error';
    const safeReason = mapGmailSmtpError(err);
    const isQuotaHit = /550.*5\.4\.5|Daily user sending quota exceeded/i.test(rawMsg);

    await db.query(
      `UPDATE gmail_smtp_accounts
       SET connection_status = $1, last_error = $2, updated_at = NOW()
       WHERE id = $3`,
      [isQuotaHit ? 'quota_reached' : 'error', safeReason, account.id]
    );

    if (/timeout|ETIMEDOUT/i.test(rawMsg)) {
      return {
        outcome: 'uncertain_timeout',
        providerName: `Gmail (${account.email_address})`,
        reason: safeReason,
      };
    }
    if (/550|553|554|Invalid recipient/i.test(rawMsg) && !isQuotaHit) {
      return {
        outcome: 'bounced',
        providerName: `Gmail (${account.email_address})`,
        reason: safeReason,
      };
    }
    return {
      outcome: 'deferred',
      providerName: `Gmail (${account.email_address})`,
      reason: safeReason,
    };
  } finally {
    transport.close();
  }
}
