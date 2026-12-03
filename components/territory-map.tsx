'use client';

import { useEffect, useRef, useState } from 'react';
import type { Map as LeafletMap, LayerGroup } from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { METRIC_LABEL, metricValue, searchHref, type MapRow, type Metric } from '@/lib/overview';

export interface MapViewport {
  center: [number, number];
  zoom: number;
  /** Change à chaque demande de recentrage (même vue redemandée) */
  id: number;
}

const TILES = 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png';
const ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>';

const TONE: Record<Metric, string> = { all: 'cyan', articles: 'cyan', threats: 'magenta', datasets: 'lime' };

/**
 * Carte à bulles : fond CartoDB Dark Matter, une bulle par territoire, taille
 * proportionnelle au volume. Chaque bulle est atteignable au clavier (Tab, Entrée).
 * Leaflet n'est chargé qu'à l'affichage (import dynamique, inutilisable côté serveur).
 */
export function TerritoryMap({ rows, metric, viewport }: { rows: MapRow[]; metric: Metric; viewport: MapViewport }) {
  const host = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const layerRef = useRef<LayerGroup | null>(null);
  const leafletRef = useRef<typeof import('leaflet') | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  // Création de la carte (une seule fois)
  useEffect(() => {
    let disposed = false;
    (async () => {
      try {
        const L = (await import('leaflet')).default;
        if (disposed || !host.current) return;
        leafletRef.current = L;
        const map = L.map(host.current, {
          center: viewport.center,
          zoom: viewport.zoom,
          minZoom: 2,
          maxZoom: 12,
          zoomControl: false,
          scrollWheelZoom: false, // évite de « piéger » le défilement de la page
          dragging: !L.Browser.mobile,
          worldCopyJump: true,
        });
        L.control.zoom({ zoomInTitle: 'Zoom avant', zoomOutTitle: 'Zoom arrière' }).addTo(map);
        L.tileLayer(TILES, { subdomains: 'abcd', maxZoom: 19, attribution: ATTRIBUTION }).addTo(map);
        layerRef.current = L.layerGroup().addTo(map);
        mapRef.current = map;
        setReady(true);
      } catch {
        if (!disposed) setFailed(true);
      }
    })();
    return () => {
      disposed = true;
      mapRef.current?.remove();
      mapRef.current = null;
      layerRef.current = null;
      setReady(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Recentrage demandé (boutons « Métropole », « Corse »…)
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) map.setView(viewport.center, viewport.zoom, { animate: false });
    else map.flyTo(viewport.center, viewport.zoom, { duration: 0.8 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewport.id, ready]);

  // Bulles
  useEffect(() => {
    const L = leafletRef.current;
    const layer = layerRef.current;
    if (!ready || !L || !layer) return;
    layer.clearLayers();
    const shown = rows.filter((r) => metricValue(r, metric) > 0);
    const max = Math.max(1, ...shown.map((r) => metricValue(r, metric)));
    for (const r of shown) {
      const v = metricValue(r, metric);
      const size = Math.round(28 + 46 * Math.sqrt(v / max));
      const icon = L.divIcon({
        className: 'map-bubble-wrap',
        html: `<span class="map-bubble map-bubble-${TONE[metric]}" style="width:${size}px;height:${size}px">${v.toLocaleString('fr-FR')}</span>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
        popupAnchor: [0, -size / 2],
      });
      const summary = `${r.name} : ${v.toLocaleString('fr-FR')} (${METRIC_LABEL[metric].toLowerCase()})`;
      const marker = L.marker([r.lat, r.lon], { icon, title: summary, keyboard: true, riseOnHover: true });
      marker.on('add', () => {
        const el = marker.getElement();
        if (el) el.setAttribute('aria-label', summary);
      });

      // Contenu de la fenêtre construit en DOM (aucun HTML issu de la base)
      const box = document.createElement('div');
      const h = document.createElement('strong');
      h.textContent = r.name;
      box.appendChild(h);
      const ul = document.createElement('ul');
      ul.className = 'map-popup-list';
      for (const [label, n] of [['Articles', r.articles], ['Menaces', r.threats], ['Jeux de données', r.datasets]] as const) {
        const li = document.createElement('li');
        li.textContent = `${label} : ${n.toLocaleString('fr-FR')}`;
        ul.appendChild(li);
      }
      box.appendChild(ul);
      const a = document.createElement('a');
      a.href = searchHref(r.territory_id, metric);
      a.textContent = 'Voir ces contenus →';
      box.appendChild(a);
      marker.bindPopup(box, { closeButton: true, autoPanPadding: [24, 24] });
      // Leaflet fournit « Close popup » en anglais : on le francise
      marker.on('popupopen', (e) => {
        e.popup.getElement()?.querySelector('.leaflet-popup-close-button')?.setAttribute('aria-label', 'Fermer la fenêtre');
      });
      marker.addTo(layer);
    }
  }, [rows, metric, ready]);

  if (failed) {
    return (
      <p role="alert" className="rounded-md border border-cyber-amber/50 p-4 text-sm text-cyber-amber">
        La carte n’a pas pu se charger (réseau ou navigateur). Les mêmes données sont dans le tableau ci-dessous.
      </p>
    );
  }
  return (
    <div
      ref={host}
      role="region"
      aria-label="Carte interactive de France : une bulle par territoire. Le même contenu est disponible dans le tableau sous la carte."
      className="h-[26rem] w-full overflow-hidden rounded-lg border border-cyber-cyan/30 bg-cyber-bg sm:h-[34rem]"
    />
  );
}
