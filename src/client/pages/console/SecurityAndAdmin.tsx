import React, { useCallback, useEffect, useState } from 'react';
import { Download, RotateCcw, ShieldAlert } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { apiFetch, ApiClientError } from '../../lib/api.ts';

export function SecurityPage() {
  const { user, organizations, sessionId } = useAuth();
  const [sessions, setSessions] = useState<
    Array<{ id: string; user_agent: string | null; ip_address: string | null; revoked_at: string | null; created_at: string }>
  >([]);
  const [events, setEvents] = useState<Array<{ id: string; event_type: string; ip_address: string | null; created_at: string }>>([]);
  const [mfaSecret, setMfaSecret] = useState<{ secretBase32: string; otpauthUrl: string } | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [mfaEnabled, setMfaEnabled] = useState(Boolean(user?.mfaEnabled));
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const res = await apiFetch<{ sessions: typeof sessions; securityEvents: typeof events }>('/api/auth/sessions');
    setSessions(res.sessions);
    setEvents(res.securityEvents);
  }, []);

  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);

  const startMfaSetup = async () => {
    setError('');
    try {
      const res = await apiFetch<{ secretBase32: string; otpauthUrl: string }>('/api/auth/mfa/setup', { method: 'POST' });
      setMfaSecret(res);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to start MFA setup.');
    }
  };

  const confirmMfaEnable = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiFetch('/api/auth/mfa/enable', {
        method: 'POST',
        body: JSON.stringify({ code: mfaCode }),
      });
      setMfaEnabled(true);
      setMfaSecret(null);
      setMfaCode('');
      setMessage('TOTP Multi-Factor Authentication is now enabled.');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Invalid MFA code.');
    }
  };

  const disableMfa = async () => {
    await apiFetch('/api/auth/mfa/disable', { method: 'POST' });
    setMfaEnabled(false);
    setMessage('TOTP Multi-Factor Authentication disabled.');
    await load();
  };

  const revoke = async (id: string) => {
    await apiFetch(`/api/auth/sessions/${id}`, { method: 'DELETE' });
    await load();
  };

  const exportWorkspace = async () => {
    const orgId = organizations[0]?.id;
    if (!orgId) return;
    const data = await apiFetch<unknown>(`/api/console/organizations/${orgId}/export`, { method: 'POST' });
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `saffatmail-workspace-export-${orgId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Account Security &amp; Sessions</h1>
          <p className="text-xs text-[#9AA8C7] mt-1">
            Manage TOTP MFA, revoke active sessions, inspect login history, and export workspace data.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void exportWorkspace()}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-[#ADBEE6]/20 text-xs font-medium text-white hover:border-[#8B70FF]"
        >
          <Download className="w-3.5 h-3.5" /> Export Workspace JSON
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-200">{error}</div>
      )}
      {message && (
        <div className="rounded-xl border border-[#47D7CE]/40 bg-[#47D7CE]/10 p-3.5 text-xs text-[#EEF2FF]">
          {message}
        </div>
      )}

      {/* TOTP MFA */}
      <section className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-white">Two-Factor Authentication (TOTP)</h2>
            <p className="text-xs text-[#9AA8C7]">
              Status: <span className="font-mono text-white">{mfaEnabled ? 'Enabled' : 'Disabled'}</span>
            </p>
          </div>
          {!mfaEnabled ? (
            <button
              type="button"
              onClick={() => void startMfaSetup()}
              className="px-4 py-2 rounded-lg bg-[#8B70FF] text-xs font-semibold text-white"
            >
              Configure TOTP
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void disableMfa()}
              className="px-4 py-2 rounded-lg border border-rose-500/40 text-xs font-semibold text-rose-300"
            >
              Disable TOTP
            </button>
          )}
        </div>

        {mfaSecret && (
          <form onSubmit={confirmMfaEnable} className="pt-4 border-t border-[#ADBEE6]/12 space-y-3">
            <div className="text-xs text-[#9AA8C7]">
              Add this Base32 secret to your authenticator app: <code className="text-[#47D7CE]">{mfaSecret.secretBase32}</code>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                required
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value)}
                placeholder="6-digit code"
                className="px-3 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs font-mono text-white"
              />
              <button type="submit" className="px-4 py-2 rounded-lg bg-[#8B70FF] text-xs font-semibold text-white">
                Verify &amp; Enable
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Active & Historical Sessions */}
      <section className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#ADBEE6]/12 text-sm font-semibold text-white">Sessions</div>
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#ADBEE6]/12 text-[#9AA8C7]">
            <tr>
              <th className="py-2.5 px-4">Session ID</th>
              <th className="py-2.5 px-4">Client</th>
              <th className="py-2.5 px-4">State</th>
              <th className="py-2.5 px-4 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#ADBEE6]/10">
            {sessions.map((s) => (
              <tr key={s.id}>
                <td className="py-2.5 px-4 font-mono text-[#47D7CE]">
                  {s.id} {s.id === sessionId ? '(current)' : ''}
                </td>
                <td className="py-2.5 px-4 text-[#9AA8C7] truncate max-w-[260px]">
                  {s.ip_address || 'local'} · {s.user_agent || 'Browser'}
                </td>
                <td className={`py-2.5 px-4 font-mono ${s.revoked_at ? 'text-rose-400' : 'text-emerald-400'}`}>
                  {s.revoked_at ? 'revoked' : 'active'}
                </td>
                <td className="py-2.5 px-4 text-right">
                  {!s.revoked_at && (
                    <button type="button" onClick={() => void revoke(s.id)} className="text-rose-300 hover:text-rose-200">
                      Revoke
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {/* Login & Security History */}
      <section className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#ADBEE6]/12 text-sm font-semibold text-white">Security Event History</div>
        <div className="divide-y divide-[#ADBEE6]/10 text-xs">
          {events.map((ev) => (
            <div key={ev.id} className="px-5 py-2.5 flex items-center justify-between">
              <span className="font-mono text-white">{ev.event_type}</span>
              <span className="font-mono text-[#9AA8C7] tabular-nums">
                {ev.ip_address || 'local'} · {new Date(ev.created_at).toLocaleString()}
              </span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export function AdminConsolePage() {
  const { user } = useAuth();
  const [overview, setOverview] = useState<{
    users: { total: number; suspended: number };
    organizations: number;
    projects: number;
    emailsByStatus: Array<{ status: string; count: number }>;
    queueStats: Array<{ status: string; count: number }>;
    providers: Array<{ id: string; name: string; provider_type: string; is_active: boolean }>;
  } | null>(null);
  const [users, setUsers] = useState<
    Array<{ id: string; email: string; name: string; global_role: string; status: string }>
  >([]);
  const [projects, setProjects] = useState<
    Array<{ id: string; name: string; organization_name: string; daily_quota_limit: number; monthly_quota_limit: number; suspended: boolean }>
  >([]);
  const [dlqJobs, setDlqJobs] = useState<
    Array<{ id: string; job_key: string; attempts: number; last_error: string | null; updated_at: string }>
  >([]);
  const [auditLogs, setAuditLogs] = useState<
    Array<{ id: string; actor_email: string | null; action: string; target_type: string; target_id: string; created_at: string }>
  >([]);

  const [providerName, setProviderName] = useState('Resend HTTP Relay');
  const [providerType, setProviderType] = useState<'local_sink' | 'smtp_relay' | 'http_api'>('local_sink');
  const [providerApiUrl, setProviderApiUrl] = useState('https://api.resend.com/emails');
  const [providerApiKey, setProviderApiKey] = useState('');
  const [providerSmtpHost, setProviderSmtpHost] = useState('');
  const [providerSmtpPort, setProviderSmtpPort] = useState('587');
  const [providerSmtpUser, setProviderSmtpUser] = useState('');
  const [providerSmtpPass, setProviderSmtpPass] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadAll = useCallback(async () => {
    setError('');
    try {
      const [ov, us, pr, dlq, al] = await Promise.all([
        apiFetch<NonNullable<typeof overview>>('/api/admin/overview'),
        apiFetch<typeof users>('/api/admin/users'),
        apiFetch<typeof projects>('/api/admin/projects'),
        apiFetch<typeof dlqJobs>('/api/admin/dlq'),
        apiFetch<typeof auditLogs>('/api/admin/audit-logs'),
      ]);
      setOverview(ov);
      setUsers(us);
      setProjects(pr);
      setDlqJobs(dlq);
      setAuditLogs(al);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Admin data load failed.');
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const toggleUserSuspend = async (u: (typeof users)[number]) => {
    setError('');
    try {
      await apiFetch(`/api/admin/users/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: u.status === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED' }),
      });
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Moderation failed.');
    }
  };

  const bumpProjectQuota = async (p: (typeof projects)[number]) => {
    setError('');
    try {
      await apiFetch(`/api/admin/projects/${p.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          dailyQuotaLimit: p.daily_quota_limit + 250,
          monthlyQuotaLimit: p.monthly_quota_limit + 5000,
        }),
      });
      setNotice(`Increased quota for ${p.name}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Quota update failed.');
    }
  };

  const saveProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await apiFetch('/api/admin/providers', {
        method: 'POST',
        body: JSON.stringify({
          name: providerName,
          providerType,
          isActive: true,
          configPublic:
            providerType === 'http_api'
              ? { apiUrl: providerApiUrl }
              : providerType === 'smtp_relay'
                ? { smtpHost: providerSmtpHost, smtpPort: Number(providerSmtpPort), smtpUser: providerSmtpUser }
                : { description: 'Local sandbox sink' },
          secretCredentials:
            providerType === 'http_api' && providerApiKey
              ? { apiKey: providerApiKey }
              : providerType === 'smtp_relay' && providerSmtpPass
                ? { smtpPass: providerSmtpPass }
                : undefined,
        }),
      });
      setProviderApiKey('');
      setProviderSmtpPass('');
      setNotice('Provider configuration saved with AES-256-GCM encrypted credentials.');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Provider update failed.');
    }
  };

  const replayDlq = async (jobId: string) => {
    await apiFetch(`/api/admin/dlq/${jobId}/replay`, { method: 'POST' });
    setNotice(`Replayed dead-letter job ${jobId}.`);
    await loadAll();
  };

  if (!user || !['OWNER', 'ADMIN'].includes(user.globalRole)) {
    return (
      <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-6 text-sm text-rose-200">
        Access denied. Platform Owner or Administrator privileges are required.
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex items-center gap-3">
        <ShieldAlert className="w-6 h-6 text-[#47D7CE]" />
        <div>
          <h1 className="text-2xl font-bold text-white">Platform Owner &amp; Admin Console</h1>
          <p className="text-xs text-[#9AA8C7]">
            Role: <span className="font-mono text-white">{user.globalRole}</span> · Every privileged action is logged to
            immutable audit history.
          </p>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-200">{error}</div>
      )}
      {notice && (
        <div className="rounded-xl border border-[#47D7CE]/40 bg-[#47D7CE]/10 p-3.5 text-xs text-[#EEF2FF]">{notice}</div>
      )}

      {overview && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-xl border border-[#ADBEE6]/14 bg-[#10182B] p-4">
            <div className="text-xs text-[#9AA8C7]">Users</div>
            <div className="text-xl font-bold text-white tabular-nums mt-1">
              {overview.users.total} <span className="text-xs font-normal text-[#9AA8C7]">({overview.users.suspended} suspended)</span>
            </div>
          </div>
          <div className="rounded-xl border border-[#ADBEE6]/14 bg-[#10182B] p-4">
            <div className="text-xs text-[#9AA8C7]">Workspaces / Projects</div>
            <div className="text-xl font-bold text-white tabular-nums mt-1">
              {overview.organizations} / {overview.projects}
            </div>
          </div>
          <div className="rounded-xl border border-[#ADBEE6]/14 bg-[#10182B] p-4">
            <div className="text-xs text-[#9AA8C7]">Active Provider</div>
            <div className="text-sm font-mono text-[#47D7CE] mt-2">
              {overview.providers.find((p) => p.is_active)?.name || 'local_sink'}
            </div>
          </div>
          <div className="rounded-xl border border-[#ADBEE6]/14 bg-[#10182B] p-4">
            <div className="text-xs text-[#9AA8C7]">Dead-Letter Jobs</div>
            <div className="text-xl font-bold text-white tabular-nums mt-1">{dlqJobs.length}</div>
          </div>
        </div>
      )}

      {/* Owner Provider Configuration */}
      {user.globalRole === 'OWNER' && (
        <form onSubmit={saveProvider} className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-6 space-y-4">
          <h2 className="text-base font-semibold text-white">Upstream Delivery Provider (Owner Only)</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              required
              value={providerName}
              onChange={(e) => setProviderName(e.target.value)}
              placeholder="Provider Name"
              className="px-3 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs text-white"
            />
            <select
              value={providerType}
              onChange={(e) => setProviderType(e.target.value as typeof providerType)}
              className="px-3 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs text-white"
            >
              <option value="local_sink">local_sink (Preview Sandbox)</option>
              <option value="smtp_relay">smtp_relay (Nodemailer TLS)</option>
              <option value="http_api">http_api (HTTPS Provider JSON)</option>
            </select>
          </div>
          {providerType === 'http_api' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="url"
                value={providerApiUrl}
                onChange={(e) => setProviderApiUrl(e.target.value)}
                placeholder="https://api.resend.com/emails"
                className="px-3 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs font-mono text-white"
              />
              <input
                type="password"
                value={providerApiKey}
                onChange={(e) => setProviderApiKey(e.target.value)}
                placeholder="Provider API Key (encrypted at rest)"
                className="px-3 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs font-mono text-white"
              />
            </div>
          )}
          {providerType === 'smtp_relay' && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <input
                type="text"
                value={providerSmtpHost}
                onChange={(e) => setProviderSmtpHost(e.target.value)}
                placeholder="smtp.provider.example"
                className="px-3 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs font-mono text-white"
              />
              <input
                type="number"
                value={providerSmtpPort}
                onChange={(e) => setProviderSmtpPort(e.target.value)}
                placeholder="587"
                className="px-3 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs font-mono text-white"
              />
              <input
                type="text"
                value={providerSmtpUser}
                onChange={(e) => setProviderSmtpUser(e.target.value)}
                placeholder="SMTP User"
                className="px-3 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs font-mono text-white"
              />
              <input
                type="password"
                value={providerSmtpPass}
                onChange={(e) => setProviderSmtpPass(e.target.value)}
                placeholder="SMTP Password"
                className="px-3 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs font-mono text-white"
              />
            </div>
          )}
          <button type="submit" className="px-4 py-2 rounded-lg bg-[#8B70FF] text-xs font-semibold text-white">
            Activate Provider
          </button>
        </form>
      )}

      {/* Users Moderation */}
      <section className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#ADBEE6]/12 text-sm font-semibold text-white">User Moderation</div>
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#ADBEE6]/12 text-[#9AA8C7]">
            <tr>
              <th className="py-2.5 px-4">Email</th>
              <th className="py-2.5 px-4">Role</th>
              <th className="py-2.5 px-4">Status</th>
              <th className="py-2.5 px-4 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#ADBEE6]/10">
            {users.map((u) => (
              <tr key={u.id}>
                <td className="py-2.5 px-4 text-white">{u.email}</td>
                <td className="py-2.5 px-4 font-mono text-[#47D7CE]">{u.global_role}</td>
                <td className="py-2.5 px-4 font-mono text-[#9AA8C7]">{u.status}</td>
                <td className="py-2.5 px-4 text-right">
                  {u.global_role !== 'OWNER' && (
                    <button
                      type="button"
                      onClick={() => void toggleUserSuspend(u)}
                      className="text-xs font-medium text-amber-300 hover:text-amber-200"
                    >
                      {u.status === 'SUSPENDED' ? 'Reactivate' : 'Suspend'}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {/* Project Quotas (Owner) */}
      <section className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#ADBEE6]/12 text-sm font-semibold text-white">Project Quotas</div>
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#ADBEE6]/12 text-[#9AA8C7]">
            <tr>
              <th className="py-2.5 px-4">Project</th>
              <th className="py-2.5 px-4">Daily Limit</th>
              <th className="py-2.5 px-4">Monthly Limit</th>
              <th className="py-2.5 px-4 text-right">Policy</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#ADBEE6]/10">
            {projects.map((p) => (
              <tr key={p.id}>
                <td className="py-2.5 px-4 text-white">
                  {p.organization_name} / {p.name}
                </td>
                <td className="py-2.5 px-4 font-mono tabular-nums">{p.daily_quota_limit}</td>
                <td className="py-2.5 px-4 font-mono tabular-nums">{p.monthly_quota_limit}</td>
                <td className="py-2.5 px-4 text-right">
                  {user.globalRole === 'OWNER' && (
                    <button
                      type="button"
                      onClick={() => void bumpProjectQuota(p)}
                      className="text-xs text-[#47D7CE] hover:underline"
                    >
                      +250 Daily / +5k Monthly
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {/* Dead-Letter Queue */}
      {dlqJobs.length > 0 && (
        <section className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] overflow-hidden">
          <div className="px-5 py-4 border-b border-[#ADBEE6]/12 text-sm font-semibold text-white">Dead-Letter Queue</div>
          <div className="divide-y divide-[#ADBEE6]/10">
            {dlqJobs.map((j) => (
              <div key={j.id} className="px-5 py-3 flex items-center justify-between text-xs">
                <div>
                  <div className="font-mono text-white">{j.job_key}</div>
                  <div className="text-rose-300">{j.last_error}</div>
                </div>
                <button
                  type="button"
                  onClick={() => void replayDlq(j.id)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#8B70FF] text-white"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Replay
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Immutable Audit Log */}
      <section className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#ADBEE6]/12 text-sm font-semibold text-white">Immutable Audit Log</div>
        <div className="divide-y divide-[#ADBEE6]/10 text-xs">
          {auditLogs.map((a) => (
            <div key={a.id} className="px-5 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-mono text-[#47D7CE]">{a.action}</span>{' '}
                <span className="text-[#9AA8C7]">
                  on {a.target_type} ({a.target_id})
                </span>
              </div>
              <div className="font-mono text-[#9AA8C7] tabular-nums">
                {a.actor_email || 'system'} · {new Date(a.created_at).toLocaleString()}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
