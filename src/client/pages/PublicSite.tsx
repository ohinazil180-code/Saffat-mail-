import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle2, KeyRound, Lock, Mail, Server, ShieldCheck } from 'lucide-react';
import { PublicLayout } from '../components/PublicLayout.tsx';

export function HomePage() {
  return (
    <PublicLayout>
      {/* Hero Section */}
      <section className="max-w-[1200px] mx-auto px-6 pt-14 pb-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-7 flex flex-col justify-center space-y-6">
            <div className="flex items-center gap-2 text-xs font-medium text-[#47D7CE]">
              <span>Transactional REST API</span>
              <span aria-hidden="true" className="text-[#9AA8C7]">·</span>
              <span>Authenticated TLS SMTP</span>
              <span aria-hidden="true" className="text-[#9AA8C7]">·</span>
              <span>Multi-Tenant Isolation</span>
            </div>

            <h1 className="text-4xl sm:text-5xl lg:text-[56px] font-bold tracking-tight leading-[1.06] text-white [text-wrap:balance]">
              Email infrastructure built for isolated teams and honest delivery.
            </h1>

            <p className="text-base sm:text-lg text-[#9AA8C7] max-w-2xl leading-relaxed">
              Submit transactional mail through one unified pipeline over HTTPS or authenticated SMTP. Verify sender
              domains, enforce atomic project quotas, and trace every lifecycle state from queue acceptance to provider
              outcome.
            </p>

            <div className="pt-2 flex flex-wrap items-center gap-4">
              <Link
                to="/auth"
                className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-[#8B70FF] hover:bg-[#7B5EFF] rounded-lg transition-colors duration-150 whitespace-nowrap"
              >
                Create Developer Account
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                to="/docs"
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-medium text-[#EEF2FF] border border-[#ADBEE6]/20 hover:border-[#8B70FF]/60 rounded-lg transition-colors duration-150 whitespace-nowrap"
              >
                Read API &amp; SMTP Docs
              </Link>
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="relative h-full min-h-[280px] rounded-2xl overflow-hidden border border-[#ADBEE6]/16 bg-[#10182B]">
              <img
                src="/src/assets/images/hero_email_infra_1796615883108.jpg"
                alt="SaffatMail fiber-optic transactional mail routing architecture"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#080D1B]/85 via-[#080D1B]/25 to-transparent" />
              <div className="absolute bottom-5 left-5 right-5 flex items-center justify-between text-xs text-[#EEF2FF]">
                <span className="font-mono">POST /v1/emails/send</span>
                <span className="text-[#47D7CE] font-mono">TCP 587 / 465</span>
              </div>
            </div>
          </div>
        </div>

        {/* Full-width 4-column Architectural Facts Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mt-10 pt-8 border-t border-[#ADBEE6]/12">
          <div>
            <div className="text-2xl font-bold text-white tabular-nums">4</div>
            <div className="text-xs text-[#9AA8C7] mt-1">Independent deployable processes</div>
          </div>
          <div>
            <div className="text-2xl font-bold text-white tabular-nums">2</div>
            <div className="text-xs text-[#9AA8C7] mt-1">Shared-pipeline protocols · REST + SMTP</div>
          </div>
          <div>
            <div className="text-2xl font-bold text-white">Argon2id</div>
            <div className="text-xs text-[#9AA8C7] mt-1">Password &amp; SMTP verifier hashing</div>
          </div>
          <div>
            <div className="text-2xl font-bold text-white">AES-256-GCM</div>
            <div className="text-xs text-[#9AA8C7] mt-1">Encrypted upstream provider secrets</div>
          </div>
        </div>
      </section>

      {/* Capabilities Asymmetric Bento */}
      <section id="capabilities" className="max-w-[1200px] mx-auto px-6 py-14 border-t border-[#ADBEE6]/12">
        <div className="max-w-2xl mb-10">
          <p className="text-xs font-semibold text-[#47D7CE] mb-2">01. Core Architecture</p>
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white [text-wrap:balance]">
            One shared submission pipeline across every interface
          </h2>
          <p className="text-sm sm:text-base text-[#9AA8C7] mt-3">
            REST API requests and authenticated SMTP sessions execute identical tenant checks, domain verification
            gates, suppression filters, and atomic quota transactions before queuing.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <article className="md:col-span-2 rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-7 flex flex-col justify-between gap-6">
            <div className="space-y-3">
              <div className="text-xs font-medium text-[#9AA8C7]">01 · Shared Submission Pipeline</div>
              <h3 className="text-xl font-semibold text-white">Idempotent queueing with explicit lifecycle states</h3>
              <p className="text-sm text-[#9AA8C7] leading-relaxed max-w-xl">
                Queue acceptance returns <code className="text-[#47D7CE]">queued</code>—never falsely claiming inbox
                delivery. Workers process jobs idempotently with bounded exponential backoff, timeout protection, and a
                replayable dead-letter queue.
              </p>
            </div>
            <div className="rounded-xl overflow-hidden border border-[#ADBEE6]/12 h-48 bg-[#080D1B]">
              <img
                src="/src/assets/images/pipeline_architecture_visual_1796615882439.jpg"
                alt="Isometric modular routing architecture"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
          </article>

          <article className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-7 flex flex-col justify-between gap-5">
            <div className="space-y-3">
              <ShieldCheck className="w-5 h-5 text-[#47D7CE]" />
              <h3 className="text-lg font-semibold text-white">Zero Open Relay or Spoofing</h3>
              <p className="text-sm text-[#9AA8C7] leading-relaxed">
                Every sender domain requires DNS TXT ownership verification alongside SPF, DKIM, and DMARC checks.
                Unverified domains and suppressed recipients are rejected before enqueueing.
              </p>
            </div>
            <div className="text-xs text-[#9AA8C7] pt-4 border-t border-[#ADBEE6]/10 space-y-1.5 font-mono">
              <div>TXT _saffatmail.domain</div>
              <div>TXT v=spf1 · DMARC1</div>
            </div>
          </article>

          <article className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-7 space-y-3">
            <KeyRound className="w-5 h-5 text-[#8B70FF]" />
            <h3 className="text-lg font-semibold text-white">Scoped Credentials</h3>
            <p className="text-sm text-[#9AA8C7] leading-relaxed">
              Project-scoped API keys and SMTP usernames display their secret exactly once, store cryptographic hashes
              only, and enforce immediate revocation.
            </p>
          </article>

          <article className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-7 space-y-3">
            <Mail className="w-5 h-5 text-[#47D7CE]" />
            <h3 className="text-lg font-semibold text-white">Escaped Templates &amp; Webhooks</h3>
            <p className="text-sm text-[#9AA8C7] leading-relaxed">
              Versioned HTML and plain-text templates escape variables by default. Signed HMAC-SHA256 webhooks notify
              your systems of every delivery transition.
            </p>
          </article>

          <article className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-7 space-y-3">
            <Lock className="w-5 h-5 text-[#8B70FF]" />
            <h3 className="text-lg font-semibold text-white">RBAC &amp; Audit History</h3>
            <p className="text-sm text-[#9AA8C7] leading-relaxed">
              Separate Owner, Administrator, Developer, and User roles with workspace isolation, atomic quotas, and
              immutable audit trails for every privileged action.
            </p>
          </article>
        </div>
      </section>

      {/* Quotas & Deployment Reality */}
      <section id="quotas" className="max-w-[1200px] mx-auto px-6 py-14 border-t border-[#ADBEE6]/12">
        <div className="max-w-2xl mb-10">
          <p className="text-xs font-semibold text-[#47D7CE] mb-2">02. Predictable Limits</p>
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white [text-wrap:balance]">
            Transparent quotas and infrastructure boundaries
          </h2>
          <p className="text-sm sm:text-base text-[#9AA8C7] mt-3">
            SaffatMail is engineered for free-first evaluation and dedicated production splits without misleading claims
            of unlimited free SMTP.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <div className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-7 space-y-4">
            <div className="text-xs font-medium text-[#9AA8C7]">For solo builders</div>
            <h3 className="text-xl font-bold text-white">Sandbox &amp; Preview</h3>
            <div className="text-2xl font-bold text-white tabular-nums">
              250 <span className="text-xs font-normal text-[#9AA8C7]">emails / day</span>
            </div>
            <ul className="space-y-2 text-sm text-[#9AA8C7] pt-3 border-t border-[#ADBEE6]/10">
              <li className="flex items-center gap-2"><CheckCircle2 className="w-4 h-4 text-[#47D7CE] shrink-0" /> 5,000 monthly project quota</li>
              <li className="flex items-center gap-2"><CheckCircle2 className="w-4 h-4 text-[#47D7CE] shrink-0" /> Local sandbox sink &amp; inspector</li>
              <li className="flex items-center gap-2"><CheckCircle2 className="w-4 h-4 text-[#47D7CE] shrink-0" /> REST API + templates + webhooks</li>
            </ul>
          </div>

          <div className="rounded-2xl border border-[#8B70FF]/50 bg-[#141F36] p-7 space-y-4">
            <div className="text-xs font-medium text-[#47D7CE]">For production apps</div>
            <h3 className="text-xl font-bold text-white">Dedicated Split</h3>
            <div className="text-2xl font-bold text-white tabular-nums">
              Custom <span className="text-xs font-normal text-[#9AA8C7]">per-project caps</span>
            </div>
            <ul className="space-y-2 text-sm text-[#EEF2FF] pt-3 border-t border-[#ADBEE6]/10">
              <li className="flex items-center gap-2"><CheckCircle2 className="w-4 h-4 text-[#47D7CE] shrink-0" /> PostgreSQL + Redis BullMQ worker</li>
              <li className="flex items-center gap-2"><CheckCircle2 className="w-4 h-4 text-[#47D7CE] shrink-0" /> Standalone TLS SMTP TCP 587/465</li>
              <li className="flex items-center gap-2"><CheckCircle2 className="w-4 h-4 text-[#47D7CE] shrink-0" /> Approved SMTP relay or HTTP provider</li>
            </ul>
          </div>

          <div className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-7 space-y-4">
            <div className="text-xs font-medium text-[#9AA8C7]">Hosting constraint</div>
            <h3 className="text-xl font-bold text-white">Infrastructure Reality</h3>
            <p className="text-sm text-[#9AA8C7] leading-relaxed">
              Serverless HTTP hosts do not expose raw TCP ports 587 or 465. Deploy the SMTP gateway only on container
              or VM infrastructure allowing inbound TCP, valid TLS certificates, and outbound provider approval.
            </p>
            <Link to="/docs" className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#8B70FF] hover:text-white">
              Read deployment guide <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      </section>
    </PublicLayout>
  );
}

export function DocsPage() {
  return (
    <PublicLayout>
      <div className="max-w-[960px] mx-auto px-6 py-14 space-y-12">
        <div className="space-y-3 border-b border-[#ADBEE6]/14 pb-8">
          <p className="text-xs font-semibold text-[#47D7CE]">Developer Documentation</p>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white">
            REST API &amp; Authenticated SMTP Reference
          </h1>
          <p className="text-base text-[#9AA8C7]">
            Integrate transactional email in minutes using your project-scoped API key or SMTP submission credentials.
          </p>
        </div>

        <section className="space-y-4">
          <h2 className="text-xl font-semibold text-white">1. REST Email Submission</h2>
          <p className="text-sm text-[#9AA8C7]">
            Authenticate with a Bearer project key (<code className="text-[#47D7CE]">sm_live_...</code>) and include an{' '}
            <code className="text-[#47D7CE]">Idempotency-Key</code> header for safe client retries.
          </p>
          <pre className="p-5 rounded-xl border border-[#ADBEE6]/14 bg-[#10182B] text-xs text-[#EEF2FF] overflow-x-auto leading-relaxed">
{`POST /v1/emails/send
Authorization: Bearer sm_live_YOUR_PROJECT_KEY
Content-Type: application/json
Idempotency-Key: order-confirm-9941

{
  "from": "Billing <no-reply@mail.yourdomain.example>",
  "to": ["customer@example.net"],
  "subject": "Your receipt #9941",
  "html": "<p>Thank you for your order.</p>",
  "text": "Thank you for your order."
}`}
          </pre>
          <p className="text-xs text-[#9AA8C7]">
            HTTP <code className="text-white">202 Accepted</code> returns{' '}
            <code className="text-[#47D7CE]">{`{ "success": true, "data": { "email_id": "...", "status": "queued" } }`}</code>.{' '}
            <strong>queued</strong> means accepted by the SaffatMail queue, not yet delivered to the recipient inbox.
          </p>
        </section>

        <section className="space-y-4">
          <h2 className="text-xl font-semibold text-white">2. Authenticated SMTP Submission</h2>
          <p className="text-sm text-[#9AA8C7]">
            Connect using TLS/STARTTLS (Port 587 or 465 on dedicated gateway hosts; default local gateway port 2587).
            Anonymous sending and unverified From domains are rejected at protocol level.
          </p>
          <pre className="p-5 rounded-xl border border-[#ADBEE6]/14 bg-[#10182B] text-xs text-[#EEF2FF] overflow-x-auto leading-relaxed">
{`Host:     smtp.yourdomain.example (or localhost:2587 locally)
Port:     587 (STARTTLS) or 465 (SMTPS)
Auth:     PLAIN / LOGIN
Username: sm_smtp_xxxxxxxxxxxx
Password: <shown once upon credential creation>`}
          </pre>
        </section>

        <section className="space-y-4">
          <h2 className="text-xl font-semibold text-white">3. Lifecycle States &amp; Semantics</h2>
          <div className="overflow-x-auto rounded-xl border border-[#ADBEE6]/14 bg-[#10182B]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#ADBEE6]/14 text-[#9AA8C7]">
                <tr>
                  <th className="py-3 px-4">State</th>
                  <th className="py-3 px-4">Meaning</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ADBEE6]/10 text-[#EEF2FF]">
                <tr><td className="py-3 px-4 font-mono">queued</td><td className="py-3 px-4">Accepted by SaffatMail queue; not yet handed to upstream provider.</td></tr>
                <tr><td className="py-3 px-4 font-mono">processing</td><td className="py-3 px-4">Worker has claimed the job idempotently and is contacting provider.</td></tr>
                <tr><td className="py-3 px-4 font-mono text-[#47D7CE]">accepted</td><td className="py-3 px-4">Upstream provider accepted handoff; not proof of inbox placement.</td></tr>
                <tr><td className="py-3 px-4 font-mono text-emerald-400">delivered</td><td className="py-3 px-4">Provider webhook reported recipient server acceptance.</td></tr>
                <tr><td className="py-3 px-4 font-mono text-amber-400">deferred</td><td className="py-3 px-4">Temporary failure scheduled for bounded exponential retry.</td></tr>
                <tr><td className="py-3 px-4 font-mono text-rose-400">bounced / failed / rejected</td><td className="py-3 px-4">Permanent delivery failure or suppression; inspect event log.</td></tr>
              </tbody>
            </table>
          </div>
        </section>

        <section className="space-y-4">
          <h2 className="text-xl font-semibold text-white">4. Webhook Signature Verification</h2>
          <p className="text-sm text-[#9AA8C7]">
            Verify <code className="text-[#47D7CE]">X-SaffatMail-Signature</code> by computing HMAC-SHA256 over{' '}
            <code className="text-white">{`\${timestamp}.\${eventId}.\${rawBody}`}</code> using your endpoint secret.
          </p>
        </section>
      </div>
    </PublicLayout>
  );
}

export function StatusPage() {
  const [status, setStatus] = useState<{
    status: string;
    database: { ok: boolean; driver: string };
    queueDriver: string;
    smtpGatewayConfigured: boolean;
    timestamp: string;
  } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch('/api/status')
      .then((r) => r.json())
      .then((j) => setStatus(j.data))
      .catch(() => setError('Unable to reach service status endpoint.'));
  }, []);

  return (
    <PublicLayout>
      <div className="max-w-[820px] mx-auto px-6 py-14 space-y-8">
        <div>
          <p className="text-xs font-semibold text-[#47D7CE] mb-2">Service Health</p>
          <h1 className="text-3xl font-bold text-white">SaffatMail Platform Status</h1>
          <p className="text-sm text-[#9AA8C7] mt-2">
            Real-time health check reported by the Express API and persistence layer.
          </p>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-200">{error}</div>
        )}

        {status ? (
          <div className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] divide-y divide-[#ADBEE6]/10">
            <div className="p-5 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <Server className="w-4 h-4 text-[#47D7CE]" />
                <span className="text-sm font-medium text-white">REST API &amp; Domain Pipeline</span>
              </div>
              <span className="text-xs font-mono text-emerald-400">Operational ({status.status})</span>
            </div>
            <div className="p-5 flex items-center justify-between">
              <span className="text-sm font-medium text-white">PostgreSQL Persistence Driver</span>
              <span className="text-xs font-mono text-[#EEF2FF]">
                {status.database.ok ? `Healthy · ${status.database.driver}` : 'Degraded'}
              </span>
            </div>
            <div className="p-5 flex items-center justify-between">
              <span className="text-sm font-medium text-white">Queue Worker Driver</span>
              <span className="text-xs font-mono text-[#EEF2FF]">{status.queueDriver}</span>
            </div>
            <div className="p-5 flex items-center justify-between">
              <span className="text-sm font-medium text-white">Last Checked</span>
              <span className="text-xs font-mono text-[#9AA8C7] tabular-nums">
                {new Date(status.timestamp).toLocaleString()}
              </span>
            </div>
          </div>
        ) : (
          !error && (
            <div className="rounded-2xl border border-[#ADBEE6]/14 bg-[#10182B] p-6 text-sm text-[#9AA8C7]">
              Checking live service health...
            </div>
          )
        )}
      </div>
    </PublicLayout>
  );
}
