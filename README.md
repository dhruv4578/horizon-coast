# Horizon Coast — 3D Browser Racing Game

3D browser racing game built with **Three.js (WebGPU with WebGL2 fallback)**, **Vite**, vanilla ES modules, procedural cars & maps, AI rival cars, Web Audio synthesis, and mobile tilt/touch controls.

## Features
- **Graphics**: Three.js `0.188.0` `WebGPURenderer` (auto WebGL2 fallback), `CSMShadowNode` directional shadows, procedural PBR materials with Sobel normal maps, ACES Filmic tone mapping, sRGB output, and adaptive post-processing (`GTAONode` + subtle `BloomNode` + `SMAANode`).
- **Procedural Cars & Maps**: 4 procedural car designs (`src/carBuilder.js`, zero external GLBs) and 5 ~1.5 × 1.5 km circuits (`src/maps.js`, `src/track.js`) with async chunked loading.
- **AI Rivals**: 3 equal-physics rival cars (`src/ai/rivalDriver.js`, `src/vehicle.js`) on a staggered starting grid with `3, 2, 1, GO!` countdown, overtaking, side-by-side courtesy, dual-circle collisions, live position tracking, and final standings.
- **Desktop & Mobile**: Keyboard controls (`WASD`/Arrows, `Space` drift, `C` camera, `R` reset, `M` mute), automatic device quality presets (`Low` phone / `Medium` tablet / `High` desktop), adaptive quality scaling, landscape `DeviceOrientation` tilt steering (with iOS permission & auto-fallback to multi-touch buttons), `Auto-Throttle`, and portrait rotate overlay.
- **Optional HDR Placeholder**: Add an equirectangular `.hdr` at `public/assets/env/sunset_coast.hdr` (e.g., from [Poly Haven HDRIs](https://polyhaven.com/hdris), CC0 1.0 Public Domain). Without it, the app generates a procedural sky PMREM fallback.

## Run Locally
```bash
npm install
npm run dev
```

## Production Build
```bash
npm run build
npm run preview
```

## Deploy as a Website
- **GitHub Pages (included workflow)**: Push to `main`, then open **Settings → Pages** and set **Source** to **GitHub Actions**. The workflow at `.github/workflows/deploy-pages.yml` builds and publishes `dist/` automatically over HTTPS. (`vite.config.js` uses `base: './'` so assets resolve cleanly under a repository subpath.)
- **Vercel / Netlify**: Connect the GitHub repository; build command `npm run build`, output directory `dist`.

## Test on a Phone (HTTPS required for Motion Sensors)
```bash
npx vite --host
```
Expose your local dev server over HTTPS (for example using `ngrok http 5173` or `@vitejs/plugin-basic-ssl`), open the HTTPS URL on your phone, tap **Start Race**, and allow motion/orientation access when prompted.
