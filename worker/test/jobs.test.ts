import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fetchFeed, filterNew, readLimited, runFeedJob, validateFeedUrl } from '../feeds.ts';
import { TASKS, emptyTask, mapDataset, pickTask, runDatagouvJob, type DatagouvState } from '../datagouv.ts';
import { urlFingerprint } from '../rss.ts';
import worker, { CRON_FEEDS, CRON_HOME, runScheduled } from '../index.ts';
import type { DueSource, Env, KVLike } from '../types.ts';

const ENV_BASE = { SUPABASE_URL: 'https://proj.supabase.co', SUPABASE_ANON_KEY: 'sb_publishable_x' };

class MemoryKV implements KVLike {
  store = new Map<string, string>();
  puts = 0;
  async get(k: string) {
    return this.store.get(k) ?? null;
  }
  async put(k: string, v: string) {
    this.puts++;
    this.store.set(k, v);
  }
}

const realFetch = globalThis.fetch;
let calls: Array<{ url: string; init?: RequestInit }> = [];
let handler: (url: string, init?: RequestInit) => Response | Promise<Response> = () => new Response('{}');

beforeEach(() => {
  calls = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return handler(url, init);
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
const rssOf = (urls: string[]) =>
  `<rss version="2.0"><channel>${urls.map((u, i) => `<item><title>T${i}</title><link>${u}</link></item>`).join('')}</channel></rss>`;
const src = (over: Partial<DueSource> = {}): DueSource => ({
  id: 's1', feed_url: 'https://flux.fr/rss', kind: 'presse', language: 'fr', etag: null, last_modified: null, ...over,
});

// ------------------------------------------------------------------ garde-fous
test('validateFeedUrl : seulement des sites publics en http(s)', () => {
  assert.equal(validateFeedUrl('https://www.lemonde.fr/rss/une.xml'), null);
  assert.equal(validateFeedUrl('http://flux.fr/rss'), null);
  for (const bad of [
    'ftp://x.fr/a', 'file:///etc/passwd', 'javascript:alert(1)', 'https://localhost/a', 'https://127.0.0.1/a',
    'https://10.0.0.5/a', 'https://[::1]/a', 'https://intranet/a', 'https://x.internal/a', 'https://nas.local/a',
    'https://user:pw@x.fr/a', 'https://x.fr:8443/a', 'pas une url',
  ]) {
    assert.notEqual(validateFeedUrl(bad), null, bad);
  }
});

test('fetchFeed : 200, 304, erreurs HTTP, HTML, délai, redirection interne', async () => {
  const ok = await fetchFeed(src({ etag: '"e1"', last_modified: 'Mon, 01 Jan 2026 00:00:00 GMT' }), async (_u, init) => {
    const h = init?.headers as Record<string, string>;
    assert.equal(h['If-None-Match'], '"e1"');
    assert.equal(h['If-Modified-Since'], 'Mon, 01 Jan 2026 00:00:00 GMT');
    assert.match(h['User-Agent'], /veille-osint/);
    return new Response(rssOf(['https://flux.fr/a']), { headers: { etag: '"e2"', 'last-modified': 'Tue, 02 Jan 2026 00:00:00 GMT' } });
  });
  assert.equal(ok.status, 'ok');
  if (ok.status === 'ok') {
    assert.equal(ok.items.length, 1);
    assert.equal(ok.etag, '"e2"');
  }
  assert.deepEqual(await fetchFeed(src(), async () => new Response(null, { status: 304 })), { status: 'not_modified' });
  assert.deepEqual(await fetchFeed(src(), async () => new Response('no', { status: 503 })), { status: 'error', error: 'HTTP 503' });
  const html = await fetchFeed(src(), async () => new Response('<!doctype html><html><body>Connexion</body></html>'));
  assert.equal(html.status, 'error');
  const timeout = await fetchFeed(src(), async () => {
    throw Object.assign(new Error('t'), { name: 'TimeoutError' });
  });
  assert.deepEqual(timeout, { status: 'error', error: 'délai dépassé' });
  const refused = await fetchFeed(src({ feed_url: 'https://127.0.0.1/rss' }), async () => {
    throw new Error('ne doit pas être appelé');
  });
  assert.equal(refused.status, 'error');
  const redirected = await fetchFeed(src(), async () => {
    const r = new Response(rssOf(['https://flux.fr/a']));
    Object.defineProperty(r, 'url', { value: 'https://10.0.0.1/rss' });
    return r;
  });
  assert.equal(redirected.status, 'error');
});

test('readLimited : corps tronqué au plafond, jeu de caractères latin-1', async () => {
  const big = new Response('x'.repeat(10_000));
  assert.equal((await readLimited(big, 1000)).length, 1000);
  const latin = new Uint8Array([...Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?><rss><title>')]);
  const body = new Uint8Array([...latin, 0xe9, 0xe8]); // é è en ISO-8859-1
  assert.ok((await readLimited(new Response(body))).endsWith('éè'));
});

test('filterNew : sans KV tout passe, avec KV seuls les nouveaux', () => {
  const items = ['a', 'b', 'c'].map((p) => ({ url: 'https://e.fr/' + p, title: p, excerpt: null, author: null, published_at: null, content_type: 'article' as const }));
  assert.equal(filterNew(items, null).length, 3);
  assert.deepEqual(filterNew(items, new Set([urlFingerprint('https://e.fr/a')])).map((i) => i.title), ['b', 'c']);
});

// ------------------------------------------------------------------ job RSS
function supabaseMock(opts: { ingestFails?: boolean; due: DueSource[]; feeds: Record<string, () => Response> }) {
  return (url: string, init?: RequestInit) => {
    if (url.includes('/rpc/claim_due_sources')) return json(opts.due);
    if (url.includes('/rpc/ingest_feed_items')) return opts.ingestFails ? json({ message: 'boom' }, 500) : json({ articles: 2, threats: 0 });
    if (url.includes('/rpc/report_fetch_results')) return json(opts.due.length);
    const f = opts.feeds[url];
    if (f) return f();
    return new Response('introuvable', { status: 404 });
  };
}

test('runFeedJob : flux → un seul lot, KV mémorisé, rapport envoyé ; 2e passe sans doublon', async () => {
  const kv = new MemoryKV();
  const env: Env = { ...ENV_BASE, SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_x', CACHE: kv };
  const due = [src({ id: 's1', feed_url: 'https://a.fr/rss' }), src({ id: 's2', feed_url: 'https://b.fr/rss' }), src({ id: 's3', feed_url: 'https://c.fr/rss' })];
  handler = supabaseMock({
    due,
    feeds: {
      'https://a.fr/rss': () => new Response(rssOf(['https://a.fr/1', 'https://a.fr/2']), { headers: { etag: '"a"' } }),
      'https://b.fr/rss': () => new Response('', { status: 500 }),
      'https://c.fr/rss': () => new Response(null, { status: 304 }),
    },
  });
  const r1 = await runFeedJob(env);
  assert.equal(r1.claimed, 3);
  assert.equal(r1.newItems, 2);
  assert.equal(r1.errors, 1);
  assert.deepEqual(r1.inserted, { articles: 2, threats: 0 });
  assert.equal(kv.puts, 1);

  const ingest = calls.find((c) => c.url.includes('/ingest_feed_items'))!;
  const sent = JSON.parse(String(ingest.init?.body)).p_items;
  assert.equal(sent.length, 2);
  assert.ok(sent.every((i: { source_id: string }) => i.source_id === 's1'));
  const report = JSON.parse(String(calls.find((c) => c.url.includes('/report_fetch_results'))!.init?.body)).p_results;
  assert.deepEqual(report.map((x: { status: string }) => x.status), ['ok', 'error', 'not_modified']);
  assert.equal(report[0].etag, '"a"');
  assert.equal(report[1].error, 'HTTP 500');
  // Le secret n'est jamais envoyé dans le corps ni en Bearer pour une clé sb_secret_
  const h = ingest.init?.headers as Record<string, string>;
  assert.equal(h.apikey, 'sb_secret_x');
  assert.equal(h.Authorization, undefined);

  // 2e passe : mêmes articles → rien à envoyer (KV)
  calls = [];
  const r2 = await runFeedJob(env);
  assert.equal(r2.newItems, 0);
  assert.equal(calls.some((c) => c.url.includes('/ingest_feed_items')), false);
  assert.equal(kv.puts, 1);
});

test('runFeedJob : si la base refuse le lot, KV n\'est pas mis à jour et la source est en erreur', async () => {
  const kv = new MemoryKV();
  const env: Env = { ...ENV_BASE, SUPABASE_SERVICE_ROLE_KEY: 'eyJlegacy', CACHE: kv };
  const due = [src({ id: 's1', feed_url: 'https://a.fr/rss' })];
  handler = supabaseMock({ due, ingestFails: true, feeds: { 'https://a.fr/rss': () => new Response(rssOf(['https://a.fr/1'])) } });
  const r = await runFeedJob(env);
  assert.equal(r.inserted, null);
  assert.equal(kv.puts, 0);
  const report = JSON.parse(String(calls.find((c) => c.url.includes('/report_fetch_results'))!.init?.body)).p_results;
  assert.equal(report[0].status, 'error');
  assert.match(report[0].error, /^ingestion : /);
  const h = calls[0].init?.headers as Record<string, string>;
  assert.equal(h.Authorization, 'Bearer eyJlegacy'); // anciennes clés JWT : aussi en Bearer
});

test('runFeedJob : rien à relever → un seul appel, sans KV non plus', async () => {
  handler = () => json([]);
  const r = await runFeedJob({ ...ENV_BASE, SUPABASE_SERVICE_ROLE_KEY: 'k' });
  assert.equal(r.claimed, 0);
  assert.equal(calls.length, 1);
});

test('runFeedJob : sous la limite de 50 sous-requêtes même avec 10 flux', async () => {
  const kv = new MemoryKV();
  const due = Array.from({ length: 10 }, (_, i) => src({ id: 's' + i, feed_url: `https://f${i}.fr/rss` }));
  const feeds: Record<string, () => Response> = {};
  due.forEach((d, i) => (feeds[d.feed_url] = () => new Response(rssOf([`https://f${i}.fr/1`]))));
  handler = supabaseMock({ due, feeds });
  await runFeedJob({ ...ENV_BASE, SUPABASE_SERVICE_ROLE_KEY: 'k', CACHE: kv, INGEST_SOURCES_PER_RUN: '99' });
  const claim = JSON.parse(String(calls[0].init?.body));
  assert.equal(claim.p_limit, 10);
  assert.ok(calls.length + kv.puts + due.length /* lectures KV */ <= 50, `${calls.length + kv.puts + due.length} sous-requêtes`);
});

// ------------------------------------------------------------------ data.gouv.fr
test('mapDataset : champs de l\'API → ligne SQL, tolérant aux variantes', () => {
  const m = mapDataset(
    {
      id: 'abc', slug: 'mon-jeu', title: 'Mon jeu', description: '# Titre\n\nVoir [la page](https://x.fr) **gras**',
      organization: { name: 'Ville de Toulouse' }, tags: ['a', 'b', 42], license: 'odc-odbl', frequency: 'daily',
      page: 'https://www.data.gouv.fr/datasets/mon-jeu/', created_at: '2026-01-01T00:00:00', last_modified: '2026-11-01T00:00:00',
      resources: [{ format: 'CSV' }, { format: 'csv' }, { format: 'GeoJSON' }, {}],
    },
    'dep-31',
  )!;
  assert.equal(m.id, 'abc');
  assert.equal(m.producer, 'Ville de Toulouse');
  assert.equal(m.description, 'Titre Voir la page gras');
  assert.deepEqual(m.tags, ['a', 'b']);
  assert.deepEqual(m.formats, ['csv', 'geojson']);
  assert.equal(m.resources_count, 4);
  assert.deepEqual(m.territory_ids, ['dep-31']);
  assert.equal(m.published_at, '2026-11-01T00:00:00');
  assert.equal(mapDataset({ id: 'u', title: 'T', page: 'https://www.data.gouv.fr/datasets/u/', last_modified: '2026-07-01T00:00:00', last_update: '2026-12-02T22:56:58' }, null)!.published_at, '2026-12-02T22:56:58', 'last_update prime sur last_modified');
  const v = mapDataset({ id: 'x', slug: 's', title: 'T', owner: { first_name: 'Jeanne', last_name: 'Dupont' }, license: { id: 'lov2' }, description_short: 'Court' }, null)!;
  assert.equal(v.producer, 'Jeanne Dupont');
  assert.equal(v.license, 'lov2');
  assert.equal(v.url, 'https://www.data.gouv.fr/datasets/s/');
  assert.equal(v.description, 'Court');
  assert.deepEqual(v.territory_ids, []);
  assert.equal(mapDataset({ id: 'x' }, null), null);
  assert.equal(mapDataset({ id: 'x', title: 'T', page: 'javascript:1' }, null), null);
});

test('pickTask : jamais traitée > rattrapage en cours > plus ancienne (si > 60 min) ; erreur = attente', () => {
  const now = Date.parse('2026-11-30T12:00:00Z');
  const state: DatagouvState = { jobs: {} };
  assert.equal(pickTask(state, now)?.key, TASKS[0].key);
  for (const t of TASKS) state.jobs[t.key] = { ...emptyTask(), checked_at: '2026-11-30T11:30:00Z', since: '2026-11-01T00:00:00Z' };
  assert.equal(pickTask(state, now), null, 'tout est à jour depuis moins d\'une heure');
  state.jobs[TASKS[5].key].checked_at = '2026-11-30T09:00:00Z';
  state.jobs[TASKS[3].key].checked_at = '2026-11-30T08:00:00Z';
  assert.equal(pickTask(state, now)?.key, TASKS[3].key, 'la plus ancienne d\'abord');
  state.jobs[TASKS[7].key] = { ...emptyTask(), checked_at: '2026-11-30T11:59:00Z', next_page: 4 };
  assert.equal(pickTask(state, now)?.key, TASKS[7].key, 'rattrapage en cours prioritaire');
  state.jobs[TASKS[7].key].error = 'HTTP 500';
  assert.equal(pickTask(state, now)?.key, TASKS[3].key, 'en erreur : on attend avant de réessayer');
});

function dgPage(ids: Array<[string, string]>, next: string | null) {
  return json({ data: ids.map(([id, lm]) => ({ id, slug: id, title: 'Jeu ' + id, page: `https://www.data.gouv.fr/datasets/${id}/`, last_update: lm, last_modified: '2020-01-01T00:00:00', resources: [] })), next_page: next });
}

test('runDatagouvJob : rattrapage page par page puis incrémental', async () => {
  const env: Env = { ...ENV_BASE, SUPABASE_SERVICE_ROLE_KEY: 'k' };
  let stored: DatagouvState | null = null;
  const pages: Record<string, () => Response> = {
    '1': () => dgPage([['d5', '2026-11-05T00:00:00'], ['d4', '2026-11-04T00:00:00']], 'next'),
    '2': () => dgPage([['d3', '2026-11-03T00:00:00']], null),
  };
  handler = (url, init) => {
    if (url.includes('/rest/v1/ingest_state') && (init?.method ?? 'GET') === 'GET') return json(stored ? [{ value: stored }] : []);
    if (url.includes('/rest/v1/ingest_state')) {
      stored = JSON.parse(String(init?.body)).value;
      return new Response(null, { status: 201 });
    }
    if (url.includes('/rpc/ingest_datagouv')) return json(JSON.parse(String(init?.body)).p_items.length);
    if (url.startsWith('https://www.data.gouv.fr/api/1/datasets/')) {
      assert.match(url, /sort=-last_update(&|$)/);
      assert.doesNotMatch(url, /last_modified/);
      assert.ok((init?.headers as Record<string, string>)['X-Fields']);
      return pages[new URL(url).searchParams.get('page')!]();
    }
    return new Response('?', { status: 404 });
  };
  const r1 = await runDatagouvJob(env, globalThis.fetch);
  assert.equal(r1.task, TASKS[0].key);
  assert.equal(r1.pages, 2);
  assert.equal(r1.inserted, 3);
  assert.equal(r1.done, true);
  assert.equal(stored!.jobs[TASKS[0].key].since, '2026-11-05T00:00:00');
  assert.equal(stored!.jobs[TASKS[0].key].next_page, null);

  // Rejouer la même tâche : plus rien de nouveau (curseur) → s'arrête dès le 1er jeu connu
  stored!.jobs[TASKS[0].key].checked_at = '2000-01-01T00:00:00Z';
  for (const t of TASKS.slice(1)) stored!.jobs[t.key] = { ...emptyTask(), checked_at: new Date().toISOString(), since: 'x' };
  calls = [];
  const r2 = await runDatagouvJob(env, globalThis.fetch);
  assert.equal(r2.inserted, 0);
  assert.equal(r2.pages, 1);
  assert.equal(r2.done, true);
  assert.equal(calls.filter((c) => c.url.includes('/rpc/ingest_datagouv')).length, 0);
});

test('runDatagouvJob : erreur → curseur conservé, message enregistré ; 400 sur le masque → réessai sans masque', async () => {
  const env: Env = { ...ENV_BASE, SUPABASE_SERVICE_ROLE_KEY: 'k' };
  let stored: DatagouvState | null = null;
  let masked = 0;
  handler = (url, init) => {
    if (url.includes('/rest/v1/ingest_state') && (init?.method ?? 'GET') === 'GET') return json([]);
    if (url.includes('/rest/v1/ingest_state')) {
      stored = JSON.parse(String(init?.body)).value;
      return new Response(null, { status: 201 });
    }
    if (url.includes('/rpc/ingest_datagouv')) return json(1);
    if ((init?.headers as Record<string, string>)['X-Fields']) {
      masked++;
      return new Response('mask', { status: 400 });
    }
    return dgPage([['d1', '2026-11-01T00:00:00']], null);
  };
  const r = await runDatagouvJob(env, globalThis.fetch);
  assert.equal(masked, 1);
  assert.equal(stored!.no_mask, true);
  assert.equal(r.inserted, 1);
  assert.equal(stored!.jobs[TASKS[0].key].page_size, 10);

  handler = (url, init) => {
    if (url.includes('/rest/v1/ingest_state') && (init?.method ?? 'GET') === 'GET') return json([]);
    if (url.includes('/rest/v1/ingest_state')) {
      stored = JSON.parse(String(init?.body)).value;
      return new Response(null, { status: 201 });
    }
    return new Response('panne', { status: 500 });
  };
  const bad = await runDatagouvJob(env, globalThis.fetch);
  assert.match(bad.error!, /HTTP 500/);
  assert.match(stored!.jobs[TASKS[0].key].error!, /HTTP 500/);
  assert.equal(stored!.jobs[TASKS[0].key].since, null);

  // Réponse énorme → pages réduites
  handler = (url, init) => {
    if (url.includes('/rest/v1/ingest_state') && (init?.method ?? 'GET') === 'GET') return json([]);
    if (url.includes('/rest/v1/ingest_state')) {
      stored = JSON.parse(String(init?.body)).value;
      return new Response(null, { status: 201 });
    }
    return new Response('x'.repeat(500_000));
  };
  const huge = await runDatagouvJob(env, globalThis.fetch);
  assert.match(huge.error!, /volumineuse/);
  assert.equal(stored!.jobs[TASKS[0].key].page_size, 12);
});

// ------------------------------------------------------------------ Worker (HTTP + cron)
test('HTTP : /api/home servi depuis KV puis rafraîchi ; autres /api/* → 404 ; POST → 405', async () => {
  const kv = new MemoryKV();
  const env: Env = { ...ENV_BASE, CACHE: kv };
  const snap = { generated_at: new Date().toISOString(), counts: { articles: 1, datasets: 2, threats: 3, critical: 0 }, latest_threats: [], latest_articles: [] };
  handler = (url) => (url.includes('/rpc/home_snapshot') ? json(snap) : new Response('?', { status: 404 }));

  const r1 = await worker.fetch(new Request('https://x.fr/api/home'), env);
  assert.equal(r1.status, 200);
  assert.deepEqual(await r1.json(), snap);
  assert.match(r1.headers.get('cache-control')!, /max-age=60/);
  // Sans secret : clé publique utilisée
  assert.equal((calls[0].init?.headers as Record<string, string>).apikey, 'sb_publishable_x');
  assert.equal(kv.puts, 1);

  // Frais : aucun appel supplémentaire
  const n = calls.length;
  await worker.fetch(new Request('https://x.fr/api/home'), env);
  assert.equal(calls.length, n);

  // Cron d'accueil : snapshot identique → pas de nouvelle écriture KV
  await runScheduled(CRON_HOME, env);
  assert.equal(kv.puts, 1);

  assert.equal((await worker.fetch(new Request('https://x.fr/api/autre'), env)).status, 404);
  assert.equal((await worker.fetch(new Request('https://x.fr/api/home', { method: 'POST' }), env)).status, 405);

  // Base indisponible, KV vide → 503 ; KV périmé → servi quand même
  const empty: Env = { ...ENV_BASE, CACHE: new MemoryKV() };
  handler = () => new Response('panne', { status: 500 });
  assert.equal((await worker.fetch(new Request('https://x.fr/api/home'), empty)).status, 503);
  const stale = new MemoryKV();
  stale.store.set('home:v1', JSON.stringify({ ...snap, generated_at: '2020-01-01T00:00:00Z' }));
  const rs = await worker.fetch(new Request('https://x.fr/api/home'), { ...ENV_BASE, CACHE: stale });
  assert.equal(rs.status, 200);
});

test('HTTP : hors /api → site statique (ASSETS)', async () => {
  const env: Env = { ...ENV_BASE, ASSETS: { fetch: async () => new Response('page') } };
  assert.equal(await (await worker.fetch(new Request('https://x.fr/search/'), env)).text(), 'page');
});

test('cron : sans secret, la collecte est ignorée (aucun appel réseau) ; une panne ne propage pas d\'exception', async () => {
  await runScheduled(CRON_FEEDS, { ...ENV_BASE });
  assert.equal(calls.length, 0);
  handler = () => new Response('panne', { status: 500 });
  await runScheduled(CRON_FEEDS, { ...ENV_BASE, SUPABASE_SERVICE_ROLE_KEY: 'k' }); // ne doit pas lever
  await runScheduled('* * * * *', { ...ENV_BASE, SUPABASE_SERVICE_ROLE_KEY: 'k' });
});

test('le cron de purge enchaîne les lots jusqu\'à épuisement', async () => {
  let n = 0;
  handler = () => json(n++ < 2 ? { articles: 5000, threats: 0, search_history: 0 } : { articles: 0, threats: 0, search_history: 0 });
  await runScheduled('30 3 * * 1', { ...ENV_BASE, SUPABASE_SERVICE_ROLE_KEY: 'k' });
  assert.equal(calls.length, 3);
});
