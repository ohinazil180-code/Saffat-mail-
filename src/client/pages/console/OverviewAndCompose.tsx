import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.tsx';
import { apiFetch, ApiClientError } from '../../lib/api.ts';

interface OverviewData {
  usage: {
    daily: { used: number; limit: number; resetsAt: string };
    monthly: { used: number; limit: number; resetsAt: string };
  };
  recentEmails: Array<{
    id: string;
    to_addresses: string[];
    subject: string;
    status: string;
    channel: string;
    created_at: string;
  }>;
  totalEmails: number;
  verifiedDomains: number;
  totalDomains: number;
  activeApiKeys: number;
  activeSmtpCredentials: number;
}

export function OverviewPage() {
  const { activeProject } = useAuth();
  const [data, setData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!activeProject) return;
    setLoading(true);
    setError('');
    apiFetch<OverviewData>(`/api/console/projects/${activeProject.id}/overview`)
      .then(setData)
      .catch((e) => setError(e instanceof ApiClientError ? e.message : 'Failed to load overview.'))
      .finally(() => setLoading(false));
  }, [activeProject]);

  if (!activeProject) {
    return <div className="text-sm text-[#9AA8C7]">Select or create a project to view overview metrics.</div>;
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-white">{activeProject.name}</h1>
        <p className="text-xs text-[#9AA8C7] mt-1 font-mono">
          Project ID: {activeProject.id} · Retention: {activeProject.retention_days} days
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-200">{error}</div>
      )}

      {loading || !data ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 rounded-xl border border-[#ADBEE6]/14 bg-[#10182B] animate-pulse" />
          ))}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl border border-[#ADBEE6]/14 bg-[#10182B] p-5 space-y-2">
              <div className="text-xs text-[#9AA8C7]">Daily Quota</div>
              <div className="text-2xl font-bold text-white tabular-nums">
                {data.usage.daily.used} <span className="text-sm font-normal text-[#9AA8C7]">/ {data.usage.daily.limit}</span>
              </div>
              <div className="text-[11px] text-[#9AA8C7]">
                Resets {new Date(data.usage.daily.resetsAt).toLocaleTimeString()}
              </div>
            </div>

            <div className="rounded-xl border border-[#ADBEE6]/14 bg-[#10182B] p-5 space-y-2">
              <div className="text-xs text-[#9AA8C7]">Monthly Quota</div>
              <div className="text-2xl font-bold text-white tabular-nums">
                {data.usage.monthly.used}{' '}
                <span className="text-sm font-normal text-[#9AA8C7]">/ {data.usage.monthly.limit}</span>
              </div>
              <div className="text-[11px] text-[#9AA8C7]">Atomic transaction enforcement</div>
            </div>

            <div className="rounded-xl border border-[#ADBEE6]/14 bg-[#10182B] p-5 space-y-2">
              <div className="text-xs text-[#9AA8C7]">Verified Domains</div>
              <div className="text-2xl font-bold text-white tabular-nums">
                {data.verifiedDomains} <span className="text-sm font-normal text-[#9AA8C7]">/ {data.totalDomains}</span>
              </div>
              <Link to="/console/domains" className="text-[11px] text-[#47D7CE] hover:underline">
                Manage sender DNS
              </Link>
            </div>

            <div className="rounded-xl border border-[#ADBEE6]/14 bg-[#10182B] p-5 space-y-2">
              <div className="text-xs text-[#9AA8C7]">Active Credentials</div>
              <div className="text-2xl font-bold text-white tabular-nums">
                {data.activeApiKeys + data.activeSmtpCredentials}
              </div>
              <div className="text-[11px] text-[#9AA8C7]">
                {data.activeApiKeys} API · {data.activeSmtpCredentials} SMTP
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#ADBEE6]/12 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white">Recent Submissions ({data.totalEmails})</h2>
              <Link to="/console/activity" className="text-xs font-medium text-[#47D7CE] hover:underline">
                View all activity
              </Link>
            </div>
            {data.recentEmails.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <p className="text-sm text-[#9AA8C7]">No emails submitted in this project yet.</p>
                <div className="flex justify-center gap-3">
                  <Link
                    to="/console/domains"
                    className="px-3.5 py-2 rounded-lg border border-[#ADBEE6]/20 text-xs font-medium text-white hover:border-[#8B70FF]"
                  >
                    1. Verify Sender Domain
                  </Link>
                  <Link
                    to="/console/compose"
                    className="px-3.5 py-2 rounded-lg bg-[#8B70FF] text-xs font-semibold text-white hover:bg-[#7B5EFF]"
                  >
                    2. Send Test Email
                  </Link>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#ADBEE6]/12 text-[#9AA8C7]">
                    <tr>
                      <th className="py-2.5 px-4">Email ID</th>
                      <th className="py-2.5 px-4">Recipient</th>
                      <th className="py-2.5 px-4">Subject</th>
                      <th className="py-2.5 px-4">Channel</th>
                      <th className="py-2.5 px-4">Status</th>
                      <th className="py-2.5 px-4 text-right">Submitted</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ADBEE6]/10">
                    {data.recentEmails.map((row) => (
                      <tr key={row.id} className="hover:bg-[#141F36]/70">
                        <td className="py-2.5 px-4 font-mono text-[#47D7CE]">{row.id}</td>
                        <td className="py-2.5 px-4 text-white">{row.to_addresses.join(', ')}</td>
                        <td className="py-2.5 px-4 text-[#EEF2FF] truncate max-w-[220px]">{row.subject}</td>
                        <td className="py-2.5 px-4 font-mono text-[#9AA8C7]">{row.channel}</td>
                        <td className="py-2.5 px-4 font-mono text-white">{row.status}</td>
                        <td className="py-2.5 px-4 text-right font-mono text-[#9AA8C7] tabular-nums">
                          {new Date(row.created_at).toLocaleTimeString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export function ComposePage() {
  const { activeProject } = useAuth();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [html, setHtml] = useState('<p>Hello from SaffatMail!</p>');
  const [text, setText] = useState('Hello from SaffatMail!');
  const [templateSlug, setTemplateSlug] = useState('');
  const [variablesJson, setVariablesJson] = useState('{}');
  const [idempotencyKey, setIdempotencyKey] = useState('');

  const [templates, setTemplates] = useState<Array<{ id: string; name: string; slug: string }>>([]);
  const [domains, setDomains] = useState<Array<{ id: string; domain_name: string; status: string }>>([]);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ email_id: string; status: string; deduplicated?: boolean } | null>(null);

  useEffect(() => {
    if (!activeProject) return;
    apiFetch<Array<{ id: string; domain_name: string; status: string }>>(
      `/api/console/projects/${activeProject.id}/domains`
    )
      .then((rows) => {
        setDomains(rows);
        const verified = rows.find((d) => d.status === 'VERIFIED');
        if (verified && !from) {
          setFrom(`SaffatMail <hello@${verified.domain_name}>`);
        }
      })
      .catch(() => undefined);

    apiFetch<Array<{ id: string; name: string; slug: string }>>(
      `/api/console/projects/${activeProject.id}/templates`
    )
      .then(setTemplates)
      .catch(() => undefined);
  }, [activeProject]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject) return;
    setError('');
    setResult(null);
    setBusy(true);
    try {
      let parsedVars: Record<string, unknown> | undefined;
      if (templateSlug) {
        parsedVars = JSON.parse(variablesJson || '{}') as Record<string, unknown>;
      }
      const recipients = to
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const res = await apiFetch<{ email_id: string; status: string; deduplicated?: boolean }>(
        `/api/console/projects/${activeProject.id}/emails/send`,
        {
          method: 'POST',
          body: JSON.stringify({
            from,
            to: recipients,
            subject: subject || undefined,
            html: templateSlug ? undefined : html,
            text: templateSlug ? undefined : text,
            templateSlugOrId: templateSlug || undefined,
            variables: parsedVars,
            idempotencyKey: idempotencyKey || undefined,
          }),
        }
      );
      setResult(res);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to submit email.');
    } finally {
      setBusy(false);
    }
  };

  const verifiedDomains = domains.filter((d) => d.status === 'VERIFIED');

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Compose &amp; Submit Email</h1>
        <p className="text-xs text-[#9AA8C7] mt-1">
          Submits through the exact same domain validation, atomic quota, and queue pipeline as REST &amp; SMTP.
        </p>
      </div>

      {verifiedDomains.length === 0 && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-200 flex items-center justify-between gap-4">
          <span>No verified sender domains in this project yet. Unverified domains will be rejected.</span>
          <Link to="/console/domains" className="px-3 py-1.5 rounded-lg bg-amber-500/20 text-white font-medium shrink-0">
            Verify Domain
          </Link>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-200">{error}</div>
      )}

      {result && (
        <div className="rounded-xl border border-[#47D7CE]/40 bg-[#47D7CE]/10 p-4 text-xs text-[#EEF2FF] space-y-1">
          <div className="font-semibold">
            Accepted by queue ({result.status}) · ID: <code className="text-[#47D7CE]">{result.email_id}</code>
            {result.deduplicated && ' · Deduplicated via Idempotency-Key'}
          </div>
          <div className="text-[#9AA8C7]">
            Note: queued means accepted by SaffatMail, not delivered. Check{' '}
            <Link to="/console/activity" className="text-white underline">
              Activity Logs
            </Link>{' '}
            or{' '}
            <Link to="/console/sandbox" className="text-white underline">
              Sandbox Sink
            </Link>
            .
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-6 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-[#9AA8C7] mb-1.5">From (Verified Domain Required)</label>
            <input
              type="text"
              required
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              placeholder="SaffatMail <no-reply@mail.example>"
              className="w-full px-3.5 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs font-mono text-white focus:outline-none focus:border-[#8B70FF]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#9AA8C7] mb-1.5">To (comma-separated)</label>
            <input
              type="text"
              required
              value={to}
              onChange={(e) => setTo(e.target.value)}
              placeholder="recipient@example.net"
              className="w-full px-3.5 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs font-mono text-white focus:outline-none focus:border-[#8B70FF]"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-[#9AA8C7] mb-1.5">Template (Optional)</label>
            <select
              value={templateSlug}
              onChange={(e) => setTemplateSlug(e.target.value)}
              className="w-full px-3.5 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs text-white"
            >
              <option value="">Raw HTML / Text</option>
              {templates.map((t) => (
                <option key={t.id} value={t.slug}>
                  {t.name} ({t.slug})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#9AA8C7] mb-1.5">Idempotency Key (Optional)</label>
            <input
              type="text"
              value={idempotencyKey}
              onChange={(e) => setIdempotencyKey(e.target.value)}
              placeholder="order-1001-receipt"
              className="w-full px-3.5 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs font-mono text-white"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-[#9AA8C7] mb-1.5">
            Subject {templateSlug ? '(Optional override)' : '(Required)'}
          </label>
          <input
            type="text"
            required={!templateSlug}
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Welcome to SaffatMail"
            className="w-full px-3.5 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-sm text-white"
          />
        </div>

        {templateSlug ? (
          <div>
            <label className="block text-xs font-medium text-[#9AA8C7] mb-1.5">Template Variables (JSON)</label>
            <textarea
              rows={4}
              value={variablesJson}
              onChange={(e) => setVariablesJson(e.target.value)}
              className="w-full px-3.5 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs font-mono text-white"
            />
          </div>
        ) : (
          <>
            <div>
              <label className="block text-xs font-medium text-[#9AA8C7] mb-1.5">HTML Body</label>
              <textarea
                rows={5}
                value={html}
                onChange={(e) => setHtml(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs font-mono text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#9AA8C7] mb-1.5">Plain Text Alternative</label>
              <textarea
                rows={3}
                value={text}
                onChange={(e) => setText(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs font-mono text-white"
              />
            </div>
          </>
        )}

        <button
          type="submit"
          disabled={busy}
          className="px-5 py-2.5 rounded-lg bg-[#8B70FF] hover:bg-[#7B5EFF] disabled:opacity-50 text-xs font-semibold text-white transition-colors"
        >
          {busy ? 'Submitting...' : 'Queue Email'}
        </button>
      </form>
    </div>
  );
}
