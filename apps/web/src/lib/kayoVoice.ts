/**
 * Voice for Kayo, entirely in the browser (Web Speech API). Nothing is
 * recorded or sent to Oyinca: the browser's own speech service turns speech
 * into text, which only fills the message box, so the person reads it and
 * presses Send themselves. Where the browser has no support the buttons are
 * simply not shown.
 */

type RecognitionCtor = new () => {
  lang: string; interimResults: boolean; continuous: boolean; maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
};

function ctor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export const canListen = () => ctor() !== null;
export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';

export function friendlyVoiceError(code?: string): string {
  if (code === 'not-allowed' || code === 'service-not-allowed') return 'Microphone access is blocked. Allow it in your browser’s site settings to talk to Kayo.';
  if (code === 'no-speech') return 'I didn’t hear anything. Try again.';
  if (code === 'audio-capture') return 'No microphone was found.';
  if (code === 'network') return 'Voice isn’t available right now. You can type instead.';
  return 'Voice didn’t work. You can type instead.';
}

/** Starts listening; returns a stop function. `onText` receives the full transcript so far. */
export function listen(handlers: { onText: (text: string) => void; onEnd: () => void; onError: (message: string) => void; lang?: string }): () => void {
  const C = ctor();
  if (!C) { handlers.onError(friendlyVoiceError()); handlers.onEnd(); return () => {}; }
  const r = new C();
  r.lang = handlers.lang || (typeof navigator !== 'undefined' && navigator.language) || 'en-US';
  r.interimResults = true;
  r.continuous = false;
  r.maxAlternatives = 1;
  r.onresult = (e) => {
    let out = '';
    for (let i = 0; i < e.results.length; i++) out += e.results[i][0].transcript;
    handlers.onText(out.trim());
  };
  r.onerror = (e) => handlers.onError(friendlyVoiceError(e.error));
  r.onend = () => handlers.onEnd();
  try { r.start(); } catch { handlers.onError(friendlyVoiceError()); handlers.onEnd(); }
  return () => { try { r.stop(); } catch { /* already stopped */ } };
}

export function speak(text: string, onEnd: () => void): void {
  if (!canSpeak()) { onEnd(); return; }
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text.slice(0, 1500));
  u.lang = (typeof navigator !== 'undefined' && navigator.language) || 'en-US';
  u.onend = onEnd;
  u.onerror = onEnd;
  window.speechSynthesis.speak(u);
}

export function stopSpeaking(): void {
  if (canSpeak()) window.speechSynthesis.cancel();
}
