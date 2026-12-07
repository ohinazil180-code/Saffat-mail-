import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { env } from '../config/env.ts';
import { getDb, newId } from '../db/client.ts';
import { deliverViaActiveProvider } from '../providers/providerAdapter.ts';
import { addSuppression } from '../services/suppressionService.ts';
import { dispatchProjectWebhooks } from '../services/webhookService.ts';

export interface EmailJobPayload {
  emailId: string;
  projectId: string;
  forceReplay?: boolean;
  preferredGmailAccountId?: string;
  senderNameOverride?: string;
}

const QUEUE_NAME = 'saffatmail-email-delivery';

let redisConnection: Redis | null = null;
let bullQueue: Queue<EmailJobPayload> | null = null;
let bullWorker: Worker<EmailJobPayload> | null = null;
let dbPollTimer: NodeJS.Timeout | null = null;
let isProcessingDbBatch = false;

function getRedisConnection(): Redis | null {
  if (!env.REDIS_URL) return null;
  if (!redisConnection) {
    redisConnection = new Redis(env.REDIS_URL, {
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
    });
  }
  return redisConnection;
}

function getBullQueue(): Queue<EmailJobPayload> | null {
  const conn = getRedisConnection();
  if (!conn) return null;
  if (!bullQueue) {
    bullQueue = new Queue<EmailJobPayload>(QUEUE_NAME, {
      connection: conn,
      defaultJobOptions: {
        attempts: 4,
        backoff: {
          type: 'exponential',
          delay: 1500,
        },
        removeOnComplete: 500,
        removeOnFail: false,
      },
    });
  }
  return bullQueue;
}

export async function enqueueEmailJob(payload: EmailJobPayload): Promise<{ driver: 'bullmq' | 'postgres_queue' }> {
  const queue = getBullQueue();
  const jobId = payload.forceReplay ? `${payload.emailId}_${Date.now()}` : payload.emailId;

  if (queue) {
    await queue.add('deliver-email', payload, { jobId });
    return { driver: 'bullmq' };
  }

  // Durable PostgreSQL queue fallback
  const db = await getDb();
  const jobKey = payload.forceReplay ? `deliver:${payload.emailId}:${Date.now()}` : `deliver:${payload.emailId}`;
  await db.query(
    `INSERT INTO queue_jobs (id, queue_name, job_key, payload, status, attempts, max_attempts, run_at)
     VALUES ($1, $2, $3, $4::jsonb, 'pending', 0, 4, NOW())
     ON CONFLICT (job_key) DO NOTHING`,
    [newId('job'), QUEUE_NAME, jobKey, JSON.stringify(payload)]
  );
  return { driver: 'postgres_queue' };
}

/**
 * Idempotent delivery job processor shared by both BullMQ worker and PostgreSQL queue worker.
 */
export async function processEmailDeliveryJob(payload: EmailJobPayload): Promise<{
  outcome: 'completed' | 'retry' | 'dead_letter' | 'skipped';
  reason?: string;
}> {
  const db = await getDb();

  const claimed = await db.transaction(async (tx) => {
    const res = await tx.query<{
      id: string;
      project_id: string;
      idempotency_key: string | null;
      from_address: string;
      to_addresses: string[];
      subject: string;
      html_body: string | null;
      text_body: string | null;
      status: string;
      attempts: number;
      request_id: string;
    }>(
      `SELECT id, project_id, idempotency_key, from_address, to_addresses, subject, html_body, text_body,
              status, attempts, request_id
       FROM emails
       WHERE id = $1
       FOR UPDATE`,
      [payload.emailId]
    );

    if (res.rows.length === 0) return null;
    const row = res.rows[0];

    // Idempotency guard: never re-send already accepted, delivered, bounced, or rejected messages
    if (!['queued', 'deferred'].includes(row.status)) {
      return { skip: true as const, row };
    }

    await tx.query(
      `UPDATE emails SET status = 'processing', attempts = attempts + 1, updated_at = NOW() WHERE id = $1`,
      [row.id]
    );
    await tx.query(
      `INSERT INTO email_events (id, email_id, status, message, metadata)
       VALUES ($1, $2, 'processing', $3, $4::jsonb)`,
      [
        newId('eevt'),
        row.id,
        `Worker processing delivery attempt #${Number(row.attempts) + 1}.`,
        JSON.stringify({ attempt: Number(row.attempts) + 1 }),
      ]
    );

    return { skip: false as const, row };
  });

  if (!claimed || claimed.skip) {
    return { outcome: 'skipped', reason: 'Email already transitioned beyond queued/deferred state.' };
  }

  const email = claimed.row;
  const result = await deliverViaActiveProvider({
    emailId: email.id,
    projectId: email.project_id,
    idempotencyKey: email.idempotency_key,
    from: email.from_address,
    to: email.to_addresses,
    subject: email.subject,
    html: email.html_body,
    text: email.text_body,
    requestId: email.request_id,
    preferredGmailAccountId: payload.preferredGmailAccountId,
    senderNameOverride: payload.senderNameOverride,
  });

  if (result.outcome === 'accepted') {
    await db.transaction(async (tx) => {
      await tx.query(
        `UPDATE emails
         SET status = 'accepted', provider_name = $1, provider_message_id = $2, last_error = NULL, updated_at = NOW()
         WHERE id = $3`,
        [result.providerName, result.providerMessageId || null, email.id]
      );
      await tx.query(
        `INSERT INTO email_events (id, email_id, status, message, metadata)
         VALUES ($1, $2, 'accepted', $3, $4::jsonb)`,
        [
          newId('eevt'),
          email.id,
          `Upstream provider (${result.providerName}) accepted the message. Acceptance is not proof of inbox placement.`,
          JSON.stringify({ providerName: result.providerName, providerMessageId: result.providerMessageId }),
        ]
      );
    });

    void dispatchProjectWebhooks({
      projectId: email.project_id,
      eventType: 'email.accepted',
      data: {
        email_id: email.id,
        status: 'accepted',
        provider: result.providerName,
        provider_message_id: result.providerMessageId,
      },
    });
    return { outcome: 'completed' };
  }

  if (result.outcome === 'uncertain_timeout') {
    // Do NOT blindly retry on uncertain upstream timeout to avoid duplicate sends
    await db.transaction(async (tx) => {
      await tx.query(
        `UPDATE emails SET status = 'failed', provider_name = $1, last_error = $2, updated_at = NOW() WHERE id = $3`,
        [result.providerName, result.reason || 'Uncertain provider timeout', email.id]
      );
      await tx.query(
        `INSERT INTO email_events (id, email_id, status, message, metadata)
         VALUES ($1, $2, 'failed', $3, $4::jsonb)`,
        [
          newId('eevt'),
          email.id,
          result.reason || 'Upstream timeout; moved to manual/DLQ review to prevent duplicate send.',
          JSON.stringify({ uncertainTimeout: true }),
        ]
      );
    });

    void dispatchProjectWebhooks({
      projectId: email.project_id,
      eventType: 'email.failed',
      data: { email_id: email.id, status: 'failed', reason: result.reason },
    });
    return { outcome: 'dead_letter', reason: result.reason };
  }

  if (result.outcome === 'bounced' || result.outcome === 'rejected') {
    const finalStatus = result.outcome === 'bounced' ? 'bounced' : 'rejected';
    await db.transaction(async (tx) => {
      await tx.query(
        `UPDATE emails SET status = $1, provider_name = $2, last_error = $3, updated_at = NOW() WHERE id = $4`,
        [finalStatus, result.providerName, result.reason || finalStatus, email.id]
      );
      await tx.query(
        `INSERT INTO email_events (id, email_id, status, message, metadata)
         VALUES ($1, $2, $3, $4, $5::jsonb)`,
        [
          newId('eevt'),
          email.id,
          finalStatus,
          result.reason || `Provider ${finalStatus} message.`,
          JSON.stringify({ providerName: result.providerName }),
        ]
      );
    });

    if (finalStatus === 'bounced') {
      for (const recipient of email.to_addresses) {
        await addSuppression({
          projectId: email.project_id,
          email: recipient,
          reason: 'BOUNCE_HARD',
          source: `provider:${result.providerName}`,
        });
      }
    }

    void dispatchProjectWebhooks({
      projectId: email.project_id,
      eventType: finalStatus === 'bounced' ? 'email.bounced' : 'email.failed',
      data: { email_id: email.id, status: finalStatus, reason: result.reason },
    });
    return { outcome: 'completed' };
  }

  // Transient deferral -> bounded exponential retry
  await db.transaction(async (tx) => {
    await tx.query(
      `UPDATE emails SET status = 'deferred', provider_name = $1, last_error = $2, updated_at = NOW() WHERE id = $3`,
      [result.providerName, result.reason || 'Temporary provider deferral', email.id]
    );
    await tx.query(
      `INSERT INTO email_events (id, email_id, status, message, metadata)
       VALUES ($1, $2, 'deferred', $3, $4::jsonb)`,
      [
        newId('eevt'),
        email.id,
        result.reason || 'Temporary delivery deferral; scheduled for bounded exponential retry.',
        JSON.stringify({ providerName: result.providerName }),
      ]
    );
  });

  return { outcome: 'retry', reason: result.reason };
}

export async function runDbQueueTick(batchSize = 10): Promise<number> {
  if (isProcessingDbBatch) return 0;
  isProcessingDbBatch = true;
  let processed = 0;

  try {
    const db = await getDb();
    for (let i = 0; i < batchSize; i++) {
      const job = await db.transaction(async (tx) => {
        const res = await tx.query<{
          id: string;
          payload: EmailJobPayload;
          attempts: number;
          max_attempts: number;
        }>(
          `SELECT id, payload, attempts, max_attempts
           FROM queue_jobs
           WHERE queue_name = $1
             AND status IN ('pending', 'retry_scheduled')
             AND run_at <= NOW()
           ORDER BY run_at ASC
           LIMIT 1
           FOR UPDATE SKIP LOCKED`,
          [QUEUE_NAME]
        );
        if (res.rows.length === 0) return null;
        const row = res.rows[0];
        await tx.query(
          `UPDATE queue_jobs SET status = 'processing', locked_at = NOW(), attempts = attempts + 1, updated_at = NOW() WHERE id = $1`,
          [row.id]
        );
        return row;
      });

      if (!job) break;
      processed += 1;

      const nextAttempts = Number(job.attempts) + 1;
      const maxAttempts = Number(job.max_attempts);
      const outcome = await processEmailDeliveryJob(job.payload);

      if (outcome.outcome === 'completed' || outcome.outcome === 'skipped') {
        await db.query(`UPDATE queue_jobs SET status = 'completed', updated_at = NOW() WHERE id = $1`, [job.id]);
      } else if (outcome.outcome === 'dead_letter' || nextAttempts >= maxAttempts) {
        await db.query(
          `UPDATE queue_jobs SET status = 'dead_letter', last_error = $1, updated_at = NOW() WHERE id = $2`,
          [outcome.reason || 'Exhausted max retry attempts', job.id]
        );
        await db.query(
          `UPDATE emails SET status = 'failed', last_error = COALESCE(last_error, $1), updated_at = NOW() WHERE id = $2 AND status IN ('queued', 'deferred', 'processing')`,
          [outcome.reason || 'Moved to dead-letter queue after max retries', job.payload.emailId]
        );
      } else {
        // Bounded exponential backoff: 1.5s, 3s, 6s, 12s...
        const backoffMs = Math.min(1500 * Math.pow(2, nextAttempts - 1), 60_000);
        const nextRunAt = new Date(Date.now() + backoffMs).toISOString();
        await db.query(
          `UPDATE queue_jobs SET status = 'retry_scheduled', run_at = $1, last_error = $2, updated_at = NOW() WHERE id = $3`,
          [nextRunAt, outcome.reason || 'Deferred for retry', job.id]
        );
      }
    }
  } finally {
    isProcessingDbBatch = false;
  }

  return processed;
}

export function startQueueWorker(): void {
  const conn = getRedisConnection();
  if (conn) {
    if (bullWorker) return;
    bullWorker = new Worker<EmailJobPayload>(
      QUEUE_NAME,
      async (job) => {
        const res = await processEmailDeliveryJob(job.data);
        if (res.outcome === 'retry') {
          throw new Error(res.reason || 'Deferred delivery');
        }
      },
      { connection: conn, concurrency: 5 }
    );
    bullWorker.on('failed', async (job, err) => {
      if (job && job.attemptsMade >= (job.opts.attempts ?? 4)) {
        const db = await getDb();
        await db.query(
          `INSERT INTO queue_jobs (id, queue_name, job_key, payload, status, attempts, max_attempts, last_error)
           VALUES ($1, $2, $3, $4::jsonb, 'dead_letter', $5, $6, $7)
           ON CONFLICT (job_key) DO UPDATE SET status = 'dead_letter', last_error = EXCLUDED.last_error`,
          [newId('dlq'), QUEUE_NAME, `dlq:${job.id}`, JSON.stringify(job.data), job.attemptsMade, job.opts.attempts ?? 4, err.message]
        );
      }
    });
    console.log('[worker] BullMQ Redis worker started.');
    return;
  }

  if (dbPollTimer) return;
  dbPollTimer = setInterval(() => {
    void runDbQueueTick().catch((err) => {
      console.error('[worker] DB queue tick failed:', err);
    });
  }, 600);
  dbPollTimer.unref();
  console.log('[worker] Durable PostgreSQL queue worker started (REDIS_URL not set).');
}

export async function stopQueueWorker(): Promise<void> {
  if (dbPollTimer) {
    clearInterval(dbPollTimer);
    dbPollTimer = null;
  }
  if (bullWorker) {
    await bullWorker.close();
    bullWorker = null;
  }
  if (bullQueue) {
    await bullQueue.close();
    bullQueue = null;
  }
  if (redisConnection) {
    await redisConnection.quit();
    redisConnection = null;
  }
}
