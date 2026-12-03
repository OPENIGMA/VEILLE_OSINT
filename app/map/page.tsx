import type { Metadata } from 'next';
import { MapView } from './map-view';

export const metadata: Metadata = {
  title: 'Carte',
  description: 'Carte des contenus de veille par région et par département, fond sombre.',
};

export default function MapPage() {
  return <MapView />;
}
