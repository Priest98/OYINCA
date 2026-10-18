// Shared helpers for seek(t) films
window.clamp = (v, a, b) => Math.min(b, Math.max(a, v));
window.sm = (a, b, t) => { const x = clamp((t - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
window.eio = (x) => { x = clamp(x, 0, 1); return x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
window.$ = (id) => document.getElementById(id);
window.fade = (id, a, b, t, d = 0.3) => { $(id).style.opacity = sm(a, a + d, t) * (1 - sm(b - d, b, t)); };
window.boot = (imgs, dur) => { window.DURATION = dur; document.fonts.ready.then(() => Promise.all(imgs.map((u) => new Promise((r) => { const i = new Image(); i.onload = i.onerror = r; i.src = u; })))).then(() => { window.seek(0); window.ready = true; }); };
