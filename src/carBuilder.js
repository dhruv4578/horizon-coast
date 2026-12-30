// Reusable Procedural 3D Car Builder (100% Three.js geometry — zero external GLB/GLTF files).
// Supports 4 distinct body styles via createCar(options):
//   'sedan'  — balanced 4-door sports sedan (~4.54m x 1.84m x 1.38m)
//   'coupe'  — low wide mid-engine sports coupe (~4.46m x 1.98m x 1.21m)
//   'hatch'  — tall compact rally hot hatchback (~4.08m x 1.82m x 1.48m)
//   'muscle' — long-hood short-deck GT muscle car (~4.82m x 1.94m x 1.34m)
// Local axes: -Z = forward, +X = right, +Y = up, y = 0 = road contact plane.

import {
  BoxGeometry,
  CanvasTexture,
  CircleGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  PlaneGeometry,
  Shape,
  SpotLight,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Vector2,
} from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createRadialGlowTexture } from './textures.js';

function prepForMerge(geo) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  if (!g.attributes.normal) g.computeVertexNormals();
  if (g.attributes.uv) g.deleteAttribute('uv');
  return g;
}

function mergeParts(list) {
  const prepped = list.map((g) => prepForMerge(g));
  const merged = mergeGeometries(prepped, false);
  for (const g of list) g.dispose();
  for (const g of prepped) g.dispose();
  return merged;
}

/** Average normals of coincident vertices within creaseDeg for liquid-smooth automotive panels. */
function smoothCarNormals(geo, creaseDeg = 48) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  g.computeVertexNormals();
  const pos = g.attributes.position.array;
  const nrm = g.attributes.normal.array;
  const cosThresh = Math.cos((creaseDeg * Math.PI) / 180);
  const vCount = pos.length / 3;
  const buckets = new Map();
  for (let i = 0; i < vCount; i++) {
    const key = `${Math.round(pos[i * 3] * 2000)},${Math.round(pos[i * 3 + 1] * 2000)},${Math.round(pos[i * 3 + 2] * 2000)}`;
    let arr = buckets.get(key);
    if (!arr) { arr = []; buckets.set(key, arr); }
    arr.push(i);
  }
  const out = new Float32Array(nrm.length);
  for (const indices of buckets.values()) {
    for (let a = 0; a < indices.length; a++) {
      const i = indices[a];
      const nxi = nrm[i * 3], nyi = nrm[i * 3 + 1], nzi = nrm[i * 3 + 2];
      let sx = nxi, sy = nyi, sz = nzi;
      for (let b = 0; b < indices.length; b++) {
        if (a === b) continue;
        const j = indices[b];
        if (nxi * nrm[j * 3] + nyi * nrm[j * 3 + 1] + nzi * nrm[j * 3 + 2] >= cosThresh) {
          sx += nrm[j * 3]; sy += nrm[j * 3 + 1]; sz += nrm[j * 3 + 2];
        }
      }
      const len = Math.hypot(sx, sy, sz) || 1;
      out[i * 3] = sx / len;
      out[i * 3 + 1] = sy / len;
      out[i * 3 + 2] = sz / len;
    }
  }
  g.attributes.normal.array.set(out);
  g.attributes.normal.needsUpdate = true;
  return g;
}

/** Extrude 2D side profile (+X_2d -> -Z forward, +Y_2d -> +Y height) centered on X = 0. */
function makeSideExtrude(shape, width, bevel, curveSegments = 20, bevelSegments = 4) {
  const geo = new ExtrudeGeometry(shape, {
    depth: width,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments,
    curveSegments,
  });
  geo.translate(0, 0, -width * 0.5);
  geo.rotateY(Math.PI * 0.5);
  const smoothed = smoothCarNormals(geo, 48);
  geo.dispose();
  return smoothed;
}

function createPlateTexture(text = 'HORIZON') {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#efe9dc';
  ctx.fillRect(0, 0, 256, 64);
  ctx.fillStyle = '#194294';
  ctx.fillRect(0, 0, 26, 64);
  ctx.strokeStyle = '#1e2028';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 252, 60);
  ctx.fillStyle = '#151822';
  ctx.font = '800 30px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 140, 34);
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

function createTireGeometry(outerRadius, width, rimRadius) {
  const hw = width * 0.5;
  const pts = [
    new Vector2(rimRadius, -hw * 0.84),
    new Vector2(rimRadius + (outerRadius - rimRadius) * 0.42, -hw * 1.02),
    new Vector2(outerRadius - 0.018, -hw * 0.96),
    new Vector2(outerRadius, -hw * 0.78),
    new Vector2(outerRadius + 0.004, 0),
    new Vector2(outerRadius, hw * 0.78),
    new Vector2(outerRadius - 0.018, hw * 0.96),
    new Vector2(rimRadius + (outerRadius - rimRadius) * 0.42, hw * 1.02),
    new Vector2(rimRadius, hw * 0.84),
    new Vector2(rimRadius - 0.015, hw * 0.74),
    new Vector2(rimRadius - 0.015, -hw * 0.74),
    new Vector2(rimRadius, -hw * 0.84),
  ];
  const geo = new LatheGeometry(pts, 28);
  geo.rotateZ(Math.PI * 0.5);
  geo.computeVertexNormals();
  return geo;
}

function createRimGeometry(rimRadius, width, sideSign, style = 'twin5') {
  const hw = width * 0.5;
  const deepDish = style === 'slot5' ? 0.40 : style === 'multi7' ? 0.48 : 0.56;
  const pts = [
    new Vector2(rimRadius - 0.025, -hw * 0.78),
    new Vector2(rimRadius + 0.005, -hw * 0.84),
    new Vector2(rimRadius + 0.005, hw * 0.84),
    new Vector2(rimRadius - 0.012, hw * 0.86),
    new Vector2(rimRadius - 0.026, hw * 0.62),
    new Vector2(rimRadius - 0.028, -hw * 0.72),
    new Vector2(rimRadius - 0.025, -hw * 0.78),
  ];
  const parts = [];
  const barrel = new LatheGeometry(pts, 24);
  barrel.rotateZ(Math.PI * 0.5);
  parts.push(barrel);

  const hub = new CylinderGeometry(0.056, 0.064, 0.06, 14);
  hub.rotateZ(Math.PI * 0.5);
  hub.translate(sideSign * (hw * deepDish), 0, 0);
  parts.push(hub);

  const spokeLen = rimRadius - 0.042;
  if (style === 'multi7') {
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      for (const splay of [-0.09, 0.09]) {
        const ang = a + splay;
        const sp = new BoxGeometry(0.02, spokeLen, 0.018);
        sp.rotateZ(sideSign * -0.18);
        sp.rotateX(ang);
        sp.translate(sideSign * (hw * (deepDish + 0.06)), Math.cos(ang) * (0.042 + spokeLen * 0.5), Math.sin(ang) * (0.042 + spokeLen * 0.5));
        parts.push(sp);
      }
    }
  } else if (style === 'rally5') {
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const sp = new BoxGeometry(0.032, spokeLen, 0.068);
      sp.rotateZ(sideSign * -0.06);
      sp.rotateX(a);
      sp.translate(sideSign * (hw * 0.64), Math.cos(a) * (0.04 + spokeLen * 0.5), Math.sin(a) * (0.04 + spokeLen * 0.5));
      parts.push(sp);
    }
  } else if (style === 'slot5') {
    // Classic deep-dish muscle 5-spoke star
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const sp = new BoxGeometry(0.034, spokeLen, 0.056);
      sp.rotateZ(sideSign * -0.22);
      sp.rotateX(a);
      sp.translate(sideSign * (hw * (deepDish + 0.05)), Math.cos(a) * (0.04 + spokeLen * 0.5), Math.sin(a) * (0.04 + spokeLen * 0.5));
      parts.push(sp);
    }
  } else {
    // Sports sedan twin-5 Y-spokes
    for (let i = 0; i < 5; i++) {
      const base = (i / 5) * Math.PI * 2;
      for (const splay of [-0.145, 0.145]) {
        const a = base + splay;
        const sp = new BoxGeometry(0.024, spokeLen, 0.026);
        sp.rotateZ(sideSign * -0.14);
        sp.rotateX(a);
        sp.translate(sideSign * (hw * 0.58), Math.cos(a) * (0.042 + spokeLen * 0.5), Math.sin(a) * (0.042 + spokeLen * 0.5));
        parts.push(sp);
      }
    }
  }

  return mergeParts(parts);
}

// Per-style body profile recipes (all in canonical meters, facing +X_2d -> -Z forward!)
function buildBodyParts(style, spoiler, parts) {
  const { paintParts, carbonParts, glassParts, interiorParts, chromeParts, headLightParts, tailLightParts } = parts;

  const makeArchFlare = (cx, cy, rInner, rOuter, wFlare, xOff) => {
    const s = new Shape();
    s.absarc(cx, cy, rOuter, Math.PI + 0.14, -0.14, true);
    s.absarc(cx, cy, rInner, -0.14, Math.PI + 0.14, false);
    const g = makeSideExtrude(s, wFlare, 0.024, 16, 2);
    g.translate(xOff, 0, 0);
    return g;
  };

  if (style === 'coupe') {
    // LOW WIDE SPORTS COUPE (4.46m x 1.98m x 1.21m)
    const lower = new Shape();
    lower.moveTo(-2.12, 0.19);
    lower.lineTo(-1.74, 0.16);
    lower.absarc(-1.33, 0.34, 0.415, Math.PI + 0.38, -0.38, true);
    lower.lineTo(-0.95, 0.14);
    lower.lineTo(0.98, 0.14);
    lower.absarc(1.36, 0.33, 0.40, Math.PI + 0.38, -0.38, true);
    lower.lineTo(1.74, 0.14);
    lower.lineTo(2.14, 0.14);
    lower.quadraticCurveTo(2.26, 0.21, 2.24, 0.37);
    lower.quadraticCurveTo(2.16, 0.56, 1.88, 0.65);
    lower.quadraticCurveTo(1.30, 0.77, 0.78, 0.79);
    lower.lineTo(-0.92, 0.85);
    lower.quadraticCurveTo(-1.55, 0.90, -2.06, 0.84);
    lower.quadraticCurveTo(-2.22, 0.78, -2.23, 0.56);
    lower.lineTo(-2.20, 0.28);
    lower.lineTo(-2.12, 0.19);
    paintParts.push(makeSideExtrude(lower, 1.66, 0.09, 20, 4));

    const hood = new Shape();
    hood.moveTo(0.74, 0.72);
    hood.quadraticCurveTo(1.38, 0.79, 1.96, 0.62);
    hood.lineTo(2.10, 0.48);
    hood.lineTo(0.74, 0.68);
    paintParts.push(makeSideExtrude(hood, 1.50, 0.055, 16, 3));

    const deck = new Shape();
    deck.moveTo(-2.16, 0.74);
    deck.quadraticCurveTo(-1.90, 0.88, -1.22, 0.88);
    deck.lineTo(-1.22, 0.79);
    deck.lineTo(-2.16, 0.68);
    paintParts.push(makeSideExtrude(deck, 1.50, 0.05, 14, 3));

    for (const side of [-1, 1]) {
      paintParts.push(makeArchFlare(1.36, 0.33, 0.39, 0.47, 0.14, side * 0.865));
      paintParts.push(makeArchFlare(-1.33, 0.34, 0.405, 0.495, 0.16, side * 0.875));
    }

    const glass = new Shape();
    glass.moveTo(-1.32, 0.82);
    glass.lineTo(0.84, 0.76);
    glass.quadraticCurveTo(0.42, 1.12, 0.06, 1.17);
    glass.quadraticCurveTo(-0.34, 1.18, -0.68, 1.12);
    glass.quadraticCurveTo(-1.05, 1.00, -1.32, 0.82);
    glassParts.push(makeSideExtrude(glass, 1.24, 0.042, 22, 3));

    const roof = new Shape();
    roof.moveTo(-0.74, 1.10);
    roof.quadraticCurveTo(-0.28, 1.21, 0.10, 1.15);
    roof.lineTo(0.06, 1.12);
    roof.quadraticCurveTo(-0.28, 1.16, -0.70, 1.07);
    paintParts.push(makeSideExtrude(roof, 1.18, 0.032, 16, 3));

    for (const side of [-1, 1]) {
      const aP = new BoxGeometry(0.05, 0.64, 0.06);
      aP.rotateX(1.06);
      aP.translate(side * 0.635, 0.96, -0.46);
      paintParts.push(aP);

      const cP = new BoxGeometry(0.055, 0.58, 0.11);
      cP.rotateX(-1.14);
      cP.translate(side * 0.635, 0.98, 0.92);
      paintParts.push(cP);

      // Side engine intake scoops
      const vent = new BoxGeometry(0.08, 0.24, 0.42);
      vent.translate(side * 0.91, 0.55, 0.72);
      carbonParts.push(vent);

      const mArm = new BoxGeometry(0.20, 0.035, 0.06);
      mArm.translate(side * 0.82, 0.79, -0.58);
      carbonParts.push(mArm);
      const mCap = new BoxGeometry(0.18, 0.085, 0.16);
      mCap.translate(side * 0.95, 0.82, -0.55);
      paintParts.push(mCap);
    }

    if (spoiler) {
      for (const side of [-1, 1]) {
        const pylon = new BoxGeometry(0.045, 0.28, 0.22);
        pylon.rotateX(0.24);
        pylon.translate(side * 0.48, 0.96, 1.98);
        carbonParts.push(pylon);
        const ep = new BoxGeometry(0.03, 0.19, 0.38);
        ep.translate(side * 0.94, 1.11, 2.06);
        paintParts.push(ep);
      }
      const blade = new BoxGeometry(1.88, 0.042, 0.32);
      blade.rotateX(-0.09);
      blade.translate(0, 1.11, 2.05);
      carbonParts.push(blade);
    }

    const splitter = new BoxGeometry(1.92, 0.042, 0.48);
    splitter.translate(0, 0.13, -2.06);
    carbonParts.push(splitter);
    for (const side of [-1, 1]) {
      const skirt = new BoxGeometry(0.15, 0.065, 1.90);
      skirt.translate(side * 0.88, 0.15, 0.02);
      carbonParts.push(skirt);
      const intake = new BoxGeometry(0.42, 0.16, 0.12);
      intake.translate(side * 0.62, 0.27, -2.26);
      carbonParts.push(intake);
      const hBez = new BoxGeometry(0.42, 0.09, 0.15);
      hBez.rotateY(side * -0.26);
      hBez.translate(side * 0.68, 0.50, -2.20);
      carbonParts.push(hBez);
      const hBlade = new BoxGeometry(0.38, 0.045, 0.12);
      hBlade.rotateY(side * -0.26);
      hBlade.rotateZ(side * 0.09);
      hBlade.translate(side * 0.68, 0.51, -2.24);
      headLightParts.push(hBlade);
    }
    const grille = new BoxGeometry(0.76, 0.16, 0.10);
    grille.translate(0, 0.30, -2.28);
    carbonParts.push(grille);

    const diffuser = new BoxGeometry(1.66, 0.20, 0.28);
    diffuser.translate(0, 0.21, 2.20);
    carbonParts.push(diffuser);
    for (const fx of [-0.56, -0.2, 0.2, 0.56]) {
      const fin = new BoxGeometry(0.028, 0.18, 0.32);
      fin.translate(fx, 0.21, 2.24);
      carbonParts.push(fin);
    }

    // Twin razor blade LED taillights
    const tBezel = new BoxGeometry(1.66, 0.11, 0.06);
    tBezel.translate(0, 0.64, 2.30);
    carbonParts.push(tBezel);
    for (const side of [-1, 1]) {
      const tBlade = new BoxGeometry(0.56, 0.048, 0.055);
      tBlade.translate(side * 0.52, 0.64, 2.328);
      tailLightParts.push(tBlade);
    }

    return {
      frontAxle: -1.36, rearAxle: 1.33, wheelX: 0.90, frontR: 0.34, rearR: 0.36, frontW: 0.27, rearW: 0.32,
      headLightY: 0.51, headLightZ: -2.24, headLightX: 0.68,
      tailLightY: 0.64, tailLightZ: 2.33, plateY: 0.43, plateZ: 2.33,
      exhaustXs: [-0.36, -0.14, 0.14, 0.36], exhaustY: 0.22, exhaustZ: 2.27,
      wellZ: [[-1.36, 0.39], [1.33, 0.405]], wellW: 1.68,
      interiorY: 0.64, interiorDashZ: -0.45,
      shadowW: 2.48, shadowL: 4.88,
    };
  }

  if (style === 'hatch') {
    // TALL COMPACT RALLY HOT HATCHBACK (4.08m x 1.82m x 1.48m)
    const lower = new Shape();
    lower.moveTo(-1.86, 0.22);
    lower.lineTo(-1.62, 0.20);
    lower.absarc(-1.26, 0.34, 0.385, Math.PI + 0.38, -0.38, true);
    lower.lineTo(-0.90, 0.19);
    lower.lineTo(0.92, 0.19);
    lower.absarc(1.26, 0.34, 0.38, Math.PI + 0.38, -0.38, true);
    lower.lineTo(1.62, 0.19);
    lower.lineTo(1.90, 0.19);
    lower.quadraticCurveTo(2.02, 0.28, 2.00, 0.50);
    lower.quadraticCurveTo(1.96, 0.72, 1.72, 0.80);
    lower.quadraticCurveTo(1.24, 0.89, 0.76, 0.92);
    lower.lineTo(-1.42, 0.98);
    lower.quadraticCurveTo(-1.82, 0.98, -1.96, 0.84);
    lower.lineTo(-1.98, 0.38);
    lower.quadraticCurveTo(-1.96, 0.24, -1.86, 0.22);
    paintParts.push(makeSideExtrude(lower, 1.52, 0.085, 18, 4));

    const hood = new Shape();
    hood.moveTo(0.72, 0.85);
    hood.quadraticCurveTo(1.28, 0.92, 1.74, 0.80);
    hood.lineTo(1.88, 0.68);
    hood.lineTo(0.72, 0.80);
    paintParts.push(makeSideExtrude(hood, 1.38, 0.055, 14, 3));

    for (const side of [-1, 1]) {
      paintParts.push(makeArchFlare(1.26, 0.34, 0.375, 0.44, 0.11, side * 0.805));
      paintParts.push(makeArchFlare(-1.26, 0.34, 0.38, 0.445, 0.115, side * 0.805));
    }

    // Tall steep hatchback glasshouse
    const glass = new Shape();
    glass.moveTo(-1.86, 0.92);
    glass.lineTo(0.80, 0.89);
    glass.quadraticCurveTo(0.46, 1.32, 0.14, 1.40);
    glass.lineTo(-1.40, 1.41);
    glass.quadraticCurveTo(-1.74, 1.28, -1.86, 0.92);
    glassParts.push(makeSideExtrude(glass, 1.30, 0.048, 20, 3));

    const roof = new Shape();
    roof.moveTo(-1.52, 1.38);
    roof.lineTo(0.20, 1.37);
    roof.lineTo(0.16, 1.45);
    roof.lineTo(-1.48, 1.46);
    paintParts.push(makeSideExtrude(roof, 1.26, 0.032, 10, 3));

    for (const side of [-1, 1]) {
      const aP = new BoxGeometry(0.055, 0.60, 0.068);
      aP.rotateX(0.68);
      aP.translate(side * 0.665, 1.16, -0.50);
      paintParts.push(aP);
      const bP = new BoxGeometry(0.032, 0.50, 0.085);
      bP.translate(side * 0.668, 1.16, 0.22);
      carbonParts.push(bP);
      const cP = new BoxGeometry(0.075, 0.54, 0.13);
      cP.rotateX(-0.48);
      cP.translate(side * 0.665, 1.16, 1.58);
      paintParts.push(cP);

      const mArm = new BoxGeometry(0.18, 0.04, 0.065);
      mArm.translate(side * 0.77, 0.94, -0.54);
      carbonParts.push(mArm);
      const mCap = new BoxGeometry(0.17, 0.10, 0.15);
      mCap.translate(side * 0.89, 0.97, -0.52);
      paintParts.push(mCap);
    }

    // Rally roofline wing seated flush onto rear roof edge
    if (spoiler) {
      const wing = new BoxGeometry(1.42, 0.048, 0.28);
      wing.rotateX(-0.12);
      wing.translate(0, 1.47, 1.56);
      carbonParts.push(wing);
      for (const side of [-1, 1]) {
        const ep = new BoxGeometry(0.032, 0.14, 0.34);
        ep.translate(side * 0.69, 1.44, 1.58);
        paintParts.push(ep);
      }
    }

    const splitter = new BoxGeometry(1.74, 0.048, 0.36);
    splitter.translate(0, 0.18, -1.84);
    carbonParts.push(splitter);
    for (const side of [-1, 1]) {
      const skirt = new BoxGeometry(0.13, 0.075, 1.72);
      skirt.translate(side * 0.81, 0.20, 0.0);
      carbonParts.push(skirt);
      const hBez = new BoxGeometry(0.32, 0.14, 0.14);
      hBez.translate(side * 0.60, 0.64, -1.99);
      carbonParts.push(hBez);
      const hLamp = new CylinderGeometry(0.062, 0.062, 0.08, 14);
      hLamp.rotateX(Math.PI * 0.5);
      hLamp.translate(side * 0.60, 0.64, -2.04);
      headLightParts.push(hLamp);
    }
    const grille = new BoxGeometry(0.84, 0.22, 0.10);
    grille.translate(0, 0.45, -2.04);
    carbonParts.push(grille);
    for (const gy of [0.39, 0.45, 0.51]) {
      const slat = new BoxGeometry(0.76, 0.018, 0.04);
      slat.translate(0, gy, -2.09);
      chromeParts.push(slat);
    }
    const diffuser = new BoxGeometry(1.48, 0.18, 0.24);
    diffuser.translate(0, 0.25, 1.98);
    carbonParts.push(diffuser);

    // Tall stacked vertical hatch taillights
    for (const side of [-1, 1]) {
      const tBez = new BoxGeometry(0.18, 0.34, 0.06);
      tBez.translate(side * 0.68, 0.78, 2.04);
      carbonParts.push(tBez);
      const tLed = new BoxGeometry(0.12, 0.28, 0.055);
      tLed.translate(side * 0.68, 0.78, 2.07);
      tailLightParts.push(tLed);
    }

    return {
      frontAxle: -1.26, rearAxle: 1.26, wheelX: 0.83, frontR: 0.33, rearR: 0.33, frontW: 0.245, rearW: 0.245,
      headLightY: 0.64, headLightZ: -2.05, headLightX: 0.60,
      tailLightY: 0.78, tailLightZ: 2.08, plateY: 0.52, plateZ: 2.07,
      exhaustXs: [-0.42, 0.42], exhaustY: 0.24, exhaustZ: 2.02,
      wellZ: [[-1.26, 0.37], [1.26, 0.37]], wellW: 1.54,
      interiorY: 0.76, interiorDashZ: -0.44,
      shadowW: 2.28, shadowL: 4.46,
    };
  }

  if (style === 'muscle') {
    // LONG-HOOD SHORT-DECK GT MUSCLE CAR (4.82m x 1.94m x 1.34m)
    const lower = new Shape();
    lower.moveTo(-2.28, 0.23);
    lower.lineTo(-1.86, 0.20);
    lower.absarc(-1.42, 0.36, 0.42, Math.PI + 0.38, -0.38, true);
    lower.lineTo(-1.00, 0.19);
    lower.lineTo(1.06, 0.19);
    lower.absarc(1.48, 0.35, 0.405, Math.PI + 0.38, -0.38, true);
    lower.lineTo(1.88, 0.20);
    lower.lineTo(2.30, 0.21);
    lower.lineTo(2.35, 0.62); // bold flat muscle nose
    lower.lineTo(2.26, 0.78);
    lower.quadraticCurveTo(1.62, 0.88, 0.68, 0.90); // iconic long flat hood!
    lower.lineTo(-1.12, 0.95);
    lower.quadraticCurveTo(-1.72, 0.99, -2.26, 0.94);
    lower.lineTo(-2.36, 0.72);
    lower.lineTo(-2.32, 0.30);
    lower.lineTo(-2.28, 0.23);
    paintParts.push(makeSideExtrude(lower, 1.64, 0.08, 18, 4));

    // Dramatic long shaker / power-bulge hood
    const hood = new Shape();
    hood.moveTo(0.60, 0.84);
    hood.lineTo(2.14, 0.78);
    hood.lineTo(2.24, 0.66);
    hood.lineTo(0.60, 0.76);
    paintParts.push(makeSideExtrude(hood, 1.44, 0.048, 12, 3));
    const bulge = new Shape();
    bulge.moveTo(0.76, 0.87);
    bulge.quadraticCurveTo(1.44, 0.97, 2.02, 0.86);
    bulge.lineTo(2.02, 0.79);
    bulge.lineTo(0.76, 0.82);
    paintParts.push(makeSideExtrude(bulge, 0.64, 0.04, 14, 3));
    // Matte carbon hood scoop vent
    const scoop = new BoxGeometry(0.50, 0.08, 0.22);
    scoop.translate(0, 0.96, -1.66);
    carbonParts.push(scoop);

    // Subtle integrated ducktail lip (even with spoiler: false!)
    const ducktail = new Shape();
    ducktail.moveTo(-2.34, 0.86);
    ducktail.lineTo(-2.26, 1.01);
    ducktail.lineTo(-1.98, 0.95);
    ducktail.lineTo(-1.98, 0.84);
    paintParts.push(makeSideExtrude(ducktail, 1.56, 0.032, 8, 2));

    for (const side of [-1, 1]) {
      paintParts.push(makeArchFlare(1.48, 0.35, 0.395, 0.47, 0.13, side * 0.855));
      paintParts.push(makeArchFlare(-1.42, 0.36, 0.41, 0.49, 0.15, side * 0.865));
    }

    // Set-back fastback muscle cabin
    const glass = new Shape();
    glass.moveTo(-1.68, 0.92);
    glass.lineTo(0.62, 0.88);
    glass.quadraticCurveTo(0.26, 1.24, -0.06, 1.29);
    glass.lineTo(-0.78, 1.29);
    glass.quadraticCurveTo(-1.32, 1.18, -1.68, 0.92);
    glassParts.push(makeSideExtrude(glass, 1.28, 0.045, 18, 3));

    const roof = new Shape();
    roof.moveTo(-0.92, 1.24);
    roof.quadraticCurveTo(-0.44, 1.35, 0.00, 1.26);
    roof.lineTo(-0.04, 1.23);
    roof.quadraticCurveTo(-0.44, 1.31, -0.88, 1.21);
    paintParts.push(makeSideExtrude(roof, 1.24, 0.032, 14, 3));

    for (const side of [-1, 1]) {
      const aP = new BoxGeometry(0.055, 0.54, 0.068);
      aP.rotateX(0.84);
      aP.translate(side * 0.655, 1.10, -0.28);
      paintParts.push(aP);
      const cP = new BoxGeometry(0.065, 0.72, 0.14);
      cP.rotateX(-1.12);
      cP.translate(side * 0.655, 1.11, 1.18);
      paintParts.push(cP);

      const mArm = new BoxGeometry(0.18, 0.04, 0.06);
      mArm.translate(side * 0.81, 0.91, -0.34);
      carbonParts.push(mArm);
      const mCap = new BoxGeometry(0.18, 0.095, 0.16);
      mCap.translate(side * 0.93, 0.94, -0.32);
      paintParts.push(mCap);
    }

    const splitter = new BoxGeometry(1.88, 0.05, 0.42);
    splitter.translate(0, 0.19, -2.20);
    carbonParts.push(splitter);
    for (const side of [-1, 1]) {
      const skirt = new BoxGeometry(0.14, 0.07, 2.04);
      skirt.translate(side * 0.86, 0.20, -0.02);
      carbonParts.push(skirt);
    }

    // Wide retro horizontal muscle grille + quad round headlights!
    const grille = new BoxGeometry(1.58, 0.26, 0.12);
    grille.translate(0, 0.56, -2.38);
    carbonParts.push(grille);
    for (const side of [-1, 1]) {
      for (const hx of [0.52, 0.68]) {
        const lamp = new CylinderGeometry(0.068, 0.068, 0.08, 14);
        lamp.rotateX(Math.PI * 0.5);
        lamp.translate(side * hx, 0.57, -2.42);
        headLightParts.push(lamp);
      }
    }
    const lowerGrille = new BoxGeometry(1.20, 0.14, 0.10);
    lowerGrille.translate(0, 0.31, -2.38);
    carbonParts.push(lowerGrille);

    const diffuser = new BoxGeometry(1.62, 0.19, 0.26);
    diffuser.translate(0, 0.26, 2.30);
    carbonParts.push(diffuser);

    // Classic triple vertical muscle tailbars on black rear fascia panel
    const tPanel = new BoxGeometry(1.68, 0.22, 0.07);
    tPanel.translate(0, 0.68, 2.40);
    carbonParts.push(tPanel);
    for (const side of [-1, 1]) {
      for (const tx of [0.46, 0.60, 0.74]) {
        const bar = new BoxGeometry(0.07, 0.15, 0.055);
        bar.translate(side * tx, 0.68, 2.435);
        tailLightParts.push(bar);
      }
    }

    return {
      frontAxle: -1.48, rearAxle: 1.42, wheelX: 0.88, frontR: 0.35, rearR: 0.37, frontW: 0.26, rearW: 0.32,
      headLightY: 0.57, headLightZ: -2.42, headLightX: 0.60,
      tailLightY: 0.68, tailLightZ: 2.44, plateY: 0.44, plateZ: 2.41,
      exhaustXs: [-0.56, -0.40, 0.40, 0.56], exhaustY: 0.24, exhaustZ: 2.37,
      wellZ: [[-1.48, 0.395], [1.42, 0.41]], wellW: 1.66,
      interiorY: 0.72, interiorDashZ: -0.26,
      shadowW: 2.45, shadowL: 5.20,
    };
  }

  // DEFAULT: SPORTS SEDAN (4.54m x 1.84m x 1.38m)
  const lower = new Shape();
  lower.moveTo(-2.12, 0.22);
  lower.lineTo(-1.74, 0.19);
  lower.absarc(-1.35, 0.35, 0.405, Math.PI + 0.38, -0.38, true);
  lower.lineTo(-0.97, 0.17);
  lower.lineTo(1.01, 0.17);
  lower.absarc(1.39, 0.35, 0.395, Math.PI + 0.38, -0.38, true);
  lower.lineTo(1.76, 0.18);
  lower.lineTo(2.14, 0.18);
  lower.quadraticCurveTo(2.26, 0.26, 2.24, 0.46);
  lower.quadraticCurveTo(2.20, 0.65, 1.98, 0.72);
  lower.quadraticCurveTo(1.42, 0.84, 0.82, 0.87);
  lower.lineTo(-0.98, 0.93);
  lower.quadraticCurveTo(-1.55, 0.96, -2.02, 0.92);
  lower.quadraticCurveTo(-2.22, 0.87, -2.23, 0.70);
  lower.lineTo(-2.21, 0.42);
  lower.quadraticCurveTo(-2.20, 0.26, -2.12, 0.22);
  paintParts.push(makeSideExtrude(lower, 1.54, 0.085, 20, 4));

  const hood = new Shape();
  hood.moveTo(0.76, 0.80);
  hood.quadraticCurveTo(1.38, 0.87, 1.92, 0.76);
  hood.quadraticCurveTo(2.14, 0.70, 2.16, 0.60);
  hood.lineTo(2.04, 0.56);
  hood.lineTo(0.76, 0.74);
  paintParts.push(makeSideExtrude(hood, 1.38, 0.055, 18, 4));

  const dome = new Shape();
  dome.moveTo(0.84, 0.84);
  dome.quadraticCurveTo(1.36, 0.905, 1.90, 0.785);
  dome.lineTo(1.90, 0.73);
  dome.lineTo(0.84, 0.78);
  paintParts.push(makeSideExtrude(dome, 0.56, 0.042, 22, 4));

  const trunk = new Shape();
  trunk.moveTo(-2.14, 0.80);
  trunk.quadraticCurveTo(-2.06, 0.97, -1.78, 0.975);
  trunk.lineTo(-1.26, 0.945);
  trunk.lineTo(-1.26, 0.86);
  trunk.lineTo(-2.14, 0.76);
  paintParts.push(makeSideExtrude(trunk, 1.36, 0.055, 14, 3));

  for (const side of [-1, 1]) {
    paintParts.push(makeArchFlare(1.39, 0.35, 0.388, 0.455, 0.11, side * 0.805));
    paintParts.push(makeArchFlare(-1.35, 0.35, 0.398, 0.472, 0.12, side * 0.805));
  }

  const glass = new Shape();
  glass.moveTo(-1.46, 0.89);
  glass.lineTo(0.84, 0.84);
  glass.quadraticCurveTo(0.50, 1.24, 0.18, 1.31);
  glass.quadraticCurveTo(-0.22, 1.36, -0.62, 1.30);
  glass.quadraticCurveTo(-1.08, 1.20, -1.46, 0.89);
  glassParts.push(makeSideExtrude(glass, 1.26, 0.045, 22, 3));

  const roof = new Shape();
  roof.moveTo(-0.72, 1.26);
  roof.quadraticCurveTo(-0.24, 1.38, 0.22, 1.30);
  roof.lineTo(0.18, 1.26);
  roof.quadraticCurveTo(-0.24, 1.33, -0.66, 1.22);
  paintParts.push(makeSideExtrude(roof, 1.18, 0.036, 16, 3));

  for (const side of [-1, 1]) {
    const aP = new BoxGeometry(0.055, 0.62, 0.068);
    aP.rotateX(0.92);
    aP.translate(side * 0.648, 1.09, -0.50);
    paintParts.push(aP);
    const cP = new BoxGeometry(0.06, 0.66, 0.11);
    cP.rotateX(-1.08);
    cP.translate(side * 0.648, 1.11, 0.99);
    paintParts.push(cP);
    const bP = new BoxGeometry(0.032, 0.43, 0.08);
    bP.rotateX(-0.08);
    bP.translate(side * 0.654, 1.09, 0.20);
    carbonParts.push(bP);

    const mArm = new BoxGeometry(0.18, 0.04, 0.065);
    mArm.translate(side * 0.78, 0.87, -0.58);
    carbonParts.push(mArm);
    const mCap = new BoxGeometry(0.18, 0.095, 0.16);
    mCap.translate(side * 0.90, 0.90, -0.56);
    paintParts.push(mCap);
  }

  if (spoiler) {
    for (const side of [-1, 1]) {
      const pylon = new BoxGeometry(0.045, 0.16, 0.22);
      pylon.rotateX(0.24);
      pylon.translate(side * 0.46, 0.99, 1.98);
      carbonParts.push(pylon);
      const ep = new BoxGeometry(0.028, 0.14, 0.32);
      ep.translate(side * 0.84, 1.07, 2.04);
      paintParts.push(ep);
    }
    const wing = new BoxGeometry(1.68, 0.04, 0.26);
    wing.rotateX(-0.08);
    wing.translate(0, 1.08, 2.03);
    carbonParts.push(wing);
  }

  const splitter = new BoxGeometry(1.78, 0.045, 0.44);
  splitter.translate(0, 0.16, -2.06);
  carbonParts.push(splitter);
  for (const side of [-1, 1]) {
    const skirt = new BoxGeometry(0.14, 0.065, 1.94);
    skirt.translate(side * 0.82, 0.18, 0.02);
    carbonParts.push(skirt);
    const intake = new BoxGeometry(0.30, 0.16, 0.10);
    intake.translate(side * 0.62, 0.34, -2.27);
    carbonParts.push(intake);
    const hBez = new BoxGeometry(0.40, 0.11, 0.16);
    hBez.rotateY(side * -0.22);
    hBez.translate(side * 0.63, 0.59, -2.22);
    carbonParts.push(hBez);
    const hBlade = new BoxGeometry(0.36, 0.055, 0.12);
    hBlade.rotateY(side * -0.22);
    hBlade.rotateZ(side * 0.06);
    hBlade.translate(side * 0.63, 0.60, -2.26);
    headLightParts.push(hBlade);
  }
  const grille = new BoxGeometry(0.86, 0.20, 0.10);
  grille.translate(0, 0.44, -2.29);
  carbonParts.push(grille);
  for (const gy of [0.39, 0.44, 0.49]) {
    const slat = new BoxGeometry(0.80, 0.018, 0.04);
    slat.translate(0, gy, -2.345);
    chromeParts.push(slat);
  }
  const diffuser = new BoxGeometry(1.56, 0.20, 0.30);
  diffuser.translate(0, 0.25, 2.20);
  carbonParts.push(diffuser);
  for (const fx of [-0.52, -0.18, 0.18, 0.52]) {
    const fin = new BoxGeometry(0.028, 0.18, 0.34);
    fin.translate(fx, 0.25, 2.24);
    carbonParts.push(fin);
  }
  const tBez = new BoxGeometry(1.58, 0.12, 0.06);
  tBez.translate(0, 0.72, 2.305);
  carbonParts.push(tBez);
  const tBar = new BoxGeometry(1.50, 0.058, 0.055);
  tBar.translate(0, 0.72, 2.332);
  tailLightParts.push(tBar);
  for (const side of [-1, 1]) {
    const pod = new BoxGeometry(0.26, 0.095, 0.06);
    pod.translate(side * 0.63, 0.72, 2.332);
    tailLightParts.push(pod);
  }

  return {
    frontAxle: -1.39, rearAxle: 1.35, wheelX: 0.83, frontR: 0.34, rearR: 0.35, frontW: 0.255, rearW: 0.28,
    headLightY: 0.60, headLightZ: -2.28, headLightX: 0.63,
    tailLightY: 0.72, tailLightZ: 2.33, plateY: 0.50, plateZ: 2.338,
    exhaustXs: [-0.44, -0.30, 0.30, 0.44], exhaustY: 0.24, exhaustZ: 2.28,
    wellZ: [[-1.39, 0.385], [1.35, 0.395]], wellW: 1.56,
    interiorY: 0.72, interiorDashZ: -0.50,
    shadowW: 2.38, shadowL: 4.95,
  };
}

/**
 * Create a reusable procedural 3D vehicle.
 * @param {object} [options]
 */
export function createCar(options = {}) {
  const {
    bodyStyle = 'sedan',
    paintColor = 0x113a82,
    accentColor = 0x181b21,
    rimColor = 0xc8b8a0,
    caliperColor = 0xd42626,
    glassTint = 0x0b1320,
    rimStyle = 'twin5',
    spoiler = true,
    plateText = 'HORIZON',
    includeHeadSpot = true,
  } = options;

  const root = new Group();
  const chassisPivot = new Group();
  const pivotY = 0.40;
  chassisPivot.position.set(0, pivotY, 0);
  root.add(chassisPivot);

  const bodyGroup = new Group();
  bodyGroup.position.y = -pivotY;
  chassisPivot.add(bodyGroup);

  const paintMat = new MeshPhysicalMaterial({
    color: paintColor,
    metalness: 0.76,
    roughness: 0.21,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.35,
  });
  const carbonMat = new MeshPhysicalMaterial({
    color: accentColor,
    metalness: 0.28,
    roughness: 0.48,
    clearcoat: 0.22,
    clearcoatRoughness: 0.35,
  });
  const glassMat = new MeshPhysicalMaterial({
    color: glassTint,
    metalness: 0.14,
    roughness: 0.05,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    ior: 1.52,
    reflectivity: 0.95,
    transparent: true,
    opacity: 0.80,
    envMapIntensity: 1.5,
  });
  const interiorMat = new MeshPhysicalMaterial({ color: 0x111318, roughness: 0.92, metalness: 0.0 });
  const tireMat = new MeshPhysicalMaterial({ color: 0x15171c, roughness: 0.91, metalness: 0.0, clearcoat: 0.0 });
  const rimMat = new MeshPhysicalMaterial({ color: rimColor, metalness: 0.92, roughness: 0.22, clearcoat: 0.45, clearcoatRoughness: 0.14 });
  const discMat = new MeshPhysicalMaterial({ color: 0x676c75, metalness: 0.85, roughness: 0.38 });
  const caliperMat = new MeshPhysicalMaterial({ color: caliperColor, metalness: 0.32, roughness: 0.32, clearcoat: 0.6 });
  const chromeMat = new MeshPhysicalMaterial({ color: 0xbac2cf, metalness: 0.95, roughness: 0.16 });
  const headlightMat = new MeshPhysicalMaterial({ color: 0xfff8ea, emissive: 0xffefd2, emissiveIntensity: 3.2, roughness: 0.10, clearcoat: 1.0 });
  const taillightMat = new MeshPhysicalMaterial({ color: 0x6b080b, emissive: 0xe01616, emissiveIntensity: 1.45, roughness: 0.14, clearcoat: 1.0 });
  const exhaustGlowMat = new MeshBasicMaterial({ color: 0xff6e24, transparent: true, opacity: 0.28 });

  const parts = {
    paintParts: [], carbonParts: [], glassParts: [], interiorParts: [],
    chromeParts: [], headLightParts: [], tailLightParts: [],
  };
  const spec = buildBodyParts(bodyStyle, spoiler, parts);

  // Dark interior tub & seats
  const tub = new BoxGeometry(1.16, 0.18, 1.55);
  tub.translate(0, spec.interiorY, 0.12);
  parts.interiorParts.push(tub);
  const dash = new BoxGeometry(1.16, 0.22, 0.34);
  dash.translate(0, spec.interiorY + 0.15, spec.interiorDashZ);
  parts.interiorParts.push(dash);
  for (const sxPos of [-0.30, 0.30]) {
    const seat = new BoxGeometry(0.40, 0.44, 0.14);
    seat.rotateX(0.24);
    seat.translate(sxPos, spec.interiorY + 0.22, 0.12);
    parts.interiorParts.push(seat);
  }
  for (const [zPos, rArch] of spec.wellZ) {
    const well = new CylinderGeometry(rArch, rArch, spec.wellW, 16, 1, false, 0, Math.PI);
    well.rotateZ(Math.PI * 0.5);
    well.rotateX(-Math.PI * 0.5);
    well.translate(0, spec.frontR, zPos);
    parts.interiorParts.push(well);
  }

  // Headlight glow sprites & optional SpotLight (sun ONLY casts shadows!)
  const headGlowTex = createRadialGlowTexture('rgba(255,244,210,0.9)', 'rgba(255,200,130,0)');
  for (const side of [-1, 1]) {
    const glow = new Sprite(new SpriteMaterial({ map: headGlowTex, transparent: true, depthWrite: false, opacity: 0.52 }));
    glow.position.set(side * spec.headLightX, spec.headLightY, spec.headLightZ - 0.10);
    glow.scale.set(0.75, 0.46, 1);
    bodyGroup.add(glow);
  }
  if (includeHeadSpot) {
    const headSpot = new SpotLight(0xfff0d4, 24, 58, Math.PI / 5.0, 0.55, 1.2);
    headSpot.castShadow = false;
    headSpot.position.set(0, spec.headLightY, spec.headLightZ);
    headSpot.target.position.set(0, -0.35, -24);
    bodyGroup.add(headSpot, headSpot.target);
  }

  // Taillight glow sprites
  const brakeGlowTex = createRadialGlowTexture('rgba(255,32,26,0.92)', 'rgba(255,0,0,0)');
  const brakeGlows = [];
  for (const gx of [-0.62, 0, 0.62]) {
    const spr = new Sprite(new SpriteMaterial({ map: brakeGlowTex, transparent: true, depthWrite: false, opacity: 0.14 }));
    spr.position.set(gx, spec.tailLightY, spec.tailLightZ + 0.08);
    spr.scale.set(gx === 0 ? 1.35 : 0.85, 0.45, 1);
    bodyGroup.add(spr);
    brakeGlows.push(spr);
  }

  // Exhaust tips & inner warm glow
  const exhaustGlows = [];
  for (const ex of spec.exhaustXs) {
    const pipe = new CylinderGeometry(0.048, 0.052, 0.22, 12);
    pipe.rotateX(Math.PI * 0.5);
    pipe.translate(ex, spec.exhaustY, spec.exhaustZ);
    parts.chromeParts.push(pipe);
    const core = new Mesh(new CircleGeometry(0.038, 10), exhaustGlowMat.clone());
    core.position.set(ex, spec.exhaustY, spec.exhaustZ + 0.114);
    bodyGroup.add(core);
    exhaustGlows.push(core);
  }

  const addMerged = (list, mat, cast = true, receive = true) => {
    if (!list.length) return null;
    const m = new Mesh(mergeParts(list), mat);
    m.castShadow = cast;
    m.receiveShadow = receive;
    bodyGroup.add(m);
    return m;
  };
  addMerged(parts.paintParts, paintMat, true, true);
  addMerged(parts.carbonParts, carbonMat, true, true);
  addMerged(parts.glassParts, glassMat, true, true);
  addMerged(parts.interiorParts, interiorMat, false, false);
  addMerged(parts.chromeParts, chromeMat, false, true);
  addMerged(parts.headLightParts, headlightMat, false, false);
  addMerged(parts.tailLightParts, taillightMat, false, false);

  const plate = new Mesh(
    new PlaneGeometry(0.54, 0.135),
    new MeshPhysicalMaterial({ map: createPlateTexture(plateText), roughness: 0.42, metalness: 0.05 })
  );
  plate.position.set(0, spec.plateY, spec.plateZ);
  bodyGroup.add(plate);

  // Underbody soft grounded contact shadow plane
  const shadowPlane = new Mesh(
    new PlaneGeometry(spec.shadowW, spec.shadowL),
    new MeshBasicMaterial({
      map: createRadialGlowTexture('rgba(0,0,0,0.62)', 'rgba(0,0,0,0)'),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    })
  );
  shadowPlane.rotation.x = -Math.PI * 0.5;
  shadowPlane.position.y = 0.025;
  root.add(shadowPlane);

  // 4 Articulated Wheels (Lathe tires + distinct multi-spoke alloy rims + rotors/calipers)
  const wheelConfigs = [
    { name: 'FL', x: -spec.wheelX, z: spec.frontAxle, r: spec.frontR, w: spec.frontW, front: true },
    { name: 'FR', x:  spec.wheelX, z: spec.frontAxle, r: spec.frontR, w: spec.frontW, front: true },
    { name: 'RL', x: -spec.wheelX, z: spec.rearAxle,  r: spec.rearR,  w: spec.rearW,  front: false },
    { name: 'RR', x:  spec.wheelX, z: spec.rearAxle,  r: spec.rearR,  w: spec.rearW,  front: false },
  ];
  const wheelRefs = [];
  for (const cfg of wheelConfigs) {
    const sideSign = Math.sign(cfg.x);
    const rimR = cfg.r * 0.69;
    const steerPivot = new Group();
    steerPivot.position.set(cfg.x, cfg.r, cfg.z);

    const spinGroup = new Group();
    const tireMesh = new Mesh(createTireGeometry(cfg.r, cfg.w, rimR), tireMat);
    tireMesh.castShadow = true;
    tireMesh.receiveShadow = true;
    const rimMesh = new Mesh(createRimGeometry(rimR, cfg.w, sideSign, rimStyle), rimMat);
    rimMesh.castShadow = true;
    rimMesh.receiveShadow = true;
    const discGeo = new CylinderGeometry(rimR * 0.78, rimR * 0.78, 0.036, 18);
    discGeo.rotateZ(Math.PI * 0.5);
    const discMesh = new Mesh(discGeo, discMat);
    discMesh.position.x = sideSign * (cfg.w * 0.14);
    spinGroup.add(tireMesh, rimMesh, discMesh);

    const caliper = new Mesh(new BoxGeometry(0.095, 0.165, 0.125), caliperMat);
    caliper.position.set(sideSign * (cfg.w * 0.16), 0.03, cfg.front ? 0.14 : -0.14);

    steerPivot.add(spinGroup, caliper);
    root.add(steerPivot);
    wheelRefs.push({ ...cfg, steerPivot, spinGroup });
  }

  let triangleCount = 0;
  let meshCount = 0;
  root.traverse((obj) => {
    if (obj.isMesh && obj.geometry) {
      meshCount++;
      const g = obj.geometry;
      triangleCount += g.index ? g.index.count / 3 : (g.attributes.position?.count || 0) / 3;
    }
  });

  return {
    root,
    chassisPivot,
    paintMat,
    wheelRefs,
    brakeMats: [taillightMat],
    brakeGlows,
    exhaustGlows,
    setPaintColor: (hex) => paintMat.color.set(hex),
    stats: {
      triangles: Math.round(triangleCount),
      drawCalls: meshCount,
      bodyStyle,
    },
  };
}
