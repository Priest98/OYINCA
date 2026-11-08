import { getAppUrl } from '../common/app-url.util';

export type EmailTemplate = { subject: string; html: string; text: string };

const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function shell(preview: string, heading: string, copy: string, action: string, url: string, note: string, extraHtml = ''): string {
  const safeUrl = escapeHtml(url);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(preview)}</title></head><body style="margin:0;background:#f4f1ea;color:#102a3b;font-family:Arial,'Helvetica Neue',sans-serif"><div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(preview)}</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f1ea;padding:32px 16px"><tr><td align="center"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#fffdf8;border:1px solid #ddd7cc;border-radius:24px;overflow:hidden"><tr><td style="height:6px;background:#102a3b"></td></tr><tr><td style="padding:44px 44px 24px"><p style="margin:0;color:#102a3b;font-family:Georgia,serif;font-size:28px;letter-spacing:-.5px">Oyinca</p><p style="margin:8px 0 0;color:#a37b4f;font-size:11px;letter-spacing:3px;text-transform:uppercase">Your social media, handled</p></td></tr><tr><td style="padding:8px 44px 36px"><h1 style="margin:0 0 18px;font-family:Georgia,serif;font-size:34px;font-weight:400;line-height:1.15;color:#102a3b">${escapeHtml(heading)}</h1><p style="margin:0 0 28px;color:#526773;font-size:16px;line-height:1.65">${escapeHtml(copy)}</p>${extraHtml}<a href="${safeUrl}" style="display:inline-block;box-sizing:border-box;background:#102a3b;color:#fff;text-decoration:none;border-radius:999px;padding:15px 26px;font-size:15px;font-weight:700">${escapeHtml(action)} &nbsp;→</a><p style="margin:30px 0 8px;color:#71818a;font-size:12px;line-height:1.6">If the button does not work, copy this address into your browser:</p><p style="margin:0;overflow-wrap:anywhere;color:#355f7a;font-size:12px;line-height:1.6"><a href="${safeUrl}" style="color:#355f7a">${safeUrl}</a></p><p style="margin:28px 0 0;padding-top:22px;border-top:1px solid #e7e1d7;color:#71818a;font-size:12px;line-height:1.6">${escapeHtml(note)}</p></td></tr><tr><td style="padding:22px 44px;background:#102a3b;color:#cbd4d8;font-size:11px;line-height:1.6">Powered by Turaab Technology<br>© ${new Date().getFullYear()} Oyinca</td></tr></table></td></tr></table></body></html>`;
}

export function verificationEmail(name: string, url: string): EmailTemplate {
  const greeting = name ? `Hi ${name}. ` : '';
  return { subject: 'Verify your email — Oyinca', html: shell('Verify your Oyinca email', 'Verify your email', `${greeting}Confirm your email address to finish setting up your Oyinca account.`, 'Verify email', url, 'This link expires in 24 hours. If you did not create an Oyinca account, you can ignore this email.'), text: `Oyinca\n\nVerify your email\n\n${greeting}Confirm your email address to finish setting up your Oyinca account.\n\nVerify email: ${url}\n\nThis link expires in 24 hours. If you did not create an Oyinca account, you can ignore this email.\n\nPowered by Turaab Technology` };
}

export function passwordResetEmail(url: string): EmailTemplate {
  return { subject: 'Reset your Oyinca password', html: shell('Reset your Oyinca password', 'Reset your password', 'We received a request to reset your password.', 'Reset password', url, "This link expires in one hour. If you did not request this, you can ignore this email."), text: `Oyinca\n\nReset your password\n\nWe received a request to reset your password.\n\nReset password: ${url}\n\nThis link expires in one hour. If you did not request this, you can ignore this email.\n\nPowered by Turaab Technology` };
}

/** Sent instead of a verification email when someone signs up with an address that already has an account. */
export function accountExistsEmail(signInUrl: string, resetUrl: string): EmailTemplate {
  return {
    subject: 'You already have an Oyinca account',
    html: shell('You already have an Oyinca account', 'You already have an account', 'Someone just tried to sign up to Oyinca with this email address. You already have an account, so sign in instead. If you have forgotten your password, you can reset it from the sign-in page.', 'Sign in', signInUrl, `If this wasn't you, you can ignore this email; your account has not changed. Forgot your password? ${resetUrl}`),
    text: `Oyinca\n\nYou already have an account\n\nSomeone just tried to sign up to Oyinca with this email address. You already have an account, so sign in instead.\n\nSign in: ${signInUrl}\nReset your password: ${resetUrl}\n\nIf this wasn't you, you can ignore this email; your account has not changed.\n\nPowered by Turaab Technology`,
  };
}

export function welcomeEmail(): EmailTemplate {
  const url = `${getAppUrl()}/dashboard`;
  return { subject: 'Welcome to Oyinca', html: shell('Welcome to Oyinca', 'Your social media, handled.', 'Your account is ready. Oyinca can now help you plan, create, schedule and grow.', 'Open Oyinca', url, 'You are receiving this transactional message because your Oyinca account was verified.'), text: `Oyinca\n\nYour social media, handled.\n\nYour account is ready.\n\nOpen Oyinca: ${url}\n\nPowered by Turaab Technology` };
}

/**
 * Sent once when an early access application is accepted. States what the
 * member gets and the three things they agree to, as published on the
 * early access page, and links to sign-up. Pro is applied automatically when
 * they register with the email they applied with.
 */
export const EARLY_ACCESS_ASKS = [
  'Connect your TikTok. You approve every post.',
  'Publish through Oyinca for at least 30 days.',
  'Give honest feedback: a short WhatsApp check-in or call every two weeks.',
] as const;

export function earlyAccessAcceptedEmail(fullName: string): EmailTemplate {
  const first = (fullName || '').trim().split(/\s+/)[0] || 'there';
  const url = `${getAppUrl()}/register`;
  const copy = `Hi ${first}, your application for Oyinca early access is accepted. You get Oyinca Pro free for two months, with no card needed. Create your account with the same email address you applied with, and the Pro access is applied for you.`;
  const list = EARLY_ACCESS_ASKS.map((a) => `<li style="margin:0 0 8px">${escapeHtml(a)}</li>`).join('');
  const extra = `<p style="margin:0 0 8px;color:#102a3b;font-size:15px;font-weight:700">What I ask in return</p><ol style="margin:0 0 28px;padding-left:20px;color:#526773;font-size:15px;line-height:1.6">${list}</ol>`;
  const text = [
    `Hi ${first},`,
    '',
    'Your application for Oyinca early access is accepted. You get Oyinca Pro free for two months, with no card needed.',
    'Create your account with the same email address you applied with, and the Pro access is applied for you.',
    '',
    'What I ask in return:',
    ...EARLY_ACCESS_ASKS.map((a, i) => `${i + 1}. ${a}`),
    '',
    `Create your account: ${url}`,
    '',
    'You received this because you applied for Oyinca early access.',
  ].join('\n');
  return {
    subject: 'You are in: your Oyinca early access place',
    html: shell('Your Oyinca early access place is confirmed', 'You’re in.', copy, 'Create your account', url, 'You received this because you applied for Oyinca early access. Use the same email address you applied with.', extra),
    text,
  };
}
