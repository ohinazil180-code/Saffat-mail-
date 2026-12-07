import { getDb, newId } from '../db/client.ts';
import {
  decryptSecret,
  encryptSecret,
  generateRandomToken,
  hashPassword,
  sha256Hex,
  signAccessToken,
  verifyPassword,
} from '../security/crypto.ts';
import { checkRateLimit } from '../security/rateLimit.ts';
import { createTotpSecret, verifyTotpCode } from '../security/totp.ts';
import { recordAuditLog, recordSecurityEvent } from './auditService.ts';
import { DomainError, slugify, type GlobalRole } from './tenantService.ts';

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  globalRole: GlobalRole;
  status: 'PENDING_VERIFICATION' | 'ACTIVE' | 'SUSPENDED';
  emailVerifiedAt: string | null;
  mfaEnabled: boolean;
}

export async function getPlatformBootstrapStatus(): Promise<{ hasOwner: boolean; userCount: number }> {
  const db = await getDb();
  const ownerRes = await db.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM users WHERE global_role = 'OWNER'`);
  const totalRes = await db.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM users`);
  return {
    hasOwner: Number(ownerRes.rows[0]?.cnt || '0') > 0,
    userCount: Number(totalRes.rows[0]?.cnt || '0'),
  };
}

export async function registerUser(params: {
  email: string;
  name: string;
  password: string;
  claimOwnerIfFirst?: boolean;
  ipAddress?: string;
  userAgent?: string;
}) {
  const db = await getDb();
  const normalizedEmail = params.email.trim().toLowerCase();

  const existing = await db.query<{ id: string }>(`SELECT id FROM users WHERE email = $1`, [normalizedEmail]);
  if (existing.rows.length > 0) {
    throw new DomainError(409, 'EMAIL_ALREADY_REGISTERED', 'An account with this email already exists.');
  }

  const passwordHash = await hashPassword(params.password);
  const rawVerificationToken = generateRandomToken(32);
  const verificationTokenHash = sha256Hex(rawVerificationToken);

  const result = await db.transaction(async (tx) => {
    const ownerCheck = await tx.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM users WHERE global_role = 'OWNER'`
    );
    const hasOwner = Number(ownerCheck.rows[0]?.cnt || '0') > 0;
    const assignedRole: GlobalRole = !hasOwner && params.claimOwnerIfFirst !== false ? 'OWNER' : 'DEVELOPER';

    const userId = newId('usr');
    await tx.query(
      `INSERT INTO users (id, email, name, password_hash, global_role, status)
       VALUES ($1, $2, $3, $4, $5, 'PENDING_VERIFICATION')`,
      [userId, normalizedEmail, params.name.trim(), passwordHash, assignedRole]
    );

    const orgId = newId('org');
    const orgSlug = `${slugify(params.name)}-${orgId.slice(-5)}`;
    await tx.query(
      `INSERT INTO organizations (id, name, slug) VALUES ($1, $2, $3)`,
      [orgId, `${params.name.trim()}'s Workspace`, orgSlug]
    );

    await tx.query(
      `INSERT INTO memberships (id, organization_id, user_id, role) VALUES ($1, $2, $3, 'OWNER')`,
      [newId('mem'), orgId, userId]
    );

    const projectId = newId('proj');
    await tx.query(
      `INSERT INTO projects (id, organization_id, name, slug, daily_quota_limit, monthly_quota_limit)
       VALUES ($1, $2, $3, $4, 250, 5000)`,
      [projectId, orgId, 'Default Project', `default-${projectId.slice(-5)}`]
    );

    const evtId = newId('evt');
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    await tx.query(
      `INSERT INTO email_verification_tokens (id, user_id, token_hash, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [evtId, userId, verificationTokenHash, expiresAt]
    );

    // Record verification email in local sandbox sink so developer can verify immediately in preview
    const verifyText = `Verify your SaffatMail account using token: ${rawVerificationToken}`;
    await tx.query(
      `INSERT INTO sandbox_messages (id, project_id, from_address, to_addresses, subject, html_body, text_body, headers)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
      [
        newId('sbox'),
        projectId,
        'auth@saffatmail.local',
        [normalizedEmail],
        'Verify your SaffatMail account',
        `<p>Welcome to SaffatMail, ${params.name.trim()}.</p><p>Your verification token is: <code>${rawVerificationToken}</code></p>`,
        verifyText,
        JSON.stringify({ 'X-SaffatMail-System': 'email-verification' }),
      ]
    );

    return { userId, orgId, projectId, assignedRole };
  });

  await recordSecurityEvent({
    userId: result.userId,
    eventType: 'auth.registered',
    ipAddress: params.ipAddress,
    userAgent: params.userAgent,
    metadata: { assignedRole: result.assignedRole },
  });

  return {
    userId: result.userId,
    email: normalizedEmail,
    name: params.name.trim(),
    globalRole: result.assignedRole,
    organizationId: result.orgId,
    defaultProjectId: result.projectId,
    // Surfaced in non-production preview response so verification can be tested cleanly without external SMTP
    previewVerificationToken: process.env.NODE_ENV === 'production' ? undefined : rawVerificationToken,
  };
}

export async function verifyEmailToken(rawToken: string, ipAddress?: string): Promise<{ email: string }> {
  const db = await getDb();
  const tokenHash = sha256Hex(rawToken.trim());

  const res = await db.query<{
    id: string;
    user_id: string;
    expires_at: string;
    used_at: string | null;
    email: string;
  }>(
    `SELECT evt.id, evt.user_id, evt.expires_at, evt.used_at, u.email
     FROM email_verification_tokens evt
     INNER JOIN users u ON u.id = evt.user_id
     WHERE evt.token_hash = $1`,
    [tokenHash]
  );

  if (res.rows.length === 0) {
    throw new DomainError(400, 'INVALID_VERIFICATION_TOKEN', 'Verification token is invalid.');
  }
  const row = res.rows[0];
  if (row.used_at) {
    throw new DomainError(400, 'TOKEN_ALREADY_USED', 'Verification token has already been used.');
  }
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    throw new DomainError(400, 'TOKEN_EXPIRED', 'Verification token has expired.');
  }

  await db.transaction(async (tx) => {
    await tx.query(`UPDATE email_verification_tokens SET used_at = NOW() WHERE id = $1`, [row.id]);
    await tx.query(
      `UPDATE users SET status = CASE WHEN status = 'PENDING_VERIFICATION' THEN 'ACTIVE' ELSE status END,
                        email_verified_at = COALESCE(email_verified_at, NOW()),
                        updated_at = NOW()
       WHERE id = $1`,
      [row.user_id]
    );
  });

  await recordSecurityEvent({
    userId: row.user_id,
    eventType: 'auth.email_verified',
    ipAddress,
  });

  return { email: row.email };
}

export async function loginUser(params: {
  email: string;
  password: string;
  totpCode?: string;
  ipAddress?: string;
  userAgent?: string;
}) {
  const db = await getDb();
  const normalizedEmail = params.email.trim().toLowerCase();

  // Progressive auth throttling per email + IP
  const throttle = checkRateLimit(`login:${normalizedEmail}:${params.ipAddress || 'unknown'}`, 10, 5 * 60_000);
  if (!throttle.allowed) {
    throw new DomainError(429, 'LOGIN_THROTTLED', 'Too many failed login attempts. Please wait before retrying.');
  }

  const res = await db.query<{
    id: string;
    email: string;
    name: string;
    password_hash: string;
    global_role: GlobalRole;
    status: 'PENDING_VERIFICATION' | 'ACTIVE' | 'SUSPENDED';
    email_verified_at: string | null;
    mfa_enabled: boolean;
    mfa_secret_encrypted: string | null;
  }>(
    `SELECT id, email, name, password_hash, global_role, status, email_verified_at, mfa_enabled, mfa_secret_encrypted
     FROM users WHERE email = $1`,
    [normalizedEmail]
  );

  if (res.rows.length === 0) {
    throw new DomainError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }

  const user = res.rows[0];
  const validPassword = await verifyPassword(user.password_hash, params.password);
  if (!validPassword) {
    await recordSecurityEvent({
      userId: user.id,
      eventType: 'auth.login_failed',
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      metadata: { reason: 'bad_password' },
    });
    throw new DomainError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }

  if (user.status === 'SUSPENDED') {
    throw new DomainError(403, 'ACCOUNT_SUSPENDED', 'Your account has been suspended. Contact support.');
  }

  if (user.status === 'PENDING_VERIFICATION') {
    throw new DomainError(403, 'EMAIL_NOT_VERIFIED', 'Please verify your email address before signing in.');
  }

  if (user.mfa_enabled) {
    if (!params.totpCode) {
      return {
        mfaRequired: true as const,
      };
    }
    if (!user.mfa_secret_encrypted) {
      throw new DomainError(500, 'MFA_MISCONFIGURED', 'MFA secret is missing.');
    }
    const secret = decryptSecret(user.mfa_secret_encrypted);
    if (!verifyTotpCode(secret, params.totpCode)) {
      await recordSecurityEvent({
        userId: user.id,
        eventType: 'auth.mfa_failed',
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
      });
      throw new DomainError(401, 'INVALID_MFA_CODE', 'Invalid authenticator code.');
    }
  }

  const sessionId = newId('ses');
  const rawRefreshToken = generateRandomToken(36);
  const refreshHash = sha256Hex(rawRefreshToken);
  const tokenFamily = newId('fam');
  const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();

  await db.query(
    `INSERT INTO sessions (id, user_id, refresh_token_hash, token_family, user_agent, ip_address, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [sessionId, user.id, refreshHash, tokenFamily, params.userAgent || null, params.ipAddress || null, expiresAt]
  );

  const accessToken = signAccessToken({
    sub: user.id,
    sid: sessionId,
    role: user.global_role,
  });

  await recordSecurityEvent({
    userId: user.id,
    eventType: 'auth.login_succeeded',
    ipAddress: params.ipAddress,
    userAgent: params.userAgent,
    metadata: { sessionId },
  });

  return {
    mfaRequired: false as const,
    accessToken,
    refreshToken: rawRefreshToken,
    sessionId,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      globalRole: user.global_role,
      status: user.status,
      emailVerifiedAt: user.email_verified_at,
      mfaEnabled: Boolean(user.mfa_enabled),
    } satisfies AuthenticatedUser,
  };
}

export async function rotateRefreshSession(rawRefreshToken: string, ipAddress?: string, userAgent?: string) {
  const db = await getDb();
  const hash = sha256Hex(rawRefreshToken);

  const res = await db.query<{
    id: string;
    user_id: string;
    token_family: string;
    expires_at: string;
    revoked_at: string | null;
    email: string;
    name: string;
    global_role: GlobalRole;
    status: 'PENDING_VERIFICATION' | 'ACTIVE' | 'SUSPENDED';
    email_verified_at: string | null;
    mfa_enabled: boolean;
  }>(
    `SELECT s.id, s.user_id, s.token_family, s.expires_at, s.revoked_at,
            u.email, u.name, u.global_role, u.status, u.email_verified_at, u.mfa_enabled
     FROM sessions s
     INNER JOIN users u ON u.id = s.user_id
     WHERE s.refresh_token_hash = $1`,
    [hash]
  );

  if (res.rows.length === 0) {
    throw new DomainError(401, 'INVALID_REFRESH_SESSION', 'Session is invalid.');
  }

  const row = res.rows[0];
  if (row.revoked_at) {
    // Reuse detection: revoke entire token family!
    await db.query(`UPDATE sessions SET revoked_at = NOW() WHERE token_family = $1 AND revoked_at IS NULL`, [
      row.token_family,
    ]);
    await recordSecurityEvent({
      userId: row.user_id,
      eventType: 'auth.refresh_reuse_detected',
      ipAddress,
      userAgent,
      metadata: { tokenFamily: row.token_family },
    });
    throw new DomainError(401, 'SESSION_REVOKED', 'Session has been revoked.');
  }

  if (new Date(row.expires_at).getTime() <= Date.now()) {
    throw new DomainError(401, 'SESSION_EXPIRED', 'Session has expired.');
  }

  if (row.status === 'SUSPENDED') {
    throw new DomainError(403, 'ACCOUNT_SUSPENDED', 'Account is suspended.');
  }

  const nextSessionId = newId('ses');
  const nextRawRefresh = generateRandomToken(36);
  const nextRefreshHash = sha256Hex(nextRawRefresh);
  const nextExpiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();

  await db.transaction(async (tx) => {
    await tx.query(`UPDATE sessions SET revoked_at = NOW() WHERE id = $1`, [row.id]);
    await tx.query(
      `INSERT INTO sessions (id, user_id, refresh_token_hash, token_family, user_agent, ip_address, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [nextSessionId, row.user_id, nextRefreshHash, row.token_family, userAgent || null, ipAddress || null, nextExpiresAt]
    );
  });

  const accessToken = signAccessToken({
    sub: row.user_id,
    sid: nextSessionId,
    role: row.global_role,
  });

  return {
    accessToken,
    refreshToken: nextRawRefresh,
    sessionId: nextSessionId,
    user: {
      id: row.user_id,
      email: row.email,
      name: row.name,
      globalRole: row.global_role,
      status: row.status,
      emailVerifiedAt: row.email_verified_at,
      mfaEnabled: Boolean(row.mfa_enabled),
    } satisfies AuthenticatedUser,
  };
}

export async function getAuthenticatedUserBySession(userId: string, sessionId: string): Promise<AuthenticatedUser | null> {
  const db = await getDb();
  const res = await db.query<{
    id: string;
    email: string;
    name: string;
    global_role: GlobalRole;
    status: 'PENDING_VERIFICATION' | 'ACTIVE' | 'SUSPENDED';
    email_verified_at: string | null;
    mfa_enabled: boolean;
    revoked_at: string | null;
    expires_at: string;
  }>(
    `SELECT u.id, u.email, u.name, u.global_role, u.status, u.email_verified_at, u.mfa_enabled,
            s.revoked_at, s.expires_at
     FROM users u
     INNER JOIN sessions s ON s.user_id = u.id
     WHERE u.id = $1 AND s.id = $2`,
    [userId, sessionId]
  );
  if (res.rows.length === 0) return null;
  const row = res.rows[0];
  if (row.revoked_at || new Date(row.expires_at).getTime() <= Date.now()) return null;
  if (row.status === 'SUSPENDED') return null;

  return {
    id: row.id,
    email: row.email,
    name: row.name,
    globalRole: row.global_role,
    status: row.status,
    emailVerifiedAt: row.email_verified_at,
    mfaEnabled: Boolean(row.mfa_enabled),
  };
}

export async function revokeSession(userId: string, sessionId: string): Promise<void> {
  const db = await getDb();
  await db.query(
    `UPDATE sessions SET revoked_at = NOW() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`,
    [sessionId, userId]
  );
}

export async function listUserSessionsAndHistory(userId: string) {
  const db = await getDb();
  const sessions = await db.query(
    `SELECT id, user_agent, ip_address, expires_at, revoked_at, last_active_at, created_at
     FROM sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 25`,
    [userId]
  );
  const events = await db.query(
    `SELECT id, event_type, ip_address, user_agent, metadata, created_at
     FROM security_events WHERE user_id = $1 ORDER BY created_at DESC LIMIT 30`,
    [userId]
  );
  return { sessions: sessions.rows, securityEvents: events.rows };
}

export async function requestPasswordReset(email: string, ipAddress?: string) {
  const db = await getDb();
  const normalized = email.trim().toLowerCase();
  const res = await db.query<{ id: string; name: string }>(`SELECT id, name FROM users WHERE email = $1`, [normalized]);
  if (res.rows.length === 0) {
    return { accepted: true };
  }
  const user = res.rows[0];
  const rawToken = generateRandomToken(32);
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();

  await db.query(
    `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, $4)`,
    [newId('prt'), user.id, tokenHash, expiresAt]
  );

  await db.query(
    `INSERT INTO sandbox_messages (id, from_address, to_addresses, subject, html_body, text_body, headers)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      newId('sbox'),
      'auth@saffatmail.local',
      [normalized],
      'Reset your SaffatMail password',
      `<p>Hello ${user.name},</p><p>Use this password reset token within 1 hour: <code>${rawToken}</code></p>`,
      `Use this password reset token within 1 hour: ${rawToken}`,
      JSON.stringify({ 'X-SaffatMail-System': 'password-reset' }),
    ]
  );

  await recordSecurityEvent({
    userId: user.id,
    eventType: 'auth.password_reset_requested',
    ipAddress,
  });

  return {
    accepted: true,
    previewResetToken: process.env.NODE_ENV === 'production' ? undefined : rawToken,
  };
}

export async function confirmPasswordReset(rawToken: string, newPassword: string, ipAddress?: string) {
  const db = await getDb();
  const tokenHash = sha256Hex(rawToken.trim());
  const res = await db.query<{ id: string; user_id: string; expires_at: string; used_at: string | null }>(
    `SELECT id, user_id, expires_at, used_at FROM password_reset_tokens WHERE token_hash = $1`,
    [tokenHash]
  );
  if (res.rows.length === 0) {
    throw new DomainError(400, 'INVALID_RESET_TOKEN', 'Password reset token is invalid.');
  }
  const row = res.rows[0];
  if (row.used_at || new Date(row.expires_at).getTime() <= Date.now()) {
    throw new DomainError(400, 'EXPIRED_RESET_TOKEN', 'Password reset token has expired or been used.');
  }

  const nextHash = await hashPassword(newPassword);
  await db.transaction(async (tx) => {
    await tx.query(`UPDATE password_reset_tokens SET used_at = NOW() WHERE id = $1`, [row.id]);
    await tx.query(`UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2`, [nextHash, row.user_id]);
    await tx.query(`UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`, [row.user_id]);
  });

  await recordSecurityEvent({
    userId: row.user_id,
    eventType: 'auth.password_reset_completed',
    ipAddress,
  });

  await recordAuditLog({
    actorId: row.user_id,
    action: 'user.password_reset',
    targetType: 'user',
    targetId: row.user_id,
    ipAddress,
  });
}

export async function setupMfaForUser(userId: string, email: string) {
  const db = await getDb();
  const { secretBase32, otpauthUrl } = createTotpSecret(email);
  const encrypted = encryptSecret(secretBase32);
  await db.query(`UPDATE users SET mfa_secret_encrypted = $1, updated_at = NOW() WHERE id = $2`, [
    encrypted,
    userId,
  ]);
  return { secretBase32, otpauthUrl };
}

export async function enableMfaForUser(userId: string, code: string) {
  const db = await getDb();
  const res = await db.query<{ mfa_secret_encrypted: string | null }>(
    `SELECT mfa_secret_encrypted FROM users WHERE id = $1`,
    [userId]
  );
  const encrypted = res.rows[0]?.mfa_secret_encrypted;
  if (!encrypted) {
    throw new DomainError(400, 'MFA_NOT_INITIALIZED', 'Start MFA setup before verifying a code.');
  }
  const secret = decryptSecret(encrypted);
  if (!verifyTotpCode(secret, code)) {
    throw new DomainError(400, 'INVALID_MFA_CODE', 'The verification code is incorrect.');
  }
  await db.query(`UPDATE users SET mfa_enabled = true, updated_at = NOW() WHERE id = $1`, [userId]);
  await recordSecurityEvent({ userId, eventType: 'auth.mfa_enabled' });
}

export async function disableMfaForUser(userId: string) {
  const db = await getDb();
  await db.query(
    `UPDATE users SET mfa_enabled = false, mfa_secret_encrypted = NULL, updated_at = NOW() WHERE id = $1`,
    [userId]
  );
  await recordSecurityEvent({ userId, eventType: 'auth.mfa_disabled' });
}
