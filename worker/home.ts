// Instantané de la page d'accueil (compteurs + dernières alertes), mis en cache dans KV.
// Sans cela, chaque visite déclencherait plusieurs requêtes vers Supabase.

import { hasServiceKey, rpc } from './supabase.ts';
import type { Env } from './types.ts';

export const HOME_KEY = 'home:v1';
const FRESH_MS = 15 * 60 * 1000; // au-delà, une visite rafraîchit
const FORCE_WRITE_MS = 6 * 3600 * 1000; // on réécrit au moins toutes les 6 h

interface Snapshot {
  generated_at?: string;
  [k: string]: unknown;
}

let memory: { at: number; json: string } | null = null; // repli si KV absent

function withoutDate(json: string): string {
  try {
    const o = JSON.parse(json) as Snapshot;
    delete o.generated_at;
    return JSON.stringify(o);
  } catch {
    return json;
  }
}

export async function loadSnapshot(env: Env): Promise<string> {
  // Les chiffres sont publics : si le secret n'est pas encore défini, la clé publique suffit.
  const data = await rpc<Snapshot>(env, 'home_snapshot', {}, !hasServiceKey(env));
  return JSON.stringify(data);
}

/** Recalcule l'instantané et l'écrit dans KV seulement s'il a changé (économise les écritures). */
export async function refreshHome(env: Env): Promise<{ written: boolean }> {
  const json = await loadSnapshot(env);
  if (!env.CACHE) {
    memory = { at: Date.now(), json };
    return { written: false };
  }
  const previous = await env.CACHE.get(HOME_KEY);
  if (previous && withoutDate(previous) === withoutDate(json)) {
    const age = Date.now() - Date.parse((JSON.parse(previous) as Snapshot).generated_at ?? '');
    if (!(age > FORCE_WRITE_MS)) return { written: false };
  }
  await env.CACHE.put(HOME_KEY, json, { expirationTtl: 24 * 3600 });
  return { written: true };
}

export async function handleHome(env: Env): Promise<Response> {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'public, max-age=60, stale-while-revalidate=300',
    'X-Content-Type-Options': 'nosniff',
  };
  let cached: string | null = null;
  try {
    cached = env.CACHE ? await env.CACHE.get(HOME_KEY) : memory && Date.now() - memory.at < FRESH_MS ? memory.json : null;
  } catch {
    cached = null;
  }
  if (cached) {
    const at = Date.parse((JSON.parse(cached) as Snapshot).generated_at ?? '');
    if (Date.now() - at < FRESH_MS) return new Response(cached, { headers });
  }
  try {
    await refreshHome(env);
    const json = env.CACHE ? ((await env.CACHE.get(HOME_KEY)) ?? (await loadSnapshot(env))) : (memory?.json ?? (await loadSnapshot(env)));
    return new Response(json, { headers });
  } catch {
    if (cached) return new Response(cached, { headers }); // périmé vaut mieux que rien
    return new Response(JSON.stringify({ error: 'indisponible' }), { status: 503, headers: { ...headers, 'Cache-Control': 'no-store' } });
  }
}
