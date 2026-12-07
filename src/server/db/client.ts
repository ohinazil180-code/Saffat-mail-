import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { Pool, type PoolClient } from 'pg';
import { env } from '../config/env.ts';

export interface QueryResultRow {
  [key: string]: unknown;
}

export interface SqlExecutor {
  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[]
  ): Promise<{ rows: T[]; rowCount: number }>;
}

export interface DatabaseDriver {
  mode: 'postgres' | 'pglite';
  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[]
  ): Promise<{ rows: T[]; rowCount: number }>;
  transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T>;
  healthCheck(): Promise<{ ok: boolean; driver: 'postgres' | 'pglite' }>;
  close(): Promise<void>;
}

let activeDriver: DatabaseDriver | null = null;
let initPromise: Promise<DatabaseDriver> | null = null;

function readInitialMigrationSql(): string {
  const migrationPath = path.resolve(
    process.cwd(),
    'prisma/migrations/20261206000000_init/migration.sql'
  );
  return fs.readFileSync(migrationPath, 'utf8');
}

async function createPostgresDriver(connectionString: string): Promise<DatabaseDriver> {
  const pool = new Pool({
    connectionString,
    max: 15,
    connectionTimeoutMillis: 10000,
  });

  pool.on('error', (err) => {
    console.error('[db] Unexpected PostgreSQL pool error:', err.message);
  });

  const regCheck = await pool.query<{ users_tbl: string | null; gmail_tbl: string | null }>(
    `SELECT to_regclass('public.users') AS users_tbl, to_regclass('public.gmail_smtp_accounts') AS gmail_tbl`
  );
  if (!regCheck.rows[0]?.users_tbl || !regCheck.rows[0]?.gmail_tbl) {
    console.log('[db] Applying idempotent PostgreSQL schema migration...');
    const migrationSql = readInitialMigrationSql();
    await pool.query(migrationSql);
  }

  return {
    mode: 'postgres',
    async query<T extends QueryResultRow = QueryResultRow>(text: string, params: unknown[] = []) {
      const result = await pool.query<T>(text, params);
      return { rows: result.rows, rowCount: result.rowCount ?? result.rows.length };
    },
    async transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
      const client: PoolClient = await pool.connect();
      try {
        await client.query('BEGIN');
        const tx: SqlExecutor = {
          async query<R extends QueryResultRow = QueryResultRow>(text: string, params: unknown[] = []) {
            const res = await client.query<R>(text, params);
            return { rows: res.rows, rowCount: res.rowCount ?? res.rows.length };
          },
        };
        const out = await fn(tx);
        await client.query('COMMIT');
        return out;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },
    async healthCheck() {
      await pool.query('SELECT 1');
      return { ok: true, driver: 'postgres' };
    },
    async close() {
      await pool.end();
    },
  };
}

function isTestEnvironment(): boolean {
  return process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST) || env.NODE_ENV === 'test';
}

const REQUIRED_PGLITE_SUBDIRS = [
  'pg_commit_ts',
  'pg_dynshmem',
  'pg_logical',
  'pg_logical/mappings',
  'pg_logical/snapshots',
  'pg_multixact',
  'pg_multixact/members',
  'pg_multixact/offsets',
  'pg_notify',
  'pg_replslot',
  'pg_serial',
  'pg_snapshots',
  'pg_stat',
  'pg_stat_tmp',
  'pg_subtrans',
  'pg_tblspc',
  'pg_twophase',
  'pg_wal',
  'pg_wal/archive_status',
  'pg_xact',
];

function prepareExistingPgliteDir(resolvedDir: string): void {
  const pgVersionPath = path.join(resolvedDir, 'PG_VERSION');
  if (!fs.existsSync(pgVersionPath)) {
    return;
  }
  for (const subdir of REQUIRED_PGLITE_SUBDIRS) {
    fs.mkdirSync(path.join(resolvedDir, subdir), { recursive: true });
  }
  const stalePid = path.join(resolvedDir, 'postmaster.pid');
  if (fs.existsSync(stalePid)) {
    fs.rmSync(stalePid, { force: true });
  }
}

async function createPgliteDriver(dataDir: string): Promise<DatabaseDriver> {
  const isMemory = dataDir === 'memory://' || isTestEnvironment();
  let pg: PGlite;
  if (isMemory) {
    pg = new PGlite();
    await pg.waitReady;
  } else {
    const resolvedDir = path.resolve(process.cwd(), dataDir);
    fs.mkdirSync(resolvedDir, { recursive: true });
    prepareExistingPgliteDir(resolvedDir);
    pg = new PGlite(resolvedDir);
    try {
      await pg.waitReady;
    } catch (err) {
      console.warn(
        '[db] PGlite directory failed to resume cleanly after restart; recreating local database directory:',
        err instanceof Error ? err.message : String(err)
      );
      await pg.close().catch(() => undefined);
      fs.rmSync(resolvedDir, { recursive: true, force: true });
      fs.mkdirSync(resolvedDir, { recursive: true });
      pg = new PGlite(resolvedDir);
      await pg.waitReady;
    }
  }

  const migrationSql = readInitialMigrationSql();
  await pg.exec(migrationSql);

  return {
    mode: 'pglite',
    async query<T extends QueryResultRow = QueryResultRow>(text: string, params: unknown[] = []) {
      const res = await pg.query<T>(text, params);
      return {
        rows: res.rows,
        rowCount: res.affectedRows ?? res.rows.length,
      };
    },
    async transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
      return pg.transaction(async (txClient) => {
        const tx: SqlExecutor = {
          async query<R extends QueryResultRow = QueryResultRow>(text: string, params: unknown[] = []) {
            const res = await txClient.query<R>(text, params);
            return {
              rows: res.rows,
              rowCount: res.affectedRows ?? res.rows.length,
            };
          },
        };
        return fn(tx);
      });
    },
    async healthCheck() {
      await pg.query('SELECT 1');
      return { ok: true, driver: 'pglite' };
    },
    async close() {
      await pg.close();
    },
  };
}

export async function getDb(): Promise<DatabaseDriver> {
  if (activeDriver) return activeDriver;
  if (!initPromise) {
    initPromise = (async () => {
      const driver =
        env.DATABASE_URL && !isTestEnvironment()
          ? await createPostgresDriver(env.DATABASE_URL)
          : await createPgliteDriver(env.PGLITE_DATA_DIR);

      await seedDefaults(driver);
      activeDriver = driver;
      return driver;
    })();
  }
  return initPromise;
}

async function seedDefaults(driver: DatabaseDriver): Promise<void> {
  const existingProvider = await driver.query<{ id: string }>(
    'SELECT id FROM provider_accounts LIMIT 1'
  );
  if (existingProvider.rows.length === 0) {
    const id = newId('prov');
    await driver.query(
      `INSERT INTO provider_accounts (id, name, provider_type, is_active, config_public, credentials_encrypted)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6)
       ON CONFLICT (name) DO NOTHING`,
      [
        id,
        'Local Sandbox Sink',
        'local_sink',
        true,
        JSON.stringify({
          description: 'Captures outbound emails safely for local inspection without external relay.',
          supportsWebhooks: true,
        }),
        null,
      ]
    );
  }

  await driver.query(
    `INSERT INTO platform_settings (key, value)
     VALUES ($1, $2::jsonb)
     ON CONFLICT (key) DO NOTHING`,
    [
      'quota_defaults',
      JSON.stringify({
        dailyQuotaLimit: env.DEFAULT_PROJECT_DAILY_QUOTA,
        monthlyQuotaLimit: env.DEFAULT_PROJECT_MONTHLY_QUOTA,
        retentionDays: 14,
      }),
    ]
  );
}

export async function resetDbForTests(): Promise<void> {
  if (activeDriver) {
    await activeDriver.close();
    activeDriver = null;
  }
  initPromise = null;
}

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(12).toString('hex')}`;
}
