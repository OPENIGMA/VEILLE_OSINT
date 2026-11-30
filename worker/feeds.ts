// Relève des flux RSS/Atom : réserve les sources dues, télécharge (avec garde-fous),
// dédoublonne via KV, envoie un seul lot à Supabase, rapporte les résultats.

import { looksLikeFeed, parseFeed, urlFingerprint } from './rss.ts';
import { rpc } from './supabase.ts';
import type { DueSource, Env, FeedItem, FetchOutcome, KVLike } from './types.ts';

export const USER_AGENT = 'veille-osint/1.0 (collecte RSS ; +https://veille-osint.openigma-ares.workers.dev/about/)';
export const MAX_FEED_BYTES = 250_000;
const FETCH_TIMEOUT_MS = 8000;
const SEEN_KEEP = 150;
const SEEN_TTL_SECONDS = 30 * 24 * 3600;

/** Refuse tout ce qui n'est pas un site public en http(s) (anti-SSRF). */
export function validateFeedUrl(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return 'URL invalide';
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return 'protocole refusé';
  if (u.username || u.password) return 'identifiants dans l\'URL refusés';
  if (u.port && u.port !== '80' && u.port !== '443') return 'port refusé';
  const h = u.hostname.toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h.indexOf('.') === -1) {
    return 'hôte interne refusé';
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h) || h.indexOf(':') !== -1 || h.startsWith('[')) return 'adresse IP refusée';
  return null;
}

function charsetOf(contentType: string | null, head: Uint8Array): string {
  const m = /charset=["']?([\w-]+)/i.exec(contentType ?? '');
  let label = m?.[1];
  if (!label) {
    const prolog = new TextDecoder('latin1').decode(head.subarray(0, 200));
    const p = /encoding=["']([\w-]+)["']/i.exec(prolog);
    label = p?.[1];
  }
  const l = (label ?? 'utf-8').toLowerCase();
  try {
    new TextDecoder(l);
    return l;
  } catch {
    return 'utf-8';
  }
}

/** Lit au plus `max` octets du corps (le reste est abandonné) et le décode. */
export async function readLimited(res: Response, max = MAX_FEED_BYTES): Promise<string> {
  if (!res.body) return (await res.text()).slice(0, max);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < max) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    chunks.push(value);
    total += value.byteLength;
  }
  try {
    await reader.cancel();
  } catch {
    /* ignoré */
  }
  const all = new Uint8Array(Math.min(total, max));
  let off = 0;
  for (const c of chunks) {
    const part = off + c.byteLength > all.length ? c.subarray(0, all.length - off) : c;
    all.set(part, off);
    off += part.byteLength;
    if (off >= all.length) break;
  }
  return new TextDecoder(charsetOf(res.headers.get('content-type'), all)).decode(all);
}

export async function fetchFeed(src: DueSource, fetchImpl: typeof fetch = fetch): Promise<FetchOutcome> {
  const bad = validateFeedUrl(src.feed_url);
  if (bad) return { status: 'error', error: bad };
  const headers: Record<string, string> = {
    'User-Agent': USER_AGENT,
    Accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.5',
  };
  if (src.etag) headers['If-None-Match'] = src.etag;
  if (src.last_modified) headers['If-Modified-Since'] = src.last_modified;

  let res: Response;
  try {
    res = await fetchImpl(src.feed_url, { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: 'follow' });
  } catch (e) {
    const name = e instanceof Error ? e.name : '';
    return { status: 'error', error: name === 'TimeoutError' || name === 'AbortError' ? 'délai dépassé' : 'connexion impossible' };
  }
  if (res.status === 304) return { status: 'not_modified' };
  if (!res.ok) return { status: 'error', error: `HTTP ${res.status}` };

  // Après redirection, on revalide l'adresse finale
  if (res.url && res.url !== src.feed_url) {
    const bad2 = validateFeedUrl(res.url);
    if (bad2) return { status: 'error', error: 'redirection vers ' + bad2 };
  }

  let xml: string;
  try {
    xml = await readLimited(res);
  } catch {
    return { status: 'error', error: 'lecture interrompue' };
  }
  if (!looksLikeFeed(xml)) return { status: 'error', error: 'ce n\'est pas un flux RSS/Atom' };

  return {
    status: 'ok',
    items: parseFeed(xml, res.url || src.feed_url),
    etag: res.headers.get('etag'),
    last_modified: res.headers.get('last-modified'),
  };
}

/** Éléments jamais vus (d'après KV). Sans KV ou sans historique : tout passe, la base dédoublonne. */
export function filterNew(items: FeedItem[], seen: Set<string> | null): FeedItem[] {
  if (!seen) return items;
  return items.filter((i) => !seen.has(urlFingerprint(i.url)));
}

async function loadSeen(kv: KVLike | undefined, id: string): Promise<Set<string> | null> {
  if (!kv) return null;
  try {
    const raw = await kv.get('seen:' + id);
    return raw ? new Set(raw.split(',')) : null;
  } catch {
    return null;
  }
}

async function saveSeen(kv: KVLike | undefined, id: string, newFp: string[], previous: Set<string> | null): Promise<void> {
  if (!kv || newFp.length === 0) return;
  const merged = [...newFp, ...(previous ?? [])].slice(0, SEEN_KEEP);
  try {
    await kv.put('seen:' + id, merged.join(','), { expirationTtl: SEEN_TTL_SECONDS });
  } catch {
    /* KV indisponible ou quota atteint : sans gravité, la base reste l'arbitre */
  }
}

export interface FeedRunSummary {
  claimed: number;
  fetched: number;
  newItems: number;
  inserted: { articles: number; threats: number } | null;
  errors: number;
}

export async function runFeedJob(env: Env, fetchImpl: typeof fetch = fetch): Promise<FeedRunSummary> {
  const perRun = Math.min(Math.max(parseInt(env.INGEST_SOURCES_PER_RUN ?? '2', 10) || 2, 1), 10);
  const due = await rpc<DueSource[]>(env, 'claim_due_sources', { p_limit: perRun });
  const summary: FeedRunSummary = { claimed: due.length, fetched: 0, newItems: 0, inserted: null, errors: 0 };
  if (due.length === 0) return summary;

  // 1) Téléchargement et analyse en parallèle (l'attente réseau ne consomme pas de temps processeur)
  const outcomes = await Promise.all(
    due.map(async (src) => {
      try {
        return await fetchFeed(src, fetchImpl);
      } catch {
        return { status: 'error', error: 'erreur interne' } as FetchOutcome;
      }
    }),
  );

  // 2) Dédoublonnage KV
  const seenSets = await Promise.all(due.map((s) => loadSeen(env.CACHE, s.id)));
  const batch: Array<FeedItem & { source_id: string }> = [];
  const newFpBySource = new Map<string, string[]>();
  outcomes.forEach((o, idx) => {
    if (o.status !== 'ok') return;
    summary.fetched++;
    const fresh = filterNew(o.items, seenSets[idx]);
    newFpBySource.set(due[idx].id, fresh.map((i) => urlFingerprint(i.url)));
    for (const it of fresh) if (batch.length < 500) batch.push({ ...it, source_id: due[idx].id });
  });
  summary.newItems = batch.length;

  // 3) Un seul appel d'ingestion pour tous les flux
  let ingestError: string | null = null;
  if (batch.length > 0) {
    try {
      summary.inserted = await rpc<{ articles: number; threats: number }>(env, 'ingest_feed_items', { p_items: batch });
    } catch (e) {
      ingestError = 'ingestion : ' + (e instanceof Error ? e.message : 'erreur').slice(0, 300);
    }
  }

  // 4) Mémorisation KV (seulement si la base a bien reçu les éléments)
  if (!ingestError) {
    await Promise.all(due.map((s, idx) => saveSeen(env.CACHE, s.id, newFpBySource.get(s.id) ?? [], seenSets[idx])));
  }

  // 5) Rapport : prochaine relève, ETag, erreurs
  const results = due.map((s, idx) => {
    const o = outcomes[idx];
    if (o.status === 'error') return { source_id: s.id, status: 'error', error: o.error };
    if (ingestError && (newFpBySource.get(s.id)?.length ?? 0) > 0) return { source_id: s.id, status: 'error', error: ingestError };
    if (o.status === 'not_modified') return { source_id: s.id, status: 'not_modified' };
    return { source_id: s.id, status: 'ok', etag: o.etag, last_modified: o.last_modified };
  });
  summary.errors = results.filter((r) => r.status === 'error').length;
  await rpc(env, 'report_fetch_results', { p_results: results });
  return summary;
}
