'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { CyberCard } from '@/components/ui/cyber-card';
import { NeonButton } from '@/components/ui/neon-button';
import { ExportMenu, type ExportData } from '@/components/export-menu';
import { TerritoryMap, type MapViewport } from '@/components/territory-map';
import { inputCls } from '@/components/search-filters';
import { friendlyError } from '@/lib/api';
import { METRIC_LABEL, PERIODS, RETENTION_NOTE, fetchMapOverview, metricValue, searchHref, type MapRow, type Metric } from '@/lib/overview';
import { useThemes } from '@/lib/use-reference';

const VIEWS: Array<{ label: string; center: [number, number]; zoom: number }> = [
  { label: 'France métropolitaine', center: [46.6, 2.5], zoom: 5 },
  { label: 'Occitanie', center: [43.8, 2.2], zoom: 7 },
  { label: 'Provence-Alpes-Côte d’Azur', center: [43.9, 6.0], zoom: 8 },
  { label: 'Corse', center: [42.15, 9.1], zoom: 8 },
  { label: 'Antilles', center: [15.5, -61.3], zoom: 8 },
  { label: 'Guyane', center: [4.0, -53.0], zoom: 7 },
  { label: 'Océan Indien', center: [-17.0, 50.0], zoom: 6 },
];

const nf = (n: number) => n.toLocaleString('fr-FR');

export function MapView() {
  const { themes } = useThemes();
  const [days, setDays] = useState(30);
  const [theme, setTheme] = useState('');
  const [level, setLevel] = useState<'dep' | 'reg'>('dep');
  const [metric, setMetric] = useState<Metric>('all');
  const [rows, setRows] = useState<MapRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [viewport, setViewport] = useState<MapViewport>({ center: VIEWS[0].center, zoom: VIEWS[0].zoom, id: 0 });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    fetchMapOverview(days, theme ? [theme] : [])
      .then((r) => active && setRows(r))
      .catch((e) => active && setError(friendlyError(e)))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [days, theme, attempt]);

  const levelRows = useMemo(() => rows.filter((r) => r.type === level), [rows, level]);
  const sorted = useMemo(() => [...levelRows].filter((r) => metricValue(r, metric) > 0).sort((a, b) => metricValue(b, metric) - metricValue(a, metric) || a.name.localeCompare(b.name, 'fr')), [levelRows, metric]);
  const total = sorted.reduce((s, r) => s + metricValue(r, metric), 0);
  const periodLabel = PERIODS.find((p) => p.days === days)?.label ?? `${days} jours`;
  const themeLabel = themes.find((t) => t.slug === theme)?.label;

  const getExport = useCallback((): ExportData => {
    const origin = window.location.origin;
    return {
      title: `Carte ${level === 'dep' ? 'départements' : 'régions'}`,
      subtitle: `${METRIC_LABEL[metric]} · ${periodLabel}${themeLabel ? ` · thème : ${themeLabel}` : ''}`,
      headers: [level === 'dep' ? 'Département' : 'Région', 'Code', 'Articles', 'Menaces', 'Jeux de données', 'Total', 'Lien'],
      weights: [4, 1.2, 1.4, 1.4, 1.8, 1.2, 6],
      linkColumn: 6,
      rows: sorted.map((r) => [
        r.name,
        r.territory_id.replace(/^(reg|dep)-/, ''),
        String(r.articles),
        String(r.threats),
        String(r.datasets),
        String(r.articles + r.threats + r.datasets),
        origin + searchHref(r.territory_id, metric),
      ]),
    };
  }, [sorted, level, metric, periodLabel, themeLabel]);

  const radio = 'flex cursor-pointer items-center gap-2 rounded-md border border-cyber-cyan/30 px-3 py-2 text-sm has-[:checked]:border-cyber-cyan has-[:checked]:bg-cyber-cyan/10 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-cyber-cyan';

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="font-mono text-3xl font-bold text-cyber-cyan">Carte territoriale</h1>
        <p className="max-w-3xl text-cyber-muted">
          Volume de contenus (presse, menaces, jeux de données) rattachés à chaque région ou département. Cliquez sur une bulle pour
          ouvrir la recherche correspondante.
        </p>
        <p className="max-w-3xl text-sm text-cyber-muted">{RETENTION_NOTE}</p>
      </header>

      <CyberCard className="space-y-4">
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <label htmlFor="m-period" className="font-mono text-xs uppercase tracking-widest text-cyber-cyan">Période</label>
            <select id="m-period" className={inputCls} value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {PERIODS.map((p) => (
                <option key={p.days} value={p.days}>{p.label}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="m-theme" className="font-mono text-xs uppercase tracking-widest text-cyber-cyan">Thème</label>
            <select id="m-theme" className={inputCls} value={theme} onChange={(e) => setTheme(e.target.value)}>
              <option value="">Tous les thèmes</option>
              {themes.map((t) => (
                <option key={t.slug} value={t.slug}>{t.label}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="m-metric" className="font-mono text-xs uppercase tracking-widest text-cyber-cyan">Contenus</label>
            <select id="m-metric" className={inputCls} value={metric} onChange={(e) => setMetric(e.target.value as Metric)}>
              {(Object.keys(METRIC_LABEL) as Metric[]).map((m) => (
                <option key={m} value={m}>{METRIC_LABEL[m]}</option>
              ))}
            </select>
          </div>
          <fieldset className="space-y-1 border-0 p-0">
            <legend className="font-mono text-xs uppercase tracking-widest text-cyber-cyan">Niveau</legend>
            <div className="flex gap-2">
              <label className={radio}>
                <input type="radio" name="level" className="sr-only" checked={level === 'dep'} onChange={() => setLevel('dep')} />
                Départements
              </label>
              <label className={radio}>
                <input type="radio" name="level" className="sr-only" checked={level === 'reg'} onChange={() => setLevel('reg')} />
                Régions
              </label>
            </div>
          </fieldset>
        </div>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Zones à afficher">
          <span className="font-mono text-xs uppercase tracking-widest text-cyber-muted">Aller à</span>
          {VIEWS.map((v, i) => (
            <NeonButton key={v.label} variant="ghost" size="sm" onClick={() => setViewport({ center: v.center, zoom: v.zoom, id: viewport.id + i + 1 })}>
              {v.label}
            </NeonButton>
          ))}
        </div>
      </CyberCard>

      {error && (
        <CyberCard tone="magenta" role="alert" className="space-y-3">
          <p>{error}</p>
          <NeonButton tone="magenta" variant="outline" size="sm" onClick={() => setAttempt((a) => a + 1)}>Réessayer</NeonButton>
        </CyberCard>
      )}

      <p role="status" aria-live="polite" className="font-mono text-sm text-cyber-muted">
        {loading ? 'Chargement des données…' : `${nf(sorted.length)} ${level === 'dep' ? 'département' : 'région'}${sorted.length > 1 ? 's' : ''} · ${nf(total)} contenu${total > 1 ? 's' : ''} · ${periodLabel}`}
      </p>

      <TerritoryMap rows={levelRows} metric={metric} viewport={viewport} />
      <p className="text-sm text-cyber-muted">
        Navigation au clavier : Tab pour atteindre la carte ou une bulle, flèches pour déplacer la carte, + et − pour zoomer, Entrée pour ouvrir une bulle.
        Les données sont aussi dans <a className="underline hover:text-cyber-cyan" href="#tableau-carte">le tableau ci-dessous</a>.
      </p>

      <section aria-labelledby="h-tab" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="h-tab" className="font-mono text-xl font-bold">Détail par {level === 'dep' ? 'département' : 'région'}</h2>
          <ExportMenu getData={getExport} disabled={loading || sorted.length === 0} />
        </div>
        {!loading && !error && sorted.length === 0 ? (
          <CyberCard tone="amber" className="text-sm text-cyber-muted">
            Aucun contenu localisé sur cette période pour ces critères. Les contenus apparaissent au fur et à mesure de la collecte ; essayez une période plus
            longue ou <Link href="/search/" className="underline hover:text-cyber-cyan">la recherche</Link>.
          </CyberCard>
        ) : (
          <div id="tableau-carte" tabIndex={0} role="region" aria-label="Tableau des volumes par territoire" className="relative overflow-x-auto rounded-lg border border-cyber-cyan/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyber-cyan">
            <table className="w-full min-w-[34rem] text-left text-sm">
              <caption className="sr-only">Volumes de contenus par {level === 'dep' ? 'département' : 'région'}, du plus important au plus faible</caption>
              <thead className="bg-cyber-card/80">
                <tr className="font-mono text-xs uppercase tracking-wider text-cyber-muted">
                  <th scope="col" className="p-3">Territoire</th>
                  <th scope="col" className="p-3 text-right">Articles</th>
                  <th scope="col" className="p-3 text-right">Menaces</th>
                  <th scope="col" className="p-3 text-right">Données</th>
                  <th scope="col" className="p-3 text-right">Total</th>
                  <th scope="col" className="p-3"><span className="sr-only">Action</span></th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((r) => (
                  <tr key={r.territory_id} className="border-t border-cyber-cyan/15">
                    <th scope="row" className="p-3 font-normal">{r.name}</th>
                    <td className="p-3 text-right font-mono tabular-nums">{nf(r.articles)}</td>
                    <td className="p-3 text-right font-mono tabular-nums">{nf(r.threats)}</td>
                    <td className="p-3 text-right font-mono tabular-nums">{nf(r.datasets)}</td>
                    <td className="p-3 text-right font-mono font-bold tabular-nums">{nf(r.articles + r.threats + r.datasets)}</td>
                    <td className="p-3 text-right">
                      <Link href={searchHref(r.territory_id, metric)} className="text-cyber-cyan underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyber-cyan">
                        Voir<span className="sr-only"> les contenus : {r.name}</span>
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
