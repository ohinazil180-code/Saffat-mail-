import { getDb, newId } from '../db/client.ts';
import { encryptSecret } from '../security/crypto.ts';
import { recordAuditLog } from './auditService.ts';
import { retryProjectEmail } from './emailPipelineService.ts';
import { DomainError, type GlobalRole } from './tenantService.ts';

export function assertPlatformAdmin(role: GlobalRole, ownerOnly = false) {
  if (ownerOnly && role !== 'OWNER') {
    throw new DomainError(403, 'OWNER_REQUIRED', 'Only the Platform Owner can perform this action.');
  }
  if (!['OWNER', 'ADMIN'].includes(role)) {
    throw new DomainError(403, 'ADMIN_REQUIRED', 'Platform administrator privileges are required.');
  }
}

export async function getAdminOverview() {
  const db = await getDb();
  const [users, orgs, projects, emailsByStatus, queueStats, providers] = await Promise.all([
    db.query<{ total: string; suspended: string }>(
      `SELECT COUNT(*)::text AS total, COUNT(*) FILTER (WHERE status = 'SUSPENDED')::text AS suspended FROM users`
    ),
    db.query<{ total: string }>(`SELECT COUNT(*)::text AS total FROM organizations`),
    db.query<{ total: string }>(`SELECT COUNT(*)::text AS total FROM projects`),
    db.query<{ status: string; cnt: string }>(`SELECT status, COUNT(*)::text AS cnt FROM emails GROUP BY status`),
    db.query<{ status: string; cnt: string }>(`SELECT status, COUNT(*)::text AS cnt FROM queue_jobs GROUP BY status`),
    db.query(
      `SELECT id, name, provider_type, is_active, config_public, updated_at FROM provider_accounts ORDER BY created_at ASC`
    ),
  ]);

  return {
    users: {
      total: Number(users.rows[0]?.total || '0'),
      suspended: Number(users.rows[0]?.suspended || '0'),
    },
    organizations: Number(orgs.rows[0]?.total || '0'),
    projects: Number(projects.rows[0]?.total || '0'),
    emailsByStatus: emailsByStatus.rows.map((r) => ({ status: r.status, count: Number(r.cnt) })),
    queueStats: queueStats.rows.map((r) => ({ status: r.status, count: Number(r.cnt) })),
    providers: providers.rows,
  };
}

export async function listAdminUsers() {
  const db = await getDb();
  const res = await db.query(
    `SELECT id, email, name, global_role, status, email_verified_at, mfa_enabled, created_at
     FROM users ORDER BY created_at DESC LIMIT 100`
  );
  return res.rows;
}

export async function moderateUser(params: {
  actorId: string;
  actorEmail: string;
  actorRole: GlobalRole;
  targetUserId: string;
  status?: 'ACTIVE' | 'SUSPENDED';
  globalRole?: GlobalRole;
}) {
  assertPlatformAdmin(params.actorRole, Boolean(params.globalRole));
  const db = await getDb();
  const targetRes = await db.query<{ id: string; email: string; global_role: GlobalRole }>(
    `SELECT id, email, global_role FROM users WHERE id = $1`,
    [params.targetUserId]
  );
  if (targetRes.rows.length === 0) {
    throw new DomainError(404, 'USER_NOT_FOUND', 'Target user not found.');
  }
  const target = targetRes.rows[0];
  if (target.global_role === 'OWNER' && params.actorRole !== 'OWNER') {
    throw new DomainError(403, 'CANNOT_MODERATE_OWNER', 'Administrators cannot moderate the Platform Owner.');
  }

  if (params.status) {
    await db.query(`UPDATE users SET status = $1, updated_at = NOW() WHERE id = $2`, [params.status, target.id]);
    if (params.status === 'SUSPENDED') {
      await db.query(`UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`, [target.id]);
    }
  }
  if (params.globalRole) {
    await db.query(`UPDATE users SET global_role = $1, updated_at = NOW() WHERE id = $2`, [
      params.globalRole,
      target.id,
    ]);
  }

  await recordAuditLog({
    actorId: params.actorId,
    actorEmail: params.actorEmail,
    action: 'admin.user_moderated',
    targetType: 'user',
    targetId: target.id,
    metadata: { status: params.status, globalRole: params.globalRole },
  });
}

export async function listAdminProjects() {
  const db = await getDb();
  const res = await db.query(
    `SELECT p.id, p.name, p.slug, p.daily_quota_limit, p.monthly_quota_limit, p.suspended, p.created_at,
            o.name AS organization_name
     FROM projects p
     INNER JOIN organizations o ON o.id = p.organization_id
     ORDER BY p.created_at DESC LIMIT 100`
  );
  return res.rows;
}

export async function updateProjectQuotaPolicy(params: {
  actorId: string;
  actorEmail: string;
  actorRole: GlobalRole;
  projectId: string;
  dailyQuotaLimit: number;
  monthlyQuotaLimit: number;
  suspended?: boolean;
}) {
  assertPlatformAdmin(params.actorRole, true);
  const db = await getDb();
  const res = await db.query(
    `UPDATE projects
     SET daily_quota_limit = $1, monthly_quota_limit = $2,
         suspended = COALESCE($3, suspended), updated_at = NOW()
     WHERE id = $4 RETURNING id`,
    [params.dailyQuotaLimit, params.monthlyQuotaLimit, params.suspended ?? null, params.projectId]
  );
  if (res.rows.length === 0) {
    throw new DomainError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
  }

  await recordAuditLog({
    actorId: params.actorId,
    actorEmail: params.actorEmail,
    action: 'admin.project_quota_updated',
    targetType: 'project',
    targetId: params.projectId,
    metadata: {
      dailyQuotaLimit: params.dailyQuotaLimit,
      monthlyQuotaLimit: params.monthlyQuotaLimit,
      suspended: params.suspended,
    },
  });
}

export async function upsertProviderAccount(params: {
  actorId: string;
  actorEmail: string;
  actorRole: GlobalRole;
  name: string;
  providerType: 'local_sink' | 'smtp_relay' | 'http_api';
  isActive: boolean;
  configPublic: Record<string, unknown>;
  secretCredentials?: Record<string, string>;
}) {
  assertPlatformAdmin(params.actorRole, true);
  const db = await getDb();
  const encryptedCreds = params.secretCredentials ? encryptSecret(JSON.stringify(params.secretCredentials)) : null;

  await db.transaction(async (tx) => {
    if (params.isActive) {
      await tx.query(`UPDATE provider_accounts SET is_active = false`);
    }
    await tx.query(
      `INSERT INTO provider_accounts (id, name, provider_type, is_active, config_public, credentials_encrypted)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6)
       ON CONFLICT (name) DO UPDATE
       SET provider_type = EXCLUDED.provider_type,
           is_active = EXCLUDED.is_active,
           config_public = EXCLUDED.config_public,
           credentials_encrypted = COALESCE(EXCLUDED.credentials_encrypted, provider_accounts.credentials_encrypted),
           updated_at = NOW()`,
      [newId('prov'), params.name.trim(), params.providerType, params.isActive, JSON.stringify(params.configPublic), encryptedCreds]
    );
  });

  await recordAuditLog({
    actorId: params.actorId,
    actorEmail: params.actorEmail,
    action: 'admin.provider_upserted',
    targetType: 'provider_account',
    targetId: params.name.trim(),
    metadata: { providerType: params.providerType, isActive: params.isActive },
  });
}

export async function listDeadLetterJobs(actorRole: GlobalRole) {
  assertPlatformAdmin(actorRole, false);
  const db = await getDb();
  const res = await db.query(
    `SELECT id, queue_name, job_key, payload, status, attempts, max_attempts, last_error, created_at, updated_at
     FROM queue_jobs
     WHERE status = 'dead_letter'
     ORDER BY updated_at DESC LIMIT 50`
  );
  return res.rows;
}

export async function replayDeadLetterJob(params: {
  actorId: string;
  actorEmail: string;
  actorRole: GlobalRole;
  jobId: string;
}) {
  assertPlatformAdmin(params.actorRole, false);
  const db = await getDb();
  const res = await db.query<{ id: string; payload: { emailId: string; projectId: string } }>(
    `SELECT id, payload FROM queue_jobs WHERE id = $1 AND status = 'dead_letter'`,
    [params.jobId]
  );
  if (res.rows.length === 0) {
    throw new DomainError(404, 'DLQ_JOB_NOT_FOUND', 'Dead-letter job not found.');
  }
  const job = res.rows[0];
  await db.query(`UPDATE queue_jobs SET status = 'completed', updated_at = NOW() WHERE id = $1`, [job.id]);
  await retryProjectEmail({
    projectId: job.payload.projectId,
    emailId: job.payload.emailId,
  });

  await recordAuditLog({
    actorId: params.actorId,
    actorEmail: params.actorEmail,
    action: 'admin.dlq_replayed',
    targetType: 'queue_job',
    targetId: job.id,
    metadata: { emailId: job.payload.emailId, projectId: job.payload.projectId },
  });
}

export async function listAuditLogs(actorRole: GlobalRole) {
  assertPlatformAdmin(actorRole, false);
  const db = await getDb();
  const res = await db.query(
    `SELECT id, actor_id, actor_email, action, target_type, target_id, metadata, ip_address, created_at
     FROM audit_logs ORDER BY created_at DESC LIMIT 100`
  );
  return res.rows;
}

export async function listSandboxMessages(projectId?: string) {
  const db = await getDb();
  if (projectId) {
    const res = await db.query(
      `SELECT id, email_id, project_id, from_address, to_addresses, subject, html_body, text_body, headers, created_at
       FROM sandbox_messages WHERE project_id = $1 ORDER BY created_at DESC LIMIT 40`,
      [projectId]
    );
    return res.rows;
  }
  const res = await db.query(
    `SELECT id, email_id, project_id, from_address, to_addresses, subject, html_body, text_body, headers, created_at
     FROM sandbox_messages ORDER BY created_at DESC LIMIT 40`
  );
  return res.rows;
}
