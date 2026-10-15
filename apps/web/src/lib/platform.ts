/** Display names for platform enums ("TIKTOK" → "TikTok"); never show the raw enum. */
const LABELS: Record<string, string> = { TIKTOK: 'TikTok', INSTAGRAM: 'Instagram', FACEBOOK: 'Facebook', YOUTUBE: 'YouTube', LINKEDIN: 'LinkedIn', X: 'X', TWITTER: 'X' };

export function platformLabel(platform?: string | null): string {
  if (!platform) return '';
  return LABELS[platform.toUpperCase()] ?? platform.charAt(0) + platform.slice(1).toLowerCase();
}
