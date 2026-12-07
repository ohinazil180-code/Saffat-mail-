import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Download, Mail, Plus, RotateCcw, Send, ShieldAlert, Trash2, Wifi } from 'lucide-react';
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

interface GmailAccountItem {
  id: string;
  emailAddress: string;
  senderName: string;
  accountLabel: string | null;
  enabled: boolean;
  dailyLimit: number;
  sentToday: number;
  remainingToday: number;
  connectionStatus: string;
  lastSuccessAt: string | null;
  lastError: string | null;
}

interface GmailPoolResponse {
  accounts: GmailAccountItem[];
  summary: {
    totalAccounts: number;
    enabledAccounts: number;
    totalSentToday: number;
    totalDailyLimit: number;
    remainingEstimatedQuota: number;
  };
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
    Array<{ id: string; email: string; name: string; global_role: string; status: string; email_verified_at: string | null }>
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
  const [gmailPool, setGmailPool] = useState<GmailPoolResponse | null>(null);

  // Provider state
  const [providerName, setProviderName] = useState('Resend HTTP Relay');
  const [providerType, setProviderType] = useState<'local_sink' | 'smtp_relay' | 'http_api' | 'gmail_pool'>('local_sink');
  const [providerApiUrl, setProviderApiUrl] = useState('https://api.resend.com/emails');
  const [providerApiKey, setProviderApiKey] = useState('');
  const [providerSmtpHost, setProviderSmtpHost] = useState('');
  const [providerSmtpPort, setProviderSmtpPort] = useState('587');
  const [providerSmtpUser, setProviderSmtpUser] = useState('');
  const [providerSmtpPass, setProviderSmtpPass] = useState('');

  // Gmail SMTP account setup state
  const [gmailEmail, setGmailEmail] = useState('');
  const [gmailAppPass, setGmailAppPass] = useState('');
  const [gmailSenderName, setGmailSenderName] = useState('');
  const [gmailLabel, setGmailLabel] = useState('');
  const [gmailDailyLimit, setGmailDailyLimit] = useState('400');
  const [testingGmailId, setTestingGmailId] = useState<string | null>(null);
  const [testTargetEmail, setTestTargetEmail] = useState('');
  const [confirmDeleteGmailId, setConfirmDeleteGmailId] = useState<string | null>(null);
  const [editingGmail, setEditingGmail] = useState<{ id: string; senderName: string; dailyLimit: string; accountLabel: string } | null>(null);

  // Admin Manual & Bulk Composer state
  const [userSearch, setUserSearch] = useState('');
  const [userStatusFilter, setUserStatusFilter] = useState<'ALL' | 'ACTIVE' | 'PENDING_VERIFICATION' | 'SUSPENDED'>('ALL');
  const [recipientMode, setRecipientMode] = useState<'single' | 'selected' | 'all_eligible'>('single');
  const [customRecipient, setCustomRecipient] = useState('');
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [composerGmailId, setComposerGmailId] = useState('auto');
  const [composerSenderOverride, setComposerSenderOverride] = useState('');
  const [composerSubject, setComposerSubject] = useState('');
  const [composerBody, setComposerBody] = useState('');
  const [showSendConfirm, setShowSendConfirm] = useState(false);
  const [sendingManual, setSendingManual] = useState(false);

  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadAll = useCallback(async () => {
    setError('');
    try {
      const [ov, us, pr, dlq, al, gm] = await Promise.all([
        apiFetch<NonNullable<typeof overview>>('/api/admin/overview'),
        apiFetch<typeof users>('/api/admin/users'),
        apiFetch<typeof projects>('/api/admin/projects'),
        apiFetch<typeof dlqJobs>('/api/admin/dlq'),
        apiFetch<typeof auditLogs>('/api/admin/audit-logs'),
        apiFetch<GmailPoolResponse>('/api/admin/gmail-accounts'),
      ]);
      setOverview(ov);
      setUsers(us);
      setProjects(pr);
      setDlqJobs(dlq);
      setAuditLogs(al);
      setGmailPool(gm);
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
                : providerType === 'gmail_pool'
                  ? { description: 'Multi-account Gmail SMTP Pool (smtp.gmail.com TLS)' }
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
      setNotice(`Provider '${providerName}' activated cleanly.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Provider update failed.');
    }
  };

  const addGmailAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await apiFetch('/api/admin/gmail-accounts', {
        method: 'POST',
        body: JSON.stringify({
          emailAddress: gmailEmail.trim(),
          appPassword: gmailAppPass.trim(),
          senderName: gmailSenderName.trim() || undefined,
          accountLabel: gmailLabel.trim() || undefined,
          dailyLimit: Number(gmailDailyLimit) || 400,
        }),
      });
      setGmailEmail('');
      setGmailAppPass('');
      setGmailSenderName('');
      setGmailLabel('');
      setGmailDailyLimit('400');
      setNotice('Gmail SMTP account added with encrypted App Password. Use Test Connection to verify smtp.gmail.com.');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to add Gmail SMTP account.');
    }
  };

  const toggleGmailEnabled = async (acc: GmailAccountItem) => {
    setError('');
    try {
      await apiFetch(`/api/admin/gmail-accounts/${acc.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !acc.enabled }),
      });
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to update Gmail account.');
    }
  };

  const saveGmailEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingGmail) return;
    setError('');
    try {
      await apiFetch(`/api/admin/gmail-accounts/${editingGmail.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          senderName: editingGmail.senderName,
          accountLabel: editingGmail.accountLabel || null,
          dailyLimit: Number(editingGmail.dailyLimit) || 400,
        }),
      });
      setEditingGmail(null);
      setNotice('Updated Gmail SMTP account settings.');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to update Gmail account.');
    }
  };

  const testGmailConnection = async (accountId: string) => {
    setError('');
    setNotice('');
    setTestingGmailId(accountId);
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>(`/api/admin/gmail-accounts/${accountId}/test`, {
        method: 'POST',
        body: JSON.stringify({
          sendTestTo: testTargetEmail.trim() || undefined,
        }),
      });
      if (res.ok) {
        setNotice(res.message);
      } else {
        setError(res.message);
      }
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'SMTP test failed.');
    } finally {
      setTestingGmailId(null);
    }
  };

  const removeGmailAccount = async (accountId: string) => {
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/admin/gmail-accounts/${accountId}`, { method: 'DELETE' });
      setConfirmDeleteGmailId(null);
      setNotice('Gmail SMTP account and encrypted credentials securely deleted.');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to remove account.');
    }
  };

  const filteredPickerUsers = users.filter((u) => {
    const q = userSearch.trim().toLowerCase();
    const matchText = !q || u.email.toLowerCase().includes(q) || u.name.toLowerCase().includes(q);
    const matchStatus = userStatusFilter === 'ALL' || u.status === userStatusFilter;
    return matchText && matchStatus;
  });

  const eligibleUsersCount = users.filter((u) => u.status === 'ACTIVE' && Boolean(u.email_verified_at)).length;
  const resolvedRecipientCount =
    recipientMode === 'single'
      ? customRecipient.trim()
        ? 1
        : 0
      : recipientMode === 'selected'
        ? selectedUserIds.length
        : eligibleUsersCount;

  const confirmAndSendManualEmail = async () => {
    setError('');
    setNotice('');
    setSendingManual(true);
    try {
      const res = await apiFetch<{ queuedCount: number; skippedSuppressed: number }>('/api/admin/manual-emails/send', {
        method: 'POST',
        body: JSON.stringify({
          mode: recipientMode,
          customEmail: recipientMode === 'single' ? customRecipient.trim() : undefined,
          userIds: recipientMode === 'selected' ? selectedUserIds : undefined,
          gmailAccountId: composerGmailId,
          senderNameOverride: composerSenderOverride.trim() || undefined,
          subject: composerSubject.trim(),
          bodyText: composerBody.trim(),
        }),
      });
      setShowSendConfirm(false);
      setComposerSubject('');
      setComposerBody('');
      setSelectedUserIds([]);
      setNotice(
        `Queued ${res.queuedCount} individual privacy-safe email(s) for delivery.${
          res.skippedSuppressed > 0 ? ` (${res.skippedSuppressed} suppressed recipient(s) skipped)` : ''
        }`
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Manual email dispatch failed.');
    } finally {
      setSendingManual(false);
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
              {overview.users.total}{' '}
              <span className="text-xs font-normal text-[#9AA8C7]">({overview.users.suspended} suspended)</span>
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
            <div className="text-xs text-[#9AA8C7]">Gmail Est. Remaining Today</div>
            <div className="text-xl font-bold text-white tabular-nums mt-1">
              {gmailPool ? gmailPool.summary.remainingEstimatedQuota : 0}
            </div>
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
              <option value="gmail_pool">gmail_pool (Multi-Account Gmail SMTP Pool)</option>
              <option value="smtp_relay">smtp_relay (Custom Nodemailer TLS)</option>
              <option value="http_api">http_api (Resend / HTTPS Provider JSON)</option>
            </select>
          </div>
          {providerType === 'gmail_pool' && (
            <p className="text-xs text-[#9AA8C7]">
              Uses the enabled Gmail accounts configured in the Multi-Account Gmail SMTP section below with automatic
              estimated daily quota rotation over smtp.gmail.com.
            </p>
          )}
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

      {/* Multi-Account Gmail SMTP Pool Management */}
      <section className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-white">Multi-Account Gmail SMTP Management</h2>
            <p className="text-xs text-[#9AA8C7] mt-0.5">
              Connect multiple Gmail accounts using 16-character App Passwords. Host (<span className="font-mono">smtp.gmail.com</span>) and TLS ports (465/587) are managed securely by the backend.
            </p>
          </div>
          {gmailPool && (
            <div className="flex items-center gap-4 text-xs font-mono tabular-nums text-[#9AA8C7]">
              <span>Accounts: <strong className="text-white">{gmailPool.summary.enabledAccounts}/{gmailPool.summary.totalAccounts}</strong></span>
              <span>Sent Today: <strong className="text-[#47D7CE]">{gmailPool.summary.totalSentToday}</strong></span>
              <span>Est. Remaining: <strong className="text-white">{gmailPool.summary.remainingEstimatedQuota}</strong></span>
            </div>
          )}
        </div>

        <form onSubmit={addGmailAccount} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 p-4 rounded-xl bg-[#080D1B] border border-[#ADBEE6]/12">
          <input
            type="email"
            required
            value={gmailEmail}
            onChange={(e) => setGmailEmail(e.target.value)}
            placeholder="Gmail Address"
            className="px-3 py-2 rounded-lg bg-[#10182B] border border-[#ADBEE6]/20 text-xs text-white"
          />
          <input
            type="password"
            required
            value={gmailAppPass}
            onChange={(e) => setGmailAppPass(e.target.value)}
            placeholder="Gmail App Password (16 chars)"
            className="px-3 py-2 rounded-lg bg-[#10182B] border border-[#ADBEE6]/20 text-xs font-mono text-white"
          />
          <input
            type="text"
            value={gmailSenderName}
            onChange={(e) => setGmailSenderName(e.target.value)}
            placeholder="Sender Name (default: SaffatMail)"
            className="px-3 py-2 rounded-lg bg-[#10182B] border border-[#ADBEE6]/20 text-xs text-white"
          />
          <input
            type="text"
            value={gmailLabel}
            onChange={(e) => setGmailLabel(e.target.value)}
            placeholder="Label (optional)"
            className="px-3 py-2 rounded-lg bg-[#10182B] border border-[#ADBEE6]/20 text-xs text-white"
          />
          <div className="flex gap-2">
            <input
              type="number"
              min={1}
              max={2000}
              value={gmailDailyLimit}
              onChange={(e) => setGmailDailyLimit(e.target.value)}
              title="Conservative estimated daily sending limit"
              className="w-20 px-2.5 py-2 rounded-lg bg-[#10182B] border border-[#ADBEE6]/20 text-xs font-mono tabular-nums text-white"
            />
            <button
              type="submit"
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#8B70FF] hover:bg-[#7B5EFF] text-xs font-semibold text-white"
            >
              <Plus className="w-3.5 h-3.5" /> Add
            </button>
          </div>
        </form>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="text-[#9AA8C7]">Optional Test Email Recipient:</label>
          <input
            type="email"
            value={testTargetEmail}
            onChange={(e) => setTestTargetEmail(e.target.value)}
            placeholder="Leave blank to verify AUTH only, or enter email to send test message"
            className="flex-1 min-w-[240px] max-w-md px-3 py-1.5 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs text-white"
          />
        </div>

        {editingGmail && (
          <form onSubmit={saveGmailEdit} className="p-4 rounded-xl border border-[#8B70FF]/40 bg-[#080D1B] flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-[11px] text-[#9AA8C7] mb-1">Sender Name</label>
              <input
                type="text"
                value={editingGmail.senderName}
                onChange={(e) => setEditingGmail({ ...editingGmail, senderName: e.target.value })}
                className="px-3 py-1.5 rounded-lg bg-[#10182B] border border-[#ADBEE6]/20 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#9AA8C7] mb-1">Label</label>
              <input
                type="text"
                value={editingGmail.accountLabel}
                onChange={(e) => setEditingGmail({ ...editingGmail, accountLabel: e.target.value })}
                className="px-3 py-1.5 rounded-lg bg-[#10182B] border border-[#ADBEE6]/20 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#9AA8C7] mb-1">Daily Est. Limit</label>
              <input
                type="number"
                min={1}
                max={2000}
                value={editingGmail.dailyLimit}
                onChange={(e) => setEditingGmail({ ...editingGmail, dailyLimit: e.target.value })}
                className="w-24 px-3 py-1.5 rounded-lg bg-[#10182B] border border-[#ADBEE6]/20 text-xs font-mono text-white"
              />
            </div>
            <button type="submit" className="px-3 py-1.5 rounded-lg bg-[#8B70FF] text-xs font-semibold text-white">Save</button>
            <button type="button" onClick={() => setEditingGmail(null)} className="px-3 py-1.5 rounded-lg border border-[#ADBEE6]/20 text-xs text-[#9AA8C7]">Cancel</button>
          </form>
        )}

        {!gmailPool || gmailPool.accounts.length === 0 ? (
          <p className="text-xs text-[#9AA8C7] py-4 border-t border-[#ADBEE6]/10">
            No Gmail SMTP accounts connected yet. Add one above using a Google Account 16-character App Password.
          </p>
        ) : (
          <div className="overflow-x-auto border-t border-[#ADBEE6]/10 pt-2">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#ADBEE6]/12 text-[#9AA8C7]">
                <tr>
                  <th className="py-2.5 pr-4">Gmail Account</th>
                  <th className="py-2.5 pr-4">Sender Name</th>
                  <th className="py-2.5 pr-4">Status</th>
                  <th className="py-2.5 pr-4">Est. Daily Quota</th>
                  <th className="py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ADBEE6]/10">
                {gmailPool.accounts.map((acc) => {
                  const pct = acc.dailyLimit > 0 ? Math.min(100, Math.round((acc.sentToday / acc.dailyLimit) * 100)) : 0;
                  return (
                    <tr key={acc.id}>
                      <td className="py-3 pr-4">
                        <div className="font-mono text-white">{acc.emailAddress}</div>
                        {acc.accountLabel && <div className="text-[11px] text-[#9AA8C7]">{acc.accountLabel}</div>}
                        {acc.lastError && <div className="text-[11px] text-rose-300 mt-0.5 max-w-xs">{acc.lastError}</div>}
                      </td>
                      <td className="py-3 pr-4 text-[#EEF2FF]">{acc.senderName}</td>
                      <td className="py-3 pr-4 font-mono">
                        <span className={acc.connectionStatus === 'connected' ? 'text-emerald-400' : acc.connectionStatus === 'error' ? 'text-rose-400' : 'text-[#47D7CE]'}>
                          {acc.connectionStatus}
                        </span>
                        <div className="text-[11px] text-[#9AA8C7]">{acc.enabled ? 'enabled' : 'disabled'}</div>
                      </td>
                      <td className="py-3 pr-4 font-mono tabular-nums">
                        <div className="text-white">{acc.sentToday} / {acc.dailyLimit} ({pct}%)</div>
                        <div className="text-[11px] text-[#9AA8C7]">{acc.remainingToday} est. left</div>
                      </td>
                      <td className="py-3 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          disabled={testingGmailId === acc.id}
                          onClick={() => void testGmailConnection(acc.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#47D7CE]/40 text-[#47D7CE] hover:bg-[#47D7CE]/10 disabled:opacity-50"
                        >
                          <Wifi className="w-3 h-3" /> {testingGmailId === acc.id ? 'Testing...' : 'Test'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingGmail({ id: acc.id, senderName: acc.senderName, dailyLimit: String(acc.dailyLimit), accountLabel: acc.accountLabel || '' })}
                          className="px-2 py-1 rounded-md border border-[#ADBEE6]/20 text-[#EEF2FF] hover:border-[#8B70FF]"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => void toggleGmailEnabled(acc)}
                          className="px-2 py-1 rounded-md border border-[#ADBEE6]/20 text-amber-300 hover:border-amber-400"
                        >
                          {acc.enabled ? 'Disable' : 'Enable'}
                        </button>
                        {confirmDeleteGmailId === acc.id ? (
                          <span className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void removeGmailAccount(acc.id)}
                              className="px-2 py-1 rounded-md bg-rose-600 text-white"
                            >
                              Confirm Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteGmailId(null)}
                              className="px-2 py-1 rounded-md border border-[#ADBEE6]/20 text-[#9AA8C7]"
                            >
                              Cancel
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteGmailId(acc.id)}
                            aria-label={`Remove ${acc.emailAddress}`}
                            className="inline-flex items-center p-1 text-rose-400 hover:text-rose-300"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Admin Manual & Bulk Email Composer */}
      <section className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-6 space-y-5">
        <div className="flex items-center gap-2.5">
          <Mail className="w-5 h-5 text-[#8B70FF]" />
          <div>
            <h2 className="text-base font-semibold text-white">Manual Admin Email Composer (Privacy-Safe Dispatch)</h2>
            <p className="text-xs text-[#9AA8C7]">
              Queues one individual email per recipient so addresses are never exposed in CC/To headers.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-[11px] text-[#9AA8C7] mb-1">Sender Gmail Account</label>
            <select
              value={composerGmailId}
              onChange={(e) => setComposerGmailId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs text-white"
            >
              <option value="auto">Auto-select eligible account (or active provider)</option>
              {gmailPool?.accounts.filter((a) => a.enabled).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.emailAddress} ({a.remainingToday} left)
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-[#9AA8C7] mb-1">Sender Name Override (optional)</label>
            <input
              type="text"
              value={composerSenderOverride}
              onChange={(e) => setComposerSenderOverride(e.target.value)}
              placeholder="Defaults to selected account name"
              className="w-full px-3 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs text-white"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[#9AA8C7] mb-1">Recipient Mode</label>
            <select
              value={recipientMode}
              onChange={(e) => setRecipientMode(e.target.value as typeof recipientMode)}
              className="w-full px-3 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs text-white"
            >
              <option value="single">Single Custom Email Address</option>
              <option value="selected">Select Registered Users ({selectedUserIds.length})</option>
              <option value="all_eligible">All Eligible Verified Users ({eligibleUsersCount})</option>
            </select>
          </div>
        </div>

        {recipientMode === 'single' && (
          <div>
            <label className="block text-[11px] text-[#9AA8C7] mb-1">Recipient Email Address</label>
            <input
              type="email"
              value={customRecipient}
              onChange={(e) => setCustomRecipient(e.target.value)}
              placeholder="recipient@example.net"
              className="w-full max-w-md px-3 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs text-white"
            />
          </div>
        )}

        {recipientMode === 'selected' && (
          <div className="rounded-xl border border-[#ADBEE6]/12 bg-[#080D1B] p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search registered users by name or email..."
                className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg bg-[#10182B] border border-[#ADBEE6]/20 text-xs text-white"
              />
              <select
                value={userStatusFilter}
                onChange={(e) => setUserStatusFilter(e.target.value as typeof userStatusFilter)}
                className="px-3 py-1.5 rounded-lg bg-[#10182B] border border-[#ADBEE6]/20 text-xs text-white"
              >
                <option value="ALL">All Statuses</option>
                <option value="ACTIVE">Verified / Active</option>
                <option value="PENDING_VERIFICATION">Pending Verification</option>
              </select>
              <button
                type="button"
                onClick={() => {
                  const visibleIds = filteredPickerUsers.filter((u) => u.status !== 'SUSPENDED').map((u) => u.id);
                  setSelectedUserIds((prev) => (prev.length === visibleIds.length ? [] : visibleIds));
                }}
                className="px-3 py-1.5 rounded-lg border border-[#ADBEE6]/20 text-xs text-[#47D7CE]"
              >
                Toggle All Visible ({filteredPickerUsers.length})
              </button>
            </div>
            <div className="max-h-48 overflow-y-auto divide-y divide-[#ADBEE6]/10 text-xs">
              {filteredPickerUsers.map((u) => {
                const disabled = u.status === 'SUSPENDED';
                const checked = selectedUserIds.includes(u.id);
                return (
                  <label key={u.id} className={`flex items-center justify-between py-2 px-1 ${disabled ? 'opacity-40' : 'cursor-pointer'}`}>
                    <div className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        disabled={disabled}
                        checked={checked}
                        onChange={(e) => {
                          setSelectedUserIds((prev) =>
                            e.target.checked ? [...prev, u.id] : prev.filter((id) => id !== u.id)
                          );
                        }}
                      />
                      <span className="text-white">{u.name}</span>
                      <span className="font-mono text-[#9AA8C7]">{u.email}</span>
                    </div>
                    <span className="font-mono text-[11px] text-[#47D7CE]">{u.email_verified_at ? 'verified' : 'unverified'}</span>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        <div className="space-y-3">
          <input
            type="text"
            value={composerSubject}
            onChange={(e) => setComposerSubject(e.target.value)}
            placeholder="Email Subject"
            className="w-full px-3.5 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs text-white"
          />
          <textarea
            rows={4}
            value={composerBody}
            onChange={(e) => setComposerBody(e.target.value)}
            placeholder="Write message content (automatically wrapped in SaffatMail's responsive branded HTML email shell)..."
            className="w-full px-3.5 py-2.5 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs text-white"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-[#9AA8C7] font-mono tabular-nums">
            Selected recipients: <strong className="text-white">{resolvedRecipientCount}</strong>
          </span>
          <button
            type="button"
            disabled={resolvedRecipientCount === 0 || !composerSubject.trim() || !composerBody.trim()}
            onClick={() => setShowSendConfirm(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#8B70FF] hover:bg-[#7B5EFF] disabled:opacity-40 text-xs font-semibold text-white"
          >
            <Send className="w-3.5 h-3.5" /> Preview &amp; Confirm Dispatch
          </button>
        </div>

        {showSendConfirm && (
          <div className="rounded-xl border border-[#47D7CE]/40 bg-[#080D1B] p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <CheckCircle2 className="w-4 h-4 text-[#47D7CE]" /> Confirm Privacy-Safe Batch Dispatch
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs text-[#9AA8C7]">
              <div>Subject: <span className="text-white">{composerSubject}</span></div>
              <div>Sender Account: <span className="font-mono text-[#47D7CE]">{composerGmailId === 'auto' ? 'Auto / Active' : composerGmailId}</span></div>
              <div>Recipients: <span className="font-mono text-white">{resolvedRecipientCount} individual message(s)</span></div>
            </div>
            <div className="p-3 rounded-lg bg-[#10182B] border border-[#ADBEE6]/12 text-xs text-[#C8D3EE] whitespace-pre-wrap">
              {composerBody}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={sendingManual}
                onClick={() => void confirmAndSendManualEmail()}
                className="px-4 py-2 rounded-lg bg-[#8B70FF] text-xs font-semibold text-white disabled:opacity-50"
              >
                {sendingManual ? 'Queueing...' : 'Confirm & Queue Delivery'}
              </button>
              <button
                type="button"
                disabled={sendingManual}
                onClick={() => setShowSendConfirm(false)}
                className="px-4 py-2 rounded-lg border border-[#ADBEE6]/20 text-xs text-[#9AA8C7]"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>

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
