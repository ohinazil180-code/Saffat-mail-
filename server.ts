import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { createSmtpGatewayServer } from './src/processes/smtp.ts';
import { createApiApp } from './src/server/app.ts';
import { env } from './src/server/config/env.ts';
import { getDb } from './src/server/db/client.ts';
import { startQueueWorker } from './src/server/queue/queueManager.ts';

async function bootstrap() {
  await getDb();

  const app = createApiApp();

  if (env.EMBED_WORKER) {
    startQueueWorker();
  }

  if (env.EMBED_SMTP) {
    const smtpServer = createSmtpGatewayServer();
    smtpServer.listen(env.SMTP_PORT, env.SMTP_HOST, () => {
      console.log(`[smtp] Embedded SMTP gateway listening on ${env.SMTP_HOST}:${env.SMTP_PORT}`);
    });
  }

  if (env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const server = app.listen(env.PORT, '0.0.0.0', () => {
    console.log(`[server] SaffatMail web + API server listening on http://0.0.0.0:${env.PORT}`);
  });

  const shutdown = async () => {
    server.close();
    const db = await getDb().catch(() => null);
    await db?.close().catch(() => undefined);
    process.exit(0);
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

bootstrap().catch((err) => {
  console.error('[server] Fatal startup error:', err);
  process.exit(1);
});
