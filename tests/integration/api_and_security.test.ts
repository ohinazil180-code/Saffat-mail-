import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApiApp } from '../../src/server/app.ts';
import { getDb, resetDbForTests } from '../../src/server/db/client.ts';
import { runDbQueueTick } from '../../src/server/queue/queueManager.ts';
import { clearRateLimitsForTests } from '../../src/server/security/rateLimit.ts';

describe('SaffatMail API Integration, Tenant Isolation & Atomic Quota', () => {
  beforeEach(async () => {
    process.env.NODE_ENV = 'test';
    clearRateLimitsForTests();
    await resetDbForTests();
    await getDb();
  });

  afterEach(async () => {
    await resetDbForTests();
  });

  async function registerAndVerify(app: ReturnType<typeof createApiApp>, email: string, name: string) {
    const reg = await request(app)
      .post('/api/auth/register')
      .send({ email, name, password: 'StrongPassword#2026' })
      .expect(201);

    const token = reg.body.data.previewVerificationToken as string;
    await request(app).post('/api/auth/verify-email').send({ token }).expect(200);

    const login = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'StrongPassword#2026' })
      .expect(200);

    return {
      accessToken: login.body.data.accessToken as string,
      projectId: reg.body.data.defaultProjectId as string,
      user: login.body.data.user as { id: string; globalRole: string },
    };
  }

  it('enforces tenant isolation, RBAC, sender verification, idempotency, atomic quotas, and bounce suppression', async () => {
    const app = createApiApp();

    // 1. User A registers first (claims OWNER) & User B registers second (DEVELOPER)
    const userA = await registerAndVerify(app, 'owner@saffat.example', 'Owner User');
    const userB = await registerAndVerify(app, 'dev@other.example', 'Developer User');

    expect(userA.user.globalRole).toBe('OWNER');
    expect(userB.user.globalRole).toBe('DEVELOPER');

    // 2. Cross-tenant access denial: User B cannot view User A's project or create keys in it
    await request(app)
      .get(`/api/console/projects/${userA.projectId}/overview`)
      .set('Authorization', `Bearer ${userB.accessToken}`)
      .expect(403);

    await request(app)
      .post(`/api/console/projects/${userA.projectId}/api-keys`)
      .set('Authorization', `Bearer ${userB.accessToken}`)
      .send({ name: 'Hijack Key' })
      .expect(403);

    // 3. RBAC check: User B (DEVELOPER) cannot access Admin Console
    await request(app)
      .get('/api/admin/overview')
      .set('Authorization', `Bearer ${userB.accessToken}`)
      .expect(403);

    // 4. User A creates a project API key
    const keyRes = await request(app)
      .post(`/api/console/projects/${userA.projectId}/api-keys`)
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send({ name: 'Integration Test Key' })
      .expect(201);
    const apiKey = keyRes.body.data.secret_key as string;

    // 5. Unverified domain is rejected (blocks spoofing)
    const spoofRes = await request(app)
      .post('/v1/emails/send')
      .set('Authorization', `Bearer ${apiKey}`)
      .send({
        from: 'Spoof <boss@unverified-domain.example>',
        to: ['victim@example.net'],
        subject: 'Phish',
        text: 'Nope',
      })
      .expect(403);
    expect(spoofRes.body.error.code).toBe('UNVERIFIED_SENDER_DOMAIN');

    // 6. Add & verify RFC 2606 test domain on User A's project
    const domRes = await request(app)
      .post(`/api/console/projects/${userA.projectId}/domains`)
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send({ domainName: 'mail.saffat.example' })
      .expect(201);
    const domainId = domRes.body.data.id as string;

    await request(app)
      .post(`/api/console/projects/${userA.projectId}/domains/${domainId}/verify`)
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send({ simulateTestDomain: true })
      .expect(200);

    // 7. Send with Idempotency-Key -> returns 202 queued; duplicate returns same email_id without consuming extra quota
    const send1 = await request(app)
      .post('/v1/emails/send')
      .set('Authorization', `Bearer ${apiKey}`)
      .set('Idempotency-Key', 'idem-1001')
      .send({
        from: 'SaffatMail <hello@mail.saffat.example>',
        to: ['alice@example.net'],
        subject: 'Receipt #1001',
        text: 'Hello Alice',
      })
      .expect(202);

    const emailId = send1.body.data.email_id as string;
    expect(send1.body.data.status).toBe('queued');

    const send2 = await request(app)
      .post('/v1/emails/send')
      .set('Authorization', `Bearer ${apiKey}`)
      .set('Idempotency-Key', 'idem-1001')
      .send({
        from: 'SaffatMail <hello@mail.saffat.example>',
        to: ['alice@example.net'],
        subject: 'Receipt #1001',
        text: 'Hello Alice',
      })
      .expect(202);
    expect(send2.body.data.email_id).toBe(emailId);
    expect(send2.body.data.deduplicated).toBe(true);

    // 8. Worker processes queue idempotently
    const processedCount = await runDbQueueTick(10);
    expect(processedCount).toBe(1);

    const detail = await request(app)
      .get(`/v1/emails/${emailId}`)
      .set('Authorization', `Bearer ${apiKey}`)
      .expect(200);
    expect(detail.body.data.status).toBe('accepted');
    expect(detail.body.data.attempts).toBe(1);

    // Running tick again does not duplicate send
    expect(await runDbQueueTick(10)).toBe(0);

    // 9. Bounce suppression: simulate hard bounce on alice@example.net -> subsequent send blocked
    await request(app)
      .post(`/api/console/projects/${userA.projectId}/emails/${emailId}/simulate-event`)
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send({ event: 'bounced', reason: '550 User unknown' })
      .expect(200);

    const suppressedSend = await request(app)
      .post('/v1/emails/send')
      .set('Authorization', `Bearer ${apiKey}`)
      .send({
        from: 'SaffatMail <hello@mail.saffat.example>',
        to: ['alice@example.net'],
        subject: 'Follow up',
        text: 'Should be blocked',
      })
      .expect(422);
    expect(suppressedSend.body.error.code).toBe('RECIPIENT_SUPPRESSED');

    // 10. Atomic quota under concurrency: set daily limit to 3 (1 already used), fire 5 parallel sends -> exactly 2 succeed
    await request(app)
      .patch(`/api/admin/projects/${userA.projectId}`)
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send({ dailyQuotaLimit: 3, monthlyQuotaLimit: 100 })
      .expect(200);

    const burst = await Promise.all(
      [1, 2, 3, 4, 5].map((n) =>
        request(app)
          .post('/v1/emails/send')
          .set('Authorization', `Bearer ${apiKey}`)
          .send({
            from: 'SaffatMail <hello@mail.saffat.example>',
            to: [`bob${n}@example.net`],
            subject: `Burst ${n}`,
            text: `Message ${n}`,
          })
      )
    );

    const acceptedCount = burst.filter((r) => r.status === 202).length;
    const quotaRejectedCount = burst.filter((r) => r.status === 429).length;
    expect(acceptedCount).toBe(2);
    expect(quotaRejectedCount).toBe(3);

    // 11. Revoked API key is immediately rejected
    await request(app)
      .delete(`/api/console/projects/${userA.projectId}/api-keys/${keyRes.body.data.id}`)
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .expect(200);

    await request(app).get('/v1/usage').set('Authorization', `Bearer ${apiKey}`).expect(401);
  });
});
