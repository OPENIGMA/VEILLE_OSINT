// Ingestion incrémentale des jeux de données data.gouv.fr (API publique v1).
//
// On ne moissonne pas les ~70 000 jeux nationaux (limite de 500 Mo) : on suit
// une liste de « tâches » — régions et départements du périmètre, plus quelques
// requêtes thématiques. Chaque tâche garde un curseur dans ingest_state :
//  * première passe (« rattrapage ») : on remonte les pages, quelques-unes par exécution ;
//  * ensuite : on ne relit que les jeux modifiés depuis la dernière passe (tri -last_update ; « last_modified » n'est PAS un tri valide chez data.gouv.fr).

import { cleanText } from './rss.ts';
import { getState, rpc, setState } from './supabase.ts';
import type { Env } from './types.ts';

export const API_BASE = 'https://www.data.gouv.fr/api/1';
export const STATE_KEY = 'datagouv';
const PAGES_PER_RUN = 3;
const RECHECK_MINUTES = 60;
const MAX_BODY_CHARS = 400_000;
const DEFAULT_PAGE_SIZE = 25;

// Occitanie (76), Provence-Alpes-Côte d'Azur (93), Corse (94) + outre-mer
const REGIONS = ['76', '93', '94'];
const DEPARTMENTS = [
  '09', '11', '12', '30', '31', '32', '34', '46', '48', '65', '66', '81', '82', // Occitanie
  '04', '05', '06', '13', '83', '84', // PACA
  '2A', '2B', // Corse
  '971', '972', '973', '974', '976', // outre-mer
];
const QUERIES = ['cybersécurité', 'cybercriminalité', 'jeux olympiques 2030'];

export interface Task {
  key: string;
  /** paramètre de l'API : geozone=… ou q=… */
  param: string;
  /** territoire hérité par les jeux de la tâche (null pour une requête libre) */
  territory: string | null;
}

export const TASKS: Task[] = [
  ...REGIONS.map((c) => ({ key: `z:fr:region:${c}`, param: `geozone=${encodeURIComponent(`fr:region:${c}`)}`, territory: `reg-${c}` })),
  ...DEPARTMENTS.map((c) => ({ key: `z:fr:departement:${c}`, param: `geozone=${encodeURIComponent(`fr:departement:${c}`)}`, territory: `dep-${c}` })),
  ...QUERIES.map((q) => ({ key: `q:${q}`, param: `q=${encodeURIComponent(q)}`, territory: null })),
];

export interface TaskState {
  /** date de dernière modification déjà couverte (ISO) */
  since: string | null;
  /** plus récente date vue pendant la passe en cours */
  high: string | null;
  /** page à reprendre pendant un rattrapage */
  next_page: number | null;
  checked_at: string | null;
  page_size: number;
  error: string | null;
  fetched: number;
}

export interface DatagouvState {
  jobs: Record<string, TaskState>;
  no_mask?: boolean;
  last_run?: string;
}

// Masque de champs (X-Fields) : réduit fortement la taille des réponses
const X_FIELDS =
  'data{id,slug,title,description,organization{name},owner{first_name,last_name},tags,license,frequency,page,created_at,last_modified,last_update,resources{format}},next_page,total';

type Raw = Record<string, unknown>;

/** Date de dernière mise à jour du jeu (données ou fiche) : le champ sur lequel porte le tri -last_update */
export function updatedAt(d: Raw): string | null {
  const lu = typeof d.last_update === 'string' && d.last_update.trim() ? d.last_update.trim().slice(0, 40) : null;
  return lu ?? (typeof d.last_modified === 'string' && d.last_modified.trim() ? d.last_modified.trim().slice(0, 40) : null);
}

function str(v: unknown, max = 300): string | null {
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;
}

function plainDescription(raw: unknown): string | null {
  const s = str(raw, 1500);
  if (!s) return null;
  const t = s
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1') // liens et images Markdown
    .replace(/[#*_>`~|]/g, ' ');
  return cleanText(t, 600) || null;
}

/** Transforme un jeu de l'API en élément pour public.ingest_datagouv. */
export function mapDataset(d: Raw, territory: string | null): Record<string, unknown> | null {
  const id = str(d.id, 64);
  const title = str(d.title, 500);
  if (!id || !title) return null;
  const slug = str(d.slug, 300);
  const org = d.organization as Raw | null | undefined;
  const owner = d.owner as Raw | null | undefined;
  const producer =
    str(org?.name, 300) ?? (owner ? str([owner.first_name, owner.last_name].filter(Boolean).join(' '), 300) : null);
  const resources = Array.isArray(d.resources) ? (d.resources as Raw[]) : [];
  const formats = Array.from(
    new Set(resources.map((r) => (typeof r.format === 'string' ? r.format.trim().toLowerCase().slice(0, 20) : '')).filter(Boolean)),
  ).slice(0, 20);
  const tags = Array.isArray(d.tags) ? (d.tags as unknown[]).filter((t): t is string => typeof t === 'string').slice(0, 30) : [];
  const license = typeof d.license === 'string' ? d.license : str((d.license as Raw | null)?.id, 100);
  const url = str(d.page, 2000) ?? (slug ? `https://www.data.gouv.fr/datasets/${slug}/` : null);
  if (!url || !/^https?:\/\//i.test(url)) return null;
  return {
    id,
    slug,
    title,
    description: str(d.description_short, 600) ?? plainDescription(d.description),
    producer,
    tags,
    license: license ? license.slice(0, 100) : null,
    formats,
    frequency: str(d.frequency, 50),
    url,
    created_at_source: str(d.created_at, 40),
    published_at: updatedAt(d),
    resources_count: resources.length,
    territory_ids: territory ? [territory] : [],
  };
}

export function emptyTask(): TaskState {
  return { since: null, high: null, next_page: null, checked_at: null, page_size: DEFAULT_PAGE_SIZE, error: null, fetched: 0 };
}

/** Choisit la tâche à traiter : rattrapage en cours > jamais traitée > la plus ancienne (si > 60 min). */
export function pickTask(state: DatagouvState, now = Date.now()): Task | null {
  let best: { task: Task; rank: number } | null = null;
  for (const task of TASKS) {
    const s = state.jobs[task.key];
    let rank: number;
    if (!s || s.checked_at === null) rank = -2;
    else if (s.next_page !== null && !s.error) rank = -1;
    else {
      // tâche à jour, ou en erreur : on attend avant de recontrôler
      const age = now - Date.parse(s.checked_at);
      if (!(age > RECHECK_MINUTES * 60000)) continue;
      rank = Date.parse(s.checked_at);
    }
    if (!best || rank < best.rank) best = { task, rank };
  }
  return best?.task ?? null;
}

function maxIso(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return Date.parse(b) > Date.parse(a) ? b : a;
}

export interface DatagouvSummary {
  task: string | null;
  pages: number;
  inserted: number;
  done: boolean;
  error: string | null;
}

export async function runDatagouvJob(env: Env, fetchImpl: typeof fetch = fetch): Promise<DatagouvSummary> {
  const state: DatagouvState = (await getState<DatagouvState>(env, STATE_KEY)) ?? { jobs: {} };
  state.jobs ??= {};
  const task = pickTask(state);
  const summary: DatagouvSummary = { task: task?.key ?? null, pages: 0, inserted: 0, done: false, error: null };
  if (!task) return summary;

  const job: TaskState = { ...emptyTask(), ...(state.jobs[task.key] ?? {}) };
  let page = job.next_page ?? 1;
  let high = job.high;
  let finished = false;
  let requests = 0;

  try {
    while (summary.pages < PAGES_PER_RUN && !finished && requests < PAGES_PER_RUN + 1) {
      requests++;
      const url = `${API_BASE}/datasets/?${task.param}&sort=-last_update&page_size=${job.page_size}&page=${page}`;
      const headers: Record<string, string> = { Accept: 'application/json', 'User-Agent': 'veille-osint/1.0' };
      if (!state.no_mask) headers['X-Fields'] = X_FIELDS;
      const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(10000) });
      if (res.status === 400 && !state.no_mask) {
        // Masque non accepté : on réessaie aussitôt sans masque, avec des pages plus petites
        state.no_mask = true;
        job.page_size = 10;
        continue;
      }
      if (res.status === 404 && page > 1) {
        finished = true; // au-delà de la dernière page
        break;
      }
      if (!res.ok) throw new Error(`data.gouv.fr : HTTP ${res.status}`);
      const text = await res.text();
      if (text.length > MAX_BODY_CHARS) {
        job.page_size = Math.max(5, Math.floor(job.page_size / 2));
        throw new Error(`réponse trop volumineuse (${text.length} caractères) : pages réduites à ${job.page_size}`);
      }
      const body = JSON.parse(text) as { data?: Raw[]; next_page?: string | null };
      const rows = Array.isArray(body.data) ? body.data : [];
      summary.pages++;

      const fresh: Record<string, unknown>[] = [];
      for (const d of rows) {
        const lm = updatedAt(d); // même champ que le tri, sinon l'arrêt anticipé serait faux
        if (job.since && lm && Date.parse(lm) <= Date.parse(job.since)) {
          finished = true; // tri décroissant : tout le reste est déjà connu
          break;
        }
        high = maxIso(high, lm);
        const item = mapDataset(d, task.territory);
        if (item) fresh.push(item);
      }
      if (fresh.length > 0) {
        summary.inserted += await rpc<number>(env, 'ingest_datagouv', { p_items: fresh });
        job.fetched += fresh.length;
      }
      page++;
      if (!body.next_page || rows.length === 0) finished = true;
    }
    job.error = null;
  } catch (e) {
    job.error = (e instanceof Error ? e.message : 'erreur').slice(0, 300);
    summary.error = job.error;
  }

  const now = new Date().toISOString();
  job.checked_at = now;
  if (!summary.error && finished) {
    // Passe terminée : le curseur avance, la prochaine passe ne relira que les nouveautés
    job.since = maxIso(job.since, high);
    job.high = null;
    job.next_page = null;
    summary.done = true;
  } else {
    // Rattrapage en cours (ou erreur) : on reprend à la page suivante
    job.next_page = page > 1 ? page : job.next_page;
    job.high = high;
  }

  state.jobs[task.key] = job;
  state.last_run = now;
  await setState(env, STATE_KEY, state);
  return summary;
}
