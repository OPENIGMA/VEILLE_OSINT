import { getSupabase } from '@/lib/supabase/client';

/** Une ligne de la carte : volumes de contenus rattachés à un territoire (région ou département). */
export interface MapRow {
  territory_id: string;
  type: 'reg' | 'dep';
  name: string;
  lat: number;
  lon: number;
  articles: number;
  threats: number;
  datasets: number;
}

export type Metric = 'all' | 'articles' | 'threats' | 'datasets';

export const METRIC_LABEL: Record<Metric, string> = {
  all: 'Tous les contenus',
  articles: 'Articles de presse',
  threats: 'Menaces & ingérences',
  datasets: 'Jeux de données',
};

export function metricValue(r: MapRow, m: Metric): number {
  return m === 'all' ? r.articles + r.threats + r.datasets : r[m];
}

/** Les articles de presse ne sont conservés que 15 jours (limite du plan gratuit) ; menaces : 24 mois ; jeux de données : sans limite */
export const RETENTION_NOTE =
  'Les articles de presse ne sont conservés que 15 jours : sur une période plus longue, seuls les jeux de données et les menaces (24 mois) augmentent.';

export const PERIODS = [
  { days: 7, label: '7 jours' },
  { days: 15, label: '15 jours' },
  { days: 30, label: '30 jours' },
  { days: 90, label: '90 jours' },
  { days: 365, label: '12 mois' },
] as const;

export async function fetchMapOverview(days: number, themes: string[]): Promise<MapRow[]> {
  const { data, error } = await getSupabase().rpc('map_overview', { p_days: days, p_themes: themes.length ? themes : null });
  if (error) throw error;
  return ((data ?? []) as Array<Record<string, unknown>>).map((r) => ({
    territory_id: String(r.territory_id),
    type: r.type as 'reg' | 'dep',
    name: String(r.name),
    lat: Number(r.lat),
    lon: Number(r.lon),
    articles: Number(r.articles),
    threats: Number(r.threats),
    datasets: Number(r.datasets),
  }));
}

export interface StatsOverview {
  generated_at: string;
  days: number;
  from: string;
  totals: { articles: number; threats: number; datasets: number };
  daily: Array<{ d: string; articles: number; threats: number }>;
  severity: Array<{ k: 'info' | 'modere' | 'eleve' | 'critique'; n: number }>;
  threat_kinds: Array<{ k: string; n: number }>;
  themes: Array<{ k: string; label: string; n: number }>;
  sources: Array<{ k: string; n: number }>;
  formats: Array<{ k: string; n: number }>;
}

export async function fetchStats(days: number): Promise<StatsOverview> {
  const { data, error } = await getSupabase().rpc('stats_overview', { p_days: days });
  if (error) throw error;
  return data as StatsOverview;
}

export const SEVERITY_LABEL: Record<string, string> = {
  info: 'Information',
  modere: 'Modérée',
  eleve: 'Élevée',
  critique: 'Critique',
};

/** Lien vers la recherche pour un territoire (et un type de contenu). */
export function searchHref(territoryId: string, metric: Metric): string {
  const sp = new URLSearchParams({ terr: territoryId });
  if (metric === 'articles') sp.set('kinds', 'article');
  if (metric === 'threats') sp.set('kinds', 'threat');
  if (metric === 'datasets') sp.set('kinds', 'dataset');
  return `/search/?${sp.toString()}`;
}
