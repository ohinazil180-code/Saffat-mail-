import { getDb, newId } from '../db/client.ts';
import { enqueueEmailJob } from '../queue/queueManager.ts';
import { recordAuditLog } from './auditService.ts';
import { assertVerifiedSenderDomain, extractEmailAddress } from './domainService.ts';
import { reserveQuotaAtomic } from './quotaService.ts';
import { addSuppression, findSuppressedRecipients } from './suppressionService.ts';
import { renderTemplateString } from './templateService.ts';
import { assertProjectAccess, DomainError } from './tenantService.ts';
import { dispatchProjectWebhooks } from './webhookService.ts';

export type EmailStatus =
  | 'queued'
  | 'processing'
  | 'accepted'
  | 'delivered'
  | 'deferred'
  | 'bounced'
  | 'failed'
  | 'rejected';

export interface SubmitEmailInput {
  projectId: string;
  channel: 'REST' | 'SMTP' | 'CONSOLE';
  from: string;
  to: string[];
  subject?: string;
  html?: string;
  text?: string;
  templateSlugOrId?: string;
  variables?: Record<string, unknown>;
  idempotencyKey?: string;
  requestId: string;
}

export async function submitEmailFromPipeline(input: SubmitEmailInput) {
  const db = await getDb();

  if (!input.to || input.to.length === 0 || input.to.length > 50) {
    throw new DomainError(422, 'INVALID_RECIPIENTS', 'Provide between 1 and 50 recipient addresses.');
  }

  const normalizedTo = input.to.map((addr) => extractEmailAddress(addr).address);
  const parsedFrom = await assertVerifiedSenderDomain(input.projectId, input.from);

  // Check project & org suspension
  const projRes = await db.query<{
    id: string;
    daily_quota_limit: number;
    monthly_quota_limit: number;
    retention_days: number;
    project_suspended: boolean;
    org_suspended: boolean;
  }>(
    `SELECT p.id, p.daily_quota_limit, p.monthly_quota_limit, p.retention_days,
            p.suspended AS project_suspended, o.suspended AS org_suspended
     FROM projects p
     INNER JOIN organizations o ON o.id = p.organization_id
     WHERE p.id = $1`,
    [input.projectId]
  );

  if (projRes.rows.length === 0) {
    throw new DomainError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
  }
  const project = projRes.rows[0];
  if (project.project_suspended || project.org_suspended) {
    throw new DomainError(403, 'PROJECT_SUSPENDED', 'Sending is disabled while this project or workspace is suspended.');
  }

  // Idempotency short-circuit before quota reservation
  const trimmedIdem = input.idempotencyKey?.trim() || null;
  if (trimmedIdem) {
    const existing = await db.query<{ id: string; status: EmailStatus }>(
      `SELECT id, status FROM emails WHERE project_id = $1 AND idempotency_key = $2`,
      [input.projectId, trimmedIdem]
    );
    if (existing.rows.length > 0) {
      return {
        emailId: existing.rows[0].id,
        status: existing.rows[0].status,
        deduplicated: true,
      };
    }
  }

  // Check suppression list
  const suppressed = await findSuppressedRecipients(input.projectId, normalizedTo);
  if (suppressed.length > 0) {
    throw new DomainError(
      422,
      'RECIPIENT_SUPPRESSED',
      `Recipient ${suppressed[0].email} is suppressed (${suppressed[0].reason}).`
    );
  }

  // Resolve optional template with strict HTML-escaped variable interpolation
  let resolvedTemplateId: string | null = null;
  let subject = input.subject?.trim() || '';
  let htmlBody = input.html ?? null;
  let textBody = input.text ?? null;

  if (input.templateSlugOrId) {
    const tplRes = await db.query<{
      id: string;
      subject: string;
      html_body: string;
      text_body: string | null;
    }>(
      `SELECT id, subject, html_body, text_body
       FROM email_templates
       WHERE project_id = $1 AND (id = $2 OR slug = $2)`,
      [input.projectId, input.templateSlugOrId]
    );
    if (tplRes.rows.length === 0) {
      throw new DomainError(404, 'TEMPLATE_NOT_FOUND', 'Specified email template was not found in this project.');
    }
    const tpl = tplRes.rows[0];
    resolvedTemplateId = tpl.id;
    const vars = input.variables || {};
    subject = subject || renderTemplateString(tpl.subject, vars, false);
    htmlBody = renderTemplateString(tpl.html_body, vars, true);
    textBody = tpl.text_body ? renderTemplateString(tpl.text_body, vars, false) : textBody;
  }

  if (!subject) {
    throw new DomainError(422, 'MISSING_SUBJECT', 'Email subject is required.');
  }
  if (!htmlBody && !textBody) {
    throw new DomainError(422, 'MISSING_BODY', 'Provide either html, text, or a template.');
  }

  const totalBytes = Buffer.byteLength(htmlBody || '', 'utf8') + Buffer.byteLength(textBody || '', 'utf8');
  if (totalBytes > 5 * 1024 * 1024) {
    throw new DomainError(413, 'PAYLOAD_TOO_LARGE', 'Message body exceeds the 5 MB limit.');
  }

  const emailId = newId('email');
  const bodyExpiresAt = new Date(Date.now() + Number(project.retention_days) * 24 * 60 * 60 * 1000).toISOString();

  await db.transaction(async (tx) => {
    await reserveQuotaAtomic(tx, {
      projectId: input.projectId,
      dailyLimit: Number(project.daily_quota_limit),
      monthlyLimit: Number(project.monthly_quota_limit),
      units: normalizedTo.length,
    });

    await tx.query(
      `INSERT INTO emails (
         id, project_id, template_id, idempotency_key, channel,
         from_address, from_domain, to_addresses, subject, html_body, text_body,
         status, request_id, body_expires_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'queued', $12, $13)`,
      [
        emailId,
        input.projectId,
        resolvedTemplateId,
        trimmedIdem,
        input.channel,
        input.from.trim(),
        parsedFrom.domain,
        normalizedTo,
        subject,
        htmlBody,
        textBody,
        input.requestId,
        bodyExpiresAt,
      ]
    );

    await tx.query(
      `INSERT INTO email_events (id, email_id, status, message, metadata)
       VALUES ($1, $2, 'queued', $3, $4::jsonb)`,
      [
        newId('eevt'),
        emailId,
        'Accepted into SaffatMail delivery queue (not yet handed to upstream provider).',
        JSON.stringify({ channel: input.channel, requestId: input.requestId, recipients: normalizedTo.length }),
      ]
    );
  });

  await enqueueEmailJob({ emailId, projectId: input.projectId });

  void dispatchProjectWebhooks({
    projectId: input.projectId,
    eventType: 'email.queued',
    data: {
      email_id: emailId,
      status: 'queued',
      from: parsedFrom.address,
      to: normalizedTo,
      subject,
    },
  });

  return {
    emailId,
    status: 'queued' as EmailStatus,
    deduplicated: false,
  };
}

export async function listProjectEmails(params: {
  userId?: string;
  projectId: string;
  search?: string;
  status?: string;
  limit?: number;
  offset?: number;
}) {
  if (params.userId) {
    await assertProjectAccess(params.userId, params.projectId);
  }
  const db = await getDb();
  const limit = Math.min(Math.max(params.limit ?? 25, 1), 100);
  const offset = Math.max(params.offset ?? 0, 0);

  const conditions: string[] = ['project_id = $1'];
  const values: unknown[] = [params.projectId];
  let idx = 2;

  if (params.status && params.status !== 'all') {
    conditions.push(`status = $${idx}`);
    values.push(params.status);
    idx += 1;
  }

  if (params.search && params.search.trim().length > 0) {
    const q = `%${params.search.trim().toLowerCase()}%`;
    conditions.push(
      `(LOWER(id) LIKE $${idx} OR LOWER(from_address) LIKE $${idx} OR LOWER(subject) LIKE $${idx} OR LOWER(array_to_string(to_addresses, ',')) LIKE $${idx})`
    );
    values.push(q);
    idx += 1;
  }

  const whereSql = conditions.join(' AND ');
  const rows = await db.query(
    `SELECT id, project_id, channel, from_address, from_domain, to_addresses, subject, status,
            provider_name, provider_message_id, attempts, last_error, request_id, created_at, updated_at
     FROM emails
     WHERE ${whereSql}
     ORDER BY created_at DESC
     LIMIT $${idx} OFFSET $${idx + 1}`,
    [...values, limit, offset]
  );

  const countRes = await db.query<{ cnt: string }>(
    `SELECT COUNT(*)::text AS cnt FROM emails WHERE ${whereSql}`,
    values
  );

  return {
    items: rows.rows,
    total: Number(countRes.rows[0]?.cnt || '0'),
    limit,
    offset,
  };
}

export async function getProjectEmailDetail(params: {
  userId?: string;
  projectId: string;
  emailId: string;
}) {
  if (params.userId) {
    await assertProjectAccess(params.userId, params.projectId);
  }
  const db = await getDb();
  const res = await db.query(
    `SELECT id, project_id, template_id, idempotency_key, channel, from_address, from_domain, to_addresses,
            subject, html_body, text_body, status, provider_name, provider_message_id, attempts, last_error,
            request_id, body_expires_at, created_at, updated_at
     FROM emails
     WHERE id = $1 AND project_id = $2`,
    [params.emailId, params.projectId]
  );
  if (res.rows.length === 0) {
    throw new DomainError(404, 'EMAIL_NOT_FOUND', 'Email record not found.');
  }

  const events = await db.query(
    `SELECT id, status, message, metadata, created_at
     FROM email_events
     WHERE email_id = $1
     ORDER BY created_at ASC`,
    [params.emailId]
  );

  return {
    ...res.rows[0],
    events: events.rows,
  };
}

export async function retryProjectEmail(params: {
  userId?: string;
  userEmail?: string;
  projectId: string;
  emailId: string;
}) {
  if (params.userId) {
    await assertProjectAccess(params.userId, params.projectId, ['OWNER', 'ADMIN', 'DEVELOPER']);
  }
  const db = await getDb();
  const res = await db.query<{ id: string; status: EmailStatus }>(
    `SELECT id, status FROM emails WHERE id = $1 AND project_id = $2`,
    [params.emailId, params.projectId]
  );
  if (res.rows.length === 0) {
    throw new DomainError(404, 'EMAIL_NOT_FOUND', 'Email record not found.');
  }
  const current = res.rows[0];
  if (!['failed', 'deferred', 'bounced'].includes(current.status)) {
    throw new DomainError(
      409,
      'EMAIL_NOT_RETRYABLE',
      `Emails in '${current.status}' state cannot be manually retried.`
    );
  }

  await db.transaction(async (tx) => {
    await tx.query(`UPDATE emails SET status = 'queued', last_error = NULL, updated_at = NOW() WHERE id = $1`, [
      current.id,
    ]);
    await tx.query(
      `INSERT INTO email_events (id, email_id, status, message, metadata)
       VALUES ($1, $2, 'queued', $3, $4::jsonb)`,
      [
        newId('eevt'),
        current.id,
        'Manual retry queued by project operator.',
        JSON.stringify({ previousStatus: current.status }),
      ]
    );
  });

  await enqueueEmailJob({ emailId: current.id, projectId: params.projectId, forceReplay: true });

  if (params.userId) {
    await recordAuditLog({
      actorId: params.userId,
      actorEmail: params.userEmail,
      action: 'email.retried',
      targetType: 'email',
      targetId: current.id,
      metadata: { projectId: params.projectId },
    });
  }

  return { emailId: current.id, status: 'queued' as EmailStatus };
}

export async function recordProviderLifecycleCallback(params: {
  emailId: string;
  event: 'delivered' | 'bounced' | 'complained' | 'deferred';
  reason?: string;
  recipient?: string;
}) {
  const db = await getDb();
  const res = await db.query<{ id: string; project_id: string; to_addresses: string[] }>(
    `SELECT id, project_id, to_addresses FROM emails WHERE id = $1`,
    [params.emailId]
  );
  if (res.rows.length === 0) {
    throw new DomainError(404, 'EMAIL_NOT_FOUND', 'Email record not found.');
  }
  const email = res.rows[0];
  const nextStatus: EmailStatus = params.event === 'complained' ? 'bounced' : params.event;

  await db.transaction(async (tx) => {
    await tx.query(`UPDATE emails SET status = $1, last_error = $2, updated_at = NOW() WHERE id = $3`, [
      nextStatus,
      params.reason || null,
      email.id,
    ]);
    await tx.query(
      `INSERT INTO email_events (id, email_id, status, message, metadata)
       VALUES ($1, $2, $3, $4, $5::jsonb)`,
      [
        newId('eevt'),
        email.id,
        nextStatus,
        params.reason || `Provider reported lifecycle event: ${params.event}`,
        JSON.stringify({ providerEvent: params.event, recipient: params.recipient }),
      ]
    );
  });

  if (params.event === 'bounced' || params.event === 'complained') {
    const targets = params.recipient ? [params.recipient] : email.to_addresses;
    for (const addr of targets) {
      await addSuppression({
        projectId: email.project_id,
        email: addr,
        reason: params.event === 'complained' ? 'COMPLAINT' : 'BOUNCE_HARD',
        source: `email:${email.id}`,
      });
    }
  }

  void dispatchProjectWebhooks({
    projectId: email.project_id,
    eventType: `email.${params.event === 'complained' ? 'bounced' : params.event}`,
    data: {
      email_id: email.id,
      status: nextStatus,
      reason: params.reason || null,
    },
  });
}
