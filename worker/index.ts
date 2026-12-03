// Worker veille-osint : collecte planifiée (cron) + API /api/*.
// Le site statique (dossier out/) est servi directement par Cloudflare ; ce Worker
// n'est appelé que pour /api/* (voir assets.run_worker_first dans wrangler.jsonc).

import { triggerAlerts } from './alerts.ts';
import { runDatagouvJob } from './datagouv.ts';
import { handleDatagouvLive } from './datagouv-live.ts';
import { runFeedJob } from './feeds.ts';
import { handleHome, refreshHome } from './home.ts';
import { hasServiceKey, rpc } from './supabase.ts';
import type { Env, ExecutionContextLike, ScheduledEventLike } from './types.ts';

// Doivent correspondre exactement à triggers.crons de wrangler.jsonc
export const CRON_FEEDS = '*/2 * * * *';
export const CRON_DATAGOUV = '*/5 * * * *';
export const CRON_HOME = '*/10 * * * *';
export const CRON_PURGE = '30 3 * * 1';
export const CRON_ALERTS = '15 * * * *';

async function purge(env: Env): Promise<unknown> {
  // Par lots, jusqu'à épuisement (5 tours maximum par exécution)
  const total = { articles: 0, threats: 0, search_history: 0 };
  for (let i = 0; i < 5; i++) {
    const r = await rpc<typeof total>(env, 'purge_old_content', { p_articles_months: 12, p_threats_months: 24, p_batch: 5000 });
    total.articles += r.articles;
    total.threats += r.threats;
    total.search_history += r.search_history;
    if (r.articles === 0 && r.threats === 0) break;
  }
  return total;
}

export async function runScheduled(cron: string, env: Env): Promise<void> {
  try {
    if (cron === CRON_HOME) {
      await refreshHome(env);
      return;
    }
    if (!hasServiceKey(env)) {
      console.warn('SUPABASE_SERVICE_ROLE_KEY absent : collecte ignorée (secret à définir dans Cloudflare)');
      return;
    }
    if (cron === CRON_FEEDS) console.log('rss', JSON.stringify(await runFeedJob(env)));
    else if (cron === CRON_DATAGOUV) console.log('datagouv', JSON.stringify(await runDatagouvJob(env)));
    else if (cron === CRON_ALERTS) console.log('alertes', JSON.stringify(await triggerAlerts(env)));
    else if (cron === CRON_PURGE) console.log('purge', JSON.stringify(await purge(env)));
    else console.warn('cron inconnu :', cron);
  } catch (e) {
    // Jamais la clé ni les données : seulement le message
    console.error('échec', cron, e instanceof Error ? e.message : 'erreur');
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Méthode non autorisée', { status: 405, headers: { Allow: 'GET, HEAD' } });
    }
    if (url.pathname === '/api/home') return handleHome(env);
    if (url.pathname.startsWith('/api/datagouv/')) return handleDatagouvLive(request);
    if (url.pathname.startsWith('/api/')) {
      return new Response(JSON.stringify({ error: 'introuvable' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }
    // Hors /api : le site statique
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response('Introuvable', { status: 404 });
  },

  async scheduled(event: ScheduledEventLike, env: Env, ctx: ExecutionContextLike): Promise<void> {
    ctx.waitUntil(runScheduled(event.cron, env));
  },
};
