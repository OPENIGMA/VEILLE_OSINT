'use client';

import { useEffect, useRef, useState } from 'react';
import {
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  Filler,
  Legend,
  LineController,
  LineElement,
  LinearScale,
  PointElement,
  Tooltip,
  type ChartConfiguration,
} from 'chart.js';

// Enregistrement minimal : seuls les éléments utilisés sont embarqués (bundle plus léger)
Chart.register(BarController, BarElement, LineController, LineElement, PointElement, CategoryScale, LinearScale, Tooltip, Legend, Filler);

/** Couleurs néon de la charte (mêmes valeurs que tailwind.config.ts) */
export const NEON = {
  cyan: '#00F0FF',
  magenta: '#FF00E5',
  lime: '#39FF14',
  amber: '#FFB800',
  text: '#E6EDF3',
  tick: '#AEB9C7', // ≥ 7:1 sur #0F1420
  grid: 'rgba(139,148,158,0.22)',
  bg: '#0F1420',
} as const;

export function withAlpha(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

export interface ChartTable {
  headers: string[];
  rows: Array<Array<string | number>>;
}

/**
 * Graphique Chart.js accessible :
 *  - <canvas role="img"> avec une description en texte ;
 *  - le même contenu en tableau (« Voir les valeurs »), lisible au lecteur d'écran ;
 *  - animations coupées si l'utilisateur demande moins de mouvement.
 */
export function NeonChart({
  config,
  label,
  table,
  height = 260,
}: {
  config: ChartConfiguration;
  label: string;
  table: ChartTable;
  height?: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const reduce = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let chart: Chart | null = null;
    try {
      chart = new Chart(el, {
        ...config,
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: reduce ? false : { duration: 600 },
          ...(config.options ?? {}),
        },
      });
      setError(false);
    } catch {
      setError(true);
    }
    return () => chart?.destroy();
  }, [config]);

  return (
    <div className="space-y-3">
      <div className="relative" style={{ height }}>
        {error ? (
          <p role="alert" className="text-sm text-cyber-amber">Le graphique n’a pas pu être dessiné ; consultez le tableau ci-dessous.</p>
        ) : (
          <canvas ref={canvas} role="img" aria-label={label} />
        )}
      </div>
      <details className="group rounded-md border border-cyber-cyan/20 bg-cyber-bg/40">
        <summary className="cursor-pointer select-none px-3 py-2 font-mono text-xs uppercase tracking-widest text-cyber-cyan focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyber-cyan">
          Voir les valeurs
        </summary>
        <div className="max-h-64 overflow-auto px-3 pb-3" tabIndex={0} role="region" aria-label={`Valeurs : ${label}`}>
          <table className="w-full text-left text-sm">
            <caption className="sr-only">{label}</caption>
            <thead>
              <tr>
                {table.headers.map((h) => (
                  <th key={h} scope="col" className="border-b border-cyber-cyan/20 py-1 pr-4 font-mono text-xs uppercase tracking-wider text-cyber-muted">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((r, i) => (
                <tr key={i} className="border-b border-cyber-cyan/10 last:border-0">
                  {r.map((c, j) => (j === 0 ? (
                    <th key={j} scope="row" className="py-1 pr-4 font-normal">{c}</th>
                  ) : (
                    <td key={j} className="py-1 pr-4 font-mono tabular-nums">{typeof c === 'number' ? c.toLocaleString('fr-FR') : c}</td>
                  )))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

/** Options d'axes communes (thème sombre néon) */
export function neonScales(horizontal = false) {
  const base = { ticks: { color: NEON.tick, font: { family: 'JetBrains Mono Variable, monospace', size: 11 } }, grid: { color: NEON.grid }, border: { color: NEON.grid } };
  return horizontal
    ? { x: { ...base, beginAtZero: true, ticks: { ...base.ticks, precision: 0 } }, y: { ...base, grid: { display: false } } }
    : { x: { ...base, grid: { display: false } }, y: { ...base, beginAtZero: true, ticks: { ...base.ticks, precision: 0 } } };
}

export const neonLegend = { labels: { color: NEON.text, usePointStyle: true, font: { family: 'Inter Variable, system-ui, sans-serif', size: 12 } } };
export const neonTooltip = {
  backgroundColor: '#05080F',
  borderColor: NEON.cyan,
  borderWidth: 1,
  titleColor: NEON.text,
  bodyColor: NEON.text,
  padding: 10,
};
