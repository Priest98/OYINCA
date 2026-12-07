'use client';
import { useCallback, useEffect, useState } from 'react';
import { ISLAND_EVENT, type IslandActivity } from '@/lib/island';

export type LiveActivity = IslandActivity & { at: number; until: number };

/** The activities in flight or just finished (lib/island.ts), each expiring after its ttl. */
export function useActivities() {
  const [items, setItems] = useState<LiveActivity[]>([]);
  const [now, setNow] = useState(() => Date.now());

  const put = useCallback((a: IslandActivity) => {
    const t = Date.now();
    const ttl = a.ttl ?? (a.kind === 'progress' ? 180000 : 5000);
    setItems((prev) => [...prev.filter((x) => x.id !== a.id), { ...a, at: t, until: t + ttl }]);
  }, []);
  const drop = useCallback((id: string) => setItems((prev) => prev.filter((x) => x.id !== id)), []);

  useEffect(() => {
    const onIsland = (e: Event) => {
      const d = (e as CustomEvent).detail as (IslandActivity & { clear?: boolean }) | undefined;
      if (!d?.id) return;
      if (d.clear) drop(d.id); else put(d);
    };
    window.addEventListener(ISLAND_EVENT, onIsland);
    return () => window.removeEventListener(ISLAND_EVENT, onIsland);
  }, [put, drop]);

  // Tick only while something is showing.
  useEffect(() => {
    if (!items.length) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [items.length]);
  useEffect(() => { setItems((prev) => (prev.some((x) => x.until <= now) ? prev.filter((x) => x.until > now) : prev)); }, [now]);

  return { items, put, drop };
}
