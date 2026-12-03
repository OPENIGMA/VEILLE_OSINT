// Recherche « en direct » dans TOUT le catalogue data.gouv.fr (≈ 70 000 jeux de données),
// sans le copier dans notre base : le Worker relaie l'API publique, valide les paramètres
// et ne contacte que deux hôtes fixes (aucune URL fournie par le visiteur).
//
//   GET /api/datagouv/search?q=&page=&page_size=&format=&sort=
//   GET /api/datagouv/dataset?id=
//   GET /api/datagouv/preview?rid=&page=&page_size=      (API tabulaire : lignes d'un CSV/XLSX)

import { mapDataset } from './datagouv.ts';
import { cleanText } from './rss.ts';

export const API_BASE = 'https://www.data.gouv.fr/api/1';
export const TABULAR_BASE = 'https://tabular-api.data.gouv.fr/api';
const TIMEOUT_MS = 8000;
const MAX_BODY_CHARS = 600_000;
const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX = 100;
// « -last_modified » n'est pas un tri valide chez data.gouv.fr (HTTP 400) : on l'accepte encore en entrée (anciens liens) et on le convertit
const SORTS = new Set(['-last_update', '-created', '-reuses', '-followers', '-views']);

// Masques de champs (X-Fields) : réponses beaucoup plus petites ; sans effet si le serveur les ignore
const SEARCH_MASK =
  'data{id,slug,title,description_short,description,organization{name},owner{first_name,last_name},tags,license,frequency,page,created_at,last_modified,last_update,resources{format}},next_page,page,page_size,total';
const DETAIL_MASK =
  'id,slug,title,description_short,description,organization{name,page},owner{first_name,last_name},tags,license,frequency,page,created_at,last_modified,last_update,resources{id,title,format,url,latest,filesize,mime,description,last_modified,type}';

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
};

type Raw = Record<string, unknown>;
type FetchLike = typeof fetch;

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// Petit cache mémoire par instance du Worker (les réponses de data.gouv.fr changent peu)
const memo = new Map<string, { at: number; body: string }>();
export function clearLiveCache(): void {
  memo.clear();
}

function reply(body: unknown, status = 200, maxAge = 0): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...JSON_HEADERS, 'Cache-Control': status === 200 && maxAge > 0 ? `public, max-age=${maxAge}` : 'no-store' },
  });
}

function intParam(v: string | null, def: number, min: number, max: number): number {
  const n = v === null ? NaN : parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : def;
}

async function upstream(url: string, headers: Record<string, string>, fetchImpl: FetchLike): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchImpl(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'veille-osint/1.0', ...headers },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new HttpError(502, 'data.gouv.fr ne répond pas');
  }
  if (res.status === 404) throw new HttpError(404, 'introuvable');
  if (res.status === 400 && headers['X-Fields']) throw new HttpError(400, 'masque');
  if (!res.ok) throw new HttpError(502, `data.gouv.fr : HTTP ${res.status}`);
  const text = await res.text();
  if (text.length > MAX_BODY_CHARS) throw new HttpError(502, 'réponse trop volumineuse');
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(502, 'réponse illisible');
  }
}

/** Appel avec masque ; si le masque est refusé, on réessaie sans (réponse plus lourde, plafonnée). */
async function upstreamMasked(url: string, mask: string, fetchImpl: FetchLike): Promise<unknown> {
  try {
    return await upstream(url, { 'X-Fields': mask }, fetchImpl);
  } catch (e) {
    if (e instanceof HttpError && e.status === 400 && e.message === 'masque') return upstream(url, {}, fetchImpl);
    throw e;
  }
}

// ------------------------------------------------------------------ normalisation
export function normalizeSearchItem(d: Raw): Record<string, unknown> | null {
  const m = mapDataset(d, null);
  if (!m) return null;
  return {
    id: m.id,
    title: m.title,
    description: m.description,
    producer: m.producer,
    tags: (m.tags as string[]).slice(0, 8),
    license: m.license,
    formats: m.formats,
    frequency: m.frequency,
    url: m.url,
    created_at: m.created_at_source,
    last_modified: m.published_at,
    resources_count: m.resources_count,
  };
}

const PREVIEWABLE = /^(csv|xls|xlsx)$/;

function httpUrl(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 2000) return null;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}

export function normalizeDetail(d: Raw): Record<string, unknown> | null {
  const base = mapDataset(d, null);
  if (!base) return null;
  const org = d.organization as Raw | null | undefined;
  const raw = Array.isArray(d.resources) ? (d.resources as Raw[]) : [];
  const resources = raw.slice(0, 100).map((r) => {
    const format = typeof r.format === 'string' ? r.format.trim().toLowerCase().slice(0, 20) : '';
    const id = typeof r.id === 'string' && /^[0-9a-f-]{36}$/i.test(r.id) ? r.id : null;
    return {
      id,
      title: cleanText(typeof r.title === 'string' ? r.title : null, 200) || 'Sans titre',
      format,
      url: httpUrl(r.url) ?? httpUrl(r.latest),
      filesize: typeof r.filesize === 'number' && r.filesize >= 0 ? r.filesize : null,
      description: cleanText(typeof r.description === 'string' ? r.description : null, 200) || null,
      last_modified: typeof r.last_modified === 'string' ? r.last_modified : null,
      previewable: Boolean(id && PREVIEWABLE.test(format)),
    };
  });
  const long = typeof d.description === 'string' ? d.description.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[#*_>`~|]/g, ' ') : null;
  return {
    id: base.id,
    title: base.title,
    description: cleanText(long, 2000) || base.description,
    producer: base.producer,
    producer_url: httpUrl(org?.page),
    tags: base.tags,
    license: base.license,
    frequency: base.frequency,
    url: base.url,
    created_at: base.created_at_source,
    last_modified: base.published_at,
    resources_count: raw.length,
    resources,
  };
}

export function normalizePreview(body: unknown): { columns: string[]; rows: string[][]; total: number | null; page: number; page_size: number } | null {
  const b = body as { data?: Raw[]; meta?: { page?: number; page_size?: number; total?: number } } | null;
  if (!b || !Array.isArray(b.data)) return null;
  const columns: string[] = [];
  for (const row of b.data.slice(0, 50)) {
    for (const k of Object.keys(row)) if (k !== '__id' && !columns.includes(k) && columns.length < 40) columns.push(k);
  }
  const rows = b.data.slice(0, 50).map((row) =>
    columns.map((c) => {
      const v = row[c];
      if (v === null || v === undefined) return '';
      return (typeof v === 'object' ? JSON.stringify(v) : String(v)).slice(0, 200);
    }),
  );
  return {
    columns: columns.map((c) => c.slice(0, 80)),
    rows,
    total: typeof b.meta?.total === 'number' ? b.meta.total : null,
    page: b.meta?.page ?? 1,
    page_size: b.meta?.page_size ?? rows.length,
  };
}

// ------------------------------------------------------------------ routes
export async function handleDatagouvLive(request: Request, fetchImpl: FetchLike = fetch): Promise<Response> {
  const url = new URL(request.url);
  const route = url.pathname.replace(/^\/api\/datagouv\//, '').replace(/\/$/, '');
  const p = url.searchParams;
  const key = route + '?' + [...p.entries()].sort().map(([k, v]) => `${k}=${v}`).join('&');

  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    return new Response(hit.body, { headers: { ...JSON_HEADERS, 'Cache-Control': 'public, max-age=300', 'X-Cache': 'HIT' } });
  }

  try {
    let payload: unknown;
    let maxAge = 300;

    if (route === 'search') {
      const q = (p.get('q') ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 200);
      const page = intParam(p.get('page'), 1, 1, 500);
      const size = intParam(p.get('page_size'), 20, 1, 20);
      const params = new URLSearchParams({ page: String(page), page_size: String(size) });
      if (q) params.set('q', q);
      const fmt = p.get('format');
      if (fmt && /^[a-z0-9.+-]{1,20}$/i.test(fmt)) params.set('format', fmt.toLowerCase());
      const sort = p.get('sort');
      const wanted = sort === '-last_modified' ? '-last_update' : sort;
      if (wanted && SORTS.has(wanted)) params.set('sort', wanted);
      const body = (await upstreamMasked(`${API_BASE}/datasets/?${params}`, SEARCH_MASK, fetchImpl)) as {
        data?: Raw[];
        next_page?: string | null;
        total?: number;
      };
      const items = (Array.isArray(body.data) ? body.data : []).map(normalizeSearchItem).filter(Boolean);
      payload = { total: typeof body.total === 'number' ? body.total : null, page, page_size: size, has_next: Boolean(body.next_page), items };
    } else if (route === 'dataset') {
      const id = p.get('id') ?? '';
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) return reply({ error: 'identifiant invalide' }, 400);
      const d = await upstreamMasked(`${API_BASE}/datasets/${encodeURIComponent(id)}/`, DETAIL_MASK, fetchImpl);
      const detail = normalizeDetail(d as Raw);
      if (!detail) return reply({ error: 'introuvable' }, 404);
      payload = detail;
      maxAge = 600;
    } else if (route === 'preview') {
      const rid = p.get('rid') ?? '';
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rid)) return reply({ error: 'identifiant invalide' }, 400);
      const page = intParam(p.get('page'), 1, 1, 10_000);
      const size = intParam(p.get('page_size'), 20, 1, 50);
      let body: unknown;
      try {
        body = await upstream(`${TABULAR_BASE}/resources/${rid}/data/?page=${page}&page_size=${size}`, {}, fetchImpl);
      } catch (e) {
        if (e instanceof HttpError && e.status === 404) return reply({ error: 'aperçu indisponible pour ce fichier' }, 404);
        throw e;
      }
      const prev = normalizePreview(body);
      if (!prev) return reply({ error: 'aperçu indisponible pour ce fichier' }, 404);
      payload = prev;
    } else {
      return reply({ error: 'introuvable' }, 404);
    }

    const text = JSON.stringify(payload);
    if (memo.size >= CACHE_MAX) memo.delete(memo.keys().next().value as string);
    memo.set(key, { at: Date.now(), body: text });
    return new Response(text, { headers: { ...JSON_HEADERS, 'Cache-Control': `public, max-age=${maxAge}`, 'X-Cache': 'MISS' } });
  } catch (e) {
    if (e instanceof HttpError) return reply({ error: e.message }, e.status === 404 ? 404 : 502);
    return reply({ error: 'erreur interne' }, 500);
  }
}
