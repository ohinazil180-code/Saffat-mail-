import { getDb, newId } from '../db/client.ts';
import { recordAuditLog } from './auditService.ts';

export type GlobalRole = 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'USER';
export type MembershipRole = 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'MEMBER';

export class DomainError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface ProjectContext {
  projectId: string;
  organizationId: string;
  projectName: string;
  projectSlug: string;
  organizationName: string;
  dailyQuotaLimit: number;
  monthlyQuotaLimit: number;
  projectSuspended: boolean;
  organizationSuspended: boolean;
  retentionDays: number;
  membershipRole: MembershipRole;
}

export function slugify(input: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || 'workspace';
}

export async function listUserOrganizations(userId: string) {
  const db = await getDb();
  const res = await db.query<{
    id: string;
    name: string;
    slug: string;
    suspended: boolean;
    role: MembershipRole;
    created_at: string;
  }>(
    `SELECT o.id, o.name, o.slug, o.suspended, m.role, o.created_at
     FROM organizations o
     INNER JOIN memberships m ON m.organization_id = o.id
     WHERE m.user_id = $1
     ORDER BY o.created_at ASC`,
    [userId]
  );
  return res.rows;
}

export async function listUserProjects(userId: string) {
  const db = await getDb();
  const res = await db.query<{
    id: string;
    organization_id: string;
    organization_name: string;
    name: string;
    slug: string;
    daily_quota_limit: number;
    monthly_quota_limit: number;
    suspended: boolean;
    retention_days: number;
    role: MembershipRole;
    created_at: string;
  }>(
    `SELECT p.id, p.organization_id, o.name AS organization_name, p.name, p.slug,
            p.daily_quota_limit, p.monthly_quota_limit, p.suspended, p.retention_days,
            m.role, p.created_at
     FROM projects p
     INNER JOIN organizations o ON o.id = p.organization_id
     INNER JOIN memberships m ON m.organization_id = o.id
     WHERE m.user_id = $1
     ORDER BY p.created_at ASC`,
    [userId]
  );
  return res.rows;
}

/**
 * Resolves project access strictly from authenticated userId + database membership relations.
 * Never trusts client-supplied organization or owner IDs.
 */
export async function assertProjectAccess(
  userId: string,
  projectId: string,
  requiredRoles?: MembershipRole[]
): Promise<ProjectContext> {
  const db = await getDb();
  const res = await db.query<{
    project_id: string;
    organization_id: string;
    project_name: string;
    project_slug: string;
    organization_name: string;
    daily_quota_limit: number;
    monthly_quota_limit: number;
    project_suspended: boolean;
    organization_suspended: boolean;
    retention_days: number;
    membership_role: MembershipRole;
  }>(
    `SELECT p.id AS project_id, p.organization_id, p.name AS project_name, p.slug AS project_slug,
            o.name AS organization_name, p.daily_quota_limit, p.monthly_quota_limit,
            p.suspended AS project_suspended, o.suspended AS organization_suspended,
            p.retention_days, m.role AS membership_role
     FROM projects p
     INNER JOIN organizations o ON o.id = p.organization_id
     INNER JOIN memberships m ON m.organization_id = o.id
     WHERE p.id = $1 AND m.user_id = $2`,
    [projectId, userId]
  );

  if (res.rows.length === 0) {
    throw new DomainError(403, 'FORBIDDEN_PROJECT_ACCESS', 'You do not have access to this project.');
  }

  const row = res.rows[0];
  if (requiredRoles && !requiredRoles.includes(row.membership_role)) {
    throw new DomainError(403, 'INSUFFICIENT_PROJECT_ROLE', 'Your workspace role does not permit this action.');
  }

  return {
    projectId: row.project_id,
    organizationId: row.organization_id,
    projectName: row.project_name,
    projectSlug: row.project_slug,
    organizationName: row.organization_name,
    dailyQuotaLimit: Number(row.daily_quota_limit),
    monthlyQuotaLimit: Number(row.monthly_quota_limit),
    projectSuspended: Boolean(row.project_suspended),
    organizationSuspended: Boolean(row.organization_suspended),
    retentionDays: Number(row.retention_days),
    membershipRole: row.membership_role,
  };
}

export async function createProjectForUser(params: {
  userId: string;
  userEmail: string;
  organizationId: string;
  name: string;
}) {
  const db = await getDb();

  // Verify caller is OWNER/ADMIN/DEVELOPER of the organization
  const mem = await db.query<{ role: MembershipRole; suspended: boolean }>(
    `SELECT m.role, o.suspended
     FROM memberships m
     INNER JOIN organizations o ON o.id = m.organization_id
     WHERE m.organization_id = $1 AND m.user_id = $2`,
    [params.organizationId, params.userId]
  );
  if (mem.rows.length === 0) {
    throw new DomainError(403, 'FORBIDDEN_WORKSPACE', 'You do not belong to this workspace.');
  }
  if (!['OWNER', 'ADMIN', 'DEVELOPER'].includes(mem.rows[0].role)) {
    throw new DomainError(403, 'INSUFFICIENT_ROLE', 'Only workspace owners, admins, or developers can create projects.');
  }
  if (mem.rows[0].suspended) {
    throw new DomainError(403, 'WORKSPACE_SUSPENDED', 'This workspace is currently suspended.');
  }

  const defaults = await db.query<{ value: { dailyQuotaLimit?: number; monthlyQuotaLimit?: number; retentionDays?: number } }>(
    `SELECT value FROM platform_settings WHERE key = 'quota_defaults'`
  );
  const quotaDefaults = defaults.rows[0]?.value || {};
  const dailyQuota = quotaDefaults.dailyQuotaLimit ?? 250;
  const monthlyQuota = quotaDefaults.monthlyQuotaLimit ?? 5000;
  const retentionDays = quotaDefaults.retentionDays ?? 14;

  const projectId = newId('proj');
  const slug = `${slugify(params.name)}-${projectId.slice(-5)}`;

  await db.query(
    `INSERT INTO projects (id, organization_id, name, slug, daily_quota_limit, monthly_quota_limit, retention_days)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [projectId, params.organizationId, params.name.trim(), slug, dailyQuota, monthlyQuota, retentionDays]
  );

  await recordAuditLog({
    actorId: params.userId,
    actorEmail: params.userEmail,
    action: 'project.created',
    targetType: 'project',
    targetId: projectId,
    metadata: { organizationId: params.organizationId, name: params.name.trim() },
  });

  return {
    id: projectId,
    organization_id: params.organizationId,
    name: params.name.trim(),
    slug,
    daily_quota_limit: dailyQuota,
    monthly_quota_limit: monthlyQuota,
    retention_days: retentionDays,
    suspended: false,
  };
}

export async function exportWorkspaceData(userId: string, organizationId: string) {
  const db = await getDb();
  const mem = await db.query<{ role: MembershipRole }>(
    `SELECT role FROM memberships WHERE organization_id = $1 AND user_id = $2`,
    [organizationId, userId]
  );
  if (mem.rows.length === 0 || !['OWNER', 'ADMIN'].includes(mem.rows[0].role)) {
    throw new DomainError(403, 'FORBIDDEN_EXPORT', 'Only workspace owners or admins can export workspace data.');
  }

  const org = await db.query(`SELECT id, name, slug, created_at FROM organizations WHERE id = $1`, [organizationId]);
  const projects = await db.query(
    `SELECT id, name, slug, daily_quota_limit, monthly_quota_limit, retention_days, created_at
     FROM projects WHERE organization_id = $1`,
    [organizationId]
  );
  const domains = await db.query(
    `SELECT d.id, d.project_id, d.domain_name, d.status, d.spf_valid, d.dkim_valid, d.dmarc_valid, d.verified_at
     FROM domains d INNER JOIN projects p ON p.id = d.project_id WHERE p.organization_id = $1`,
    [organizationId]
  );
  const emails = await db.query(
    `SELECT e.id, e.project_id, e.channel, e.from_address, e.to_addresses, e.subject, e.status, e.created_at
     FROM emails e INNER JOIN projects p ON p.id = e.project_id WHERE p.organization_id = $1
     ORDER BY e.created_at DESC LIMIT 500`,
    [organizationId]
  );

  return {
    exportedAt: new Date().toISOString(),
    organization: org.rows[0],
    projects: projects.rows,
    domains: domains.rows,
    recentEmails: emails.rows,
  };
}
