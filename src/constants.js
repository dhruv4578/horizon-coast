import { Vector3 } from 'three/webgpu';

// External optional environment asset path (served from Vite public/ folder)
// Car models are 100% procedural Three.js geometry (src/carBuilder.js) — no external car GLBs.
export const ASSETS = {
  envHdr: './assets/env/sunset_coast.hdr',
};

// Track & physics constants (kept identical to existing Horizon Coast game)
export const TOTAL_LAPS = 3;
export const CHECKPOINT_COUNT = 8;
export const ROAD_WIDTH = 16.0;
export const ROAD_HALF = ROAD_WIDTH * 0.5;
export const SHOULDER_OUTER = ROAD_HALF + 1.85;
export const GUARDRAIL_OFFSET = ROAD_HALF + 1.55;
export const CAR_HALF_WIDTH = 0.99;
export const MAX_LAT = GUARDRAIL_OFFSET - CAR_HALF_WIDTH - 0.1;
export const TRACK_SAMPLES = 720;
export const FIXED_DT = 1 / 120;
export const MAX_FRAME_DT = 0.05;

export const SUN_DIR = new Vector3(0.84, 0.135, -0.525).normalize();
export const WORLD_UP = new Vector3(0, 1, 0);

// 6-speed automatic gear ceilings (m/s)
export const GEAR_SPEEDS_MPS = [0, 16.1, 28.3, 41.1, 53.9, 66.1, 78.3];
export const MAX_SPEED_MPS = 78.3;
export const MAX_REV_MPS = 14.5;
export const IDLE_RPM = 980;
export const REDLINE_RPM = 8200;

export const CAM_MODES = ['Chase', 'Close', 'Hood'];

// Track control points (unchanged layout)
export const TRACK_CONTROL_POINTS = [
  new Vector3(   0,  4.5,  165),
  new Vector3( 125,  4.8,  165),
  new Vector3( 235,  7.2,  130),
  new Vector3( 275, 14.0,   35),
  new Vector3( 225, 22.0,  -55),
  new Vector3( 145, 27.0, -108),
  new Vector3(  58, 29.5, -166),
  new Vector3( -58, 27.2, -182),
  new Vector3(-156, 20.5, -135),
  new Vector3(-130, 15.2,  -48),
  new Vector3(-188, 12.2,   24),
  new Vector3(-238,  8.4,   98),
  new Vector3(-182,  5.5,  166),
  new Vector3( -92,  4.6,  165),
];
