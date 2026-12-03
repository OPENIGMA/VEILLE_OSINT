// Déclenche l'envoi des alertes e-mail : appelle l'Edge Function Supabase « send-alerts ».
// C'est elle (et non ce Worker) qui lit les adresses e-mail et parle au fournisseur d'envoi ;
// le Worker ne fait que lui donner le « top » toutes les heures, avec la clé service_role.

import type { Env } from './types.ts';

const TIMEOUT_MS = 25_000;

export interface AlertsOutcome {
  http: number;
  status: string;
  claimed?: number;
  sent?: number;
  failed?: number;
}

export async function triggerAlerts(env: Env): Promise<AlertsOutcome> {
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!env.SUPABASE_URL || !key) throw new Error('configuration Supabase incomplète');
  const headers: Record<string, string> = { apikey: key, 'Content-Type': 'application/json' };
  if (key.startsWith('eyJ')) headers.Authorization = 'Bearer ' + key;

  const res = await fetch(`${env.SUPABASE_URL}/functions/v1/send-alerts`, {
    method: 'POST',
    headers,
    body: '{}',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 404) return { http: 404, status: 'fonction send-alerts non déployée' };
  if (res.status === 401) return { http: 401, status: 'clé refusée par la fonction (vérifier SUPABASE_SERVICE_ROLE_KEY)' };
  let body: { status?: string; claimed?: number; sent?: number; failed?: number; error?: string } = {};
  try {
    body = (await res.json()) as typeof body;
  } catch {
    /* corps illisible : on garde le code HTTP */
  }
  return {
    http: res.status,
    status: body.status ?? body.error ?? 'réponse inattendue',
    claimed: body.claimed,
    sent: body.sent,
    failed: body.failed,
  };
}
