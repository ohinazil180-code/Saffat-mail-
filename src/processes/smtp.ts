import fs from 'node:fs';
import { simpleParser } from 'mailparser';
import { SMTPServer, type SMTPServerAuthentication, type SMTPServerSession } from 'smtp-server';
import { env } from '../server/config/env.ts';
import { getDb, newId } from '../server/db/client.ts';
import { checkRateLimit } from '../server/security/rateLimit.ts';
import { authenticateSmtpCredential } from '../server/services/credentialService.ts';
import { assertVerifiedSenderDomain } from '../server/services/domainService.ts';
import { submitEmailFromPipeline } from '../server/services/emailPipelineService.ts';
import { DomainError } from '../server/services/tenantService.ts';

interface AuthenticatedSmtpUser {
  credentialId: string;
  projectId: string;
}

export function createSmtpGatewayServer(options?: {
  allowInsecureLocal?: boolean;
  keyPath?: string;
  certPath?: string;
}) {
  const allowInsecure = options?.allowInsecureLocal ?? env.SMTP_ALLOW_INSECURE_LOCAL;
  const keyPath = options?.keyPath ?? env.SMTP_TLS_KEY_PATH;
  const certPath = options?.certPath ?? env.SMTP_TLS_CERT_PATH;

  const hasTlsCert = Boolean(keyPath && certPath && fs.existsSync(keyPath) && fs.existsSync(certPath));

  if (!hasTlsCert && !allowInsecure) {
    throw new Error(
      'SMTP gateway requires valid TLS certificate/key (SMTP_TLS_KEY_PATH & SMTP_TLS_CERT_PATH) in strict TLS mode.'
    );
  }

  const server = new SMTPServer({
    name: 'SaffatMail SMTP Gateway',
    banner: 'SaffatMail Authenticated Submission Gateway',
    secure: hasTlsCert && env.SMTP_TLS_MODE === 'smtps',
    ...(hasTlsCert
      ? {
          key: fs.readFileSync(keyPath),
          cert: fs.readFileSync(certPath),
        }
      : {}),
    disabledCommands: hasTlsCert ? [] : ['STARTTLS'],
    allowInsecureAuth: !hasTlsCert && allowInsecure,
    authOptional: false, // Never allow anonymous relay
    maxClients: 100,
    size: env.SMTP_MAX_MESSAGE_BYTES,

    onAuth(auth: SMTPServerAuthentication, session: SMTPServerSession, callback) {
      const ip = session.remoteAddress || 'unknown';
      const rate = checkRateLimit(`smtp_auth:${ip}`, 30, 60_000);
      if (!rate.allowed) {
        return callback(new Error('421 Too many authentication attempts; try again later.'));
      }

      if (!auth.username || !auth.password) {
        return callback(new Error('535 Authentication credentials required.'));
      }

      authenticateSmtpCredential(auth.username, auth.password)
        .then((principal) => {
          if (!principal) {
            return callback(new Error('535 Invalid or revoked SMTP credentials.'));
          }
          callback(null, { user: principal });
        })
        .catch(() => callback(new Error('454 Temporary authentication failure.')));
    },

    onMailFrom(address, session, callback) {
      const principal = session.user as AuthenticatedSmtpUser | undefined;
      if (!principal?.projectId) {
        return callback(new Error('530 Authentication required before MAIL FROM.'));
      }
      assertVerifiedSenderDomain(principal.projectId, address.address)
        .then(() => callback())
        .catch((err) => {
          const msg = err instanceof DomainError ? err.message : 'Sender domain not authorized.';
          callback(new Error(`550 ${msg}`));
        });
    },

    onData(stream, session, callback) {
      const principal = session.user as AuthenticatedSmtpUser | undefined;
      if (!principal?.projectId) {
        stream.resume();
        return callback(new Error('530 Authentication required.'));
      }

      simpleParser(stream)
        .then(async (parsed) => {
          const fromAddr =
            session.envelope.mailFrom && typeof session.envelope.mailFrom !== 'boolean'
              ? session.envelope.mailFrom.address
              : parsed.from?.text || '';

          const toList = session.envelope.rcptTo.map((r) => r.address);
          if (toList.length === 0) {
            throw new DomainError(422, 'MISSING_RECIPIENTS', 'At least one RCPT TO recipient is required.');
          }

          const requestId = newId('smtp_req');
          const result = await submitEmailFromPipeline({
            projectId: principal.projectId,
            channel: 'SMTP',
            from: fromAddr,
            to: toList,
            subject: parsed.subject || '(no subject)',
            html: typeof parsed.html === 'string' ? parsed.html : undefined,
            text: parsed.text || undefined,
            requestId,
          });

          callback(null, `250 2.0.0 Queued by SaffatMail as ${result.emailId}`);
        })
        .catch((err) => {
          const msg = err instanceof DomainError ? err.message : 'Message rejected by SaffatMail submission pipeline.';
          const code = err instanceof DomainError && err.statusCode === 429 ? '452' : '550';
          callback(new Error(`${code} ${msg}`));
        });
    },
  });

  return server;
}

const isDirectEntry = process.argv[1]?.endsWith('smtp.ts') || process.argv[1]?.endsWith('smtp.js');

if (isDirectEntry) {
  (async () => {
    await getDb();
    const server = createSmtpGatewayServer();
    server.listen(env.SMTP_PORT, env.SMTP_HOST, () => {
      console.log(
        `[smtp] SaffatMail SMTP submission gateway listening on ${env.SMTP_HOST}:${env.SMTP_PORT} (mode=${env.SMTP_TLS_MODE})`
      );
    });
  })().catch((err) => {
    console.error('[smtp] Failed to start SMTP gateway:', err);
    process.exit(1);
  });
}
