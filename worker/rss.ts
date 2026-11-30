// Analyseur RSS 2.0 / Atom / RDF volontairement minimal.
//
// Pourquoi pas un vrai analyseur XML ? Le plan gratuit de Cloudflare limite
// chaque exécution à 10 ms de temps processeur. On parcourt donc le texte avec
// indexOf, élément par élément, sans construire d'arbre. Pas d'analyseur XML =
// pas d'entités externes (XXE) ni d'« explosion » d'entités.

import type { FeedItem } from './types.ts';

export const MAX_ITEMS_PER_FEED = 40;
const MAX_ITEM_CHARS = 20000;

const TRACKING_PARAM = /^(utm_|fbclid$|gclid$|mc_|xtor$|at_|cmpid$|ocid$|ref$|ref_)/i;

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  laquo: '«', raquo: '»', hellip: '…', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘',
  rdquo: '”', ldquo: '“', euro: '€', eacute: 'é', egrave: 'è', agrave: 'à', ecirc: 'ê',
  ccedil: 'ç', ocirc: 'ô', icirc: 'î', ucirc: 'û', acirc: 'â',
};

export function decodeEntities(s: string): string {
  if (s.indexOf('&') === -1) return s;
  return s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      if (!Number.isFinite(code) || code < 32 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return ' ';
      return String.fromCodePoint(code);
    }
    return NAMED_ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Déballe les sections CDATA (sans expression régulière : plus rapide). */
function unwrapCdata(s: string): string {
  let out = '';
  let i = 0;
  for (;;) {
    const a = s.indexOf('<![CDATA[', i);
    if (a === -1) return out + s.slice(i);
    out += s.slice(i, a);
    const b = s.indexOf(']]>', a + 9);
    if (b === -1) return out + s.slice(a + 9);
    out += s.slice(a + 9, b);
    i = b + 3;
  }
}

/** Retire les balises (et le contenu des <script>/<style>) par simple parcours. */
function stripTags(s: string): string {
  let out = '';
  let i = 0;
  for (;;) {
    const a = s.indexOf('<', i);
    if (a === -1) return out + s.slice(i);
    out += s.slice(i, a) + ' ';
    const head = s.slice(a + 1, a + 8).toLowerCase();
    let skipTo = -1;
    if (head.startsWith('script') || head.startsWith('style')) {
      const name = head.startsWith('script') ? 'script' : 'style';
      const close = s.toLowerCase().indexOf('</' + name, a);
      skipTo = close === -1 ? s.length : s.indexOf('>', close);
    }
    const b = skipTo !== -1 ? skipTo : s.indexOf('>', a);
    if (b === -1) return out;
    i = b + 1;
  }
}

/** Texte brut propre : CDATA déballé, HTML retiré, entités décodées, espaces réduits. */
export function cleanText(raw: string | null, max: number): string {
  if (!raw) return '';
  // L'extrait ne dépasse pas 600 caractères : inutile d'analyser davantage (temps processeur limité)
  let s = raw.length > 2500 ? raw.slice(0, 2500) : raw;
  const wasCdata = s.indexOf('<![CDATA[') !== -1;
  if (wasCdata) s = unwrapCdata(s);
  else s = decodeEntities(s);
  if (s.indexOf('<') !== -1) s = stripTags(s);
  // Après retrait des balises : « &amp;amp; » (HTML échappé dans le XML) devient « & »
  s = decodeEntities(s);
  s = s.replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
}

/** Contenu brut du premier élément <name>…</name> (ou null). */
export function tagContent(block: string, name: string, from = 0): string | null {
  const open = '<' + name;
  let i = block.indexOf(open, from);
  while (i !== -1) {
    const c = block.charCodeAt(i + open.length);
    // le nom doit se terminer ici : espace, > ou /
    if (c === 62 || c === 47 || c === 32 || c === 10 || c === 13 || c === 9) break;
    i = block.indexOf(open, i + open.length);
  }
  if (i === -1) return null;
  const gt = block.indexOf('>', i);
  if (gt === -1) return null;
  if (block.charCodeAt(gt - 1) === 47) return ''; // <name ... />
  const end = block.indexOf('</' + name + '>', gt);
  return end === -1 ? null : block.slice(gt + 1, end);
}

/** Valeur d'un attribut dans une balise ouvrante (ex. href dans <link href="…" />). */
export function attrValue(tag: string, attr: string): string | null {
  for (const q of ['"', "'"]) {
    const key = ' ' + attr + '=' + q;
    const i = tag.indexOf(key);
    if (i !== -1) {
      const start = i + key.length;
      const end = tag.indexOf(q, start);
      if (end !== -1) return decodeEntities(tag.slice(start, end));
    }
  }
  return null;
}

/** Toutes les balises ouvrantes <name …> d'un bloc. */
function openingTags(block: string, name: string): string[] {
  const out: string[] = [];
  const open = '<' + name;
  let i = block.indexOf(open);
  while (i !== -1 && out.length < 12) {
    const c = block.charCodeAt(i + open.length);
    const gt = block.indexOf('>', i);
    if (gt === -1) break;
    if (c === 62 || c === 47 || c === 32 || c === 10 || c === 13 || c === 9) out.push(block.slice(i, gt + 1));
    i = block.indexOf(open, gt);
  }
  return out;
}

/** URL absolue http(s) sans fragment ni paramètres de suivi, ou null. */
export function normalizeUrl(raw: string | null, base: string): string | null {
  if (!raw) return null;
  const t = decodeEntities(raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).trim();
  if (!t || t.length > 2000) return null;
  let u: URL;
  try {
    u = new URL(t, base);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  u.hash = '';
  if (u.search) {
    for (const k of Array.from(u.searchParams.keys())) if (TRACKING_PARAM.test(k)) u.searchParams.delete(k);
  }
  const s = u.toString();
  return s.length <= 2000 ? s : null;
}

function parseDate(raw: string | null): string | null {
  if (!raw) return null;
  const t = Date.parse(cleanText(raw, 60));
  if (!Number.isFinite(t)) return null;
  if (t < Date.UTC(2000, 0, 1)) return null;
  // Date dans le futur : plafonnée à maintenant (la base le fait aussi)
  return new Date(Math.min(t, Date.now())).toISOString();
}

function parseAuthor(block: string): string | null {
  const raw = tagContent(block, 'dc:creator') ?? tagContent(block, 'author');
  if (!raw) return null;
  const name = tagContent(raw, 'name');
  let a = cleanText(name ?? raw, 200);
  const paren = /\(([^)]+)\)/.exec(a); // « mail@x.fr (Jeanne Dupont) »
  if (paren) a = paren[1];
  return a && a.indexOf('@') === -1 ? a : null;
}

function itemUrl(block: string, atom: boolean, base: string): string | null {
  if (atom) {
    const links = openingTags(block, 'link');
    let best: string | null = null;
    for (const tag of links) {
      const rel = attrValue(tag, 'rel');
      const href = attrValue(tag, 'href');
      if (!href) continue;
      if (!rel || rel === 'alternate') return normalizeUrl(href, base);
      best = best ?? href;
    }
    return normalizeUrl(best, base);
  }
  const link = tagContent(block, 'link');
  const u = link ? normalizeUrl(cleanText(link, 2000), base) : null;
  if (u) return u;
  const guid = tagContent(block, 'guid');
  return guid && /^\s*(<!\[CDATA\[)?\s*https?:\/\//i.test(guid) ? normalizeUrl(cleanText(guid, 2000), base) : null;
}

function contentType(block: string): FeedItem['content_type'] {
  for (const tag of openingTags(block, 'enclosure')) {
    const t = attrValue(tag, 'type') ?? '';
    if (t.startsWith('audio/')) return 'podcast';
    if (t.startsWith('video/')) return 'video';
  }
  return 'article';
}

/** Analyse un flux. `base` sert à résoudre les liens relatifs (URL du flux). */
export function parseFeed(xml: string, base: string): FeedItem[] {
  const iItem = xml.indexOf('<item');
  const iEntry = xml.indexOf('<entry');
  if (iItem === -1 && iEntry === -1) return [];
  const atom = iItem === -1 || (iEntry !== -1 && iEntry < iItem);
  const tag = atom ? 'entry' : 'item';
  const open = '<' + tag;
  const close = '</' + tag + '>';

  const items: FeedItem[] = [];
  const seen = new Set<string>();
  let pos = xml.indexOf(open);
  while (pos !== -1 && items.length < MAX_ITEMS_PER_FEED) {
    const c = xml.charCodeAt(pos + open.length);
    const valid = c === 62 || c === 32 || c === 10 || c === 13 || c === 9;
    const end = xml.indexOf(close, pos);
    if (end === -1) break; // flux tronqué : on ignore le dernier élément incomplet
    if (valid) {
      let block = xml.slice(pos, end);
      if (block.length > MAX_ITEM_CHARS) block = block.slice(0, MAX_ITEM_CHARS);
      const url = itemUrl(block, atom, base);
      const title = cleanText(tagContent(block, 'title'), 500);
      if (url && title && !seen.has(url)) {
        seen.add(url);
        const summary =
          tagContent(block, 'description') ?? tagContent(block, 'summary') ?? tagContent(block, 'content:encoded') ?? tagContent(block, 'content');
        const excerpt = cleanText(summary, 600);
        items.push({
          url,
          title,
          excerpt: excerpt || null,
          author: parseAuthor(block),
          published_at: parseDate(
            tagContent(block, 'pubDate') ?? tagContent(block, 'published') ?? tagContent(block, 'updated') ?? tagContent(block, 'dc:date'),
          ),
          content_type: contentType(block),
        });
      }
    }
    pos = xml.indexOf(open, end + close.length);
  }
  return items;
}

/** Empreinte FNV-1a 32 bits en base 36 : sert au dédoublonnage dans KV (la base reste l'arbitre). */
export function urlFingerprint(url: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < url.length; i++) {
    h ^= url.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** Vrai si le texte ressemble à un flux RSS / Atom / RDF. */
export function looksLikeFeed(xml: string): boolean {
  const head = xml.slice(0, 2000).toLowerCase();
  return head.indexOf('<rss') !== -1 || head.indexOf('<feed') !== -1 || head.indexOf('<rdf:rdf') !== -1;
}
