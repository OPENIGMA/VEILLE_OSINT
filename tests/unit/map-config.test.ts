import test from 'node:test';
import assert from 'node:assert/strict';
import { basemap, cartoTileUrl } from '../../lib/map-config.ts';

test('cartoTileUrl : sans clé valide, aucune adresse (aucune requête non authentifiée)', () => {
  assert.equal(cartoTileUrl(''), null);
  assert.equal(cartoTileUrl('  '), null);
  assert.equal(cartoTileUrl('court'), null);
  assert.equal(cartoTileUrl('clé avec espace et "guillemets"'), null);
});

test('basemap : sans clé → OpenStreetMap assombri avec crédit visible ; avec clé → CARTO Dark Matter', () => {
  const osm = basemap('');
  assert.equal(osm.provider, 'osm');
  assert.equal(osm.url, 'https://tile.openstreetmap.org/{z}/{x}/{y}.png');
  assert.equal(osm.darken, true);
  assert.match(osm.attribution, /openstreetmap\.org\/copyright/);
  assert.doesNotMatch(osm.attribution, /CARTO/);
  assert.equal(basemap('mauvaise clé').provider, 'osm', 'clé invalide → repli OSM');

  const carto = basemap(' abcDEF123456_-x ');
  assert.equal(carto.provider, 'carto');
  assert.equal(carto.url, 'https://basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}.png?key=abcDEF123456_-x');
  assert.equal(carto.darken, false);
  assert.match(carto.attribution, /OpenStreetMap/);
  assert.match(carto.attribution, /carto\.com\/attributions/);
});
