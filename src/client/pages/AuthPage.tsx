import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PublicLayout } from '../components/PublicLayout.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { apiFetch, ApiClientError } from '../lib/api.ts';

type AuthMode = 'login' | 'register' | 'verify' | 'reset';

interface SystemSandboxEmail {
  id: string;
  to_addresses: string[];
  subject: string;
  text_body: string;
  created_at: string;
}

export function AuthPage() {
  const { user, setAuthenticatedSession } = useAuth();
  const navigate = useNavigate();

  const [mode, setMode] = useState<AuthMode>('login');
  const [hasOwner, setHasOwner] = useState<boolean | null>(null);

  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [mfaPrompted, setMfaPrompted] = useState(false);

  const [verifyToken, setVerifyToken] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [resetStep, setResetStep] = useState<'request' | 'confirm'>('request');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [sandboxEmails, setSandboxEmails] = useState<SystemSandboxEmail[]>([]);

  useEffect(() => {
    if (user) navigate('/console', { replace: true });
  }, [user, navigate]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setInterval(() => {
      setResendCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(t);
  }, [resendCooldown]);

  const loadBootstrapAndSandbox = async () => {
    try {
      const boot = await apiFetch<{ hasOwner: boolean; userCount: number }>('/api/auth/bootstrap-status', {
        skipAuthRefresh: true,
      });
      setHasOwner(boot.hasOwner);
      if (!boot.hasOwner) setMode('register');
    } catch {
      // ignore
    }
    try {
      const msgs = await apiFetch<SystemSandboxEmail[]>('/api/sandbox/system-emails', { skipAuthRefresh: true });
      setSandboxEmails(msgs);
    } catch {
      // hidden in production
    }
  };

  useEffect(() => {
    void loadBootstrapAndSandbox();
  }, []);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const res = await apiFetch<{
        email: string;
        globalRole: string;
        previewVerificationToken?: string;
      }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ email, name, password }),
        skipAuthRefresh: true,
      });
      setNotice(
        `Account created (${res.globalRole}). Enter the 6-digit OTP sent to ${res.email} (valid for 5 minutes).${
          res.previewVerificationToken ? ' Preview OTP pre-filled below.' : ''
        }`
      );
      if (res.previewVerificationToken) {
        setVerifyToken(res.previewVerificationToken);
      }
      setResendCooldown(60);
      setMode('verify');
      await loadBootstrapAndSandbox();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Registration failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const res = await apiFetch<{ email: string }>('/api/auth/verify-email', {
        method: 'POST',
        body: JSON.stringify({
          token: verifyToken.trim(),
          email: email.trim() || undefined,
        }),
        skipAuthRefresh: true,
      });
      setEmail(res.email);
      setNotice('Email verified. You can now sign in with your password.');
      setMode('login');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Verification failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleResendOtp = async () => {
    if (!email.trim()) {
      setError('Enter your registered email address first.');
      return;
    }
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const res = await apiFetch<{ accepted: boolean; previewVerificationToken?: string }>(
        '/api/auth/verify-email/resend',
        {
          method: 'POST',
          body: JSON.stringify({ email: email.trim() }),
          skipAuthRefresh: true,
        }
      );
      if (res.previewVerificationToken) {
        setVerifyToken(res.previewVerificationToken);
      }
      setResendCooldown(60);
      setNotice('A fresh 6-digit OTP has been sent (valid for 5 minutes).');
      await loadBootstrapAndSandbox();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not resend OTP.');
    } finally {
      setBusy(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const res = await apiFetch<{
        mfaRequired: boolean;
        accessToken?: string;
        sessionId?: string;
        user?: NonNullable<typeof user>;
      }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password, totpCode: mfaPrompted ? totpCode : undefined }),
        skipAuthRefresh: true,
      });

      if (res.mfaRequired) {
        setMfaPrompted(true);
        setNotice('Enter the 6-digit code from your authenticator app.');
        return;
      }

      if (res.user && res.accessToken && res.sessionId) {
        await setAuthenticatedSession(res.user, res.accessToken, res.sessionId);
        navigate('/console');
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Login failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleResetRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const res = await apiFetch<{ previewResetToken?: string }>('/api/auth/password-reset/request', {
        method: 'POST',
        body: JSON.stringify({ email }),
        skipAuthRefresh: true,
      });
      setNotice('If that email exists, a reset token has been generated.');
      if (res.previewResetToken) setResetToken(res.previewResetToken);
      setResetStep('confirm');
      await loadBootstrapAndSandbox();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Reset request failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleResetConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await apiFetch('/api/auth/password-reset/confirm', {
        method: 'POST',
        body: JSON.stringify({ token: resetToken, newPassword }),
        skipAuthRefresh: true,
      });
      setNotice('Password updated and previous sessions revoked. Sign in below.');
      setResetStep('request');
      setMode('login');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Password reset failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <PublicLayout>
      <div className="max-w-[1040px] mx-auto px-6 py-14 grid grid-cols-1 lg:grid-cols-12 gap-10">
        <div className="lg:col-span-6 space-y-6">
          <div>
            <p className="text-xs font-semibold text-[#47D7CE] mb-2">Account Access</p>
            <h1 className="text-3xl font-bold text-white">
              {mode === 'register'
                ? hasOwner === false
                  ? 'Claim Platform Owner & Create Workspace'
                  : 'Create SaffatMail Account'
                : mode === 'verify'
                  ? 'Verify Your Email'
                  : mode === 'reset'
                    ? 'Reset Password'
                    : 'Sign In to SaffatMail'}
            </h1>
            {hasOwner === false && mode === 'register' && (
              <p className="text-sm text-[#9AA8C7] mt-2">
                No Platform Owner exists yet. The first verified registration claims the Owner role and locks
                first-run setup automatically.
              </p>
            )}
          </div>

          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#10182B] border border-[#ADBEE6]/14 w-fit">
            {(
              [
                ['login', 'Sign In'],
                ['register', 'Register'],
                ['verify', 'Verify Email'],
                ['reset', 'Reset'],
              ] as const
            ).map(([tab, label]) => (
              <button
                key={tab}
                type="button"
                onClick={() => {
                  setMode(tab);
                  setError('');
                  setNotice('');
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  mode === tab ? 'bg-[#8B70FF] text-white' : 'text-[#9AA8C7] hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {error && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-200">
              {error}
            </div>
          )}
          {notice && (
            <div className="rounded-xl border border-[#47D7CE]/40 bg-[#47D7CE]/10 p-3.5 text-xs text-[#EEF2FF]">
              {notice}
            </div>
          )}

          {mode === 'register' && (
            <form onSubmit={handleRegister} className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#9AA8C7] mb-1.5">Full Name</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Amina Saffat"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-sm text-white focus:outline-none focus:border-[#8B70FF]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#9AA8C7] mb-1.5">Work Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@company.example"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-sm text-white focus:outline-none focus:border-[#8B70FF]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#9AA8C7] mb-1.5">Password (min 8 chars)</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-sm text-white focus:outline-none focus:border-[#8B70FF]"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 px-4 rounded-lg bg-[#8B70FF] hover:bg-[#7B5EFF] disabled:opacity-50 text-sm font-semibold text-white transition-colors"
              >
                {busy ? 'Creating Account...' : 'Create Account'}
              </button>
            </form>
          )}

          {mode === 'verify' && (
            <form onSubmit={handleVerify} className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#9AA8C7] mb-1.5">Registered Email</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@company.example"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-sm text-white focus:outline-none focus:border-[#8B70FF]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#9AA8C7] mb-1.5">6-Digit Verification OTP</label>
                <input
                  type="text"
                  required
                  inputMode="numeric"
                  maxLength={64}
                  value={verifyToken}
                  onChange={(e) => setVerifyToken(e.target.value)}
                  placeholder="123456"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-base font-mono tracking-widest text-white focus:outline-none focus:border-[#8B70FF]"
                />
              </div>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <button
                  type="submit"
                  disabled={busy}
                  className="flex-1 py-2.5 px-4 rounded-lg bg-[#8B70FF] hover:bg-[#7B5EFF] disabled:opacity-50 text-sm font-semibold text-white transition-colors"
                >
                  {busy ? 'Verifying...' : 'Verify OTP'}
                </button>
                <button
                  type="button"
                  disabled={busy || resendCooldown > 0}
                  onClick={() => void handleResendOtp()}
                  className="px-4 py-2.5 rounded-lg border border-[#ADBEE6]/20 text-xs font-semibold text-[#EEF2FF] hover:border-[#8B70FF] disabled:opacity-50 whitespace-nowrap"
                >
                  {resendCooldown > 0 ? `Resend (${resendCooldown}s)` : 'Resend OTP'}
                </button>
              </div>
            </form>
          )}

          {mode === 'login' && (
            <form onSubmit={handleLogin} className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#9AA8C7] mb-1.5">Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-sm text-white focus:outline-none focus:border-[#8B70FF]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#9AA8C7] mb-1.5">Password</label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-sm text-white focus:outline-none focus:border-[#8B70FF]"
                />
              </div>
              {mfaPrompted && (
                <div>
                  <label className="block text-xs font-medium text-[#47D7CE] mb-1.5">Authenticator TOTP Code</label>
                  <input
                    type="text"
                    required
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    placeholder="123456"
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#080D1B] border border-[#47D7CE]/40 text-sm font-mono text-white focus:outline-none focus:border-[#47D7CE]"
                  />
                </div>
              )}
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 px-4 rounded-lg bg-[#8B70FF] hover:bg-[#7B5EFF] disabled:opacity-50 text-sm font-semibold text-white transition-colors"
              >
                {busy ? 'Signing In...' : 'Sign In'}
              </button>
            </form>
          )}

          {mode === 'reset' && (
            <form
              onSubmit={resetStep === 'request' ? handleResetRequest : handleResetConfirm}
              className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-6 space-y-4"
            >
              {resetStep === 'request' ? (
                <>
                  <div>
                    <label className="block text-xs font-medium text-[#9AA8C7] mb-1.5">Account Email</label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-sm text-white focus:outline-none focus:border-[#8B70FF]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full py-2.5 px-4 rounded-lg bg-[#8B70FF] hover:bg-[#7B5EFF] disabled:opacity-50 text-sm font-semibold text-white transition-colors"
                  >
                    {busy ? 'Sending Token...' : 'Request Password Reset'}
                  </button>
                </>
              ) : (
                <>
                  <div>
                    <label className="block text-xs font-medium text-[#9AA8C7] mb-1.5">Reset Token</label>
                    <input
                      type="text"
                      required
                      value={resetToken}
                      onChange={(e) => setResetToken(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs font-mono text-white focus:outline-none focus:border-[#8B70FF]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#9AA8C7] mb-1.5">New Password (min 8 chars)</label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-sm text-white focus:outline-none focus:border-[#8B70FF]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full py-2.5 px-4 rounded-lg bg-[#8B70FF] hover:bg-[#7B5EFF] disabled:opacity-50 text-sm font-semibold text-white transition-colors"
                  >
                    {busy ? 'Updating Password...' : 'Confirm Password Reset'}
                  </button>
                </>
              )}
            </form>
          )}
        </div>

        {/* Preview Sandbox System Inbox (helps verify registration/reset tokens locally without external email) */}
        <div className="lg:col-span-6 space-y-4">
          <div className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-white">Local Verification &amp; Reset Sandbox</h2>
                <p className="text-xs text-[#9AA8C7] mt-0.5">
                  Captures verification and password-reset emails in non-production preview mode.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadBootstrapAndSandbox()}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[#ADBEE6]/20 text-[#EEF2FF] hover:border-[#8B70FF]"
              >
                Refresh
              </button>
            </div>

            {sandboxEmails.length === 0 ? (
              <p className="text-xs text-[#9AA8C7] py-6 border-t border-[#ADBEE6]/10">
                No system verification emails captured yet. Register an account to see its verification message here.
              </p>
            ) : (
              <div className="divide-y divide-[#ADBEE6]/10 border-t border-[#ADBEE6]/10">
                {sandboxEmails.map((m) => (
                  <div key={m.id} className="py-3 space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-white">{m.subject}</span>
                      <span className="text-[#9AA8C7] font-mono tabular-nums">
                        {new Date(m.created_at).toLocaleTimeString()}
                      </span>
                    </div>
                    <div className="text-xs text-[#9AA8C7]">To: {m.to_addresses.join(', ')}</div>
                    <pre className="text-[11px] font-mono text-[#47D7CE] bg-[#080D1B] p-2.5 rounded-lg overflow-x-auto">
                      {m.text_body}
                    </pre>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </PublicLayout>
  );
}
