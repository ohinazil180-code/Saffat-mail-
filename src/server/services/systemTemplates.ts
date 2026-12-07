import { env } from '../config/env.ts';
import { escapeHtml } from '../security/crypto.ts';

interface BrandedEmailShellParams {
  eyebrow: string;
  heading: string;
  bodyHtml: string;
  ctaLabel?: string;
  ctaUrl?: string;
  footerNote?: string;
}

function renderBrandedHtmlShell(params: BrandedEmailShellParams): string {
  const siteUrl = env.APP_ORIGIN || 'https://saffatmail.example';
  const ctaHtml =
    params.ctaLabel && params.ctaUrl
      ? `<div style="margin:24px 0 8px;">
           <a href="${escapeHtml(params.ctaUrl)}" style="display:inline-block;padding:12px 22px;background:#8B70FF;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;border-radius:8px;">
             ${escapeHtml(params.ctaLabel)}
           </a>
         </div>`
      : '';

  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px 12px;background:#080D1B;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#EEF2FF;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#10182B;border:1px solid #233154;border-radius:14px;overflow:hidden;">
    <tr>
      <td style="padding:20px 26px;background:#141F36;border-bottom:1px solid #233154;">
        <span style="font-size:16px;font-weight:700;letter-spacing:-0.01em;color:#ffffff;">SaffatMail</span>
        <span style="float:right;font-size:12px;font-weight:600;color:#47D7CE;">${escapeHtml(params.eyebrow)}</span>
      </td>
    </tr>
    <tr>
      <td style="padding:26px;">
        <h1 style="margin:0 0 14px;font-size:20px;line-height:1.35;color:#ffffff;">${escapeHtml(params.heading)}</h1>
        <div style="font-size:14px;line-height:1.6;color:#C8D3EE;">
          ${params.bodyHtml}
        </div>
        ${ctaHtml}
      </td>
    </tr>
    <tr>
      <td style="padding:16px 26px;background:#0D1426;border-top:1px solid #233154;font-size:12px;line-height:1.5;color:#9AA8C7;">
        ${escapeHtml(params.footerNote || 'Sent securely via SaffatMail Transactional Email Platform.')}
        <br>
        <a href="${escapeHtml(siteUrl)}" style="color:#47D7CE;text-decoration:none;">${escapeHtml(siteUrl)}</a>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export const SystemTemplates = {
  registrationOtp(params: { name: string; otp: string; expiresMinutes?: number }) {
    const mins = params.expiresMinutes ?? 5;
    const html = renderBrandedHtmlShell({
      eyebrow: 'Verification OTP',
      heading: 'Verify your SaffatMail account',
      bodyHtml: `<p style="margin:0 0 12px;">Hello ${escapeHtml(params.name)},</p>
        <p style="margin:0 0 16px;">Enter the 6-digit verification code below to activate your account. This code expires in <strong>${mins} minutes</strong>.</p>
        <div style="margin:18px 0;padding:14px 18px;background:#080D1B;border:1px solid #2D3E6B;border-radius:10px;text-align:center;font-family:'Courier New',monospace;font-size:28px;font-weight:700;letter-spacing:8px;color:#47D7CE;">
          ${escapeHtml(params.otp)}
        </div>
        <p style="margin:0;font-size:12px;color:#9AA8C7;">If you did not request this account, you can safely ignore this message.</p>`,
    });
    const text = `Hello ${params.name},\n\nYour SaffatMail verification OTP is: ${params.otp}\nThis code expires in ${mins} minutes.\n\nIf you did not create an account, ignore this email.`;
    return {
      subject: `${params.otp} is your SaffatMail verification code`,
      html,
      text,
    };
  },

  welcomeEmail(params: { name: string }) {
    const html = renderBrandedHtmlShell({
      eyebrow: 'Welcome',
      heading: 'Your SaffatMail workspace is ready',
      bodyHtml: `<p style="margin:0 0 12px;">Hello ${escapeHtml(params.name)},</p>
        <p style="margin:0 0 12px;">Your email address has been verified and your personal workspace and default project are active.</p>
        <p style="margin:0;">Sign in to configure sender domains, generate project-scoped API keys or SMTP credentials, and monitor live delivery events.</p>`,
      ctaLabel: 'Open SaffatMail Console',
      ctaUrl: `${env.APP_ORIGIN}/console`,
    });
    const text = `Hello ${params.name},\n\nYour SaffatMail account is verified and ready. Open the console at ${env.APP_ORIGIN}/console`;
    return {
      subject: 'Welcome to SaffatMail',
      html,
      text,
    };
  },

  passwordReset(params: { name: string; resetToken: string }) {
    const html = renderBrandedHtmlShell({
      eyebrow: 'Password Reset',
      heading: 'Reset your SaffatMail password',
      bodyHtml: `<p style="margin:0 0 12px;">Hello ${escapeHtml(params.name)},</p>
        <p style="margin:0 0 12px;">Use the reset token below within 1 hour to set a new password. Confirming a reset revokes all active sessions.</p>
        <div style="margin:14px 0;padding:12px 14px;background:#080D1B;border:1px solid #2D3E6B;border-radius:8px;font-family:'Courier New',monospace;font-size:13px;word-break:break-all;color:#47D7CE;">
          ${escapeHtml(params.resetToken)}
        </div>`,
      ctaLabel: 'Reset Password',
      ctaUrl: `${env.APP_ORIGIN}/auth`,
    });
    const text = `Hello ${params.name},\n\nUse this password reset token within 1 hour: ${params.resetToken}`;
    return {
      subject: 'Reset your SaffatMail password',
      html,
      text,
    };
  },

  manualAdminEmail(params: {
    subject: string;
    bodyHtml: string;
    bodyText?: string;
    recipientName?: string;
    eyebrow?: string;
  }) {
    const greeting = params.recipientName
      ? `<p style="margin:0 0 12px;">Hello ${escapeHtml(params.recipientName)},</p>`
      : '';
    const html = renderBrandedHtmlShell({
      eyebrow: params.eyebrow || 'Platform Message',
      heading: params.subject,
      bodyHtml: `${greeting}<div>${params.bodyHtml}</div>`,
      footerNote: 'Sent by SaffatMail Platform Administration.',
    });
    const text = params.bodyText || params.bodyHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    return {
      subject: params.subject,
      html,
      text,
    };
  },

  importantAnnouncement(params: { title: string; summary: string; actionUrl?: string }) {
    const html = renderBrandedHtmlShell({
      eyebrow: 'Announcement',
      heading: params.title,
      bodyHtml: `<p style="margin:0;">${escapeHtml(params.summary)}</p>`,
      ctaLabel: params.actionUrl ? 'View Details' : undefined,
      ctaUrl: params.actionUrl,
    });
    const text = `${params.title}\n\n${params.summary}${params.actionUrl ? `\n\n${params.actionUrl}` : ''}`;
    return { subject: params.title, html, text };
  },

  accountSecurityNotification(params: { name: string; eventSummary: string }) {
    const html = renderBrandedHtmlShell({
      eyebrow: 'Security Alert',
      heading: 'Account Security Notification',
      bodyHtml: `<p style="margin:0 0 12px;">Hello ${escapeHtml(params.name)},</p>
        <p style="margin:0;">${escapeHtml(params.eventSummary)}</p>`,
      ctaLabel: 'Review Security Settings',
      ctaUrl: `${env.APP_ORIGIN}/console/security`,
    });
    const text = `Hello ${params.name},\n\n${params.eventSummary}`;
    return { subject: 'SaffatMail Security Notification', html, text };
  },
};
