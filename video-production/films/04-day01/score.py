"""Original synthesized score + SFX for Oyinca campaign videos. Every sound is generated here from
oscillators and noise, so there are no third-party rights. Usage: python3 score.py <cue-name> <duration> <out.wav>"""
import sys, json, numpy as np
from scipy.signal import butter, sosfilt
from scipy.io import wavfile
SR = 48000
rng = np.random.default_rng(7)

def env(n, a, r):
    e = np.ones(n); a = int(a * SR); r = int(r * SR)
    if a: e[:a] = np.linspace(0, 1, a)
    if r: e[-r:] *= np.linspace(1, 0, r)
    return e

def lp(x, f, o=2): return sosfilt(butter(o, f, 'low', fs=SR, output='sos'), x)
def hp(x, f, o=2): return sosfilt(butter(o, f, 'high', fs=SR, output='sos'), x)
def bp(x, lo, hi): return sosfilt(butter(2, [lo, hi], 'band', fs=SR, output='sos'), x)
def movavg(v, w):
    c = np.cumsum(np.concatenate([np.zeros(w // 2 + 1), v, np.full(w // 2, v[-1])]))
    return (c[w:w + len(v)] - c[:len(v)]) / w

def hz(m): return 440 * 2 ** ((m - 69) / 12)

def pad(notes, dur):
    n = int(dur * SR); t = np.arange(n) / SR; x = np.zeros(n)
    for m in notes:
        f = hz(m)
        for d in (-0.08, 0.0, 0.08):  # gentle detune chorus
            ff = f * 2 ** (d / 12)
            x += np.sin(2 * np.pi * ff * t) * 0.6 + 0.25 * np.sin(2 * np.pi * 2 * ff * t)
    x = lp(x, 1800) * env(n, dur * 0.35, dur * 0.4)
    return x / max(1, len(notes) * 3)

def pluck(m, dur=1.6, amp=0.5):
    f = hz(m); n = int(dur * SR); N = int(SR / f)
    buf = rng.uniform(-1, 1, N); out = np.zeros(n)
    for i in range(n):
        out[i] = buf[i % N]
        buf[i % N] = 0.5 * (buf[i % N] + buf[(i + 1) % N]) * 0.996
    return lp(out, 3500) * env(n, 0.002, 0.3) * amp

# Progression in D major, warm and unhurried: Dmaj9 – Bm11 – Gmaj9 – A6sus
CH = [[50, 57, 61, 64, 66], [47, 54, 57, 61, 64], [43, 50, 54, 57, 62], [45, 52, 54, 57, 59]]
ARP = [[74, 69, 73, 76], [71, 69, 73, 74], [74, 71, 69, 66], [73, 69, 71, 76]]

def music(dur, bpm=84, energy=1.0):
    n = int(dur * SR); x = np.zeros(n + SR * 4)
    bar = 4 * 60 / bpm; k = 0; t0 = 0.0
    while t0 < dur:
        c = CH[k % 4]; p = pad(c, bar * 1.25); i = int(t0 * SR); x[i:i + len(p)] += p
        # sub-bass root
        bn = int(bar * SR); tt = np.arange(bn) / SR
        b = np.sin(2 * np.pi * hz(c[0] - 12) * tt) * env(bn, 0.08, bar * 0.5) * 0.22; x[i:i + bn] += b
        if energy > 0.5 and t0 > 0.6:  # plucked arpeggio on 8ths after the opening
            for j in range(8):
                pl = pluck(ARP[k % 4][j % 4], 1.2, 0.16 * energy * (0.8 if j % 2 else 1))
                s = int((t0 + j * bar / 8) * SR); x[s:s + len(pl)] += pl
        # soft brushed hat on off-beats
        if energy > 0.8:
            for j in range(4):
                hn = int(0.06 * SR); h = hp(rng.normal(0, 1, hn), 7000) * env(hn, 0.001, 0.05) * 0.03
                s = int((t0 + (j + 0.5) * bar / 4) * SR); x[s:s + hn] += h
        t0 += bar; k += 1
    x = x[:n]
    # simple stereo-ish reverb tail via feedback delays
    for d, g in ((0.031, 0.35), (0.047, 0.3), (0.071, 0.22), (0.113, 0.15)):
        s = int(d * SR); y = np.zeros(n); y[s:] = x[:-s] * g; x = x + lp(y, 2500)
    # leveller: smooth RMS envelope, pull loud bars down toward the median (no pumping, slow)
    w = int(0.6 * SR); r = np.sqrt(np.maximum(movavg(x * x, w), 0)) + 1e-6
    tgt = np.median(r[w:-w]) if n > 3 * w else np.median(r)
    g = np.clip(tgt / r, 0.35, 1.6); g = movavg(g, w); x = x * g
    x *= env(n, 0.8, 1.6)
    return x

# ---- SFX ----
def sfx_tick():
    n = int(0.05 * SR); t = np.arange(n) / SR
    return np.sin(2 * np.pi * 2200 * t) * np.exp(-t * 90) * 0.18
def sfx_tap():
    n = int(0.09 * SR); t = np.arange(n) / SR
    body = np.sin(2 * np.pi * 340 * t * (1 - t * 2)) * np.exp(-t * 55)
    click = hp(rng.normal(0, 1, n), 3000) * np.exp(-t * 400) * 0.4
    return (body + click) * 0.32
def sfx_whoosh(d=0.6):
    n = int(d * SR); t = np.arange(n) / SR; w = rng.normal(0, 1, n)
    sweep = np.zeros(n); ch = 32
    for c in range(ch):
        a, b = c * n // ch, (c + 1) * n // ch; f = 400 + 3200 * np.sin(np.pi * c / ch)
        sweep[a:b] = bp(w, f * 0.7, min(f * 1.4, 20000))[a:b]
    return lp(sweep, 5000) * np.sin(np.pi * t / d) ** 2 * 0.045
def sfx_chime():
    n = int(1.4 * SR); t = np.arange(n) / SR; x = np.zeros(n)
    for f, dl, a in ((hz(86), 0, .5), (hz(90), 0.09, .45), (hz(93), 0.18, .35)):
        s = int(dl * SR); tt = t[:n - s]
        x[s:] += (np.sin(2 * np.pi * f * tt) + 0.3 * np.sin(2 * np.pi * 2.01 * f * tt)) * np.exp(-tt * 4.5) * a
    return lp(x, 6000) * 0.22
def sfx_type(d):
    n = int(d * SR); x = np.zeros(n)
    for s in np.arange(0, d, 0.075):
        k = sfx_tick() * rng.uniform(.4, .8); i = int((s + rng.uniform(0, .02)) * SR); x[i:i + len(k)] += k[:max(0, n - i)]
    return x
def sfx_rise(d=1.2):
    n = int(d * SR); t = np.arange(n) / SR
    return np.sin(2 * np.pi * (220 * t + 220 * t * t / d)) * (t / d) ** 2 * np.exp(-(t - d) ** 2 * 0) * 0.06
def sfx_settle():
    n = int(0.8 * SR); t = np.arange(n) / SR
    return (np.sin(2 * np.pi * hz(62) * t) + np.sin(2 * np.pi * hz(69) * t) * .7) * np.exp(-t * 5) * 0.14

SFX = {'tick': sfx_tick, 'tap': sfx_tap, 'whoosh': sfx_whoosh, 'chime': sfx_chime, 'rise': sfx_rise, 'settle': sfx_settle}

def render(dur, cues, energy=1.0, bpm=84):
    m = music(dur, bpm, energy) * 0.55
    fx = np.zeros(len(m) + SR * 2)
    for c in cues:
        kind, at = c[0], c[1]
        s = sfx_type(c[2]) if kind == 'type' else SFX[kind]()
        i = int(at * SR); fx[i:i + len(s)] += s[:len(fx) - i]
    x = m + fx[:len(m)]
    x = np.tanh(x * 1.4) / 1.4
    x /= np.max(np.abs(x)) + 1e-9
    x *= 0.89
    # slight stereo width: delayed, filtered copy on the right
    r = np.roll(lp(x, 9000), int(0.009 * SR))
    return np.stack([x, 0.92 * r + 0.08 * x], 1)

if __name__ == '__main__':
    name, dur, out = sys.argv[1], float(sys.argv[2]), sys.argv[3]
    cues = json.load(open('/home/claude/amai/video-production/films/04-day01/cues.json'))[name]
    st = render(dur, cues.get('fx', []), cues.get('energy', 1.0), cues.get('bpm', 84))
    wavfile.write(out, SR, (st * 32767).astype(np.int16))
    print('wrote', out)
