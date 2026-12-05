'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ChartConfiguration } from 'chart.js';
import { CyberCard } from '@/components/ui/cyber-card';
import { NeonButton } from '@/components/ui/neon-button';
import { ExportMenu, type ExportData } from '@/components/export-menu';
import { NEON, NeonChart, neonLegend, neonScales, neonTooltip, withAlpha } from '@/components/charts/neon-chart';
import { StatCounter } from '@/components/stat-counter';
import { inputCls } from '@/components/search-filters';
import { friendlyError } from '@/lib/api';
import { PERIODS, RETENTION_NOTE, SEVERITY_LABEL, fetchStats, type StatsOverview } from '@/lib/overview';

const dayLabel = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const SEV_COLOR: Record<string, string> = { info: NEON.cyan, modere: NEON.amber, eleve: '#FF7A00', critique: NEON.magenta };

function Card({ id, title, hint, children }: { id: string; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <CyberCard className="space-y-3" role="group" aria-labelledby={id}>
      <div>
        <h2 id={id} className="font-mono text-lg font-bold">{title}</h2>
        {hint && <p className="text-sm text-cyber-muted">{hint}</p>}
      </div>
      {children}
    </CyberCard>
  );
}

function Empty() {
  return <p className="rounded-md border border-cyber-amber/40 p-3 text-sm text-cyber-muted">Aucune donnée sur cette période.</p>;
}

export function StatsView() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<StatsOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    fetchStats(days)
      .then((d) => active && setData(d))
      .catch((e) => active && setError(friendlyError(e)))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [days, attempt]);

  const periodLabel = PERIODS.find((p) => p.days === days)?.label ?? `${days} jours`;

  const daily = useMemo<ChartConfiguration | null>(() => {
    if (!data) return null;
    return {
      type: 'line',
      data: {
        labels: data.daily.map((d) => dayLabel(d.d)),
        datasets: [
          { label: 'Articles', data: data.daily.map((d) => d.articles), borderColor: NEON.cyan, backgroundColor: withAlpha(NEON.cyan, 0.15), fill: true, tension: 0.25, pointStyle: 'circle', pointRadius: data.daily.length > 60 ? 0 : 3 },
          { label: 'Menaces', data: data.daily.map((d) => d.threats), borderColor: NEON.magenta, backgroundColor: withAlpha(NEON.magenta, 0.1), borderDash: [6, 4], tension: 0.25, pointStyle: 'rect', pointRadius: data.daily.length > 60 ? 0 : 3 },
        ],
      },
      options: { scales: { ...neonScales(), x: { ...neonScales().x, ticks: { ...neonScales().x.ticks, maxTicksLimit: 12 } } }, plugins: { legend: neonLegend, tooltip: neonTooltip }, interaction: { mode: 'index', intersect: false } },
    };
  }, [data]);

  const bar = useCallback(
    (items: Array<{ k: string; n: number }>, label: string, color: string, horizontal: boolean, colors?: string[]): ChartConfiguration => ({
      type: 'bar',
      data: {
        labels: items.map((i) => i.k),
        datasets: [{ label, data: items.map((i) => i.n), backgroundColor: colors ?? items.map(() => withAlpha(color, 0.35)), borderColor: colors ?? items.map(() => color), borderWidth: 2 }],
      },
      options: { indexAxis: horizontal ? 'y' : 'x', scales: neonScales(horizontal), plugins: { legend: { display: false }, tooltip: neonTooltip } },
    }),
    [],
  );

  const severity = useMemo(() => {
    if (!data) return null;
    const items = data.severity.map((s) => ({ k: SEVERITY_LABEL[s.k] ?? s.k, n: s.n }));
    return { items, cfg: bar(items, 'Menaces', NEON.magenta, false, data.severity.map((s) => SEV_COLOR[s.k] ?? NEON.cyan)) };
  }, [data, bar]);
  const kinds = useMemo(() => (data ? { items: data.threat_kinds, cfg: bar(data.threat_kinds, 'Menaces', NEON.magenta, true) } : null), [data, bar]);
  const themes = useMemo(() => {
    if (!data) return null;
    const items = data.themes.map((t) => ({ k: t.label, n: t.n }));
    return { items, cfg: bar(items, 'Contenus', NEON.cyan, true) };
  }, [data, bar]);
  const sources = useMemo(() => (data ? { items: data.sources, cfg: bar(data.sources, 'Contenus', NEON.amber, true) } : null), [data, bar]);
  const formats = useMemo(() => (data ? { items: data.formats, cfg: bar(data.formats, 'Jeux de données', NEON.lime, true) } : null), [data, bar]);

  const getExport = useCallback((): ExportData => {
    const rows: string[][] = [];
    if (data) {
      rows.push(['Total', 'Articles', String(data.totals.articles)], ['Total', 'Menaces', String(data.totals.threats)], ['Total', 'Jeux de données', String(data.totals.datasets)]);
      data.daily.forEach((d) => rows.push(['Par jour : articles', d.d, String(d.articles)], ['Par jour : menaces', d.d, String(d.threats)]));
      data.severity.forEach((s) => rows.push(['Gravité des menaces', SEVERITY_LABEL[s.k] ?? s.k, String(s.n)]));
      data.threat_kinds.forEach((s) => rows.push(['Types de menace', s.k, String(s.n)]));
      data.themes.forEach((s) => rows.push(['Thèmes', s.label, String(s.n)]));
      data.sources.forEach((s) => rows.push(['Sources', s.k, String(s.n)]));
      data.formats.forEach((s) => rows.push(['Formats de données', s.k, String(s.n)]));
    }
    return { title: 'Statistiques', subtitle: `Période : ${periodLabel}`, headers: ['Rubrique', 'Libellé', 'Valeur'], weights: [3, 4, 1.5], rows };
  }, [data, periodLabel]);

  const nonEmpty = (items: unknown[]) => items.length > 0;

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="font-mono text-3xl font-bold text-cyber-cyan">Statistiques</h1>
        <p className="max-w-3xl text-cyber-muted">Activité de la veille sur la période choisie. Chaque graphique a son tableau de valeurs.</p>
        <p className="max-w-3xl text-sm text-cyber-muted">{RETENTION_NOTE}</p>
      </header>

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="w-full space-y-1 sm:w-56">
          <label htmlFor="s-period" className="font-mono text-xs uppercase tracking-widest text-cyber-cyan">Période</label>
          <select id="s-period" className={inputCls} value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {PERIODS.map((p) => (
              <option key={p.days} value={p.days}>{p.label}</option>
            ))}
          </select>
        </div>
        <ExportMenu getData={getExport} disabled={loading || !data} />
      </div>

      {error && (
        <CyberCard tone="magenta" role="alert" className="space-y-3">
          <p>{error}</p>
          <NeonButton tone="magenta" variant="outline" size="sm" onClick={() => setAttempt((a) => a + 1)}>Réessayer</NeonButton>
        </CyberCard>
      )}

      <section aria-label="Totaux de la période" className="grid gap-3 sm:grid-cols-3">
        <StatCounter label="Articles de presse" value={data ? data.totals.articles : null} loading={loading} />
        <StatCounter label="Menaces & ingérences" value={data ? data.totals.threats : null} tone="magenta" loading={loading} />
        <StatCounter label="Jeux de données" value={data ? data.totals.datasets : null} tone="lime" loading={loading} />
      </section>

      {loading && !data && <p role="status" className="font-mono text-sm text-cyber-muted">Chargement des statistiques…</p>}

      {data && daily && severity && kinds && themes && sources && formats && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="lg:col-span-2">
            <Card id="c-daily" title="Activité par jour" hint="Nombre d’articles et de menaces publiés chaque jour (heure de Paris).">
              <NeonChart
                config={daily}
                label={`Courbe du nombre d’articles et de menaces par jour sur ${periodLabel}. Total : ${data.totals.articles} articles et ${data.totals.threats} menaces.`}
                table={{ headers: ['Jour', 'Articles', 'Menaces'], rows: data.daily.map((d) => [d.d, d.articles, d.threats]) }}
              />
            </Card>
          </div>
          <Card id="c-sev" title="Gravité des menaces" hint="Répartition selon le niveau de gravité.">
            <NeonChart config={severity.cfg} label={`Histogramme des menaces par gravité : ${severity.items.map((i) => `${i.k} ${i.n}`).join(', ')}.`} table={{ headers: ['Gravité', 'Menaces'], rows: severity.items.map((i) => [i.k, i.n]) }} />
          </Card>
          <Card id="c-kinds" title="Types de menace">
            {nonEmpty(kinds.items) ? (
              <NeonChart config={kinds.cfg} label={`Menaces par type : ${kinds.items.map((i) => `${i.k} ${i.n}`).join(', ')}.`} table={{ headers: ['Type', 'Menaces'], rows: kinds.items.map((i) => [i.k, i.n]) }} />
            ) : (
              <Empty />
            )}
          </Card>
          <Card id="c-themes" title="Thèmes les plus présents" hint="Presse, menaces et données confondues.">
            {nonEmpty(themes.items) ? (
              <NeonChart height={Math.max(220, themes.items.length * 30)} config={themes.cfg} label={`Contenus par thème : ${themes.items.map((i) => `${i.k} ${i.n}`).join(', ')}.`} table={{ headers: ['Thème', 'Contenus'], rows: themes.items.map((i) => [i.k, i.n]) }} />
            ) : (
              <Empty />
            )}
          </Card>
          <Card id="c-sources" title="Sources les plus actives" hint="Articles et menaces collectés par source.">
            {nonEmpty(sources.items) ? (
              <NeonChart height={Math.max(220, sources.items.length * 30)} config={sources.cfg} label={`Contenus par source : ${sources.items.map((i) => `${i.k} ${i.n}`).join(', ')}.`} table={{ headers: ['Source', 'Contenus'], rows: sources.items.map((i) => [i.k, i.n]) }} />
            ) : (
              <Empty />
            )}
          </Card>
          <Card id="c-formats" title="Formats des jeux de données" hint="Formats de fichiers des jeux de données mis à jour sur la période.">
            {nonEmpty(formats.items) ? (
              <NeonChart height={Math.max(220, formats.items.length * 30)} config={formats.cfg} label={`Jeux de données par format : ${formats.items.map((i) => `${i.k} ${i.n}`).join(', ')}.`} table={{ headers: ['Format', 'Jeux de données'], rows: formats.items.map((i) => [i.k, i.n]) }} />
            ) : (
              <Empty />
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
