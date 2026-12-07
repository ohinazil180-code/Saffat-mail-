import { getDb, newId } from '../db/client.ts';
import {
  generateApiKeyMaterial,
  generateSmtpCredentialMaterial,
  hashApiKey,
  verifyPassword,
} from '../security/crypto.ts';
import { recordAuditLog } from './auditService.ts';
import { assertProjectAccess, DomainError } from './tenantService.ts';

export async function listApiKeys(userId: string, projectId: string) {
  await assertProjectAccess(userId, projectId);
  const db = await getDb();
  const res = await db.query(
    `SELECT id, project_id, name, key_prefix, scopes, expires_at, revoked_at, last_used_at, created_at
     FROM api_keys
     WHERE project_id = $1
     ORDER BY created_at DESC`,
    [projectId]
  );
  return res.rows;
}

export async function createApiKey(params: {
  userId: string;
  userEmail: string;
  projectId: string;
  name: string;
  scopes?: string[];
  expiresInDays?: number;
}) {
  await assertProjectAccess(params.userId, params.projectId, ['OWNER', 'ADMIN', 'DEVELOPER']);
  const db = await getDb();
  const { fullKey, keyPrefix, keyHash } = generateApiKeyMaterial();
  const id = newId('key');
  const scopes = params.scopes && params.scopes.length > 0 ? params.scopes : ['emails:send', 'emails:read'];
  const expiresAt = params.expiresInDays
    ? new Date(Date.now() + params.expiresInDays * 24 * 60 * 60 * 1000).toISOString()
    : null;

  await db.query(
    `INSERT INTO api_keys (id, project_id, name, key_prefix, key_hash, scopes, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [id, params.projectId, params.name.trim(), keyPrefix, keyHash, scopes, expiresAt]
  );

  await recordAuditLog({
    actorId: params.userId,
    actorEmail: params.userEmail,
    action: 'api_key.created',
    targetType: 'api_key',
    targetId: id,
    metadata: { projectId: params.projectId, keyPrefix, scopes },
  });

  // Returned once upon creation; never stored in plaintext or returned again
  return {
    id,
    project_id: params.projectId,
    name: params.name.trim(),
    key_prefix: keyPrefix,
    scopes,
    expires_at: expiresAt,
    secret_key: fullKey,
  };
}

export async function revokeApiKey(userId: string, userEmail: string, projectId: string, keyId: string) {
  await assertProjectAccess(userId, projectId, ['OWNER', 'ADMIN', 'DEVELOPER']);
  const db = await getDb();
  const res = await db.query(
    `UPDATE api_keys SET revoked_at = NOW() WHERE id = $1 AND project_id = $2 AND revoked_at IS NULL RETURNING id`,
    [keyId, projectId]
  );
  if (res.rows.length === 0) {
    throw new DomainError(404, 'API_KEY_NOT_FOUND', 'API key not found or already revoked.');
  }
  await recordAuditLog({
    actorId: userId,
    actorEmail: userEmail,
    action: 'api_key.revoked',
    targetType: 'api_key',
    targetId: keyId,
    metadata: { projectId },
  });
}

export async function authenticateApiKey(rawKey: string) {
  const db = await getDb();
  const keyHash = hashApiKey(rawKey.trim());
  const res = await db.query<{
    id: string;
    project_id: string;
    scopes: string[];
    expires_at: string | null;
    revoked_at: string | null;
    project_suspended: boolean;
    organization_suspended: boolean;
    daily_quota_limit: number;
    monthly_quota_limit: number;
    retention_days: number;
  }>(
    `SELECT ak.id, ak.project_id, ak.scopes, ak.expires_at, ak.revoked_at,
            p.suspended AS project_suspended, o.suspended AS organization_suspended,
            p.daily_quota_limit, p.monthly_quota_limit, p.retention_days
     FROM api_keys ak
     INNER JOIN projects p ON p.id = ak.project_id
     INNER JOIN organizations o ON o.id = p.organization_id
     WHERE ak.key_hash = $1`,
    [keyHash]
  );

  if (res.rows.length === 0) return null;
  const row = res.rows[0];
  if (row.revoked_at) return null;
  if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) return null;

  await db.query(`UPDATE api_keys SET last_used_at = NOW() WHERE id = $1`, [row.id]);
  return row;
}

export async function listSmtpCredentials(userId: string, projectId: string) {
  await assertProjectAccess(userId, projectId);
  const db = await getDb();
  const res = await db.query(
    `SELECT id, project_id, label, username, expires_at, revoked_at, last_used_at, created_at
     FROM smtp_credentials
     WHERE project_id = $1
     ORDER BY created_at DESC`,
    [projectId]
  );
  return res.rows;
}

export async function createSmtpCredential(params: {
  userId: string;
  userEmail: string;
  projectId: string;
  label: string;
  expiresInDays?: number;
}) {
  await assertProjectAccess(params.userId, params.projectId, ['OWNER', 'ADMIN', 'DEVELOPER']);
  const db = await getDb();
  const { username, secret, secretHash } = await generateSmtpCredentialMaterial();
  const id = newId('smtp');
  const expiresAt = params.expiresInDays
    ? new Date(Date.now() + params.expiresInDays * 24 * 60 * 60 * 1000).toISOString()
    : null;

  await db.query(
    `INSERT INTO smtp_credentials (id, project_id, label, username, secret_hash, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [id, params.projectId, params.label.trim(), username, secretHash, expiresAt]
  );

  await recordAuditLog({
    actorId: params.userId,
    actorEmail: params.userEmail,
    action: 'smtp_credential.created',
    targetType: 'smtp_credential',
    targetId: id,
    metadata: { projectId: params.projectId, username },
  });

  return {
    id,
    project_id: params.projectId,
    label: params.label.trim(),
    username,
    password: secret,
    expires_at: expiresAt,
  };
}

export async function revokeSmtpCredential(userId: string, userEmail: string, projectId: string, credId: string) {
  await assertProjectAccess(userId, projectId, ['OWNER', 'ADMIN', 'DEVELOPER']);
  const db = await getDb();
  const res = await db.query(
    `UPDATE smtp_credentials SET revoked_at = NOW() WHERE id = $1 AND project_id = $2 AND revoked_at IS NULL RETURNING id`,
    [credId, projectId]
  );
  if (res.rows.length === 0) {
    throw new DomainError(404, 'SMTP_CREDENTIAL_NOT_FOUND', 'SMTP credential not found or already revoked.');
  }
  await recordAuditLog({
    actorId: userId,
    actorEmail: userEmail,
    action: 'smtp_credential.revoked',
    targetType: 'smtp_credential',
    targetId: credId,
    metadata: { projectId },
  });
}

export async function authenticateSmtpCredential(username: string, password: string) {
  const db = await getDb();
  const res = await db.query<{
    id: string;
    project_id: string;
    secret_hash: string;
    expires_at: string | null;
    revoked_at: string | null;
    project_suspended: boolean;
    organization_suspended: boolean;
  }>(
    `SELECT sc.id, sc.project_id, sc.secret_hash, sc.expires_at, sc.revoked_at,
            p.suspended AS project_suspended, o.suspended AS organization_suspended
     FROM smtp_credentials sc
     INNER JOIN projects p ON p.id = sc.project_id
     INNER JOIN organizations o ON o.id = p.organization_id
     WHERE sc.username = $1`,
    [username.trim()]
  );

  if (res.rows.length === 0) return null;
  const row = res.rows[0];
  if (row.revoked_at) return null;
  if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) return null;
  if (row.project_suspended || row.organization_suspended) return null;

  const valid = await verifyPassword(row.secret_hash, password);
  if (!valid) return null;

  await db.query(`UPDATE smtp_credentials SET last_used_at = NOW() WHERE id = $1`, [row.id]);
  return {
    credentialId: row.id,
    projectId: row.project_id,
  };
}
