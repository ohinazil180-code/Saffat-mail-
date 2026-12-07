import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Plus, ShieldCheck, Trash2, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { apiFetch, ApiClientError } from '../../lib/api.ts';

interface DnsRecord {
  id: string;
  purpose: string;
  record_type: string;
  host: string;
  value: string;
  verified: boolean;
}

interface DomainItem {
  id: string;
  domain_name: string;
  status: string;
  spf_valid: boolean;
  dkim_valid: boolean;
  dmarc_valid: boolean;
  dns_records: DnsRecord[];
}

export function DomainsPage() {
  const { activeProject } = useAuth();
  const [domains, setDomains] = useState<DomainItem[]>([]);
  const [domainInput, setDomainInput] = useState('');
  const [simulateTestDomain, setSimulateTestDomain] = useState(true);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!activeProject) return;
    setLoading(true);
    try {
      const rows = await apiFetch<DomainItem[]>(`/api/console/projects/${activeProject.id}/domains`);
      setDomains(rows);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load domains.');
    } finally {
      setLoading(false);
    }
  }, [activeProject]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject) return;
    setError('');
    try {
      await apiFetch(`/api/console/projects/${activeProject.id}/domains`, {
        method: 'POST',
        body: JSON.stringify({ domainName: domainInput }),
      });
      setDomainInput('');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to add domain.');
    }
  };

  const handleVerify = async (domainId: string) => {
    if (!activeProject) return;
    setError('');
    setBusyId(domainId);
    try {
      await apiFetch(`/api/console/projects/${activeProject.id}/domains/${domainId}/verify`, {
        method: 'POST',
        body: JSON.stringify({ simulateTestDomain }),
      });
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Verification check failed.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Sender Domains &amp; DNS Verification</h1>
        <p className="text-xs text-[#9AA8C7] mt-1">
          Only verified sender domains can submit email through REST or SMTP. Arbitrary From spoofing is blocked.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-200">{error}</div>
      )}

      <form onSubmit={handleAdd} className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row gap-3">
          <input
            type="text"
            required
            value={domainInput}
            onChange={(e) => setDomainInput(e.target.value)}
            placeholder="mail.yourapp.example"
            className="flex-1 px-3.5 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs font-mono text-white focus:outline-none focus:border-[#8B70FF]"
          />
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#8B70FF] hover:bg-[#7B5EFF] text-xs font-semibold text-white whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" /> Add Domain
          </button>
        </div>
        <label className="flex items-center gap-2 text-xs text-[#9AA8C7] cursor-pointer">
          <input
            type="checkbox"
            checked={simulateTestDomain}
            onChange={(e) => setSimulateTestDomain(e.target.checked)}
            className="accent-[#8B70FF]"
          />
          <span>
            Allow RFC 2606 sandbox verification for reserved test TLDs (<code>.example</code>, <code>.test</code>,{' '}
            <code>.local</code>)
          </span>
        </label>
      </form>

      {loading ? (
        <div className="h-32 rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] animate-pulse" />
      ) : domains.length === 0 ? (
        <div className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-10 text-center text-sm text-[#9AA8C7]">
          No sender domains configured. Add a domain such as <code>mail.saffat.example</code> above to start.
        </div>
      ) : (
        <div className="space-y-4">
          {domains.map((dom) => (
            <div key={dom.id} className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-3">
                    <span className="text-base font-semibold text-white font-mono">{dom.domain_name}</span>
                    <span
                      className={`text-xs font-mono font-semibold ${
                        dom.status === 'VERIFIED'
                          ? 'text-emerald-400'
                          : dom.status === 'SUSPENDED'
                            ? 'text-rose-400'
                            : 'text-amber-400'
                      }`}
                    >
                      {dom.status}
                    </span>
                  </div>
                  <div className="text-xs text-[#9AA8C7] mt-1 font-mono">
                    SPF: {dom.spf_valid ? 'pass' : 'pending'} · DKIM: {dom.dkim_valid ? 'pass' : 'pending'} · DMARC:{' '}
                    {dom.dmarc_valid ? 'pass' : 'pending'}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busyId === dom.id || dom.status === 'SUSPENDED'}
                  onClick={() => void handleVerify(dom.id)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[#47D7CE]/40 text-xs font-semibold text-[#47D7CE] hover:bg-[#47D7CE]/10 disabled:opacity-40 whitespace-nowrap w-fit"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {busyId === dom.id ? 'Checking DNS...' : 'Check Verification'}
                </button>
              </div>

              <div className="overflow-x-auto rounded-xl border border-[#ADBEE6]/12 bg-[#080D1B]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#ADBEE6]/12 text-[#9AA8C7]">
                    <tr>
                      <th className="py-2 px-3">Purpose</th>
                      <th className="py-2 px-3">Type</th>
                      <th className="py-2 px-3">Host</th>
                      <th className="py-2 px-3">Value</th>
                      <th className="py-2 px-3 text-right">State</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ADBEE6]/10 font-mono">
                    {dom.dns_records.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2 px-3 text-[#EEF2FF]">{r.purpose}</td>
                        <td className="py-2 px-3 text-[#9AA8C7]">{r.record_type}</td>
                        <td className="py-2 px-3 text-[#47D7CE]">{r.host}</td>
                        <td className="py-2 px-3 text-[#EEF2FF] break-all max-w-[320px]">{r.value}</td>
                        <td className={`py-2 px-3 text-right ${r.verified ? 'text-emerald-400' : 'text-amber-400'}`}>
                          {r.verified ? 'verified' : 'pending'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function CredentialsPage() {
  const { activeProject } = useAuth();
  const [apiKeys, setApiKeys] = useState<
    Array<{
      id: string;
      name: string;
      key_prefix: string;
      scopes: string[];
      revoked_at: string | null;
      last_used_at: string | null;
      created_at: string;
    }>
  >([]);
  const [smtpCreds, setSmtpCreds] = useState<
    Array<{
      id: string;
      label: string;
      username: string;
      revoked_at: string | null;
      last_used_at: string | null;
      created_at: string;
    }>
  >([]);
  const [keyName, setKeyName] = useState('');
  const [smtpLabel, setSmtpLabel] = useState('');
  const [oneTimeSecret, setOneTimeSecret] = useState<{ title: string; value: string; extra?: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!activeProject) return;
    try {
      const [keys, creds] = await Promise.all([
        apiFetch<typeof apiKeys>(`/api/console/projects/${activeProject.id}/api-keys`),
        apiFetch<typeof smtpCreds>(`/api/console/projects/${activeProject.id}/smtp-credentials`),
      ]);
      setApiKeys(keys);
      setSmtpCreds(creds);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load credentials.');
    }
  }, [activeProject]);

  useEffect(() => {
    void load();
  }, [load]);

  const createKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject) return;
    setError('');
    try {
      const res = await apiFetch<{ name: string; secret_key: string }>(
        `/api/console/projects/${activeProject.id}/api-keys`,
        {
          method: 'POST',
          body: JSON.stringify({ name: keyName, scopes: ['emails:send', 'emails:read'] }),
        }
      );
      setKeyName('');
      setOneTimeSecret({
        title: `API Key Created: ${res.name}`,
        value: res.secret_key,
        extra: 'Store this Bearer token securely. It is hashed with SHA-256 and cannot be displayed again.',
      });
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to create API key.');
    }
  };

  const createSmtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject) return;
    setError('');
    try {
      const res = await apiFetch<{ label: string; username: string; password: string }>(
        `/api/console/projects/${activeProject.id}/smtp-credentials`,
        {
          method: 'POST',
          body: JSON.stringify({ label: smtpLabel }),
        }
      );
      setSmtpLabel('');
      setOneTimeSecret({
        title: `SMTP Credential Created: ${res.label}`,
        value: `Username: ${res.username}\nPassword: ${res.password}`,
        extra: 'The SMTP password verifier is hashed with Argon2id and will not be shown again.',
      });
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to create SMTP credential.');
    }
  };

  const revokeKey = async (id: string) => {
    if (!activeProject) return;
    await apiFetch(`/api/console/projects/${activeProject.id}/api-keys/${id}`, { method: 'DELETE' });
    await load();
  };

  const revokeSmtp = async (id: string) => {
    if (!activeProject) return;
    await apiFetch(`/api/console/projects/${activeProject.id}/smtp-credentials/${id}`, { method: 'DELETE' });
    await load();
  };

  const copySecret = async (text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-white">API Keys &amp; SMTP Credentials</h1>
        <p className="text-xs text-[#9AA8C7] mt-1">
          Project-scoped credentials show their secret once at issuance and store cryptographic verifiers only.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-200">{error}</div>
      )}

      {/* API Keys */}
      <section className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-white">REST API Keys</h2>
            <p className="text-xs text-[#9AA8C7]">Use with Authorization: Bearer sm_live_...</p>
          </div>
          <form onSubmit={createKey} className="flex gap-2">
            <input
              type="text"
              required
              value={keyName}
              onChange={(e) => setKeyName(e.target.value)}
              placeholder="Backend Production Key"
              className="px-3 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs text-white"
            />
            <button
              type="submit"
              className="px-3.5 py-2 rounded-lg bg-[#8B70FF] hover:bg-[#7B5EFF] text-xs font-semibold text-white whitespace-nowrap"
            >
              Generate Key
            </button>
          </form>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#ADBEE6]/12 text-[#9AA8C7]">
              <tr>
                <th className="py-2.5 pr-4">Name</th>
                <th className="py-2.5 pr-4">Prefix</th>
                <th className="py-2.5 pr-4">Scopes</th>
                <th className="py-2.5 pr-4">Status</th>
                <th className="py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ADBEE6]/10">
              {apiKeys.map((k) => (
                <tr key={k.id}>
                  <td className="py-2.5 pr-4 text-white font-medium">{k.name}</td>
                  <td className="py-2.5 pr-4 font-mono text-[#47D7CE]">{k.key_prefix}_...</td>
                  <td className="py-2.5 pr-4 font-mono text-[#9AA8C7]">{k.scopes.join(', ')}</td>
                  <td className={`py-2.5 pr-4 font-mono ${k.revoked_at ? 'text-rose-400' : 'text-emerald-400'}`}>
                    {k.revoked_at ? 'revoked' : 'active'}
                  </td>
                  <td className="py-2.5 text-right">
                    {!k.revoked_at && (
                      <button
                        type="button"
                        onClick={() => void revokeKey(k.id)}
                        className="inline-flex items-center gap-1 text-rose-300 hover:text-rose-200"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Revoke
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {apiKeys.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-[#9AA8C7]">
                    No API keys created yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* SMTP Credentials */}
      <section className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-white">SMTP Submission Credentials</h2>
            <p className="text-xs text-[#9AA8C7]">
              Authenticate over TLS/STARTTLS against the SaffatMail SMTP submission gateway.
            </p>
          </div>
          <form onSubmit={createSmtp} className="flex gap-2">
            <input
              type="text"
              required
              value={smtpLabel}
              onChange={(e) => setSmtpLabel(e.target.value)}
              placeholder="Transactional Relay"
              className="px-3 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs text-white"
            />
            <button
              type="submit"
              className="px-3.5 py-2 rounded-lg bg-[#8B70FF] hover:bg-[#7B5EFF] text-xs font-semibold text-white whitespace-nowrap"
            >
              Generate SMTP
            </button>
          </form>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#ADBEE6]/12 text-[#9AA8C7]">
              <tr>
                <th className="py-2.5 pr-4">Label</th>
                <th className="py-2.5 pr-4">Username</th>
                <th className="py-2.5 pr-4">Status</th>
                <th className="py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ADBEE6]/10">
              {smtpCreds.map((c) => (
                <tr key={c.id}>
                  <td className="py-2.5 pr-4 text-white font-medium">{c.label}</td>
                  <td className="py-2.5 pr-4 font-mono text-[#47D7CE]">{c.username}</td>
                  <td className={`py-2.5 pr-4 font-mono ${c.revoked_at ? 'text-rose-400' : 'text-emerald-400'}`}>
                    {c.revoked_at ? 'revoked' : 'active'}
                  </td>
                  <td className="py-2.5 text-right">
                    {!c.revoked_at && (
                      <button
                        type="button"
                        onClick={() => void revokeSmtp(c.id)}
                        className="inline-flex items-center gap-1 text-rose-300 hover:text-rose-200"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Revoke
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {smtpCreds.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-[#9AA8C7]">
                    No SMTP credentials created yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* One-Time Secret Modal */}
      {oneTimeSecret && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl border border-[#8B70FF]/50 bg-[#10182B] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">{oneTimeSecret.title}</h3>
              <button
                type="button"
                onClick={() => setOneTimeSecret(null)}
                className="text-[#9AA8C7] hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {oneTimeSecret.extra && <p className="text-xs text-amber-300">{oneTimeSecret.extra}</p>}
            <pre className="p-3.5 rounded-xl bg-[#080D1B] border border-[#ADBEE6]/20 text-xs font-mono text-[#47D7CE] whitespace-pre-wrap break-all">
              {oneTimeSecret.value}
            </pre>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => void copySecret(oneTimeSecret.value)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[#ADBEE6]/20 text-xs text-white"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy Secret'}
              </button>
              <button
                type="button"
                onClick={() => setOneTimeSecret(null)}
                className="px-4 py-2 rounded-lg bg-[#8B70FF] text-xs font-semibold text-white"
              >
                I Saved It
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
