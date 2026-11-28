// Phuket map in a video-game radar style: dark land, bright roads, deep blue sea, round blips.
// Real map data from OpenFreeMap (OpenStreetMap vector tiles, no key needed), drawn with MapLibre GL (vendored in /js/vendor/maplibre).
import { esc, icon } from './lib.js';

const ML_VER = '4.7.1';
const TILES = 'https://tiles.openfreemap.org/planet';
export const PHUKET = { center: [98.33, 7.91], bounds: [[97.9, 7.55], [98.75, 8.25]] };

let loading = null;
export function loadMapLibre() {
  if (window.maplibregl) return Promise.resolve(window.maplibregl);
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = `/js/vendor/maplibre/maplibre-gl.css?v=${ML_VER}`;
    document.head.appendChild(css);
    const s = document.createElement('script');
    s.src = `/js/vendor/maplibre/maplibre-gl.js?v=${ML_VER}`;
    s.onload = () => resolve(window.maplibregl);
    s.onerror = () => { loading = null; reject(new Error('Карта не загрузилась. Проверьте интернет.')); };
    document.head.appendChild(s);
  });
  return loading;
}

// ---------- the look ----------
const C = {
  land: '#1c1d23', landuse: '#202128', green: '#1b2a22', sand: '#2d2a24',
  water: '#14304d', shore: '#2f6aa3', building: '#2a2b33',
  casing: '#0b0b0e', minor: '#4b4c57', mid: '#8d8e9b', major: '#e4e4ec',
  label: '#f1f1f6', halo: '#08080a', sea: '#7fb2e6', accent: '#8B5FCF',
};
const NAME = ['coalesce', ['get', 'name:en'], ['get', 'name_en'], ['get', 'name_int'], ['get', 'name:latin'], ['get', 'name']];
const w = (z1, v1, z2, v2) => ['interpolate', ['exponential', 1.6], ['zoom'], z1, v1, z2, v2];
const road = (id, classes, color, [z1, v1, z2, v2], casing = true) => [
  ...(casing ? [{ id: `${id}-case`, type: 'line', source: 'omt', 'source-layer': 'transportation',
    filter: ['in', ['get', 'class'], ['literal', classes]],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': C.casing, 'line-width': w(z1, v1 + 1.5, z2, v2 + 4) } }] : []),
  { id, type: 'line', source: 'omt', 'source-layer': 'transportation',
    filter: ['in', ['get', 'class'], ['literal', classes]],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': color, 'line-width': w(z1, v1, z2, v2) } },
];

export const STYLE = {
  version: 8,
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: { omt: { type: 'vector', url: TILES } },
  layers: [
    { id: 'bg', type: 'background', paint: { 'background-color': C.land } },
    { id: 'landuse', type: 'fill', source: 'omt', 'source-layer': 'landuse', paint: { 'fill-color': C.landuse } },
    { id: 'green', type: 'fill', source: 'omt', 'source-layer': 'landcover',
      filter: ['in', ['get', 'class'], ['literal', ['wood', 'grass', 'farmland', 'wetland']]], paint: { 'fill-color': C.green } },
    { id: 'sand', type: 'fill', source: 'omt', 'source-layer': 'landcover', filter: ['==', ['get', 'class'], 'sand'], paint: { 'fill-color': C.sand } },
    { id: 'park', type: 'fill', source: 'omt', 'source-layer': 'park', paint: { 'fill-color': C.green, 'fill-opacity': 0.9 } },
    { id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', paint: { 'fill-color': C.water } },
    { id: 'shore', type: 'line', source: 'omt', 'source-layer': 'water', paint: { 'line-color': C.shore, 'line-width': w(9, 0.6, 16, 2.5), 'line-opacity': 0.8 } },
    { id: 'waterway', type: 'line', source: 'omt', 'source-layer': 'waterway', paint: { 'line-color': C.water, 'line-width': 1.2 } },
    { id: 'runway', type: 'line', source: 'omt', 'source-layer': 'aeroway', filter: ['==', ['geometry-type'], 'LineString'],
      paint: { 'line-color': '#3a3b45', 'line-width': w(10, 2, 15, 30) } },
    { id: 'building', type: 'fill', source: 'omt', 'source-layer': 'building', minzoom: 14, paint: { 'fill-color': C.building } },
    ...road('road-minor', ['minor', 'service', 'track'], C.minor, [12, 0.6, 18, 9], false),
    ...road('road-mid', ['tertiary', 'secondary'], C.mid, [9, 0.8, 18, 13]),
    ...road('road-major', ['primary', 'trunk', 'motorway'], C.major, [8, 1.4, 18, 18]),
    { id: 'road-name', type: 'symbol', source: 'omt', 'source-layer': 'transportation_name', minzoom: 13,
      filter: ['in', ['get', 'class'], ['literal', ['primary', 'trunk', 'secondary', 'tertiary', 'minor']]],
      layout: { 'symbol-placement': 'line', 'text-field': NAME, 'text-font': ['Noto Sans Bold'], 'text-size': 10.5, 'text-transform': 'uppercase', 'text-letter-spacing': 0.08 },
      paint: { 'text-color': '#c9c9d4', 'text-halo-color': C.halo, 'text-halo-width': 2 } },
    { id: 'water-name', type: 'symbol', source: 'omt', 'source-layer': 'water_name',
      layout: { 'text-field': NAME, 'text-font': ['Noto Sans Italic'], 'text-size': 12, 'text-letter-spacing': 0.15 },
      paint: { 'text-color': C.sea, 'text-halo-color': C.halo, 'text-halo-width': 1.5 } },
    { id: 'place', type: 'symbol', source: 'omt', 'source-layer': 'place',
      filter: ['in', ['get', 'class'], ['literal', ['city', 'town', 'village', 'suburb']]],
      layout: { 'text-field': NAME, 'text-font': ['Noto Sans Bold'], 'text-transform': 'uppercase', 'text-letter-spacing': 0.2,
        'text-size': ['match', ['get', 'class'], 'city', 15, 'town', 13, 11] },
      paint: { 'text-color': C.label, 'text-halo-color': C.halo, 'text-halo-width': 2.2 } },
  ],
};

// ---------- blips ----------
const BLIP_IC = {
  base: '<b>103</b>',
  spot: '<svg viewBox="0 0 24 24"><path d="m12 3 2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z"/></svg>',
  drop: '<svg viewBox="0 0 24 24"><path d="M12 2.5 19.5 21 12 16.8 4.5 21z"/></svg>',
  bike: '<svg viewBox="0 0 24 24"><circle cx="6" cy="16" r="3.2"/><circle cx="18" cy="16" r="3.2"/><path d="M6 16h7l3-7h3M10 9h4"/></svg>',
};
export function blipEl(kind, label = '') {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = `blip blip-${kind}`;
  el.innerHTML = `<i>${BLIP_IC[kind] || BLIP_IC.spot}</i>${label ? `<span>${esc(label)}</span>` : ''}`;
  return el;
}

export async function createMap(el, opts = {}) {
  const ml = await loadMapLibre();
  const map = new ml.Map({
    container: el, style: STYLE, center: opts.center || PHUKET.center, zoom: opts.zoom ?? 10.4,
    maxBounds: PHUKET.bounds, minZoom: 9, maxZoom: 17.5, attributionControl: false,
    dragRotate: false, pitchWithRotate: false, touchPitch: false,
  });
  map.touchZoomRotate.disableRotation();
  map.addControl(new ml.AttributionControl({ compact: true, customAttribution: '© OpenStreetMap · OpenFreeMap' }));
  // Free the WebGL map once its screen is gone, so its handlers do not run on the next page
  const off = () => {
    if (el.isConnected) return;
    window.removeEventListener('hashchange', later);
    try { map.remove(); } catch {}
  };
  const later = () => setTimeout(off, 0);
  window.addEventListener('hashchange', later);
  return { map, ml };
}

// Nearest named spot to a point, for the «zone» label in the corner
export function nearest(spots, lng, lat) {
  let best = null, d = Infinity;
  for (const s of spots) {
    const x = (s.lng - lng) * Math.cos(lat * Math.PI / 180), y = s.lat - lat, dd = x * x + y * y;
    if (dd < d) { d = dd; best = s; }
  }
  return best;
}

export const routeLink = (lat, lng) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`;
export const mapIcon = (n = 22) => icon('pin', n);
