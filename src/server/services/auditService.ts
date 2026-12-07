import { getDb, newId } from '../db/client.ts';
import { redactSecrets } from '../security/crypto.ts';

export async function recordAuditLog(params: {
  actorId?: string | null;
  actorEmail?: string | null;
  action: string;
  targetType: string;
  targetId: string;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
}): Promise<void> {
  const db = await getDb();
  const safeMeta = params.metadata ? redactSecrets(params.metadata) : {};
  await db.query(
    `INSERT INTO audit_logs (id, actor_id, actor_email, action, target_type, target_id, metadata, ip_address)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
    [
      newId('audit'),
      params.actorId ?? null,
      params.actorEmail ?? null,
      params.action,
      params.targetType,
      params.targetId,
      JSON.stringify(safeMeta),
      params.ipAddress ?? null,
    ]
  );
}

export async function recordSecurityEvent(params: {
  userId?: string | null;
  eventType: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  const db = await getDb();
  const safeMeta = params.metadata ? redactSecrets(params.metadata) : {};
  await db.query(
    `INSERT INTO security_events (id, user_id, event_type, ip_address, user_agent, metadata)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [
      newId('sec'),
      params.userId ?? null,
      params.eventType,
      params.ipAddress ?? null,
      params.userAgent ?? null,
      JSON.stringify(safeMeta),
    ]
  );
}
