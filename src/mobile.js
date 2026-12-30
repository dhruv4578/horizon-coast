// Mobile & Tablet Support Module: device detection, adaptive quality loop,
// orientation lock, and calibrated DeviceOrientation tilt steering.
// Pure vanilla browser APIs — zero external libraries.

import { TILT_CONFIG } from './config.js';
import { clamp, lerp } from './utils.js';

export function detectDeviceProfile() {
  const hasMatchMedia = typeof window !== 'undefined' && typeof window.matchMedia === 'function';
  const coarse = hasMatchMedia ? window.matchMedia('(pointer: coarse)').matches : false;
  const maxTouch = typeof navigator !== 'undefined' ? (navigator.maxTouchPoints || 0) : 0;
  const ua = typeof navigator !== 'undefined' ? (navigator.userAgent || '') : '';
  const isTouch = coarse || maxTouch > 0;

  const w = typeof window !== 'undefined' ? (window.screen?.width || window.innerWidth) : 1280;
  const h = typeof window !== 'undefined' ? (window.screen?.height || window.innerHeight) : 720;
  const shortSide = Math.min(w, h);
  const mobileUA = /Mobi|iPhone|iPod|Android.*Mobile/i.test(ua);
  const tabletUA = /iPad|Android(?!.*Mobile)/i.test(ua);

  const isPhone = isTouch && (mobileUA || (!tabletUA && shortSide <= 600));
  const isTablet = isTouch && !isPhone;
  const isDesktop = !isTouch;
  const defaultQuality = isPhone ? 'low' : isTablet ? 'medium' : 'high';

  return { isTouch, isPhone, isTablet, isDesktop, shortSide, defaultQuality };
}

export function isPortraitViewport() {
  if (typeof window === 'undefined') return false;
  return window.innerHeight > window.innerWidth;
}

export function getScreenAngle() {
  if (typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.angle === 'number') {
    return screen.orientation.angle;
  }
  if (typeof window !== 'undefined' && typeof window.orientation === 'number') {
    return window.orientation;
  }
  return 0;
}

export async function lockLandscapeOrientation() {
  try {
    if (screen?.orientation?.lock) {
      await screen.orientation.lock('landscape');
      return true;
    }
  } catch {
    // Unsupported or rejected (e.g. iOS Safari or non-fullscreen desktop) — silent no-op
  }
  return false;
}

export function unlockOrientation() {
  try {
    screen?.orientation?.unlock?.();
  } catch { /* ignore */ }
}

/** Wrap degree difference cleanly into [-180, 180]. */
export function wrapDeg(d) {
  let a = d % 360;
  if (a > 180) a -= 360;
  if (a < -180) a += 360;
  return a;
}

/**
 * Pure helper mapping raw device orientation readings to steering angle [-1..1].
 * Exported directly so unit tests can verify dead zone, max angle, axis mapping, and sensitivity.
 */
export function mapOrientationToRawSteerDeg(evt, angle) {
  const beta = typeof evt.beta === 'number' ? evt.beta : 0;
  const gamma = typeof evt.gamma === 'number' ? evt.gamma : 0;
  // Game convention: +1 = steer LEFT, -1 = steer RIGHT.
  // In landscape-primary (angle === 90, phone top on LEFT): steering left tilts top down -> beta decreases -> -beta > 0.
  // In landscape-secondary (angle === 270 / -90, phone top on RIGHT): steering left raises top -> beta increases -> +beta > 0.
  const normAngle = ((angle % 360) + 360) % 360;
  if (normAngle === 90) return -beta;
  if (normAngle === 270) return beta;
  if (normAngle === 180) return gamma;
  return -gamma;
}

export function computeSteerFromTiltDeg(rawDeg, zeroDeg, sensitivityLevel = 2) {
  const deltaDeg = wrapDeg(rawDeg - zeroDeg);
  const absDeg = Math.abs(deltaDeg);
  const deadZone = TILT_CONFIG.deadZoneDeg;
  if (absDeg <= deadZone) return 0;
  const mult = TILT_CONFIG.sensitivityMultipliers[sensitivityLevel] ?? 1.0;
  const effectiveMax = TILT_CONFIG.maxTiltDeg / mult;
  const norm = clamp((absDeg - deadZone) / Math.max(1, effectiveMax - deadZone), 0, 1);
  return Math.sign(deltaDeg) * norm;
}

/**
 * DeviceOrientation tilt steering controller with iOS permission request,
 * auto-fallback to touch buttons if missing/denied, calibration, dead zone, and smoothing.
 */
export function createTiltController({ onStatusChange, onFallbackToButtons } = {}) {
  let supported = typeof window !== 'undefined' && 'DeviceOrientationEvent' in window;
  let permissionState = supported ? 'unknown' : 'unsupported'; // 'unknown' | 'granted' | 'denied' | 'unsupported' | 'missing'
  let listening = false;
  let hasReading = false;
  let lastRawDeg = 0;
  let zeroDeg = 0;
  let needsCalibration = true;
  let smoothedSteer = 0;
  let fallbackTimer = null;
  let active = false;
  let sensitivity = 2;

  function emitStatus(text) {
    onStatusChange?.({ permissionState, hasReading, text, steer: smoothedSteer });
  }

  function handleOrientation(evt) {
    if (evt.beta === null && evt.gamma === null) return;
    if (fallbackTimer) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    const raw = mapOrientationToRawSteerDeg(evt, getScreenAngle());
    lastRawDeg = raw;
    if (!hasReading) {
      hasReading = true;
      permissionState = 'granted';
      emitStatus('Motion sensor ready');
    }
    if (needsCalibration) {
      zeroDeg = raw;
      needsCalibration = false;
    }
  }

  function startListening() {
    if (listening || !supported) return;
    window.addEventListener('deviceorientation', handleOrientation, true);
    listening = true;
    // If no real orientation reading arrives within 1.2s, auto-fallback to touch buttons
    if (!hasReading && !fallbackTimer) {
      fallbackTimer = setTimeout(() => {
        fallbackTimer = null;
        if (!hasReading && active) {
          permissionState = 'missing';
          emitStatus('No motion sensor detected — using touch steering');
          onFallbackToButtons?.('No motion sensor detected — switched to touch steering');
        }
      }, 1200);
    }
  }

  function stopListening() {
    if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null; }
    if (!listening) return;
    window.removeEventListener('deviceorientation', handleOrientation, true);
    listening = false;
  }

  async function requestPermission() {
    if (!supported) {
      permissionState = 'unsupported';
      emitStatus('Motion sensor unavailable — using touch steering');
      return false;
    }
    try {
      if (typeof window.DeviceOrientationEvent.requestPermission === 'function') {
        const res = await window.DeviceOrientationEvent.requestPermission();
        if (res === 'granted') {
          permissionState = 'granted';
          startListening();
          emitStatus('Motion sensor granted');
          return true;
        }
        permissionState = 'denied';
        emitStatus('Motion permission denied — using touch steering');
        onFallbackToButtons?.('Motion permission denied — switched to touch steering');
        return false;
      }
      // Android / non-iOS browsers don't require explicit permission prompt
      permissionState = 'granted';
      startListening();
      emitStatus('Waiting for motion sensor…');
      return true;
    } catch {
      permissionState = 'denied';
      emitStatus('Motion permission blocked — using touch steering');
      onFallbackToButtons?.('Motion permission blocked — switched to touch steering');
      return false;
    }
  }

  function recalibrate() {
    if (hasReading) {
      zeroDeg = lastRawDeg;
      needsCalibration = false;
      smoothedSteer = 0;
      return true;
    }
    needsCalibration = true;
    return false;
  }

  function setEnabled(enabled, autoListen = true) {
    active = enabled;
    if (enabled) {
      needsCalibration = true;
      if (autoListen) startListening();
    } else {
      smoothedSteer = 0;
      stopListening();
    }
  }

  function setSensitivity(level) {
    sensitivity = clamp(Math.round(level), 1, 3);
  }

  function update(dt) {
    if (!active || !hasReading || isPortraitViewport()) {
      smoothedSteer = lerp(smoothedSteer, 0, 1 - Math.exp(-10 * dt));
      return 0;
    }
    const target = computeSteerFromTiltDeg(lastRawDeg, zeroDeg, sensitivity);
    const alpha = 1 - Math.exp(-TILT_CONFIG.smoothingHz * dt);
    smoothedSteer = lerp(smoothedSteer, target, alpha);
    if (Math.abs(smoothedSteer) < 0.004) smoothedSteer = 0;
    return smoothedSteer;
  }

  return {
    requestPermission,
    recalibrate,
    setEnabled,
    setSensitivity,
    update,
    dispose: stopListening,
    getSteer: () => smoothedSteer,
    getStatus: () => ({ supported, permissionState, hasReading }),
  };
}

/**
 * Simple adaptive quality loop:
 *  - Average frame time > 18 ms for 3 s  -> step quality down one rung
 *  - Average frame time < 12 ms for 10 s -> step quality up one rung
 * Rungs include phone resolution scaling (0.75, 0.85, 1.0) on 'low'.
 */
export function createAdaptiveQuality(initialPreset, deviceProfile, onChange) {
  const rungs = deviceProfile.isPhone
    ? [
        { preset: 'low', resScale: 0.75 },
        { preset: 'low', resScale: 0.85 },
        { preset: 'low', resScale: 1.0 },
        { preset: 'medium', resScale: 1.0 },
        { preset: 'high', resScale: 1.0 },
      ]
    : [
        { preset: 'low', resScale: 0.85 },
        { preset: 'medium', resScale: 1.0 },
        { preset: 'high', resScale: 1.0 },
      ];

  let enabled = true;
  let rungIdx = Math.max(0, rungs.findIndex((r) => r.preset === initialPreset && r.resScale === 1.0));
  let emaMs = 16.0;
  let slowTimer = 0;
  let fastTimer = 0;
  let cooldown = 2.0;

  function setPresetManual(presetKey, disableAuto = false) {
    if (disableAuto) enabled = false;
    const found = rungs.findIndex((r) => r.preset === presetKey && r.resScale === 1.0);
    rungIdx = found >= 0 ? found : Math.max(0, rungs.findIndex((r) => r.preset === presetKey));
    slowTimer = 0;
    fastTimer = 0;
    cooldown = 2.0;
    return rungs[rungIdx];
  }

  function setEnabled(next) {
    enabled = Boolean(next);
    slowTimer = 0;
    fastTimer = 0;
  }

  function sample(frameDtSec, canAdapt) {
    const ms = frameDtSec * 1000;
    // Ignore absurdly paused / hitch spikes > 200ms
    if (ms > 0 && ms < 200) {
      emaMs = lerp(emaMs, ms, 0.08);
    }
    if (!enabled || !canAdapt) {
      slowTimer = 0;
      fastTimer = 0;
      return;
    }
    if (cooldown > 0) {
      cooldown -= frameDtSec;
      slowTimer = 0;
      fastTimer = 0;
      return;
    }

    if (emaMs > 18.0) {
      slowTimer += frameDtSec;
      fastTimer = 0;
      if (slowTimer >= 3.0 && rungIdx > 0) {
        rungIdx--;
        slowTimer = 0;
        cooldown = 2.0;
        onChange?.(rungs[rungIdx], 'down', emaMs);
      }
    } else if (emaMs < 12.0) {
      fastTimer += frameDtSec;
      slowTimer = 0;
      if (fastTimer >= 10.0 && rungIdx < rungs.length - 1) {
        rungIdx++;
        fastTimer = 0;
        cooldown = 2.5;
        onChange?.(rungs[rungIdx], 'up', emaMs);
      }
    } else {
      slowTimer = Math.max(0, slowTimer - frameDtSec * 0.5);
      fastTimer = Math.max(0, fastTimer - frameDtSec * 0.5);
    }
  }

  return {
    sample,
    setEnabled,
    setPresetManual,
    isEnabled: () => enabled,
    getState: () => ({ ...rungs[rungIdx], avgFrameMs: emaMs, enabled, rungIdx }),
  };
}
