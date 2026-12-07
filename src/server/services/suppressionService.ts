import { getDb, newId } from '../db/client.ts';
import { recordAuditLog } from './auditService.ts';
import { assertProjectAccess, DomainError } from './tenantService.ts';

export type SuppressionReason = 'BOUNCE_HARD' | 'COMPLAINT' | 'MANUAL' | 'ABUSE';

export async function listSuppressions(userId: string, projectId: string) {
  await assertProjectAccess(userId, projectId);
  const db = await getDb();
  const res = await db.query(
    `SELECT id, project_id, email, reason, source, created_at
     FROM suppression_entries
     WHERE project_id = $1 OR project_id IS NULL
     ORDER BY created_at DESC`,
    [projectId]
  );
  return res.rows;
}

export async function addSuppression(params: {
  userId?: string;
  userEmail?: string;
  projectId: string | null;
  email: string;
  reason: SuppressionReason;
  source?: string;
}) {
  if (params.userId && params.projectId) {
    await assertProjectAccess(params.userId, params.projectId, ['OWNER', 'ADMIN', 'DEVELOPER']);
  }
  const normalized = params.email.trim().toLowerCase();
  const db = await getDb();

  const existing = await db.query(
    `SELECT id FROM suppression_entries
     WHERE email = $1 AND ((project_id IS NULL AND $2::text IS NULL) OR project_id = $2)`,
    [normalized, params.projectId]
  );
  if (existing.rows.length > 0) {
    return { id: existing.rows[0].id, email: normalized, reason: params.reason };
  }

  const id = newId('sup');
  await db.query(
    `INSERT INTO suppression_entries (id, project_id, email, reason, source)
     VALUES ($1, $2, $3, $4, $5)`,
    [id, params.projectId, normalized, params.reason, params.source || 'manual']
  );

  if (params.userId) {
    await recordAuditLog({
      actorId: params.userId,
      actorEmail: params.userEmail,
      action: 'suppression.added',
      targetType: 'suppression',
      targetId: id,
      metadata: { projectId: params.projectId, email: normalized, reason: params.reason },
    });
  }

  return { id, project_id: params.projectId, email: normalized, reason: params.reason, source: params.source || 'manual' };
}

export async function removeSuppression(userId: string, userEmail: string, projectId: string, suppressionId: string) {
  await assertProjectAccess(userId, projectId, ['OWNER', 'ADMIN', 'DEVELOPER']);
  const db = await getDb();
  const res = await db.query(
    `DELETE FROM suppression_entries WHERE id = $1 AND project_id = $2 RETURNING id, email`,
    [suppressionId, projectId]
  );
  if (res.rows.length === 0) {
    throw new DomainError(404, 'SUPPRESSION_NOT_FOUND', 'Suppression entry not found for this project.');
  }
  await recordAuditLog({
    actorId: userId,
    actorEmail: userEmail,
    action: 'suppression.removed',
    targetType: 'suppression',
    targetId: suppressionId,
    metadata: { projectId, email: res.rows[0].email },
  });
}

export async function findSuppressedRecipients(projectId: string, recipients: string[]) {
  if (recipients.length === 0) return [];
  const normalized = recipients.map((r) => r.trim().toLowerCase());
  const db = await getDb();
  const res = await db.query<{ email: string; reason: string }>(
    `SELECT DISTINCT email, reason
     FROM suppression_entries
     WHERE (project_id = $1 OR project_id IS NULL)
       AND email = ANY($2::text[])`,
    [projectId, normalized]
  );
  return res.rows;
}
