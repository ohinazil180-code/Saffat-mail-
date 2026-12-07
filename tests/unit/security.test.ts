import { describe, expect, it } from 'vitest';
import {
  decryptSecret,
  encryptSecret,
  generateApiKeyMaterial,
  hashApiKey,
  hashPassword,
  redactSecrets,
  signAccessToken,
  signWebhookPayload,
  validateWebhookUrl,
  verifyAccessToken,
  verifyPassword,
} from '../../src/server/security/crypto.ts';
import { renderTemplateString } from '../../src/server/services/templateService.ts';

describe('Security & Crypto Primitives', () => {
  it('hashes and verifies passwords with Argon2id', async () => {
    const hash = await hashPassword('CorrectHorseBatteryStaple!');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(await verifyPassword(hash, 'CorrectHorseBatteryStaple!')).toBe(true);
    expect(await verifyPassword(hash, 'wrong-password')).toBe(false);
  });

  it('encrypts and decrypts reversible provider secrets with AES-256-GCM', () => {
    const secret = JSON.stringify({ apiKey: 're_test_1234567890' });
    const encrypted = encryptSecret(secret);
    expect(encrypted.startsWith('v1:')).toBe(true);
    expect(encrypted).not.toContain('re_test_1234567890');
    expect(decryptSecret(encrypted)).toBe(secret);
  });

  it('generates verifiable high-entropy API keys without storing plaintext', () => {
    const { fullKey, keyPrefix, keyHash } = generateApiKeyMaterial();
    expect(fullKey.startsWith(keyPrefix)).toBe(true);
    expect(hashApiKey(fullKey)).toBe(keyHash);
    expect(keyHash).not.toContain(fullKey);
  });

  it('signs and verifies short-lived access tokens', () => {
    const token = signAccessToken({ sub: 'usr_1', sid: 'ses_1', role: 'DEVELOPER' }, 60);
    const verified = verifyAccessToken(token);
    expect(verified?.sub).toBe('usr_1');
    expect(verifyAccessToken(`${token}tamper`)).toBeNull();
  });

  it('produces deterministic HMAC-SHA256 webhook signatures', () => {
    const sig1 = signWebhookPayload('whsec_abc', 1700000000, 'evt_1', '{"ok":true}');
    const sig2 = signWebhookPayload('whsec_abc', 1700000000, 'evt_1', '{"ok":true}');
    expect(sig1).toBe(sig2);
    expect(sig1.startsWith('t=1700000000,v1=')).toBe(true);
  });

  it('blocks SSRF targets in webhook URL validation', () => {
    expect(validateWebhookUrl('https://127.0.0.1/hook').valid).toBe(false);
    expect(validateWebhookUrl('https://169.254.169.254/latest/meta-data').valid).toBe(false);
    expect(validateWebhookUrl('https://10.0.0.5/hook').valid).toBe(false);
    expect(validateWebhookUrl('https://localhost/hook').valid).toBe(false);
    expect(validateWebhookUrl('https://webhooks.customer.example/events').valid).toBe(true);
  });

  it('escapes HTML variables by default in templates', () => {
    const rendered = renderTemplateString('<p>Hi {{name}}</p>', { name: '<script>alert(1)</script>' }, true);
    expect(rendered).toBe('<p>Hi &lt;script&gt;alert(1)&lt;/script&gt;</p>');
  });

  it('redacts sensitive fields from log payloads', () => {
    const sanitized = redactSecrets({
      authorization: 'Bearer sm_live_abc_123',
      nested: { password: 'secret', ok: 'visible' },
    }) as Record<string, unknown>;
    expect(sanitized.authorization).toBe('[REDACTED]');
    expect((sanitized.nested as Record<string, unknown>).password).toBe('[REDACTED]');
    expect((sanitized.nested as Record<string, unknown>).ok).toBe('visible');
  });
});
