'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ExternalLink } from 'lucide-react';
import { CyberCard } from '@/components/ui/cyber-card';
import { NeonButton } from '@/components/ui/neon-button';
import { Tag } from '@/components/chip';
import { DetailState, type DetailStatus } from '@/components/detail-state';
import { FavoriteButton } from '@/components/favorite-button';
import { TerritoryLinks } from '@/components/territory-links';
import { formatDate } from '@/components/result-card';
import { ResourceList } from '@/components/dataset-resources';
import { friendlyError } from '@/lib/api';
import { liveDataset, LiveError, type LiveDetail } from '@/lib/datagouv-live';
import { getSupabase } from '@/lib/supabase/client';
import { useThemes } from '@/lib/use-reference';

interface Dataset {
  id: string;
  title: string;
  description_short: string | null;
  producer: string | null;
  tags: string[];
  license: string | null;
  formats: string[];
  frequency: string | null;
  url: string;
  created_at_source: string | null;
  published_at: string | null;
  resources_count: number;
  themes: string[];
  territory_ids: string[];
}

export function DatasetView() {
  const id = useSearchParams().get('id') ?? '';
  const { themeMap } = useThemes();
  const [status, setStatus] = useState<DetailStatus>('loading');
  const [error, setError] = useState('');
  const [d, setD] = useState<Dataset | null>(null);
  const [live, setLive] = useState<LiveDetail | null>(null);

  useEffect(() => {
    if (!id || id.length > 64) {
      setStatus('notfound');
      return;
    }
    let active = true;
    setStatus('loading');
    getSupabase()
      .from('datasets_datagouv')
      .select('id,title,description_short,producer,tags,license,formats,frequency,url,created_at_source,published_at,resources_count,themes,territory_ids')
      .eq('id', id)
      .maybeSingle()
      .then(({ data, error: e }) => {
        if (!active) return;
        setD(null);
        if (e) {
          setError(friendlyError(e));
          setStatus('error');
        } else if (!data) {
          // Absent de l'index local : on cherche dans tout le catalogue data.gouv.fr
          liveDataset(id)
            .then((detail) => {
              if (!active) return;
              setLive(detail);
              setStatus('ready');
            })
            .catch((err: unknown) => {
              if (!active) return;
              if (err instanceof LiveError && err.kind !== 'notfound') {
                setError(err.message);
                setStatus('error');
              } else setStatus('notfound');
            });
        } else {
          setLive(null);
          setD(data as Dataset);
          setStatus('ready');
        }
      });
    return () => {
      active = false;
    };
  }, [id]);

  if (status === 'ready' && live && !d) return <LiveDatasetView d={live} />;
  if (status !== 'ready' || !d) return <DetailState status={status === 'ready' ? 'loading' : status} error={error} backHref="/data/" backLabel="Jeux de données" />;

  const rows: [string, React.ReactNode][] = [
    ['Producteur', d.producer ?? '—'],
    ['Licence', d.license ?? '—'],
    ['Fréquence de mise à jour', d.frequency ?? '—'],
    ['Dernière modification', formatDate(d.published_at)],
    ['Création', formatDate(d.created_at_source)],
    ['Ressources', d.resources_count],
  ];

  return (
    <article className="space-y-6">
      <NeonButton asChild variant="ghost" size="sm">
        <Link href="/data/">← Jeux de données</Link>
      </NeonButton>
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          {d.formats.map((f) => (
            <Tag key={f} tone="lime">{f.toUpperCase()}</Tag>
          ))}
          {d.themes.map((slug) => (
            <Tag key={slug} tone={themeMap.get(slug)?.tone ?? 'cyan'}>{themeMap.get(slug)?.label ?? slug}</Tag>
          ))}
        </div>
        <h1 className="text-2xl font-bold leading-tight sm:text-3xl">{d.title}</h1>
      </header>

      <CyberCard tone="lime" className="space-y-4">
        {d.description_short ? <p className="leading-relaxed">{d.description_short}</p> : <p className="text-cyber-muted">Pas de description.</p>}
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          {rows.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3 border-b border-cyber-lime/10 py-1">
              <dt className="text-cyber-muted">{k}</dt>
              <dd className="font-mono">{v}</dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-wrap items-center gap-3">
          <NeonButton asChild tone="lime">
            <a href={d.url} target="_blank" rel="noopener noreferrer">
              Ouvrir sur data.gouv.fr <ExternalLink aria-hidden="true" className="h-4 w-4" />
              <span className="sr-only">(nouvel onglet)</span>
            </a>
          </NeonButton>
          <FavoriteButton targetType="dataset" targetId={d.id} />
        </div>
      </CyberCard>

      {d.tags.length > 0 && (
        <section aria-labelledby="h-tags" className="space-y-2">
          <h2 id="h-tags" className="font-mono text-sm uppercase tracking-widest text-cyber-cyan">Mots-clés</h2>
          <ul className="flex flex-wrap gap-1.5">
            {d.tags.map((t) => (
              <li key={t}><Tag>{t}</Tag></li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="h-terr" className="space-y-2">
        <h2 id="h-terr" className="font-mono text-sm uppercase tracking-widest text-cyber-cyan">Territoires</h2>
        <TerritoryLinks ids={d.territory_ids} />
      </section>

      <ResourcesSection id={d.id} />
    </article>
  );
}

/** Fichiers du jeu de données (téléchargement + aperçu), lus en direct sur data.gouv.fr. */
function ResourcesSection({ id, preloaded }: { id: string; preloaded?: LiveDetail }) {
  const [detail, setDetail] = useState<LiveDetail | null>(preloaded ?? null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (preloaded) return;
    const ctl = new AbortController();
    setError('');
    liveDataset(id, ctl.signal)
      .then(setDetail)
      .catch((e: unknown) => {
        if (e instanceof DOMException && e.name === 'AbortError') return;
        setError(e instanceof Error ? e.message : 'Fichiers indisponibles.');
      });
    return () => ctl.abort();
  }, [id, preloaded]);
  return (
    <section aria-labelledby="h-files" className="space-y-3">
      <h2 id="h-files" className="font-mono text-sm uppercase tracking-widest text-cyber-lime">
        Fichiers et données{detail ? ` (${detail.resources_count})` : ''}
      </h2>
      {!detail && !error && <p role="status" className="font-mono text-sm text-cyber-muted">Chargement des fichiers…</p>}
      {error && <p role="status" className="text-sm text-cyber-muted">{error} Utilisez le lien « Ouvrir sur data.gouv.fr ».</p>}
      {detail && <ResourceList resources={detail.resources} />}
    </section>
  );
}

/** Jeu de données absent de l'index local : fiche construite en direct depuis data.gouv.fr. */
function LiveDatasetView({ d }: { d: LiveDetail }) {
  const rows: [string, React.ReactNode][] = [
    ['Producteur', d.producer ?? '—'],
    ['Licence', d.license ?? '—'],
    ['Fréquence de mise à jour', d.frequency ?? '—'],
    ['Dernière modification', formatDate(d.last_modified)],
    ['Création', formatDate(d.created_at)],
    ['Fichiers', d.resources_count],
  ];
  const formats = Array.from(new Set(d.resources.map((r) => r.format).filter(Boolean)));
  return (
    <article className="space-y-6">
      <NeonButton asChild variant="ghost" size="sm">
        <Link href="/data/?src=live">← Recherche data.gouv.fr</Link>
      </NeonButton>
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          {formats.map((f) => (
            <Tag key={f} tone="lime">{f.toUpperCase()}</Tag>
          ))}
          <Tag tone="amber">Lu en direct sur data.gouv.fr</Tag>
        </div>
        <h1 className="text-2xl font-bold leading-tight sm:text-3xl">{d.title}</h1>
      </header>
      <CyberCard tone="lime" className="space-y-4">
        {d.description ? <p className="leading-relaxed">{d.description}</p> : <p className="text-cyber-muted">Pas de description.</p>}
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          {rows.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3 border-b border-cyber-lime/10 py-1">
              <dt className="text-cyber-muted">{k}</dt>
              <dd className="font-mono">{v}</dd>
            </div>
          ))}
        </dl>
        <NeonButton asChild tone="lime">
          <a href={d.url} target="_blank" rel="noopener noreferrer">
            Ouvrir sur data.gouv.fr <ExternalLink aria-hidden="true" className="h-4 w-4" />
            <span className="sr-only">(nouvel onglet)</span>
          </a>
        </NeonButton>
      </CyberCard>
      {d.tags.length > 0 && (
        <section aria-labelledby="h-tags" className="space-y-2">
          <h2 id="h-tags" className="font-mono text-sm uppercase tracking-widest text-cyber-cyan">Mots-clés</h2>
          <ul className="flex flex-wrap gap-1.5">
            {d.tags.map((t) => (
              <li key={t}><Tag>{t}</Tag></li>
            ))}
          </ul>
        </section>
      )}
      <ResourcesSection id={d.id} preloaded={d} />
    </article>
  );
}
