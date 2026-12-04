import React, { useEffect, useRef, useState, useMemo } from 'react';
import maplibregl from 'maplibre-gl';
import { I18N, LANGS, fill } from './i18n.js';
import {
  Layers,
  MapPin,
  Download,
  Search,
  Flame,
  CircleDot,
  Calendar,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  Building2,
  Info,
  Check,
  Crosshair,
  SlidersHorizontal,
  Map as MapIcon,
  ShieldAlert,
  BookOpen,
  Loader2,
  X,
  Eye,
  EyeOff,
  Satellite,
  Palette,
  Clock,
  TriangleAlert,
  CircleCheckBig,
  Users
} from 'lucide-react';

/* ==========================================================================
   LAB BRAND COLOR PALETTE (From GeoinnovationLab+ Flyer)
   design/demet: see DESIGN.md. Accent #08519c is the ONLY interface accent; #00364e is retired.
   Colour on the page belongs to the data (damage grades, sectors, district scale).
   ========================================================================== */

/* Sector colours (design/demet): 12 sectors grouped into 6 colour groups.
   No reds or oranges here — those are reserved for UNOSAT damage severity. */
/* design/demet (critique #2): 3 sector colours + grey, the set that passed the dataviz colour-blind
   check for maps (all pairs). Transport and community/culture/admin share grey "Other"; the sector
   names and counts in the list are unchanged, only the colour grouping is coarser. */
const SECTOR_GROUPS = {
  housing: { label: 'Housing', color: '#008300' },
  social: { label: 'Education, health & aid', color: '#6250d6' },
  economy: { label: 'Economy & industry', color: '#e87ba4' },
  other: { label: 'Other (transport, culture, admin, unrecorded)', color: '#9ca3af' }
};

const SECTOR_CONFIG = {
  'Residential': { group: 'housing', label: 'Residential & Housing' },
  'School or childcare': { group: 'social', label: 'Schools, Uni & Childcare' },
  'Healthcare': { group: 'social', label: 'Healthcare & Hospitals' },
  'Humanitarian': { group: 'social', label: 'Humanitarian Facilities' },
  'Commercial': { group: 'economy', label: 'Commercial & Urban Economy' },
  'Industrial': { group: 'economy', label: 'Industrial & Energy' },
  'Food/Food Infrastructure': { group: 'economy', label: 'Food & Agriculture Infra' },
  'Roads/Highways/Transport': { group: 'other', label: 'Roads, Transport & Bridges' },
  'Administrative': { group: 'other', label: 'Administrative & Municipal' },
  'Cultural': { group: 'other', label: 'Cultural & Heritage' },
  'Religious': { group: 'other', label: 'Religious & Community' },
  'Unclassified Civilian': { group: 'other', label: 'Other Civilian Infrastructure' },
  'Undefined': { group: 'other', label: 'Sector not recorded' }
};
for (const cfg of Object.values(SECTOR_CONFIG)) cfg.color = SECTOR_GROUPS[cfg.group].color;
const sectorCfg = (sec) => SECTOR_CONFIG[sec] || SECTOR_CONFIG['Unclassified Civilian'];

/* District shading (design/demet): a single neutral blue scale for the number of
   DOCUMENTED civilian incidents. Only the incident dataset covers the whole city, so only
   it is comparable between districts. UNOSAT buildings are NOT added in, because UNOSAT
   assessed only part of the city and would inflate the districts it happened to cover.
   It is not a priority ranking. */
const DOC_LEVELS = [
  // dataviz-validated ordinal ramp (blue 600/450/350/250): every step stays visible on white
  { min: 75, label: 'Very high', color: '#184f95' },
  { min: 40, label: 'High', color: '#2a78d6' },
  { min: 20, label: 'Moderate', color: '#5598e7' },
  { min: 0, label: 'Low', color: '#86b6ef' }
];
const DISTRICT_METRIC = 'bellingcat_count';
const docLevel = (count) => DOC_LEVELS.find((l) => (count || 0) >= l.min);

/* Data age (design/demet): every record shows how old its observation is. */
const TODAY = new Date();
// design/demet: dates and ages follow the page language (set on every render from the language switch)
const DATE_LANG = { locale: 'en-GB', yearsOld: '{n} years old', monthsOld: '{n} months old' };
function ageInfo(dateStr) {
  if (!dateStr) return null;
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return null;
  const years = (TODAY - d) / (365.25 * 24 * 3600 * 1000);
  const num = (v, digits) => v.toLocaleString(DATE_LANG.locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const text =
    years < 1
      ? DATE_LANG.monthsOld.replace('{n}', num(Math.max(1, Math.round(years * 12)), 0))
      : DATE_LANG.yearsOld.replace('{n}', num(years, 1));
  return { years, text, stale: years > 2 };
}
const fmtDate = (dateStr) => {
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return `${d.toLocaleDateString(DATE_LANG.locale, { day: 'numeric', month: 'short' })} ${d.getFullYear()}`;
};

/* Single source of truth for UNOSAT damage colours (design/demet).
   Map, legend, tooltip and inspector all read from here, so they can never drift apart.
   Building grades use one ordered red→orange→sand ramp (darker = worse);
   craters and "other" are not building grades, so they get separate, muted hues. */
const UNOSAT_GRADES = {
  'Destroyed': { color: '#7f0f1e', label: 'Destroyed', desc: 'Structure flattened / total collapse' },
  'Severe Damage': { color: '#d0331c', label: 'Severe Damage', desc: 'Major wall collapse / roof failure' },
  'Moderate Damage': { color: '#f28c28', label: 'Moderate Damage', desc: 'Partial facade / roof puncture or blast damage' },
  'Possible Damage': { color: '#fde3b8', label: 'Possible Damage', desc: 'Possible structural / surrounding impact' },
  'Impact Crater / Field': { color: '#4b5563', label: 'Impact Crater', desc: 'Direct munition impact crater (not a building)' },
  'Other Structural Damage': { color: '#bab0ac', label: 'Other Damage', desc: 'Other assessed damage site' }
};
const UNOSAT_FALLBACK_COLOR = '#94a3b8';

// Pick dark or white text so labels stay readable on light colours (e.g. Possible Damage)
// dataviz review: pick white or dark ink by real (WCAG) contrast, not a brightness guess,
// so light badges like "Low" / "Moderate" get dark text and stay readable.
function relLum(hex) {
  const h = (hex || '').replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function textColorOn(hex) {
  const h = (hex || '').replace('#', '');
  if (h.length !== 6) return '#ffffff';
  const bg = relLum(h);
  const onWhite = 1.05 / (bg + 0.05);
  const onDark = (bg + 0.05) / (relLum('0f172a') + 0.05);
  return onDark > onWhite ? '#0f172a' : '#ffffff';
}

const BASEMAPS = {
  satellite: {
    name: 'Satellite Hybrid',
    subtitle: 'Esri VHR Imagery + Place Labels',
    tiles: [
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
    ],
    overlayLabels: [
      'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'
    ],
    attribution: 'Tiles © Esri — Maxar, Earthstar Geographics'
  },
  voyager: {
    name: 'Terrain & Streets',
    subtitle: 'Esri World Street Cartography',
    tiles: [
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}'
    ],
    attribution: 'Tiles © Esri — DeLorme, NAVTEQ, USGS'
  },
  osm: {
    name: 'OpenStreetMap',
    subtitle: 'Street & Building Level',
    tiles: [
      'https://a.tile.openstreetmap.org/{z}/{x}/{y}.png',
      'https://b.tile.openstreetmap.org/{z}/{x}/{y}.png'
    ],
    attribution: '© OpenStreetMap contributors'
  },
  positron: {
    name: 'Clean Light GIS',
    subtitle: 'Esri Light Gray Canvas',
    tiles: [
      'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}'
    ],
    attribution: 'Tiles © Esri — HERE, Garmin, OpenStreetMap'
  },
  topo: {
    name: 'Topographic Relief',
    subtitle: 'Esri World Topographic Map',
    tiles: [
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}'
    ],
    attribution: 'Tiles © Esri — USGS, NOAA'
  }
};

const CAMERA_PRESETS = {
  ukraine: {
    label: 'Ukraine Overview',
    shortLabel: 'Ukraine',
    center: [34.2, 48.35],
    zoom: 5.3,
    pitch: 0
  },
  kharkiv_oblast: {
    label: 'Kharkiv Oblast',
    shortLabel: 'Oblast',
    center: [36.55, 49.55],
    zoom: 7.4,
    pitch: 0
  },
  kharkiv_city: {
    label: 'Kharkiv Districts',
    shortLabel: 'City Districts',
    center: [36.265, 49.995],
    zoom: 11.1,
    pitch: 12
  },
  saltivka: {
    label: 'North Saltivka',
    shortLabel: 'Saltivka',
    center: [36.352, 50.041],
    // design/demet: closer, tilted view so the 3D apartment blocks read as a neighbourhood
    zoom: 15.3,
    pitch: 60,
    bearing: -25
  }
};

// Map colour expression built from SECTOR_CONFIG, so map and sidebar always match
// incidents are one neutral grey unless the Sectors tab is open (one colour story at a time)
const INCIDENT_NEUTRAL = '#5b6472';
const COLOR_MATCH_EXPR = [
  'match',
  ['get', 'primary_sector'],
  ...Object.entries(SECTOR_CONFIG).flatMap(([sec, cfg]) => [sec, cfg.color]),
  SECTOR_GROUPS.other.color
];

function createInitialStyle() {
  // design/demet: each raster source declares its deepest real zoom level (maxzoom). Zooming
  // further enlarges the last real tiles instead of showing Esri's "Map data not yet available".
  const sources = {
    'bm-satellite': {
      type: 'raster',
      tiles: BASEMAPS.satellite.tiles,
      tileSize: 256,
      maxzoom: 18,
      attribution: BASEMAPS.satellite.attribution
    },
    'bm-satellite-labels': {
      type: 'raster',
      tiles: BASEMAPS.satellite.overlayLabels,
      tileSize: 256,
      maxzoom: 16
    },
    'bm-voyager': {
      type: 'raster',
      tiles: BASEMAPS.voyager.tiles,
      tileSize: 256,
      maxzoom: 18,
      attribution: BASEMAPS.voyager.attribution
    },
    'bm-osm': {
      type: 'raster',
      tiles: BASEMAPS.osm.tiles,
      tileSize: 256,
      maxzoom: 19,
      attribution: BASEMAPS.osm.attribution
    },
    'bm-positron': {
      type: 'raster',
      tiles: BASEMAPS.positron.tiles,
      tileSize: 256,
      maxzoom: 16,
      attribution: BASEMAPS.positron.attribution
    },
    'bm-topo': {
      type: 'raster',
      tiles: BASEMAPS.topo.tiles,
      tileSize: 256,
      maxzoom: 17,
      attribution: BASEMAPS.topo.attribution
    },
    // Administrative Boundaries
    'main-boundaries': {
      type: 'geojson',
      data: '/data/kharkiv_main_boundaries.geojson'
    },
    'urban-districts': {
      type: 'geojson',
      data: '/data/kharkiv_urban_districts.geojson'
    },
    // design/demet: one label point per district (filled from the district data's center)
    'district-labels': {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] }
    },
    // Damage Datasets
    'damage-clustered': {
      type: 'geojson',
      data: '/data/ukraine_civilian_damage.geojson',
      cluster: true,
      clusterMaxZoom: 13,
      clusterRadius: 46
    },
    'damage-raw': {
      type: 'geojson',
      data: '/data/ukraine_civilian_damage.geojson'
    },
    'unosat-damage': {
      type: 'geojson',
      data: '/data/unosat_kharkiv_building_damage.geojson'
    },
    // design/demet: UNOSAT damage points matched to OSM building outlines
    // (made by src/match_unosat_osm_buildings.py), drawn as coloured 3D blocks
    'unosat-buildings-3d': {
      type: 'geojson',
      data: '/data/unosat_damaged_buildings_osm.geojson'
    },
    // design/demet: OpenStreetMap vector tiles (OpenMapTiles schema) from OpenFreeMap,
    // free and keyless. Only the 'building' layer is used, for the 3D blocks.
    'osm-vector': {
      type: 'vector',
      url: 'https://tiles.openfreemap.org/planet',
      attribution: '© OpenMapTiles © OpenStreetMap contributors'
    }
  };

  const layers = [
    // 1. Basemap Raster Layers (Satellite Hybrid Default)
    // design/demet: light basemap by default so the data reads clearly; satellite stays one click away
    { id: 'layer-satellite', type: 'raster', source: 'bm-satellite', layout: { visibility: 'none' } },
    { id: 'layer-voyager', type: 'raster', source: 'bm-voyager', layout: { visibility: 'none' } },
    { id: 'layer-osm', type: 'raster', source: 'bm-osm', layout: { visibility: 'none' } },
    { id: 'layer-positron', type: 'raster', source: 'bm-positron', layout: { visibility: 'visible' } },
    { id: 'layer-topo', type: 'raster', source: 'bm-topo', layout: { visibility: 'none' } },

    // 2. ADMINISTRATIVE BOUNDARIES (Ukraine National Border, Kharkiv Oblast, City Municipality, and 9 Urban Districts)
    // design/demet: quiet dark-grey lines for a light basemap. Hierarchy is shown by line
    // weight (country > oblast > city > district), not by colour, so colour stays free for data.
    {
      id: 'country-outline',
      type: 'line',
      source: 'main-boundaries',
      filter: ['==', ['get', 'boundary_type'], 'country'],
      paint: {
        'line-color': '#334155',
        'line-width': 2.2,
        'line-opacity': 0.85
      }
    },

    // 2a. Kharkiv Oblast: very light neutral tint + dashed perimeter
    {
      id: 'oblast-fill',
      type: 'fill',
      source: 'main-boundaries',
      filter: ['==', ['get', 'boundary_type'], 'oblast'],
      maxzoom: 9.5,
      paint: {
        'fill-color': '#64748b',
        'fill-opacity': 0.05
      }
    },
    {
      id: 'oblast-outline',
      type: 'line',
      source: 'main-boundaries',
      filter: ['==', ['get', 'boundary_type'], 'oblast'],
      paint: {
        'line-color': '#475569',
        'line-width': 1.6,
        'line-dasharray': [4, 2],
        'line-opacity': 0.85
      }
    },

    // 2b. 9 Kharkiv City Urban Districts (Interactive Choropleth + Crisp Borders)
    {
      id: 'districts-fill',
      type: 'fill',
      source: 'urban-districts',
      paint: {
        // Neutral blue scale for documented records (see DOC_LEVELS), not a traffic-light priority
        'fill-color': [
          'step',
          ['get', DISTRICT_METRIC],
          DOC_LEVELS[3].color,
          DOC_LEVELS[2].min, DOC_LEVELS[2].color,
          DOC_LEVELS[1].min, DOC_LEVELS[1].color,
          DOC_LEVELS[0].min, DOC_LEVELS[0].color
        ],
        // design/demet: full shading at city scale, fading to a faint tint at street level
        // so the ground under the 3D buildings is not painted blue
        'fill-opacity': [
          'interpolate',
          ['linear'],
          ['zoom'],
          12.5,
          ['case', ['boolean', ['feature-state', 'hover'], false], 0.42, ['boolean', ['feature-state', 'selected'], false], 0.5, 0.3],
          14.5,
          ['case', ['boolean', ['feature-state', 'hover'], false], 0.1, ['boolean', ['feature-state', 'selected'], false], 0.1, 0.05]
        ]
      }
    },
    {
      // thin white halo under the district line keeps it readable on top of the blue fill
      id: 'districts-outline-casing',
      type: 'line',
      source: 'urban-districts',
      paint: {
        'line-color': '#ffffff',
        'line-width': [
          'case',
          ['boolean', ['feature-state', 'selected'], false],
          5,
          2.5
        ],
        'line-opacity': 0.7
      }
    },
    {
      id: 'districts-outline',
      type: 'line',
      source: 'urban-districts',
      paint: {
        'line-color': [
          'case',
          ['boolean', ['feature-state', 'selected'], false],
          '#0f172a',
          ['boolean', ['feature-state', 'hover'], false],
          '#1e293b',
          '#64748b'
        ],
        'line-width': [
          'case',
          ['boolean', ['feature-state', 'selected'], false],
          3,
          ['boolean', ['feature-state', 'hover'], false],
          2,
          1
        ],
        'line-opacity': 0.95
      }
    },

    // 2c. Main Kharkiv City Outer Municipal Ring
    {
      id: 'city-outline',
      type: 'line',
      source: 'main-boundaries',
      filter: ['==', ['get', 'boundary_type'], 'city'],
      paint: {
        'line-color': '#1e293b',
        'line-width': 2,
        'line-opacity': 0.9
      }
    },

    // Satellite Hybrid Labels (Placed above district polygons so street/district names remain sharp)
    { id: 'layer-satellite-labels', type: 'raster', source: 'bm-satellite-labels', layout: { visibility: 'none' } },

    // 2d. 3D BUILDINGS (design/demet): OSM footprints extruded to their height. They grow out of
    // the ground between zoom 13.5 and 15, in quiet greys so the damage dots stay the focus.
    // Taller blocks are a touch darker, which gives the neighbourhood depth.
    {
      id: 'buildings-3d',
      type: 'fill-extrusion',
      source: 'osm-vector',
      'source-layer': 'building',
      minzoom: 13.5,
      filter: ['!=', ['get', 'hide_3d'], true],
      layout: { visibility: 'visible' },
      paint: {
        'fill-extrusion-color': [
          'interpolate',
          ['linear'],
          ['coalesce', ['get', 'render_height'], 6],
          0, '#eef1f4',
          20, '#dde3ea',
          50, '#c4cdd8'
        ],
        'fill-extrusion-height': [
          'interpolate',
          ['linear'],
          ['zoom'],
          13.5, 0,
          15, ['coalesce', ['get', 'render_height'], 6]
        ],
        'fill-extrusion-base': [
          'interpolate',
          ['linear'],
          ['zoom'],
          13.5, 0,
          15, ['coalesce', ['get', 'render_min_height'], 0]
        ],
        'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], 13.5, 0, 14.5, 0.92],
        'fill-extrusion-vertical-gradient': true
      }
    },

    // 2e. DAMAGED BUILDINGS IN 3D (design/demet): the same blocks, coloured by their worst
    // UNOSAT grade. Drawn slightly wider and taller than the grey block so they cover it cleanly.
    {
      id: 'unosat-buildings-3d',
      type: 'fill-extrusion',
      source: 'unosat-buildings-3d',
      minzoom: 13.5,
      layout: { visibility: 'visible' },
      paint: {
        'fill-extrusion-color': [
          'match',
          ['get', 'damage_grade'],
          ...Object.entries(UNOSAT_GRADES).flatMap(([grade, g]) => [grade, g.color]),
          UNOSAT_FALLBACK_COLOR
        ],
        'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 13.5, 0, 15, ['get', 'height']],
        'fill-extrusion-base': 0,
        'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], 13.5, 0, 14.5, 0.95],
        'fill-extrusion-vertical-gradient': true
      }
    },

    // 3. Heatmap Layer (Calibrated Kernel so isolated points stay tight inside polygon borders)
    {
      id: 'damage-heat',
      type: 'heatmap',
      source: 'damage-raw',
      layout: { visibility: 'none' },
      paint: {
        'heatmap-weight': 1,
        'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 4, 0.35, 8, 0.7, 11, 1.25, 14, 2.0],
        // design/demet: one-hue purple ramp (light = few, dark = many). No rainbow, and no
        // red, which is reserved for UNOSAT damage severity.
        'heatmap-color': [
          'interpolate',
          ['linear'],
          ['heatmap-density'],
          0, 'rgba(242, 240, 247, 0)',
          0.15, 'rgba(218, 218, 235, 0.55)',
          0.35, 'rgba(188, 189, 220, 0.75)',
          0.55, 'rgba(158, 154, 200, 0.85)',
          0.75, 'rgba(117, 107, 177, 0.92)',
          1, 'rgba(84, 39, 143, 0.97)'
        ],
        'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 4, 8, 7, 13, 10, 19, 14, 28],
        'heatmap-opacity': 0.88
      }
    },

    // 4. Bellingcat Incidents: Proportional Lab-Navy Cluster Halo & Circles
    {
      id: 'cluster-halo',
      type: 'circle',
      source: 'damage-clustered',
      filter: ['has', 'point_count'],
      layout: { visibility: 'visible' },
      paint: {
        // design/demet: neutral graphite, so clusters don't blend into the blue district fill
        'circle-color': '#2b2d31',
        'circle-opacity': 0.18,
        'circle-radius': [
          'interpolate',
          ['linear'],
          ['get', 'point_count'],
          2, 17,
          25, 26,
          100, 38,
          400, 52,
          800, 66
        ]
      }
    },
    {
      id: 'clusters',
      type: 'circle',
      source: 'damage-clustered',
      filter: ['has', 'point_count'],
      layout: { visibility: 'visible' },
      paint: {
        'circle-color': '#2b2d31',
        'circle-opacity': 0.92,
        'circle-stroke-width': 2,
        'circle-stroke-color': '#ffffff',
        'circle-stroke-opacity': 0.95,
        'circle-radius': [
          'interpolate',
          ['linear'],
          ['get', 'point_count'],
          2, 12,
          25, 19,
          100, 29,
          400, 42,
          800, 52
        ]
      }
    },
    {
      id: 'cluster-count',
      type: 'symbol',
      source: 'damage-clustered',
      filter: ['has', 'point_count'],
      layout: {
        visibility: 'visible',
        'text-field': '{point_count_abbreviated}',
        'text-font': ['Open Sans Semibold'],
        'text-size': 12
      },
      paint: {
        'text-color': '#ffffff'
      }
    },

    // 5. Bellingcat Individual Unclustered Points (White-Bordered Soft Halo Circles)
    {
      id: 'unclustered-point-halo',
      type: 'circle',
      source: 'damage-clustered',
      filter: ['!', ['has', 'point_count']],
      layout: { visibility: 'visible' },
      // design/demet: white casing (dot, dark ring, then a thin white ring). The old same-colour
      // halo melted blue Housing dots into the blue district fill; the dark ring keeps the
      // dot visible on the light basemap where a plain white ring disappeared.
      paint: {
        'circle-color': '#ffffff',
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, 6.6, 12, 8.8, 16, 11.5],
        'circle-opacity': 0.95
      }
    },
    {
      id: 'unclustered-point',
      type: 'circle',
      source: 'damage-clustered',
      filter: ['!', ['has', 'point_count']],
      layout: { visibility: 'visible' },
      paint: {
        'circle-color': COLOR_MATCH_EXPR,
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, 4, 12, 6, 16, 8.5],
        // design/demet: thin dark outline (white rings vanished on the light basemap)
        'circle-stroke-width': 1.2,
        'circle-stroke-color': '#1e293b',
        'circle-opacity': 0.95
      }
    },

    // 6. Bellingcat All Points Direct (In 'points' view mode)
    {
      id: 'all-points-direct',
      type: 'circle',
      source: 'damage-raw',
      layout: { visibility: 'none' },
      paint: {
        'circle-color': COLOR_MATCH_EXPR,
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, 3.5, 10, 5.5, 15, 8],
        'circle-stroke-width': 1.2,
        'circle-stroke-color': '#1e293b',
        'circle-opacity': 0.9
      }
    },

    // 7. PILLAR 2: UNOSAT BUILDING-LEVEL DAMAGE
    {
      id: 'unosat-buildings-target',
      type: 'circle',
      source: 'unosat-damage',
      minzoom: 12.5,
      layout: { visibility: 'visible' },
      paint: {
        'circle-color': 'rgba(0,0,0,0)',
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 12.5, 5, 14.5, 10, 17, 17],
        'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 12.5, 1, 15, 1.8],
        'circle-stroke-color': ['get', 'damage_color'],
        'circle-stroke-opacity': 0.85
      }
    },
    {
      id: 'unosat-buildings',
      type: 'circle',
      source: 'unosat-damage',
      layout: { visibility: 'visible' },
      paint: {
        'circle-color': ['get', 'damage_color'],
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 1.8, 11.5, 3.2, 14, 5.5, 17, 9.5],
        'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 8, 0.5, 12, 1.5, 15, 2.2],
        'circle-stroke-color': '#090d16',
        'circle-opacity': ['interpolate', ['linear'], ['zoom'], 6.5, 0.0, 9.2, 0.65, 11, 0.96],
        'circle-stroke-opacity': ['interpolate', ['linear'], ['zoom'], 6.5, 0.0, 9.2, 0.65, 11, 0.96]
      }
    },

    // 8. DISTRICT NAMES (design/demet, critique #1): dark text with a white halo so the names read on
    // every shade of the district scale; they grow slightly with zoom and fade out at street level,
    // where the 3D buildings take over.
    {
      id: 'district-labels',
      type: 'symbol',
      source: 'district-labels',
      minzoom: 9.5,
      layout: {
        'text-field': ['get', 'label'],
        'text-font': ['Open Sans Semibold'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 10, 12, 12, 14, 14, 16],
        'text-letter-spacing': 0.02,
        'text-max-width': 9,
        'text-allow-overlap': false,
        'text-padding': 4
      },
      paint: {
        'text-color': '#0f172a',
        'text-halo-color': 'rgba(255, 255, 255, 0.92)',
        'text-halo-width': 1.8,
        'text-halo-blur': 0.3,
        'text-opacity': ['interpolate', ['linear'], ['zoom'], 14.2, 1, 15.2, 0]
      }
    }
  ];

  return {
    version: 8,
    glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
    // soft light from the south-west so building walls get gentle shading
    light: { anchor: 'viewport', color: '#ffffff', intensity: 0.35, position: [1.4, 210, 35] },
    sources,
    layers
  };
}

export default function App() {
  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const mapLoadedRef = useRef(false);
  const [mapReady, setMapReady] = useState(false);
  // design/demet (critique #3): slim top bar appears once the reader has scrolled past the hero
  const [pastHero, setPastHero] = useState(false);
  useEffect(() => {
    const onScroll = () => setPastHero(window.scrollY > 380);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []); // re-runs map-data effects once the style has loaded
  const hoveredDistrictIdRef = useRef(null);
  const selectedDistrictNumRef = useRef(null);

  const [allFeatures, setAllFeatures] = useState([]);
  const [unosatFeatures, setUnosatFeatures] = useState([]);
  const [districtsList, setDistrictsList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  // design/demet: interface language (EN / UA / DE), remembered in this browser
  const [lang, setLang] = useState(() => {
    try {
      const saved = window.localStorage.getItem('dashboard-lang');
      return I18N[saved] ? saved : 'en';
    } catch {
      return 'en';
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem('dashboard-lang', lang);
    } catch {
      /* storage blocked: language just is not remembered */
    }
    document.documentElement.lang = lang;
  }, [lang]);
  const t = I18N[lang];
  const A = t.aboutText; // texts of the About the data window

  const locale = LANGS.find((l) => l.code === lang)?.locale || 'en-GB';
  DATE_LANG.locale = locale;
  DATE_LANG.yearsOld = t.yearsOld;
  DATE_LANG.monthsOld = t.monthsOld;

  // Layout Dock States (Zero Overlap Flex Architecture)
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarTab, setSidebarTab] = useState('districts'); // 'districts' | 'incidents' | 'unosat'
  const [timelineOpen, setTimelineOpen] = useState(true);
  const [basemapOpen, setBasemapOpen] = useState(false);
  const [legendOpen, setLegendOpen] = useState(() => typeof window === 'undefined' || window.innerWidth >= 1100);

  // Map & Filter States
  const [activePreset, setActivePreset] = useState('kharkiv_city');
  const [basemap, setBasemap] = useState('positron');
  const [boundaryMode, setBoundaryMode] = useState('choropleth'); // 'choropleth' | 'outlines' | 'off'
  const [show3d, setShow3d] = useState(true); // 3D buildings (visible from street-level zoom)
  const [layerVisibility, setLayerVisibility] = useState('both'); // 'both' | 'bellingcat' | 'unosat'
  // design/demet: start in the same area as the starting view (Kharkiv Districts), since the
  // view buttons are now the only area control
  const [scope, setScope] = useState('kharkiv_city');
  const [selectedSector, setSelectedSector] = useState('ALL');
  const [selectedUnosatGrade, setSelectedUnosatGrade] = useState('ALL');
  const [selectedDistrict, setSelectedDistrict] = useState(null);
  const [selectedYear, setSelectedYear] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [vizMode, setVizMode] = useState('clusters');
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [hoverInfo, setHoverInfo] = useState(null);

  // Fetch All Datasets
  useEffect(() => {
    Promise.all([
      fetch('/data/ukraine_civilian_damage.geojson').then((r) => r.json()),
      fetch('/data/unosat_kharkiv_building_damage.geojson').then((r) => r.json()),
      fetch('/data/kharkiv_urban_districts.geojson').then((r) => r.json())
    ])
      .then(([ukrData, unosatData, distData]) => {
        setAllFeatures(ukrData.features || []);
        // Re-colour every UNOSAT feature from UNOSAT_GRADES so the map matches the legend
        setUnosatFeatures(
          (unosatData.features || []).map((f) => ({
            ...f,
            properties: {
              ...f.properties,
              damage_color: UNOSAT_GRADES[f.properties?.damage_grade]?.color || UNOSAT_FALLBACK_COLOR
            }
          }))
        );
        setDistrictsList(distData.features || []);
        setLoading(false);
      })
      .catch((err) => {
        console.error('Failed to load GeoJSON datasets:', err);
        setLoadError(true);
        setLoading(false);
      });
  }, []);

  // "About the data" dialog (design/demet, a11y): Esc closes it, focus moves into it, Tab stays inside,
  // and focus returns to the button that opened it.
  const aboutRef = useRef(null);
  const [aboutTab, setAboutTab] = useState('incidents'); // which dataset the About window shows
  useEffect(() => {
    if (!aboutOpen) return;
    const opener = document.activeElement;
    const dialog = aboutRef.current;
    if (dialog) dialog.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setAboutOpen(false);
        return;
      }
      if (e.key !== 'Tab' || !dialog) return;
      const items = dialog.querySelectorAll('a[href], button, [tabindex]:not([tabindex="-1"])');
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (opener && typeof opener.focus === 'function') opener.focus();
    };
  }, [aboutOpen]);

  // design/demet: date range and years come from the data, not typed in by hand
  const dataRange = useMemo(() => {
    let first = null;
    let last = null;
    for (const f of allFeatures) {
      const d = f.properties?.date;
      if (!d || d.length < 10) continue;
      if (!first || d < first) first = d;
      if (!last || d > last) last = d;
    }
    if (!first) return null;
    const years = [];
    for (let y = Number(first.slice(0, 4)); y <= Number(last.slice(0, 4)); y++) years.push(String(y));
    const monthLabel = (d) =>
      new Date(d).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
    return { first, last, years, label: `${monthLabel(first)} – ${monthLabel(last)}` };
  }, [allFeatures]);

  // Filtered Bellingcat GeoJSON & Analytics (Strictly Clipped to Polygon Boundaries)
  const { filteredGeoJSON, stats } = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const matched = [];
    const sectorCounts = {};
    const monthCounts = {};
    let kharkivTotal = 0;
    let residentialCount = 0;
    let socialInfraCount = 0;

    const targetDistrictId = selectedDistrict?.id || null;

    for (const f of allFeatures) {
      const p = f.properties || {};
      const inOblast = Boolean(p.in_kharkiv_oblast || p.is_kharkiv);
      const inCity = Boolean(p.in_kharkiv_city || p.district_id);

      if (inOblast) kharkivTotal++;

      // Strict Polygon Boundary Scope Filtering
      if (targetDistrictId) {
        if (p.district_id !== targetDistrictId) continue;
      } else if (scope === 'kharkiv_city') {
        if (!inCity) continue;
      } else if (scope === 'kharkiv') {
        if (!inOblast) continue;
      }

      // design/demet: filter on the MAIN sector, the same field that colours the dot and
      // that the sector list counts, so list number = dots on map = dot colour.
      if (selectedSector !== 'ALL' && (p.primary_sector || 'Unclassified Civilian') !== selectedSector) continue;

      if (q) {
        const hay = `${p.location || ''} ${p.description || ''} ${p.sectors || ''} ${p.district_name || ''} ${p.id || ''}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }

      // Timeline counts are taken BEFORE the year filter, so choosing a year highlights it
      // without wiping out the bars of the other years.
      if (p.date && p.date.length >= 7) {
        const ym = p.date.substring(0, 7);
        monthCounts[ym] = (monthCounts[ym] || 0) + 1;
      }

      if (selectedYear !== 'ALL' && !(p.date || '').startsWith(selectedYear)) continue;

      matched.push(f);

      const sec = p.primary_sector || 'Unclassified Civilian';
      sectorCounts[sec] = (sectorCounts[sec] || 0) + 1;

      if ((p.sectors || '').includes('Residential')) residentialCount++;
      if ((p.sectors || '').includes('School or childcare') || (p.sectors || '').includes('Healthcare')) {
        socialInfraCount++;
      }
    }

    const sortedSectors = Object.entries(sectorCounts).sort((a, b) => b[1] - a[1]);

    // Month axis runs exactly from the first to the last month in the data (no empty
    // trailing months that would look like "zero incidents").
    const monthsList = [];
    if (dataRange) {
      let [y, m] = dataRange.first.split('-').map(Number);
      const [ly, lm] = dataRange.last.split('-').map(Number);
      while (y < ly || (y === ly && m <= lm)) {
        const ym = `${y}-${String(m).padStart(2, '0')}`;
        monthsList.push({ ym, year: String(y), count: monthCounts[ym] || 0 });
        m += 1;
        if (m > 12) { m = 1; y += 1; }
      }
    }

    return {
      filteredGeoJSON: {
        type: 'FeatureCollection',
        features: matched
      },
      stats: {
        total: matched.length,
        nationalTotal: allFeatures.length,
        kharkivTotal,
        kharkivPct: allFeatures.length ? ((kharkivTotal / allFeatures.length) * 100).toFixed(1) : '22.1',
        residentialCount,
        socialInfraCount,
        sortedSectors,
        monthsList
      }
    };
  }, [allFeatures, dataRange, scope, selectedSector, selectedYear, searchQuery, selectedDistrict]);

  // Filtered UNOSAT Building Damage GeoJSON (Strictly Clipped to District Polygon when Selected)
  const filteredUnosatGeoJSON = useMemo(() => {
    const targetDistrictId = selectedDistrict?.id || null;
    const matched = unosatFeatures.filter((f) => {
      const p = f.properties || {};
      if (selectedUnosatGrade !== 'ALL' && p.damage_grade !== selectedUnosatGrade) {
        return false;
      }
      if (targetDistrictId) {
        return p.district_id === targetDistrictId;
      }
      if (scope === 'kharkiv_city') {
        return Boolean(p.in_kharkiv_city || p.district_id);
      }
      return true;
    });
    return {
      type: 'FeatureCollection',
      features: matched
    };
  }, [unosatFeatures, selectedUnosatGrade, selectedDistrict, scope]);

  // UNOSAT counts per grade, computed from the data (no hard-coded numbers)
  const unosatCounts = useMemo(() => {
    const counts = {};
    for (const f of unosatFeatures) {
      const g = f.properties?.damage_grade;
      counts[g] = (counts[g] || 0) + 1;
    }
    return counts;
  }, [unosatFeatures]);
  const unosatConfidence = useMemo(() => {
    const counts = {};
    for (const f of unosatFeatures) {
      const c = f.properties?.confidence || 'Not stated';
      counts[c] = (counts[c] || 0) + 1;
    }
    return counts;
  }, [unosatFeatures]);
  const unosatTotal = unosatFeatures.length;
  const maxDistrictTotal = Math.max(1, ...districtsList.map((f) => f.properties?.[DISTRICT_METRIC] || 0));
  const sortedDistricts = useMemo(
    () =>
      [...districtsList].sort(
        (a, b) => (b.properties?.[DISTRICT_METRIC] || 0) - (a.properties?.[DISTRICT_METRIC] || 0)
      ),
    [districtsList]
  );
  const cityTotal = useMemo(
    () => allFeatures.filter((f) => Boolean(f.properties?.in_kharkiv_city || f.properties?.district_id)).length,
    [allFeatures]
  );

  // Highlight selected district on map
  const setDistrictHighlightOnMap = (districtNum) => {
    const map = mapRef.current;
    if (!map || !mapLoadedRef.current) return;

    if (selectedDistrictNumRef.current !== null) {
      map.setFeatureState(
        { source: 'urban-districts', id: selectedDistrictNumRef.current },
        { selected: false }
      );
    }
    if (districtNum !== null) {
      map.setFeatureState(
        { source: 'urban-districts', id: districtNum },
        { selected: true }
      );
    }
    selectedDistrictNumRef.current = districtNum;
  };

  // Select a District from Sidebar or Map Click
  const handleSelectDistrict = (distProps) => {
    if (!distProps) {
      setSelectedDistrict(null);
      setDistrictHighlightOnMap(null);
      return;
    }

    // Toggle off if clicking same district
    if (selectedDistrict && selectedDistrict.id === distProps.id) {
      setSelectedDistrict(null);
      setDistrictHighlightOnMap(null);
      return;
    }

    const parsedBbox =
      typeof distProps.bbox === 'string' ? JSON.parse(distProps.bbox) : distProps.bbox;
    const normalized = { ...distProps, bbox: parsedBbox };

    setSelectedDistrict(normalized);
    setSelectedEvent(null);
    setDistrictHighlightOnMap(distProps.district_num);

    const map = mapRef.current;
    if (map && parsedBbox && parsedBbox.length === 4) {
      map.fitBounds(
        [
          [parsedBbox[0], parsedBbox[1]],
          [parsedBbox[2], parsedBbox[3]]
        ],
        { padding: 65, duration: 1100, pitch: 18 }
      );
    }
  };

  // Initialize MapLibre Map once
  useEffect(() => {
    if (mapRef.current || !mapContainerRef.current) return;

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: createInitialStyle(),
      center: CAMERA_PRESETS.kharkiv_city.center,
      zoom: CAMERA_PRESETS.kharkiv_city.zoom,
      pitch: CAMERA_PRESETS.kharkiv_city.pitch,
      attributionControl: false
    });

    // Small "i" attribution button: OpenStreetMap and Esri require their credit to be shown
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
    map.addControl(new maplibregl.ScaleControl({ maxWidth: 110, unit: 'metric' }), 'bottom-right');

    map.on('load', () => {
      mapLoadedRef.current = true;
      setMapReady(true);
    });

    // Hover & Click on Urban Districts Polygons
    map.on('mousemove', 'districts-fill', (e) => {
      if (!e.features || !e.features.length) return;

      // Check if cursor is over a point/cluster first so point tooltips take priority
      const topPoint = map.queryRenderedFeatures(e.point, {
        layers: ['clusters', 'unclustered-point', 'all-points-direct', 'unosat-buildings']
      });
      if (topPoint.length > 0) return;

      map.getCanvas().style.cursor = 'pointer';
      const feat = e.features[0];
      if (hoveredDistrictIdRef.current !== null && hoveredDistrictIdRef.current !== feat.id) {
        map.setFeatureState(
          { source: 'urban-districts', id: hoveredDistrictIdRef.current },
          { hover: false }
        );
      }
      hoveredDistrictIdRef.current = feat.id;
      map.setFeatureState({ source: 'urban-districts', id: feat.id }, { hover: true });

      const p = feat.properties;
      setHoverInfo({
        x: e.point.x,
        y: e.point.y,
        isDistrict: true,
        title: `${p.name_en} (${p.name_uk})`,
        subtitle: `${p.bellingcat_count} Civilian Incidents • ${p.unosat_count} UNOSAT Damaged Buildings`,
        color: docLevel(p[DISTRICT_METRIC]).color
      });
    });

    map.on('mouseleave', 'districts-fill', () => {
      if (hoveredDistrictIdRef.current !== null) {
        map.setFeatureState(
          { source: 'urban-districts', id: hoveredDistrictIdRef.current },
          { hover: false }
        );
      }
      hoveredDistrictIdRef.current = null;
      map.getCanvas().style.cursor = '';
      setHoverInfo(null);
    });

    map.on('click', 'districts-fill', (e) => {
      // Do not trigger district click if user clicked directly on an incident/building dot
      const topPoint = map.queryRenderedFeatures(e.point, {
        layers: ['clusters', 'unclustered-point', 'all-points-direct', 'unosat-buildings']
      });
      if (topPoint.length > 0) return;

      if (!e.features || !e.features.length) return;
      const p = e.features[0].properties;
      handleSelectDistrict(p);
    });

    // Click cluster to zoom in
    map.on('click', 'clusters', async (e) => {
      const features = map.queryRenderedFeatures(e.point, { layers: ['clusters'] });
      if (!features.length) return;
      const clusterId = features[0].properties.cluster_id;
      const zoom = await map.getSource('damage-clustered').getClusterExpansionZoom(clusterId);
      map.easeTo({
        center: features[0].geometry.coordinates,
        zoom: zoom + 0.6,
        duration: 650
      });
    });

    // Click individual Bellingcat incident point
    const handleBellingcatClick = (e) => {
      if (!e.features || !e.features.length) return;
      const feat = e.features[0];
      const coords = feat.geometry.coordinates.slice();
      setSelectedEvent({
        ...feat.properties,
        dataset_source: 'bellingcat',
        coordinates: coords
      });
      map.easeTo({ center: coords, duration: 450 });
    };

    map.on('click', 'unclustered-point', handleBellingcatClick);
    map.on('click', 'all-points-direct', handleBellingcatClick);

    // Click UNOSAT building damage point
    map.on('click', 'unosat-buildings', (e) => {
      if (!e.features || !e.features.length) return;
      const feat = e.features[0];
      const coords = feat.geometry.coordinates.slice();
      setSelectedEvent({
        ...feat.properties,
        dataset_source: 'unosat',
        coordinates: coords
      });
      map.easeTo({ center: coords, duration: 450 });
    });

    // Live Hover Tooltip for Points
    const interactiveLayers = ['unclustered-point', 'all-points-direct', 'unosat-buildings'];
    interactiveLayers.forEach((layerId) => {
      map.on('mousemove', layerId, (e) => {
        map.getCanvas().style.cursor = 'pointer';
        if (e.features && e.features.length > 0) {
          const f = e.features[0];
          const isUnosat = layerId === 'unosat-buildings';
          setHoverInfo({
            x: e.point.x,
            y: e.point.y,
            isUnosat,
            title: isUnosat ? f.properties.damage_grade : f.properties.primary_sector,
            subtitle: isUnosat
              ? `Observed ${fmtDate(f.properties.assessment_date)} · ${ageInfo(f.properties.assessment_date)?.text || ''}`
              : `${f.properties.location || 'Ukraine'} · ${fmtDate(f.properties.date)} · ${ageInfo(f.properties.date)?.text || ''}`,
            color: isUnosat
              ? (f.properties.damage_color || UNOSAT_FALLBACK_COLOR)
              : sectorCfg(f.properties.primary_sector).color
          });
        }
      });
      map.on('mouseleave', layerId, () => {
        map.getCanvas().style.cursor = '';
        setHoverInfo(null);
      });
    });

    map.on('mouseenter', 'clusters', () => {
      map.getCanvas().style.cursor = 'pointer';
    });
    map.on('mouseleave', 'clusters', () => {
      map.getCanvas().style.cursor = '';
    });

    mapRef.current = map;

    return () => {
      mapLoadedRef.current = false;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Resize MapLibre canvas smoothly whenever sidebar or timeline docks toggle
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const timer = setTimeout(() => {
      map.resize();
    }, 60);
    return () => clearTimeout(timer);
  }, [sidebarOpen, timelineOpen]);

  // Update Bellingcat GeoJSON sources whenever filters change
  useEffect(() => {
    const map = mapRef.current;
    if (!map || loading) return;

    const applyUpdate = () => {
      const sCluster = map.getSource('damage-clustered');
      const sRaw = map.getSource('damage-raw');
      if (sCluster) sCluster.setData(filteredGeoJSON);
      if (sRaw) sRaw.setData(filteredGeoJSON);
    };

    if (mapLoadedRef.current) {
      applyUpdate();
    } else {
      map.once('load', applyUpdate);
    }
  }, [filteredGeoJSON, loading]);

  // Update UNOSAT GeoJSON source whenever UNOSAT grade filter changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || loading) return;

    const applyUnosat = () => {
      const sUnosat = map.getSource('unosat-damage');
      if (sUnosat) sUnosat.setData(filteredUnosatGeoJSON);
    };

    if (mapLoadedRef.current) {
      applyUnosat();
    } else {
      map.once('load', applyUnosat);
    }
  }, [filteredUnosatGeoJSON, loading]);

  // design/demet: sector colours on the incident dots only while the Sectors tab is open
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoadedRef.current) return;
    const colour = sidebarTab === 'incidents' ? COLOR_MATCH_EXPR : INCIDENT_NEUTRAL;
    ['unclustered-point-halo', 'unclustered-point', 'all-points-direct'].forEach((id) => {
      if (map.getLayer(id)) map.setPaintProperty(id, 'circle-color', colour);
    });
  }, [sidebarTab, mapReady]);

  // design/demet: district name labels follow the district data and the page language
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const apply = () => {
      const src = map.getSource('district-labels');
      if (!src) return;
      src.setData({
        type: 'FeatureCollection',
        features: districtsList
          .filter((f) => Array.isArray(f.properties?.center))
          .map((f) => ({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: f.properties.center },
            properties: {
              label:
                lang === 'uk' && f.properties.name_uk
                  ? f.properties.name_uk.replace(' район', '')
                  : f.properties.short_name || f.properties.name_en
            }
          }))
      });
    };
    if (mapLoadedRef.current) apply();
    else map.once('load', apply);
  }, [districtsList, lang, mapReady]);

  // design/demet: the coloured 3D buildings follow the UNOSAT damage-grade filter
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const apply = () => {
      if (!map.getLayer('unosat-buildings-3d')) return;
      map.setFilter(
        'unosat-buildings-3d',
        selectedUnosatGrade === 'ALL' ? null : ['==', ['get', 'damage_grade'], selectedUnosatGrade]
      );
    };
    if (mapLoadedRef.current) apply();
    else map.once('load', apply);
  }, [selectedUnosatGrade]);

  // Update layer visibilities when vizMode, layerVisibility, or boundaryMode changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const applyVis = () => {
      const setVis = (id, vis) => {
        if (map.getLayer(id)) {
          map.setLayoutProperty(id, 'visibility', vis ? 'visible' : 'none');
        }
      };

      const showBellingcat = layerVisibility === 'both' || layerVisibility === 'bellingcat';
      const showUnosat =
        layerVisibility === 'unosat' || (layerVisibility === 'both' && vizMode !== 'heatmap');

      setVis('damage-heat', showBellingcat && vizMode === 'heatmap');
      setVis('cluster-halo', showBellingcat && vizMode === 'clusters');
      setVis('clusters', showBellingcat && vizMode === 'clusters');
      setVis('cluster-count', showBellingcat && vizMode === 'clusters');
      setVis('unclustered-point-halo', showBellingcat && vizMode === 'clusters');
      setVis('unclustered-point', showBellingcat && vizMode === 'clusters');
      setVis('all-points-direct', showBellingcat && vizMode === 'points');

      setVis('unosat-buildings-target', showUnosat);
      setVis('unosat-buildings', showUnosat);

      // Administrative Boundaries Visibility
      const showOutlines = boundaryMode === 'choropleth' || boundaryMode === 'outlines';
      const showFill = boundaryMode === 'choropleth';

      setVis('country-outline', showOutlines);
      setVis('oblast-fill', showFill);
      setVis('oblast-outline', showOutlines);
      setVis('city-outline', showOutlines);
      setVis('districts-fill', showFill);
      setVis('districts-outline-casing', showOutlines);
      setVis('districts-outline', showOutlines);
      setVis('district-labels', boundaryMode !== 'off');

      setVis('buildings-3d', show3d);
      setVis('unosat-buildings-3d', show3d && showUnosat);
    };

    if (mapLoadedRef.current) {
      applyVis();
    } else {
      map.once('load', applyVis);
    }
  }, [vizMode, layerVisibility, boundaryMode, show3d]);

  // Switch Basemap instantaneously
  const handleBasemapChange = (newKey) => {
    setBasemap(newKey);
    setBasemapOpen(false);
    const map = mapRef.current;
    if (!map || !mapLoadedRef.current) return;

    const mapping = {
      satellite: ['layer-satellite', 'layer-satellite-labels'],
      voyager: ['layer-voyager'],
      osm: ['layer-osm'],
      positron: ['layer-positron'],
      topo: ['layer-topo']
    };

    const activeLayers = mapping[newKey] || ['layer-satellite', 'layer-satellite-labels'];
    ['layer-satellite', 'layer-satellite-labels', 'layer-voyager', 'layer-osm', 'layer-positron', 'layer-topo'].forEach(
      (lid) => {
        if (map.getLayer(lid)) {
          map.setLayoutProperty(lid, 'visibility', activeLayers.includes(lid) ? 'visible' : 'none');
        }
      }
    );
  };

  // Camera Preset FlyTo
  const handlePresetClick = (key) => {
    setActivePreset(key);
    setSelectedDistrict(null);
    setDistrictHighlightOnMap(null);

    const preset = CAMERA_PRESETS[key];
    if (!preset || !mapRef.current) return;

    if (key === 'ukraine') {
      setScope('all');
    } else if (key === 'kharkiv_city' || key === 'saltivka') {
      setScope('kharkiv_city');
    } else {
      setScope('kharkiv');
    }

    if (key === 'saltivka') {
      setSidebarTab('unosat');
    } else if (key === 'kharkiv_city') {
      setSidebarTab('districts');
    }

    mapRef.current.flyTo({
      center: preset.center,
      zoom: preset.zoom,
      pitch: preset.pitch,
      bearing: preset.bearing || 0,
      duration: preset.bearing ? 2200 : 1250,
      essential: true
    });
  };

  // Zoom directly to selected rooftop / incident
  const zoomToSelectedFeature = () => {
    if (!selectedEvent || !mapRef.current) return;
    mapRef.current.flyTo({
      center: selectedEvent.coordinates,
      zoom: 16.8,
      pitch: show3d ? 55 : 35,
      duration: 900
    });
  };

  // Export GeoJSON
  const handleExportGeoJSON = () => {
    const blob = new Blob([JSON.stringify(filteredGeoJSON, null, 2)], {
      type: 'application/geo+json'
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kharkiv_recovery_dataset_${filteredGeoJSON.features.length}_events.geojson`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const maxMonthCount = Math.max(1, ...stats.monthsList.map((m) => m.count));

  return (
    <div className="min-h-screen bg-white text-slate-800">
      {pastHero && (
        <nav
          aria-label="Page"
          className="fixed top-0 inset-x-0 z-40 h-12 bg-white/100 border-b border-slate-200 shadow-sm px-6 lg:px-10 flex items-center justify-between gap-4"
        >
          <a href="#top" className="flex items-center gap-2.5 min-w-0 text-slate-900 no-underline">
            <span className="flex items-center justify-center w-7 h-7 rounded-lg bg-[var(--accent)] text-white font-bold text-[12px] shrink-0">
              Z<span className="text-[#fbbf24]">+</span>
            </span>
            <span className="text-[13px] font-semibold truncate">{t.shortTitle}</span>
          </a>
          <div className="flex items-center gap-1 shrink-0">
            <a href="#explore" className="h-8 px-3 rounded-lg text-[13px] font-semibold bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] flex items-center gap-1.5">
              <MapIcon className="w-4 h-4" />
              <span>{t.navMap}</span>
            </a>
            <button
              onClick={() => setAboutOpen(true)}
              className="h-8 px-3 rounded-lg text-[13px] font-semibold text-slate-700 hover:bg-slate-100 flex items-center gap-1.5"
            >
              <BookOpen className="w-4 h-4" />
              <span className="hidden sm:inline">{t.about}</span>
            </button>
          </div>
        </nav>
      )}
      {/* =====================================================================
          INTRODUCTION (design/demet): photo hero + three short context blocks,
          then the blue band with the key figures, then the interactive dashboard.
         ===================================================================== */}
      {(() => {
        const imageryIso = unosatFeatures[0]?.properties?.assessment_date;
        // dates written as "24 April 2022" / "24 квітня 2022" / "24. April 2022" (no "р." suffix, no double dots)
        const imageryDate = imageryIso
          ? `${new Date(imageryIso).toLocaleDateString(locale, { day: 'numeric', month: 'long' })} ${new Date(imageryIso).getFullYear()}`
          : '–';
        const monthYear = (d) =>
          `${new Date(d).toLocaleDateString(locale, { month: 'short' })} ${new Date(d).getFullYear()}`;
        const period = dataRange ? `${monthYear(dataRange.first)} – ${monthYear(dataRange.last)}` : '–';
        const years = dataRange ? `${dataRange.years[0]}–${dataRange.years[dataRange.years.length - 1]}` : '2022–2025';
        const place = selectedDistrict
          ? fill(t.inPlace, { place: lang === 'uk' ? selectedDistrict.name_uk : selectedDistrict.name_en })
          : scope === 'kharkiv_city'
          ? t.inCity
          : scope === 'kharkiv'
          ? t.inOblast
          : t.inUkraine;
        return (
          <>
            <section id="top" aria-label={t.eyebrow} className="relative text-white overflow-hidden bg-[#0b1f33]">
              <img
                src="/images/north-saltivka-damaged-tower-2022-08-15.jpg"
                alt="North Saltivka, Kharkiv, August 2022: a high-rise apartment building with its middle floors torn open by shelling"
                className="absolute inset-0 w-full h-full object-cover"
                style={{ objectPosition: '62% 38%' }}
              />
              {/* solid dark overlay (no gradient), lighter than before so the damage stays visible */}
              <div className="absolute inset-0 bg-[#0b1f33]/55" aria-hidden="true" />
              <div className="relative px-6 lg:px-10 pt-6 pb-12 min-h-[460px] flex flex-col gap-10">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex items-center justify-center w-12 h-12 rounded-xl bg-white text-[var(--accent)] font-bold text-[15px] tracking-tight shrink-0">
                      Z<span className="text-[#d97706]">+</span>
                    </div>
                    <div className="text-[15px] leading-snug">
                      <div className="font-bold">
                        geoInnovation:lab<span className="text-[#fbbf24]">+</span>
                      </div>
                      <div className="text-white/80">Z_GIS University of Salzburg × O.M. Beketov National University of Urban Economy</div>
                    </div>
                  </div>
                  <div role="group" aria-label={t.language} className="flex items-center gap-0.5 p-0.5 rounded-lg border border-white/40">
                    {LANGS.map((l) => (
                      <button
                        key={l.code}
                        onClick={() => setLang(l.code)}
                        aria-pressed={lang === l.code}
                        title={l.name}
                        className={`h-8 px-3 rounded-lg text-[13px] font-bold transition-colors ${
                          lang === l.code ? 'bg-white text-[var(--accent)]' : 'text-white hover:bg-white/15'
                        }`}
                      >
                        {l.short}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="mt-auto max-w-4xl">
                  <span className="inline-block text-[12px] font-bold px-2.5 py-1 rounded-full bg-[#fbbf24] text-[#3b2a00] uppercase tracking-wide">
                    {t.eyebrow}
                  </span>
                  <h1 className="mt-4 text-[26px] sm:text-[40px] lg:text-[46px] leading-[1.15] font-bold tracking-tight">
                    {t.title}, <span className="whitespace-nowrap">{years}</span>
                  </h1>
                  <p className="mt-4 text-[17px] leading-relaxed text-white/90 max-w-3xl">{t.lede}</p>
                  <div className="mt-7 flex flex-wrap gap-3">
                    <a
                      href="#explore"
                      className="inline-flex items-center gap-2 h-11 px-5 rounded-lg bg-white text-[var(--accent)] text-[15px] font-semibold hover:bg-[#ecedf8] transition-colors"
                    >
                      <span>{t.explore}</span>
                      <ChevronDown className="w-4 h-4" />
                    </a>
                    <button
                      onClick={() => setAboutOpen(true)}
                      className="inline-flex items-center gap-2 h-11 px-5 rounded-lg border border-white/60 text-white text-[15px] font-semibold hover:bg-white/10 transition-colors"
                    >
                      <BookOpen className="w-4 h-4" />
                      <span>{t.about}</span>
                    </button>
                  </div>
                </div>
              </div>
              <a
                href="https://commons.wikimedia.org/wiki/File:Saltivka_(26).jpg"
                target="_blank"
                rel="noreferrer"
                className="absolute bottom-2 right-3 text-[12px] text-white/80 hover:text-white italic"
              >
                {t.photoCredit}
              </a>
            </section>

            <section aria-label={t.happenedTitle} className="px-6 lg:px-10 py-10 grid grid-cols-1 md:grid-cols-3 gap-8 bg-white">
              {[
                { title: t.happenedTitle, text: t.happened },
                { title: t.showsTitle, text: fill(t.shows, { n: cityTotal.toLocaleString(locale), m: unosatTotal.toLocaleString(locale), date: imageryDate }) },
                { title: t.notTitle, text: t.not }
              ].map((b) => (
                <div key={b.title}>
                  <h2 className="text-[19px] font-bold text-slate-900 mb-2">{b.title}</h2>
                  <p className="text-[15px] leading-relaxed text-slate-600">{b.text}</p>
                </div>
              ))}
            </section>

            {/* Bridge (design/demet): a full-width photo between the story and the map, so the page
                moves from "what happened" to "where it is documented" instead of jumping into the blue band */}
            <figure className="relative m-0 h-[300px] overflow-hidden bg-[#0b1f33]">
              <img
                src="/images/kyivskyi-rubble-clearing-2022-06-11.jpg"
                alt="Rescue workers in helmets and harnesses dismantle a collapsed roof of an apartment block in Kyivskyi District, Kharkiv, June 2022"
                className="absolute inset-0 w-full h-full object-cover"
                style={{ objectPosition: 'center 60%' }}
              />
              {/* caption reduced to a small credit (design/demet): the licence (CC BY 4.0) requires the credit;
                  the descriptive sentence stays for screen readers only, so the photo is not covered */}
              <figcaption>
                <span className="sr-only">{t.bridgeCaption}</span>
                <a
                  href="https://commons.wikimedia.org/wiki/File:Rubble_clearing_in_Kharkiv,_2022-06-11_(01).jpg"
                  target="_blank"
                  rel="noreferrer"
                  className="absolute bottom-2 right-3 text-[12px] italic text-white/90 hover:text-white bg-black/45 rounded px-2 py-0.5"
                >
                  {t.bridgeCredit}
                </a>
              </figcaption>
            </figure>

            {/* white breathing space between the bridge photo and the map band (design/demet) */}
            <div id="explore" className="mt-20 bg-[var(--accent)] text-white scroll-mt-12">
              <div className="px-6 lg:px-10 pt-6 pb-7 flex flex-col gap-6">
                <div className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b border-white/20">
                  <div>
                    <h2 className="text-[26px] font-bold tracking-tight">{t.mapTitle}</h2>
                    <p className="mt-1 text-[15px] text-[#e0e1f5]">{t.mapHint}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => setAboutOpen(true)}
                      className="flex items-center gap-1.5 px-3.5 h-9 rounded-lg text-[13px] font-semibold bg-transparent hover:bg-white/10 text-white border border-white/50 transition-all"
                    >
                      <BookOpen className="w-3.5 h-3.5 text-white" />
                      <span>{t.about}</span>
                    </button>
                    <button
                      onClick={handleExportGeoJSON}
                      className="flex items-center gap-1.5 px-3.5 h-9 rounded-lg text-[13px] font-semibold bg-white hover:bg-[#ecedf8] text-[var(--accent)] transition-all"
                      title="Download the civilian incidents that match the current filters (GeoJSON)"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{t.export}</span>
                    </button>
                  </div>
                </div>

                <section aria-label="Key figures" className="grid grid-cols-1 sm:grid-cols-3 gap-y-4">
                  <div className="sm:pr-6">
                    <div className="text-[40px] leading-none font-bold tracking-tight">
                      {loading ? '…' : stats.total.toLocaleString(locale)}
                    </div>
                    <div className="mt-1.5 text-[13px] text-[#e0e1f5]">
                      {fill(t.figIncidents, { place })}
                      {selectedYear !== 'ALL' ? `, ${selectedYear}` : ''}
                    </div>
                  </div>
                  <div className="sm:px-6 sm:border-l border-white/25">
                    <div className="text-[40px] leading-none font-bold tracking-tight">
                      {filteredUnosatGeoJSON.features.length.toLocaleString(locale)}
                    </div>
                    <div className="mt-1.5 text-[13px] text-[#e0e1f5]">{fill(t.figUnosat, { date: imageryDate })}</div>
                  </div>
                  <div className="sm:pl-6 sm:border-l border-white/25">
                    <div className="text-[40px] leading-none font-bold tracking-tight">{period}</div>
                    <div className="mt-1.5 text-[13px] text-[#e0e1f5]">{t.figPeriod}</div>
                  </div>
                </section>
              </div>
            </div>
          </>
        );
      })()}

      {/* content area: full screen width */}
      <div className="px-6 lg:px-10 pt-6 pb-10 flex flex-col gap-6">

      {/* ====================================================================
          2. MAIN WORKSPACE: DOCKABLE LEFT SIDEBAR + RIGHT MAP/TIMELINE COLUMN
         ==================================================================== */}
      <div className="flex flex-wrap gap-7 items-start">
        {/* DOCKED LEFT SIDEBAR */}
        {sidebarOpen && (
          <aside className="flex-[0_1_420px] min-w-0 flex flex-col order-2 min-[1100px]:order-1">
            {/* 3-Tab Switcher inside Sidebar: Districts (9) | Sectors | UNOSAT */}
            {/* List tabs (design/demet): framed grey tray, the active tab a white pill, readable size */}
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 border border-slate-200 rounded-xl text-[13px] font-semibold" role="tablist">
              {[
                { key: 'districts', label: t.tabDistricts, Icon: MapIcon },
                { key: 'incidents', label: t.tabSectors, Icon: CircleDot },
                { key: 'unosat', label: t.tabUnosat, Icon: Building2 }
              ].map(({ key, label, Icon }) => (
                <button
                  key={key}
                  role="tab"
                  aria-selected={sidebarTab === key}
                  onClick={() => setSidebarTab(key)}
                  className={`py-2 rounded-lg transition-colors flex items-center justify-center gap-1.5 ${
                    sidebarTab === key ? 'bg-white text-[var(--accent)] shadow-sm ring-1 ring-slate-200' : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            {/* TAB 1: KHARKIV 9 URBAN DISTRICTS (RAIONS) EXPLORER */}
            {sidebarTab === 'districts' && (
              <div className="pt-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-bold text-slate-500">
                    {t.districtsHeading}
                  </span>
                  {selectedDistrict && (
                    <button
                      onClick={() => handleSelectDistrict(null)}
                      className="flex items-center gap-1 text-[12px] font-bold text-[var(--accent)] hover:underline"
                    >
                      <RotateCcw className="w-2.5 h-2.5" />
                      <span>{t.allDistricts}</span>
                    </button>
                  )}
                </div>

                {/* design/demet: the long note lives in "About the data"; a one-line pointer keeps the panel calm */}
                <button
                  onClick={() => setAboutOpen(true)}
                  className="flex items-center gap-1.5 text-[13px] text-slate-500 hover:text-[var(--accent)]"
                  title="Colour shows documented incidents, not how much damage exists. UNOSAT covers only part of the city."
                >
                  <Info className="w-3 h-3" />
                  <span>{t.colourNote}</span>
                </button>

                {/* report layout: districts as a ranked bar chart, value at the bar tip; click = select */}
                <div className="flex flex-col gap-2.5">
                  {sortedDistricts.map((feat) => {
                    const d = feat.properties;
                    const isSelected = selectedDistrict?.id === d.id;
                    const lvl = docLevel(d[DISTRICT_METRIC]);
                    const pct = Math.min(88, Math.max(3, Math.round((d[DISTRICT_METRIC] / maxDistrictTotal) * 88)));
                    return (
                      <button
                        key={d.id}
                        onClick={() => handleSelectDistrict(d)}
                        aria-pressed={isSelected}
                        title={`${d.bellingcat_count} incidents · ${d.unosat_count > 0 ? d.unosat_count : 'no'} UNOSAT buildings · ${d.residential_incidents + d.social_incidents} housing/social`}
                        className={`w-full text-left px-2 py-1.5 -mx-2 rounded-lg transition-colors ${isSelected ? 'bg-slate-100' : 'hover:bg-slate-50'}`}
                      >
                        <div className="flex items-center justify-between text-[15px] mb-1">
                          <span className="font-semibold text-slate-900">{lang === 'uk' && d.name_uk ? d.name_uk.replace(' район', '') : d.name_en.replace(' District', '')}</span>
                          <span
                            className="text-[12px] font-bold px-2 py-0.5 rounded-full shrink-0"
                            style={{ backgroundColor: lvl.color, color: textColorOn(lvl.color) }}
                          >
                            {t.levels[lvl.label] || lvl.label}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="h-3.5 rounded-r" style={{ width: `${pct}%`, backgroundColor: lvl.color }} />
                          <span className="text-[15px] font-bold text-slate-900">{d.bellingcat_count}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* TAB 2: BELLINGCAT CIVILIAN INCIDENTS & SECTORS */}
            {sidebarTab === 'incidents' && (
              <>
                <div className="p-3 border-b border-slate-100">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <label htmlFor="incident-search" className="sr-only">{t.searchLabel}</label>
                    <input
                      id="incident-search"
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder={t.searchPlaceholder}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg pl-8 pr-7 py-1.5 text-[13px] text-slate-800 placeholder:text-slate-500 focus:outline-none focus:border-[var(--accent)]"
                    />
                    {searchQuery && (
                      <button
                        onClick={() => setSearchQuery('')}
                        aria-label="Clear search"
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Sector List */}
                <div className="flex-1 overflow-y-auto p-3">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[12px] font-bold text-slate-500">
                      {t.clickSector}
                    </span>
                    {(selectedSector !== 'ALL' || selectedYear !== 'ALL' || searchQuery || selectedDistrict) && (
                      <button
                        onClick={() => {
                          setSelectedSector('ALL');
                          setSelectedYear('ALL');
                          setSearchQuery('');
                          handleSelectDistrict(null);
                        }}
                        className="flex items-center gap-1 text-[12px] font-bold text-[var(--accent)] hover:underline"
                      >
                        <RotateCcw className="w-2.5 h-2.5" />
                        <span>{t.reset}</span>
                      </button>
                    )}
                  </div>

                  {!loading && stats.total === 0 && (
                    <div className="text-center border border-dashed border-slate-300 rounded-xl px-4 py-6">
                      <div className="text-[13px] font-semibold text-slate-800">{t.noMatch}</div>
                      <p className="text-[12px] text-slate-500 mt-1">
                        {t.tryAnother}
                      </p>
                      <button
                        onClick={() => {
                          setSelectedSector('ALL');
                          setSelectedYear('ALL');
                          setSearchQuery('');
                          handleSelectDistrict(null);
                        }}
                        className="mt-3 text-[12px] font-semibold text-white bg-[var(--accent)] hover:bg-[var(--accent-hover)] px-3 py-1.5 rounded-lg"
                      >
                        {t.resetFilters}
                      </button>
                    </div>
                  )}

                  {/* design/demet: plain list split by thin lines instead of framed cards */}
                  <div className="divide-y divide-slate-100 -mx-1">
                    {stats.sortedSectors.map(([sec, count]) => {
                      const cfg = SECTOR_CONFIG[sec] || SECTOR_CONFIG['Unclassified Civilian'];
                      const pct = stats.total > 0 ? Math.round((count / stats.total) * 100) : 0;
                      const isSelected = selectedSector === sec;

                      return (
                        <button
                          key={sec}
                          onClick={() => setSelectedSector(isSelected ? 'ALL' : sec)}
                          aria-pressed={isSelected}
                          className={`w-full text-left px-2 py-2 rounded-lg transition-colors ${
                            isSelected ? 'bg-slate-100' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center justify-between text-[13px] mb-1">
                            <span className="flex items-center gap-2 font-semibold text-slate-700 truncate">
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0 border border-slate-700/60"
                                style={{ backgroundColor: cfg.color }}
                              />
                              {t.sectors?.[sec] || cfg.label}
                            </span>
                            <span className="text-[12px] font-bold text-slate-500 shrink-0 ml-2">
                              {count} ({pct}%)
                            </span>
                          </div>
                          <div className="w-full h-1 bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className="h-full rounded-full transition-all duration-300"
                              style={{
                                width: `${Math.max(3, pct)}%`,
                                backgroundColor: cfg.color
                              }}
                            />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {/* TAB 3: UNOSAT BUILDING-LEVEL DAMAGE GRADES */}
            {sidebarTab === 'unosat' && (
              <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
                {/* design/demet: intro as plain text (no grey box, no amber box) */}
                <div className="pb-3 border-b border-slate-100">
                  <div className="text-[13px] font-bold text-slate-900 mb-1">
                    {t.unosatAssessment}
                  </div>
                  <p className="text-[12px] text-slate-600 leading-relaxed">
                    {fill(t.unosatIntro, { n: unosatTotal.toLocaleString(locale) })}
                  </p>
                  <p className="text-[12px] leading-snug text-slate-600 mt-1.5">
                    <Calendar className="inline w-3 h-3 -mt-0.5 mr-1 text-amber-600" />
                    {fill(t.unosatImagery, { date: fmtDate(unosatFeatures[0]?.properties?.assessment_date), age: ageInfo(unosatFeatures[0]?.properties?.assessment_date)?.text || '' })}
                  </p>
                  <button
                    onClick={() => handlePresetClick('saltivka')}
                    className="mt-2 flex items-center gap-1.5 text-[13px] font-semibold text-[var(--accent)] hover:underline"
                  >
                    <Crosshair className="w-3.5 h-3.5" />
                    <span>{t.flyToSaltivka}</span>
                  </button>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-bold text-slate-500">
                    {t.filterGrade}
                  </span>
                  {selectedUnosatGrade !== 'ALL' && (
                    <button
                      onClick={() => setSelectedUnosatGrade('ALL')}
                      className="flex items-center gap-1 text-[12px] font-bold text-rose-600 hover:underline"
                    >
                      <RotateCcw className="w-2.5 h-2.5" />
                      <span>{fill(t.showAllGrades, { n: unosatTotal })}</span>
                    </button>
                  )}
                </div>

                <div className="divide-y divide-slate-100 -mx-1">
                  {Object.entries(UNOSAT_GRADES).map(([grade, info]) => {
                    const isSelected = selectedUnosatGrade === grade;
                    const count = unosatCounts[grade] || 0;
                    const pct = unosatTotal ? Math.round((count / unosatTotal) * 100) : 0;
                    return (
                      <button
                        key={grade}
                        onClick={() => setSelectedUnosatGrade(isSelected ? 'ALL' : grade)}
                        aria-pressed={isSelected}
                        className={`w-full text-left px-2 py-2.5 rounded-lg transition-colors ${
                          isSelected ? 'bg-rose-50' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-1">
                          <span className="flex items-center gap-2 font-bold text-[13px] text-slate-800">
                            <span
                              className="w-3 h-3 rounded-full border-2 border-slate-900 shrink-0"
                              style={{ backgroundColor: info.color }}
                            />
                            <span>{t.gradesFull?.[grade]?.[0] || info.label}</span>
                          </span>
                          <span className="text-[13px] font-bold text-slate-800">
                            {count} <span className="text-[12px] font-normal text-slate-500">({pct}%)</span>
                          </span>
                        </div>
                        <p className="text-[12px] text-slate-500 pl-5 mb-1.5">{t.gradesFull?.[grade]?.[1] || info.desc}</p>
                        <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{ width: `${pct}%`, backgroundColor: info.color }}
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </aside>
        )}

        {/* ==================================================================
            3. RIGHT COLUMN: MAP CANVAS (Top) + DOCKED TIMELINE BAR (Bottom)
           ================================================================== */}
        <section aria-label="Map" className="flex-[999_1_560px] min-w-0 flex flex-col order-1 min-[1100px]:order-2">
        {/* report layout (design/demet): ONE toolbar attached to the top of the map, two aligned lines.
            Line 1: where to look (views) + basemap. Line 2: how incidents are drawn + what is on the map.
            Every control has the same height and sits in the same white tray style. */}
        <div className="rounded-t-xl border border-b-0 border-slate-200 bg-slate-50 px-3 py-2.5 flex flex-col gap-2.5">
          {/* status line (design/demet, critique #4): what the map shows right now, next to the map */}
          {(selectedDistrict || selectedYear !== 'ALL' || selectedSector !== 'ALL' || selectedUnosatGrade !== 'ALL' || searchQuery) && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[13px]" aria-live="polite">
            <span className="text-slate-600">
              {fill(t.statusShowing, {
                n: stats.total.toLocaleString(locale),
                m: filteredUnosatGeoJSON.features.length.toLocaleString(locale)
              }).split('**').map((part, i) => (i % 2 ? <strong key={i} className="font-semibold text-slate-900">{part}</strong> : <span key={i}>{part}</span>))}
              {' '}
              {selectedDistrict
                ? fill(t.inPlace, { place: lang === 'uk' ? (selectedDistrict.name_uk || '').replace(' район', '') : selectedDistrict.short_name || selectedDistrict.name_en })
                : scope === 'kharkiv_city'
                ? t.inCity
                : scope === 'kharkiv'
                ? t.inOblast
                : t.inUkraine}
              {' · '}
              {selectedYear === 'ALL' ? t.allYears.toLowerCase() : selectedYear}
            </span>
            {(selectedDistrict || selectedYear !== 'ALL' || selectedSector !== 'ALL' || selectedUnosatGrade !== 'ALL') && (
              <button
                onClick={() => {
                  handleSelectDistrict(null);
                  setSelectedYear('ALL');
                  setSelectedSector('ALL');
                  setSelectedUnosatGrade('ALL');
                  setSearchQuery('');
                }}
                className="flex items-center gap-1 text-[13px] font-semibold text-[var(--accent)] hover:underline"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{t.reset}</span>
              </button>
            )}
          </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-white border border-slate-200 rounded-xl" role="group" aria-label="View">
              {Object.entries(CAMERA_PRESETS).map(([key, preset]) => {
                const isActive = activePreset === key && !selectedDistrict;
                return (
                  <button
                    key={key}
                    onClick={() => handlePresetClick(key)}
                    aria-pressed={isActive}
                    className={`h-8 px-3 rounded-lg text-[13px] font-semibold transition-colors whitespace-nowrap flex items-center gap-1.5 ${isActive ? 'bg-[var(--accent)] text-white' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'}`}
                  >
                    {t.views[key] || preset.label}
                  </button>
                );
              })}
            </div>
            <div className="relative">
              <button
                onClick={() => setBasemapOpen(!basemapOpen)}
                className="flex items-center gap-1.5 h-[42px] hover:bg-slate-50 bg-white text-slate-800 border border-slate-200 rounded-xl px-3.5 text-[13px] font-semibold transition-colors"
              >
                <Layers className="w-4 h-4 text-[var(--accent)]" />
                <span className="hidden sm:inline">{BASEMAPS[basemap]?.name}</span>
                <ChevronDown className={`w-3.5 h-3.5 text-slate-500 transition-transform ${basemapOpen ? 'rotate-180' : ''}`} />
              </button>

              {basemapOpen && (
                <div className="absolute top-12 right-0 w-56 bg-white border border-slate-200 shadow-2xl rounded-xl p-2 z-50">
                  <div className="text-[12px] font-bold text-slate-500 px-2 py-1">
                    {t.basemapTitle}
                  </div>
                  {Object.entries(BASEMAPS).map(([key, bm]) => {
                    const active = basemap === key;
                    return (
                      <button
                        key={key}
                        onClick={() => handleBasemapChange(key)}
                        className={`w-full flex flex-col text-left px-2.5 py-1.5 rounded-xl transition-all ${
                          active ? 'bg-[var(--accent)] text-white' : 'hover:bg-slate-100 text-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between w-full">
                          <span className="text-[13px] font-bold">{bm.name}</span>
                          {active && <Check className="w-3.5 h-3.5 text-white" />}
                        </div>
                        <span className={`text-[12px] ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                          {bm.subtitle}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-xl" role="group" aria-label={t.showAs} title={t.showAs}>
                {[
                  { key: 'clusters', label: t.clusters, Icon: CircleDot },
                  { key: 'points', label: t.points, Icon: MapPin },
                  { key: 'heatmap', label: t.heatmap, Icon: Flame }
                ].map(({ key, label, Icon }) => (
                  <button
                    key={key}
                    onClick={() => setVizMode(key)}
                    aria-pressed={vizMode === key}
                    className={`h-8 px-3 rounded-lg text-[13px] font-semibold transition-colors whitespace-nowrap flex items-center gap-1.5 ${vizMode === key ? 'bg-[var(--accent)] text-white' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'}`}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex flex-wrap items-center gap-1 p-1 bg-white border border-slate-200 rounded-xl" role="group" aria-label={t.onMap} title={t.onMap}>
                {[
                  { key: 'bellingcat', other: 'unosat', label: t.incidents },
                  { key: 'unosat', other: 'bellingcat', label: 'UNOSAT' }
                ].map((l) => {
                  const isOn = layerVisibility === 'both' || layerVisibility === l.key;
                  const isLastOn = isOn && layerVisibility !== 'both';
                  return (
                    <button
                      key={l.key}
                      aria-pressed={isOn}
                      onClick={() => {
                        if (isLastOn) return; // keep at least one layer on the map
                        setLayerVisibility(isOn ? l.other : 'both');
                      }}
                      title={isLastOn ? 'Shown (turn the other layer on first to hide this one)' : isOn ? 'Shown. Click to hide' : 'Hidden. Click to show'}
                      className={`h-8 px-3 rounded-lg text-[13px] font-semibold transition-colors whitespace-nowrap flex items-center gap-1.5 ${isOn ? 'text-[var(--accent)] bg-slate-100' : 'text-slate-500 hover:text-slate-700 hover:bg-slate-50'}`}
                    >
                      {isOn ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                      <span>{l.label}</span>
                    </button>
                  );
                })}
                <button
                  onClick={() => setBoundaryMode(boundaryMode === 'choropleth' ? 'outlines' : boundaryMode === 'outlines' ? 'off' : 'choropleth')}
                  aria-pressed={boundaryMode !== 'off'}
                  title="District boundaries: shaded, outlines only, or off (click to switch)"
                  className={`h-8 px-3 rounded-lg text-[13px] font-semibold transition-colors whitespace-nowrap flex items-center gap-1.5 ${boundaryMode !== 'off' ? 'text-[var(--accent)] bg-slate-100' : 'text-slate-500 hover:text-slate-700 hover:bg-slate-50'}`}
                >
                  <MapIcon className="w-4 h-4" />
                  <span>{t.districts}{boundaryMode === 'outlines' ? `: ${t.outlines}` : boundaryMode === 'off' ? `: ${t.off}` : ''}</span>
                </button>
                <button
                  onClick={() => setShow3d(!show3d)}
                  aria-pressed={show3d}
                  title="3D buildings from OpenStreetMap, visible when you zoom in to street level"
                  className={`h-8 px-3 rounded-lg text-[13px] font-semibold transition-colors whitespace-nowrap flex items-center gap-1.5 ${show3d ? 'text-[var(--accent)] bg-slate-100' : 'text-slate-500 hover:text-slate-700 hover:bg-slate-50'}`}
                >
                  <Building2 className="w-4 h-4" />
                  <span>{t.buildings3d}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
          {/* MAP CANVAS CONTAINER (report layout: fixed height, page scrolls) */}
          <div className="relative w-full h-[600px] rounded-b-xl overflow-hidden border border-slate-200">
            <div ref={mapContainerRef} className="absolute inset-0 w-full h-full" />

            {/* design/demet: loading, error and empty states so the map never looks silently blank */}
            {loading && (
              <div className="absolute inset-0 z-30 flex items-center justify-center bg-white/60 backdrop-blur-[1px]">
                <div className="flex items-center gap-2 bg-white border border-slate-200 shadow-lg rounded-xl px-4 py-3 text-[13px] font-semibold text-slate-700">
                  <Loader2 className="w-4 h-4 text-[var(--accent)] animate-spin" />
                  <span>Loading datasets…</span>
                </div>
              </div>
            )}
            {loadError && (
              <div className="absolute top-3 left-1/2 -translate-x-1/2 z-30 bg-white border border-rose-300 shadow-lg rounded-xl px-4 py-3 text-[13px] text-slate-700 max-w-sm">
                <div className="font-semibold text-rose-800">The data could not be loaded.</div>
                <div className="mt-0.5">Check that the files in public/data exist and reload the page.</div>
              </div>
            )}
            {!loading && !loadError && stats.total === 0 && layerVisibility !== 'unosat' && (
              <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-3 bg-white border border-slate-200 shadow-lg rounded-xl px-4 py-2.5 text-[13px] text-slate-700">
                <span>
                  {t.noIncidentsMap}
                </span>
                <button
                  onClick={() => {
                    setSelectedSector('ALL');
                    setSelectedYear('ALL');
                    setSearchQuery('');
                    handleSelectDistrict(null);
                  }}
                  className="font-semibold text-[var(--accent)] hover:underline"
                >
                  {t.resetFilters}
                </button>
              </div>
            )}

            {/* Live Hover Tooltip */}
            {hoverInfo && (
              <div
                className="pointer-events-none absolute z-30 bg-slate-900/95 text-white px-2.5 py-1.5 rounded-lg shadow-lg border border-white/15 text-[12px] max-w-xs"
                style={{
                  left: Math.min(hoverInfo.x + 14, window.innerWidth - 280),
                  top: Math.max(hoverInfo.y - 38, 10)
                }}
              >
                <div className="flex items-center gap-1.5 font-bold">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: hoverInfo.color }}
                  />
                  <span>
                    {hoverInfo.isDistrict
                      ? hoverInfo.title
                      : hoverInfo.isUnosat
                      ? `UNOSAT: ${hoverInfo.title}`
                      : hoverInfo.title}
                  </span>
                </div>
                <div className="text-[12px] text-slate-300 truncate">{hoverInfo.subtitle}</div>
              </div>
            )}

            {/* SELECTED DISTRICT RECOVERY PROFILE CARD — Anchored TOP-RIGHT */}
            {selectedDistrict && !selectedEvent && (
              <div className="absolute top-3 right-3 z-20 w-80 bg-white border border-slate-200 shadow-lg rounded-xl p-4">
                <div className="flex items-start justify-between gap-2 mb-2">
                  <span
                    className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[12px] font-bold text-white"
                    style={{
                      backgroundColor: docLevel(selectedDistrict[DISTRICT_METRIC]).color,
                      color: textColorOn(docLevel(selectedDistrict[DISTRICT_METRIC]).color)
                    }}
                  >
                    <ShieldAlert className="w-3 h-3" />
                    <span>{fill(t.districtLevel, { level: t.levels[docLevel(selectedDistrict[DISTRICT_METRIC]).label] || docLevel(selectedDistrict[DISTRICT_METRIC]).label })}</span>
                  </span>
                  <button
                    onClick={() => handleSelectDistrict(null)}
                    className="text-slate-500 hover:text-slate-800 hover:bg-slate-100 p-1.5 rounded-lg"
                    title="Close district details"
                    aria-label="Close district details"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <h3 className="font-bold text-slate-900 text-[15px]">{lang === 'uk' && selectedDistrict.name_uk ? selectedDistrict.name_uk : selectedDistrict.name_en}</h3>
                <div className="text-[13px] text-slate-500 mb-3">{lang === 'uk' ? selectedDistrict.name_en : selectedDistrict.name_uk} • {t.kharkivCity}</div>

                <div className="grid grid-cols-2 gap-2 mb-3">
                  <div className="bg-slate-50 p-2 rounded-xl border border-slate-100">
                    <div className="text-[12px] font-bold text-slate-500">{t.civilianIncidents}</div>
                    <div className="text-[19px] font-bold text-slate-900">{selectedDistrict.bellingcat_count}</div>
                    <div className="text-[12px] text-slate-500">
                      {fill(t.housingSocial, { h: selectedDistrict.residential_incidents, s: selectedDistrict.social_incidents })}
                    </div>
                  </div>
                  <div className="bg-rose-50/50 p-2 rounded-xl border border-rose-100">
                    <div className="text-[12px] font-bold text-rose-700">{t.unosatBuildings}</div>
                    <div className="text-[15px] font-bold text-rose-700">{selectedDistrict.unosat_count}</div>
                    <div className="text-[12px] text-rose-600">
                      {fill(t.destroyedSevere, { d: selectedDistrict.unosat_destroyed, sv: selectedDistrict.unosat_severe })}
                    </div>
                  </div>
                </div>

                <p className="text-[12px] text-slate-600 mb-2">
                  {selectedDistrict.unosat_count > 0
                    ? t.partialCoverage
                    : t.noCoverage}
                </p>

                <div className="flex items-center justify-between text-[12px] text-slate-600 pt-2 border-t border-slate-100">
                  <span>
                    {t.primaryImpact}: <strong className="text-slate-900" lang="en">{t.sectors?.[selectedDistrict.top_sector] || selectedDistrict.top_sector}</strong>
                  </span>
                  <button
                    onClick={() => handleSelectDistrict(null)}
                    className="text-[12px] font-bold text-[var(--accent)] hover:underline"
                  >
                    {t.showAllCity}
                  </button>
                </div>
              </div>
            )}

            {/* SELECTED FEATURE INSPECTOR CARD — Anchored TOP-RIGHT */}
            {selectedEvent && (
              <div className="absolute top-3 right-3 z-20 w-80 bg-white border border-slate-200 shadow-lg rounded-xl p-4">
                <div className="flex items-start justify-between gap-2 mb-2">
                  {selectedEvent.dataset_source === 'unosat' ? (
                    <span
                      className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[12px] font-bold text-white"
                      style={{
                        backgroundColor: selectedEvent.damage_color || UNOSAT_FALLBACK_COLOR,
                        color: textColorOn(selectedEvent.damage_color || UNOSAT_FALLBACK_COLOR)
                      }}
                    >
                      <Building2 className="w-3 h-3" />
                      <span>UNOSAT: {t.gradesFull?.[selectedEvent.damage_grade]?.[0] || selectedEvent.damage_grade}</span>
                    </span>
                  ) : (
                    <span
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[12px] font-bold text-white"
                      style={{
                        backgroundColor: sectorCfg(selectedEvent.primary_sector).color,
                        color: textColorOn(sectorCfg(selectedEvent.primary_sector).color)
                      }}
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-white" />
                      <span>{t.sectors?.[selectedEvent.primary_sector] || SECTOR_CONFIG[selectedEvent.primary_sector]?.label || selectedEvent.primary_sector}</span>
                    </span>
                  )}
                  <button
                    onClick={() => setSelectedEvent(null)}
                    className="text-slate-500 hover:text-slate-800 hover:bg-slate-100 p-1.5 rounded-lg"
                    title="Close details"
                    aria-label="Close details"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <h3 className="font-bold text-slate-900 text-[15px] mb-1">
                  {selectedEvent.dataset_source === 'unosat'
                    ? fill(t.assessedStructure, { id: selectedEvent.id })
                    : (selectedEvent.location || 'Kharkiv Region')}
                </h3>

                {(() => {
                  const obsDate = selectedEvent.assessment_date || selectedEvent.date;
                  const age = ageInfo(obsDate);
                  return (
                    <div
                      className={`flex items-center justify-between gap-2 text-[12px] rounded-lg px-2.5 py-1.5 mb-2 border ${
                        age?.stale
                          ? 'bg-amber-50 border-amber-200 text-amber-900'
                          : 'bg-slate-50 border-slate-200 text-slate-700'
                      }`}
                    >
                      <span>
                        {selectedEvent.dataset_source === 'unosat' ? t.imageryDate : t.incidentDate}:{' '}
                        <strong>{fmtDate(obsDate)}</strong>
                      </span>
                      {age && <span className="font-bold whitespace-nowrap">{age.text}</span>}
                    </div>
                  );
                })()}

                <div className="flex items-center gap-2 text-[13px] text-slate-500 mb-2">
                  <Calendar className="w-3.5 h-3.5 text-slate-500" />
                  <span>
                    {t.source}: {selectedEvent.dataset_source === 'unosat' ? 'UNITAR/UNOSAT' : 'Bellingcat civilian harm'}
                  </span>
                  <span>•</span>
                  <span className="font-mono text-[12px] text-slate-600">
                    {selectedEvent.dataset_source === 'unosat'
                      ? `${t.confidence}: ${selectedEvent.confidence}`
                      : `ID: ${selectedEvent.id}`}
                  </span>
                </div>

                <p className="text-[13px] text-slate-700 leading-relaxed bg-slate-50 p-2.5 rounded-xl border border-slate-100 mb-3">
                  {selectedEvent.dataset_source === 'unosat'
                    ? (selectedEvent.damage_description || 'High-resolution satellite imagery verified structural building damage.')
                    : (selectedEvent.description || 'Verified civilian infrastructure damage incident.')}
                </p>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                  <button
                    onClick={zoomToSelectedFeature}
                    className="flex items-center gap-1 text-[12px] font-bold text-[var(--accent)] hover:text-slate-900 bg-slate-100 hover:bg-slate-200 px-2.5 py-1 rounded-lg transition-colors"
                  >
                    <Crosshair className="w-3 h-3" />
                    <span>{t.zoomTo}</span>
                  </button>

                  {selectedEvent.dataset_source === 'unosat' ? (
                    <span className="text-[12px] font-bold text-rose-700 bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                      UNOSAT VHR
                    </span>
                  ) : (
                    selectedEvent.source_url && (
                      <a
                        href={selectedEvent.source_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[12px] font-bold text-[var(--accent)] hover:underline"
                      >
                        <span>{t.evidence}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )
                  )}
                </div>
              </div>
            )}

            {/* LEGEND (design/demet, critique #2): compact, bottom-left, and it only explains what is on
                the map right now (layers on, display mode, Sectors tab). */}
            <div className="absolute bottom-12 sm:bottom-3 left-3 z-20">
              {legendOpen ? (
                <div className="bg-white border border-slate-200 shadow-lg rounded-xl p-3 w-60 max-h-[55vh] overflow-y-auto text-[12px] text-slate-700">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[13px] font-bold text-slate-900">{t.legendTitle}</span>
                    <button
                      onClick={() => setLegendOpen(false)}
                      className="text-[12px] font-semibold text-slate-500 hover:text-slate-900 px-1.5 py-0.5 rounded hover:bg-slate-100"
                    >
                      {t.legendHide}
                    </button>
                  </div>
                  <div className="space-y-2.5">
                    {boundaryMode === 'choropleth' && (
                      <div>
                        <div className="font-semibold text-slate-900 mb-1">{t.lgDistricts}</div>
                        <div className="flex rounded overflow-hidden">
                          {[...DOC_LEVELS].reverse().map((l) => (
                            <span key={l.label} className="flex-1 h-2.5" style={{ backgroundColor: l.color }} />
                          ))}
                        </div>
                        <div className="flex justify-between text-slate-500 mt-0.5">
                          <span>{t.levels.Low}</span>
                          <span>{t.levels['Very high']}</span>
                        </div>
                      </div>
                    )}
                    {layerVisibility !== 'unosat' && (
                      <div>
                        <div className="font-semibold text-slate-900 mb-1">{t.lgIncidents}</div>
                        {vizMode === 'heatmap' ? (
                          <>
                            <div className="flex rounded overflow-hidden">
                              {['rgb(218,218,235)', 'rgb(188,189,220)', 'rgb(158,154,200)', 'rgb(117,107,177)', 'rgb(84,39,143)'].map((c) => (
                                <span key={c} className="flex-1 h-2.5" style={{ backgroundColor: c }} />
                              ))}
                            </div>
                            <div className="flex justify-between text-slate-500 mt-0.5">
                              <span>{t.lgFewer}</span>
                              <span>{t.lgMore}</span>
                            </div>
                          </>
                        ) : (
                          <div className="space-y-1">
                            {vizMode === 'clusters' && (
                              <div className="flex items-center gap-2">
                                <span className="w-5 h-5 rounded-full bg-[#2b2d31] text-white text-[10px] font-bold flex items-center justify-center ring-2 ring-white shrink-0" aria-hidden="true">12</span>
                                <span>{t.lgCluster}</span>
                              </div>
                            )}
                            {sidebarTab === 'incidents' ? (
                              Object.entries(SECTOR_GROUPS).map(([key, g]) => (
                                <div key={key} className="flex items-center gap-2">
                                  <span className="w-3 h-3 rounded-full border border-slate-700/60 shrink-0" style={{ backgroundColor: g.color }} />
                                  <span>{t.sectorGroups?.[key] || g.label}</span>
                                </div>
                              ))
                            ) : (
                              <div className="flex items-center gap-2">
                                <span className="w-3 h-3 rounded-full border border-slate-700/60 shrink-0" style={{ backgroundColor: INCIDENT_NEUTRAL }} />
                                <span>{t.lgIncident}</span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                    {layerVisibility !== 'bellingcat' && (
                      <div>
                        <div className="font-semibold text-slate-900 mb-1">{t.lgUnosat}</div>
                        <div className="grid grid-cols-2 gap-x-2 gap-y-1">
                          {Object.entries(UNOSAT_GRADES).map(([grade, g]) => (
                            <span key={grade} className="flex items-center gap-1.5">
                              <span className="w-3 h-3 rounded-full border-2 border-slate-900 shrink-0" style={{ backgroundColor: g.color }} />
                              <span>{t.grades?.[grade] || g.label}</span>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <button
                  onClick={() => setLegendOpen(true)}
                  className="bg-white border border-slate-200 shadow-lg rounded-xl px-3 h-9 text-[13px] font-semibold text-[var(--accent)] hover:bg-slate-50 flex items-center gap-1.5"
                >
                  <Info className="w-4 h-4" />
                  <span>{t.legendShow}</span>
                </button>
              )}
            </div>
          </div>
        </section>
      </div>

          {/* ================================================================
              4. DOCKED BOTTOM TIMELINE BAR
             ================================================================ */}
          {timelineOpen ? (
            <div className="border-t border-slate-200 pt-4 flex flex-col gap-3">
              {/* phone fix (design/demet): title on its own line, year buttons scroll sideways instead of being cut off */}
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="text-[15px] font-semibold text-slate-800">
                    {fill(t.perMonth, { n: stats.total.toLocaleString(locale) })}
                  </span>
                  <span className="hidden sm:inline-block text-[12px] font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded">
                    {dataRange ? `${new Date(dataRange.first).toLocaleDateString(locale, { month: 'short' })} ${dataRange.first.slice(0, 4)} – ${new Date(dataRange.last).toLocaleDateString(locale, { month: 'short' })} ${dataRange.last.slice(0, 4)}` : ''}
                  </span>
                </div>

                <div className="flex items-center gap-2 max-w-full min-w-0">
                  <div className="flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-xl overflow-x-auto max-w-full" role="group" aria-label="Year">
                  {['ALL', ...(dataRange?.years || [])].map((yr) => (
                    <button
                      key={yr}
                      onClick={() => setSelectedYear(yr)}
                      aria-pressed={selectedYear === yr}
                      className={`h-8 px-2 sm:px-3 rounded-lg text-[13px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        selectedYear === yr
                          ? 'bg-[var(--accent)] text-white'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                      }`}
                    >
                      {yr === 'ALL' ? t.allYears : yr}
                    </button>
                  ))}
                  </div>

                  <button
                    onClick={() => setTimelineOpen(false)}
                    className="ml-0 sm:ml-2 text-slate-500 hover:text-slate-900 p-1 rounded hover:bg-slate-100 shrink-0"
                    title={t.collapseTimeline}
                    aria-label={t.collapseTimeline}
                  >
                    <ChevronDown className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Monthly histogram (dataviz review): a month with 0 incidents has NO bar (was a fake 8% bar);
                  bars capped at 24px with 4px rounded tops on a hairline baseline; the peak month is labelled;
                  year labels underneath; each bar is a real button (keyboard) and has a tooltip. */}
              {(() => {
                const peak = stats.monthsList.reduce((best, m) => (m.count > (best?.count ?? -1) ? m : best), null);
                const monthName = (ym) =>
                  new Date(`${ym}-01`).toLocaleDateString(locale, { month: 'long', year: 'numeric' });
                return (
                  <div>
                    <div className="flex items-end gap-1 h-24 border-b border-slate-300">
                      {stats.monthsList.map((item) => {
                        const heightPct = item.count === 0 ? 0 : Math.max(2, Math.round((item.count / maxMonthCount) * 82));
                        const isYearActive = selectedYear === 'ALL' || selectedYear === item.year;
                        const isPeak = peak && item.ym === peak.ym && item.count > 0;
                        return (
                          <button
                            key={item.ym}
                            onClick={() => setSelectedYear(selectedYear === item.year ? 'ALL' : item.year)}
                            title={`${monthName(item.ym)}: ${item.count}`}
                            aria-label={`${monthName(item.ym)}: ${item.count}`}
                            className="flex-1 h-full flex flex-col items-center justify-end group focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded-sm"
                          >
                            {isPeak && (
                              <span className="mb-1 text-[12px] font-bold text-slate-900 leading-none">{item.count}</span>
                            )}
                            <span
                              className={`block w-full max-w-[24px] rounded-t transition-colors ${
                                isYearActive
                                  ? 'bg-[#2a78d6] group-hover:bg-[#184f95]' /* data blue (incidents), not the interface accent */
                                  : 'bg-slate-300 group-hover:bg-slate-400'
                              }`}
                              style={{ height: `${heightPct}%` }}
                            />
                          </button>
                        );
                      })}
                    </div>
                    <div className="flex gap-1 mt-1.5">
                      {stats.monthsList.map((item, i) => (
                        <div key={item.ym} className="flex-1 relative h-4">
                          {(i === 0 || item.ym.endsWith('-01')) && (
                            <span className="absolute left-0 text-[12px] font-semibold text-slate-500 whitespace-nowrap">{item.year}</span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </div>
          ) : (
            <div className="border-t border-slate-200 pt-3 flex items-center justify-between text-[13px]">
              <span className="text-[12px] text-slate-600">
                {fill(t.timelineCollapsed, { n: stats.total, m: filteredUnosatGeoJSON.features.length })}
              </span>
              <button
                onClick={() => setTimelineOpen(true)}
                className="flex items-center gap-1 text-[12px] font-semibold text-[var(--accent)] hover:underline"
              >
                <Calendar className="w-3 h-3" />
                <span>{t.expandTimeline}</span>
                <ChevronUp className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
      </div>

      {/* FOOTER (design/demet, critique #5): sources, photo credits, partners and data date — the page
          now closes instead of ending at the timeline. Everything here is also in "About the data". */}
      <footer className="mt-4 bg-slate-50 border-t border-slate-200">
        <div className="px-6 lg:px-10 py-10 grid grid-cols-1 md:grid-cols-3 gap-8 text-[13px] leading-relaxed text-slate-600">
          <div>
            <h2 className="text-[15px] font-bold text-slate-900 mb-2">{t.footSources}</h2>
            <ul className="space-y-1">
              <li><a className="text-[var(--accent)] hover:underline" href="https://ukraine.bellingcat.com/" target="_blank" rel="noreferrer">Bellingcat / Forensic Architecture — Civilian Harm in Ukraine</a></li>
              <li><a className="text-[var(--accent)] hover:underline" href="https://unosat.org/products/" target="_blank" rel="noreferrer">UNITAR / UNOSAT — damage assessment CE20220223UKR</a></li>
              <li><a className="text-[var(--accent)] hover:underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a> · Esri basemaps</li>
            </ul>
            <p className="mt-2 text-slate-500">{t.footDownloaded}</p>
          </div>
          <div>
            <h2 className="text-[15px] font-bold text-slate-900 mb-2">{t.footPhotos}</h2>
            <ul className="space-y-1">
              <li><a className="text-[var(--accent)] hover:underline" href="https://commons.wikimedia.org/wiki/File:Saltivka_(26).jpg" target="_blank" rel="noreferrer">{t.photoCredit}</a></li>
              <li><a className="text-[var(--accent)] hover:underline" href="https://commons.wikimedia.org/wiki/File:Rubble_clearing_in_Kharkiv,_2022-06-11_(01).jpg" target="_blank" rel="noreferrer">{t.bridgeCredit}</a></li>
            </ul>
          </div>
          <div>
            <h2 className="text-[15px] font-bold text-slate-900 mb-2">{t.footProject}</h2>
            <p>
              <span className="font-semibold text-slate-900">geoInnovation:lab<span className="text-[#d97706]">+</span></span>
              {' · '}Z_GIS University of Salzburg × O.M. Beketov National University of Urban Economy
            </p>
            <button onClick={() => setAboutOpen(true)} className="mt-2 inline-flex items-center gap-1.5 font-semibold text-[var(--accent)] hover:underline">
              <BookOpen className="w-4 h-4" />
              <span>{t.about}</span>
            </button>
          </div>
        </div>
      </footer>

      {/* ====================================================================
          5. ABOUT THE DATA (design/demet): source, coverage, age, confidence and
             gaps for every dataset, as the project brief (WP5) asks.
         ==================================================================== */}
      {aboutOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/40 p-4 overflow-y-auto"
          onClick={() => setAboutOpen(false)}
        >
          <div
            ref={aboutRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby="about-title"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-4xl bg-white rounded-xl shadow-2xl overflow-hidden my-8 focus:outline-none"
          >
            {/* About window (design/demet): indigo header like the map band, "how to read" as three icon
                cards, one dataset at a time in tabs, facts as tiles, gaps as a soft amber note.
                The wording is unchanged. */}
            <div className="bg-[var(--accent)] text-white px-6 pt-5 pb-5 flex items-start justify-between gap-4">
              <div className="flex items-start gap-3.5">
                <span className="flex items-center justify-center w-10 h-10 rounded-xl bg-white/15 shrink-0">
                  <BookOpen className="w-5 h-5" />
                </span>
                <div>
                  <h2 id="about-title" className="text-[26px] leading-tight font-bold">{t.about}</h2>
                  <p className="text-[15px] text-[#e0e1f5] mt-1">{A.subtitle}</p>
                </div>
              </div>
              <button
                onClick={() => setAboutOpen(false)}
                className="p-2 rounded-lg text-white/85 hover:text-white hover:bg-white/15"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="px-6 py-6 space-y-7 text-[15px] leading-relaxed text-slate-700">
              {/* How to read: three icon cards */}
              <section aria-labelledby="about-how">
                <h3 id="about-how" className="text-[26px] font-bold text-slate-900 mb-3 leading-tight">{A.howTitle}</h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {[
                    { Icon: CircleCheckBig, text: A.how1 },
                    { Icon: Palette, text: A.how2 },
                    { Icon: Clock, text: A.how3 }
                  ].map(({ Icon, text }, i) => (
                    <div key={i} className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                      <span className="flex items-center justify-center w-9 h-9 rounded-lg bg-[#ecedf8] text-[var(--accent)] mb-2.5">
                        <Icon className="w-5 h-5" />
                      </span>
                      <p className="text-[13px] leading-relaxed text-slate-700">{text}</p>
                    </div>
                  ))}
                </div>
              </section>

              {/* Datasets: one at a time */}
              {(() => {
                const datasets = [
                  {
                    key: 'incidents',
                    Icon: Users,
                    swatch: <span className="w-3 h-3 rounded-full border border-slate-700/60" style={{ backgroundColor: INCIDENT_NEUTRAL }} />,
                    name: A.dsIncidents,
                    provider: 'Bellingcat / Forensic Architecture, Civilian Harm in Ukraine (TimeMap)',
                    link: 'https://ukraine.bellingcat.com/',
                    what: A.incWhat,
                    facts: [
                      [A.records, fill(A.incRecords, { a: stats.nationalTotal.toLocaleString(locale), b: stats.kharkivTotal.toLocaleString(locale), c: cityTotal.toLocaleString(locale) })],
                      [A.timeSpan, dataRange ? `${fmtDate(dataRange.first)} – ${fmtDate(dataRange.last)} (${ageInfo(dataRange.last)?.text || ''})` : '–'],
                      [A.downloaded, `${fmtDate('2026-11-04')} (export ukr-civharm-2026-11-04)`],
                      [A.sector, A.incSector]
                    ],
                    gaps: [A.incGap1, A.incGap2, A.incGap3]
                  },
                  {
                    key: 'unosat',
                    Icon: Satellite,
                    swatch: <span className="w-3 h-3 rounded-full border-2 border-slate-900" style={{ backgroundColor: UNOSAT_GRADES['Severe Damage'].color }} />,
                    name: A.dsUnosat,
                    provider: 'UNITAR / UNOSAT satellite damage assessment, event CE20220223UKR',
                    link: 'https://unosat.org/products/',
                    what: A.unoWhat,
                    facts: [
                      [A.records, fill(A.unoRecords, { n: unosatTotal.toLocaleString(locale) })],
                      [A.imageryDate, unosatFeatures[0] ? `${fmtDate(unosatFeatures[0].properties.assessment_date)} (${ageInfo(unosatFeatures[0].properties.assessment_date)?.text || ''})` : '–'],
                      [A.confidence, Object.entries(unosatConfidence).map(([k, v]) => `${k}: ${v}`).join(' · ') || '–'],
                      [A.coverage, fill(A.unoCoverage, { a: districtsList.filter((f) => (f.properties?.unosat_count || 0) > 0).length, b: districtsList.length })]
                    ],
                    gaps: [A.unoGap1, A.unoGap2, A.unoGap3, A.unoGap4]
                  },
                  {
                    key: 'boundaries',
                    Icon: MapIcon,
                    swatch: <span className="w-3 h-3 rounded-sm" style={{ backgroundColor: DOC_LEVELS[1].color }} />,
                    name: A.dsBoundaries,
                    provider: 'OpenStreetMap contributors (via Nominatim), processed by the project',
                    link: 'https://www.openstreetmap.org/copyright',
                    what: A.bndWhat,
                    facts: [[A.use, A.bndUse]],
                    gaps: [A.bndGap1]
                  }
                ];
                const ds = datasets.find((d) => d.key === aboutTab) || datasets[0];
                return (
                  <section aria-label={ds.name}>
                    <div className="flex flex-wrap gap-1 p-1 bg-slate-100 border border-slate-200 rounded-xl" role="tablist">
                      {datasets.map((d) => (
                        <button
                          key={d.key}
                          role="tab"
                          aria-selected={aboutTab === d.key}
                          onClick={() => setAboutTab(d.key)}
                          className={`flex-1 min-w-[150px] h-10 px-3 rounded-lg text-[13px] font-semibold flex items-center justify-center gap-2 transition-colors ${
                            aboutTab === d.key ? 'bg-white text-[var(--accent)] shadow-sm ring-1 ring-slate-200' : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                          }`}
                        >
                          {d.swatch}
                          <span>{d.name}</span>
                        </button>
                      ))}
                    </div>

                    <div className="mt-5" role="tabpanel">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex items-start gap-3">
                          <span className="flex items-center justify-center w-12 h-12 rounded-xl bg-[#ecedf8] text-[var(--accent)] shrink-0">
                            <ds.Icon className="w-6 h-6" />
                          </span>
                          <div>
                            <h3 className="text-[26px] font-bold text-slate-900 leading-tight">{ds.name}</h3>
                            <div className="text-[13px] text-slate-500 mt-0.5">{ds.provider}</div>
                          </div>
                        </div>
                        <a
                          href={ds.link}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-300 text-[13px] font-semibold text-[var(--accent)] hover:bg-slate-50"
                        >
                          {A.sourceLink} <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </div>

                      <p className="mt-4 text-[15px] leading-relaxed text-slate-800">{ds.what}</p>

                      <dl className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {ds.facts.map(([k, v], i) => {
                          // long values take a full row; an odd last short tile does too, so no empty half-row
                          const isLong = (x) => String(x[1]).length > 70;
                          const shorts = ds.facts.filter((f) => !isLong(f));
                          const wide = isLong([k, v]) || (shorts.length % 2 === 1 && shorts[shorts.length - 1][0] === k);
                          return (
                          <div
                            key={k}
                            className={`rounded-xl border border-slate-200 px-4 py-3 ${wide ? 'sm:col-span-2' : ''}`}
                          >
                            <dt className="text-[12px] font-semibold text-slate-500">{k}</dt>
                            <dd className="mt-0.5 text-[15px] font-semibold text-slate-900 leading-snug">{v}</dd>
                          </div>
                          );
                        })}
                      </dl>

                      <div className="mt-4 rounded-xl bg-amber-50 border border-amber-200 px-4 py-3.5">
                        <div className="flex items-center gap-2 text-[13px] font-bold text-amber-900">
                          <TriangleAlert className="w-4 h-4" />
                          <span>{A.knownGaps}</span>
                        </div>
                        <ul className="mt-2 space-y-1.5">
                          {ds.gaps.map((g) => (
                            <li key={g} className="flex gap-2 text-[13px] leading-relaxed text-amber-950">
                              <span className="mt-[7px] w-1.5 h-1.5 rounded-full bg-amber-600 shrink-0" aria-hidden="true" />
                              <span>{g}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </section>
                );
              })()}
            </div>

            <p className="px-6 py-4 bg-slate-50 border-t border-slate-200 text-[12px] text-slate-500">
              GeoinnovationLab+ · Ukraine Reconstruction Geodata Readiness · Z_GIS, University of Salzburg × O.M. Beketov
              National University of Urban Economy in Kharkiv. {A.footer}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
