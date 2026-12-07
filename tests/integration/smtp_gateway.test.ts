import nodemailer from 'nodemailer';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSmtpGatewayServer } from '../../src/processes/smtp.ts';
import { createApiApp } from '../../src/server/app.ts';
import { getDb, resetDbForTests } from '../../src/server/db/client.ts';
import { runDbQueueTick } from '../../src/server/queue/queueManager.ts';
import { clearRateLimitsForTests } from '../../src/server/security/rateLimit.ts';

describe('SMTP TCP Submission Gateway End-to-End', () => {
  let smtpServer: ReturnType<typeof createSmtpGatewayServer> | null = null;

  beforeEach(async () => {
    process.env.NODE_ENV = 'test';
    clearRateLimitsForTests();
    await resetDbForTests();
    await getDb();
  });

  afterEach(async () => {
    if (smtpServer) {
      await new Promise<void>((resolve) => smtpServer!.close(() => resolve()));
      smtpServer = null;
    }
    await resetDbForTests();
  });

  it('rejects anonymous relay and unverified senders, and queues authenticated SMTP mail through the shared pipeline', async () => {
    const app = createApiApp();

    // Register, verify, login
    const reg = await request(app)
      .post('/api/auth/register')
      .send({ email: 'smtp-user@saffat.example', name: 'SMTP Tester', password: 'StrongPassword#2026' })
      .expect(201);
    const projectId = reg.body.data.defaultProjectId as string;

    await request(app)
      .post('/api/auth/verify-email')
      .send({ token: reg.body.data.previewVerificationToken })
      .expect(200);

    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'smtp-user@saffat.example', password: 'StrongPassword#2026' })
      .expect(200);
    const accessToken = login.body.data.accessToken as string;

    // Verify sender domain
    const dom = await request(app)
      .post(`/api/console/projects/${projectId}/domains`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ domainName: 'relay.saffat.example' })
      .expect(201);
    await request(app)
      .post(`/api/console/projects/${projectId}/domains/${dom.body.data.id}/verify`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ simulateTestDomain: true })
      .expect(200);

    // Create SMTP credential
    const cred = await request(app)
      .post(`/api/console/projects/${projectId}/smtp-credentials`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ label: 'Test Relay' })
      .expect(201);
    const { username, password } = cred.body.data as { username: string; password: string };

    // Start SMTP gateway on ephemeral port
    smtpServer = createSmtpGatewayServer({ allowInsecureLocal: true });
    await new Promise<void>((resolve) => smtpServer!.listen(0, '127.0.0.1', () => resolve()));
    const address = smtpServer.server.address();
    const port = typeof address === 'object' && address ? address.port : 2587;

    // 1. Anonymous send must fail (no open relay)
    const anonTransport = nodemailer.createTransport({
      host: '127.0.0.1',
      port,
      secure: false,
      ignoreTLS: true,
    });
    await expect(
      anonTransport.sendMail({
        from: 'noreply@relay.saffat.example',
        to: 'dest@example.net',
        subject: 'Anonymous attempt',
        text: 'Should be rejected',
      })
    ).rejects.toThrow();

    // 2. Spoofed unverified From domain must fail even when authenticated
    const authTransport = nodemailer.createTransport({
      host: '127.0.0.1',
      port,
      secure: false,
      ignoreTLS: true,
      auth: { user: username, pass: password },
    });
    await expect(
      authTransport.sendMail({
        from: 'spoof@evil-domain.example',
        to: 'dest@example.net',
        subject: 'Spoof attempt',
        text: 'Should be rejected',
      })
    ).rejects.toThrow();

    // 3. Valid authenticated submission over verified domain queues cleanly
    const info = await authTransport.sendMail({
      from: 'SaffatMail <noreply@relay.saffat.example>',
      to: 'dest@example.net',
      subject: 'SMTP Integration Verified',
      text: 'Delivered through shared pipeline',
      html: '<p>Delivered through shared pipeline</p>',
    });
    expect(info.response).toContain('Queued by SaffatMail');

    // 4. Worker delivers to sandbox sink and records SMTP channel in project logs
    await runDbQueueTick(5);
    const listRes = await request(app)
      .get(`/api/console/projects/${projectId}/emails`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(listRes.body.data.items).toHaveLength(1);
    expect(listRes.body.data.items[0].channel).toBe('SMTP');
    expect(listRes.body.data.items[0].status).toBe('accepted');
  });
});
