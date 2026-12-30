# HDR Environment Maps (`/assets/env/`)

Place an equirectangular `.hdr` environment map at:

```
public/assets/env/sunset_coast.hdr
```

Vite serves it at `/assets/env/sunset_coast.hdr`.

- Loaded with `HDRLoader` (`three/addons/loaders/HDRLoader.js`, which replaced the deprecated `RGBELoader` in Three.js r180+).
- If this file is missing, the app falls back to a procedural sunset PMREM environment generated from the sky dome and displays a clearly labeled placeholder notice.
- Suggested free HDR source:
  - **Poly Haven HDRIs** (e.g. *Kloppenheim 06 (Pure Sky)* or *Syferfontein 0d Clear* at 1K/2K `.hdr` for fast load on laptops) — https://polyhaven.com/hdris (**CC0 1.0 Public Domain**, free for commercial and personal use, no attribution required).
