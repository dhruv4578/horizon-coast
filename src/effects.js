import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  Points,
  PointsNodeMaterial,
  Sprite,
  SpriteMaterial,
} from 'three/webgpu';
import { attribute, vec4 } from 'three/tsl';
import { clamp } from './utils.js';
import { createRadialGlowTexture } from './textures.js';

export function createEffectsSystem(scene) {
  // Drift tire smoke sprites
  const smokeTex = createRadialGlowTexture('rgba(245,232,212,0.52)', 'rgba(220,190,155,0)');
  const SMOKE_COUNT = 54;
  const smokePool = [];
  for (let i = 0; i < SMOKE_COUNT; i++) {
    const spr = new Sprite(new SpriteMaterial({
      map: smokeTex,
      transparent: true,
      depthWrite: false,
      opacity: 0,
    }));
    spr.visible = false;
    scene.add(spr);
    smokePool.push({ spr, active: false, age: 0, life: 1, vx: 0, vy: 0, vz: 0, baseScale: 1 });
  }
  let smokeCursor = 0;
  let smokeTimer = 0;

  function spawnSmoke(x, y, z, vx, vz, intensity) {
    const p = smokePool[smokeCursor];
    smokeCursor = (smokeCursor + 1) % SMOKE_COUNT;
    p.active = true;
    p.age = 0;
    p.life = 0.65 + Math.random() * 0.45;
    p.baseScale = 0.65 + intensity * 0.7;
    p.spr.position.set(x, y, z);
    p.spr.scale.setScalar(p.baseScale);
    p.spr.visible = true;
    p.vx = vx * 0.12 + (Math.random() - 0.5) * 1.4;
    p.vy = 0.65 + Math.random() * 0.9;
    p.vz = vz * 0.12 + (Math.random() - 0.5) * 1.4;
  }

  // Soft glowing guardrail impact sparks (radial map fixes square pixel sprites!)
  const SPARK_COUNT = 28;
  const sparkGeo = new BufferGeometry();
  const sparkPosArr = new Float32Array(SPARK_COUNT * 3);
  sparkGeo.setAttribute('position', new BufferAttribute(sparkPosArr, 3));
  const sparkPoints = new Points(sparkGeo, new PointsNodeMaterial({
    color: 0xffd275,
    map: createRadialGlowTexture('rgba(255,244,200,1)', 'rgba(255,140,40,0)'),
    size: 0.72,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.95,
    blending: AdditiveBlending,
    depthWrite: false,
  }));
  sparkPoints.frustumCulled = false;
  scene.add(sparkPoints);

  const sparkData = Array.from({ length: SPARK_COUNT }, () => ({
    active: false, age: 0, life: 0.3, x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0,
  }));
  let sparkCursor = 0;

  function spawnSparks(x, y, z, nx, nz, speed) {
    for (let i = 0; i < 9; i++) {
      const s = sparkData[sparkCursor];
      sparkCursor = (sparkCursor + 1) % SPARK_COUNT;
      s.active = true;
      s.age = 0;
      s.life = 0.22 + Math.random() * 0.24;
      s.x = x; s.y = y; s.z = z;
      s.vx = nx * (4 + Math.random() * 6) + (Math.random() - 0.5) * 9;
      s.vy = 2.0 + Math.random() * 5.0;
      s.vz = nz * (4 + Math.random() * 6) + (Math.random() - 0.5) * 9 + clamp(speed * 0.05, 0, 3);
    }
  }

  // Persistent Skidmark Ring Buffer (native TSL MeshBasicNodeMaterial -> WebGPU + WebGL2 safe!)
  const SKID_MAX = 320;
  const skidPositions = new Float32Array(SKID_MAX * 6 * 3);
  const skidAlphas = new Float32Array(SKID_MAX * 6);
  const skidGeo = new BufferGeometry();
  skidGeo.setAttribute('position', new BufferAttribute(skidPositions, 3));
  skidGeo.setAttribute('alpha', new BufferAttribute(skidAlphas, 1));

  const skidMat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  skidMat.colorNode = vec4(0.05, 0.05, 0.06, attribute('alpha', 'float'));

  const skidMesh = new Mesh(skidGeo, skidMat);
  skidMesh.frustumCulled = false;
  scene.add(skidMesh);
  let skidCursor = 0;

  function addSkidQuad(x0, y0, z0, x1, y1, z1, rx, rz, alpha) {
    const hw = 0.16;
    const base = skidCursor * 18;
    const ab = skidCursor * 6;
    const ax = x0 - rx * hw, az = z0 - rz * hw;
    const bx = x0 + rx * hw, bz = z0 + rz * hw;
    const cx = x1 - rx * hw, cz = z1 - rz * hw;
    const dx = x1 + rx * hw, dz = z1 + rz * hw;
    skidPositions[base + 0] = ax;  skidPositions[base + 1] = y0 + 0.025;  skidPositions[base + 2] = az;
    skidPositions[base + 3] = bx;  skidPositions[base + 4] = y0 + 0.025;  skidPositions[base + 5] = bz;
    skidPositions[base + 6] = cx;  skidPositions[base + 7] = y1 + 0.025;  skidPositions[base + 8] = cz;
    skidPositions[base + 9] = bx;  skidPositions[base + 10] = y0 + 0.025; skidPositions[base + 11] = bz;
    skidPositions[base + 12] = dx; skidPositions[base + 13] = y1 + 0.025; skidPositions[base + 14] = dz;
    skidPositions[base + 15] = cx; skidPositions[base + 16] = y1 + 0.025; skidPositions[base + 17] = cz;
    for (let k = 0; k < 6; k++) skidAlphas[ab + k] = alpha;
    skidCursor = (skidCursor + 1) % SKID_MAX;
    skidGeo.attributes.position.needsUpdate = true;
    skidGeo.attributes.alpha.needsUpdate = true;
  }

  function clearSkidmarks() {
    skidAlphas.fill(0);
    skidGeo.attributes.alpha.needsUpdate = true;
  }

  function tickSmoke(dt, rlx, rly, rlz, rrx, rrz, vx, vz, slipIntensity) {
    smokeTimer += dt;
    if (smokeTimer > 0.032) {
      smokeTimer = 0;
      spawnSmoke(rlx, rly + 0.22, rlz, vx, vz, slipIntensity);
      spawnSmoke(rrx, rly + 0.22, rrz, vx, vz, slipIntensity);
    }
  }

  function update(dt) {
    for (const p of smokePool) {
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        p.spr.visible = false;
        continue;
      }
      const t = p.age / p.life;
      p.spr.position.x += p.vx * dt;
      p.spr.position.y += p.vy * dt;
      p.spr.position.z += p.vz * dt;
      p.spr.scale.setScalar(p.baseScale * (1 + t * 3.1));
      p.spr.material.opacity = (1 - t) * (1 - t) * 0.44;
    }

    let anySpark = false;
    for (let i = 0; i < SPARK_COUNT; i++) {
      const s = sparkData[i];
      if (!s.active) {
        sparkPosArr[i * 3 + 1] = -999;
        continue;
      }
      anySpark = true;
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        sparkPosArr[i * 3 + 1] = -999;
        continue;
      }
      s.vy -= 14.5 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      sparkPosArr[i * 3] = s.x;
      sparkPosArr[i * 3 + 1] = s.y;
      sparkPosArr[i * 3 + 2] = s.z;
    }
    if (anySpark) sparkGeo.attributes.position.needsUpdate = true;
  }

  return { spawnSparks, addSkidQuad, clearSkidmarks, tickSmoke, update };
}
