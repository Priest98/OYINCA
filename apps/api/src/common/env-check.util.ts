/**
 * Which configuration this deployment is missing, by name only (values are
 * never read out). Used at boot (one structured warning) and by the daily
 * health check, so a missing secret shows up before a user hits the feature.
 */
type Env = Record<string, string | undefined>;

const has = (env: Env, name: string) => {
  const v = env[name]?.trim();
  return !!v && v !== 'placeholder';
};

export interface ConfigReport {
  /** The app cannot work safely without these. */
  missingCritical: string[];
  /** A feature is off until these are set. */
  missingFeatures: string[];
}

export function checkConfiguration(env: Env = process.env): ConfigReport {
  const missingCritical = ['DATABASE_URL', 'JWT_SECRET', 'ENCRYPTION_SECRET', 'CRON_SECRET'].filter((n) => !has(env, n));
  const missingFeatures: string[] = [];
  const need = (label: string, names: string[]) => { const m = names.filter((n) => !has(env, n)); if (m.length) missingFeatures.push(`${label}: ${m.join(', ')}`); };
  need('TikTok', ['TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET']);
  need('Media storage', ['BLOB_READ_WRITE_TOKEN']);
  need('Background processing', ['QSTASH_TOKEN']);
  const ai = has(env, 'GEMINI_API_KEY') || has(env, 'GROQ_API_KEYS') || Object.keys(env).some((n) => /^GROQ_API_KEY(?:_\d+)?$/.test(n) && has(env, n));
  if (!ai) missingFeatures.push('AI: GEMINI_API_KEY or GROQ_API_KEY');
  if (!has(env, 'RESEND_API_KEY') && !(has(env, 'SMTP_USER') && has(env, 'SMTP_PASS'))) missingFeatures.push('Email: RESEND_API_KEY or SMTP_USER/SMTP_PASS');
  return { missingCritical, missingFeatures };
}
