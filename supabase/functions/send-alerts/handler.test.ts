import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from './handler.ts';
import { renderEmail, esc, oneLine, safeUrl, countLabel, type AlertPayload } from './render.ts';

const ALERT: AlertPayload = {
  alert_id: 'a1e00000-0000-0000-0000-000000000001',
  name: 'Cyber <Occitanie>\r\nBcc: pirate@evil.test',
  email: 'alice@example.org',
  frequency: 'quotidienne',
  run_at: '2026-12-01T10:00:00Z',
  total: 3,
  has_more: false,
  items: [
    { kind: 'threat', id: '1', title: 'Rançongiciel <script>alert(1)</script>', url: 'https://cert.test/a?x=1&y=2', source: 'CERT & co', published_at: '2026-11-30T09:00:00Z', snippet: 'Détail "important"' },
    { kind: 'article', id: '2', title: 'Article piégé', url: 'javascript:alert(1)', source: null, published_at: null, snippet: null },
    { kind: 'dataset', id: '3', title: 'Jeu de données', url: 'https://data.test/x', source: 'Ministère', published_at: 'pas une date', snippet: null },
  ],
};

type Call = { url: string; init: RequestInit };
function setup(opts: { claim?: Response; resend?: (n: number) => Response; env?: Record<string, string | undefined> } = {}) {
  const calls: Call[] = [];
  let sends = 0;
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init: init ?? {} });
    if (url.includes('/rpc/claim_due_alerts')) return opts.claim ?? new Response(JSON.stringify([ALERT]), { status: 200 });
    if (url.includes('/rpc/report_alert_results')) return new Response('1', { status: 200 });
    if (url === 'https://api.resend.com/emails') return (opts.resend ?? (() => new Response('{"id":"x"}', { status: 200 })))(++sends);
    throw new Error('appel inattendu ' + url);
  }) as typeof fetch;
  const env: Record<string, string | undefined> = { SUPABASE_URL: 'https://p.supabase.co', RESEND_API_KEY: 're_test', ...opts.env };
  return { calls, deps: { env: (k: string) => env[k], fetch: f } };
}
const post = (key: string | null = 'sb_secret_x') =>
  new Request('https://fn.test/send-alerts', { method: 'POST', headers: key ? { apikey: key } : {} });

test('rendu : échappement HTML, liens sûrs, sujet sans retour à la ligne', () => {
  const m = renderEmail(ALERT, 'https://site.test/');
  assert.ok(!/[\r\n]/.test(m.subject), 'sujet sur une ligne');
  assert.match(m.subject, /3 nouveaux résultats/);
  assert.ok(!m.html.includes('<script>'), 'script échappé');
  assert.ok(m.html.includes('&lt;script&gt;'));
  assert.ok(m.html.includes('href="https://cert.test/a?x=1&amp;y=2"'), 'esperluette échappée dans le lien');
  assert.ok(!m.html.includes('javascript:'), 'lien javascript: supprimé');
  assert.ok(m.html.includes('https://site.test/alerts/'), 'lien de gestion');
  assert.ok(m.text.includes('https://site.test/alerts/'));
  assert.ok(!m.text.includes('javascript:'));
  assert.ok(m.html.includes('lang="fr"'));
  assert.ok(m.html.includes('Détail &quot;important&quot;'));
  assert.ok(!/pas une date/.test(m.html), 'date invalide ignorée');
});

test('rendu : pluriel, « + » si plus de résultats, adresse du site invalide → valeur par défaut', () => {
  assert.equal(countLabel(1, false), '1 nouveau résultat');
  assert.equal(countLabel(50, true), '50+ nouveaux résultats');
  const m = renderEmail({ ...ALERT, total: 50, has_more: true }, 'ftp://mauvais');
  assert.ok(m.html.includes('https://veille-osint.openigma-ares.workers.dev/alerts/'));
  assert.ok(m.html.includes('plus récents sont listés'));
  assert.equal(esc(`<>&"'`), '&lt;&gt;&amp;&quot;&#39;');
  assert.equal(oneLine('a\r\nb\u0000c', 10), 'a b c');
  assert.equal(safeUrl('data:text/html,x'), null);
  assert.equal(safeUrl('http://ok.test/'), 'http://ok.test/');
});

test('méthode autre que POST, clé absente ou configuration manquante', async () => {
  const s = setup();
  assert.equal((await handleRequest(new Request('https://fn.test/', { method: 'GET' }), s.deps)).status, 405);
  assert.equal((await handleRequest(post(null), s.deps)).status, 401);
  assert.equal((await handleRequest(post('a b'), s.deps)).status, 401, 'clé avec espace refusée');
  const s2 = setup({ env: { SUPABASE_URL: undefined } });
  assert.equal((await handleRequest(post(), s2.deps)).status, 500);
  assert.equal(s.calls.length, 0, 'aucun appel sortant');
});

test('clé refusée par la base (non service_role) → 401, aucun e-mail', async () => {
  for (const status of [401, 403, 404]) {
    const s = setup({ claim: new Response('{"message":"permission denied"}', { status }) });
    const r = await handleRequest(post('sb_publishable_xxx'), s.deps);
    assert.equal(r.status, 401);
    assert.ok(!s.calls.some((c) => c.url.includes('resend')));
  }
});

test('sans fournisseur d\'envoi : autorisation vérifiée, 0 alerte réservée, rien d\'envoyé', async () => {
  const s = setup({ env: { RESEND_API_KEY: undefined }, claim: new Response('[]', { status: 200 }) });
  const r = await handleRequest(post(), s.deps);
  assert.equal(r.status, 200);
  const b = await r.json();
  assert.equal(b.status, 'skipped');
  assert.deepEqual(JSON.parse(String(s.calls[0].init.body)), { p_limit: 0 });
  assert.equal(s.calls.length, 1);
});

test('envoi nominal : e-mail Resend, rapport « sent », réponse sans adresse e-mail', async () => {
  const s = setup();
  const r = await handleRequest(post('eyJ.legacy.key'), s.deps);
  const text = await r.text();
  assert.equal(r.status, 200);
  assert.ok(!text.includes('alice@example.org'), 'aucune adresse dans la réponse');
  const b = JSON.parse(text);
  assert.deepEqual({ claimed: b.claimed, sent: b.sent, failed: b.failed }, { claimed: 1, sent: 1, failed: 0 });

  const claim = s.calls[0];
  assert.deepEqual(JSON.parse(String(claim.init.body)), { p_limit: 20 });
  assert.equal((claim.init.headers as Record<string, string>).Authorization, 'Bearer eyJ.legacy.key', 'ancienne clé JWT : aussi en Bearer');

  const send = s.calls[1];
  const h = send.init.headers as Record<string, string>;
  assert.equal(h.Authorization, 'Bearer re_test');
  assert.equal(h['Idempotency-Key'], `alert-${ALERT.alert_id}-${ALERT.run_at}`);
  const body = JSON.parse(String(send.init.body));
  assert.deepEqual(body.to, ['alice@example.org']);
  assert.equal(body.from, 'Veille OSINT <onboarding@resend.dev>');
  assert.ok(!/[\r\n]/.test(body.subject));

  const rep = JSON.parse(String(s.calls[2].init.body));
  assert.deepEqual(rep, [{ alert_id: ALERT.alert_id, run_at: ALERT.run_at, status: 'sent' }]);
});

test('nouvelles clés sb_… : en-tête apikey seul', async () => {
  const s = setup();
  await handleRequest(post('sb_secret_abc'), s.deps);
  assert.equal((s.calls[0].init.headers as Record<string, string>).Authorization, undefined);
});

test('échec du fournisseur : rapporté en erreur, sans adresse ; 429 interrompt le lot', async () => {
  const many = [1, 2, 3].map((i) => ({ ...ALERT, alert_id: `a1e00000-0000-0000-0000-00000000000${i}`, email: `u${i}@example.org` }));
  const s = setup({
    claim: new Response(JSON.stringify(many), { status: 200 }),
    resend: (n) => (n === 1 ? new Response('{}', { status: 200 }) : new Response('{"message":"quota"}', { status: 429 })),
  });
  const r = await handleRequest(post(), s.deps);
  const b = await r.json();
  assert.deepEqual({ sent: b.sent, failed: b.failed }, { sent: 1, failed: 2 });
  assert.equal(s.calls.filter((c) => c.url.includes('resend')).length, 2, 'le troisième courriel n\'est pas tenté');
  const rep = JSON.parse(String(s.calls[s.calls.length - 1].init.body));
  assert.deepEqual(rep.map((x: { status: string }) => x.status), ['sent', 'error', 'error']);
  assert.equal(rep[1].error, 'fournisseur : HTTP 429');
  assert.equal(rep[2].error, 'limite du fournisseur');
  assert.ok(!JSON.stringify(rep).includes('@'), 'aucune adresse dans le rapport');
});

test('fournisseur injoignable, expéditeur personnalisé, aucune alerte à envoyer', async () => {
  const s = setup({ env: { ALERT_FROM: 'Veille <alertes@exemple.fr>' } });
  const orig = s.deps.fetch;
  s.deps.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes('resend')) throw new Error('réseau');
    return orig(input, init);
  }) as typeof fetch;
  const b = await (await handleRequest(post(), s.deps)).json();
  assert.equal(b.failed, 1);
  const none = setup({ claim: new Response('[]', { status: 200 }), env: { ALERT_FROM: 'Veille <alertes@exemple.fr>' } });
  const nb = await (await handleRequest(post(), none.deps)).json();
  assert.deepEqual({ claimed: nb.claimed, sent: nb.sent }, { claimed: 0, sent: 0 });
  assert.equal(none.calls.length, 1, 'ni envoi ni rapport quand il n\'y a rien');
});
