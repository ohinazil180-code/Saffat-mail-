import { getDb, newId, type SqlExecutor } from '../db/client.ts';
import { assertProjectAccess, DomainError } from './tenantService.ts';

export function getPeriodKeys(now = new Date()) {
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  const day = String(now.getUTCDate()).padStart(2, '0');

  const dailyKey = `${year}-${month}-${day}`;
  const monthlyKey = `${year}-${month}`;

  const nextDayReset = new Date(Date.UTC(year, now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0)).toISOString();
  const nextMonthReset = new Date(Date.UTC(year, now.getUTCMonth() + 1, 1, 0, 0, 0)).toISOString();

  return { dailyKey, monthlyKey, nextDayReset, nextMonthReset };
}

/**
 * Atomically reserves quota inside a database transaction so concurrent submissions
 * cannot exceed daily or monthly project quotas.
 */
export async function reserveQuotaAtomic(
  tx: SqlExecutor,
  params: {
    projectId: string;
    dailyLimit: number;
    monthlyLimit: number;
    units: number;
  }
): Promise<void> {
  const { dailyKey, monthlyKey } = getPeriodKeys();

  // Upsert counter rows first, then atomically increment only if under limit
  await tx.query(
    `INSERT INTO usage_counters (id, project_id, period_type, period_key, used_count, quota_limit)
     VALUES ($1, $2, 'daily', $3, 0, $4)
     ON CONFLICT (project_id, period_type, period_key)
     DO UPDATE SET quota_limit = EXCLUDED.quota_limit`,
    [newId('uc'), params.projectId, dailyKey, params.dailyLimit]
  );

  await tx.query(
    `INSERT INTO usage_counters (id, project_id, period_type, period_key, used_count, quota_limit)
     VALUES ($1, $2, 'monthly', $3, 0, $4)
     ON CONFLICT (project_id, period_type, period_key)
     DO UPDATE SET quota_limit = EXCLUDED.quota_limit`,
    [newId('uc'), params.projectId, monthlyKey, params.monthlyLimit]
  );

  const dailyRes = await tx.query<{ used_count: number; quota_limit: number }>(
    `UPDATE usage_counters
     SET used_count = used_count + $1, updated_at = NOW()
     WHERE project_id = $2 AND period_type = 'daily' AND period_key = $3
       AND (used_count + $1) <= quota_limit
     RETURNING used_count, quota_limit`,
    [params.units, params.projectId, dailyKey]
  );

  if (dailyRes.rows.length === 0) {
    throw new DomainError(
      429,
      'DAILY_QUOTA_EXCEEDED',
      `Daily project sending quota (${params.dailyLimit}) has been reached.`
    );
  }

  const monthlyRes = await tx.query<{ used_count: number; quota_limit: number }>(
    `UPDATE usage_counters
     SET used_count = used_count + $1, updated_at = NOW()
     WHERE project_id = $2 AND period_type = 'monthly' AND period_key = $3
       AND (used_count + $1) <= quota_limit
     RETURNING used_count, quota_limit`,
    [params.units, params.projectId, monthlyKey]
  );

  if (monthlyRes.rows.length === 0) {
    throw new DomainError(
      429,
      'MONTHLY_QUOTA_EXCEEDED',
      `Monthly project sending quota (${params.monthlyLimit}) has been reached.`
    );
  }
}

export async function getProjectUsageSummary(userId: string, projectId: string) {
  const ctx = await assertProjectAccess(userId, projectId);
  return getProjectUsageByProjectId(projectId, ctx.dailyQuotaLimit, ctx.monthlyQuotaLimit);
}

export async function getProjectUsageByProjectId(
  projectId: string,
  dailyLimit: number,
  monthlyLimit: number
) {
  const db = await getDb();
  const { dailyKey, monthlyKey, nextDayReset, nextMonthReset } = getPeriodKeys();

  const res = await db.query<{ period_type: string; used_count: number; quota_limit: number }>(
    `SELECT period_type, used_count, quota_limit
     FROM usage_counters
     WHERE project_id = $1 AND ((period_type = 'daily' AND period_key = $2) OR (period_type = 'monthly' AND period_key = $3))`,
    [projectId, dailyKey, monthlyKey]
  );

  const dailyRow = res.rows.find((r) => r.period_type === 'daily');
  const monthlyRow = res.rows.find((r) => r.period_type === 'monthly');

  return {
    projectId,
    daily: {
      periodKey: dailyKey,
      used: Number(dailyRow?.used_count ?? 0),
      limit: Number(dailyRow?.quota_limit ?? dailyLimit),
      resetsAt: nextDayReset,
    },
    monthly: {
      periodKey: monthlyKey,
      used: Number(monthlyRow?.used_count ?? 0),
      limit: Number(monthlyRow?.quota_limit ?? monthlyLimit),
      resetsAt: nextMonthReset,
    },
  };
}
