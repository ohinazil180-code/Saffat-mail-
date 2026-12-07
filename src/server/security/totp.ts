import * as OTPAuth from 'otpauth';

export function createTotpSecret(email: string): {
  secretBase32: string;
  otpauthUrl: string;
} {
  const totp = new OTPAuth.TOTP({
    issuer: 'SaffatMail',
    label: email,
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
  });
  return {
    secretBase32: totp.secret.base32,
    otpauthUrl: totp.toString(),
  };
}

export function verifyTotpCode(secretBase32: string, code: string): boolean {
  try {
    const totp = new OTPAuth.TOTP({
      issuer: 'SaffatMail',
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(secretBase32),
    });
    const delta = totp.validate({ token: code.trim(), window: 1 });
    return delta !== null;
  } catch {
    return false;
  }
}
