// Shared Fixed-Timestep Vehicle Physics Controller (used IDENTICALLY by player and AI rivals).
// Pure JS custom arcade-sim controller — keeps existing Horizon Coast handling unchanged.

import {
  CHECKPOINT_COUNT,
  GEAR_SPEEDS_MPS,
  GUARDRAIL_OFFSET,
  IDLE_RPM,
  MAX_LAT,
  MAX_REV_MPS,
  REDLINE_RPM,
  ROAD_HALF,
  TOTAL_LAPS,
} from './constants.js';
import { clamp, lerp, wrapAngle } from './utils.js';
import { queryTrackAt } from './track.js';

export function createVehicleState(id, name, color, isPlayer = false) {
  return {
    id,
    name,
    color,
    isPlayer,
    x: 0, y: 0, z: 0,
    vx: 0, vz: 0,
    yaw: 0, yawRate: 0,
    steerAngle: 0, wheelSpin: 0,
    gear: 1, rpm: IDLE_RPM, shiftTimer: 0,
    throttleSmooth: 0, braking: false,
    pitchVisual: 0, rollVisual: 0, prevVFwd: 0,
    slipAngle: 0, slipIntensity: 0,
    trackIdx: 0, trackInfo: null,
    wallShake: 0, wallHitCooldown: 0,
    prevRearL: null, prevRearR: null,
    wrongWayTimer: 0,
    // Race progress & lap times
    lap: 1,
    nextCheckpoint: 1,
    lastU: 0,
    totalProgress: 0,
    lapStartTime: 0,
    lapTimes: [],
    bestLapTime: Infinity,
    finished: false,
    finishTime: Infinity,
    // AI helper memory (unused by player)
    aiLaneOffset: 0,
    aiStuckTimer: 0,
    aiReverseTimer: 0,
  };
}

export function placeVehicleAtTrackOffset(state, trackData, sDist, lateralOffset) {
  const len = trackData.totalLength;
  let s = sDist % len;
  if (s < 0) s += len;
  const N = trackData.frames.length;
  const fFloat = (s / len) * N;
  const i0 = Math.floor(fFloat) % N;
  const i1 = (i0 + 1) % N;
  const frac = fFloat - Math.floor(fFloat);
  const a = trackData.frames[i0];
  const b = trackData.frames[i1];

  const cx = lerp(a.p.x, b.p.x, frac);
  const cy = lerp(a.p.y, b.p.y, frac);
  const cz = lerp(a.p.z, b.p.z, frac);
  const rx = lerp(a.r.x, b.r.x, frac);
  const rz = lerp(a.r.z, b.r.z, frac);
  const tx = lerp(a.t.x, b.t.x, frac);
  const tz = lerp(a.t.z, b.t.z, frac);

  state.x = cx + rx * lateralOffset;
  state.y = cy;
  state.z = cz + rz * lateralOffset;
  state.vx = 0; state.vz = 0;
  state.yaw = Math.atan2(-tx, -tz);
  state.yawRate = 0; state.steerAngle = 0;
  state.gear = 1; state.rpm = IDLE_RPM; state.shiftTimer = 0;
  state.pitchVisual = 0; state.rollVisual = 0; state.prevVFwd = 0;
  state.slipAngle = 0; state.slipIntensity = 0;
  state.trackIdx = i0;
  state.trackInfo = queryTrackAt(trackData, state.x, state.z, i0);
  state.prevRearL = null; state.prevRearR = null;
  state.wrongWayTimer = 0;
  state.aiStuckTimer = 0; state.aiReverseTimer = 0;
  state.lastU = state.trackInfo.u;
}

/** Step one car's physics identically whether controlled by player or AI rival. */
export function stepVehiclePhysics(car, controls, trackData, handling, dt, canDrive, nowSec, hooks = {}) {
  if (car.wallHitCooldown > 0) car.wallHitCooldown -= dt;
  if (car.wallShake > 0) car.wallShake = Math.max(0, car.wallShake - dt * 2.8);

  const massRatio = 1520 / handling.mass;
  const maxSpd = handling.topSpeedMps;
  const accelMul = handling.accel;
  const gripMul = handling.grip;

  const throttleIn = canDrive ? clamp(controls.throttle, 0, 1) : 0;
  const brakeIn = canDrive ? clamp(controls.brake, 0, 1) : 0;
  const steerRaw = canDrive ? clamp(controls.steer, -1, 1) : 0;
  const handbrake = canDrive && Boolean(controls.handbrake);

  car.throttleSmooth = lerp(car.throttleSmooth, throttleIn, dt * 10);
  const fwdX = -Math.sin(car.yaw), fwdZ = -Math.cos(car.yaw);
  const rightX = Math.cos(car.yaw), rightZ = -Math.sin(car.yaw);

  let vFwd = car.vx * fwdX + car.vz * fwdZ;
  let vLat = car.vx * rightX + car.vz * rightZ;
  const speed = Math.hypot(vFwd, vLat);
  const speedNorm = clamp(speed / maxSpd, 0, 1);

  const tInfo = queryTrackAt(trackData, car.x, car.z, car.trackIdx);
  car.trackIdx = tInfo.idx; car.trackInfo = tInfo;
  const offRoad = Math.abs(tInfo.lateral) > ROAD_HALF + 0.15;

  const maxSteer = lerp(0.56, 0.25, Math.pow(speedNorm, 0.72));
  car.steerAngle = lerp(car.steerAngle, steerRaw * maxSteer, dt * (steerRaw !== 0 ? 10.5 : 13.0));

  if (car.shiftTimer > 0) car.shiftTimer = Math.max(0, car.shiftTimer - dt);
  const gearScale = maxSpd / 78.3;
  if (vFwd < -0.6 && brakeIn > 0.1 && throttleIn < 0.1) {
    car.gear = -1;
    car.rpm = lerp(car.rpm, IDLE_RPM + clamp(Math.abs(vFwd) / MAX_REV_MPS, 0, 1) * 5800, dt * 12);
  } else {
    if (car.gear < 1) car.gear = 1;
    const absSpd = Math.max(0, vFwd);
    const gearTop = GEAR_SPEEDS_MPS[car.gear] * gearScale;
    const gearLow = GEAR_SPEEDS_MPS[car.gear - 1] * gearScale;
    const ratio = clamp((absSpd - gearLow * 0.65) / (gearTop - gearLow * 0.65), 0, 1);
    car.rpm = lerp(
      car.rpm,
      canDrive ? lerp(IDLE_RPM + throttleIn * 450, REDLINE_RPM, ratio) : IDLE_RPM + Math.sin(nowSec * 12) * 90,
      dt * 14
    );
    if (car.shiftTimer <= 0 && canDrive) {
      if (car.gear < 6 && absSpd > gearTop * 0.935 && throttleIn > 0.3) {
        car.gear++; car.shiftTimer = 0.10; car.rpm *= 0.72;
        if (car.isPlayer) hooks.onShift?.();
      } else if (car.gear > 1 && absSpd < gearLow * 0.80) {
        car.gear--; car.shiftTimer = 0.08; car.rpm = Math.min(REDLINE_RPM * 0.88, car.rpm * 1.24);
      }
    }
  }

  const rpmNorm = clamp((car.rpm - IDLE_RPM) / (REDLINE_RPM - IDLE_RPM), 0, 1);
  car.braking = false;
  let aLong = 0;
  const shiftCut = car.shiftTimer > 0 ? 0.25 : 1.0;

  if (throttleIn > 0) {
    if (vFwd < -1.2) { aLong += 28.0 * throttleIn; car.braking = true; }
    else {
      const gearTorque = [0, 22.5, 19.2, 16.0, 13.4, 11.2, 9.6][clamp(car.gear, 1, 6)];
      aLong += gearTorque * throttleIn * accelMul * (0.76 + 0.34 * Math.sin(clamp(rpmNorm, 0, 1) * Math.PI * 0.82)) * shiftCut;
    }
  }
  if (brakeIn > 0) {
    if (vFwd > 1.2) { aLong -= 31.5 * brakeIn * Math.sqrt(massRatio); car.braking = true; }
    else { if (vFwd > -MAX_REV_MPS) aLong -= 13.5 * brakeIn; car.braking = true; }
  }
  if (handbrake) {
    if (Math.abs(vFwd) > 0.5) aLong -= Math.sign(vFwd) * 9.5;
    car.braking = true;
  }

  aLong -= ((fwdX * tInfo.tx + fwdZ * tInfo.tz) * tInfo.ty) * 5.6;
  aLong -= (0.00145 / (gearScale * gearScale)) * vFwd * Math.abs(vFwd)
         + (offRoad ? 2.4 : 0.72) * Math.sign(vFwd) * Math.min(Math.abs(vFwd), 1)
         + (offRoad ? 0.08 : 0.015) * vFwd;

  vFwd = clamp(vFwd + aLong * dt, -MAX_REV_MPS, maxSpd);
  if (throttleIn < 0.02 && brakeIn < 0.02 && Math.abs(vFwd) < 0.14) vFwd = 0;

  const driftTrigger = handbrake || (Math.abs(steerRaw) > 0.1 && speed > 21 && throttleIn > 0.2);
  let yawAuthority = car.steerAngle * 4.45 * clamp(Math.abs(vFwd) / 7.0, 0, 1) * (vFwd >= -0.2 ? 1 : -1) * Math.sqrt(massRatio);
  if (handbrake && speed > 7) yawAuthority *= 1.52;
  else if (driftTrigger && Math.abs(car.steerAngle) > 0.09) yawAuthority *= 1.18;

  car.yawRate = lerp(car.yawRate, yawAuthority * (1 - 0.14 * speedNorm), dt * (handbrake ? 8.2 : 10.0));
  car.yaw = wrapAngle(car.yaw + car.yawRate * dt);

  const nFwdX = -Math.sin(car.yaw), nFwdZ = -Math.cos(car.yaw);
  const nRightX = Math.cos(car.yaw), nRightZ = -Math.sin(car.yaw);
  const worldVx = vFwd * fwdX + vLat * rightX, worldVz = vFwd * fwdZ + vLat * rightZ;
  vFwd = worldVx * nFwdX + worldVz * nFwdZ;
  vLat = worldVx * nRightX + worldVz * nRightZ;

  const absSlipAngle = speed > 2.5 ? Math.abs(Math.atan2(vLat, Math.max(Math.abs(vFwd), 0.1))) : 0;
  let latGrip = (offRoad ? 5.2 : 11.4) * gripMul;
  if (handbrake && speed > 6) latGrip = 2.45 * gripMul;
  else if (absSlipAngle > 0.16 && speed > 14 && (throttleIn > 0.1 || Math.abs(steerRaw) > 0.1)) {
    latGrip = lerp(5.4, 3.35, clamp((absSlipAngle - 0.16) / 0.55, 0, 1)) * gripMul;
  } else if (driftTrigger && Math.abs(car.steerAngle) > 0.14) latGrip = 4.55 * gripMul;

  vLat *= Math.exp(-latGrip * dt);
  if (!handbrake && Math.abs(vLat) < 0.03) vLat = 0;
  if (throttleIn > 0.2 && absSlipAngle > 0.18 && absSlipAngle < 0.95 && vFwd > 10) {
    vFwd += Math.sin(absSlipAngle) * 2.2 * dt;
  }

  car.vx = vFwd * nFwdX + vLat * nRightX;
  car.vz = vFwd * nFwdZ + vLat * nRightZ;
  car.x += car.vx * dt;
  car.z += car.vz * dt;

  // Guardrail sliding collision
  const postInfo = queryTrackAt(trackData, car.x, car.z, car.trackIdx);
  car.trackIdx = postInfo.idx; car.trackInfo = postInfo; car.y = postInfo.centerY;

  if (Math.abs(postInfo.lateral) > MAX_LAT) {
    const side = Math.sign(postInfo.lateral);
    const pen = Math.abs(postInfo.lateral) - MAX_LAT;
    car.x -= postInfo.rx * side * pen; car.z -= postInfo.rz * side * pen;
    const nx = -postInfo.rx * side, nz = -postInfo.rz * side;
    const vn = car.vx * nx + car.vz * nz, vt = car.vx * postInfo.tx + car.vz * postInfo.tz;
    if (vn < 0) {
      const impact = -vn;
      car.vx = nx * (impact * 0.28 + 0.8) + postInfo.tx * vt * (1 - clamp(impact / 38, 0.025, 0.22));
      car.vz = nz * (impact * 0.28 + 0.8) + postInfo.tz * vt * (1 - clamp(impact / 38, 0.025, 0.22));
      const wallYaw = Math.atan2(-postInfo.tx * Math.sign(vt || 1), -postInfo.tz * Math.sign(vt || 1));
      car.yaw = wrapAngle(car.yaw + clamp(wrapAngle(wallYaw - car.yaw), -0.35, 0.35) * clamp(impact / 16, 0.1, 0.45));
      car.yawRate *= 0.4;
      if (impact > 2.2 && car.wallHitCooldown <= 0) {
        const strength = clamp(impact / 22, 0.15, 1.0);
        car.wallShake = Math.max(car.wallShake, strength * 0.9);
        car.wallHitCooldown = 0.18;
        hooks.onWallHit?.(car, strength, impact, car.x + postInfo.rx * side * 0.9, car.y + 0.52, car.z + postInfo.rz * side * 0.9, nx, nz, Math.abs(vt));
      }
    }
  }

  if (postInfo.onCurb && speed > 10) {
    car.wallShake = Math.max(car.wallShake, 0.11 * clamp(speed / 45, 0.3, 1.0));
  }

  // Weight transfer visuals
  const accelLong = (vFwd - car.prevVFwd) / dt;
  const accelLat = vFwd * car.yawRate;
  car.prevVFwd = vFwd;
  car.pitchVisual = lerp(car.pitchVisual, clamp(accelLong * 0.0022, -0.055, 0.042), dt * 8.5);
  car.rollVisual = lerp(car.rollVisual, clamp(-accelLat * 0.0026, -0.072, 0.072), dt * 8.5);

  car.slipAngle = speed > 4 ? Math.atan2(vLat, Math.max(Math.abs(vFwd), 0.2)) : 0;
  car.slipIntensity = Math.max(clamp((Math.abs(car.slipAngle) - 0.13) / 0.42, 0, 1), car.braking && handbrake && speed > 9 ? 0.65 : 0) * clamp(speed / 12, 0, 1);
  car.wheelSpin += (vFwd / 0.35) * (1 + (handbrake ? 0 : car.slipIntensity * 0.25)) * dt;

  // Lap & Checkpoint tracking (identical for player and every rival!)
  if (canDrive && !car.finished) {
    const u = postInfo.u;
    const cpStep = 1 / CHECKPOINT_COUNT;
    if (car.nextCheckpoint < CHECKPOINT_COUNT) {
      if (u >= car.nextCheckpoint * cpStep && u < (car.nextCheckpoint + 1.5) * cpStep) {
        car.nextCheckpoint++;
      }
    } else if (car.lastU > 0.85 && u < 0.15) {
      const lapSec = nowSec - car.lapStartTime;
      car.lapStartTime = nowSec;
      car.lapTimes.push(lapSec);
      const isBest = lapSec < car.bestLapTime;
      if (isBest) car.bestLapTime = lapSec;

      if (car.lap >= TOTAL_LAPS) {
        car.finished = true;
        car.finishTime = nowSec;
        hooks.onFinish?.(car, lapSec, isBest);
      } else {
        car.lap++;
        car.nextCheckpoint = 1;
        hooks.onLap?.(car, lapSec, isBest);
      }
    }
    // Smooth race progress for accurate real-time standings (handle cars slightly behind start line at grid)
    const adjU = (car.lap === 1 && car.nextCheckpoint === 1 && u > 0.80) ? (u - 1.0) : u;
    car.totalProgress = (car.lap - 1) + adjU;
    car.lastU = u;
  }

  return { speed, rpmNorm, nFwdX, nFwdZ, nRightX, nRightZ, postInfo };
}

/** Dual-circle car-to-car collision impulse solver (no ghosting, no overlapping, equal mass bumping!). */
export function resolveCarCollisions(cars, trackData, hooks = {}) {
  const N = cars.length;
  const r = 0.96; // half-width capsule radius
  const minDist = r * 2;
  const minDist2 = minDist * minDist;
  const halfLen = 1.15;

  for (let i = 0; i < N; i++) {
    const a = cars[i];
    const afx = -Math.sin(a.yaw), afz = -Math.cos(a.yaw);
    for (let j = i + 1; j < N; j++) {
      const b = cars[j];
      // Cheap bounding reject first
      const dx0 = b.x - a.x, dz0 = b.z - a.z;
      if (dx0 * dx0 + dz0 * dz0 > 26.0) continue;
      const bfx = -Math.sin(b.yaw), bfz = -Math.cos(b.yaw);

      // Test front & rear body circles for realistic bumper/side-door impacts
      let bestPen = 0, cnx = 0, cnz = 0, cx = 0, cz = 0;
      for (const sa of [-halfLen, halfLen]) {
        const ax = a.x + afx * sa, az = a.z + afz * sa;
        for (const sb of [-halfLen, halfLen]) {
          const bx = b.x + bfx * sb, bz = b.z + bfz * sb;
          const dx = bx - ax, dz = bz - az;
          const d2 = dx * dx + dz * dz;
          if (d2 < minDist2 && d2 > 1e-6) {
            const d = Math.sqrt(d2);
            const pen = minDist - d;
            if (pen > bestPen) {
              bestPen = pen;
              cnx = dx / d; cnz = dz / d;
              cx = (ax + bx) * 0.5; cz = (az + bz) * 0.5;
            }
          }
        }
      }

      if (bestPen > 0) {
        // Positional separation (50/50 equal mass)
        const sep = bestPen * 0.52;
        a.x -= cnx * sep; a.z -= cnz * sep;
        b.x += cnx * sep; b.z += cnz * sep;

        // Relative velocity along contact normal
        const rvx = b.vx - a.vx, rvz = b.vz - a.vz;
        const vn = rvx * cnx + rvz * cnz;
        if (vn < 0) {
          const restitution = 0.32;
          const imp = -(1 + restitution) * vn * 0.5;
          a.vx -= cnx * imp; a.vz -= cnz * imp;
          b.vx += cnx * imp; b.vz += cnz * imp;

          // Subtle yaw rub torque so side-by-side bumps push realistically
          const rub = clamp(imp * 0.04, 0, 0.35);
          a.yawRate += ((a.x - cx) * cnz - (a.z - cz) * cnx) * rub;
          b.yawRate -= ((b.x - cx) * cnz - (b.z - cz) * cnx) * rub;

          if (imp > 1.8 && (a.wallHitCooldown <= 0 || b.wallHitCooldown <= 0)) {
            const strength = clamp(imp / 14, 0.15, 0.9);
            if (a.isPlayer) a.wallShake = Math.max(a.wallShake, strength * 0.75);
            if (b.isPlayer) b.wallShake = Math.max(b.wallShake, strength * 0.75);
            a.wallHitCooldown = 0.14; b.wallHitCooldown = 0.14;
            hooks.onCarHit?.(a, b, strength, cx, (a.y + b.y) * 0.5 + 0.52, cz, cnx, cnz);
          }
        }

        // Re-clamp inside guardrails if bumped against barrier
        for (const car of [a, b]) {
          const q = queryTrackAt(trackData, car.x, car.z, car.trackIdx);
          if (Math.abs(q.lateral) > MAX_LAT) {
            const side = Math.sign(q.lateral);
            const pen = Math.abs(q.lateral) - MAX_LAT;
            car.x -= q.rx * side * pen; car.z -= q.rz * side * pen;
          }
        }
      }
    }
  }
}

/** Rank all cars cleanly: finished cars first (by finishTime), then active cars (by totalProgress). */
export function sortStandings(cars) {
  return [...cars].sort((a, b) => {
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished !== b.finished) return a.finished ? -1 : 1;
    return b.totalProgress - a.totalProgress;
  });
}

export function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
}
