// Decoupled AI Rival Driver Module (zero external libraries, pure racing-line controller).
// Outputs { throttle, brake, steer, handbrake } — fed into the EXACT same stepVehiclePhysics()
// as the player. No teleporting, no rubber-banding, no full path search per frame (~few µs/car).

import { ROAD_HALF } from '../constants.js';
import { clamp, lerp, wrapAngle } from '../utils.js';

/**
 * Compute steering, throttle, brake, and handbrake inputs for one AI rival car.
 * @param {object} car        Rival vehicle state (from createVehicleState)
 * @param {Array}  allCars    All vehicles on track (for overtaking & side-by-side courtesy)
 * @param {object} trackData  Precomputed track spline lookup table
 * @param {object} handling   Shared physics tuning (identical to player!)
 * @param {object} aiProfile  { aggression, preferredLane }
 * @param {number} dt         Fixed timestep (s)
 * @param {boolean} canDrive  False during countdown / finished coast-down
 */
export function computeRivalControls(car, allCars, trackData, handling, aiProfile, dt, canDrive) {
  if (!canDrive || car.finished) {
    // Smoothly brake finished rivals to a stop WITHOUT shifting into reverse
    const vFwd = car.vx * (-Math.sin(car.yaw)) + car.vz * (-Math.cos(car.yaw));
    if (car.finished && vFwd > 1.2) {
      return { throttle: 0, brake: 0.52, steer: 0, handbrake: false };
    }
    return { throttle: 0, brake: 0, steer: 0, handbrake: car.finished && Math.abs(vFwd) > 0.25 };
  }

  const frames = trackData.frames;
  const N = frames.length;
  const trackLen = trackData.totalLength;
  const info = car.trackInfo;
  if (!info) return { throttle: 0, brake: 0, steer: 0, handbrake: false };

  const speed = Math.hypot(car.vx, car.vz);
  const maxSpd = handling.topSpeedMps;
  const agg = aiProfile.aggression ?? 0.92;
  const baseLane = aiProfile.preferredLane ?? 0;

  // Stuck recovery strictly via steering + reverse input (NEVER teleports!)
  if (speed < 1.2) car.aiStuckTimer += dt;
  else car.aiStuckTimer = Math.max(0, car.aiStuckTimer - dt * 2);

  if (car.aiReverseTimer > 0) {
    car.aiReverseTimer -= dt;
    const recSteer = info.lateral > 0 ? -0.75 : 0.75;
    return { throttle: 0, brake: 0.9, steer: recSteer, handbrake: false };
  }
  if (car.aiStuckTimer > 1.8) {
    car.aiStuckTimer = 0;
    car.aiReverseTimer = 0.85;
    return { throttle: 0, brake: 0.9, steer: 0.6, handbrake: false };
  }

  // O(1) upcoming curvature scan across 3 fixed lookahead offsets (~12, 28, 48 samples)
  let maxCurv = 0;
  let signedApexCurv = 0;
  for (const step of [12, 26, 44]) {
    const f = frames[(info.idx + step) % N];
    const ak = Math.abs(f.curvature);
    if (ak > maxCurv) {
      maxCurv = ak;
      signedApexCurv = f.curvature;
    }
  }

  // Optimal cornering line hugs inside apex subtly on bends
  const apexBias = clamp(signedApexCurv * 210, -2.8, 2.8);
  let targetLane = clamp(baseLane * 0.65 + apexBias, -(ROAD_HALF - 2.4), ROAD_HALF - 2.4);

  // Overtaking & side-by-side corner safety check (scans only the few cars in the race)
  let sideBySideInCorner = false;
  let blockedAheadDist = Infinity;
  let blockDir = 0;
  const halfSafe = 3.1;

  for (let i = 0; i < allCars.length; i++) {
    const other = allCars[i];
    if (other.id === car.id) continue;
    const otherInfo = other.trackInfo;
    if (!otherInfo) continue;

    // Signed longitudinal separation along track loop
    let ds = otherInfo.s - info.s;
    if (ds > trackLen * 0.5) ds -= trackLen;
    if (ds < -trackLen * 0.5) ds += trackLen;
    const dLat = otherInfo.lateral - info.lateral;

    // Alongside another car in a corner -> back off slightly & leave racing room!
    if (Math.abs(ds) < 6.0 && Math.abs(dLat) < 4.4) {
      if (maxCurv > 0.0055) sideBySideInCorner = true;
      // Nudge away laterally so cars race door-to-door cleanly without pinching
      targetLane = dLat > 0 ? Math.min(targetLane, otherInfo.lateral - 3.3) : Math.max(targetLane, otherInfo.lateral + 3.3);
    }

    // Car ahead in our path -> pick passing side with more track space!
    if (ds > 2.5 && ds < 28.0 && Math.abs(otherInfo.lateral - targetLane) < halfSafe) {
      if (ds < blockedAheadDist) {
        blockedAheadDist = ds;
        const leftRoom = (ROAD_HALF - 2.2) + otherInfo.lateral;
        const rightRoom = (ROAD_HALF - 2.2) - otherInfo.lateral;
        blockDir = rightRoom >= leftRoom ? 1 : -1;
        targetLane = clamp(otherInfo.lateral + blockDir * 4.2, -(ROAD_HALF - 2.2), ROAD_HALF - 2.2);
      }
    }
  }

  // Smooth lateral lane transition
  car.aiLaneOffset = lerp(car.aiLaneOffset, targetLane, dt * 3.8);

  // Target point on racing line slightly ahead (speed-scaled pure-pursuit lookahead)
  const lookAheadMeters = clamp(12 + speed * 0.42, 12, 34);
  const segLen = trackLen / N;
  const targetIdx = (info.idx + Math.round(lookAheadMeters / segLen)) % N;
  const tf = frames[targetIdx];
  const goalX = tf.p.x + tf.r.x * car.aiLaneOffset;
  const goalZ = tf.p.z + tf.r.z * car.aiLaneOffset;

  const dx = goalX - car.x;
  const dz = goalZ - car.z;
  const desiredYaw = Math.atan2(-dx, -dz);
  const yawErr = wrapAngle(desiredYaw - car.yaw);

  // Responsive steering proportional to heading error (+ gentle curb centering safety)
  const steer = clamp(yawErr * 2.15, -1, 1);

  // Target speed derived physically from upcoming curvature (no rubber-banding!)
  const latAccelBudget = 22.5 * handling.grip * (0.94 + 0.14 * agg);
  const curvSpeed = maxCurv > 0.0022 ? Math.sqrt(latAccelBudget / maxCurv) : maxSpd;
  let targetSpeed = Math.min(maxSpd * (0.91 + 0.09 * agg), curvSpeed);

  if (sideBySideInCorner) {
    targetSpeed *= 0.80; // give room alongside in corners
  }
  if (blockedAheadDist < 10.5 && Math.abs(info.lateral - targetLane) < 1.8) {
    targetSpeed *= 0.86; // avoid ramming rear bumper while initiating pass
  }
  if (Math.abs(yawErr) > 0.55) {
    targetSpeed *= 0.75;
  }

  let throttle = 0;
  let brake = 0;
  if (speed < targetSpeed - 1.2) {
    throttle = clamp((targetSpeed - speed) / 10 + 0.45, 0.35, 1.0);
  } else if (speed > targetSpeed + 3.2) {
    brake = clamp((speed - targetSpeed) / 14, 0.25, 0.95);
  } else {
    throttle = 0.25;
  }

  return { throttle, brake, steer, handbrake: false };
}
