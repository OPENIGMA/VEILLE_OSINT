// Accès à Supabase par simples appels HTTP (pas de supabase-js : bundle minuscule,
// moins de temps processeur).

import type { Env } from './types.ts';

const TIMEOUT_MS = 10000;

function headers(key: string, extra?: Record<string, string>): Record<string, string> {
  const h: Record<string, string> = { apikey: key, 'Content-Type': 'application/json', ...extra };
  // Anciennes clés (JWT « eyJ… ») : aussi en Bearer. Nouvelles clés sb_… : l'en-tête apikey suffit.
  if (key.startsWith('eyJ')) h.Authorization = 'Bearer ' + key;
  return h;
}

export function hasServiceKey(env: Env): boolean {
  return Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);
}

async function check(res: Response, what: string): Promise<void> {
  if (res.ok) return;
  let detail = '';
  try {
    detail = (await res.text()).slice(0, 200);
  } catch {
    /* ignoré */
  }
  throw new Error(`${what} : HTTP ${res.status} ${detail}`.trim());
}

/** Appelle une fonction SQL (RPC). `anon` = clé publique, sinon clé service_role. */
export async function rpc<T = unknown>(env: Env, fn: string, args: unknown, anon = false): Promise<T> {
  const key = anon ? env.SUPABASE_ANON_KEY : env.SUPABASE_SERVICE_ROLE_KEY;
  if (!env.SUPABASE_URL || !key) throw new Error('configuration Supabase incomplète');
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: headers(key),
    body: JSON.stringify(args ?? {}),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  await check(res, `rpc ${fn}`);
  return (await res.json()) as T;
}

export async function getState<T = unknown>(env: Env, key: string): Promise<T | null> {
  const k = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!env.SUPABASE_URL || !k) throw new Error('configuration Supabase incomplète');
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/ingest_state?key=eq.${encodeURIComponent(key)}&select=value`, {
    headers: headers(k),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  await check(res, 'lecture ingest_state');
  const rows = (await res.json()) as Array<{ value: T }>;
  return rows.length ? rows[0].value : null;
}

export async function setState(env: Env, key: string, value: unknown): Promise<void> {
  const k = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!env.SUPABASE_URL || !k) throw new Error('configuration Supabase incomplète');
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/ingest_state?on_conflict=key`, {
    method: 'POST',
    headers: headers(k, { Prefer: 'resolution=merge-duplicates,return=minimal' }),
    body: JSON.stringify({ key, value }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  await check(res, 'écriture ingest_state');
}
