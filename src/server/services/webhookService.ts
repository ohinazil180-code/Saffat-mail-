import { getDb, newId } from '../db/client.ts';
import {
  decryptSecret,
  encryptSecret,
  generateRandomToken,
  signWebhookPayload,
  validateWebhookUrl,
} from '../security/crypto.ts';
import { recordAuditLog } from './auditService.ts';
import { assertProjectAccess, DomainError } from './tenantService.ts';

export async function listWebhooks(userId: string, projectId: string) {
  await assertProjectAccess(userId, projectId);
  const db = await getDb();
  const endpoints = await db.query(
    `SELECT id, project_id, url, description, events, active, created_at, updated_at
     FROM webhook_endpoints WHERE project_id = $1 ORDER BY created_at DESC`,
    [projectId]
  );

  const out = [];
  for (const ep of endpoints.rows) {
    const deliveries = await db.query(
      `SELECT id, event_id, event_type, response_status, attempt, success, created_at
       FROM webhook_deliveries WHERE endpoint_id = $1 ORDER BY created_at DESC LIMIT 10`,
      [ep.id]
    );
    out.push({ ...ep, recent_deliveries: deliveries.rows });
  }
  return out;
}

export async function createWebhook(params: {
  userId: string;
  userEmail: string;
  projectId: string;
  url: string;
  description?: string;
  events?: string[];
}) {
  await assertProjectAccess(params.userId, params.projectId, ['OWNER', 'ADMIN', 'DEVELOPER']);
  const check = validateWebhookUrl(params.url);
  if (!check.valid) {
    throw new DomainError(422, 'INVALID_WEBHOOK_URL', check.reason || 'Invalid webhook URL.');
  }

  const db = await getDb();
  const id = newId('wh');
  const signingSecret = `whsec_${generateRandomToken(24)}`;
  const secretEncrypted = encryptSecret(signingSecret);
  const events =
    params.events && params.events.length > 0
      ? params.events
      : ['email.queued', 'email.accepted', 'email.delivered', 'email.bounced', 'email.failed'];

  await db.query(
    `INSERT INTO webhook_endpoints (id, project_id, url, description, events, secret_encrypted, active)
     VALUES ($1, $2, $3, $4, $5, $6, true)`,
    [id, params.projectId, params.url.trim(), params.description?.trim() || null, events, secretEncrypted]
  );

  await recordAuditLog({
    actorId: params.userId,
    actorEmail: params.userEmail,
    action: 'webhook.created',
    targetType: 'webhook_endpoint',
    targetId: id,
    metadata: { projectId: params.projectId, url: params.url.trim(), events },
  });

  return {
    id,
    project_id: params.projectId,
    url: params.url.trim(),
    description: params.description?.trim() || null,
    events,
    active: true,
    signing_secret: signingSecret,
  };
}

export async function rotateWebhookSecret(userId: string, userEmail: string, projectId: string, webhookId: string) {
  await assertProjectAccess(userId, projectId, ['OWNER', 'ADMIN', 'DEVELOPER']);
  const db = await getDb();
  const nextSecret = `whsec_${generateRandomToken(24)}`;
  const encrypted = encryptSecret(nextSecret);

  const res = await db.query(
    `UPDATE webhook_endpoints SET secret_encrypted = $1, updated_at = NOW()
     WHERE id = $2 AND project_id = $3 RETURNING id`,
    [encrypted, webhookId, projectId]
  );
  if (res.rows.length === 0) {
    throw new DomainError(404, 'WEBHOOK_NOT_FOUND', 'Webhook endpoint not found.');
  }

  await recordAuditLog({
    actorId: userId,
    actorEmail: userEmail,
    action: 'webhook.secret_rotated',
    targetType: 'webhook_endpoint',
    targetId: webhookId,
    metadata: { projectId },
  });

  return { id: webhookId, signing_secret: nextSecret };
}

export async function deleteWebhook(userId: string, userEmail: string, projectId: string, webhookId: string) {
  await assertProjectAccess(userId, projectId, ['OWNER', 'ADMIN', 'DEVELOPER']);
  const db = await getDb();
  const res = await db.query(`DELETE FROM webhook_endpoints WHERE id = $1 AND project_id = $2 RETURNING id`, [
    webhookId,
    projectId,
  ]);
  if (res.rows.length === 0) {
    throw new DomainError(404, 'WEBHOOK_NOT_FOUND', 'Webhook endpoint not found.');
  }
  await recordAuditLog({
    actorId: userId,
    actorEmail: userEmail,
    action: 'webhook.deleted',
    targetType: 'webhook_endpoint',
    targetId: webhookId,
    metadata: { projectId },
  });
}

export async function dispatchProjectWebhooks(params: {
  projectId: string;
  eventType: string;
  data: Record<string, unknown>;
}) {
  const db = await getDb();
  const endpoints = await db.query<{
    id: string;
    url: string;
    events: string[];
    secret_encrypted: string;
  }>(
    `SELECT id, url, events, secret_encrypted
     FROM webhook_endpoints
     WHERE project_id = $1 AND active = true`,
    [params.projectId]
  );

  for (const ep of endpoints.rows) {
    if (!ep.events.includes(params.eventType)) continue;
    const urlCheck = validateWebhookUrl(ep.url);
    if (!urlCheck.valid) continue;

    const eventId = newId('evt');
    const timestamp = Math.floor(Date.now() / 1000);
    const payloadObj = {
      id: eventId,
      type: params.eventType,
      timestamp,
      data: params.data,
    };
    const payloadText = JSON.stringify(payloadObj);

    let secret = '';
    try {
      secret = decryptSecret(ep.secret_encrypted);
    } catch {
      continue;
    }

    const signature = signWebhookPayload(secret, timestamp, eventId, payloadText);
    let responseStatus: number | null = null;
    let responseBody: string | null = null;
    let success = false;

    const maxAttempts = 2;
    let attempt = 1;
    for (; attempt <= maxAttempts; attempt++) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4000);
        const res = await fetch(ep.url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-SaffatMail-Event-Id': eventId,
            'X-SaffatMail-Timestamp': String(timestamp),
            'X-SaffatMail-Signature': signature,
          },
          body: payloadText,
          signal: controller.signal,
        });
        clearTimeout(timer);
        responseStatus = res.status;
        responseBody = (await res.text()).slice(0, 500);
        success = res.ok;
        if (success) break;
      } catch (err) {
        responseBody = err instanceof Error ? err.message : 'Webhook delivery failed';
      }
    }

    await db.query(
      `INSERT INTO webhook_deliveries (id, endpoint_id, event_id, event_type, payload, response_status, response_body, attempt, success)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9)`,
      [newId('whd'), ep.id, eventId, params.eventType, payloadText, responseStatus, responseBody, Math.min(attempt, maxAttempts), success]
    );
  }
}
