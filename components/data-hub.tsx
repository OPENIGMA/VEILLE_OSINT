'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { SearchWorkspace } from '@/components/search-workspace';
import { DatagouvLiveSearch } from '@/components/datagouv-live-search';
import { cn } from '@/lib/utils';

const TAB =
  'rounded-md border px-4 py-2 font-mono text-sm transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyber-cyan';

/** Page « Jeux de données » : index local filtrable (territoires, thèmes) + catalogue complet data.gouv.fr en direct. */
export function DataHub() {
  const live = useSearchParams().get('src') === 'live';
  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <h1 className="font-mono text-3xl font-bold text-cyber-lime">Jeux de données</h1>
        <p className="max-w-3xl text-cyber-muted">
          Consultez l’ensemble du catalogue data.gouv.fr : données et fichiers téléchargeables, avec aperçu des lignes pour les CSV et classeurs Excel.
        </p>
      </header>
      <nav aria-label="Source des jeux de données" className="flex flex-wrap gap-2">
        <Link
          href="/data/"
          aria-current={live ? undefined : 'page'}
          className={cn(TAB, live ? 'border-cyber-cyan/30 text-cyber-muted hover:text-cyber-cyan' : 'border-cyber-cyan bg-cyber-cyan/10 text-cyber-cyan')}
        >
          Index local (vos territoires et thèmes)
        </Link>
        <Link
          href="/data/?src=live"
          aria-current={live ? 'page' : undefined}
          className={cn(TAB, live ? 'border-cyber-lime bg-cyber-lime/10 text-cyber-lime' : 'border-cyber-lime/30 text-cyber-muted hover:text-cyber-lime')}
        >
          Tout data.gouv.fr (en direct)
        </Link>
      </nav>
      {live ? <DatagouvLiveSearch /> : <SearchWorkspace variant="data" hideHeader />}
    </div>
  );
}
