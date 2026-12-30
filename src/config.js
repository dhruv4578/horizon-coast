// Editable game configuration: unlock thresholds, quality presets, paint palette, and persistence.

export const SAVE_KEY = 'horizon_coast_progress_v1';

// Race & AI rival configuration (change rivalCount anytime)
export const RACE_CONFIG = {
  rivalCount: 3,
  countdownSeconds: 3,
};

// Visual-only rival identities (all cars race with IDENTICAL physics tuning to the player!)
export const RIVAL_PRESETS = [
  { name: 'V. Rossi',   plate: 'ROSSI',  color: '#a81822', rimColor: 0xd6d2ca, caliperColor: 0xf2b52c, spoiler: true,  aggression: 0.96, preferredLane: -2.8 },
  { name: 'K. Tanaka',  plate: 'TANAKA', color: '#d6dbe2', rimColor: 0x3b4048, caliperColor: 0xd42626, spoiler: true,  aggression: 0.91, preferredLane:  2.8 },
  { name: 'M. Vance',   plate: 'VANCE',  color: '#c89422', rimColor: 0xc8b8a0, caliperColor: 0x1e88e5, spoiler: false, aggression: 0.87, preferredLane: -0.4 },
  { name: 'S. Moreau',  plate: 'MOREAU', color: '#13543a', rimColor: 0xd4c3a4, caliperColor: 0xff6d1c, spoiler: true,  aggression: 0.93, preferredLane:  1.4 },
  { name: 'E. Lind',    plate: 'LIND',   color: '#432069', rimColor: 0xd8dce0, caliperColor: 0x2ce6d9, spoiler: false, aggression: 0.89, preferredLane: -1.6 },
];

// Set how many completed races are required to unlock each car and map.
// Change these numbers anytime — 0 means unlocked from the start.
export const UNLOCK_CONFIG = {
  cars: {
    'apex-sedan': 0,
    'strata-coupe': 1,
    'drift-hatch': 2,
    'v8-muscle': 3,
  },
  maps: {
    'horizon-coast': 0,
    'redrock-canyon': 1,
    'alpine-pass': 2,
    'neon-harbor': 3,
    'pinewood-valley': 4,
  },
};

export const TILT_CONFIG = {
  deadZoneDeg: 3,
  maxTiltDeg: 30,
  smoothingHz: 12,
  sensitivityMultipliers: { 1: 0.72, 2: 1.0, 3: 1.4 },
  sensitivityLabels: { 1: 'Low', 2: 'Medium', 3: 'High' },
};

export const QUALITY_PRESETS = {
  low: {
    label: 'Low',
    maxDpr: 1.0,
    minResScale: 0.75,
    maxResScale: 1.0,
    csmCascades: 1,
    shadowMapSize: 512,
    useAO: false,
    aoSamples: 4,
    aoScale: 0.4,
    useBloom: false,
    useSMAA: false,
    propDensity: 0.45,
    castPropShadows: false,
    cameraFar: 900,
    fogMult: 1.55,
  },
  medium: {
    label: 'Medium',
    maxDpr: 1.25,
    minResScale: 0.85,
    maxResScale: 1.0,
    csmCascades: 2,
    shadowMapSize: 1024,
    useAO: true,
    aoSamples: 6,
    aoScale: 0.5,
    useBloom: true,
    useSMAA: true,
    propDensity: 0.75,
    castPropShadows: true,
    cameraFar: 1600,
    fogMult: 1.15,
  },
  high: {
    label: 'High',
    maxDpr: 1.75,
    minResScale: 1.0,
    maxResScale: 1.0,
    csmCascades: 3,
    shadowMapSize: 2048,
    useAO: true,
    aoSamples: 12,
    aoScale: 0.5,
    useBloom: true,
    useSMAA: true,
    propDensity: 1.0,
    castPropShadows: true,
    cameraFar: 2400,
    fogMult: 1.0,
  },
};

export const PAINT_PALETTE = [
  { id: 'sapphire',  name: 'Liquid Sapphire',   hex: '#113a82' },
  { id: 'corsa',     name: 'Corsa Crimson',     hex: '#a81822' },
  { id: 'pearl',     name: 'Glacier Pearl',     hex: '#d6dbe2' },
  { id: 'copper',    name: 'Solar Copper',      hex: '#c2521e' },
  { id: 'emerald',   name: 'British Emerald',   hex: '#13543a' },
  { id: 'titanium',  name: 'Satin Titanium',    hex: '#4f5560' },
  { id: 'violet',    name: 'Midnight Amethyst', hex: '#432069' },
  { id: 'gold',      name: 'Horizon Gold',      hex: '#c89422' },
];
