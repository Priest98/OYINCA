/**
 * The weekly summary email. Pure pieces (tests/weekly-digest.test.cjs):
 * the signed unsubscribe link and the email itself. Recipients and the data
 * behind each section are chosen by WeeklyDigestService, one brand at a time.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { roleCan } from '../auth/permissions';

const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const clip = (t: string, n: number) => { const x = (t || '').replace(/\s+/g, ' ').trim(); return x.length > n ? `${x.slice(0, n - 1)}…` : x; };

/** Only people who may act on a brand's posts get its summary. */
export const canReceiveDigest = (role: string | null | undefined) => roleCan(role, 'publish');

const sign = (userId: string, secret: string) => createHmac('sha256', secret).update(`weekly-digest-unsubscribe:${userId}`).digest('base64url');

export function unsubscribeToken(userId: string, secret: string): string {
  return sign(userId, secret);
}

export function verifyUnsubscribe(userId: string, token: string, secret: string): boolean {
  if (!userId || !token || !secret) return false;
  const a = Buffer.from(sign(userId, secret));
  const b = Buffer.from(String(token));
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface BrandWeek {
  name: string;
  published: number;
  top: { caption: string; views: number } | null;
  waiting: number;
  failed: number;
  scheduled: number;
  /** One thing Oyinca learned recently, already phrased for the reader. */
  learned?: string | null;
  /** Posting streak in days; only mentioned when it is at least 3. */
  streak?: number;
}

export const hasActivity = (b: BrandWeek) => b.published + b.waiting + b.failed + b.scheduled > 0;

export function buildDigestEmail(input: { name: string | null; brands: BrandWeek[]; dashboardUrl: string; unsubscribeUrl: string }): { subject: string; html: string; text: string } {
  const brands = input.brands.filter(hasActivity).slice(0, 10);
  const hello = input.name ? `Hi ${clip(input.name.split(' ')[0], 30)},` : 'Hi,';
  const lines = (b: BrandWeek) => [
    b.published ? `${b.published} post${b.published === 1 ? '' : 's'} published` : 'Nothing published',
    b.top ? `Best: “${clip(b.top.caption || 'Untitled', 70)}” with ${b.top.views.toLocaleString('en-US')} views` : '',
    b.waiting ? `${b.waiting} waiting for your approval` : '',
    b.failed ? `${b.failed} did not publish, worth a look` : '',
    b.scheduled ? `${b.scheduled} scheduled for the next 7 days` : '',
    b.streak && b.streak >= 3 ? `${b.streak}-day posting streak` : '',
    b.learned ? `Oyinca learned: ${clip(b.learned, 140)}` : '',
  ].filter(Boolean);
  const subject = brands.length === 1 ? `Your week on Oyinca: ${clip(brands[0].name, 40)}` : 'Your week on Oyinca';
  const text = [hello, '', 'Here is how the last 7 days went.', '', ...brands.flatMap((b) => [b.name, ...lines(b).map((l) => `- ${l}`), '']), `Open Oyinca: ${input.dashboardUrl}`, '', `Don't want this email? Unsubscribe: ${input.unsubscribeUrl}`].join('\n');
  const sections = brands.map((b) => `<h2 style="margin:24px 0 8px;font-family:Georgia,serif;font-size:20px;font-weight:400;color:#102a3b">${esc(b.name)}</h2><ul style="margin:0;padding-left:20px;color:#526773;font-size:15px;line-height:1.7">${lines(b).map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`).join('');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head><body style="margin:0;background:#f4f1ea;font-family:Arial,'Helvetica Neue',sans-serif"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px"><tr><td align="center"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#fffdf8;border:1px solid #ddd7cc;border-radius:24px"><tr><td style="padding:36px 40px"><p style="margin:0 0 20px;font-family:Georgia,serif;font-size:26px;color:#102a3b">Oyinca</p><p style="margin:0;color:#102a3b;font-size:16px;line-height:1.6">${esc(hello)}<br>Here is how the last 7 days went.</p>${sections}<p style="margin:28px 0 0"><a href="${esc(input.dashboardUrl)}" style="display:inline-block;background:#102a3b;color:#fff;text-decoration:none;border-radius:999px;padding:14px 24px;font-size:15px;font-weight:700">Open Oyinca</a></p><p style="margin:28px 0 0;padding-top:20px;border-top:1px solid #e7e1d7;color:#71818a;font-size:12px;line-height:1.6">You get this because you manage this workspace. <a href="${esc(input.unsubscribeUrl)}" style="color:#355f7a">Unsubscribe</a> any time.</p></td></tr></table></td></tr></table></body></html>`;
  return { subject, html, text };
}
