import { getDb, newId } from '../db/client.ts';
import { escapeHtml } from '../security/crypto.ts';
import { recordAuditLog } from './auditService.ts';
import { assertProjectAccess, DomainError, slugify } from './tenantService.ts';

export function renderTemplateString(template: string, variables: Record<string, unknown>, escapeValues: boolean): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_match, key: string) => {
    const rawVal = variables[key];
    if (rawVal === undefined || rawVal === null) return '';
    const str = String(rawVal);
    return escapeValues ? escapeHtml(str) : str;
  });
}

export async function listTemplates(userId: string, projectId: string) {
  await assertProjectAccess(userId, projectId);
  const db = await getDb();
  const res = await db.query(
    `SELECT id, project_id, name, slug, subject, html_body, text_body, version, created_at, updated_at
     FROM email_templates WHERE project_id = $1 ORDER BY updated_at DESC`,
    [projectId]
  );
  return res.rows;
}

export async function createTemplate(params: {
  userId: string;
  userEmail: string;
  projectId: string;
  name: string;
  slug?: string;
  subject: string;
  htmlBody: string;
  textBody?: string;
}) {
  await assertProjectAccess(params.userId, params.projectId, ['OWNER', 'ADMIN', 'DEVELOPER']);
  const db = await getDb();
  const id = newId('tpl');
  const slug = slugify(params.slug || params.name);

  const existing = await db.query(`SELECT id FROM email_templates WHERE project_id = $1 AND slug = $2`, [
    params.projectId,
    slug,
  ]);
  if (existing.rows.length > 0) {
    throw new DomainError(409, 'TEMPLATE_SLUG_EXISTS', 'A template with this slug already exists in the project.');
  }

  await db.query(
    `INSERT INTO email_templates (id, project_id, name, slug, subject, html_body, text_body, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 1)`,
    [id, params.projectId, params.name.trim(), slug, params.subject, params.htmlBody, params.textBody || null]
  );

  await recordAuditLog({
    actorId: params.userId,
    actorEmail: params.userEmail,
    action: 'template.created',
    targetType: 'template',
    targetId: id,
    metadata: { projectId: params.projectId, slug },
  });

  return {
    id,
    project_id: params.projectId,
    name: params.name.trim(),
    slug,
    subject: params.subject,
    html_body: params.htmlBody,
    text_body: params.textBody || null,
    version: 1,
  };
}

export async function updateTemplate(params: {
  userId: string;
  userEmail: string;
  projectId: string;
  templateId: string;
  name?: string;
  subject?: string;
  htmlBody?: string;
  textBody?: string | null;
}) {
  await assertProjectAccess(params.userId, params.projectId, ['OWNER', 'ADMIN', 'DEVELOPER']);
  const db = await getDb();

  const cur = await db.query<{
    id: string;
    name: string;
    subject: string;
    html_body: string;
    text_body: string | null;
    version: number;
  }>(`SELECT id, name, subject, html_body, text_body, version FROM email_templates WHERE id = $1 AND project_id = $2`, [
    params.templateId,
    params.projectId,
  ]);
  if (cur.rows.length === 0) {
    throw new DomainError(404, 'TEMPLATE_NOT_FOUND', 'Template not found.');
  }
  const existing = cur.rows[0];
  const nextVersion = Number(existing.version) + 1;

  const res = await db.query(
    `UPDATE email_templates
     SET name = $1, subject = $2, html_body = $3, text_body = $4, version = $5, updated_at = NOW()
     WHERE id = $6 AND project_id = $7
     RETURNING id, project_id, name, slug, subject, html_body, text_body, version, created_at, updated_at`,
    [
      params.name?.trim() ?? existing.name,
      params.subject ?? existing.subject,
      params.htmlBody ?? existing.html_body,
      params.textBody !== undefined ? params.textBody : existing.text_body,
      nextVersion,
      params.templateId,
      params.projectId,
    ]
  );

  await recordAuditLog({
    actorId: params.userId,
    actorEmail: params.userEmail,
    action: 'template.updated',
    targetType: 'template',
    targetId: params.templateId,
    metadata: { projectId: params.projectId, version: nextVersion },
  });

  return res.rows[0];
}

export async function deleteTemplate(userId: string, userEmail: string, projectId: string, templateId: string) {
  await assertProjectAccess(userId, projectId, ['OWNER', 'ADMIN', 'DEVELOPER']);
  const db = await getDb();
  const res = await db.query(`DELETE FROM email_templates WHERE id = $1 AND project_id = $2 RETURNING id`, [
    templateId,
    projectId,
  ]);
  if (res.rows.length === 0) {
    throw new DomainError(404, 'TEMPLATE_NOT_FOUND', 'Template not found.');
  }
  await recordAuditLog({
    actorId: userId,
    actorEmail: userEmail,
    action: 'template.deleted',
    targetType: 'template',
    targetId: templateId,
    metadata: { projectId },
  });
}
