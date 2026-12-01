'use client';

import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { CyberCard } from '@/components/ui/cyber-card';
import { NeonButton } from '@/components/ui/neon-button';
import { Tag } from '@/components/chip';
import { formatDate } from '@/components/result-card';
import { formatBytes, livePreview, type LivePreview, type LiveResource } from '@/lib/datagouv-live';

/** Aperçu des lignes d'un fichier CSV/XLSX (API tabulaire de data.gouv.fr), sans rien télécharger. */
function PreviewTable({ resource }: { resource: LiveResource }) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<LivePreview | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!resource.id) return;
    const ctl = new AbortController();
    setLoading(true);
    setError('');
    livePreview(resource.id, page, ctl.signal)
      .then((d) => {
        setData(d);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (e instanceof DOMException && e.name === 'AbortError') return;
        setError(e instanceof Error ? e.message : 'Aperçu indisponible.');
        setLoading(false);
      });
    return () => ctl.abort();
  }, [resource.id, page]);

  if (loading && !data) return <p role="status" className="font-mono text-sm text-cyber-muted">Chargement de l’aperçu…</p>;
  if (error)
    return (
      <p role="alert" className="text-sm text-cyber-amber">
        {error} Le fichier est peut-être trop volumineux ou pas encore analysé : utilisez le téléchargement.
      </p>
    );
  if (!data) return null;
  const pages = data.total !== null ? Math.max(1, Math.ceil(data.total / data.page_size)) : null;
  return (
    <div className="space-y-2">
      <div
        role="region"
        aria-label={`Aperçu de ${resource.title}`}
        tabIndex={0}
        className="max-h-96 overflow-auto rounded-md border border-cyber-lime/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyber-lime"
      >
        <table className="w-full min-w-max border-collapse text-left font-mono text-xs">
          <caption className="sr-only">
            Aperçu de {resource.title} : page {data.page}{pages ? ` sur ${pages}` : ''}
          </caption>
          <thead className="sticky top-0 bg-cyber-card">
            <tr>
              {data.columns.map((c) => (
                <th key={c} scope="col" className="border-b border-cyber-lime/30 px-2 py-1.5 text-cyber-lime">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row, i) => (
              <tr key={i} className="odd:bg-white/[0.03]">
                {row.map((cell, j) => (
                  <td key={j} className="max-w-[24rem] truncate border-b border-white/5 px-2 py-1" title={cell}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-xs text-cyber-muted">
        <span>
          {data.total !== null ? `${data.total.toLocaleString('fr-FR')} lignes` : 'Nombre de lignes inconnu'} · page {data.page}
          {pages ? ` / ${pages}` : ''}
        </span>
        <NeonButton size="sm" variant="outline" tone="lime" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>
          ← Précédent
        </NeonButton>
        <NeonButton size="sm" variant="outline" tone="lime" disabled={loading || (pages !== null ? page >= pages : data.rows.length < data.page_size)} onClick={() => setPage((p) => p + 1)}>
          Suivant →
        </NeonButton>
      </div>
    </div>
  );
}

/** Liste des fichiers d'un jeu de données : téléchargement direct + aperçu des lignes. */
export function ResourceList({ resources }: { resources: LiveResource[] }) {
  const [open, setOpen] = useState<string | null>(null);
  if (resources.length === 0) return <p className="text-sm text-cyber-muted">Aucun fichier déposé sur ce jeu de données.</p>;
  return (
    <ul className="space-y-3">
      {resources.map((r, i) => {
        const key = r.id ?? `r${i}`;
        const isOpen = open === key;
        return (
          <li key={key}>
            <CyberCard tone="lime" className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                {r.format && <Tag tone="lime">{r.format.toUpperCase()}</Tag>}
                <span className="min-w-0 flex-1 font-semibold">{r.title}</span>
                {r.filesize !== null && <span className="font-mono text-xs text-cyber-muted">{formatBytes(r.filesize)}</span>}
              </div>
              {r.description && <p className="text-sm text-cyber-muted">{r.description}</p>}
              <div className="flex flex-wrap items-center gap-2">
                {r.url && (
                  <NeonButton asChild size="sm" variant="outline" tone="lime">
                    <a href={r.url} target="_blank" rel="noopener noreferrer">
                      Télécharger <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
                      <span className="sr-only">(nouvel onglet)</span>
                    </a>
                  </NeonButton>
                )}
                {r.previewable && (
                  <NeonButton size="sm" tone="lime" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : key)}>
                    {isOpen ? 'Masquer l’aperçu' : 'Aperçu des données'}
                  </NeonButton>
                )}
                {r.last_modified && <span className="ml-auto text-xs text-cyber-muted">Modifié le {formatDate(r.last_modified)}</span>}
              </div>
              {isOpen && <PreviewTable resource={r} />}
            </CyberCard>
          </li>
        );
      })}
    </ul>
  );
}
