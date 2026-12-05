import React from 'react';
import '@/styles/kayo.css';

/**
 * Kayo's drawing: a fluffy creature in the brand colours with a honey drop on
 * its head. One inline SVG, so it is sharp at any size and needs no image
 * request. Colours are the --kayo-* properties in styles/kayo.css.
 * Server-safe: no hooks, no ids.
 */
export type KayoPose = 'idle' | 'welcome' | 'working' | 'success' | 'concern' | 'approval' | 'resting' | 'uploading' | 'thinking' | 'posting' | 'celebrate';

/** A soft pear shape edged with small rounded tufts. */
function fuzz(cx: number, cy: number, rx: number, ry: number, n: number, amp: number): string {
  const pt = (a: number, k = 0) => {
    const c = Math.cos(a), s = Math.sin(a);
    return `${(cx + (rx * (1 + 0.07 * s) + k) * c).toFixed(1)},${(cy + (ry + k) * s).toFixed(1)}`;
  };
  let d = `M${pt(0)}`;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * Math.PI, b = ((i + 1) / n) * 2 * Math.PI;
    d += ` Q${pt((a + b) / 2, amp * (i % 3 === 0 ? 1.35 : 1))} ${pt(b)}`;
  }
  return `${d}Z`;
}

const BODY = fuzz(120, 138, 76, 72, 46, 9);
const BELLY = fuzz(120, 150, 52, 44, 30, 5);

const Line = ({ d, w = 5 }: { d: string; w?: number }) => (
  <path d={d} fill="none" stroke="var(--kayo-ink)" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" />
);

const OpenEyes = ({ dx = 0, dy = 0 }) => (
  <g className="kayo-eyes">
    {[94, 146].map((x) => (
      <React.Fragment key={x}>
        <ellipse cx={x + dx} cy={128 + dy} rx="9.5" ry="12" fill="var(--kayo-ink)" />
        <circle cx={x + dx + 3.5} cy={123 + dy} r="3.6" fill="var(--kayo-white)" />
      </React.Fragment>
    ))}
  </g>
);

const Paw = ({ x, y, r }: { x: number; y: number; r: number }) => (
  <ellipse cx={x} cy={y} rx="15" ry="21" transform={`rotate(${r} ${x} ${y})`} fill="var(--kayo-body)" stroke="var(--kayo-edge)" strokeWidth="3" />
);

const BigSmile = () => (
  <>
    <path d="M104 147h32q-3 22-16 22t-16-22Z" fill="var(--kayo-ink)" />
    <path d="M112 163q8-8 16 0q-8 8-16 0Z" fill="var(--kayo-warm)" />
  </>
);

function face(pose: KayoPose) {
  switch (pose) {
    case 'welcome': return <><OpenEyes /><BigSmile /></>;
    case 'uploading': return <><OpenEyes dy={-6} /><ellipse cx="120" cy="155" rx="6" ry="7" fill="var(--kayo-ink)" /></>;
    case 'thinking': return <><OpenEyes dx={5} dy={-5} /><Line d="M110 155q8-3 18 1" /><Line d="M86 108q8-7 17-3" /></>;
    case 'posting': return <><OpenEyes dx={4} dy={-3} /><BigSmile /></>;
    case 'working': return <><OpenEyes dx={-4} dy={5} /><Line d="M113 154h14" /></>;
    case 'celebrate':
    case 'success': return <>{[94, 146].map((x) => <Line key={x} d={`M${x - 11} 132q11-15 22 0`} w={6} />)}<BigSmile /></>;
    case 'concern': return <><OpenEyes dy={7} /><Line d="M89 120l15-7" /><Line d="M151 120l-15-7" /><Line d="M106 157q7-8 14-2t14-2" /></>;
    case 'resting': return <>{[94, 146].map((x) => <Line key={x} d={`M${x - 11} 128q11 10 22 0`} />)}<ellipse cx="120" cy="155" rx="6" ry="7" fill="var(--kayo-ink)" /></>;
    default: return <><OpenEyes dy={pose === 'approval' ? -3 : 0} /><Line d="M108 150q12 12 24 0" /></>;
  }
}

function hands(pose: KayoPose) {
  switch (pose) {
    case 'welcome': return <><Paw x={50} y={164} r={24} /><g className="kayo-wave"><Paw x={197} y={112} r={32} /></g></>;
    case 'success': return <><Paw x={46} y={106} r={-34} /><Paw x={194} y={106} r={34} /></>;
    case 'celebrate': return (
      <>
        <Paw x={46} y={106} r={-34} /><Paw x={194} y={106} r={34} />
        {([[34, 52, 'body'], [70, 24, 'warm'], [178, 30, 'edge'], [212, 60, 'warm'], [20, 148, 'deep'], [220, 146, 'edge']] as const).map(([x, y, c], i) => (
          <rect key={x} className="kayo-bit" style={{ animationDelay: `${i * 0.12}s` }} x={x} y={y} width="9" height="15" rx="4" fill={`var(--kayo-${c})`} transform={`rotate(${i * 47} ${x + 4} ${y + 7})`} />
        ))}
      </>
    );
    case 'uploading': return (
      <>
        <Paw x={58} y={184} r={50} /><Paw x={182} y={184} r={-50} />
        <g className="kayo-lift">
          <circle cx="120" cy="196" r="24" fill="var(--kayo-warm)" stroke="var(--kayo-deep)" strokeWidth="3" />
          <path d="M120 208v-23M110 194l10-10 10 10" fill="none" stroke="var(--kayo-white)" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      </>
    );
    case 'thinking': return (
      <>
        <Paw x={150} y={176} r={-52} /><Paw x={60} y={184} r={40} />
        {[[190, 78, 6], [208, 58, 8], [222, 32, 11]].map(([x, y, r], i) => (
          <circle key={x} className="kayo-dot" style={{ animationDelay: `${i * 0.25}s` }} cx={x} cy={y} r={r} fill="var(--kayo-warm)" />
        ))}
      </>
    );
    case 'posting': return (
      <>
        <Paw x={52} y={174} r={30} /><Paw x={196} y={120} r={36} />
        <g className="kayo-plane">
          <path d="M186 74l48-24-18 48-9-17Z" fill="var(--kayo-white)" stroke="var(--kayo-ink)" strokeWidth="3" strokeLinejoin="round" />
          <path d="M207 81l27-31" stroke="var(--kayo-ink)" strokeWidth="3" strokeLinecap="round" />
        </g>
      </>
    );
    case 'concern': return (
      <>
        <Paw x={76} y={194} r={38} /><Paw x={164} y={194} r={-38} />
        <path className="kayo-sweat" d="M188 92q12 17 0 24q-12-7 0-24Z" fill="var(--kayo-white)" stroke="var(--kayo-edge)" strokeWidth="3" />
      </>
    );
    case 'working': return (
      <>
        <Paw x={66} y={184} r={50} /><Paw x={176} y={176} r={-40} />
        <g className="kayo-scribble">
          <path d="M168 197l6-18 38-38 12 12-38 38Z" fill="var(--kayo-warm)" />
          <path d="M168 197l6-18 12 12Z" fill="var(--kayo-cream)" />
          <path d="M168 197l2-7 5 5Z" fill="var(--kayo-ink)" />
        </g>
      </>
    );
    case 'approval': return (
      <>
        <g className="kayo-card">
        <rect x="76" y="166" width="88" height="56" rx="12" fill="var(--kayo-white)" stroke="var(--kayo-ink)" strokeWidth="4" />
        <path d="M87 182h42M87 194h30" stroke="var(--kayo-ink)" strokeWidth="4" strokeLinecap="round" opacity=".35" />
        <circle cx="145" cy="204" r="11" fill="var(--kayo-deep)" />
        <path d="M139 204l4 4 8-8" fill="none" stroke="var(--kayo-white)" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
        </g>
        <Paw x={62} y={188} r={60} /><Paw x={178} y={188} r={-60} />
      </>
    );
    case 'resting': return (
      <>
        <Paw x={55} y={176} r={28} /><Paw x={185} y={176} r={-28} />
        <g className="kayo-zz" fill="none" stroke="var(--kayo-edge)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M184 62h16l-16 18h16" /><path d="M208 36h11l-11 12h11" />
        </g>
      </>
    );
    default: return <><Paw x={55} y={176} r={28} /><Paw x={185} y={176} r={-28} /></>;
  }
}

export default function KayoArt({ pose = 'idle', crop = 'full', className = '', label, ...rest }: {
  pose?: KayoPose;
  /** `face` frames the head for round avatars; `full` is the whole creature. */
  crop?: 'face' | 'full';
  className?: string;
  /** Accessible name. Without it the drawing is decorative. */
  label?: string;
} & Omit<React.SVGProps<SVGSVGElement>, 'crop'>) {
  const full = crop === 'full';
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={full ? '0 0 240 240' : '32 22 176 176'}
      className={`kayo-art ${className}`}
      data-kayo-pose={pose}
      focusable="false"
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
      {...rest}
    >
      {full && <ellipse cx="120" cy="222" rx="66" ry="8" fill="var(--kayo-ink)" opacity=".12" />}
      {full && [92, 148].map((x) => <ellipse key={x} cx={x} cy="213" rx="21" ry="12" fill="var(--kayo-deep)" />)}
      <g className="kayo-all">
        <path d="M118 72C96 70 94 48 107 37c9-8 22-9 30-26 12 18 22 32 13 46-6 11-19 16-32 15Z" fill="var(--kayo-warm)" stroke="var(--kayo-deep)" strokeWidth="3" strokeLinejoin="round" />
        <path d="M137 29q10 14 6 23" fill="none" stroke="var(--kayo-cream)" strokeWidth="5" strokeLinecap="round" />
        <path d={BODY} fill="var(--kayo-body)" stroke="var(--kayo-edge)" strokeWidth="3" strokeLinejoin="round" />
        <path d={BELLY} fill="var(--kayo-cream)" />
        {[76, 164].map((x) => <ellipse key={x} cx={x} cy="148" rx="12" ry="7.5" fill="var(--kayo-warm)" opacity=".6" />)}
        {face(pose)}
        {full && hands(pose)}
      </g>
    </svg>
  );
}
