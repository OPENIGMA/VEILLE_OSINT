// Edge Function « send-alerts » : envoie les e-mails d'alerte.
//
// Appelée toutes les heures par le Worker Cloudflare (cron) avec la clé secrète
// service_role. La fonction n'a PAS besoin de la connaître à l'avance : elle s'en
// sert pour appeler claim_due_alerts(), réservée à service_role. Toute autre clé est
// refusée par la base → 401, et aucun e-mail ne part.
//
// Secrets de la fonction (Supabase → Edge Functions → Secrets) :
//   RESEND_API_KEY  clé du fournisseur d'envoi (Resend). Absente = aucun envoi, aucun curseur avancé.
//   ALERT_FROM      expéditeur, ex. « Veille OSINT <alertes@votre-domaine.fr> » (domaine vérifié chez Resend)
//   SITE_URL        adresse du site (facultatif)
// SUPABASE_URL est fourni automatiquement.

import { renderEmail, type AlertPayload } from './render.ts';

export interface Deps {
  env: (name: string) => string | undefined;
  fetch: typeof fetch;
}

const DEFAULT_FROM = 'Veille OSINT <onboarding@resend.dev>';
const DEFAULT_SITE = 'https://veille-osint.openigma-ares.workers.dev';
const BATCH = 20;
const TIMEOUT_MS = 10_000;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}

function callerKey(req: Request): string | null {
  const k = req.headers.get('apikey') ?? req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  return k && k.length <= 600 && !/[\s\u0000-\u001f]/.test(k) ? k : null;
}

function rest(url: string, key: string, fn: string, args: unknown, f: typeof fetch): Promise<Response> {
  const headers: Record<string, string> = { apikey: key, 'Content-Type': 'application/json' };
  if (key.startsWith('eyJ')) headers.Authorization = 'Bearer ' + key;
  return f(`${url}/rest/v1/rpc/${fn}`, { method: 'POST', headers, body: JSON.stringify(args), signal: AbortSignal.timeout(TIMEOUT_MS) });
}

type Result = { alert_id: string; run_at: string; status: 'sent' | 'error'; error?: string };

export async function handleRequest(req: Request, d: Deps): Promise<Response> {
  if (req.method !== 'POST') return json({ error: 'méthode non autorisée' }, 405);
  const key = callerKey(req);
  const base = d.env('SUPABASE_URL')?.replace(/\/+$/, '');
  if (!key) return json({ error: 'non autorisé' }, 401);
  if (!base) return json({ error: 'configuration incomplète' }, 500);

  const provider = d.env('RESEND_API_KEY');
  const from = d.env('ALERT_FROM') || DEFAULT_FROM;
  const site = d.env('SITE_URL') || DEFAULT_SITE;

  // Sans fournisseur d'envoi : on vérifie seulement l'autorisation (0 alerte réservée)
  let claimRes: Response;
  try {
    claimRes = await rest(base, key, 'claim_due_alerts', { p_limit: provider ? BATCH : 0 }, d.fetch);
  } catch {
    return json({ error: 'base de données injoignable' }, 502);
  }
  if (claimRes.status === 401 || claimRes.status === 403 || claimRes.status === 404) return json({ error: 'non autorisé' }, 401);
  if (!claimRes.ok) return json({ error: 'réservation impossible' }, 502);
  if (!provider) return json({ status: 'skipped', reason: 'no_provider', claimed: 0, sent: 0, failed: 0 });

  let alerts: AlertPayload[];
  const runAt: Record<string, string> = {};
  try {
    const raw = (await claimRes.json()) as AlertPayload[];
    alerts = Array.isArray(raw) ? raw.slice(0, BATCH) : [];
    for (const a of alerts) runAt[a.alert_id] = a.run_at;
  } catch {
    return json({ error: 'réponse illisible' }, 502);
  }

  const results: Result[] = [];
  let stop = false;
  for (const a of alerts) {
    if (stop) {
      results.push({ alert_id: a.alert_id, run_at: runAt[a.alert_id], status: 'error', error: 'limite du fournisseur' });
      continue;
    }
    try {
      const mail = renderEmail(a, site);
      const res = await d.fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${provider}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': `alert-${a.alert_id}-${runAt[a.alert_id]}`,
        },
        body: JSON.stringify({ from, to: [a.email], subject: mail.subject, html: mail.html, text: mail.text }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.ok) {
        results.push({ alert_id: a.alert_id, run_at: runAt[a.alert_id], status: 'sent' });
      } else {
        if (res.status === 429) stop = true;
        results.push({ alert_id: a.alert_id, run_at: runAt[a.alert_id], status: 'error', error: `fournisseur : HTTP ${res.status}` });
      }
    } catch {
      results.push({ alert_id: a.alert_id, run_at: runAt[a.alert_id], status: 'error', error: 'fournisseur injoignable' });
    }
  }

  if (results.length) {
    try {
      const rep = await rest(base, key, 'report_alert_results', results, d.fetch);
      if (!rep.ok) return json({ error: 'rapport impossible', sent: results.filter((r) => r.status === 'sent').length }, 502);
    } catch {
      return json({ error: 'rapport impossible' }, 502);
    }
  }
  // Jamais d'adresse e-mail dans la réponse ni dans les journaux
  return json({
    status: 'ok',
    claimed: alerts.length,
    sent: results.filter((r) => r.status === 'sent').length,
    failed: results.filter((r) => r.status === 'error').length,
  });
}
