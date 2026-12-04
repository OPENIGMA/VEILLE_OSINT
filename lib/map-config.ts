/**
 * Fond de carte.
 *
 * Par défaut : tuiles OpenStreetMap (sans clé), assombries par un filtre CSS pour le style
 * « Mission Control ». Politique d'usage OSM : crédit visible, aucun pré-téléchargement,
 * en-tête Referer conservé ; service « au mieux » (aucune garantie, blocage possible sans
 * préavis en cas d'usage excessif).
 *
 * Option : CARTO « Dark Matter ». Depuis le 25 septembre 2026, CARTO exige une clé pour ses
 * tuiles raster (filigrane « API KEY REQUIRED » sinon). Elle est gratuite en usage non
 * commercial (5 millions de tuiles par mois), sans compte :
 *   https://www.carto.com/basemaps/apikey/  (ou dashboard.basemaps.carto.com)
 * Cette clé est PUBLIQUE par nature (le navigateur l'envoie à CARTO) : la restreindre à
 * l'adresse du site dans le tableau de bord CARTO, et ne jamais la partager avec un autre projet.
 * Collée ci-dessous, elle remplace OpenStreetMap ; sinon (clé vide ou invalide) : OpenStreetMap.
 * La variable de build NEXT_PUBLIC_CARTO_KEY prend le pas (tests).
 */
export const CARTO_KEY_PUBLIC = '';

export const CARTO_KEY: string = (process.env.NEXT_PUBLIC_CARTO_KEY || CARTO_KEY_PUBLIC).trim();

export interface Basemap {
  provider: 'carto' | 'osm';
  url: string;
  attribution: string;
  maxZoom: number;
  /** vrai si les tuiles sont claires et doivent être assombries par CSS */
  darken: boolean;
}

const OSM_CREDIT = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

/** Adresse des tuiles CARTO ; null sans clé valide (aucune requête non authentifiée). */
export function cartoTileUrl(key: string): string | null {
  const k = key.trim();
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(k)) return null;
  return `https://basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}.png?key=${encodeURIComponent(k)}`;
}

export function basemap(key: string): Basemap {
  const carto = cartoTileUrl(key);
  if (carto) {
    return {
      provider: 'carto',
      url: carto,
      attribution: `${OSM_CREDIT} &copy; <a href="https://carto.com/attributions">CARTO</a>`,
      maxZoom: 19,
      darken: false,
    };
  }
  return { provider: 'osm', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', attribution: OSM_CREDIT, maxZoom: 19, darken: true };
}
