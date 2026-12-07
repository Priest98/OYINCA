'use client';
import { useEffect, useRef, useState } from 'react';
import { useEngineEvents } from '@/lib/useEngineEvents';
import { MOOD_MS, moodForEvent, type KayoMood } from '@/lib/kayo-mood';

/**
 * Kayo's current mood for a signed-in screen: a hello once per browser
 * session, then reactions to live engine events (a post approved or
 * published, a failed publish, an upload being prepared). Kayo is idle, and
 * still, the rest of the time.
 */
export function useKayoMood(): KayoMood {
  const [mood, setMood] = useState<KayoMood>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const current = useRef<KayoMood>('idle');

  const show = (next: KayoMood) => {
    if (timer.current) clearTimeout(timer.current);
    current.current = next;
    setMood(next);
    if (next !== 'idle') timer.current = setTimeout(() => { current.current = 'idle'; setMood('idle'); }, MOOD_MS[next]);
  };

  useEffect(() => {
    try {
      if (!sessionStorage.getItem('oyinca_kayo_welcomed')) {
        sessionStorage.setItem('oyinca_kayo_welcomed', '1');
        show('welcome');
      }
    } catch { /* storage blocked: no hello, nothing else changes */ }
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, []);

  // A stream that reconnects can deliver its last event again; react to each event once.
  const lastEvent = useRef<string | null>(null);
  useEngineEvents((event) => {
    if (event.id && event.id === lastEvent.current) return;
    lastEvent.current = event.id ?? null;
    const next = moodForEvent(event.type, current.current);
    if (next) show(next);
  });

  return mood;
}
