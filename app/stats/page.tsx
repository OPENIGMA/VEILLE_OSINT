import type { Metadata } from 'next';
import { StatsView } from './stats-view';

export const metadata: Metadata = {
  title: 'Statistiques',
  description: 'Activité de la veille : volumes par jour, gravité des menaces, thèmes, sources et formats de données.',
};

export default function StatsPage() {
  return <StatsView />;
}
