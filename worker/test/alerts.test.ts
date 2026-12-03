import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { triggerAlerts } from '../alerts.ts';
import { CRON_ALERTS, CRON_DATAGOUV, CRON_FEEDS, CRON_HOME, CRON_PURGE, runScheduled } from '../index.ts';

const ENV = { SUPABASE_URL: 'https://proj.supabase.co', SUPABASE_ANON_KEY: 'sb_publishable_x' };
const realFetch = globalThis.fetch;
let calls: Array<{ url: string; init?: RequestInit }> = [];
let reply: () => Response = () => new Response('{}');

beforeEach(() => {
  calls = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return reply();
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

test('les 5 crons du code correspondent exactement à wrangler.jsonc (plan gratuit : 5 maximum)', () => {
  const raw = readFileSync(new URL('../../wrangler.jsonc', import.meta.url), 'utf8');
  const m = raw.match(/"crons"\s*:\s*\[([\s\S]*?)\]/);
  assert.ok(m, 'bloc crons trouvé');
  const declared = [...m![1].matchAll(/"([^"]+)"/g)].map((x) => x[1]).sort();
  assert.deepEqual(declared, [CRON_FEEDS, CRON_DATAGOUV, CRON_HOME, CRON_PURGE, CRON_ALERTS].sort());
  assert.ok(declared.length <= 5);
});

test('alertes : appel POST de la fonction send-alerts avec la clé service (nouvelle clé : en-tête apikey seul)', async () => {
  reply = () => new Response(JSON.stringify({ status: 'ok', claimed: 2, sent: 2, failed: 0 }));
  const r = await triggerAlerts({ ...ENV, SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_abc' });
  assert.deepEqual(r, { http: 200, status: 'ok', claimed: 2, sent: 2, failed: 0 });
  assert.equal(calls[0].url, 'https://proj.supabase.co/functions/v1/send-alerts');
  assert.equal(calls[0].init?.method, 'POST');
  const h = calls[0].init?.headers as Record<string, string>;
  assert.equal(h.apikey, 'sb_secret_abc');
  assert.equal(h.Authorization, undefined);
});

test('alertes : ancienne clé JWT → aussi en Bearer ; 401 et 404 expliqués sans fuite de clé', async () => {
  reply = () => new Response('{}', { status: 200 });
  await triggerAlerts({ ...ENV, SUPABASE_SERVICE_ROLE_KEY: 'eyJ.a.b' });
  assert.equal((calls[0].init?.headers as Record<string, string>).Authorization, 'Bearer eyJ.a.b');

  reply = () => new Response('{}', { status: 401 });
  const r401 = await triggerAlerts({ ...ENV, SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_abc' });
  assert.equal(r401.http, 401);
  assert.ok(!JSON.stringify(r401).includes('sb_secret_abc'));
  reply = () => new Response('Not found', { status: 404 });
  assert.match((await triggerAlerts({ ...ENV, SUPABASE_SERVICE_ROLE_KEY: 'k' })).status, /non déployée/);
  reply = () => new Response('<html>', { status: 502 });
  assert.equal((await triggerAlerts({ ...ENV, SUPABASE_SERVICE_ROLE_KEY: 'k' })).http, 502);
});

test('cron alertes : sans secret aucun appel ; panne réseau sans exception', async () => {
  await runScheduled(CRON_ALERTS, { ...ENV });
  assert.equal(calls.length, 0);
  globalThis.fetch = (async () => {
    throw new Error('réseau');
  }) as typeof fetch;
  await runScheduled(CRON_ALERTS, { ...ENV, SUPABASE_SERVICE_ROLE_KEY: 'k' });
});
