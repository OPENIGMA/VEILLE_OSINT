import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanText, decodeEntities, looksLikeFeed, normalizeUrl, parseFeed, urlFingerprint } from '../rss.ts';

const BASE = 'https://exemple.fr/rss.xml';

const RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:content="http://purl.org/rss/1.0/modules/content/">
<channel><title>Flux</title><link>https://exemple.fr/</link>
<item>
  <title><![CDATA[Grève à la SNCF : « le trafic perturbé » & plus]]></title>
  <link>https://exemple.fr/articles/greve?utm_source=rss&amp;utm_medium=feed&amp;id=42#haut</link>
  <description><![CDATA[<p>Le <b>trafic</b> est <a href="x">perturbé</a>.</p><script>alert(1)</script>]]></description>
  <dc:creator>Jeanne Dupont</dc:creator>
  <pubDate>Mon, 23 Nov 2026 08:30:00 +0100</pubDate>
  <guid isPermaLink="false">abc</guid>
</item>
<item>
  <title>Titre avec &eacute; entit&eacute;s</title>
  <link>/relatif/page</link>
  <description>&lt;p&gt;HTML &lt;em&gt;échappé&lt;/em&gt; &amp;amp; décodé&lt;/p&gt;</description>
  <author>redaction@exemple.fr (La Rédaction)</author>
  <enclosure url="https://exemple.fr/a.mp3" type="audio/mpeg" length="1"/>
</item>
<item><title>Sans lien</title><description>x</description></item>
<item><title></title><link>https://exemple.fr/sans-titre</link></item>
<item><title>Lien guid</title><guid>https://exemple.fr/par-guid</guid><content:encoded><![CDATA[<p>Contenu long</p>]]></content:encoded></item>
<item><title>Protocole refusé</title><link>javascript:alert(1)</link></item>
<item><title>Doublon</title><link>https://exemple.fr/articles/greve?id=42</link></item>
<item><title>Vidéo</title><link>https://exemple.fr/v</link><enclosure url="https://x/v.mp4" type="video/mp4"/></item>
<item><title>Tronqué</title><link>https://exemple.fr/tronque</link>`;

test('RSS 2.0 : CDATA, entités, liens relatifs, suivi retiré, doublons, tronqué', () => {
  const items = parseFeed(RSS, BASE);
  assert.deepEqual(
    items.map((i) => i.url),
    [
      'https://exemple.fr/articles/greve?id=42',
      'https://exemple.fr/relatif/page',
      'https://exemple.fr/par-guid',
      'https://exemple.fr/v',
    ],
  );
  const [a, b, c, d] = items;
  assert.equal(a.title, 'Grève à la SNCF : « le trafic perturbé » & plus');
  assert.equal(a.excerpt, 'Le trafic est perturbé .');
  assert.equal(a.author, 'Jeanne Dupont');
  assert.equal(a.published_at, '2026-11-23T07:30:00.000Z');
  assert.equal(a.content_type, 'article');
  assert.equal(b.title, 'Titre avec é entités');
  assert.equal(b.excerpt, 'HTML échappé & décodé');
  assert.equal(b.author, 'La Rédaction');
  assert.equal(b.content_type, 'podcast');
  assert.equal(c.excerpt, 'Contenu long');
  assert.equal(d.content_type, 'video');
});

const ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"><title>A</title>
<link href="https://exemple.fr/feed" rel="self"/>
<entry><title type="html">Entrée &lt;b&gt;un&lt;/b&gt;</title>
  <link rel="self" href="https://exemple.fr/self"/>
  <link rel="alternate" href="https://exemple.fr/e1"/>
  <updated>2026-11-20T10:00:00Z</updated>
  <author><name>Paul</name><email>p@x.fr</email></author>
  <summary>Résumé</summary></entry>
<entry><title>Entrée deux</title><link href="/e2"/><published>2026-11-19T10:00:00Z</published>
  <content type="html">&lt;p&gt;Corps&lt;/p&gt;</content></entry>
<entry><title>Sans lien</title></entry>
</feed>`;

test('Atom : lien alternate, auteur imbriqué, dates, contenu', () => {
  const items = parseFeed(ATOM, BASE);
  assert.equal(items.length, 2);
  assert.equal(items[0].url, 'https://exemple.fr/e1');
  assert.equal(items[0].title, 'Entrée un');
  assert.equal(items[0].author, 'Paul');
  assert.equal(items[0].excerpt, 'Résumé');
  assert.equal(items[0].published_at, '2026-11-20T10:00:00.000Z');
  assert.equal(items[1].url, 'https://exemple.fr/e2');
  assert.equal(items[1].excerpt, 'Corps');
});

test('RDF/RSS 1.0 et dc:date', () => {
  const rdf = `<rdf:RDF xmlns:rdf="x" xmlns="y" xmlns:dc="z"><item rdf:about="u"><title>T</title><link>https://exemple.fr/r</link><dc:date>2026-01-02T03:04:05Z</dc:date></item></rdf:RDF>`;
  const [i] = parseFeed(rdf, BASE);
  assert.equal(i.published_at, '2026-01-02T03:04:05.000Z');
});

test('dates : future plafonnée, illisible ou trop ancienne → null', () => {
  const mk = (d: string) => `<rss><channel><item><title>t</title><link>https://e.fr/x</link><pubDate>${d}</pubDate></item></channel></rss>`;
  const future = parseFeed(mk('Fri, 01 Jan 2999 00:00:00 GMT'), BASE)[0].published_at!;
  assert.ok(Date.parse(future) <= Date.now());
  assert.equal(parseFeed(mk('pas une date'), BASE)[0].published_at, null);
  assert.equal(parseFeed(mk('Mon, 01 Jan 1970 00:00:00 GMT'), BASE)[0].published_at, null);
});

test('plafond de 40 éléments, entrées vides et non-flux', () => {
  const many = '<rss><channel>' + Array.from({ length: 100 }, (_, i) => `<item><title>t${i}</title><link>https://e.fr/${i}</link></item>`).join('') + '</channel></rss>';
  assert.equal(parseFeed(many, BASE).length, 40);
  assert.deepEqual(parseFeed('', BASE), []);
  assert.deepEqual(parseFeed('<html><body>Pas un flux</body></html>', BASE), []);
  assert.deepEqual(parseFeed('<rss><channel><items></items></channel></rss>', BASE), []);
});

test('normalizeUrl : refuse les schémas dangereux, identifiants et URL géantes', () => {
  assert.equal(normalizeUrl('javascript:alert(1)', BASE), null);
  assert.equal(normalizeUrl('data:text/html,x', BASE), null);
  assert.equal(normalizeUrl('ftp://x.fr/a', BASE), null);
  assert.equal(normalizeUrl('https://user:pw@x.fr/a', BASE), null);
  assert.equal(normalizeUrl('https://x.fr/' + 'a'.repeat(2100), BASE), null);
  assert.equal(normalizeUrl('https://x.fr/a?fbclid=1&q=2&xtor=AD', BASE), 'https://x.fr/a?q=2');
  assert.equal(normalizeUrl('  https://x.fr/a#frag ', BASE), 'https://x.fr/a');
  assert.equal(normalizeUrl(null, BASE), null);
});

test('cleanText : HTML cassé, scripts, espaces, troncature', () => {
  assert.equal(cleanText('<p>a</p>  <p>b', 100), 'a b');
  assert.equal(cleanText('x <script>evil()</script> y', 100), 'x y');
  assert.equal(cleanText('a'.repeat(50), 10).length, 10);
  assert.equal(cleanText(null, 10), '');
  assert.equal(decodeEntities('&#233;&#x41;&unknown;&#0;'), 'éA&unknown; ');
});

test('empreinte stable et looksLikeFeed', () => {
  assert.equal(urlFingerprint('https://e.fr/a'), urlFingerprint('https://e.fr/a'));
  assert.notEqual(urlFingerprint('https://e.fr/a'), urlFingerprint('https://e.fr/b'));
  assert.ok(looksLikeFeed(RSS) && looksLikeFeed(ATOM));
  assert.ok(!looksLikeFeed('<!doctype html><html></html>'));
});

test('performance : gros flux (400 Ko, 40 éléments) bien sous la limite de 10 ms', () => {
  const desc = 'Lorem <b>ipsum</b> dolor sit amet &amp; consectetur. '.repeat(160);
  const big =
    '<?xml version="1.0"?><rss version="2.0"><channel>' +
    Array.from(
      { length: 40 },
      (_, i) => `<item><title>Titre ${i} avec des mots</title><link>https://exemple.fr/a/${i}?utm_source=x</link><description><![CDATA[${desc}]]></description><pubDate>Mon, 23 Nov 2026 08:30:00 GMT</pubDate></item>`,
    ).join('') +
    '</channel></rss>';
  assert.ok(big.length > 300_000);
  for (let i = 0; i < 5; i++) parseFeed(big, BASE); // échauffement JIT
  const runs = 20;
  const t0 = performance.now();
  for (let i = 0; i < runs; i++) parseFeed(big, BASE);
  const ms = (performance.now() - t0) / runs;
  console.log(`   analyse d'un flux de ${Math.round(big.length / 1000)} Ko : ${ms.toFixed(2)} ms`);
  assert.ok(ms < 5, `trop lent : ${ms} ms`);
});
