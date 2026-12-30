// Separate, replaceable Title Screen, Garage (Car Select), Map Select, Options, and Loading Bar module.
// Built cleanly with mouse + keyboard navigation (Tab / Arrow keys / Enter / Esc).

import { CAR_CATALOG } from './cars.js';
import { MAP_CATALOG } from './maps.js';
import { PAINT_PALETTE, QUALITY_PRESETS, TILT_CONFIG } from './config.js';

export function createTitleScreen(rootEl, callbacks) {
  let activePanel = 'title'; // 'title' | 'garage' | 'maps' | 'options' | 'hidden'
  let stateRef = null;

  rootEl.innerHTML = `
    <!-- Dimmed animated background title menu -->
    <section id="ts-title" class="ts-overlay" aria-label="Main Menu">
      <div class="ts-brand">
        <span class="ts-kicker" id="ts-map-kicker">Horizon Coast &middot; Golden Hour</span>
        <h1 class="ts-logo">HORIZON COAST</h1>
        <p class="ts-meta" id="ts-progress-label">0 Races Completed</p>
      </div>
      <nav class="ts-menu" aria-label="Title actions">
        <button type="button" class="ts-btn ts-btn-primary" data-action="start"><span>Start Race</span></button>
        <button type="button" class="ts-btn" data-action="garage"><span>Garage</span></button>
        <button type="button" class="ts-btn" data-action="maps"><span>Maps</span></button>
        <button type="button" class="ts-btn" data-action="options"><span>Options</span></button>
      </nav>
      <p class="ts-foot-hint">Arrows / Tab to navigate &middot; Enter to start &middot; Drag in Garage to rotate</p>
    </section>

    <!-- 3D Garage / Car Select overlay (center viewport stays clear for live turntable!) -->
    <section id="ts-garage" class="ts-overlay ts-garage is-hidden" aria-label="Garage Car Select">
      <div class="ts-side-panel ts-side-left">
        <h2 class="ts-panel-title">Garage</h2>
        <div class="ts-list" id="ts-car-list"></div>
      </div>
      <div class="ts-side-panel ts-side-right">
        <div class="ts-car-header">
          <span class="ts-class-tag" id="ts-car-class">Sports Sedan</span>
          <h3 class="ts-car-name" id="ts-car-name">Apex GT4</h3>
          <p class="ts-car-desc" id="ts-car-desc"></p>
        </div>
        <div class="ts-stats" id="ts-car-stats"></div>
        <div class="ts-palette-wrap">
          <span class="ts-sub-lbl">Paint Finish</span>
          <div class="ts-swatches" id="ts-swatches"></div>
        </div>
        <p class="ts-drag-hint">Drag to inspect 360&deg;</p>
        <div class="ts-panel-actions">
          <button type="button" class="ts-btn ts-btn-small" data-action="back"><span>Back</span></button>
          <button type="button" class="ts-btn ts-btn-primary ts-btn-small" id="ts-car-confirm"><span>Select</span></button>
        </div>
      </div>
    </section>

    <!-- Map Select overlay -->
    <section id="ts-maps" class="ts-overlay ts-center-panel is-hidden" aria-label="Map Select">
      <div class="ts-modal ts-modal-wide">
        <div class="ts-modal-head">
          <h2 class="ts-panel-title">Select Circuit</h2>
          <button type="button" class="ts-btn ts-btn-small" data-action="back"><span>Back</span></button>
        </div>
        <div class="ts-map-grid" id="ts-map-grid"></div>
      </div>
    </section>

    <!-- Options overlay -->
    <section id="ts-options" class="ts-overlay ts-center-panel is-hidden" aria-label="Options">
      <div class="ts-modal">
        <div class="ts-modal-head">
          <h2 class="ts-panel-title">Options</h2>
          <button type="button" class="ts-btn ts-btn-small" data-action="back"><span>Back</span></button>
        </div>
        <div class="ts-opt-row">
          <div>
            <div class="ts-opt-title">Audio</div>
            <div class="ts-opt-sub">Engine synth, tire screech, wind &amp; chimes</div>
          </div>
          <button type="button" class="ts-btn ts-btn-small" id="ts-opt-audio"><span>On</span></button>
        </div>
        <div class="ts-opt-row ts-opt-col">
          <div class="ts-opt-head">
            <div>
              <div class="ts-opt-title">Graphics Quality</div>
              <div class="ts-opt-sub" id="ts-opt-quality-sub">Low skips AO/Bloom/SMAA &middot; High doubles shadow resolution</div>
            </div>
            <button type="button" class="ts-btn ts-btn-small" id="ts-opt-auto-quality"><span>Auto: On</span></button>
          </div>
          <div class="ts-seg-row" id="ts-opt-quality"></div>
        </div>
        <div class="ts-opt-row ts-opt-col">
          <div class="ts-opt-head">
            <div>
              <div class="ts-opt-title">Mobile Steering</div>
              <div class="ts-opt-sub" id="ts-tilt-status">Tilt uses phone motion sensor in landscape; touch buttons fallback automatically</div>
            </div>
          </div>
          <div class="ts-seg-row" id="ts-opt-steer">
            <button type="button" class="ts-btn ts-btn-small" data-steer="tilt"><span>Tilt</span></button>
            <button type="button" class="ts-btn ts-btn-small" data-steer="buttons"><span>Touch Buttons</span></button>
          </div>
        </div>
        <div class="ts-opt-row ts-opt-col">
          <div class="ts-opt-head">
            <label class="ts-opt-title" for="ts-opt-sens">Tilt Sensitivity</label>
            <span class="ts-opt-badge" id="ts-opt-sens-val">Medium</span>
          </div>
          <input type="range" id="ts-opt-sens" class="ts-slider" min="1" max="3" step="1" value="2" aria-valuetext="Medium">
        </div>
        <div class="ts-opt-row">
          <div>
            <div class="ts-opt-title">Auto-Throttle (Touch)</div>
            <div class="ts-opt-sub">Automatically hold gas on phones/tablets; tap Brake or Drift anytime</div>
          </div>
          <button type="button" class="ts-btn ts-btn-small" id="ts-opt-autothrottle"><span>Off</span></button>
        </div>
      </div>
    </section>

    <!-- Map Loading Bar overlay -->
    <section id="ts-loading" class="ts-overlay ts-loading is-hidden" role="status" aria-live="polite">
      <div class="ts-loading-card">
        <span class="ts-kicker" id="ts-load-map-name">Loading Circuit</span>
        <div class="ts-load-track">
          <div class="ts-load-fill" id="ts-load-fill"></div>
        </div>
        <p class="ts-load-text" id="ts-load-text">Preparing track…</p>
      </div>
    </section>
  `;

  const panels = {
    title: rootEl.querySelector('#ts-title'),
    garage: rootEl.querySelector('#ts-garage'),
    maps: rootEl.querySelector('#ts-maps'),
    options: rootEl.querySelector('#ts-options'),
    loading: rootEl.querySelector('#ts-loading'),
  };

  const mapKicker = rootEl.querySelector('#ts-map-kicker');
  const progressLabel = rootEl.querySelector('#ts-progress-label');
  const carListEl = rootEl.querySelector('#ts-car-list');
  const carClassEl = rootEl.querySelector('#ts-car-class');
  const carNameEl = rootEl.querySelector('#ts-car-name');
  const carDescEl = rootEl.querySelector('#ts-car-desc');
  const carStatsEl = rootEl.querySelector('#ts-car-stats');
  const swatchesEl = rootEl.querySelector('#ts-swatches');
  const carConfirmBtn = rootEl.querySelector('#ts-car-confirm');
  const mapGridEl = rootEl.querySelector('#ts-map-grid');
  const optAudioBtn = rootEl.querySelector('#ts-opt-audio');
  const optAutoQualBtn = rootEl.querySelector('#ts-opt-auto-quality');
  const optQualityEl = rootEl.querySelector('#ts-opt-quality');
  const optQualitySubEl = rootEl.querySelector('#ts-opt-quality-sub');
  const optSteerBtns = [...rootEl.querySelectorAll('#ts-opt-steer button')];
  const tiltStatusEl = rootEl.querySelector('#ts-tilt-status');
  const optSensSlider = rootEl.querySelector('#ts-opt-sens');
  const optSensVal = rootEl.querySelector('#ts-opt-sens-val');
  const optAutoThrottleBtn = rootEl.querySelector('#ts-opt-autothrottle');
  const loadMapNameEl = rootEl.querySelector('#ts-load-map-name');
  const loadFillEl = rootEl.querySelector('#ts-load-fill');
  const loadTextEl = rootEl.querySelector('#ts-load-text');

  let previewCarId = null;

  function showPanel(name) {
    activePanel = name;
    for (const [k, el] of Object.entries(panels)) {
      el.classList.toggle('is-hidden', k !== name);
    }
    callbacks.onPanelChange?.(name);
    if (name === 'title') {
      const startBtn = panels.title.querySelector('[data-action="start"]');
      setTimeout(() => startBtn?.focus({ preventScroll: true }), 40);
    }
  }

  function renderGarage() {
    if (!stateRef) return;
    const { completedRaces, selectedCarId, selectedColor } = stateRef;
    if (!previewCarId) previewCarId = selectedCarId;

    carListEl.innerHTML = '';
    for (const car of CAR_CATALOG) {
      const unlocked = completedRaces >= car.racesRequired;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ts-item-btn${car.id === previewCarId ? ' is-selected' : ''}${!unlocked ? ' is-locked' : ''}`;
      btn.innerHTML = `
        <span class="ts-item-name">${car.name}</span>
        <span class="ts-item-sub">${unlocked ? car.classLabel : `Locked · ${car.racesRequired} race${car.racesRequired === 1 ? '' : 's'}`}</span>
      `;
      btn.addEventListener('click', () => {
        previewCarId = car.id;
        callbacks.onPreviewCar?.(car.id, selectedColor);
        renderGarage();
      });
      carListEl.appendChild(btn);
    }

    const activeCar = CAR_CATALOG.find((c) => c.id === previewCarId) || CAR_CATALOG[0];
    const unlocked = completedRaces >= activeCar.racesRequired;
    carClassEl.textContent = activeCar.classLabel;
    carNameEl.textContent = activeCar.name;
    carDescEl.textContent = activeCar.description;

    const statRows = [
      ['Top Speed', activeCar.displayStats.speed, `${Math.round(activeCar.handling.topSpeedMps * 3.6)} km/h`],
      ['Acceleration', activeCar.displayStats.accel, `${Math.round(activeCar.handling.accel * 100)}%`],
      ['Grip', activeCar.displayStats.grip, `${Math.round(activeCar.handling.grip * 100)}%`],
      ['Mass', activeCar.displayStats.weight, `${activeCar.handling.mass} kg`],
    ];
    carStatsEl.innerHTML = statRows.map(([lbl, pct, val]) => `
      <div class="ts-stat">
        <div class="ts-stat-top"><span>${lbl}</span><span>${val}</span></div>
        <div class="ts-stat-bar"><div class="ts-stat-fill" style="width:${pct}%"></div></div>
      </div>
    `).join('');

    swatchesEl.innerHTML = '';
    for (const sw of PAINT_PALETTE) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `ts-swatch${sw.hex.toLowerCase() === selectedColor.toLowerCase() ? ' is-selected' : ''}`;
      b.style.backgroundColor = sw.hex;
      b.title = sw.name;
      b.setAttribute('aria-label', `Paint ${sw.name}`);
      b.addEventListener('click', () => {
        callbacks.onSelectColor?.(sw.hex);
        renderGarage();
      });
      swatchesEl.appendChild(b);
    }

    carConfirmBtn.disabled = !unlocked;
    carConfirmBtn.querySelector('span').textContent = unlocked
      ? (activeCar.id === selectedCarId ? 'Selected' : 'Select Car')
      : `Need ${activeCar.racesRequired} Race${activeCar.racesRequired === 1 ? '' : 's'}`;
  }

  function renderMaps() {
    if (!stateRef) return;
    const { completedRaces, selectedMapId } = stateRef;
    mapGridEl.innerHTML = '';
    for (const m of MAP_CATALOG) {
      const unlocked = completedRaces >= m.racesRequired;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `ts-map-card${m.id === selectedMapId ? ' is-selected' : ''}${!unlocked ? ' is-locked' : ''}`;
      card.style.setProperty('--map-accent', m.accent);
      card.innerHTML = `
        <span class="ts-map-accent"></span>
        <span class="ts-map-tod">${m.timeOfDay}</span>
        <span class="ts-map-name">${m.name}</span>
        <span class="ts-map-sub">${m.subtitle}</span>
        <span class="ts-map-badge">${
          unlocked
            ? (m.id === selectedMapId ? 'Active Circuit' : 'Select Circuit')
            : `Locked · Complete ${m.racesRequired} race${m.racesRequired === 1 ? '' : 's'}`
        }</span>
      `;
      card.disabled = !unlocked;
      card.addEventListener('click', () => {
        if (!unlocked) return;
        callbacks.onSelectMap?.(m.id);
      });
      mapGridEl.appendChild(card);
    }
  }

  function syncSliderVisual() {
    optSensSlider.style.setProperty('--attr-min', optSensSlider.min || '1');
    optSensSlider.style.setProperty('--attr-max', optSensSlider.max || '3');
    optSensSlider.style.setProperty('--control-value', optSensSlider.value);
    const lbl = TILT_CONFIG.sensitivityLabels[Number(optSensSlider.value)] || 'Medium';
    optSensVal.textContent = lbl;
    optSensSlider.setAttribute('aria-valuetext', lbl);
  }

  function renderOptions() {
    if (!stateRef) return;
    optAudioBtn.querySelector('span').textContent = stateRef.muted ? 'Off' : 'On';
    const autoOn = stateRef.autoQuality !== false;
    optAutoQualBtn.classList.toggle('is-active', autoOn);
    optAutoQualBtn.querySelector('span').textContent = autoOn ? 'Auto: On' : 'Auto: Off';
    const scalePct = Math.round((stateRef.resScale ?? 1) * 100);
    optQualitySubEl.textContent = autoOn
      ? `Active: ${(QUALITY_PRESETS[stateRef.quality]?.label || 'Medium')} (${scalePct}% scale) — adapts to hold 60 FPS`
      : `Manual override: ${(QUALITY_PRESETS[stateRef.quality]?.label || 'Medium')} (${scalePct}% scale)`;

    optQualityEl.innerHTML = '';
    for (const [key, preset] of Object.entries(QUALITY_PRESETS)) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `ts-btn ts-btn-small${stateRef.quality === key ? ' is-active' : ''}`;
      b.innerHTML = `<span>${preset.label}</span>`;
      b.addEventListener('click', () => {
        callbacks.onSelectQuality?.(key);
        renderOptions();
      });
      optQualityEl.appendChild(b);
    }

    const mode = stateRef.steeringMode || 'buttons';
    for (const b of optSteerBtns) {
      b.classList.toggle('is-active', b.dataset.steer === mode);
    }
    if (stateRef.tiltStatusText) tiltStatusEl.textContent = stateRef.tiltStatusText;
    optSensSlider.value = String(stateRef.tiltSensitivity || 2);
    syncSliderVisual();
    const atOn = Boolean(stateRef.autoThrottle);
    optAutoThrottleBtn.classList.toggle('is-active', atOn);
    optAutoThrottleBtn.querySelector('span').textContent = atOn ? 'On' : 'Off';
  }

  function sync(nextState) {
    stateRef = nextState;
    const map = MAP_CATALOG.find((m) => m.id === nextState.selectedMapId) || MAP_CATALOG[0];
    mapKicker.textContent = `${map.name} · ${map.timeOfDay}`;
    progressLabel.textContent = `${nextState.completedRaces} Race${nextState.completedRaces === 1 ? '' : 's'} Completed`;
    if (activePanel === 'garage') renderGarage();
    if (activePanel === 'maps') renderMaps();
    if (activePanel === 'options') renderOptions();
  }

  // Wire menu buttons
  rootEl.querySelectorAll('[data-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.action;
      if (act === 'start') callbacks.onStart?.();
      if (act === 'garage') { previewCarId = stateRef?.selectedCarId; showPanel('garage'); renderGarage(); }
      if (act === 'maps') { showPanel('maps'); renderMaps(); }
      if (act === 'options') { showPanel('options'); renderOptions(); }
      if (act === 'back') {
        if (activePanel === 'garage' && stateRef) {
          callbacks.onPreviewCar?.(stateRef.selectedCarId, stateRef.selectedColor);
        }
        showPanel('title');
      }
    });
  });

  carConfirmBtn.addEventListener('click', () => {
    if (!stateRef) return;
    const car = CAR_CATALOG.find((c) => c.id === previewCarId);
    if (car && stateRef.completedRaces >= car.racesRequired) {
      callbacks.onSelectCar?.(car.id);
      renderGarage();
    }
  });

  optAudioBtn.addEventListener('click', () => {
    callbacks.onToggleAudio?.();
    renderOptions();
  });

  optAutoQualBtn.addEventListener('click', () => {
    callbacks.onToggleAutoQuality?.();
    renderOptions();
  });

  for (const b of optSteerBtns) {
    b.addEventListener('click', () => {
      callbacks.onSelectSteeringMode?.(b.dataset.steer);
      renderOptions();
    });
  }

  optSensSlider.addEventListener('input', () => {
    syncSliderVisual();
    callbacks.onChangeTiltSensitivity?.(Number(optSensSlider.value));
  });

  optAutoThrottleBtn.addEventListener('click', () => {
    callbacks.onToggleAutoThrottle?.();
    renderOptions();
  });

  // Keyboard navigation for Title Menu (Arrows / Enter / Esc)
  window.addEventListener('keydown', (e) => {
    if (activePanel === 'hidden' || activePanel === 'loading') return;
    if (e.code === 'Escape' && activePanel !== 'title') {
      e.preventDefault();
      if (activePanel === 'garage' && stateRef) {
        callbacks.onPreviewCar?.(stateRef.selectedCarId, stateRef.selectedColor);
      }
      showPanel('title');
      return;
    }
    if (activePanel === 'title') {
      const items = [...panels.title.querySelectorAll('button')];
      const idx = items.indexOf(document.activeElement);
      if (e.code === 'ArrowDown' || e.code === 'ArrowRight') {
        e.preventDefault();
        items[(idx + 1 + items.length) % items.length]?.focus();
      } else if (e.code === 'ArrowUp' || e.code === 'ArrowLeft') {
        e.preventDefault();
        items[(idx - 1 + items.length) % items.length]?.focus();
      } else if (e.code === 'Enter') {
        if (idx === -1) {
          e.preventDefault();
          callbacks.onStart?.();
        }
      }
    }
  });

  return {
    sync,
    show: showPanel,
    hide: () => showPanel('hidden'),
    getActivePanel: () => activePanel,
    setLoading: (visible, mapName = '', pct = 0, text = '') => {
      if (visible) {
        showPanel('loading');
        loadMapNameEl.textContent = mapName;
        loadFillEl.style.width = `${Math.round(pct * 100)}%`;
        loadTextEl.textContent = text;
      } else if (activePanel === 'loading') {
        showPanel('title');
      }
    },
  };
}
