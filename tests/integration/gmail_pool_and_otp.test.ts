import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApiApp } from '../../src/server/app.ts';
import { getDb, resetDbForTests } from '../../src/server/db/client.ts';
import { clearRateLimitsForTests } from '../../src/server/security/rateLimit.ts';
import { selectAndReserveGmailAccount } from '../../src/server/services/gmailSmtpService.ts';

describe('Multi-Account Gmail SMTP Pool, 6-Digit OTP & Privacy-Safe Manual Batching', () => {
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

    const otp = reg.body.data.previewVerificationToken as string;
    expect(otp).toMatch(/^\d{6}$/);

    await request(app).post('/api/auth/verify-email').send({ token: otp, email }).expect(200);

    const login = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'StrongPassword#2026' })
      .expect(200);

    return {
      accessToken: login.body.data.accessToken as string,
      projectId: reg.body.data.defaultProjectId as string,
      user: login.body.data.user as { id: string; globalRole: string; email: string },
    };
  }

  it('enforces 6-digit OTP verification, 5-attempt lock, and 60s resend cooldown', async () => {
    const app = createApiApp();

    const reg = await request(app)
      .post('/api/auth/register')
      .send({ email: 'otpuser@saffat.example', name: 'OTP User', password: 'StrongPassword#2026' })
      .expect(201);

    expect(reg.body.data.previewVerificationToken).toMatch(/^\d{6}$/);

    // Resend immediately hits 60-second cooldown
    const resendRes = await request(app)
      .post('/api/auth/verify-email/resend')
      .send({ email: 'otpuser@saffat.example' })
      .expect(429);
    expect(resendRes.body.error.code).toBe('OTP_RESEND_COOLDOWN');

    // Login before verification is blocked
    const preLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'otpuser@saffat.example', password: 'StrongPassword#2026' })
      .expect(403);
    expect(preLogin.body.error.code).toBe('EMAIL_NOT_VERIFIED');

    // 4 wrong attempts return 400, 5th wrong attempt locks the OTP (429 OTP_MAX_ATTEMPTS)
    for (let i = 0; i < 4; i++) {
      const bad = await request(app)
        .post('/api/auth/verify-email')
        .send({ token: '000000', email: 'otpuser@saffat.example' })
        .expect(400);
      expect(bad.body.error.code).toBe('INVALID_VERIFICATION_TOKEN');
    }

    const locked = await request(app)
      .post('/api/auth/verify-email')
      .send({ token: '000000', email: 'otpuser@saffat.example' })
      .expect(429);
    expect(locked.body.error.code).toBe('OTP_MAX_ATTEMPTS');

    // Original OTP is invalidated after max attempts
    await request(app)
      .post('/api/auth/verify-email')
      .send({ token: reg.body.data.previewVerificationToken, email: 'otpuser@saffat.example' })
      .expect(400);
  });

  it('enforces Gmail SMTP account RBAC, hides secrets, rotates quotas atomically, and batches manual emails privately', async () => {
    const app = createApiApp();

    const owner = await registerAndVerify(app, 'admin@saffat.example', 'Platform Owner');
    const regularUser = await registerAndVerify(app, 'member@saffat.example', 'Regular Member');
    const secondUser = await registerAndVerify(app, 'second@saffat.example', 'Second Member');

    expect(owner.user.globalRole).toBe('OWNER');
    expect(regularUser.user.globalRole).toBe('DEVELOPER');

    // Non-admin user cannot access Gmail accounts or send manual admin emails
    await request(app)
      .get('/api/admin/gmail-accounts')
      .set('Authorization', `Bearer ${regularUser.accessToken}`)
      .expect(403);

    await request(app)
      .post('/api/admin/gmail-accounts')
      .set('Authorization', `Bearer ${regularUser.accessToken}`)
      .send({ emailAddress: 'rogue@gmail.com', appPassword: 'abcd efgh ijkl mnop' })
      .expect(403);

    await request(app)
      .post('/api/admin/manual-emails/send')
      .set('Authorization', `Bearer ${regularUser.accessToken}`)
      .send({
        mode: 'single',
        customEmail: 'target@example.net',
        subject: 'Unauthorized',
        bodyText: 'Blocked',
      })
      .expect(403);

    // Owner creates two Gmail accounts (one without senderName -> defaults to SaffatMail)
    const add1 = await request(app)
      .post('/api/admin/gmail-accounts')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        emailAddress: 'pool1@gmail.com',
        appPassword: 'abcd efgh ijkl mnop',
        accountLabel: 'Primary Sender',
        dailyLimit: 2,
      })
      .expect(201);

    expect(add1.body.data.senderName).toBe('SaffatMail');
    expect(add1.body.data.dailyLimit).toBe(2);
    expect(JSON.stringify(add1.body)).not.toContain('abcd');
    expect(JSON.stringify(add1.body)).not.toContain('encrypted_app_password');

    const add2 = await request(app)
      .post('/api/admin/gmail-accounts')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        emailAddress: 'pool2@gmail.com',
        appPassword: 'qrst uvwx yzab cdef',
        senderName: 'SaffatMail Alerts',
        dailyLimit: 1,
      })
      .expect(201);

    const listRes = await request(app)
      .get('/api/admin/gmail-accounts')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);

    expect(listRes.body.data.summary.totalAccounts).toBe(2);
    expect(listRes.body.data.summary.remainingEstimatedQuota).toBe(3);
    expect(JSON.stringify(listRes.body)).not.toContain('abcd');
    expect(JSON.stringify(listRes.body)).not.toContain('qrst');

    // Atomic reservation rotates across pool1 (limit 2) -> pool2 (limit 1) -> null when exhausted
    const r1 = await selectAndReserveGmailAccount();
    const r2 = await selectAndReserveGmailAccount();
    const r3 = await selectAndReserveGmailAccount();
    const r4 = await selectAndReserveGmailAccount();

    expect([r1?.email_address, r2?.email_address, r3?.email_address].sort()).toEqual([
      'pool1@gmail.com',
      'pool1@gmail.com',
      'pool2@gmail.com',
    ]);
    expect(r4).toBeNull();

    // Update pool2 limit and verify edit/disable/delete controls
    await request(app)
      .patch(`/api/admin/gmail-accounts/${add2.body.data.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ dailyLimit: 5, enabled: true })
      .expect(200);

    // Manual email batching sends individual records per recipient so addresses are never leaked in To/CC
    const manualRes = await request(app)
      .post('/api/admin/manual-emails/send')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        mode: 'selected',
        userIds: [regularUser.user.id, secondUser.user.id],
        gmailAccountId: add2.body.data.id,
        subject: 'Platform Maintenance Notice',
        bodyText: 'Scheduled maintenance tonight at 02:00 UTC.',
      })
      .expect(202);

    expect(manualRes.body.data.queuedCount).toBe(2);
    expect(manualRes.body.data.emailIds).toHaveLength(2);

    const db = await getDb();
    const emailRows = await db.query<{ id: string; to_addresses: string[] }>(
      `SELECT id, to_addresses FROM emails WHERE id = ANY($1)`,
      [manualRes.body.data.emailIds]
    );
    expect(emailRows.rows).toHaveLength(2);
    for (const row of emailRows.rows) {
      expect(row.to_addresses).toHaveLength(1);
    }
    expect(emailRows.rows.map((r) => r.to_addresses[0]).sort()).toEqual([
      'member@saffat.example',
      'second@saffat.example',
    ]);

    // Delete pool1 cleanly
    await request(app)
      .delete(`/api/admin/gmail-accounts/${add1.body.data.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);

    const afterDelete = await request(app)
      .get('/api/admin/gmail-accounts')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    expect(afterDelete.body.data.summary.totalAccounts).toBe(1);
  });
});
