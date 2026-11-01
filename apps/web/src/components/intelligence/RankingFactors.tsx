import React from 'react';
import { ExternalLink } from 'lucide-react';

/**
 * What TikTok says it ranks on, beyond posting time, and which of those
 * Oyinca can measure. TikTok's API gives views, likes, comments, shares,
 * length, caption and posting time; it does not give watch time, completion,
 * rewatches or saves, so those are marked as not measured rather than guessed.
 */
const FACTORS: { title: string; body: string; measured: 'yes' | 'partly' | 'no' }[] = [
  { title: 'Watch time and finishing the video', body: 'The strongest signal. Finishing a longer video counts more than finishing a short one. Hook people in the first 3 seconds.', measured: 'no' },
  { title: 'Rewatches', body: 'People watching again tells TikTok the video is worth showing to more people.', measured: 'no' },
  { title: 'Shares, comments, follows and saves', body: 'Shares and comments weigh more than likes. A follow from a video is a strong vote.', measured: 'partly' },
  { title: 'Captions, on-screen text, sounds and hashtags', body: 'TikTok reads these to work out what the video is about and who it is for. Use words people search for.', measured: 'yes' },
  { title: 'Sound off', body: 'Many people watch muted, so put the key words on screen.', measured: 'no' },
  { title: 'Follower count', body: 'Not a direct factor. A new account can reach the For You page on a good video.', measured: 'yes' },
];

const BADGE: Record<string, { text: string; color: string; bg: string }> = {
  yes: { text: 'We measure this', color: 'var(--accent-success)', bg: 'var(--accent-success-subtle)' },
  partly: { text: 'Partly measured', color: 'var(--accent-warning)', bg: 'var(--accent-warning-subtle)' },
  no: { text: 'TikTok doesn’t share this', color: 'var(--text-muted)', bg: 'var(--bg-surface-sunken)' },
};

export function RankingFactors() {
  return (
    <section className="exec-card card-pad" aria-labelledby="ranking-title">
      <h2 id="ranking-title" className="text-h3" style={{ color: 'var(--text-primary)' }}>What TikTok ranks on, beyond time</h2>
      <p className="text-body-sm mt-1 max-w-2xl" style={{ color: 'var(--text-secondary)' }}>
        From TikTok’s own explanation and current industry research. Shares and comments are partly measured: we see shares and comments, but not saves or follows per video.
      </p>
      <ul className="mt-4 grid gap-3 md:grid-cols-2">
        {FACTORS.map((f) => {
          const b = BADGE[f.measured];
          return (
            <li key={f.title} className="rounded-[var(--radius-md)] p-4" style={{ backgroundColor: 'var(--bg-surface-raised)', border: '1px solid var(--card-border)' }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-body-sm" style={{ color: 'var(--text-primary)' }}>{f.title}</strong>
                <span className="text-caption px-2 py-0.5 rounded-full" style={{ color: b.color, backgroundColor: b.bg }}>{b.text}</span>
              </div>
              <p className="text-body-sm mt-1.5" style={{ color: 'var(--text-secondary)' }}>{f.body}</p>
            </li>
          );
        })}
      </ul>
      <p className="text-caption mt-4 flex flex-wrap gap-x-4 gap-y-1" style={{ color: 'var(--text-muted)' }}>
        <span>Sources:</span>
        <a className="inline-flex items-center gap-1 underline" href="https://newsroom.tiktok.com/how-tiktok-recommends-videos-for-you?lang=en" target="_blank" rel="noreferrer">TikTok Newsroom <ExternalLink className="h-3 w-3" /></a>
        <a className="inline-flex items-center gap-1 underline" href="https://blog.hootsuite.com/tiktok-algorithm/" target="_blank" rel="noreferrer">Hootsuite, TikTok algorithm guide <ExternalLink className="h-3 w-3" /></a>
      </p>
    </section>
  );
}
