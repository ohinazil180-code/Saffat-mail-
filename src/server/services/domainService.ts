import dns from 'node:dns/promises';
import { env } from '../config/env.ts';
import { getDb, newId } from '../db/client.ts';
import { generateRandomToken } from '../security/crypto.ts';
import { recordAuditLog } from './auditService.ts';
import { assertProjectAccess, DomainError } from './tenantService.ts';

const DOMAIN_REGEX = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

export function normalizeDomain(input: string): string {
  const cleaned = input.trim().toLowerCase().replace(/\.+$/, '');
  if (!DOMAIN_REGEX.test(cleaned)) {
    throw new DomainError(422, 'INVALID_DOMAIN', 'Enter a valid domain name such as mail.example.com.');
  }
  return cleaned;
}

export function extractEmailAddress(raw: string): { displayName?: string; address: string; domain: string } {
  const trimmed = raw.trim();
  const bracketMatch = trimmed.match(/^(?:"?([^"]*)"?\s*)?<([^<>\s]+@[^<>\s]+)>$/);
  const address = (bracketMatch ? bracketMatch[2] : trimmed).trim().toLowerCase();
  const atIndex = address.lastIndexOf('@');
  if (atIndex <= 0 || atIndex === address.length - 1 || /\s/.test(address)) {
    throw new DomainError(422, 'INVALID_EMAIL_ADDRESS', `Invalid email address: ${raw}`);
  }
  const domain = address.slice(atIndex + 1);
  if (!DOMAIN_REGEX.test(domain)) {
    throw new DomainError(422, 'INVALID_EMAIL_DOMAIN', `Invalid sender or recipient domain: ${domain}`);
  }
  return {
    displayName: bracketMatch?.[1]?.trim() || undefined,
    address,
    domain,
  };
}

export async function listProjectDomains(userId: string, projectId: string) {
  await assertProjectAccess(userId, projectId);
  const db = await getDb();
  const domains = await db.query<{
    id: string;
    project_id: string;
    domain_name: string;
    verification_token: string;
    status: string;
    spf_valid: boolean;
    dkim_valid: boolean;
    dmarc_valid: boolean;
    verified_at: string | null;
    last_checked_at: string | null;
    created_at: string;
    updated_at: string;
  }>(
    `SELECT id, project_id, domain_name, verification_token, status, spf_valid, dkim_valid, dmarc_valid,
            verified_at, last_checked_at, created_at, updated_at
     FROM domains WHERE project_id = $1 ORDER BY created_at DESC`,
    [projectId]
  );

  const out = [];
  for (const d of domains.rows) {
    const records = await db.query(
      `SELECT id, purpose, record_type, host, value, verified FROM domain_dns_records WHERE domain_id = $1 ORDER BY purpose ASC`,
      [d.id]
    );
    out.push({ ...d, dns_records: records.rows });
  }
  return out;
}

export async function addProjectDomain(params: {
  userId: string;
  userEmail: string;
  projectId: string;
  domainName: string;
}) {
  await assertProjectAccess(params.userId, params.projectId, ['OWNER', 'ADMIN', 'DEVELOPER']);
  const domainName = normalizeDomain(params.domainName);
  const db = await getDb();

  const existing = await db.query(`SELECT id FROM domains WHERE project_id = $1 AND domain_name = $2`, [
    params.projectId,
    domainName,
  ]);
  if (existing.rows.length > 0) {
    throw new DomainError(409, 'DOMAIN_ALREADY_EXISTS', 'This domain is already configured for this project.');
  }

  const domainId = newId('dom');
  const verificationToken = `saffatmail-verify=${generateRandomToken(18)}`;

  const records = [
    {
      id: newId('dns'),
      purpose: 'OWNERSHIP',
      recordType: 'TXT',
      host: `_saffatmail.${domainName}`,
      value: verificationToken,
    },
    {
      id: newId('dns'),
      purpose: 'SPF',
      recordType: 'TXT',
      host: domainName,
      value: 'v=spf1 include:_spf.saffatmail.example ~all',
    },
    {
      id: newId('dns'),
      purpose: 'DKIM',
      recordType: 'CNAME',
      host: `sm1._domainkey.${domainName}`,
      value: `sm1.dkim.saffatmail.example`,
    },
    {
      id: newId('dns'),
      purpose: 'DMARC',
      recordType: 'TXT',
      host: `_dmarc.${domainName}`,
      value: `v=DMARC1; p=quarantine; rua=mailto:dmarc@${domainName}`,
    },
  ];

  await db.transaction(async (tx) => {
    await tx.query(
      `INSERT INTO domains (id, project_id, domain_name, verification_token, status)
       VALUES ($1, $2, $3, $4, 'PENDING')`,
      [domainId, params.projectId, domainName, verificationToken]
    );
    for (const r of records) {
      await tx.query(
        `INSERT INTO domain_dns_records (id, domain_id, purpose, record_type, host, value, verified)
         VALUES ($1, $2, $3, $4, $5, $6, false)`,
        [r.id, domainId, r.purpose, r.recordType, r.host, r.value]
      );
    }
  });

  await recordAuditLog({
    actorId: params.userId,
    actorEmail: params.userEmail,
    action: 'domain.created',
    targetType: 'domain',
    targetId: domainId,
    metadata: { projectId: params.projectId, domainName },
  });

  return {
    id: domainId,
    project_id: params.projectId,
    domain_name: domainName,
    verification_token: verificationToken,
    status: 'PENDING',
    spf_valid: false,
    dkim_valid: false,
    dmarc_valid: false,
    dns_records: records,
  };
}

export async function verifyProjectDomain(params: {
  userId: string;
  userEmail: string;
  projectId: string;
  domainId: string;
  allowTestDomainSimulation?: boolean;
}) {
  await assertProjectAccess(params.userId, params.projectId, ['OWNER', 'ADMIN', 'DEVELOPER']);
  const db = await getDb();

  const domRes = await db.query<{
    id: string;
    domain_name: string;
    verification_token: string;
    status: string;
  }>(`SELECT id, domain_name, verification_token, status FROM domains WHERE id = $1 AND project_id = $2`, [
    params.domainId,
    params.projectId,
  ]);
  if (domRes.rows.length === 0) {
    throw new DomainError(404, 'DOMAIN_NOT_FOUND', 'Domain not found.');
  }
  const dom = domRes.rows[0];
  if (dom.status === 'SUSPENDED') {
    throw new DomainError(403, 'DOMAIN_SUSPENDED', 'Suspended domains must be unsuspended by an administrator.');
  }

  let ownershipVerified = false;
  let spfValid = false;
  let dkimValid = false;
  let dmarcValid = false;
  let verificationMode = 'public_dns';

  const isReservedTestTld =
    dom.domain_name.endsWith('.example') ||
    dom.domain_name.endsWith('.example.com') ||
    dom.domain_name.endsWith('.example.org') ||
    dom.domain_name.endsWith('.example.net') ||
    dom.domain_name.endsWith('.test') ||
    dom.domain_name.endsWith('.local');

  if (env.ALLOW_TEST_DOMAIN_VERIFICATION && params.allowTestDomainSimulation && isReservedTestTld) {
    // Explicit sandbox verification strictly for RFC 2606 reserved test domains (.example/.test/.local)
    ownershipVerified = true;
    spfValid = true;
    dkimValid = true;
    dmarcValid = true;
    verificationMode = 'rfc2606_sandbox_override';
  } else {
    try {
      const txtRecords = await dns.resolveTxt(`_saffatmail.${dom.domain_name}`);
      const flattened = txtRecords.map((chunks) => chunks.join(''));
      ownershipVerified = flattened.some((v) => v.includes(dom.verification_token));
    } catch {
      ownershipVerified = false;
    }

    try {
      const rootTxt = await dns.resolveTxt(dom.domain_name);
      spfValid = rootTxt.some((chunks) => chunks.join('').toLowerCase().includes('v=spf1'));
    } catch {
      spfValid = false;
    }

    try {
      const cnames = await dns.resolveCname(`sm1._domainkey.${dom.domain_name}`);
      dkimValid = cnames.some((c) => c.toLowerCase().includes('dkim'));
    } catch {
      dkimValid = false;
    }

    try {
      const dmarcTxt = await dns.resolveTxt(`_dmarc.${dom.domain_name}`);
      dmarcValid = dmarcTxt.some((chunks) => chunks.join('').toLowerCase().includes('v=dmarc1'));
    } catch {
      dmarcValid = false;
    }
  }

  const nextStatus = ownershipVerified ? 'VERIFIED' : 'FAILED';

  await db.transaction(async (tx) => {
    await tx.query(
      `UPDATE domains
       SET status = $1, spf_valid = $2, dkim_valid = $3, dmarc_valid = $4,
           verified_at = CASE WHEN $1 = 'VERIFIED' THEN COALESCE(verified_at, NOW()) ELSE NULL END,
           last_checked_at = NOW(), updated_at = NOW()
       WHERE id = $5`,
      [nextStatus, spfValid, dkimValid, dmarcValid, dom.id]
    );
    await tx.query(`UPDATE domain_dns_records SET verified = $1 WHERE domain_id = $2 AND purpose = 'OWNERSHIP'`, [
      ownershipVerified,
      dom.id,
    ]);
    await tx.query(`UPDATE domain_dns_records SET verified = $1 WHERE domain_id = $2 AND purpose = 'SPF'`, [
      spfValid,
      dom.id,
    ]);
    await tx.query(`UPDATE domain_dns_records SET verified = $1 WHERE domain_id = $2 AND purpose = 'DKIM'`, [
      dkimValid,
      dom.id,
    ]);
    await tx.query(`UPDATE domain_dns_records SET verified = $1 WHERE domain_id = $2 AND purpose = 'DMARC'`, [
      dmarcValid,
      dom.id,
    ]);
  });

  await recordAuditLog({
    actorId: params.userId,
    actorEmail: params.userEmail,
    action: 'domain.verification_checked',
    targetType: 'domain',
    targetId: dom.id,
    metadata: { domainName: dom.domain_name, status: nextStatus, verificationMode },
  });

  return {
    id: dom.id,
    domain_name: dom.domain_name,
    status: nextStatus,
    spf_valid: spfValid,
    dkim_valid: dkimValid,
    dmarc_valid: dmarcValid,
    verification_mode: verificationMode,
  };
}

export async function suspendOrRestoreDomain(params: {
  actorId: string;
  actorEmail: string;
  domainId: string;
  suspend: boolean;
}) {
  const db = await getDb();
  const nextStatus = params.suspend ? 'SUSPENDED' : 'PENDING';
  const res = await db.query(
    `UPDATE domains SET status = $1, updated_at = NOW() WHERE id = $2 RETURNING id, domain_name, project_id`,
    [nextStatus, params.domainId]
  );
  if (res.rows.length === 0) {
    throw new DomainError(404, 'DOMAIN_NOT_FOUND', 'Domain not found.');
  }
  await recordAuditLog({
    actorId: params.actorId,
    actorEmail: params.actorEmail,
    action: params.suspend ? 'domain.suspended' : 'domain.restored',
    targetType: 'domain',
    targetId: params.domainId,
    metadata: { domainName: res.rows[0].domain_name },
  });
  return res.rows[0];
}

export async function assertVerifiedSenderDomain(projectId: string, fromRaw: string) {
  const parsed = extractEmailAddress(fromRaw);
  const db = await getDb();
  const res = await db.query<{ id: string; status: string }>(
    `SELECT id, status FROM domains WHERE project_id = $1 AND domain_name = $2`,
    [projectId, parsed.domain]
  );
  if (res.rows.length === 0) {
    throw new DomainError(
      403,
      'UNVERIFIED_SENDER_DOMAIN',
      `Sender domain '${parsed.domain}' is not registered on this project. Sender spoofing is prohibited.`
    );
  }
  if (res.rows[0].status === 'SUSPENDED') {
    throw new DomainError(403, 'SENDER_DOMAIN_SUSPENDED', `Sender domain '${parsed.domain}' is suspended.`);
  }
  if (res.rows[0].status !== 'VERIFIED') {
    throw new DomainError(
      403,
      'UNVERIFIED_SENDER_DOMAIN',
      `Sender domain '${parsed.domain}' must pass DNS verification before sending mail.`
    );
  }
  return parsed;
}
