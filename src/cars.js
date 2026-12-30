import { UNLOCK_CONFIG } from './config.js';

// 4 distinct procedural car designs with tailored dimensions, geometry styles, and handling profiles.
// Handling multipliers keep the exact existing physics model while giving each chassis its own feel.
export const CAR_CATALOG = [
  {
    id: 'apex-sedan',
    name: 'Apex GT4',
    classLabel: 'Sports Sedan',
    description: 'Balanced 4-door grand tourer with predictable grip and crisp turn-in.',
    racesRequired: UNLOCK_CONFIG.cars['apex-sedan'],
    defaultColor: '#113a82',
    design: {
      bodyStyle: 'sedan',
      length: 4.54,
      width: 1.84,
      height: 1.38,
      rimColor: 0xc8b8a0,
      caliperColor: 0xd42626,
      rimStyle: 'twin5',
      spoiler: true,
      plateText: 'APEX GT',
    },
    handling: {
      mass: 1520,        // kg (reference sedan)
      grip: 1.00,        // lateral grip multiplier
      topSpeedMps: 78.3, // 282 km/h
      accel: 1.00,       // engine torque multiplier
    },
    displayStats: { speed: 78, accel: 74, grip: 80, weight: 62 },
  },
  {
    id: 'strata-coupe',
    name: 'Strata RS',
    classLabel: 'Wide Sports Coupe',
    description: 'Low-slung mid-engine wedge built for razor cornering and top-end speed.',
    racesRequired: UNLOCK_CONFIG.cars['strata-coupe'],
    defaultColor: '#a81822',
    design: {
      bodyStyle: 'coupe',
      length: 4.46,
      width: 1.98,
      height: 1.21,
      rimColor: 0xd6d2ca,
      caliperColor: 0xf2b52c,
      rimStyle: 'multi7',
      spoiler: true,
      plateText: 'STRATA',
    },
    handling: {
      mass: 1340,
      grip: 1.18,
      topSpeedMps: 86.7, // 312 km/h
      accel: 1.18,
    },
    displayStats: { speed: 94, accel: 90, grip: 95, weight: 46 },
  },
  {
    id: 'drift-hatch',
    name: 'Brio Turbo',
    classLabel: 'Rally Hot Hatch',
    description: 'Short-wheelbase lightweight hatch with agile flicks and rally punch.',
    racesRequired: UNLOCK_CONFIG.cars['drift-hatch'],
    defaultColor: '#c2521e',
    design: {
      bodyStyle: 'hatch',
      length: 4.08,
      width: 1.82,
      height: 1.48,
      rimColor: 0xe6e6e6,
      caliperColor: 0x1e88e5,
      rimStyle: 'rally5',
      spoiler: true,
      plateText: 'BRIO RS',
    },
    handling: {
      mass: 1180,
      grip: 1.10,
      topSpeedMps: 69.0, // 248 km/h
      accel: 1.08,
    },
    displayStats: { speed: 66, accel: 82, grip: 86, weight: 32 },
  },
  {
    id: 'v8-muscle',
    name: 'Valkyrie V8',
    classLabel: 'Long-Hood Muscle GT',
    description: 'Heavy V8 brute with relentless acceleration and long smokey powerslides.',
    racesRequired: UNLOCK_CONFIG.cars['v8-muscle'],
    defaultColor: '#432069',
    design: {
      bodyStyle: 'muscle',
      length: 4.82,
      width: 1.94,
      height: 1.34,
      rimColor: 0x9ca4b0,
      caliperColor: 0xff6d1c,
      rimStyle: 'slot5',
      spoiler: false,
      plateText: 'VALK V8',
    },
    handling: {
      mass: 1710,
      grip: 0.88,
      topSpeedMps: 82.8, // 298 km/h
      accel: 1.24,
    },
    displayStats: { speed: 86, accel: 96, grip: 66, weight: 82 },
  },
];

export function getCarById(id) {
  return CAR_CATALOG.find((c) => c.id === id) || CAR_CATALOG[0];
}
