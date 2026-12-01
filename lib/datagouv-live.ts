// Client de la recherche « en direct » sur tout le catalogue data.gouv.fr (via le Worker : /api/datagouv/*).

export interface LiveItem {
  id: string;
  title: string;
  description: string | null;
  producer: string | null;
  tags: string[];
  license: string | null;
  formats: string[];
  frequency: string | null;
  url: string;
  created_at: string | null;
  last_modified: string | null;
  resources_count: number;
}

export interface LiveSearchResult {
  total: number | null;
  page: number;
  page_size: number;
  has_next: boolean;
  items: LiveItem[];
}

export interface LiveResource {
  id: string | null;
  title: string;
  format: string;
  url: string | null;
  filesize: number | null;
  description: string | null;
  last_modified: string | null;
  previewable: boolean;
}

export interface LiveDetail extends Omit<LiveItem, 'formats'> {
  producer_url: string | null;
  resources: LiveResource[];
}

export interface LivePreview {
  columns: string[];
  rows: string[][];
  total: number | null;
  page: number;
  page_size: number;
}

/** unavailable = Worker absent (site local, panne) ; notfound = ressource inconnue ; error = autre. */
export class LiveError extends Error {
  kind: 'unavailable' | 'notfound' | 'error';
  constructor(kind: LiveError['kind'], message: string) {
    super(message);
    this.kind = kind;
  }
}

async function call<T>(path: string, params: Record<string, string | number | undefined>, signal?: AbortSignal): Promise<T> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') qs.set(k, String(v));
  let res: Response;
  try {
    res = await fetch(`/api/datagouv/${path}?${qs}`, { signal, headers: { Accept: 'application/json' } });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    throw new LiveError('unavailable', 'La recherche en direct est momentanément indisponible.');
  }
  const isJson = (res.headers.get('content-type') ?? '').includes('json');
  if (!isJson) throw new LiveError('unavailable', 'La recherche en direct n’est pas disponible sur cette version du site.');
  const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (res.status === 404) throw new LiveError('notfound', body?.error ?? 'introuvable');
  if (!res.ok || !body) throw new LiveError('error', 'data.gouv.fr ne répond pas pour le moment. Réessayez dans un instant.');
  return body;
}

export const liveSearch = (p: { q: string; page: number; format?: string; sort?: string }, signal?: AbortSignal) =>
  call<LiveSearchResult>('search', { q: p.q, page: p.page, format: p.format, sort: p.sort }, signal);

export const liveDataset = (id: string, signal?: AbortSignal) => call<LiveDetail>('dataset', { id }, signal);

export const livePreview = (rid: string, page: number, signal?: AbortSignal) =>
  call<LivePreview>('preview', { rid, page, page_size: 20 }, signal);

/** 1234 → « 1,2 Ko » */
export function formatBytes(n: number | null): string {
  if (n === null) return '';
  if (n < 1024) return `${n} o`;
  const units = ['Ko', 'Mo', 'Go'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v < 10 ? 1 : 0).replace('.', ',')} ${units[i]}`;
}
