import { getDb } from '../server/db/client.ts';
import { startQueueWorker, stopQueueWorker } from '../server/queue/queueManager.ts';

async function main() {
  await getDb();
  startQueueWorker();
  console.log('[worker] SaffatMail standalone queue worker running.');

  const shutdown = async () => {
    console.log('[worker] Shutting down gracefully...');
    await stopQueueWorker();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[worker] Fatal startup error:', err);
  process.exit(1);
});
