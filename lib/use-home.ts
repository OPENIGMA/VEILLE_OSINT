'use client';

import { useEffect, useState } from 'react';

export interface HomeThreat {
  id: number | string;
  title: string;
  url: string;
  published_at: string;
  severity?: string;
  kind?: string;
}

export interface HomeSnapshot {
  generated_at?: string;
  counts: { articles: number; datasets: number; threats: number; critical: number };
  latest_threats: HomeThreat[];
  latest_articles: Array<{ id: number | string; title: string; url: string; published_at: string }>;
}

function isSnapshot(v: unknown): v is HomeSnapshot {
  const o = v as HomeSnapshot | null;
  return Boolean(o && typeof o === 'object' && o.counts && typeof o.counts.articles === 'number' && Array.isArray(o.latest_threats));
}

/**
 * Instantané d'accueil servi par le Worker (/api/home, mis en cache côté Cloudflare).
 * null = en cours ; 'unavailable' = Worker absent ou en panne : la page retombe sur Supabase directement.
 */
export function useHomeSnapshot(): HomeSnapshot | null | 'unavailable' {
  const [state, setState] = useState<HomeSnapshot | null | 'unavailable'>(null);
  useEffect(() => {
    let active = true;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 4000);
    fetch('/api/home', { signal: ctl.signal, headers: { Accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: unknown) => active && setState(isSnapshot(j) ? j : 'unavailable'))
      .catch(() => active && setState('unavailable'))
      .finally(() => clearTimeout(timer));
    return () => {
      active = false;
      ctl.abort();
      clearTimeout(timer);
    };
  }, []);
  return state;
}
