import {
  BackSide,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  DodecahedronGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  MeshBasicNodeMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Vector2,
  Vector3,
} from 'three/webgpu';
import {
  cameraPosition,
  clamp as tslClamp,
  cos as tslCos,
  dot,
  exp,
  float,
  floor,
  fract,
  length,
  max as tslMax,
  mix,
  normalize,
  positionLocal,
  positionWorld,
  pow,
  reflect,
  sin as tslSin,
  smoothstep as tslSmoothstep,
  time,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import {
  GUARDRAIL_OFFSET,
  ROAD_HALF,
  ROAD_WIDTH,
  SHOULDER_OUTER,
  TRACK_SAMPLES,
  WORLD_UP,
} from './constants.js';
import { clamp, fbm, lerp, mulberry32, noise2, smoothstep, wrapAngle, yieldFrame } from './utils.js';
import {
  createAsphaltPBR,
  createBannerTexture,
  createCheckeredTexture,
  createChevronTexture,
  createCityFacadeTextures,
  createCurbPBR,
  createGravelPBR,
  createGuardrailPBR,
  createRadialGlowTexture,
  createTerrainDetailTexture,
} from './textures.js';

export function buildTrackData(mapConfig) {
  const curve = new CatmullRomCurve3(mapConfig.controlPoints, true, 'centripetal', 0.5);
  const totalLength = curve.getLength();
  const frames = [];

  for (let i = 0; i < TRACK_SAMPLES; i++) {
    const u = i / TRACK_SAMPLES;
    const p = curve.getPointAt(u);
    const t = curve.getTangentAt(u).normalize();
    const r = new Vector3().crossVectors(t, WORLD_UP).normalize();
    const up = new Vector3().crossVectors(r, t).normalize();
    frames.push({
      idx: i, u, s: u * totalLength, p, t, r, up,
      curvature: 0, curbLeft: false, curbRight: false, sharpOuter: 0,
    });
  }

  const kRaw = new Float32Array(TRACK_SAMPLES);
  for (let i = 0; i < TRACK_SAMPLES; i++) {
    const prev = frames[(i - 2 + TRACK_SAMPLES) % TRACK_SAMPLES];
    const next = frames[(i + 2) % TRACK_SAMPLES];
    const ds = (4 / TRACK_SAMPLES) * totalLength;
    kRaw[i] = -wrapAngle(Math.atan2(next.t.x, next.t.z) - Math.atan2(prev.t.x, prev.t.z)) / ds;
  }
  for (let i = 0; i < TRACK_SAMPLES; i++) {
    let sum = 0;
    for (let k = -4; k <= 4; k++) sum += kRaw[(i + k + TRACK_SAMPLES) % TRACK_SAMPLES];
    frames[i].curvature = sum / 9;
  }

  const curbThresh = 0.0052;
  const sharpThresh = 0.0115;
  for (let i = 0; i < TRACK_SAMPLES; i++) {
    const k = frames[i].curvature;
    if (Math.abs(k) > curbThresh) {
      frames[i].curbLeft = true;
      frames[i].curbRight = true;
    }
    if (Math.abs(k) > sharpThresh) frames[i].sharpOuter = k > 0 ? -1 : 1;
  }

  const coarse = [];
  for (let i = 0; i < TRACK_SAMPLES; i += 3) coarse.push(frames[i]);

  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const f of frames) {
    if (f.p.x < minX) minX = f.p.x;
    if (f.p.x > maxX) maxX = f.p.x;
    if (f.p.z < minZ) minZ = f.p.z;
    if (f.p.z > maxZ) maxZ = f.p.z;
  }

  return { curve, totalLength, frames, coarse, bounds: { minX, maxX, minZ, maxZ } };
}

export function queryTrackAt(trackData, x, z, hintIdx = -1) {
  const frames = trackData.frames;
  const N = frames.length;
  let bestI = 0;
  let bestD2 = Infinity;

  if (hintIdx >= 0) {
    const win = 28;
    for (let off = -win; off <= win; off++) {
      const i = (hintIdx + off + N) % N;
      const dx = x - frames[i].p.x;
      const dz = z - frames[i].p.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) { bestD2 = d2; bestI = i; }
    }
  }
  if (hintIdx < 0 || bestD2 > 900) {
    bestD2 = Infinity;
    for (let i = 0; i < N; i++) {
      const dx = x - frames[i].p.x;
      const dz = z - frames[i].p.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) { bestD2 = d2; bestI = i; }
    }
  }

  const f0 = frames[bestI];
  const fNext = frames[(bestI + 1) % N];
  const fPrev = frames[(bestI - 1 + N) % N];

  const segProject = (a, b) => {
    const abx = b.p.x - a.p.x, abz = b.p.z - a.p.z;
    const len2 = abx * abx + abz * abz || 1;
    const t = clamp(((x - a.p.x) * abx + (z - a.p.z) * abz) / len2, 0, 1);
    const dx = x - (a.p.x + abx * t), dz = z - (a.p.z + abz * t);
    return { t, d2: dx * dx + dz * dz, a, b };
  };

  const pNext = segProject(f0, fNext);
  const pPrev = segProject(fPrev, f0);
  const pick = pNext.d2 <= pPrev.d2 ? pNext : pPrev;
  const t = pick.t;

  const centerX = lerp(pick.a.p.x, pick.b.p.x, t);
  const centerY = lerp(pick.a.p.y, pick.b.p.y, t);
  const centerZ = lerp(pick.a.p.z, pick.b.p.z, t);

  const tx = lerp(pick.a.t.x, pick.b.t.x, t);
  const ty = lerp(pick.a.t.y, pick.b.t.y, t);
  const tz = lerp(pick.a.t.z, pick.b.t.z, t);
  const tLen = Math.hypot(tx, ty, tz) || 1;
  const tnx = tx / tLen, tny = ty / tLen, tnz = tz / tLen;
  const rx = -tnz, rz = tnx;
  const rLen = Math.hypot(rx, rz) || 1;
  const rnx = rx / rLen, rnz = rz / rLen;

  const lateral = (x - centerX) * rnx + (z - centerZ) * rnz;
  let s = pick.a.s + t * (trackData.totalLength / N);
  if (s >= trackData.totalLength) s -= trackData.totalLength;

  return {
    idx: bestI, s, u: s / trackData.totalLength,
    centerX, centerY, centerZ,
    tx: tnx, ty: tny, tz: tnz, rx: rnx, rz: rnz,
    lateral,
    curvature: lerp(pick.a.curvature, pick.b.curvature, t),
    onCurb: Math.abs(lateral) >= ROAD_HALF - 0.5 && (lateral < 0 ? pick.a.curbLeft : pick.a.curbRight),
  };
}

function closestRoadDistance(trackData, x, z) {
  const coarse = trackData.coarse;
  let bestDist2 = Infinity;
  let bestI = 0;
  for (let i = 0; i < coarse.length; i++) {
    const dx = x - coarse[i].p.x;
    const dz = z - coarse[i].p.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < bestDist2) { bestDist2 = d2; bestI = i; }
  }
  const cN = coarse.length;
  const segClosest = (a, b) => {
    const abx = b.p.x - a.p.x, abz = b.p.z - a.p.z;
    const l2 = abx * abx + abz * abz || 1;
    const t = clamp(((x - a.p.x) * abx + (z - a.p.z) * abz) / l2, 0, 1);
    const d = Math.hypot(x - (a.p.x + abx * t), z - (a.p.z + abz * t));
    return { d, py: a.p.y + (b.p.y - a.p.y) * t };
  };
  const s1 = segClosest(coarse[bestI], coarse[(bestI + 1) % cN]);
  const s2 = segClosest(coarse[(bestI - 1 + cN) % cN], coarse[bestI]);
  return s1.d < s2.d ? s1 : s2;
}

function computeTerrainHeight(trackData, mapConfig, x, z) {
  const theme = mapConfig.theme;
  let h = 0;

  if (theme === 'coast') {
    const radial = Math.hypot(x / 340, z / 270);
    const massif = Math.max(0, 1 - Math.hypot((x - 18) / 145, (z + 18) / 118));
    const ridgeNoise = fbm(x * 0.006 + 11.3, z * 0.006 + 4.7, 5);
    const detail = fbm(x * 0.022 + 3.1, z * 0.022 + 7.9, 3);
    h = -8.5 + 32 * smoothstep(1.32, 0.72, radial);
    h += Math.pow(massif, 1.55) * (66 + ridgeNoise * 42);
    h += (ridgeNoise - 0.42) * 28 * smoothstep(1.25, 0.65, radial);
    h += (detail - 0.5) * 6.5 * smoothstep(1.2, 0.85, radial);
    h += Math.pow(Math.max(0, 1 - Math.hypot((x - 240) / 160, (z + 230) / 130)), 1.7) * 58;
    h += Math.pow(Math.max(0, 1 - Math.hypot((x + 290) / 140, (z + 150) / 140)), 1.8) * 46;
    h = lerp(h, -9.0, smoothstep(173, 198, z));
    h = lerp(h, -9.0, smoothstep(282, 318, x) * smoothstep(-40, 120, z));
  } else if (theme === 'desert') {
    const n1 = fbm(x * 0.0042 + 2.1, z * 0.0042 + 9.4, 5);
    const n2 = fbm(x * 0.016 - 5.2, z * 0.016 + 1.8, 3);
    const rawMesa = n1 * 92 + (n2 - 0.5) * 14;
    // Stratified canyon mesas: smooth terrace steps
    const step = 18;
    const ti = Math.floor(rawMesa / step);
    const tf = (rawMesa - ti * step) / step;
    const terrace = (ti + smoothstep(0.28, 0.68, tf)) * step;
    const outerRim = smoothstep(320, 620, Math.hypot(x, z)) * 55;
    h = terrace * 0.85 - 12 + outerRim;
    // Central dramatic mesa spire
    const spire = Math.max(0, 1 - Math.hypot((x - 10) / 130, (z + 15) / 115));
    h += Math.pow(spire, 1.3) * 48;
  } else if (theme === 'alpine') {
    const ridge = fbm(x * 0.0045 + 7.4, z * 0.0045 - 3.2, 5);
    const peaks = Math.pow(Math.abs(Math.sin(x * 0.005 + ridge * 2.2) * Math.cos(z * 0.005 - ridge * 1.8)), 0.75);
    const detail = fbm(x * 0.02 + 1.1, z * 0.02 + 4.4, 3);
    const outerRing = smoothstep(300, 640, Math.hypot(x, z)) * 125;
    const centerPeak = Math.pow(Math.max(0, 1 - Math.hypot(x / 185, z / 160)), 1.35) * 118;
    h = 4 + ridge * 58 + peaks * 32 + (detail - 0.5) * 8 + outerRing + centerPeak;
  } else if (theme === 'city') {
    // Flat harbor plaza dropping cleanly into dark waterfront bay beyond city perimeter
    const plaza = smoothstep(355, 425, Math.max(Math.abs(x) * 0.92, Math.abs(z) * 1.15));
    const harborSouth = smoothstep(218, 245, z);
    h = lerp(2.55, -8.0, Math.max(plaza, harborSouth));
  } else {
    // Pinewood Valley: rolling misty hills & deep outer timber ridges
    const n1 = fbm(x * 0.0048 - 4.1, z * 0.0048 + 6.3, 5);
    const n2 = fbm(x * 0.018 + 8.0, z * 0.018 - 2.2, 3);
    const outer = smoothstep(290, 640, Math.hypot(x, z)) * 78;
    const centerHill = Math.pow(Math.max(0, 1 - Math.hypot((x - 10) / 170, (z + 10) / 145)), 1.6) * 52;
    h = -2 + n1 * 48 + (n2 - 0.5) * 10 + outer + centerHill;
  }

  const road = closestRoadDistance(trackData, x, z);
  const innerClear = SHOULDER_OUTER + 1.4;
  if (road.d < innerClear) return road.py - 0.58;
  const blendOut = innerClear + (theme === 'city' ? 14.0 : 28.0);
  if (road.d < blendOut) return lerp(road.py - 0.58, h, smoothstep(innerClear, blendOut, road.d));
  return h;
}

/** TSL-based Sky Shader parameterized per map (native WebGPU + WebGL2 fallback!). */
export function createMapSkyMaterial(mapConfig) {
  const mat = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false, fog: false });
  const s = mapConfig.sky;
  const sunVec = vec3(mapConfig.sunDir.x, mapConfig.sunDir.y, mapConfig.sunDir.z);

  const dir = normalize(positionLocal);
  const h = tslClamp(dir.y, -0.25, 1.0);

  const zenith = vec3(...s.zenith);
  const midSky = vec3(...s.midSky);
  const warmSky = vec3(...s.warmSky);
  const horizon = vec3(...s.horizon);
  const groundB = vec3(...s.ground);

  let col = mix(horizon, warmSky, tslSmoothstep(0.0, 0.16, tslMax(h, 0.0)));
  col = mix(col, midSky, tslSmoothstep(0.12, 0.42, tslMax(h, 0.0)));
  col = mix(col, zenith, tslSmoothstep(0.36, 0.90, tslMax(h, 0.0)));
  col = mix(col, groundB, tslSmoothstep(0.0, -0.18, h));

  const sunDot = tslMax(dot(dir, sunVec), 0.0001);
  const glowTint = mapConfig.theme === 'city' ? vec3(0.24, 0.34, 0.72)
    : mapConfig.theme === 'alpine' ? vec3(0.85, 0.90, 1.0)
    : vec3(0.92, 0.38, 0.12);
  col = col.add(glowTint.mul(pow(sunDot, 5.5)).mul(mapConfig.theme === 'city' ? 0.22 : 0.40));
  col = col.add(vec3(1.0, 0.72, 0.38).mul(pow(sunDot, 42.0)).mul(mapConfig.theme === 'city' ? 0.24 : 0.52));

  const sunDisc = tslSmoothstep(0.9984, 0.9994, sunDot);
  col = col.add(vec3(...s.sunDiscColor).mul(sunDisc));

  // Procedural cirrus clouds (pure TSL value noise)
  const hash2T = (p) => fract(tslSin(dot(p, vec2(127.1, 311.7))).mul(43758.5453123));
  const noise2T = (p) => {
    const i = floor(p);
    const f = fract(p);
    const u = f.mul(f).mul(vec2(3.0).sub(f.mul(2.0)));
    return mix(
      mix(hash2T(i), hash2T(i.add(vec2(1.0, 0.0))), u.x),
      mix(hash2T(i.add(vec2(0.0, 1.0))), hash2T(i.add(vec2(1.0, 1.0))), u.x),
      u.y
    );
  };
  const uvCloud = dir.xz.div(tslMax(dir.y, 0.001).add(0.14)).mul(1.15);
  const cs = noise2T(uvCloud.add(vec2(1.7, 3.2))).mul(0.56)
    .add(noise2T(uvCloud.mul(2.3).sub(vec2(0.8, 2.1))).mul(0.28))
    .add(noise2T(uvCloud.mul(4.6).add(vec2(3.4, -1.2))).mul(0.16));
  const clouds = tslSmoothstep(0.49, 0.78, cs)
    .mul(tslSmoothstep(0.02, 0.16, dir.y))
    .mul(tslSmoothstep(0.95, 0.35, dir.y));
  const cloudBase = mapConfig.theme === 'city' ? vec3(0.06, 0.05, 0.14) : vec3(...s.midSky).mul(0.95);
  const cloudLit = mapConfig.theme === 'city' ? vec3(0.22, 0.18, 0.38) : vec3(...s.horizon).mul(1.05);
  col = mix(col, mix(cloudBase, cloudLit, float(0.35).add(pow(sunDot, 1.5).mul(0.65))), clouds.mul(s.cloudDensity));

  mat.colorNode = vec4(col, 1.0);
  return mat;
}

function createOceanMesh(mapConfig) {
  const oceanMat = new MeshBasicNodeMaterial();
  const sunVec = vec3(mapConfig.sunDir.x, mapConfig.sunDir.y, mapConfig.sunDir.z);
  const isNight = mapConfig.theme === 'city';

  const lx = positionLocal.x;
  const ly = positionLocal.y;
  const waveZ = tslSin(lx.mul(0.045).add(time.mul(1.1)))
    .mul(tslCos(ly.negate().mul(0.038).add(time.mul(0.85)))).mul(0.30)
    .add(tslSin(lx.mul(0.095).add(ly.mul(0.072)).add(time.mul(1.65))).mul(0.14));
  oceanMat.positionNode = positionLocal.add(vec3(0.0, 0.0, waveZ));

  const wp = positionWorld;
  const px = wp.x, pz = wp.z;
  const dx = tslCos(px.mul(0.055).add(time.mul(1.1))).mul(0.08)
    .add(tslCos(px.mul(0.19).sub(pz.mul(0.14)).add(time.mul(1.9))).mul(0.055))
    .add(tslCos(px.mul(0.43).add(pz.mul(0.31)).sub(time.mul(2.3))).mul(0.03));
  const dz = tslSin(pz.mul(0.05).add(time.mul(0.9))).mul(0.08)
    .sub(tslSin(px.mul(0.14).sub(pz.mul(0.18)).add(time.mul(1.7))).mul(0.055))
    .add(tslSin(px.mul(0.32).add(pz.mul(0.47)).sub(time.mul(2.1))).mul(0.03));

  const N = normalize(vec3(dx.negate(), 1.0, dz.negate()));
  const V = normalize(cameraPosition.sub(wp));
  const H = normalize(sunVec.add(V));
  const fresnel = pow(tslMax(float(1.0).sub(tslMax(dot(N, V), 0.0)), 0.0001), 4.2);

  const deepWater = isNight ? vec3(0.01, 0.02, 0.05) : vec3(0.03, 0.11, 0.19);
  const horizonRefl = isNight ? vec3(0.14, 0.08, 0.24) : vec3(0.88, 0.56, 0.39);
  const reflDot = tslMax(dot(reflect(V.negate(), N), sunVec), 0.0001);
  const skyRefl = mix(isNight ? vec3(0.02, 0.05, 0.14) : vec3(0.26, 0.24, 0.40), horizonRefl, tslClamp(float(0.45).add(reflDot.mul(0.55)), 0.0, 1.0));
  let col = mix(deepWater, skyRefl, tslClamp(float(0.16).add(fresnel.mul(0.84)), 0.0, 1.0));

  const specCol = isNight ? vec3(0.36, 0.58, 1.0) : vec3(1.0, 0.72, 0.38);
  col = col.add(specCol.mul(pow(tslMax(dot(N, H), 0.0001), 28.0)).mul(isNight ? 0.30 : 0.40));
  col = col.add(specCol.mul(pow(tslMax(dot(N, H), 0.0001), 220.0)).mul(isNight ? 1.4 : 2.2));

  const dist = length(cameraPosition.sub(wp));
  const fogCol = new Color(mapConfig.fogColor);
  const d2 = float(mapConfig.fogDensity * mapConfig.fogDensity);
  col = mix(col, vec3(fogCol.r, fogCol.g, fogCol.b), tslClamp(float(1.0).sub(exp(d2.negate().mul(dist).mul(dist))), 0.0, 1.0));

  oceanMat.colorNode = vec4(col, 1.0);
  const mesh = new Mesh(new PlaneGeometry(3600, 3600, 36, 36), oceanMat);
  mesh.rotation.x = -Math.PI * 0.5;
  mesh.position.y = mapConfig.oceanY;
  return mesh;
}

/** Build a merged Saguaro cactus geometry for Redrock Canyon InstancedMesh. */
function createCactusGeometry() {
  const stem = new CylinderGeometry(0.28, 0.36, 5.2, 7);
  stem.translate(0, 2.6, 0);
  const armL = new CylinderGeometry(0.18, 0.22, 1.9, 6);
  armL.rotateZ(Math.PI * 0.42);
  armL.translate(-0.75, 2.9, 0);
  const upL = new CylinderGeometry(0.18, 0.19, 1.5, 6);
  upL.translate(-1.5, 3.6, 0);
  const armR = new CylinderGeometry(0.17, 0.21, 1.6, 6);
  armR.rotateZ(-Math.PI * 0.42);
  armR.translate(0.68, 3.3, 0);
  const upR = new CylinderGeometry(0.17, 0.18, 1.25, 6);
  upR.translate(1.32, 3.9, 0);

  const list = [stem, armL, upL, armR, upR].map((g) => {
    const ni = g.index ? g.toNonIndexed() : g;
    if (!ni.attributes.normal) ni.computeVertexNormals();
    if (ni.attributes.uv) ni.deleteAttribute('uv');
    return ni;
  });
  const merged = mergeGeometries(list, false);
  for (const g of list) g.dispose();
  return merged;
}

/** Async chunked map builder so switching maps animates a smooth loading bar without freezing! */
export async function buildMapAsync(mapConfig, maxAniso, onProgress = () => {}, options = {}) {
  const propDensity = clamp(options.propDensity ?? 1.0, 0.25, 1.0);
  const castPropShadows = options.castPropShadows ?? true;
  const worldGroup = new Group();
  worldGroup.name = `Map_${mapConfig.id}`;
  const trackData = buildTrackData(mapConfig);

  onProgress(0.12, 'Generating sky & atmosphere…');
  await yieldFrame();

  const skyDome = new Mesh(new SphereGeometry(1850, 32, 20), createMapSkyMaterial(mapConfig));
  worldGroup.add(skyDome);

  const sunHaloSprite = new Sprite(new SpriteMaterial({
    map: createRadialGlowTexture(
      mapConfig.theme === 'city' ? 'rgba(150,185,255,0.55)' : 'rgba(255,222,160,0.82)',
      'rgba(255,130,60,0)'
    ),
    transparent: true,
    depthWrite: false,
    fog: false,
  }));
  sunHaloSprite.scale.set(mapConfig.theme === 'city' ? 280 : 480, mapConfig.theme === 'city' ? 280 : 480, 1);
  sunHaloSprite.position.copy(mapConfig.sunDir).multiplyScalar(1550);
  worldGroup.add(sunHaloSprite);

  if (mapConfig.hasOcean) {
    worldGroup.add(createOceanMesh(mapConfig));
  }

  onProgress(0.28, 'Sculpting terrain mesh…');
  await yieldFrame();

  // Terrain vertex generation (1.5 x 1.5 km; slightly coarser grid on low/phone preset)
  const tSize = mapConfig.terrainSize;
  const tSegs = Math.round(mapConfig.terrainSegs * (propDensity < 0.6 ? 0.72 : 1.0));
  const tGeom = new PlaneGeometry(tSize, tSize, tSegs, tSegs);
  tGeom.rotateX(-Math.PI * 0.5);
  const tPos = tGeom.attributes.position;
  for (let i = 0; i < tPos.count; i++) {
    tPos.setY(i, computeTerrainHeight(trackData, mapConfig, tPos.getX(i), tPos.getZ(i)));
  }
  tGeom.computeVertexNormals();

  onProgress(0.48, 'Shading terrain biomes…');
  await yieldFrame();

  const tNorm = tGeom.attributes.normal;
  const tColors = new Float32Array(tPos.count * 3);
  const col = new Color();
  const theme = mapConfig.theme;

  // Palette per biome
  const palettes = {
    coast:  { a: '#c9ab7e', b: '#5a6b3e', c: '#9c864e', rock: '#66626a', top: '#8c7a6c' },
    desert: { a: '#d49a62', b: '#b85a32', c: '#8f3f24', rock: '#6b3320', top: '#e0a96e' },
    alpine: { a: '#6c8058', b: '#586e4c', c: '#808892', rock: '#555b66', top: '#e8eff7' },
    city:   { a: '#252936', b: '#1e222e', c: '#2d3240', rock: '#1c202a', top: '#2b303e' },
    forest: { a: '#3d5232', b: '#4c6638', c: '#6e733a', rock: '#535852', top: '#5a6646' },
  }[theme];
  const cA = new Color(palettes.a), cB = new Color(palettes.b), cC = new Color(palettes.c);
  const cRock = new Color(palettes.rock), cTop = new Color(palettes.top);

  for (let i = 0; i < tPos.count; i++) {
    const x = tPos.getX(i), y = tPos.getY(i), z = tPos.getZ(i), ny = tNorm.getY(i);
    const nVal = noise2(x * 0.03 + 9, z * 0.03 - 5);
    if (theme === 'desert') {
      const band = Math.sin(y * 0.34 + nVal * 1.4) * 0.5 + 0.5;
      col.copy(cB).lerp(cC, band).lerp(cA, smoothstep(0.75, 0.96, ny) * 0.35);
      if (ny < 0.72) col.lerp(cRock, 0.5);
    } else if (theme === 'alpine') {
      if (y > 46 && ny > 0.62) col.copy(cTop).multiplyScalar(0.92 + nVal * 0.10);
      else if (ny < 0.74) col.copy(cRock).lerp(cTop, smoothstep(42, 72, y) * 0.45);
      else col.copy(cB).lerp(cC, smoothstep(22, 48, y)).lerp(cTop, smoothstep(38, 60, y) * 0.65);
    } else if (theme === 'city') {
      col.copy(nVal > 0.5 ? cA : cB).multiplyScalar(0.85 + nVal * 0.25);
    } else if (theme === 'forest') {
      col.copy(ny < 0.76 ? cRock : cA).lerp(cB, nVal * 0.7).lerp(cC, smoothstep(24, 60, y) * 0.55);
    } else {
      if (y < 2.6) col.copy(cA).multiplyScalar(0.88 + nVal * 0.22);
      else if (ny < 0.76) col.copy(cRock).lerp(cTop, smoothstep(0.45, 0.76, ny) * 0.45).multiplyScalar(0.82 + nVal * 0.28);
      else {
        col.copy(cB).lerp(cC, clamp(nVal * 0.85 + smoothstep(18, 52, y) * 0.45, 0, 1));
        if (y > 52) col.lerp(cTop, smoothstep(52, 85, y) * 0.68);
        if (y < 6.0) col.lerp(cA, 1 - smoothstep(2.6, 6.0, y));
      }
    }
    tColors[i * 3] = col.r; tColors[i * 3 + 1] = col.g; tColors[i * 3 + 2] = col.b;
  }
  tGeom.setAttribute('color', new BufferAttribute(tColors, 3));
  const terrainMesh = new Mesh(tGeom, new MeshStandardMaterial({
    vertexColors: true,
    map: createTerrainDetailTexture(),
    roughness: 0.92,
    metalness: theme === 'city' ? 0.08 : 0.02,
  }));
  terrainMesh.receiveShadow = true;
  worldGroup.add(terrainMesh);

  onProgress(0.66, 'Paving road, curbs & guardrails…');
  await yieldFrame();

  // Road, gravel shoulders/embankment, curbs & W-beam guardrails
  const frames = trackData.frames;
  const N = frames.length;
  const segLen = trackData.totalLength / N;

  const roadPos = [], roadNorm = [], roadUv = [], roadIdx = [];
  const vergePos = [], vergeUv = [], vergeIdx = [];
  const curbPos = [], curbUv = [], curbIdx = [];
  const railPos = [], railNorm = [], railUv = [], railIdx = [];

  const pushQuad = (verts, uvs, indices, a, b, c, d, u0, u1, v0, v1) => {
    const base = verts.length / 3;
    verts.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z);
    if (uvs) uvs.push(u0, v0, u1, v0, u0, v1, u1, v1);
    indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  };
  const vA = new Vector3(), vB = new Vector3(), vC = new Vector3(), vD = new Vector3();

  for (let i = 0; i <= N; i++) {
    const f = frames[i % N];
    const vCoord = (i * segLen) / 16.0;
    roadPos.push(f.p.x - f.r.x * ROAD_HALF, f.p.y, f.p.z - f.r.z * ROAD_HALF,
                 f.p.x + f.r.x * ROAD_HALF, f.p.y, f.p.z + f.r.z * ROAD_HALF);
    roadNorm.push(f.up.x, f.up.y, f.up.z, f.up.x, f.up.y, f.up.z);
    roadUv.push(0, vCoord, 1, vCoord);

    if (i < N) {
      const b = i * 2;
      roadIdx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
      const fNext = frames[(i + 1) % N];
      const v0 = (i * segLen) / 8.0, v1 = ((i + 1) * segLen) / 8.0;

      for (const side of [-1, 1]) {
        const inner = side * ROAD_HALF, outer = side * SHOULDER_OUTER, skirt = side * (SHOULDER_OUTER + 12.0);
        vA.set(f.p.x + f.r.x * inner, f.p.y - 0.015, f.p.z + f.r.z * inner);
        vB.set(f.p.x + f.r.x * outer, f.p.y - 0.09, f.p.z + f.r.z * outer);
        vC.set(fNext.p.x + fNext.r.x * inner, fNext.p.y - 0.015, fNext.p.z + fNext.r.z * inner);
        vD.set(fNext.p.x + fNext.r.x * outer, fNext.p.y - 0.09, fNext.p.z + fNext.r.z * outer);
        if (side === -1) pushQuad(vergePos, vergeUv, vergeIdx, vB, vA, vD, vC, 0, 1, v0, v1);
        else pushQuad(vergePos, vergeUv, vergeIdx, vA, vB, vC, vD, 0, 1, v0, v1);

        vA.set(f.p.x + f.r.x * outer, f.p.y - 0.09, f.p.z + f.r.z * outer);
        vB.set(f.p.x + f.r.x * skirt, f.p.y - 16.0, f.p.z + f.r.z * skirt);
        vC.set(fNext.p.x + fNext.r.x * outer, fNext.p.y - 0.09, fNext.p.z + fNext.r.z * outer);
        vD.set(fNext.p.x + fNext.r.x * skirt, fNext.p.y - 16.0, fNext.p.z + fNext.r.z * skirt);
        if (side === -1) pushQuad(vergePos, vergeUv, vergeIdx, vB, vA, vD, vC, 0, 3, v0, v1);
        else pushQuad(vergePos, vergeUv, vergeIdx, vA, vB, vC, vD, 0, 3, v0, v1);

        if (side === -1 ? f.curbLeft : f.curbRight) {
          const cIn = side * (ROAD_HALF - 0.42), cMid = side * (ROAD_HALF + 0.14), cOut = side * (ROAD_HALF + 0.62);
          const cv0 = (i * segLen) / 3.4, cv1 = ((i + 1) * segLen) / 3.4;
          vA.set(f.p.x + f.r.x * cIn, f.p.y + 0.01, f.p.z + f.r.z * cIn);
          vB.set(f.p.x + f.r.x * cMid, f.p.y + 0.085, f.p.z + f.r.z * cMid);
          vC.set(fNext.p.x + fNext.r.x * cIn, fNext.p.y + 0.01, fNext.p.z + fNext.r.z * cIn);
          vD.set(fNext.p.x + fNext.r.x * cMid, fNext.p.y + 0.085, fNext.p.z + fNext.r.z * cMid);
          if (side === -1) pushQuad(curbPos, curbUv, curbIdx, vB, vA, vD, vC, 0, 0.5, cv0, cv1);
          else pushQuad(curbPos, curbUv, curbIdx, vA, vB, vC, vD, 0, 0.5, cv0, cv1);

          vA.set(f.p.x + f.r.x * cMid, f.p.y + 0.085, f.p.z + f.r.z * cMid);
          vB.set(f.p.x + f.r.x * cOut, f.p.y - 0.01, f.p.z + f.r.z * cOut);
          vC.set(fNext.p.x + fNext.r.x * cMid, fNext.p.y + 0.085, fNext.p.z + fNext.r.z * cMid);
          vD.set(fNext.p.x + fNext.r.x * cOut, fNext.p.y - 0.01, fNext.p.z + fNext.r.z * cOut);
          if (side === -1) pushQuad(curbPos, curbUv, curbIdx, vB, vA, vD, vC, 0.5, 1, cv0, cv1);
          else pushQuad(curbPos, curbUv, curbIdx, vA, vB, vC, vD, 0.5, 1, cv0, cv1);
        }

        const gOff = side * GUARDRAIL_OFFSET, gBack = side * (GUARDRAIL_OFFSET + 0.18);
        const nInX = -f.r.x * side, nInZ = -f.r.z * side;
        const nInNextX = -fNext.r.x * side, nInNextZ = -fNext.r.z * side;
        const ru0 = (i * segLen) / 4.0, ru1 = ((i + 1) * segLen) / 4.0;
        const addFace = (x0,y0,z0,x1,y1,z1,x2,y2,z2,x3,y3,z3,nx,ny,nz,nx2,nz2) => {
          const base = railPos.length / 3;
          railPos.push(x0,y0,z0,x1,y1,z1,x2,y2,z2,x3,y3,z3);
          railNorm.push(nx,ny,nz,nx,ny,nz,nx2,ny,nz2,nx2,ny,nz2);
          railUv.push(ru0,0,ru0,1,ru1,0,ru1,1);
          railIdx.push(base,base+1,base+2,base+1,base+3,base+2);
        };
        const botY = 0.42, topY = 0.86;
        const p0x = f.p.x + f.r.x * gOff, p0z = f.p.z + f.r.z * gOff;
        const p1x = fNext.p.x + fNext.r.x * gOff, p1z = fNext.p.z + fNext.r.z * gOff;
        const b0x = f.p.x + f.r.x * gBack, b0z = f.p.z + f.r.z * gBack;
        const b1x = fNext.p.x + fNext.r.x * gBack, b1z = fNext.p.z + fNext.r.z * gBack;
        if (side === 1) {
          addFace(p0x,f.p.y+topY,p0z,p0x,f.p.y+botY,p0z,p1x,fNext.p.y+topY,p1z,p1x,fNext.p.y+botY,p1z,nInX,0,nInZ,nInNextX,nInNextZ);
          addFace(p0x,f.p.y+topY,p0z,b0x,f.p.y+topY,b0z,p1x,fNext.p.y+topY,p1z,b1x,fNext.p.y+topY,b1z,0,1,0,0,0);
          addFace(b0x,f.p.y+botY,b0z,b0x,f.p.y+topY,b0z,b1x,fNext.p.y+botY,b1z,b1x,fNext.p.y+topY,b1z,-nInX,0,-nInZ,-nInNextX,-nInNextZ);
        } else {
          addFace(p0x,f.p.y+botY,p0z,p0x,f.p.y+topY,p0z,p1x,fNext.p.y+botY,p1z,p1x,fNext.p.y+topY,p1z,nInX,0,nInZ,nInNextX,nInNextZ);
          addFace(b0x,f.p.y+topY,b0z,p0x,f.p.y+topY,p0z,b1x,fNext.p.y+topY,b1z,p1x,fNext.p.y+topY,p1z,0,1,0,0,0);
          addFace(b0x,f.p.y+topY,b0z,b0x,f.p.y+botY,b0z,b1x,fNext.p.y+topY,b1z,b1x,fNext.p.y+botY,b1z,-nInX,0,-nInZ,-nInNextX,-nInNextZ);
        }
      }
    }
  }

  const asphaltPBR = createAsphaltPBR(maxAniso, mapConfig.road);
  const roadGeom = new BufferGeometry();
  roadGeom.setAttribute('position', new Float32BufferAttribute(roadPos, 3));
  roadGeom.setAttribute('normal', new Float32BufferAttribute(roadNorm, 3));
  roadGeom.setAttribute('uv', new Float32BufferAttribute(roadUv, 2));
  roadGeom.setIndex(roadIdx);
  const roadMesh = new Mesh(roadGeom, new MeshPhysicalMaterial({
    map: asphaltPBR.map,
    roughnessMap: asphaltPBR.roughnessMap,
    normalMap: asphaltPBR.normalMap,
    normalScale: new Vector2(0.28, 0.28),
    roughness: theme === 'city' ? 0.65 : 0.92,
    metalness: theme === 'city' ? 0.14 : 0.04,
    clearcoat: mapConfig.road.clearcoat,
    clearcoatRoughness: mapConfig.road.clearcoatRoughness,
  }));
  roadMesh.receiveShadow = true;
  worldGroup.add(roadMesh);

  const gravelPBR = createGravelPBR(maxAniso, mapConfig.road);
  const vergeGeom = new BufferGeometry();
  vergeGeom.setAttribute('position', new Float32BufferAttribute(vergePos, 3));
  vergeGeom.setAttribute('uv', new Float32BufferAttribute(vergeUv, 2));
  vergeGeom.setIndex(vergeIdx);
  vergeGeom.computeVertexNormals();
  const vergeMesh = new Mesh(vergeGeom, new MeshPhysicalMaterial({
    map: gravelPBR.map, normalMap: gravelPBR.normalMap, normalScale: new Vector2(0.32, 0.32), roughness: 0.95, metalness: 0.0,
  }));
  vergeMesh.receiveShadow = true;
  worldGroup.add(vergeMesh);

  const curbPBR = createCurbPBR(maxAniso, mapConfig.road);
  const curbGeom = new BufferGeometry();
  curbGeom.setAttribute('position', new Float32BufferAttribute(curbPos, 3));
  curbGeom.setAttribute('uv', new Float32BufferAttribute(curbUv, 2));
  curbGeom.setIndex(curbIdx);
  curbGeom.computeVertexNormals();
  const curbMesh = new Mesh(curbGeom, new MeshPhysicalMaterial({
    map: curbPBR.map, normalMap: curbPBR.normalMap, normalScale: new Vector2(1.0, 1.0),
    roughness: 0.62, metalness: 0.04, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  }));
  curbMesh.receiveShadow = true;
  worldGroup.add(curbMesh);

  const railPBR = createGuardrailPBR(maxAniso);
  const railGeom = new BufferGeometry();
  railGeom.setAttribute('position', new Float32BufferAttribute(railPos, 3));
  railGeom.setAttribute('normal', new Float32BufferAttribute(railNorm, 3));
  railGeom.setAttribute('uv', new Float32BufferAttribute(railUv, 2));
  railGeom.setIndex(railIdx);
  const railMesh = new Mesh(railGeom, new MeshPhysicalMaterial({
    color: theme === 'forest' ? 0x6e6052 : theme === 'city' ? 0x5c6b7c : 0xc8ccd2,
    metalness: theme === 'forest' ? 0.25 : 0.88,
    roughness: theme === 'forest' ? 0.85 : 0.92,
    roughnessMap: railPBR.roughnessMap,
    normalMap: railPBR.normalMap,
    normalScale: new Vector2(1.0, 1.0),
    clearcoat: theme === 'forest' ? 0.0 : 0.18,
    clearcoatRoughness: 0.32,
  }));
  railMesh.castShadow = true;
  railMesh.receiveShadow = true;
  worldGroup.add(railMesh);

  const dummy = new Object3D();
  const postStep = 3;
  const postCount = Math.floor(N / postStep) * 2;
  const postMat = new MeshPhysicalMaterial({ color: theme === 'forest' ? 0x4d3b2d : 0x5c626b, metalness: theme === 'forest' ? 0.1 : 0.78, roughness: 0.48 });
  const postMesh = new InstancedMesh(new BoxGeometry(0.14, 0.96, 0.14), postMat, postCount);
  postMesh.castShadow = castPropShadows;
  let pi = 0;
  for (let i = 0; i < N; i += postStep) {
    const f = frames[i];
    for (const side of [-1, 1]) {
      if (pi >= postCount) break;
      dummy.position.set(f.p.x + f.r.x * side * (GUARDRAIL_OFFSET + 0.16), f.p.y + 0.36, f.p.z + f.r.z * side * (GUARDRAIL_OFFSET + 0.16));
      dummy.rotation.set(0, Math.atan2(f.t.x, f.t.z), 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      postMesh.setMatrixAt(pi++, dummy.matrix);
    }
  }
  postMesh.count = pi;
  postMesh.instanceMatrix.needsUpdate = true;
  worldGroup.add(postMesh);

  // Guardrail reflector studs (city uses bright cyan/magenta neon!)
  const refFrames = [];
  for (let i = 0; i < N; i += 3) if (frames[i].sharpOuter !== 0 || theme === 'city') refFrames.push(frames[i]);
  if (refFrames.length > 0) {
    const refColor = theme === 'city' ? new Color(0.25, 2.4, 2.2) : new Color(1.8, 1.05, 0.25);
    const refMesh = new InstancedMesh(new BoxGeometry(0.08, 0.16, theme === 'city' ? 0.65 : 0.32), new MeshBasicMaterial({ color: refColor }), refFrames.length);
    for (let i = 0; i < refFrames.length; i++) {
      const f = refFrames[i];
      const side = f.sharpOuter || (i % 2 === 0 ? 1 : -1);
      dummy.position.set(f.p.x + f.r.x * side * (GUARDRAIL_OFFSET - 0.04), f.p.y + 0.65, f.p.z + f.r.z * side * (GUARDRAIL_OFFSET - 0.04));
      dummy.rotation.set(0, Math.atan2(f.t.x, f.t.z), 0);
      dummy.updateMatrix();
      refMesh.setMatrixAt(i, dummy.matrix);
    }
    refMesh.instanceMatrix.needsUpdate = true;
    worldGroup.add(refMesh);
  }

  // Corner chevron marker signs
  const chevIndices = [];
  for (let i = 0; i < N; i += 9) if (frames[i].sharpOuter !== 0) chevIndices.push(i);
  if (chevIndices.length > 0) {
    const chevArrow = theme === 'city' ? '#ff44aa' : '#ffbf47';
    const signMesh = new InstancedMesh(new PlaneGeometry(1.5, 1.5), new MeshStandardMaterial({ map: createChevronTexture(maxAniso, chevArrow), emissive: theme === 'city' ? 0x661144 : 0x3a2400, roughness: 0.45, side: DoubleSide }), chevIndices.length);
    const poleMesh = new InstancedMesh(new CylinderGeometry(0.05, 0.05, 2.0, 6), postMat, chevIndices.length);
    for (let k = 0; k < chevIndices.length; k++) {
      const f = frames[chevIndices[k]];
      const side = f.sharpOuter;
      const sx = f.p.x + f.r.x * side * (GUARDRAIL_OFFSET + 0.75), sz = f.p.z + f.r.z * side * (GUARDRAIL_OFFSET + 0.75);
      dummy.position.set(sx, f.p.y + 1.0, sz); dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
      poleMesh.setMatrixAt(k, dummy.matrix);
      dummy.position.set(sx, f.p.y + 2.05, sz); dummy.rotation.set(0, Math.atan2(-f.t.x, -f.t.z), 0); dummy.scale.set(f.curvature > 0 ? 1 : -1, 1, 1); dummy.updateMatrix();
      signMesh.setMatrixAt(k, dummy.matrix);
    }
    signMesh.instanceMatrix.needsUpdate = true; poleMesh.instanceMatrix.needsUpdate = true;
    worldGroup.add(poleMesh, signMesh);
  }

  // Start / Finish Checkered Line & Gantry
  const f0 = frames[0];
  const startYaw = Math.atan2(f0.t.x, f0.t.z);
  const checkerGeo = new PlaneGeometry(ROAD_WIDTH - 0.6, 3.8);
  checkerGeo.rotateX(-Math.PI * 0.5);
  const checkerMesh = new Mesh(checkerGeo, new MeshPhysicalMaterial({
    map: createCheckeredTexture(maxAniso), roughness: 0.6, metalness: 0.02, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  }));
  checkerMesh.position.set(f0.p.x, f0.p.y + 0.02, f0.p.z); checkerMesh.rotation.y = startYaw; checkerMesh.receiveShadow = true;
  worldGroup.add(checkerMesh);

  const gantry = new Group();
  gantry.position.copy(f0.p); gantry.rotation.y = startYaw;
  const gSteel = new MeshPhysicalMaterial({ color: 0x22262e, metalness: 0.82, roughness: 0.32 });
  const legL = new Mesh(new BoxGeometry(0.95, 8.8, 1.1), gSteel); legL.position.set(-(ROAD_HALF + 2.2), 4.4, 0); legL.castShadow = true;
  const legR = legL.clone(); legR.position.x = ROAD_HALF + 2.2;
  const beam = new Mesh(new BoxGeometry(ROAD_WIDTH + 5.6, 2.35, 1.25), gSteel); beam.position.set(0, 7.65, 0); beam.castShadow = true;
  const bannerTex = createBannerTexture(maxAniso, mapConfig.name, mapConfig.accent);
  const bMat = new MeshStandardMaterial({ map: bannerTex, emissive: new Color(mapConfig.accent), emissiveMap: bannerTex, emissiveIntensity: theme === 'city' ? 0.95 : 0.35, roughness: 0.4 });
  const bFront = new Mesh(new PlaneGeometry(ROAD_WIDTH + 2.8, 2.1), bMat); bFront.position.set(0, 7.65, -0.65); bFront.rotation.y = Math.PI;
  const bBack = bFront.clone(); bBack.position.z = 0.65; bBack.rotation.y = 0;
  const gLightMat = new MeshBasicMaterial({ color: theme === 'city' ? new Color(0.4, 2.6, 2.4) : new Color(0.55, 2.1, 1.1) });
  for (const lx of [-3.6, -1.2, 1.2, 3.6]) {
    const bulb = new Mesh(new BoxGeometry(0.95, 0.32, 0.14), gLightMat); bulb.position.set(lx, 6.32, -0.62);
    const bulb2 = bulb.clone(); bulb2.position.z = 0.62;
    gantry.add(bulb, bulb2);
  }
  gantry.add(legL, legR, beam, bFront, bBack);
  worldGroup.add(gantry);

  // Streetlights (Coast & Neon Harbor)
  if (mapConfig.streetlights) {
    const step = theme === 'city' ? 12 : 18;
    const lightIndices = [];
    for (let i = 0; i < N; i += step) if (i >= 16 && i <= N - 16) lightIndices.push(i);
    const poleMat = new MeshPhysicalMaterial({ color: 0x2c3038, metalness: 0.78, roughness: 0.40 });
    const poles = new InstancedMesh(new CylinderGeometry(0.08, 0.14, 7.8, 7), poleMat, lightIndices.length);
    const arms = new InstancedMesh(new BoxGeometry(2.3, 0.14, 0.16), poleMat, lightIndices.length);
    const bulbCol = theme === 'city' ? new Color(1.4, 2.8, 3.2) : new Color(2.4, 1.65, 0.85);
    const bulbs = new InstancedMesh(new BoxGeometry(0.95, 0.15, 0.36), new MeshBasicMaterial({ color: bulbCol }), lightIndices.length);
    poles.castShadow = castPropShadows;
    for (let k = 0; k < lightIndices.length; k++) {
      const f = frames[lightIndices[k]];
      const side = k % 2 === 0 ? 1 : -1;
      const px = f.p.x + f.r.x * side * (GUARDRAIL_OFFSET + 1.1), pz = f.p.z + f.r.z * side * (GUARDRAIL_OFFSET + 1.1);
      dummy.position.set(px, f.p.y + 3.9, pz); dummy.rotation.set(0, Math.atan2(f.t.x, f.t.z), 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
      poles.setMatrixAt(k, dummy.matrix);
      dummy.position.set(px - f.r.x * side * 1.15, f.p.y + 7.75, pz - f.r.z * side * 1.15); dummy.updateMatrix();
      arms.setMatrixAt(k, dummy.matrix);
      dummy.position.set(px - f.r.x * side * 1.9, f.p.y + 7.62, pz - f.r.z * side * 1.9); dummy.updateMatrix();
      bulbs.setMatrixAt(k, dummy.matrix);
    }
    poles.instanceMatrix.needsUpdate = true; arms.instanceMatrix.needsUpdate = true; bulbs.instanceMatrix.needsUpdate = true;
    worldGroup.add(poles, arms, bulbs);
  }

  onProgress(0.86, `Scattering ${mapConfig.name} scenery…`);
  await yieldFrame();

  // Instanced themed props (trees / cacti / snow firs / city skyscrapers / boulders)
  const rand = mulberry32(2026 + mapConfig.name.length * 97);
  const colorTmp = new Color();

  if (theme === 'city') {
    const facade = createCityFacadeTextures(maxAniso);
    const bMat = new MeshPhysicalMaterial({
      map: facade.map, emissive: 0xffffff, emissiveMap: facade.emissiveMap, emissiveIntensity: 1.55,
      roughness: 0.35, metalness: 0.45,
    });
    const placements = [];
    const targetProps = Math.round(mapConfig.propCount * propDensity);
    let att = 0;
    while (placements.length < targetProps && att < 6000) {
      att++;
      const x = (rand() - 0.5) * 920;
      const z = (rand() - 0.5) * 760;
      if (z > 210) continue; // open waterfront bay on south side
      const rd = closestRoadDistance(trackData, x, z);
      if (rd.d < 24.0) continue;
      placements.push({ x, y: rd.py > 0 ? 2.4 : 2.4, z, w: 12 + rand() * 20, h: 24 + rand() * 88, d: 12 + rand() * 20, tint: rand() });
    }
    if (placements.length > 0) {
      const towers = new InstancedMesh(new BoxGeometry(1, 1, 1), bMat, placements.length);
      for (let i = 0; i < placements.length; i++) {
        const p = placements[i];
        dummy.position.set(p.x, p.y + p.h * 0.5, p.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(p.w, p.h, p.d);
        dummy.updateMatrix();
        towers.setMatrixAt(i, dummy.matrix);
        colorTmp.setHSL(0.58 + p.tint * 0.14, 0.22, 0.65 + p.tint * 0.25);
        towers.setColorAt(i, colorTmp);
      }
      towers.instanceMatrix.needsUpdate = true;
      towers.instanceColor.needsUpdate = true;
      worldGroup.add(towers);
    }
  } else {
    const props = [];
    const targetProps = Math.round(mapConfig.propCount * propDensity);
    let att = 0;
    const spreadX = theme === 'coast' ? 780 : 1080;
    const spreadZ = theme === 'coast' ? 620 : 1040;
    while (props.length < targetProps && att < 8500) {
      att++;
      const x = (rand() - 0.5) * spreadX;
      const z = (rand() - 0.5) * spreadZ;
      const h = computeTerrainHeight(trackData, mapConfig, x, z);
      if (theme === 'coast' && (h < 3.4 || h > 58)) continue;
      if (theme === 'alpine' && h > 56) continue;
      if (theme === 'desert' && h > 44) continue;
      const rd = closestRoadDistance(trackData, x, z);
      if (rd.d < 16.0) continue;
      const hx = computeTerrainHeight(trackData, mapConfig, x + 2, z);
      const hz = computeTerrainHeight(trackData, mapConfig, x, z + 2);
      if (Math.hypot(hx - h, hz - h) / 2 > (theme === 'desert' ? 0.55 : 0.72)) continue;
      if (theme === 'coast' && Math.abs(z - 165) < 42 && x > -25 && x < 75) continue;
      props.push({ x, y: h - 0.35, z, scale: 0.75 + rand() * 0.95, variant: rand() < 0.45, rot: rand() * Math.PI * 2, tint: rand() });
    }

    if (theme === 'desert' && props.length > 0) {
      const cacti = new InstancedMesh(
        createCactusGeometry(),
        new MeshStandardMaterial({ color: 0xffffff, roughness: 0.88 }),
        props.length
      );
      cacti.castShadow = castPropShadows;
      for (let i = 0; i < props.length; i++) {
        const t = props[i];
        dummy.position.set(t.x, t.y, t.z);
        dummy.rotation.set(0, t.rot, 0);
        dummy.scale.setScalar(t.scale * 1.15);
        dummy.updateMatrix();
        cacti.setMatrixAt(i, dummy.matrix);
        colorTmp.setHex(0x3f6b3c).lerp(new Color(0x5c7d42), t.tint * 0.6);
        cacti.setColorAt(i, colorTmp);
      }
      cacti.instanceMatrix.needsUpdate = true;
      cacti.instanceColor.needsUpdate = true;
      worldGroup.add(cacti);
    } else {
      const pines = props.filter((t) => !t.variant);
      const talls = props.filter((t) => t.variant);
      const trunkMat = new MeshStandardMaterial({ color: 0x4d3828, roughness: 0.95 });
      const leafMat = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.86 });

      if (pines.length > 0) {
        const pT = new InstancedMesh(new CylinderGeometry(0.22, 0.36, 4.6, 6), trunkMat, pines.length);
        const p1 = new InstancedMesh(new CylinderGeometry(0, 2.6, 5.8, 7), leafMat, pines.length);
        const p2 = new InstancedMesh(new CylinderGeometry(0, 1.9, 4.4, 7), leafMat, pines.length);
        p1.castShadow = castPropShadows; p2.castShadow = castPropShadows;
        for (let i = 0; i < pines.length; i++) {
          const t = pines[i];
          dummy.position.set(t.x, t.y + 2.3 * t.scale, t.z); dummy.rotation.set(0, t.rot, 0); dummy.scale.setScalar(t.scale); dummy.updateMatrix(); pT.setMatrixAt(i, dummy.matrix);
          dummy.position.set(t.x, t.y + 5.6 * t.scale, t.z); dummy.updateMatrix(); p1.setMatrixAt(i, dummy.matrix);
          dummy.position.set(t.x, t.y + 8.1 * t.scale, t.z); dummy.updateMatrix(); p2.setMatrixAt(i, dummy.matrix);

          if (theme === 'alpine') {
            colorTmp.setHex(0x284539).lerp(new Color(0x3b594b), t.tint * 0.5); p1.setColorAt(i, colorTmp);
            colorTmp.setHex(0xdfe8f0).lerp(new Color(0x526e62), 0.35); p2.setColorAt(i, colorTmp);
          } else if (theme === 'forest') {
            colorTmp.setHex(0x24422a).lerp(new Color(0x9e7d32), t.tint > 0.78 ? 0.72 : 0.12); p1.setColorAt(i, colorTmp);
            colorTmp.multiplyScalar(1.14); p2.setColorAt(i, colorTmp);
          } else {
            colorTmp.setHex(0x365432).lerp(new Color(0x5d6e35), t.tint * 0.65); p1.setColorAt(i, colorTmp);
            colorTmp.multiplyScalar(1.12); p2.setColorAt(i, colorTmp);
          }
        }
        pT.instanceMatrix.needsUpdate = true; p1.instanceMatrix.needsUpdate = true; p2.instanceMatrix.needsUpdate = true;
        p1.instanceColor.needsUpdate = true; p2.instanceColor.needsUpdate = true;
        worldGroup.add(pT, p1, p2);
      }

      if (talls.length > 0) {
        const cT = new InstancedMesh(new CylinderGeometry(0.16, 0.24, 2.2, 6), trunkMat, talls.length);
        const cL = new InstancedMesh(new CylinderGeometry(0, theme === 'alpine' ? 1.5 : 1.12, 9.8, 7), leafMat, talls.length);
        cL.castShadow = castPropShadows;
        for (let i = 0; i < talls.length; i++) {
          const t = talls[i];
          dummy.position.set(t.x, t.y + 1.1 * t.scale, t.z); dummy.rotation.set(0, t.rot, 0); dummy.scale.setScalar(t.scale); dummy.updateMatrix(); cT.setMatrixAt(i, dummy.matrix);
          dummy.position.set(t.x, t.y + 6.4 * t.scale, t.z); dummy.scale.set(t.scale * 0.92, t.scale * (0.95 + t.tint * 0.35), t.scale * 0.92); dummy.updateMatrix(); cL.setMatrixAt(i, dummy.matrix);
          colorTmp.setHex(theme === 'alpine' ? 0x26443d : 0x2d482d).lerp(new Color(theme === 'forest' ? 0xb58936 : 0x4c5d33), t.tint * 0.65);
          cL.setColorAt(i, colorTmp);
        }
        cT.instanceMatrix.needsUpdate = true; cL.instanceMatrix.needsUpdate = true; cL.instanceColor.needsUpdate = true;
        worldGroup.add(cT, cL);
      }
    }
  }

  // Boulders
  const targetRocks = Math.round(mapConfig.rockCount * propDensity);
  if (targetRocks > 0) {
    const rocks = [];
    let att = 0;
    while (rocks.length < targetRocks && att < 3500) {
      att++;
      const x = (rand() - 0.5) * 1020;
      const z = (rand() - 0.5) * 960;
      const h = computeTerrainHeight(trackData, mapConfig, x, z);
      if (theme === 'coast' && (h < -1.0 || h > 42)) continue;
      const rd = closestRoadDistance(trackData, x, z);
      if (rd.d < 16.5) continue;
      const hx = computeTerrainHeight(trackData, mapConfig, x + 2, z);
      const hz = computeTerrainHeight(trackData, mapConfig, x, z + 2);
      if (Math.hypot(hx - h, hz - h) / 2 > 0.52) continue;
      const sy = (theme === 'desert' ? 2.2 : 1.0) + rand() * (theme === 'desert' ? 4.5 : 2.4);
      rocks.push({ x, y: h - sy * 0.55, z, sx: 2.0 + rand() * 4.8, sy, sz: 2.0 + rand() * 4.4, rot: rand() * Math.PI * 2, shade: 0.62 + rand() * 0.28 });
    }
    if (rocks.length > 0) {
      const rockInst = new InstancedMesh(new DodecahedronGeometry(1.0, 0), new MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0.04, flatShading: true }), rocks.length);
      const baseHex = theme === 'desert' ? 0xa85232 : theme === 'alpine' ? 0x6c7580 : 0x5c5550;
      const rBase = new Color(baseHex);
      for (let i = 0; i < rocks.length; i++) {
        const r = rocks[i];
        dummy.position.set(r.x, r.y, r.z); dummy.rotation.set(r.rot * 0.25, r.rot, r.rot * 0.15); dummy.scale.set(r.sx, r.sy, r.sz); dummy.updateMatrix();
        rockInst.setMatrixAt(i, dummy.matrix);
        colorTmp.copy(rBase).multiplyScalar(r.shade);
        rockInst.setColorAt(i, colorTmp);
      }
      rockInst.instanceMatrix.needsUpdate = true; rockInst.instanceColor.needsUpdate = true;
      worldGroup.add(rockInst);
    }
  }

  onProgress(1.0, 'Ready');
  await yieldFrame();
  return { worldGroup, trackData, skyDome, sunHaloSprite };
}
