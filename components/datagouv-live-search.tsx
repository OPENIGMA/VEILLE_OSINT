'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ExternalLink } from 'lucide-react';
import { CyberCard } from '@/components/ui/cyber-card';
import { NeonButton } from '@/components/ui/neon-button';
import { SearchBar } from '@/components/search-bar';
import { Chip, Tag } from '@/components/chip';
import { formatDate } from '@/components/result-card';
import { liveSearch, LiveError, type LiveSearchResult } from '@/lib/datagouv-live';

const FORMATS = ['csv', 'json', 'xlsx', 'geojson', 'shp', 'pdf'];
const TERRITORY_WORDS = ['Occitanie', 'Provence-Alpes-Côte d’Azur', 'Corse', 'Outre-mer'];

function href(p: { q: string; f: string; s: string; page: number }): string {
  const sp = new URLSearchParams({ src: 'live' });
  if (p.q) sp.set('lq', p.q);
  if (p.f) sp.set('lf', p.f);
  if (p.s) sp.set('ls', p.s);
  if (p.page > 1) sp.set('lp', String(p.page));
  return `/data/?${sp}`;
}

/** Recherche en direct dans TOUT le catalogue data.gouv.fr (rien n'est copié dans notre base). */
export function DatagouvLiveSearch() {
  const router = useRouter();
  const sp = useSearchParams();
  const q = (sp.get('lq') ?? '').slice(0, 200);
  const f = FORMATS.includes(sp.get('lf') ?? '') ? (sp.get('lf') as string) : '';
  const s = ['-last_update', '-last_modified'].includes(sp.get('ls') ?? '') ? '-last_update' : '';
  const page = Math.max(1, parseInt(sp.get('lp') ?? '1', 10) || 1);

  const [draft, setDraft] = useState(q);
  const [result, setResult] = useState<LiveSearchResult | null>(null);
  const [error, setError] = useState<LiveError | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => setDraft(q), [q]);

  useEffect(() => {
    const ctl = new AbortController();
    setError(null);
    setResult(null);
    // Sans mot-clé : les jeux de données modifiés le plus récemment
    liveSearch({ q, page, format: f, sort: s || (q ? '' : '-last_update') }, ctl.signal)
      .then(setResult)
      .catch((e: unknown) => {
        if (e instanceof DOMException && e.name === 'AbortError') return;
        setError(e instanceof LiveError ? e : new LiveError('error', 'Une erreur est survenue.'));
      });
    return () => ctl.abort();
  }, [q, f, s, page, retry]);

  const go = (next: Partial<{ q: string; f: string; s: string; page: number }>) =>
    router.push(href({ q, f, s, page: 1, ...next }));

  return (
    <div className="space-y-5">
      <form
        role="search"
        aria-label="Recherche dans tout data.gouv.fr"
        onSubmit={(e) => {
          e.preventDefault();
          go({ q: draft.trim() });
        }}
        className="space-y-3"
      >
        <SearchBar
          id="live-q"
          label="Rechercher dans tout le catalogue data.gouv.fr"
          value={draft}
          onChange={setDraft}
          placeholder="Ex. équipements sportifs, qualité de l’air, DVF, établissements scolaires…"
        />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <label className="flex items-center gap-2 text-sm">
            <span className="text-cyber-muted">Format</span>
            <select
              value={f}
              onChange={(e) => go({ f: e.target.value })}
              className="h-9 rounded-md border border-cyber-cyan/40 bg-cyber-card px-2 font-mono text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyber-cyan"
            >
              <option value="">Tous</option>
              {FORMATS.map((x) => (
                <option key={x} value={x}>
                  {x.toUpperCase()}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm">
            <span className="text-cyber-muted">Tri</span>
            <select
              value={s}
              onChange={(e) => go({ s: e.target.value })}
              className="h-9 rounded-md border border-cyber-cyan/40 bg-cyber-card px-2 font-mono text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyber-cyan"
            >
              <option value="">Pertinence</option>
              <option value="-last_update">Plus récents</option>
            </select>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Ajouter un territoire à la recherche">
          <span className="text-sm text-cyber-muted">Ajouter :</span>
          {TERRITORY_WORDS.map((w) => (
            <Chip key={w} tone="lime" pressed={draft.includes(w)} onClick={() => setDraft((d) => (d.includes(w) ? d.replace(w, '').replace(/\s+/g, ' ').trim() : `${d} ${w}`.trim()))}>
              {w}
            </Chip>
          ))}
        </div>
      </form>

      <div aria-live="polite" className="min-h-6 font-mono text-sm text-cyber-muted">
        {!result && !error && 'Recherche sur data.gouv.fr…'}
        {result && (
          <>
            {result.total !== null ? `${result.total.toLocaleString('fr-FR')} jeu${result.total > 1 ? 'x' : ''} de données` : 'Résultats'}
            {q ? ` pour « ${q} »` : ' (les plus récemment modifiés)'} · page {result.page}
          </>
        )}
      </div>

      {error && (
        <CyberCard tone={error.kind === 'unavailable' ? 'amber' : 'magenta'} role="alert" className="space-y-3">
          <p>{error.message}</p>
          <div className="flex flex-wrap gap-2">
            {error.kind !== 'unavailable' && (
              <NeonButton size="sm" variant="outline" tone="magenta" onClick={() => setRetry((n) => n + 1)}>
                Réessayer
              </NeonButton>
            )}
            <NeonButton asChild size="sm" variant="ghost">
              <Link href="/data/">Voir l’index local</Link>
            </NeonButton>
          </div>
        </CyberCard>
      )}

      {result && result.items.length === 0 && (
        <CyberCard tone="amber" className="text-sm text-cyber-muted">
          Aucun jeu de données ne correspond. Essayez moins de mots, ou retirez le filtre de format.
        </CyberCard>
      )}

      {result && result.items.length > 0 && (
        <ul className="space-y-3">
          {result.items.map((d) => (
            <li key={d.id}>
              <CyberCard tone="lime" className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  {d.formats.slice(0, 6).map((x) => (
                    <Tag key={x} tone="lime">
                      {x.toUpperCase()}
                    </Tag>
                  ))}
                  <span className="ml-auto font-mono text-xs text-cyber-muted">{formatDate(d.last_modified)}</span>
                </div>
                <h3 className="text-base font-semibold leading-snug">
                  <Link
                    href={`/dataset/?id=${encodeURIComponent(d.id)}`}
                    className="rounded-sm hover:text-cyber-lime focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyber-lime"
                  >
                    {d.title}
                  </Link>
                </h3>
                {d.description && <p className="line-clamp-3 text-sm text-cyber-muted">{d.description}</p>}
                <div className="flex flex-wrap items-center gap-3 text-xs text-cyber-muted">
                  {d.producer && <span className="font-mono">{d.producer}</span>}
                  <span>{d.resources_count} fichier{d.resources_count > 1 ? 's' : ''}</span>
                  <a href={d.url} target="_blank" rel="noopener noreferrer" className="ml-auto inline-flex items-center gap-1 underline hover:text-cyber-lime">
                    data.gouv.fr <ExternalLink aria-hidden="true" className="h-3 w-3" />
                    <span className="sr-only">(nouvel onglet)</span>
                  </a>
                </div>
              </CyberCard>
            </li>
          ))}
        </ul>
      )}

      {result && (page > 1 || result.has_next) && (
        <nav aria-label="Pagination" className="flex items-center justify-between gap-3">
          <NeonButton variant="outline" size="sm" disabled={page <= 1} onClick={() => go({ page: page - 1 })}>
            ← Précédent
          </NeonButton>
          <span className="font-mono text-xs text-cyber-muted">Page {page}</span>
          <NeonButton variant="outline" size="sm" disabled={!result.has_next} onClick={() => go({ page: page + 1 })}>
            Suivant →
          </NeonButton>
        </nav>
      )}
    </div>
  );
}
