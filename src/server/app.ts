import crypto from 'node:crypto';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { z } from 'zod';
import { env } from './config/env.ts';
import { getDb } from './db/client.ts';
import { verifyAccessToken } from './security/crypto.ts';
import { createRateLimitMiddleware } from './security/rateLimit.ts';
import {
  assertPlatformAdmin,
  getAdminOverview,
  listAdminProjects,
  listAdminUsers,
  listAuditLogs,
  listDeadLetterJobs,
  listSandboxMessages,
  moderateUser,
  replayDeadLetterJob,
  sendAdminManualEmail,
  updateProjectQuotaPolicy,
  upsertProviderAccount,
} from './services/adminService.ts';
import {
  confirmPasswordReset,
  disableMfaForUser,
  enableMfaForUser,
  getAuthenticatedUserBySession,
  getPlatformBootstrapStatus,
  listUserSessionsAndHistory,
  loginUser,
  registerUser,
  requestPasswordReset,
  resendVerificationOtp,
  revokeSession,
  rotateRefreshSession,
  setupMfaForUser,
  verifyEmailToken,
  type AuthenticatedUser,
} from './services/authService.ts';
import {
  createGmailAccount,
  deleteGmailAccount,
  listGmailAccounts,
  testGmailAccountConnection,
  updateGmailAccount,
} from './services/gmailSmtpService.ts';
import {
  authenticateApiKey,
  createApiKey,
  createSmtpCredential,
  listApiKeys,
  listSmtpCredentials,
  revokeApiKey,
  revokeSmtpCredential,
} from './services/credentialService.ts';
import { addProjectDomain, listProjectDomains, suspendOrRestoreDomain, verifyProjectDomain } from './services/domainService.ts';
import {
  getProjectEmailDetail,
  listProjectEmails,
  recordProviderLifecycleCallback,
  retryProjectEmail,
  submitEmailFromPipeline,
} from './services/emailPipelineService.ts';
import { getProjectUsageByProjectId, getProjectUsageSummary } from './services/quotaService.ts';
import { addSuppression, listSuppressions, removeSuppression } from './services/suppressionService.ts';
import { createTemplate, deleteTemplate, listTemplates, updateTemplate } from './services/templateService.ts';
import {
  createProjectForUser,
  DomainError,
  exportWorkspaceData,
  listUserOrganizations,
  listUserProjects,
} from './services/tenantService.ts';
import { createWebhook, deleteWebhook, listWebhooks, rotateWebhookSecret } from './services/webhookService.ts';

interface RequestWithContext extends Request {
  requestId: string;
  authUser?: AuthenticatedUser & { sessionId: string };
  apiKeyPrincipal?: {
    id: string;
    projectId: string;
    scopes: string[];
    dailyQuotaLimit: number;
    monthlyQuotaLimit: number;
  };
}

function sendError(res: Response, status: number, code: string, message: string, requestId: string) {
  return res.status(status).json({
    success: false,
    error: { code, message, request_id: requestId },
  });
}

function asyncHandler(fn: (req: RequestWithContext, res: Response, next: NextFunction) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req as RequestWithContext, res, next)).catch(next);
  };
}

function setRefreshCookie(res: Response, token: string, req: Request) {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.cookie('sm_refresh', token, {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    partitioned: isHttps,
    path: '/api/auth',
    maxAge: 14 * 24 * 60 * 60 * 1000,
  });
}

function verifyCookieCsrf(req: Request): boolean {
  if (req.headers['x-requested-with'] === 'SaffatMail') return true;
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '') as string;
  if (!origin) return true; // Non-browser curl/API clients
  try {
    const parsed = new URL(origin);
    return parsed.host === host || env.allowedOrigins.has(origin);
  } catch {
    return false;
  }
}

export function createApiApp(): express.Express {
  const app = express();
  app.set('trust proxy', 1);

  app.use((req, res, next) => {
    const requestId = `req_${crypto.randomBytes(8).toString('hex')}`;
    (req as RequestWithContext).requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    next();
  });

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      frameguard: false, // Allow AI Studio preview iframe
    })
  );

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) return callback(null, true);
        if (env.allowedOrigins.has(origin) || env.NODE_ENV !== 'production') {
          return callback(null, true);
        }
        return callback(new DomainError(403, 'CORS_DENIED', 'Origin not allowed.'));
      },
      credentials: true,
    })
  );

  app.use(cookieParser());
  app.use(express.json({ limit: '6mb' }));

  const requireSessionAuth = asyncHandler(async (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return sendError(res, 401, 'UNAUTHORIZED', 'Authentication token required.', req.requestId);
    }
    const token = authHeader.slice(7).trim();
    const payload = verifyAccessToken(token);
    if (!payload) {
      return sendError(res, 401, 'INVALID_TOKEN', 'Access token is invalid or expired.', req.requestId);
    }
    const user = await getAuthenticatedUserBySession(payload.sub, payload.sid);
    if (!user) {
      return sendError(res, 401, 'SESSION_REVOKED', 'Session has expired or been revoked.', req.requestId);
    }
    req.authUser = { ...user, sessionId: payload.sid };
    next();
  });

  const requireApiKeyAuth = asyncHandler(async (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer sm_live_')) {
      return sendError(
        res,
        401,
        'INVALID_API_KEY',
        'Provide a valid project API key in Authorization: Bearer sm_live_...',
        req.requestId
      );
    }
    const rawKey = authHeader.slice(7).trim();
    const keyRecord = await authenticateApiKey(rawKey);
    if (!keyRecord) {
      return sendError(res, 401, 'INVALID_API_KEY', 'API key is invalid, expired, or revoked.', req.requestId);
    }
    if (keyRecord.project_suspended || keyRecord.organization_suspended) {
      return sendError(res, 403, 'PROJECT_SUSPENDED', 'Project or workspace is suspended.', req.requestId);
    }
    req.apiKeyPrincipal = {
      id: keyRecord.id,
      projectId: keyRecord.project_id,
      scopes: keyRecord.scopes,
      dailyQuotaLimit: Number(keyRecord.daily_quota_limit),
      monthlyQuotaLimit: Number(keyRecord.monthly_quota_limit),
    };
    next();
  });

  const v1Limiter = createRateLimitMiddleware({
    prefix: 'v1_api',
    limit: 120,
    windowMs: 60_000,
    keyFn: (req) => (req as RequestWithContext).apiKeyPrincipal?.projectId || req.ip || 'unknown',
  });

  const authLimiter = createRateLimitMiddleware({
    prefix: 'auth',
    limit: 30,
    windowMs: 60_000,
  });

  // --- Health & Public Status ---
  const healthHandler = asyncHandler(async (_req, res) => {
    const db = await getDb();
    const health = await db.healthCheck();
    res.json({
      success: true,
      data: {
        status: 'ok',
        database: health,
        queueDriver: env.REDIS_URL ? 'bullmq_redis' : 'postgres_queue',
        smtpGatewayConfigured: env.EMBED_SMTP || Boolean(env.SMTP_PORT),
        timestamp: new Date().toISOString(),
      },
    });
  });

  app.get('/health', healthHandler);
  app.get('/api/health', healthHandler);
  app.get('/api/status', healthHandler);

  // --- Auth Routes ---
  app.get(
    '/api/auth/bootstrap-status',
    asyncHandler(async (_req, res) => {
      const status = await getPlatformBootstrapStatus();
      res.json({ success: true, data: status });
    })
  );

  app.post(
    '/api/auth/register',
    authLimiter,
    asyncHandler(async (req, res) => {
      const schema = z.object({
        email: z.string().email(),
        name: z.string().min(2).max(80),
        password: z.string().min(8).max(128),
      });
      const parsed = schema.parse(req.body);
      const data = await registerUser({
        email: parsed.email,
        name: parsed.name,
        password: parsed.password,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });
      res.status(201).json({ success: true, data });
    })
  );

  app.post(
    '/api/auth/verify-email',
    authLimiter,
    asyncHandler(async (req, res) => {
      const schema = z.object({
        token: z.string().trim().min(6).max(128),
        email: z.string().email().optional(),
      });
      const parsed = schema.parse(req.body);
      const data = await verifyEmailToken(parsed.token, req.ip, parsed.email);
      res.json({ success: true, data });
    })
  );

  app.post(
    '/api/auth/verify-email/resend',
    authLimiter,
    asyncHandler(async (req, res) => {
      const { email } = z.object({ email: z.string().email() }).parse(req.body);
      const data = await resendVerificationOtp(email, req.ip);
      res.json({ success: true, data });
    })
  );

  app.post(
    '/api/auth/login',
    authLimiter,
    asyncHandler(async (req, res) => {
      const schema = z.object({
        email: z.string().email(),
        password: z.string().min(1),
        totpCode: z.string().optional(),
      });
      const parsed = schema.parse(req.body);
      const result = await loginUser({
        email: parsed.email,
        password: parsed.password,
        totpCode: parsed.totpCode,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      if (result.mfaRequired) {
        return res.status(200).json({ success: true, data: { mfaRequired: true } });
      }

      setRefreshCookie(res, result.refreshToken, req);
      res.json({
        success: true,
        data: {
          mfaRequired: false,
          accessToken: result.accessToken,
          refreshToken: result.refreshToken,
          sessionId: result.sessionId,
          user: result.user,
        },
      });
    })
  );

  app.post(
    '/api/auth/refresh',
    asyncHandler(async (req, res) => {
      if (!verifyCookieCsrf(req)) {
        return sendError(res, 403, 'CSRF_BLOCKED', 'Origin verification failed.', req.requestId);
      }
      const token = (req.cookies?.sm_refresh as string | undefined) || (req.body?.refreshToken as string | undefined);
      if (!token) {
        return sendError(res, 401, 'MISSING_REFRESH_TOKEN', 'Refresh session is missing.', req.requestId);
      }
      const result = await rotateRefreshSession(token, req.ip, req.headers['user-agent']);
      setRefreshCookie(res, result.refreshToken, req);
      res.json({
        success: true,
        data: {
          accessToken: result.accessToken,
          refreshToken: result.refreshToken,
          sessionId: result.sessionId,
          user: result.user,
        },
      });
    })
  );

  app.post(
    '/api/auth/logout',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      await revokeSession(req.authUser!.id, req.authUser!.sessionId);
      res.clearCookie('sm_refresh', { path: '/api/auth' });
      res.json({ success: true, data: { loggedOut: true } });
    })
  );

  app.post(
    '/api/auth/password-reset/request',
    authLimiter,
    asyncHandler(async (req, res) => {
      const { email } = z.object({ email: z.string().email() }).parse(req.body);
      const data = await requestPasswordReset(email, req.ip);
      res.json({ success: true, data });
    })
  );

  app.post(
    '/api/auth/password-reset/confirm',
    authLimiter,
    asyncHandler(async (req, res) => {
      const { token, newPassword } = z
        .object({ token: z.string().min(10), newPassword: z.string().min(8).max(128) })
        .parse(req.body);
      await confirmPasswordReset(token, newPassword, req.ip);
      res.json({ success: true, data: { reset: true } });
    })
  );

  app.get(
    '/api/auth/me',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      res.json({ success: true, data: { user: req.authUser, sessionId: req.authUser!.sessionId } });
    })
  );

  app.get(
    '/api/auth/sessions',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const data = await listUserSessionsAndHistory(req.authUser!.id);
      res.json({ success: true, data });
    })
  );

  app.delete(
    '/api/auth/sessions/:sessionId',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      await revokeSession(req.authUser!.id, req.params.sessionId);
      res.json({ success: true, data: { revoked: true } });
    })
  );

  app.post(
    '/api/auth/mfa/setup',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const data = await setupMfaForUser(req.authUser!.id, req.authUser!.email);
      res.json({ success: true, data });
    })
  );

  app.post(
    '/api/auth/mfa/enable',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const { code } = z.object({ code: z.string().min(6).max(8) }).parse(req.body);
      await enableMfaForUser(req.authUser!.id, code);
      res.json({ success: true, data: { mfaEnabled: true } });
    })
  );

  app.post(
    '/api/auth/mfa/disable',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      await disableMfaForUser(req.authUser!.id);
      res.json({ success: true, data: { mfaEnabled: false } });
    })
  );

  // --- Preview Auth Sandbox Inbox (non-prod only, returns verification/reset tokens for testing) ---
  app.get(
    '/api/sandbox/system-emails',
    asyncHandler(async (req, res) => {
      if (env.NODE_ENV === 'production') {
        return sendError(res, 404, 'NOT_FOUND', 'Not available in production.', req.requestId);
      }
      const db = await getDb();
      const rows = await db.query(
        `SELECT id, from_address, to_addresses, subject, text_body, created_at
         FROM sandbox_messages
         WHERE from_address = 'auth@saffatmail.local'
         ORDER BY created_at DESC LIMIT 15`
      );
      res.json({ success: true, data: rows.rows });
    })
  );

  // --- Console Workspace & Project Routes ---
  app.get(
    '/api/console/organizations',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const orgs = await listUserOrganizations(req.authUser!.id);
      res.json({ success: true, data: orgs });
    })
  );

  app.post(
    '/api/console/organizations/:orgId/export',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const exported = await exportWorkspaceData(req.authUser!.id, req.params.orgId);
      res.json({ success: true, data: exported });
    })
  );

  app.get(
    '/api/console/projects',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const projects = await listUserProjects(req.authUser!.id);
      res.json({ success: true, data: projects });
    })
  );

  app.post(
    '/api/console/projects',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const schema = z.object({
        organizationId: z.string().min(1),
        name: z.string().min(2).max(64),
      });
      const parsed = schema.parse(req.body);
      const project = await createProjectForUser({
        userId: req.authUser!.id,
        userEmail: req.authUser!.email,
        organizationId: parsed.organizationId,
        name: parsed.name,
      });
      res.status(201).json({ success: true, data: project });
    })
  );

  app.get(
    '/api/console/projects/:projectId/overview',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const [usage, emails, domains, keys, smtpCreds] = await Promise.all([
        getProjectUsageSummary(req.authUser!.id, req.params.projectId),
        listProjectEmails({ userId: req.authUser!.id, projectId: req.params.projectId, limit: 8, offset: 0 }),
        listProjectDomains(req.authUser!.id, req.params.projectId),
        listApiKeys(req.authUser!.id, req.params.projectId),
        listSmtpCredentials(req.authUser!.id, req.params.projectId),
      ]);
      res.json({
        success: true,
        data: {
          usage,
          recentEmails: emails.items,
          totalEmails: emails.total,
          verifiedDomains: domains.filter((d) => d.status === 'VERIFIED').length,
          totalDomains: domains.length,
          activeApiKeys: keys.filter((k) => !k.revoked_at).length,
          activeSmtpCredentials: smtpCreds.filter((c) => !c.revoked_at).length,
        },
      });
    })
  );

  app.get(
    '/api/console/projects/:projectId/emails',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const data = await listProjectEmails({
        userId: req.authUser!.id,
        projectId: req.params.projectId,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        limit: req.query.limit ? Number(req.query.limit) : 25,
        offset: req.query.offset ? Number(req.query.offset) : 0,
      });
      res.json({ success: true, data });
    })
  );

  app.get(
    '/api/console/projects/:projectId/emails/:emailId',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const data = await getProjectEmailDetail({
        userId: req.authUser!.id,
        projectId: req.params.projectId,
        emailId: req.params.emailId,
      });
      res.json({ success: true, data });
    })
  );

  app.post(
    '/api/console/projects/:projectId/emails/send',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const schema = z.object({
        from: z.string().min(3),
        to: z.array(z.string().min(3)).min(1).max(50),
        subject: z.string().max(500).optional(),
        html: z.string().optional(),
        text: z.string().optional(),
        templateSlugOrId: z.string().optional(),
        variables: z.record(z.string(), z.unknown()).optional(),
        idempotencyKey: z.string().max(128).optional(),
      });
      const parsed = schema.parse(req.body);
      // Verify project membership first!
      await getProjectUsageSummary(req.authUser!.id, req.params.projectId);

      const result = await submitEmailFromPipeline({
        projectId: req.params.projectId,
        channel: 'CONSOLE',
        from: parsed.from,
        to: parsed.to,
        subject: parsed.subject,
        html: parsed.html,
        text: parsed.text,
        templateSlugOrId: parsed.templateSlugOrId,
        variables: parsed.variables,
        idempotencyKey: parsed.idempotencyKey || req.header('Idempotency-Key') || undefined,
        requestId: req.requestId,
      });
      res.status(202).json({ success: true, data: { email_id: result.emailId, status: result.status, deduplicated: result.deduplicated } });
    })
  );

  app.post(
    '/api/console/projects/:projectId/emails/:emailId/retry',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const data = await retryProjectEmail({
        userId: req.authUser!.id,
        userEmail: req.authUser!.email,
        projectId: req.params.projectId,
        emailId: req.params.emailId,
      });
      res.json({ success: true, data });
    })
  );

  // API Keys (Console)
  app.get(
    '/api/console/projects/:projectId/api-keys',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const keys = await listApiKeys(req.authUser!.id, req.params.projectId);
      res.json({ success: true, data: keys });
    })
  );

  app.post(
    '/api/console/projects/:projectId/api-keys',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const schema = z.object({
        name: z.string().min(2).max(64),
        scopes: z.array(z.string()).optional(),
        expiresInDays: z.number().int().positive().max(365).optional(),
      });
      const parsed = schema.parse(req.body);
      const data = await createApiKey({
        userId: req.authUser!.id,
        userEmail: req.authUser!.email,
        projectId: req.params.projectId,
        name: parsed.name,
        scopes: parsed.scopes,
        expiresInDays: parsed.expiresInDays,
      });
      res.status(201).json({ success: true, data });
    })
  );

  app.delete(
    '/api/console/projects/:projectId/api-keys/:keyId',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      await revokeApiKey(req.authUser!.id, req.authUser!.email, req.params.projectId, req.params.keyId);
      res.json({ success: true, data: { revoked: true } });
    })
  );

  // SMTP Credentials (Console)
  app.get(
    '/api/console/projects/:projectId/smtp-credentials',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const creds = await listSmtpCredentials(req.authUser!.id, req.params.projectId);
      res.json({ success: true, data: creds });
    })
  );

  app.post(
    '/api/console/projects/:projectId/smtp-credentials',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const schema = z.object({
        label: z.string().min(2).max(64),
        expiresInDays: z.number().int().positive().max(365).optional(),
      });
      const parsed = schema.parse(req.body);
      const data = await createSmtpCredential({
        userId: req.authUser!.id,
        userEmail: req.authUser!.email,
        projectId: req.params.projectId,
        label: parsed.label,
        expiresInDays: parsed.expiresInDays,
      });
      res.status(201).json({ success: true, data });
    })
  );

  app.delete(
    '/api/console/projects/:projectId/smtp-credentials/:credId',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      await revokeSmtpCredential(req.authUser!.id, req.authUser!.email, req.params.projectId, req.params.credId);
      res.json({ success: true, data: { revoked: true } });
    })
  );

  // Domains (Console)
  app.get(
    '/api/console/projects/:projectId/domains',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const domains = await listProjectDomains(req.authUser!.id, req.params.projectId);
      res.json({ success: true, data: domains });
    })
  );

  app.post(
    '/api/console/projects/:projectId/domains',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const { domainName } = z.object({ domainName: z.string().min(3).max(253) }).parse(req.body);
      const domain = await addProjectDomain({
        userId: req.authUser!.id,
        userEmail: req.authUser!.email,
        projectId: req.params.projectId,
        domainName,
      });
      res.status(201).json({ success: true, data: domain });
    })
  );

  app.post(
    '/api/console/projects/:projectId/domains/:domainId/verify',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const allowTestDomainSimulation = Boolean(req.body?.simulateTestDomain);
      const result = await verifyProjectDomain({
        userId: req.authUser!.id,
        userEmail: req.authUser!.email,
        projectId: req.params.projectId,
        domainId: req.params.domainId,
        allowTestDomainSimulation,
      });
      res.json({ success: true, data: result });
    })
  );

  // Templates (Console)
  app.get(
    '/api/console/projects/:projectId/templates',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const rows = await listTemplates(req.authUser!.id, req.params.projectId);
      res.json({ success: true, data: rows });
    })
  );

  app.post(
    '/api/console/projects/:projectId/templates',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const schema = z.object({
        name: z.string().min(2).max(80),
        slug: z.string().optional(),
        subject: z.string().min(1).max(500),
        htmlBody: z.string().min(1),
        textBody: z.string().optional(),
      });
      const parsed = schema.parse(req.body);
      const row = await createTemplate({
        userId: req.authUser!.id,
        userEmail: req.authUser!.email,
        projectId: req.params.projectId,
        ...parsed,
      });
      res.status(201).json({ success: true, data: row });
    })
  );

  app.patch(
    '/api/console/projects/:projectId/templates/:templateId',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const schema = z.object({
        name: z.string().min(2).max(80).optional(),
        subject: z.string().min(1).max(500).optional(),
        htmlBody: z.string().min(1).optional(),
        textBody: z.string().nullable().optional(),
      });
      const parsed = schema.parse(req.body);
      const row = await updateTemplate({
        userId: req.authUser!.id,
        userEmail: req.authUser!.email,
        projectId: req.params.projectId,
        templateId: req.params.templateId,
        ...parsed,
      });
      res.json({ success: true, data: row });
    })
  );

  app.delete(
    '/api/console/projects/:projectId/templates/:templateId',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      await deleteTemplate(req.authUser!.id, req.authUser!.email, req.params.projectId, req.params.templateId);
      res.json({ success: true, data: { deleted: true } });
    })
  );

  // Webhooks (Console)
  app.get(
    '/api/console/projects/:projectId/webhooks',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const rows = await listWebhooks(req.authUser!.id, req.params.projectId);
      res.json({ success: true, data: rows });
    })
  );

  app.post(
    '/api/console/projects/:projectId/webhooks',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const schema = z.object({
        url: z.string().url(),
        description: z.string().max(160).optional(),
        events: z.array(z.string()).optional(),
      });
      const parsed = schema.parse(req.body);
      const row = await createWebhook({
        userId: req.authUser!.id,
        userEmail: req.authUser!.email,
        projectId: req.params.projectId,
        ...parsed,
      });
      res.status(201).json({ success: true, data: row });
    })
  );

  app.post(
    '/api/console/projects/:projectId/webhooks/:webhookId/rotate',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const row = await rotateWebhookSecret(
        req.authUser!.id,
        req.authUser!.email,
        req.params.projectId,
        req.params.webhookId
      );
      res.json({ success: true, data: row });
    })
  );

  app.delete(
    '/api/console/projects/:projectId/webhooks/:webhookId',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      await deleteWebhook(req.authUser!.id, req.authUser!.email, req.params.projectId, req.params.webhookId);
      res.json({ success: true, data: { deleted: true } });
    })
  );

  // Suppressions & Sandbox Sink (Console)
  app.get(
    '/api/console/projects/:projectId/suppressions',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const rows = await listSuppressions(req.authUser!.id, req.params.projectId);
      res.json({ success: true, data: rows });
    })
  );

  app.post(
    '/api/console/projects/:projectId/suppressions',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const schema = z.object({
        email: z.string().email(),
        reason: z.enum(['BOUNCE_HARD', 'COMPLAINT', 'MANUAL', 'ABUSE']).default('MANUAL'),
      });
      const parsed = schema.parse(req.body);
      const row = await addSuppression({
        userId: req.authUser!.id,
        userEmail: req.authUser!.email,
        projectId: req.params.projectId,
        email: parsed.email,
        reason: parsed.reason,
        source: 'console',
      });
      res.status(201).json({ success: true, data: row });
    })
  );

  app.delete(
    '/api/console/projects/:projectId/suppressions/:suppressionId',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      await removeSuppression(
        req.authUser!.id,
        req.authUser!.email,
        req.params.projectId,
        req.params.suppressionId
      );
      res.json({ success: true, data: { removed: true } });
    })
  );

  app.get(
    '/api/console/projects/:projectId/sandbox',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      await getProjectUsageSummary(req.authUser!.id, req.params.projectId);
      const msgs = await listSandboxMessages(req.params.projectId);
      res.json({ success: true, data: msgs });
    })
  );

  app.post(
    '/api/console/projects/:projectId/emails/:emailId/simulate-event',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const { event, reason } = z
        .object({
          event: z.enum(['delivered', 'bounced', 'complained', 'deferred']),
          reason: z.string().optional(),
        })
        .parse(req.body);
      await getProjectEmailDetail({
        userId: req.authUser!.id,
        projectId: req.params.projectId,
        emailId: req.params.emailId,
      });
      await recordProviderLifecycleCallback({
        emailId: req.params.emailId,
        event,
        reason,
      });
      res.json({ success: true, data: { recorded: true } });
    })
  );

  // --- Public Versioned Developer REST API (/v1/*) ---
  app.post(
    '/v1/emails/send',
    requireApiKeyAuth,
    v1Limiter,
    asyncHandler(async (req, res) => {
      if (!req.apiKeyPrincipal!.scopes.includes('emails:send')) {
        return sendError(res, 403, 'INSUFFICIENT_API_KEY_SCOPE', 'API key lacks emails:send scope.', req.requestId);
      }
      const schema = z.object({
        from: z.string().min(3),
        to: z.array(z.string().min(3)).min(1).max(50),
        subject: z.string().max(500).optional(),
        html: z.string().optional(),
        text: z.string().optional(),
        template_id: z.string().optional(),
        variables: z.record(z.string(), z.unknown()).optional(),
      });
      const parsed = schema.parse(req.body);
      const result = await submitEmailFromPipeline({
        projectId: req.apiKeyPrincipal!.projectId,
        channel: 'REST',
        from: parsed.from,
        to: parsed.to,
        subject: parsed.subject,
        html: parsed.html,
        text: parsed.text,
        templateSlugOrId: parsed.template_id,
        variables: parsed.variables,
        idempotencyKey: req.header('Idempotency-Key') || undefined,
        requestId: req.requestId,
      });
      res.status(202).json({
        success: true,
        data: {
          email_id: result.emailId,
          status: result.status,
          ...(result.deduplicated ? { deduplicated: true } : {}),
        },
      });
    })
  );

  app.get(
    '/v1/emails',
    requireApiKeyAuth,
    v1Limiter,
    asyncHandler(async (req, res) => {
      const data = await listProjectEmails({
        projectId: req.apiKeyPrincipal!.projectId,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        limit: req.query.limit ? Number(req.query.limit) : 25,
        offset: req.query.offset ? Number(req.query.offset) : 0,
      });
      res.json({ success: true, data });
    })
  );

  app.get(
    '/v1/emails/:id',
    requireApiKeyAuth,
    v1Limiter,
    asyncHandler(async (req, res) => {
      const data = await getProjectEmailDetail({
        projectId: req.apiKeyPrincipal!.projectId,
        emailId: req.params.id,
      });
      res.json({ success: true, data });
    })
  );

  app.post(
    '/v1/emails/:id/retry',
    requireApiKeyAuth,
    v1Limiter,
    asyncHandler(async (req, res) => {
      const data = await retryProjectEmail({
        projectId: req.apiKeyPrincipal!.projectId,
        emailId: req.params.id,
      });
      res.json({ success: true, data });
    })
  );

  app.get(
    '/v1/usage',
    requireApiKeyAuth,
    v1Limiter,
    asyncHandler(async (req, res) => {
      const data = await getProjectUsageByProjectId(
        req.apiKeyPrincipal!.projectId,
        req.apiKeyPrincipal!.dailyQuotaLimit,
        req.apiKeyPrincipal!.monthlyQuotaLimit
      );
      res.json({ success: true, data });
    })
  );

  app.get(
    '/v1/domains',
    requireApiKeyAuth,
    v1Limiter,
    asyncHandler(async (req, res) => {
      const db = await getDb();
      const rows = await db.query(
        `SELECT id, domain_name, status, spf_valid, dkim_valid, dmarc_valid, verified_at, created_at
         FROM domains WHERE project_id = $1 ORDER BY created_at DESC`,
        [req.apiKeyPrincipal!.projectId]
      );
      res.json({ success: true, data: rows.rows });
    })
  );

  // --- Owner & Admin Console Routes ---
  app.get(
    '/api/admin/overview',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      assertPlatformAdmin(req.authUser!.globalRole);
      const data = await getAdminOverview();
      res.json({ success: true, data });
    })
  );

  app.get(
    '/api/admin/users',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      assertPlatformAdmin(req.authUser!.globalRole);
      const data = await listAdminUsers({
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        verified: typeof req.query.verified === 'string' ? req.query.verified : undefined,
      });
      res.json({ success: true, data });
    })
  );

  app.patch(
    '/api/admin/users/:userId',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const schema = z.object({
        status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
        globalRole: z.enum(['OWNER', 'ADMIN', 'DEVELOPER', 'USER']).optional(),
      });
      const parsed = schema.parse(req.body);
      await moderateUser({
        actorId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        actorRole: req.authUser!.globalRole,
        targetUserId: req.params.userId,
        status: parsed.status,
        globalRole: parsed.globalRole,
      });
      res.json({ success: true, data: { updated: true } });
    })
  );

  app.get(
    '/api/admin/projects',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      assertPlatformAdmin(req.authUser!.globalRole);
      const data = await listAdminProjects();
      res.json({ success: true, data });
    })
  );

  app.patch(
    '/api/admin/projects/:projectId',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const schema = z.object({
        dailyQuotaLimit: z.number().int().min(1).max(1_000_000),
        monthlyQuotaLimit: z.number().int().min(1).max(30_000_000),
        suspended: z.boolean().optional(),
      });
      const parsed = schema.parse(req.body);
      await updateProjectQuotaPolicy({
        actorId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        actorRole: req.authUser!.globalRole,
        projectId: req.params.projectId,
        ...parsed,
      });
      res.json({ success: true, data: { updated: true } });
    })
  );

  app.post(
    '/api/admin/domains/:domainId/suspend',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      assertPlatformAdmin(req.authUser!.globalRole);
      const { suspend } = z.object({ suspend: z.boolean() }).parse(req.body);
      const data = await suspendOrRestoreDomain({
        actorId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        domainId: req.params.domainId,
        suspend,
      });
      res.json({ success: true, data });
    })
  );

  app.post(
    '/api/admin/providers',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const schema = z.object({
        name: z.string().min(2).max(80),
        providerType: z.enum(['local_sink', 'smtp_relay', 'http_api', 'gmail_pool']),
        isActive: z.boolean(),
        configPublic: z.record(z.string(), z.unknown()),
        secretCredentials: z.record(z.string(), z.string()).optional(),
      });
      const parsed = schema.parse(req.body);
      await upsertProviderAccount({
        actorId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        actorRole: req.authUser!.globalRole,
        ...parsed,
      });
      res.json({ success: true, data: { saved: true } });
    })
  );

  // --- Multi-Account Gmail SMTP Pool Routes (Admin / Owner) ---
  app.get(
    '/api/admin/gmail-accounts',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      assertPlatformAdmin(req.authUser!.globalRole);
      const data = await listGmailAccounts();
      res.json({ success: true, data });
    })
  );

  app.post(
    '/api/admin/gmail-accounts',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const schema = z.object({
        emailAddress: z.string().email(),
        appPassword: z.string().min(8).max(64),
        senderName: z.string().max(100).optional(),
        accountLabel: z.string().max(100).optional(),
        dailyLimit: z.number().int().min(1).max(2000).optional(),
      });
      const parsed = schema.parse(req.body);
      const data = await createGmailAccount({
        actorId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        actorRole: req.authUser!.globalRole,
        ...parsed,
      });
      res.status(201).json({ success: true, data });
    })
  );

  app.patch(
    '/api/admin/gmail-accounts/:id',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const schema = z.object({
        senderName: z.string().max(100).optional(),
        accountLabel: z.string().max(100).nullable().optional(),
        enabled: z.boolean().optional(),
        dailyLimit: z.number().int().min(1).max(2000).optional(),
        appPassword: z.string().max(64).optional(),
      });
      const parsed = schema.parse(req.body);
      const data = await updateGmailAccount({
        actorId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        actorRole: req.authUser!.globalRole,
        accountId: req.params.id,
        ...parsed,
      });
      res.json({ success: true, data });
    })
  );

  app.delete(
    '/api/admin/gmail-accounts/:id',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      await deleteGmailAccount({
        actorId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        actorRole: req.authUser!.globalRole,
        accountId: req.params.id,
      });
      res.json({ success: true, data: { deleted: true } });
    })
  );

  app.post(
    '/api/admin/gmail-accounts/:id/test',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const schema = z.object({ sendTestTo: z.string().email().optional() });
      const parsed = schema.parse(req.body || {});
      const data = await testGmailAccountConnection({
        actorId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        actorRole: req.authUser!.globalRole,
        accountId: req.params.id,
        sendTestTo: parsed.sendTestTo,
      });
      res.json({ success: true, data });
    })
  );

  app.post(
    '/api/admin/manual-emails/send',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const schema = z.object({
        mode: z.enum(['single', 'selected', 'all_eligible']),
        customEmail: z.string().email().optional(),
        userIds: z.array(z.string()).optional(),
        gmailAccountId: z.string().optional(),
        senderNameOverride: z.string().max(100).optional(),
        subject: z.string().min(1).max(300),
        bodyHtml: z.string().optional(),
        bodyText: z.string().optional(),
      });
      const parsed = schema.parse(req.body);
      if (!parsed.bodyHtml?.trim() && !parsed.bodyText?.trim()) {
        return sendError(res, 422, 'MISSING_BODY', 'Provide message content before sending.', req.requestId);
      }
      const data = await sendAdminManualEmail({
        actorId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        actorRole: req.authUser!.globalRole,
        requestId: req.requestId,
        ...parsed,
      });
      res.status(202).json({ success: true, data });
    })
  );

  app.get(
    '/api/admin/dlq',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const data = await listDeadLetterJobs(req.authUser!.globalRole);
      res.json({ success: true, data });
    })
  );

  app.post(
    '/api/admin/dlq/:jobId/replay',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      await replayDeadLetterJob({
        actorId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        actorRole: req.authUser!.globalRole,
        jobId: req.params.jobId,
      });
      res.json({ success: true, data: { replayed: true } });
    })
  );

  app.get(
    '/api/admin/audit-logs',
    requireSessionAuth,
    asyncHandler(async (req, res) => {
      const data = await listAuditLogs(req.authUser!.globalRole);
      res.json({ success: true, data });
    })
  );

  // --- Centralized Error Handler ---
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const requestId = (req as RequestWithContext).requestId || 'req_err';
    if (err instanceof DomainError) {
      return sendError(res, err.statusCode, err.code, err.message, requestId);
    }
    if (err instanceof z.ZodError) {
      return sendError(
        res,
        422,
        'VALIDATION_ERROR',
        err.issues.map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`).join('; '),
        requestId
      );
    }
    console.error(`[api:${requestId}] Unhandled error:`, err instanceof Error ? err.message : err);
    return sendError(res, 500, 'INTERNAL_ERROR', 'An unexpected server error occurred.', requestId);
  });

  return app;
}
