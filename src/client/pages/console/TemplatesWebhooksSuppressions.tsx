import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Trash2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { apiFetch, ApiClientError } from '../../lib/api.ts';

function escapePreviewHtml(str: string) {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function TemplatesPage() {
  const { activeProject } = useAuth();
  const [templates, setTemplates] = useState<
    Array<{
      id: string;
      name: string;
      slug: string;
      subject: string;
      html_body: string;
      text_body: string | null;
      version: number;
    }>
  >([]);
  const [name, setName] = useState('');
  const [subject, setSubject] = useState('Welcome, {{name}}');
  const [htmlBody, setHtmlBody] = useState('<h1>Hello {{name}}</h1><p>Your workspace is ready.</p>');
  const [textBody, setTextBody] = useState('Hello {{name}}, your workspace is ready.');
  const [previewVar, setPreviewVar] = useState('Amina <script>alert(1)</script>');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!activeProject) return;
    const rows = await apiFetch<typeof templates>(`/api/console/projects/${activeProject.id}/templates`);
    setTemplates(rows);
  }, [activeProject]);

  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject) return;
    setError('');
    try {
      await apiFetch(`/api/console/projects/${activeProject.id}/templates`, {
        method: 'POST',
        body: JSON.stringify({ name, subject, htmlBody, textBody }),
      });
      setName('');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to create template.');
    }
  };

  const handleDelete = async (id: string) => {
    if (!activeProject) return;
    await apiFetch(`/api/console/projects/${activeProject.id}/templates/${id}`, { method: 'DELETE' });
    await load();
  };

  const previewHtmlOutput = htmlBody.replace(/\{\{\s*name\s*\}\}/g, escapePreviewHtml(previewVar));

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-white">Email Templates</h1>
        <p className="text-xs text-[#9AA8C7] mt-1">
          Variables are HTML-escaped by default during interpolation so untrusted values cannot inject markup.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-200">{error}</div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={handleCreate} className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-6 space-y-4">
          <h2 className="text-sm font-semibold text-white">Create Template</h2>
          <div>
            <label className="block text-xs text-[#9AA8C7] mb-1">Name</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Welcome Onboarding"
              className="w-full px-3 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-[#9AA8C7] mb-1">Subject</label>
            <input
              type="text"
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-[#9AA8C7] mb-1">HTML Body</label>
            <textarea
              rows={4}
              required
              value={htmlBody}
              onChange={(e) => setHtmlBody(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs font-mono text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-[#9AA8C7] mb-1">Plain Text Body</label>
            <textarea
              rows={2}
              value={textBody}
              onChange={(e) => setTextBody(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs font-mono text-white"
            />
          </div>
          <button type="submit" className="px-4 py-2 rounded-lg bg-[#8B70FF] text-xs font-semibold text-white">
            Save Template
          </button>
        </form>

        <div className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-6 space-y-4">
          <h2 className="text-sm font-semibold text-white">Escaped Variable Preview</h2>
          <div>
            <label className="block text-xs text-[#9AA8C7] mb-1">Sample <code>{`{{name}}`}</code> value</label>
            <input
              type="text"
              value={previewVar}
              onChange={(e) => setPreviewVar(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs font-mono text-[#47D7CE]"
            />
          </div>
          <div>
            <div className="text-xs text-[#9AA8C7] mb-1">Rendered Escaped HTML Output</div>
            <pre className="p-3.5 rounded-xl bg-[#080D1B] border border-[#ADBEE6]/14 text-xs font-mono text-[#EEF2FF] whitespace-pre-wrap">
              {previewHtmlOutput}
            </pre>
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] overflow-hidden">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#ADBEE6]/12 text-[#9AA8C7]">
            <tr>
              <th className="py-3 px-4">Name</th>
              <th className="py-3 px-4">Slug</th>
              <th className="py-3 px-4">Subject</th>
              <th className="py-3 px-4 text-right">Version</th>
              <th className="py-3 px-4 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#ADBEE6]/10">
            {templates.map((t) => (
              <tr key={t.id}>
                <td className="py-3 px-4 text-white font-medium">{t.name}</td>
                <td className="py-3 px-4 font-mono text-[#47D7CE]">{t.slug}</td>
                <td className="py-3 px-4 text-[#EEF2FF]">{t.subject}</td>
                <td className="py-3 px-4 text-right font-mono tabular-nums">v{t.version}</td>
                <td className="py-3 px-4 text-right">
                  <button type="button" onClick={() => void handleDelete(t.id)} className="text-rose-300 hover:text-rose-200">
                    <Trash2 className="w-3.5 h-3.5 inline" />
                  </button>
                </td>
              </tr>
            ))}
            {templates.length === 0 && (
              <tr>
                <td colSpan={5} className="py-6 text-center text-[#9AA8C7]">
                  No templates saved yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function WebhooksPage() {
  const { activeProject } = useAuth();
  const [hooks, setHooks] = useState<
    Array<{
      id: string;
      url: string;
      description: string | null;
      events: string[];
      active: boolean;
      recent_deliveries: Array<{
        id: string;
        event_type: string;
        response_status: number | null;
        success: boolean;
        created_at: string;
      }>;
    }>
  >([]);
  const [url, setUrl] = useState('');
  const [description, setDescription] = useState('');
  const [revealedSecret, setRevealedSecret] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!activeProject) return;
    const rows = await apiFetch<typeof hooks>(`/api/console/projects/${activeProject.id}/webhooks`);
    setHooks(rows);
  }, [activeProject]);

  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject) return;
    setError('');
    try {
      const res = await apiFetch<{ signing_secret: string }>(`/api/console/projects/${activeProject.id}/webhooks`, {
        method: 'POST',
        body: JSON.stringify({ url, description }),
      });
      setUrl('');
      setDescription('');
      setRevealedSecret(res.signing_secret);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to register webhook.');
    }
  };

  const handleRotate = async (id: string) => {
    if (!activeProject) return;
    const res = await apiFetch<{ signing_secret: string }>(
      `/api/console/projects/${activeProject.id}/webhooks/${id}/rotate`,
      { method: 'POST' }
    );
    setRevealedSecret(res.signing_secret);
  };

  const handleDelete = async (id: string) => {
    if (!activeProject) return;
    await apiFetch(`/api/console/projects/${activeProject.id}/webhooks/${id}`, { method: 'DELETE' });
    await load();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Signed Webhooks</h1>
        <p className="text-xs text-[#9AA8C7] mt-1">
          HTTPS endpoints receive HMAC-SHA256 signed event payloads. Loopback and private IP targets are blocked.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-200">{error}</div>
      )}

      {revealedSecret && (
        <div className="rounded-xl border border-[#47D7CE]/40 bg-[#47D7CE]/10 p-4 text-xs space-y-1">
          <div className="font-semibold text-white">Webhook Signing Secret (shown once):</div>
          <code className="text-[#47D7CE] font-mono break-all">{revealedSecret}</code>
        </div>
      )}

      <form onSubmit={handleCreate} className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-5 grid grid-cols-1 sm:grid-cols-3 gap-3">
        <input
          type="url"
          required
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://api.yourapp.example/webhooks/saffatmail"
          className="px-3.5 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs font-mono text-white"
        />
        <input
          type="text"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Production billing events"
          className="px-3.5 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs text-white"
        />
        <button type="submit" className="px-4 py-2 rounded-lg bg-[#8B70FF] text-xs font-semibold text-white">
          Register Webhook
        </button>
      </form>

      <div className="space-y-4">
        {hooks.map((h) => (
          <div key={h.id} className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-mono text-xs text-[#47D7CE]">{h.url}</div>
                <div className="text-xs text-[#9AA8C7] mt-0.5">
                  {h.description || 'No description'} · {h.events.join(', ')}
                </div>
              </div>
              <div className="flex items-center gap-3 text-xs">
                <button
                  type="button"
                  onClick={() => void handleRotate(h.id)}
                  className="inline-flex items-center gap-1 text-[#EEF2FF] hover:text-[#47D7CE]"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Rotate Secret
                </button>
                <button type="button" onClick={() => void handleDelete(h.id)} className="text-rose-300 hover:text-rose-200">
                  Delete
                </button>
              </div>
            </div>
            {h.recent_deliveries.length > 0 && (
              <div className="border-t border-[#ADBEE6]/10 pt-2 text-[11px] font-mono text-[#9AA8C7] space-y-1">
                {h.recent_deliveries.slice(0, 3).map((d) => (
                  <div key={d.id}>
                    {d.event_type} · HTTP {d.response_status ?? 'err'} · {d.success ? 'delivered' : 'failed'}
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
        {hooks.length === 0 && (
          <div className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-8 text-center text-sm text-[#9AA8C7]">
            No webhooks registered in this project.
          </div>
        )}
      </div>
    </div>
  );
}

export function SuppressionsPage() {
  const { activeProject } = useAuth();
  const [rows, setRows] = useState<
    Array<{ id: string; project_id: string | null; email: string; reason: string; source: string | null; created_at: string }>
  >([]);
  const [email, setEmail] = useState('');
  const [reason, setReason] = useState<'MANUAL' | 'BOUNCE_HARD' | 'COMPLAINT' | 'ABUSE'>('MANUAL');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!activeProject) return;
    const data = await apiFetch<typeof rows>(`/api/console/projects/${activeProject.id}/suppressions`);
    setRows(data);
  }, [activeProject]);

  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject) return;
    setError('');
    try {
      await apiFetch(`/api/console/projects/${activeProject.id}/suppressions`, {
        method: 'POST',
        body: JSON.stringify({ email, reason }),
      });
      setEmail('');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to add suppression.');
    }
  };

  const handleRemove = async (id: string) => {
    if (!activeProject) return;
    await apiFetch(`/api/console/projects/${activeProject.id}/suppressions/${id}`, { method: 'DELETE' });
    await load();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Suppression List</h1>
        <p className="text-xs text-[#9AA8C7] mt-1">
          Hard bounces, spam complaints, and manual blocks are suppressed before queue submission.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-200">{error}</div>
      )}

      <form onSubmit={handleAdd} className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-5 flex flex-col sm:flex-row gap-3">
        <input
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="bounced@example.net"
          className="flex-1 px-3.5 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs font-mono text-white"
        />
        <select
          value={reason}
          onChange={(e) => setReason(e.target.value as typeof reason)}
          className="px-3 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs text-white"
        >
          <option value="MANUAL">MANUAL</option>
          <option value="BOUNCE_HARD">BOUNCE_HARD</option>
          <option value="COMPLAINT">COMPLAINT</option>
          <option value="ABUSE">ABUSE</option>
        </select>
        <button type="submit" className="px-4 py-2 rounded-lg bg-[#8B70FF] text-xs font-semibold text-white">
          Suppress Address
        </button>
      </form>

      <div className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] overflow-hidden">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#ADBEE6]/12 text-[#9AA8C7]">
            <tr>
              <th className="py-3 px-4">Email</th>
              <th className="py-3 px-4">Reason</th>
              <th className="py-3 px-4">Source</th>
              <th className="py-3 px-4 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#ADBEE6]/10">
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="py-2.5 px-4 font-mono text-white">{r.email}</td>
                <td className="py-2.5 px-4 font-mono text-amber-300">{r.reason}</td>
                <td className="py-2.5 px-4 font-mono text-[#9AA8C7]">{r.source || 'system'}</td>
                <td className="py-2.5 px-4 text-right">
                  {r.project_id && (
                    <button type="button" onClick={() => void handleRemove(r.id)} className="text-rose-300 hover:text-rose-200">
                      Remove
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={4} className="py-6 text-center text-[#9AA8C7]">
                  No suppressed recipients.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
