import { env } from '../server/config/env.ts';
import { getDb } from '../server/db/client.ts';
import { createApiApp } from '../server/app.ts';

async function main() {
  await getDb();
  const app = createApiApp();
  const port = env.API_PORT || 3001;
  app.listen(port, '0.0.0.0', () => {
    console.log(`[api] SaffatMail standalone REST API listening on http://0.0.0.0:${port}`);
  });
}

main().catch((err) => {
  console.error('[api] Fatal startup error:', err);
  process.exit(1);
});
