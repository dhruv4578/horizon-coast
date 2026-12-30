// Procedural Canvas PBR Texture Generators (PLACEHOLDERS — zero external image assets required).
// Parameterized per map theme so every circuit has cohesive asphalt, curbs, gravel, and night facades.

import {
  CanvasTexture,
  ClampToEdgeWrapping,
  NoColorSpace,
  RepeatWrapping,
  SRGBColorSpace,
} from 'three/webgpu';
import { clamp, mulberry32 } from './utils.js';

function heightToNormalTexture(heights, w, h, strength, wrapS, wrapT, maxAniso) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h);
  const data = img.data;

  const sample = (x, y) => {
    const sx = wrapS === RepeatWrapping ? ((x % w) + w) % w : clamp(x, 0, w - 1);
    const sy = wrapT === RepeatWrapping ? ((y % h) + h) % h : clamp(y, 0, h - 1);
    return heights[sy * w + sx];
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = sample(x - 1, y - 1);
      const t  = sample(x,     y - 1);
      const tr = sample(x + 1, y - 1);
      const l  = sample(x - 1, y);
      const r  = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b  = sample(x,     y + 1);
      const br = sample(x + 1, y + 1);

      const dx = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const dy = (bl + 2 * b + br) - (tl + 2 * t + tr);
      let nx = -dx * strength;
      let ny = -dy * strength;
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;

      const idx = (y * w + x) * 4;
      data[idx]     = Math.round((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new CanvasTexture(c);
  tex.wrapS = wrapS;
  tex.wrapT = wrapT;
  tex.colorSpace = NoColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

export function createAsphaltPBR(maxAniso, roadCfg = {}) {
  const {
    asphaltColor = '#33363d',
    centerLineColor = '#f2be5c',
    edgeLineColor = '#e7e1d4',
  } = roadCfg;
  const w = 512, h = 512;
  const rand = mulberry32(1337);

  const colorC = document.createElement('canvas');
  colorC.width = w; colorC.height = h;
  const cctx = colorC.getContext('2d');

  const roughC = document.createElement('canvas');
  roughC.width = w; roughC.height = h;
  const rctx = roughC.getContext('2d');
  const heights = new Float32Array(w * h);

  cctx.fillStyle = asphaltColor;
  cctx.fillRect(0, 0, w, h);
  rctx.fillStyle = '#c8c8c8';
  rctx.fillRect(0, 0, w, h);

  const drawTrackWear = (cx, width) => {
    const g = cctx.createLinearGradient(cx - width, 0, cx + width, 0);
    g.addColorStop(0, 'rgba(14,15,20,0)');
    g.addColorStop(0.5, 'rgba(14,15,20,0.34)');
    g.addColorStop(1, 'rgba(14,15,20,0)');
    cctx.fillStyle = g;
    cctx.fillRect(cx - width, 0, width * 2, h);

    const gr = rctx.createLinearGradient(cx - width, 0, cx + width, 0);
    gr.addColorStop(0, 'rgba(80,80,80,0)');
    gr.addColorStop(0.5, 'rgba(80,80,80,0.72)');
    gr.addColorStop(1, 'rgba(80,80,80,0)');
    rctx.fillStyle = gr;
    rctx.fillRect(cx - width, 0, width * 2, h);
  };
  drawTrackWear(w * 0.24, 34);
  drawTrackWear(w * 0.36, 34);
  drawTrackWear(w * 0.64, 34);
  drawTrackWear(w * 0.76, 34);

  const cImg = cctx.getImageData(0, 0, w, h);
  const rImg = rctx.getImageData(0, 0, w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const fine = rand() - 0.5;
      const sparkle = rand() > 0.990 ? 18 : 0;
      const coarse = Math.sin(x * 0.05 + y * 0.03) * 0.06 + Math.cos(x * 0.025 - y * 0.07) * 0.06;

      cImg.data[i]     = clamp(cImg.data[i] + fine * 22 + sparkle * 0.85, 0, 255);
      cImg.data[i + 1] = clamp(cImg.data[i + 1] + fine * 22 + sparkle * 0.82, 0, 255);
      cImg.data[i + 2] = clamp(cImg.data[i + 2] + fine * 22 + sparkle * 0.78, 0, 255);

      const rv = clamp(rImg.data[i] + fine * 24 - (sparkle ? 48 : 0), 118, 240);
      rImg.data[i] = rImg.data[i + 1] = rImg.data[i + 2] = rv;
      heights[y * w + x] = 0.5 + fine * 0.14 + coarse * 0.10 + (sparkle ? 0.06 : 0);
    }
  }
  cctx.putImageData(cImg, 0, 0);
  rctx.putImageData(rImg, 0, 0);

  cctx.fillStyle = 'rgba(18, 19, 22, 0.30)';
  cctx.fillRect(w * 0.5 - 2, 0, 4, h);
  rctx.fillStyle = 'rgba(92, 92, 92, 0.55)';
  rctx.fillRect(w * 0.5 - 2, 0, 4, h);

  cctx.fillStyle = edgeLineColor;
  cctx.fillRect(16, 0, 10, h);
  cctx.fillRect(w - 26, 0, 10, h);
  rctx.fillStyle = '#757575';
  rctx.fillRect(16, 0, 10, h);
  rctx.fillRect(w - 26, 0, 10, h);

  cctx.fillStyle = centerLineColor;
  cctx.fillRect(w * 0.5 - 5, 48, 10, 190);
  cctx.fillRect(w * 0.5 - 5, 304, 10, 190);
  rctx.fillStyle = '#6b6b6b';
  rctx.fillRect(w * 0.5 - 5, 48, 10, 190);
  rctx.fillRect(w * 0.5 - 5, 304, 10, 190);

  const map = new CanvasTexture(colorC);
  map.wrapS = ClampToEdgeWrapping;
  map.wrapT = RepeatWrapping;
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = maxAniso;

  const roughnessMap = new CanvasTexture(roughC);
  roughnessMap.wrapS = ClampToEdgeWrapping;
  roughnessMap.wrapT = RepeatWrapping;
  roughnessMap.colorSpace = NoColorSpace;
  roughnessMap.anisotropy = maxAniso;

  const normalMap = heightToNormalTexture(heights, w, h, 0.36, ClampToEdgeWrapping, RepeatWrapping, maxAniso);
  return { map, roughnessMap, normalMap };
}

export function createCurbPBR(maxAniso, roadCfg = {}) {
  const { curbA = '#cc2929', curbB = '#efeae0' } = roadCfg;
  const w = 128, h = 256;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.fillStyle = curbA;
  ctx.fillRect(0, 0, w, h / 2);
  ctx.fillStyle = curbB;
  ctx.fillRect(0, h / 2, w, h / 2);
  ctx.fillStyle = 'rgba(20,20,22,0.18)';
  ctx.fillRect(0, 0, 24, h);

  const heights = new Float32Array(w * h);
  const rand = mulberry32(991);
  for (let y = 0; y < h; y++) {
    const rib = Math.sin((y / 16) * Math.PI * 2) * 0.32;
    for (let x = 0; x < w; x++) heights[y * w + x] = 0.5 + rib + (rand() - 0.5) * 0.08;
  }

  const map = new CanvasTexture(c);
  map.wrapS = ClampToEdgeWrapping;
  map.wrapT = RepeatWrapping;
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = maxAniso;

  const normalMap = heightToNormalTexture(heights, w, h, 1.9, ClampToEdgeWrapping, RepeatWrapping, maxAniso);
  return { map, normalMap };
}

export function createGravelPBR(maxAniso, roadCfg = {}) {
  const { gravelColor = '#7e705c' } = roadCfg;
  const w = 256, h = 256;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const rand = mulberry32(808);
  ctx.fillStyle = gravelColor;
  ctx.fillRect(0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  const heights = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const n = rand() - 0.5;
    const p = i * 4;
    img.data[p]     = clamp(img.data[p] + n * 44, 0, 255);
    img.data[p + 1] = clamp(img.data[p + 1] + n * 40, 0, 255);
    img.data[p + 2] = clamp(img.data[p + 2] + n * 34, 0, 255);
    heights[i] = 0.5 + n * 0.35;
  }
  ctx.putImageData(img, 0, 0);

  const map = new CanvasTexture(c);
  map.wrapS = RepeatWrapping;
  map.wrapT = RepeatWrapping;
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = maxAniso;

  const normalMap = heightToNormalTexture(heights, w, h, 0.72, RepeatWrapping, RepeatWrapping, maxAniso);
  return { map, normalMap };
}

export function createGuardrailPBR(maxAniso) {
  const w = 256, h = 128;
  const rand = mulberry32(5521);
  const roughC = document.createElement('canvas');
  roughC.width = w; roughC.height = h;
  const rctx = roughC.getContext('2d');
  const rImg = rctx.createImageData(w, h);
  const heights = new Float32Array(w * h);

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    const wave = Math.cos(v * Math.PI * 2 * 1.5) * 0.42;
    const streak = (rand() - 0.5) * 14;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const p = i * 4;
      heights[i] = 0.5 + wave + Math.sin(x * 0.04 + y * 0.6) * 0.04 + (rand() - 0.5) * 0.04;
      const rv = clamp(72 + streak + (rand() - 0.5) * 26 + (v > 0.42 && v < 0.58 ? 28 : 0), 42, 148);
      rImg.data[p] = rImg.data[p + 1] = rImg.data[p + 2] = rv;
      rImg.data[p + 3] = 255;
    }
  }
  rctx.putImageData(rImg, 0, 0);

  const roughnessMap = new CanvasTexture(roughC);
  roughnessMap.wrapS = RepeatWrapping;
  roughnessMap.wrapT = ClampToEdgeWrapping;
  roughnessMap.colorSpace = NoColorSpace;
  roughnessMap.anisotropy = maxAniso;

  const normalMap = heightToNormalTexture(heights, w, h, 2.0, RepeatWrapping, ClampToEdgeWrapping, maxAniso);
  return { roughnessMap, normalMap };
}

/** Procedural lit skyscraper window facade for Neon Harbor night city towers. */
export function createCityFacadeTextures(maxAniso) {
  const w = 256, h = 512;
  const rand = mulberry32(9001);
  const colC = document.createElement('canvas');
  colC.width = w; colC.height = h;
  const ctx = colC.getContext('2d');

  const emC = document.createElement('canvas');
  emC.width = w; emC.height = h;
  const ectx = emC.getContext('2d');

  ctx.fillStyle = '#181c28';
  ctx.fillRect(0, 0, w, h);
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, w, h);

  const palette = ['#ffe2a8', '#fff4dc', '#5ee6ff', '#ff5cc2', '#8dbbff'];
  for (let y = 10; y < h - 10; y += 16) {
    for (let x = 8; x < w - 8; x += 14) {
      const lit = rand() > 0.42;
      if (lit) {
        const c = palette[Math.floor(rand() * palette.length)];
        ctx.fillStyle = c;
        ectx.fillStyle = c;
        ectx.fillRect(x, y, 8, 9);
      } else {
        ctx.fillStyle = '#202636';
      }
      ctx.fillRect(x, y, 8, 9);
    }
  }
  const map = new CanvasTexture(colC);
  map.wrapS = RepeatWrapping; map.wrapT = RepeatWrapping;
  map.colorSpace = SRGBColorSpace; map.anisotropy = maxAniso;

  const emissiveMap = new CanvasTexture(emC);
  emissiveMap.wrapS = RepeatWrapping; emissiveMap.wrapT = RepeatWrapping;
  emissiveMap.colorSpace = SRGBColorSpace; emissiveMap.anisotropy = maxAniso;
  return { map, emissiveMap };
}

export function createTerrainDetailTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const ctx = c.getContext('2d');
  const rand = mulberry32(4242);
  ctx.fillStyle = '#e5e5e5';
  ctx.fillRect(0, 0, 256, 256);
  const img = ctx.getImageData(0, 0, 256, 256);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = clamp(216 + (rand() - 0.5) * 52, 165, 255);
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new CanvasTexture(c);
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.repeat.set(42, 42);
  return tex;
}

export function createCheckeredTexture(maxAniso) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const ctx = c.getContext('2d');
  const cols = 16, rows = 4;
  const cw = c.width / cols, ch = c.height / rows;
  for (let r = 0; r < rows; r++) {
    for (let k = 0; k < cols; k++) {
      ctx.fillStyle = (r + k) % 2 === 0 ? '#f4f0e8' : '#1b1d22';
      ctx.fillRect(k * cw, r * ch, cw, ch);
    }
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

export function createBannerTexture(maxAniso, titleText = 'HORIZON COAST', accent = '#ffbe61') {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 160;
  const ctx = c.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 1024, 0);
  grad.addColorStop(0, '#181a2a');
  grad.addColorStop(0.5, '#2b1e34');
  grad.addColorStop(1, '#181a2a');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 160);
  const stripe = ctx.createLinearGradient(0, 0, 1024, 0);
  stripe.addColorStop(0, accent);
  stripe.addColorStop(0.5, '#ffffff');
  stripe.addColorStop(1, accent);
  ctx.fillStyle = stripe;
  ctx.fillRect(0, 0, 1024, 14);
  ctx.fillRect(0, 146, 1024, 14);
  ctx.fillStyle = '#fff3de';
  ctx.font = 'italic 900 68px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(titleText.toUpperCase(), 512, 82);
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

export function createChevronTexture(maxAniso, arrowColor = '#ffbf47') {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#1d1f26';
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = arrowColor;
  ctx.lineWidth = 22;
  ctx.lineCap = 'square';
  ctx.beginPath();
  ctx.moveTo(42, 20);
  ctx.lineTo(86, 64);
  ctx.lineTo(42, 108);
  ctx.stroke();
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

export function createRadialGlowTexture(innerRgba, outerRgba) {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  g.addColorStop(0, innerRgba);
  g.addColorStop(0.35, innerRgba.replace(/,[^,]+\)$/, ',0.45)'));
  g.addColorStop(1, outerRgba);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}
