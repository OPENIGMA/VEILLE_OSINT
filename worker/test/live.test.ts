import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { clearLiveCache, handleDatagouvLive, normalizeDetail, normalizePreview } from '../datagouv-live.ts';
import worker from '../index.ts';
import type { Env } from '../types.ts';

const RID = '1c5075ec-7ce1-49cb-ab89-94f507812daf';
const req = (path: string) => new Request('https://site.test' + path);
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });

let calls: Array<{ url: string; headers: Record<string, string> }> = [];
function fake(handler: (url: string, headers: Record<string, string>) => Response): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url, headers });
    return handler(url, headers);
  }) as typeof fetch;
}
beforeEach(() => {
  calls = [];
  clearLiveCache();
});

const DATASET = {
  id: 'abc123', slug: 'equipements-sportifs', title: 'Équipements sportifs', description_short: 'Recensement',
  description: '# Titre\n\nVoir [la source](https://x.fr) pour **plus** de détails.',
  organization: { name: 'Ministère des Sports', page: 'https://www.data.gouv.fr/organizations/min-sports/' },
  tags: ['sport', 'equipement'], license: 'lov2', frequency: 'monthly', page: 'https://www.data.gouv.fr/datasets/equipements-sportifs/',
  created_at: '2025-01-01T00:00:00', last_modified: '2026-11-01T00:00:00',
  resources: [
    { id: RID, title: 'Liste complète', format: 'CSV', url: 'https://static.data.gouv.fr/x.csv', filesize: 1234, description: 'Toutes les lignes' },
    { id: 'pas-un-uuid', title: 'Doc', format: 'pdf', url: 'javascript:alert(1)', latest: 'https://www.data.gouv.fr/fr/datasets/r/zzz' },
    { id: '2c5075ec-7ce1-49cb-ab89-94f507812daf', title: 'Classeur', format: 'XLSX', url: 'https://static.data.gouv.fr/y.xlsx' },
  ],
};

test('search : paramètres validés, masque X-Fields, réponse normalisée, mise en cache', async () => {
  const f = fake((url) => {
    assert.ok(url.startsWith('https://www.data.gouv.fr/api/1/datasets/?'));
    return json({ data: [DATASET, { id: 'x' }], next_page: 'https://next', total: 321 });
  });
  const r = await handleDatagouvLive(req('/api/datagouv/search?q=%C3%A9quipements%20sportifs&page=2&page_size=999&format=CSV&sort=-last_modified'), f);
  assert.equal(r.status, 200);
  const b = await r.json();
  assert.equal(b.total, 321);
  assert.equal(b.page, 2);
  assert.equal(b.page_size, 20, 'page_size plafonné à 20');
  assert.equal(b.has_next, true);
  assert.equal(b.items.length, 1, 'élément invalide ignoré');
  assert.equal(b.items[0].title, 'Équipements sportifs');
  assert.deepEqual(b.items[0].formats, ['csv', 'pdf', 'xlsx']);
  const u = new URL(calls[0].url);
  assert.equal(u.searchParams.get('q'), 'équipements sportifs');
  assert.equal(u.searchParams.get('format'), 'csv');
  assert.equal(u.searchParams.get('sort'), '-last_update', "ancien tri '-last_modified' converti (sinon HTTP 400 chez data.gouv.fr)");
  assert.equal(u.searchParams.get('page_size'), '20');
  assert.ok(calls[0].headers['X-Fields']);
  assert.match(r.headers.get('cache-control')!, /max-age=300/);

  // même requête : servie par le cache mémoire (aucun nouvel appel amont)
  const r2 = await handleDatagouvLive(req('/api/datagouv/search?q=%C3%A9quipements%20sportifs&page=2&page_size=999&format=CSV&sort=-last_modified'), f);
  assert.equal(r2.headers.get('x-cache'), 'HIT');
  assert.equal(calls.length, 1);
});

test('search : paramètres hostiles ignorés ; masque refusé → réessai sans masque', async () => {
  let n = 0;
  const f = fake((_u, h) => {
    n++;
    if (h['X-Fields']) return new Response('bad mask', { status: 400 });
    return json({ data: [], next_page: null, total: 0 });
  });
  const r = await handleDatagouvLive(req('/api/datagouv/search?sort=DROP%20TABLE&format=../../etc&page=abc&host=evil.com&url=http://evil.com'), f);
  assert.equal(r.status, 200);
  assert.equal(n, 2);
  const u = new URL(calls[1].url);
  assert.equal(u.hostname, 'www.data.gouv.fr');
  assert.equal(u.searchParams.get('sort'), null);
  assert.equal(u.searchParams.get('format'), null);
  assert.equal(u.searchParams.get('page'), '1');
  assert.equal(u.searchParams.get('host'), null);
});

test('search : data.gouv.fr en panne → 502 sans fuite d\'information', async () => {
  const r = await handleDatagouvLive(req('/api/datagouv/search?q=x'), fake(() => new Response('boom', { status: 503 })));
  assert.equal(r.status, 502);
  assert.match((await r.json()).error, /HTTP 503/);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const t = await handleDatagouvLive(req('/api/datagouv/search?q=y'), (async () => {
    throw new Error('réseau');
  }) as typeof fetch);
  assert.equal(t.status, 502);
  const big = await handleDatagouvLive(req('/api/datagouv/search?q=z'), fake(() => new Response('x'.repeat(700_000))));
  assert.equal(big.status, 502);
});

test('dataset : identifiant validé, fiche complète, fichiers (liens sûrs, aperçu possible seulement CSV/XLSX avec UUID)', async () => {
  const f = fake(() => json(DATASET));
  const r = await handleDatagouvLive(req('/api/datagouv/dataset?id=abc123'), f);
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.equal(d.title, 'Équipements sportifs');
  assert.equal(d.producer, 'Ministère des Sports');
  assert.equal(d.producer_url, 'https://www.data.gouv.fr/organizations/min-sports/');
  assert.equal(d.description, 'Titre Voir la source pour plus de détails.');
  assert.equal(d.resources_count, 3);
  assert.equal(d.resources[0].previewable, true);
  assert.equal(d.resources[0].format, 'csv');
  assert.equal(d.resources[0].filesize, 1234);
  assert.equal(d.resources[1].previewable, false);
  assert.equal(d.resources[1].url, 'https://www.data.gouv.fr/fr/datasets/r/zzz', 'javascript: refusé, lien permanent utilisé');
  assert.equal(d.resources[1].id, null);
  assert.equal(d.resources[2].previewable, true);
  assert.equal(calls[0].url, 'https://www.data.gouv.fr/api/1/datasets/abc123/');

  for (const bad of ['', '../x', 'a/b', 'a b', 'x'.repeat(101), 'a?b=1']) {
    const rr = await handleDatagouvLive(req('/api/datagouv/dataset?id=' + encodeURIComponent(bad)), f);
    assert.equal(rr.status, 400, bad);
  }
  assert.equal(calls.length, 1, 'aucun appel amont pour un identifiant invalide');

  const nf = await handleDatagouvLive(req('/api/datagouv/dataset?id=inconnu'), fake(() => new Response('nf', { status: 404 })));
  assert.equal(nf.status, 404);
});

test('preview : UUID obligatoire, URL fixe de l\'API tabulaire, lignes normalisées', async () => {
  const f = fake(() =>
    json({ data: [{ __id: 1, nom: 'Stade', n: 5, o: null, x: { a: 1 }, long: 'z'.repeat(500) }, { __id: 2, nom: 'Gymnase', extra: true }], meta: { page: 1, page_size: 20, total: 4321 } }),
  );
  const r = await handleDatagouvLive(req(`/api/datagouv/preview?rid=${RID}&page=1&page_size=999`), f);
  assert.equal(r.status, 200);
  const b = await r.json();
  assert.deepEqual(b.columns, ['nom', 'n', 'o', 'x', 'long', 'extra']);
  assert.deepEqual(b.rows[0].slice(0, 4), ['Stade', '5', '', '{"a":1}']);
  assert.equal(b.rows[0][4].length, 200);
  assert.equal(b.rows[1][5], 'true');
  assert.equal(b.total, 4321);
  assert.equal(calls[0].url, `https://tabular-api.data.gouv.fr/api/resources/${RID}/data/?page=1&page_size=50`);

  for (const bad of ['', 'abc', '../../etc/passwd', RID + '/x', 'http://evil.com']) {
    assert.equal((await handleDatagouvLive(req('/api/datagouv/preview?rid=' + encodeURIComponent(bad)), f)).status, 400, bad);
  }
  const nf = await handleDatagouvLive(req(`/api/datagouv/preview?rid=2c5075ec-7ce1-49cb-ab89-94f507812daf`), fake(() => new Response('', { status: 404 })));
  assert.equal(nf.status, 404);
  assert.match((await nf.json()).error, /aperçu indisponible/);
});

test('normalisations tolérantes', () => {
  assert.equal(normalizeDetail({}), null);
  assert.equal(normalizePreview(null), null);
  assert.equal(normalizePreview({ nope: 1 }), null);
  assert.deepEqual(normalizePreview({ data: [] })?.rows, []);
});

test('Worker : /api/datagouv/* routé ; méthodes non GET refusées ; route inconnue → 404', async () => {
  const env: Env = { SUPABASE_URL: 'https://p.supabase.co', SUPABASE_ANON_KEY: 'k' };
  const real = globalThis.fetch;
  globalThis.fetch = fake(() => json({ data: [], next_page: null, total: 0 }));
  try {
    assert.equal((await worker.fetch(req('/api/datagouv/search?q=a'), env)).status, 200);
    assert.equal((await worker.fetch(new Request('https://site.test/api/datagouv/search', { method: 'POST' }), env)).status, 405);
    assert.equal((await worker.fetch(req('/api/datagouv/autre'), env)).status, 404);
  } finally {
    globalThis.fetch = real;
  }
});
