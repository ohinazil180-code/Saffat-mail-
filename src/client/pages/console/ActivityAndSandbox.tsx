import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, RotateCcw, Search, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { apiFetch, ApiClientError } from '../../lib/api.ts';

interface EmailRow {
  id: string;
  channel: string;
  from_address: string;
  to_addresses: string[];
  subject: string;
  status: string;
  provider_name: string | null;
  attempts: number;
  last_error: string | null;
  created_at: string;
}

interface EmailDetail extends EmailRow {
  html_body: string | null;
  text_body: string | null;
  provider_message_id: string | null;
  request_id: string;
  events: Array<{
    id: string;
    status: string;
    message: string;
    created_at: string;
  }>;
}

const STATUS_COLORS: Record<string, string> = {
  queued: 'text-[#9AA8C7]',
  processing: 'text-[#8B70FF]',
  accepted: 'text-[#47D7CE]',
  delivered: 'text-emerald-400',
  deferred: 'text-amber-400',
  bounced: 'text-rose-400',
  failed: 'text-rose-400',
  rejected: 'text-rose-400',
};

export function ActivityPage() {
  const { activeProject } = useAuth();
  const [items, setItems] = useState<EmailRow[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState<EmailDetail | null>(null);
  const [error, setError] = useState('');
  const limit = 20;

  const loadEmails = useCallback(async () => {
    if (!activeProject) return;
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({
        limit: String(limit),
        offset: String(offset),
        status: statusFilter,
        ...(search ? { search } : {}),
      });
      const res = await apiFetch<{ items: EmailRow[]; total: number }>(
        `/api/console/projects/${activeProject.id}/emails?${params.toString()}`
      );
      setItems(res.items);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load email logs.');
    } finally {
      setLoading(false);
    }
  }, [activeProject, offset, statusFilter, search]);

  useEffect(() => {
    void loadEmails();
  }, [loadEmails]);

  const openDetail = async (emailId: string) => {
    if (!activeProject) return;
    try {
      const res = await apiFetch<EmailDetail>(`/api/console/projects/${activeProject.id}/emails/${emailId}`);
      setDetail(res);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load email detail.');
    }
  };

  const handleRetry = async (emailId: string) => {
    if (!activeProject) return;
    try {
      await apiFetch(`/api/console/projects/${activeProject.id}/emails/${emailId}/retry`, { method: 'POST' });
      await loadEmails();
      await openDetail(emailId);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Retry failed.');
    }
  };

  const handleSimulateEvent = async (emailId: string, event: 'delivered' | 'bounced' | 'complained' | 'deferred') => {
    if (!activeProject) return;
    try {
      await apiFetch(`/api/console/projects/${activeProject.id}/emails/${emailId}/simulate-event`, {
        method: 'POST',
        body: JSON.stringify({ event, reason: `Simulated ${event} provider webhook` }),
      });
      await loadEmails();
      await openDetail(emailId);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to record event.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Email Activity &amp; Lifecycle Logs</h1>
          <p className="text-xs text-[#9AA8C7] mt-1">
            Inspect delivery transitions, provider acceptance, retries, and bounce outcomes.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadEmails()}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-[#ADBEE6]/20 text-xs font-medium text-white hover:border-[#8B70FF] w-fit"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-col md:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#9AA8C7] absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setOffset(0);
              setSearch(e.target.value);
            }}
            placeholder="Search by email ID, recipient, sender, or subject..."
            className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#10182B] border border-[#ADBEE6]/18 text-xs text-white focus:outline-none focus:border-[#8B70FF]"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => {
            setOffset(0);
            setStatusFilter(e.target.value);
          }}
          className="px-3 py-2 rounded-lg bg-[#10182B] border border-[#ADBEE6]/18 text-xs text-white"
        >
          <option value="all">All Statuses</option>
          <option value="queued">queued</option>
          <option value="processing">processing</option>
          <option value="accepted">accepted</option>
          <option value="delivered">delivered</option>
          <option value="deferred">deferred</option>
          <option value="bounced">bounced</option>
          <option value="failed">failed</option>
          <option value="rejected">rejected</option>
        </select>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-200">{error}</div>
      )}

      <div className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-9 bg-[#141F36] rounded animate-pulse" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="p-10 text-center text-sm text-[#9AA8C7]">No matching email logs found.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#ADBEE6]/12 text-[#9AA8C7]">
                <tr>
                  <th className="py-3 px-4">Email ID</th>
                  <th className="py-3 px-4">To</th>
                  <th className="py-3 px-4">Subject</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Channel</th>
                  <th className="py-3 px-4 text-right">Attempts</th>
                  <th className="py-3 px-4 text-right">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ADBEE6]/10">
                {items.map((row) => (
                  <tr
                    key={row.id}
                    onClick={() => void openDetail(row.id)}
                    className="hover:bg-[#141F36] cursor-pointer transition-colors"
                  >
                    <td className="py-2.5 px-4 font-mono text-[#47D7CE]">{row.id}</td>
                    <td className="py-2.5 px-4 text-white">{row.to_addresses.join(', ')}</td>
                    <td className="py-2.5 px-4 text-[#EEF2FF] truncate max-w-[240px]">{row.subject}</td>
                    <td className={`py-2.5 px-4 font-mono font-medium ${STATUS_COLORS[row.status] || 'text-white'}`}>
                      {row.status}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[#9AA8C7]">{row.channel}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#9AA8C7]">{row.attempts}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#9AA8C7]">
                      {new Date(row.created_at).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {total > limit && (
          <div className="px-4 py-3 border-t border-[#ADBEE6]/12 flex items-center justify-between text-xs text-[#9AA8C7]">
            <span className="tabular-nums">
              Showing {offset + 1}–{Math.min(offset + limit, total)} of {total}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={offset === 0}
                onClick={() => setOffset((o) => Math.max(0, o - limit))}
                className="px-3 py-1 rounded border border-[#ADBEE6]/20 disabled:opacity-40 text-white"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={offset + limit >= total}
                onClick={() => setOffset((o) => o + limit)}
                className="px-3 py-1 rounded border border-[#ADBEE6]/20 disabled:opacity-40 text-white"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Email Detail Drawer Modal */}
      {detail && (
        <div className="fixed inset-0 z-50 bg-black/70 flex justify-end">
          <div className="w-full max-w-xl bg-[#080D1B] border-l border-[#ADBEE6]/16 h-full overflow-y-auto p-6 space-y-6">
            <div className="flex items-start justify-between gap-4 border-b border-[#ADBEE6]/14 pb-4">
              <div>
                <div className="text-xs font-mono text-[#47D7CE]">{detail.id}</div>
                <h2 className="text-lg font-bold text-white mt-1">{detail.subject}</h2>
                <div className="text-xs text-[#9AA8C7] mt-1">
                  From: {detail.from_address} · To: {detail.to_addresses.join(', ')}
                </div>
              </div>
              <button type="button" onClick={() => setDetail(null)} className="text-[#9AA8C7] hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs rounded-xl border border-[#ADBEE6]/14 bg-[#10182B] p-4">
              <div>
                <span className="text-[#9AA8C7]">Status:</span>{' '}
                <span className="font-mono text-white">{detail.status}</span>
              </div>
              <div>
                <span className="text-[#9AA8C7]">Channel:</span>{' '}
                <span className="font-mono text-white">{detail.channel}</span>
              </div>
              <div>
                <span className="text-[#9AA8C7]">Provider:</span>{' '}
                <span className="font-mono text-white">{detail.provider_name || 'pending'}</span>
              </div>
              <div>
                <span className="text-[#9AA8C7]">Request ID:</span>{' '}
                <span className="font-mono text-white">{detail.request_id}</span>
              </div>
            </div>

            {detail.last_error && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
                Last Error: {detail.last_error}
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {['failed', 'deferred', 'bounced'].includes(detail.status) && (
                <button
                  type="button"
                  onClick={() => void handleRetry(detail.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#8B70FF] text-xs font-semibold text-white"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Retry Delivery
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleSimulateEvent(detail.id, 'delivered')}
                className="px-3 py-1.5 rounded-lg border border-emerald-500/40 text-xs text-emerald-300 hover:bg-emerald-500/10"
              >
                Simulate Delivered
              </button>
              <button
                type="button"
                onClick={() => void handleSimulateEvent(detail.id, 'bounced')}
                className="px-3 py-1.5 rounded-lg border border-rose-500/40 text-xs text-rose-300 hover:bg-rose-500/10"
              >
                Simulate Hard Bounce
              </button>
            </div>

            <div className="space-y-3">
              <h3 className="text-xs font-semibold text-[#9AA8C7] uppercase tracking-wider">Lifecycle Timeline</h3>
              <div className="space-y-2">
                {detail.events.map((ev) => (
                  <div key={ev.id} className="rounded-lg border border-[#ADBEE6]/12 bg-[#10182B] p-3 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className={`font-mono font-semibold ${STATUS_COLORS[ev.status] || 'text-white'}`}>
                        {ev.status}
                      </span>
                      <span className="font-mono text-[#9AA8C7] tabular-nums">
                        {new Date(ev.created_at).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-[#EEF2FF]">{ev.message}</p>
                  </div>
                ))}
              </div>
            </div>

            {(detail.text_body || detail.html_body) && (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-[#9AA8C7] uppercase tracking-wider">Message Content</h3>
                <pre className="p-3 rounded-lg border border-[#ADBEE6]/14 bg-[#10182B] text-[11px] font-mono text-[#EEF2FF] overflow-x-auto whitespace-pre-wrap">
                  {detail.text_body || detail.html_body}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function SandboxSinkPage() {
  const { activeProject } = useAuth();
  const [messages, setMessages] = useState<
    Array<{
      id: string;
      email_id: string | null;
      from_address: string;
      to_addresses: string[];
      subject: string;
      html_body: string | null;
      text_body: string | null;
      created_at: string;
    }>
  >([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!activeProject) return;
    setLoading(true);
    try {
      const rows = await apiFetch<typeof messages>(`/api/console/projects/${activeProject.id}/sandbox`);
      setMessages(rows);
    } finally {
      setLoading(false);
    }
  }, [activeProject]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-white">Local Sandbox Sink</h1>
          <p className="text-xs text-[#9AA8C7] mt-1">
            Inspect outbound emails captured by the <code className="text-[#47D7CE]">local_sink</code> provider adapter
            for this project.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-[#ADBEE6]/20 text-xs text-white hover:border-[#8B70FF]"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      </div>

      {loading ? (
        <div className="h-32 rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] animate-pulse" />
      ) : messages.length === 0 ? (
        <div className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-10 text-center text-sm text-[#9AA8C7]">
          No captured sandbox messages for this project yet.
        </div>
      ) : (
        <div className="space-y-4">
          {messages.map((m) => (
            <article key={m.id} className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-white">{m.subject}</h2>
                <span className="text-xs font-mono text-[#9AA8C7] tabular-nums">
                  {new Date(m.created_at).toLocaleString()}
                </span>
              </div>
              <div className="text-xs text-[#9AA8C7]">
                From: <span className="font-mono text-[#EEF2FF]">{m.from_address}</span> · To:{' '}
                <span className="font-mono text-[#EEF2FF]">{m.to_addresses.join(', ')}</span>
              </div>
              {m.text_body && (
                <pre className="p-3 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/12 text-xs font-mono text-[#EEF2FF] whitespace-pre-wrap">
                  {m.text_body}
                </pre>
              )}
              {m.html_body && (
                <details className="text-xs">
                  <summary className="cursor-pointer text-[#47D7CE]">Inspect HTML source</summary>
                  <pre className="mt-2 p-3 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/12 text-[11px] font-mono text-[#9AA8C7] overflow-x-auto">
                    {m.html_body}
                  </pre>
                </details>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
