import {
  ACESFilmicToneMapping,
  CircleGeometry,
  Color,
  DirectionalLight,
  EquirectangularReflectionMapping,
  FogExp2,
  HemisphereLight,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PCFShadowMap,
  PMREMGenerator,
  PerspectiveCamera,
  RenderPipeline,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  Vector3,
  WebGPURenderer,
} from 'three/webgpu';
import { builtinAOContext, mrt, normalView, pass, screenUV } from 'three/tsl';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { smaa } from 'three/addons/tsl/display/SMAANode.js';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';

import {
  ASSETS,
  CAM_MODES,
  FIXED_DT,
  GUARDRAIL_OFFSET,
  IDLE_RPM,
  MAX_FRAME_DT,
  REDLINE_RPM,
  ROAD_HALF,
  TOTAL_LAPS,
} from './constants.js';
import { QUALITY_PRESETS, RACE_CONFIG, RIVAL_PRESETS, SAVE_KEY } from './config.js';
import { CAR_CATALOG, getCarById } from './cars.js';
import { MAP_CATALOG, getMapById } from './maps.js';
import { clamp, disposeObjectTree, formatTime, lerp } from './utils.js';
import { buildMapAsync, createMapSkyMaterial, queryTrackAt } from './track.js';
import { createCar } from './carBuilder.js';
import { createEffectsSystem } from './effects.js';
import { createSoundEngine } from './audio.js';
import { createTitleScreen } from './titleScreen.js';
import {
  createVehicleState,
  ordinal,
  placeVehicleAtTrackOffset,
  resolveCarCollisions,
  sortStandings,
  stepVehiclePhysics,
} from './vehicle.js';
import { computeRivalControls } from './ai/rivalDriver.js';
import {
  createAdaptiveQuality,
  createTiltController,
  detectDeviceProfile,
  isPortraitViewport,
  lockLandscapeOrientation,
  unlockOrientation,
} from './mobile.js';

const deviceProfile = detectDeviceProfile();
if (deviceProfile.isTouch) {
  document.documentElement.classList.add('has-touch');
}

function loadSave() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return {};
}
const saved = loadSave();
const unlockAllPreview = new URLSearchParams(window.location.search).get('unlockAll') === '1';
const progress = {
  completedRaces: Number.isFinite(saved.completedRaces) ? saved.completedRaces : 0,
  selectedCarId: saved.selectedCarId || 'apex-sedan',
  selectedColor: saved.selectedColor || getCarById(saved.selectedCarId || 'apex-sedan').defaultColor,
  selectedMapId: saved.selectedMapId || 'horizon-coast',
  quality: QUALITY_PRESETS[saved.quality] ? saved.quality : deviceProfile.defaultQuality,
  autoQuality: saved.autoQuality !== undefined ? Boolean(saved.autoQuality) : true,
  steeringMode: saved.steeringMode === 'tilt' || saved.steeringMode === 'buttons'
    ? saved.steeringMode
    : (deviceProfile.isTouch ? 'tilt' : 'buttons'),
  tiltSensitivity: [1, 2, 3].includes(saved.tiltSensitivity) ? saved.tiltSensitivity : 2,
  autoThrottle: Boolean(saved.autoThrottle),
  muted: Boolean(saved.muted),
};
let activeResScale = 1.0;
let tiltStatusText = deviceProfile.isTouch
  ? 'Tilt uses your device motion sensor in landscape; touch buttons fallback automatically'
  : 'Tilt is active on touch phones & tablets (desktop always keeps keyboard controls)';
function persistSave() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(progress)); } catch { /* ignore */ }
}
function getUiState() {
  return {
    ...progress,
    completedRaces: unlockAllPreview ? 99 : progress.completedRaces,
    resScale: activeResScale,
    tiltStatusText,
  };
}

// DOM refs
const canvas = document.getElementById('game-canvas');
const minimapCanvas = document.getElementById('minimap-canvas');
const minimapCtx = minimapCanvas.getContext('2d');
const backendPill = document.getElementById('backend-pill');
const assetBanner = document.getElementById('asset-banner');
const titleRoot = document.getElementById('title-root');
const finishScreen = document.getElementById('finish-screen');
const finUnlockNote = document.getElementById('fin-unlock-note');
const finPosEl = document.getElementById('fin-pos');
const finStandingsBody = document.getElementById('fin-standings-body');
const hudEl = document.getElementById('hud');
const btnMenu = document.getElementById('btn-menu');
const btnFinMenu = document.getElementById('btn-fin-menu');
const btnRestart = document.getElementById('btn-restart');
const btnCam = document.getElementById('btn-cam');
const camLabel = document.getElementById('cam-label');
const btnRecenter = document.getElementById('btn-recenter');
const btnReset = document.getElementById('btn-reset');
const tiltNeedle = document.getElementById('tilt-needle');
const touchGasLabel = document.getElementById('touch-gas-label');
const btnMute = document.getElementById('btn-mute');
const iconSoundOn = document.getElementById('icon-sound-on');
const iconSoundOff = document.getElementById('icon-sound-off');
const keyHints = document.getElementById('key-hints');
const hudPos = document.getElementById('hud-pos');
const hudLap = document.getElementById('hud-lap');
const hudTime = document.getElementById('hud-time');
const hudBest = document.getElementById('hud-best');
const hudDriftTotal = document.getElementById('hud-drift-total');
const raceNotice = document.getElementById('race-notice');
const countdownEl = document.getElementById('countdown-display');
const speedValue = document.getElementById('speed-value');
const gearValue = document.getElementById('gear-value');
const rpmTrack = document.getElementById('rpm-track');
const driftPopup = document.getElementById('drift-popup');
const driftLabel = document.getElementById('drift-label');
const driftPointsEl = document.getElementById('drift-points');
const driftMultEl = document.getElementById('drift-mult');
const finTotalTime = document.getElementById('fin-total-time');
const finBestLap = document.getElementById('fin-best-lap');
const finDriftScore = document.getElementById('fin-drift-score');

const rpmSegs = [];
for (let i = 0; i < 16; i++) {
  const seg = document.createElement('div');
  seg.className = 'rpm-seg';
  rpmTrack.appendChild(seg);
  rpmSegs.push(seg);
}

let envHdrLoaded = false;
function renderAssetBanner() {
  if (!envHdrLoaded && currentMapConfig?.id === 'horizon-coast') {
    assetBanner.classList.remove('is-hidden');
    assetBanner.innerHTML = `Placeholder IBL: add <code>public${ASSETS.envHdr}</code>`;
  } else {
    assetBanner.classList.add('is-hidden');
    assetBanner.innerHTML = '';
  }
}

let currentMapConfig = getMapById(progress.selectedMapId);
let currentCarDef = getCarById(progress.selectedCarId);

async function init() {
  const renderer = new WebGPURenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  try {
    await renderer.init();
  } catch (err) {
    document.getElementById('load-error').classList.remove('is-hidden');
    document.getElementById('load-error-msg').textContent = `Neither WebGPU nor WebGL2 could be initialized: ${err?.message || err}`;
    throw err;
  }

  backendPill.textContent = renderer.backend?.isWebGPUBackend ? 'WebGPU' : 'WebGL2 Fallback';
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  const maxAniso = Math.min(renderer.getMaxAnisotropy?.() ?? 4, 8);
  const scene = new Scene();
  scene.fog = new FogExp2(currentMapConfig.fogColor, currentMapConfig.fogDensity);
  const camera = new PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.25, 2400);

  const hemiLight = new HemisphereLight(currentMapConfig.hemiSky, currentMapConfig.hemiGround, currentMapConfig.hemiIntensity);
  scene.add(hemiLight);

  const sunLight = new DirectionalLight(currentMapConfig.sunColor, currentMapConfig.sunIntensity);
  sunLight.position.copy(currentMapConfig.sunDir).multiplyScalar(140);
  sunLight.target.position.set(0, 0, 0);
  sunLight.castShadow = true;
  scene.add(sunLight, sunLight.target);

  let csm = null;
  const renderPipeline = new RenderPipeline(renderer);
  let activeEnvRT = null;
  let userHdrTexture = null;

  new HDRLoader().load(
    ASSETS.envHdr,
    (hdrTex) => {
      hdrTex.mapping = EquirectangularReflectionMapping;
      userHdrTexture = hdrTex;
      envHdrLoaded = true;
      bakeEnvironment(currentMapConfig);
      renderAssetBanner();
    },
    undefined,
    () => { envHdrLoaded = false; renderAssetBanner(); }
  );

  function bakeEnvironment(mapCfg) {
    const pmrem = new PMREMGenerator(renderer);
    let rt;
    if (userHdrTexture && mapCfg.id === 'horizon-coast') {
      rt = pmrem.fromEquirectangular(userHdrTexture);
    } else {
      const envScene = new Scene();
      const envSky = new Mesh(new SphereGeometry(50, 24, 16), createMapSkyMaterial(mapCfg));
      envScene.add(envSky);
      const envDisc = new Mesh(
        new CircleGeometry(6, 16),
        new MeshBasicMaterial({ color: new Color(...mapCfg.sky.sunDiscColor), toneMapped: false })
      );
      envDisc.position.copy(mapCfg.sunDir).multiplyScalar(42);
      envDisc.lookAt(0, 0, 0);
      envScene.add(envDisc);
      rt = pmrem.fromScene(envScene, 0.02);
      envSky.geometry.dispose(); envSky.material.dispose();
      envDisc.geometry.dispose(); envDisc.material.dispose();
    }
    if (activeEnvRT) activeEnvRT.dispose();
    activeEnvRT = rt;
    scene.environment = rt.texture;
    scene.environmentIntensity = mapCfg.theme === 'city' ? 0.95 : 1.05;
    pmrem.dispose();
  }

  function syncSkyScaleToFar() {
    if (!worldRef) return;
    const skyScale = Math.min(1.0, (camera.far * 0.82) / 1850);
    worldRef.skyDome.scale.setScalar(skyScale);
    const haloScale = (camera.far * 0.72) / 1550;
    const baseHalo = currentMapConfig.theme === 'city' ? 280 : 480;
    worldRef.sunHaloSprite.scale.set(baseHalo * Math.min(1.0, haloScale), baseHalo * Math.min(1.0, haloScale), 1);
  }

  let appliedPresetKey = null;
  function applyQuality(qualityKey, resScale = 1.0, persist = true) {
    const preset = QUALITY_PRESETS[qualityKey] || QUALITY_PRESETS.medium;
    progress.quality = qualityKey;
    activeResScale = resScale;
    if (persist) persistSave();

    const baseDpr = deviceProfile.isPhone ? Math.min(window.devicePixelRatio || 1, 1.0) : Math.min(window.devicePixelRatio || 1, preset.maxDpr);
    renderer.setPixelRatio(baseDpr * resScale);
    renderer.setSize(window.innerWidth, window.innerHeight);

    camera.far = preset.cameraFar;
    camera.updateProjectionMatrix();
    if (scene.fog) scene.fog.density = currentMapConfig.fogDensity * preset.fogMult;
    syncSkyScaleToFar();

    // Only rebuild shadow/post pipeline when the quality tier actually changes (resScale changes are hitch-free!)
    if (appliedPresetKey === qualityKey && csm) return;
    appliedPresetKey = qualityKey;

    if (csm) csm.dispose?.();
    sunLight.shadow.mapSize.set(preset.shadowMapSize, preset.shadowMapSize);
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.04;
    csm = new CSMShadowNode(sunLight, { cascades: preset.csmCascades, maxFar: preset.cameraFar < 1100 ? 95 : 170, mode: 'practical' });
    csm.fade = true;
    sunLight.shadow.shadowNode = csm;

    const scenePass = pass(scene, camera);
    if (preset.useAO) {
      const prePass = pass(scene, camera);
      prePass.transparent = false;
      prePass.setMRT(mrt({ output: normalView }));
      const aoPass = ao(prePass.getTextureNode('depth'), prePass.getTextureNode(), camera);
      aoPass.resolutionScale = preset.aoScale;
      aoPass.radius.value = 0.72;
      aoPass.thickness.value = 0.9;
      aoPass.scale.value = 1.08;
      aoPass.samples.value = preset.aoSamples;
      scenePass.contextNode = builtinAOContext(aoPass.getTextureNode().sample(screenUV).r);
    }

    let finalNode = scenePass.getTextureNode('output');
    if (preset.useBloom) finalNode = finalNode.add(bloom(finalNode, 0.16, 0.35, 1.35));
    if (preset.useSMAA) finalNode = smaa(finalNode);
    renderPipeline.outputColorTransform = true;
    renderPipeline.outputNode = finalNode;
    renderPipeline.needsUpdate = true;
  }

  const adaptiveQuality = createAdaptiveQuality(progress.quality, deviceProfile, (rung, dir, avgMs) => {
    console.info(`[Horizon Coast] Adaptive quality stepped ${dir} -> ${rung.preset} (${Math.round(rung.resScale * 100)}%) at ${avgMs.toFixed(1)} ms/frame`);
    applyQuality(rung.preset, rung.resScale, false);
    titleUI.sync(getUiState());
  });
  adaptiveQuality.setEnabled(progress.autoQuality);

  const tilt = createTiltController({
    onStatusChange: (st) => {
      tiltStatusText = st.text;
      titleUI.sync(getUiState());
    },
    onFallbackToButtons: (msg) => {
      progress.steeringMode = 'buttons';
      tiltStatusText = msg;
      persistSave();
      syncMobileBodyClasses();
      titleUI.sync(getUiState());
      if (gameState.mode === 'racing' || gameState.mode === 'countdown') {
        showNotice('Touch Steering Active', 2.2);
      }
    },
  });
  tilt.setSensitivity(progress.tiltSensitivity);

  function syncMobileBodyClasses() {
    const useTilt = deviceProfile.isTouch && progress.steeringMode === 'tilt';
    document.body.classList.toggle('is-tilt-steering', useTilt);
    const racing = gameState.mode === 'racing' || gameState.mode === 'countdown';
    btnRecenter.classList.toggle('is-hidden', !(useTilt && racing));
    const blocked = deviceProfile.isPhone && isPortraitViewport() && racing;
    document.body.classList.toggle('needs-landscape', blocked);
    btnTGas.classList.toggle('is-auto', deviceProfile.isTouch && progress.autoThrottle);
    touchGasLabel.textContent = deviceProfile.isTouch && progress.autoThrottle ? 'Auto' : 'Gas';
  }

  // World, Racers & Effects
  let worldRef = null;
  let trackData = null;
  const racers = []; // [{ state, rig, aiProfile }] — index 0 is player, 1..rivalCount are AI rivals
  const effects = createEffectsSystem(scene);
  const sound = createSoundEngine();
  sound.setMuted(progress.muted);
  iconSoundOn.style.display = progress.muted ? 'none' : '';
  iconSoundOff.style.display = progress.muted ? '' : 'none';
  btnMute.setAttribute('aria-pressed', String(progress.muted));

  function clearRacers() {
    for (const r of racers) {
      scene.remove(r.rig.root);
      disposeObjectTree(r.rig.root);
    }
    racers.length = 0;
  }

  /** Build player + configured rival count using the EXACT same createCar() & identical handling tuning! */
  function spawnRaceGrid(carId, playerColor) {
    clearRacers();
    const def = getCarById(carId);
    currentCarDef = def;

    // Player car
    const playerState = createVehicleState('player', 'You', playerColor || def.defaultColor, true);
    const playerRig = createCar({ ...def.design, paintColor: playerColor || def.defaultColor, includeHeadSpot: true });
    scene.add(playerRig.root);
    racers.push({ state: playerState, rig: playerRig, aiProfile: null });

    // AI rival cars — IDENTICAL physics tuning, visual color/spoiler/plate variation only!
    const count = Math.max(0, Math.min(RIVAL_PRESETS.length, RACE_CONFIG.rivalCount));
    for (let i = 0; i < count; i++) {
      const rp = RIVAL_PRESETS[i];
      const st = createVehicleState(`rival-${i}`, rp.name, rp.color, false);
      const rig = createCar({
        ...def.design,
        paintColor: rp.color,
        rimColor: rp.rimColor,
        caliperColor: rp.caliperColor,
        spoiler: rp.spoiler,
        plateText: rp.plate,
        includeHeadSpot: false, // only player headlight SpotLight keeps shadow/lighting budget tight
      });
      scene.add(rig.root);
      racers.push({
        state: st,
        rig,
        aiProfile: { aggression: rp.aggression, preferredLane: rp.preferredLane },
      });
    }

    positionCarsOnGrid();
    console.info(
      `[Horizon Coast] Spawned ${racers.length} cars (${count} rivals) using "${def.name}" tuning ` +
      `(${playerRig.stats.triangles.toLocaleString()} tris/car)`
    );
  }

  /** Place all cars on a clean staggered 2x2 starting grid behind start line (player in back slot looking past rivals!). */
  function positionCarsOnGrid() {
    if (!trackData || racers.length === 0) return;
    const total = racers.length;
    // Place rivals P1..P(n-1) ahead, Player in final grid slot so rivals are immediately visible!
    const ordered = [...racers.slice(1), racers[0]];
    ordered.forEach((entry, slot) => {
      const row = Math.floor(slot / 2);
      const col = slot % 2 === 0 ? -1 : 1;
      const sBehind = -7.0 - row * 7.8 - (col === 1 ? 2.8 : 0);
      const lat = col * 3.1;
      placeVehicleAtTrackOffset(entry.state, trackData, sBehind, lat);
      entry.state.lap = 1;
      entry.state.nextCheckpoint = 1;
      entry.state.totalProgress = sBehind / trackData.totalLength;
      entry.state.lapTimes = [];
      entry.state.bestLapTime = Infinity;
      entry.state.finished = false;
      entry.state.finishTime = Infinity;
      entry.state.aiLaneOffset = lat;
    });
    // Hide rivals slightly behind player? No, keep all visible on starting grid!
    hudPos.textContent = `${ordinal(total)} / ${total}`;
  }

  const gameState = {
    mode: 'title', // 'title' | 'garage' | 'countdown' | 'racing' | 'finished'
    camMode: 0,
    countdownLeft: 0,
    lastCountdownInt: -1,
    raceStartTime: 0,
    raceTime: 0,
    currentLapTime: 0,
    driftTotal: 0, driftPending: 0, driftMult: 1, driftChainTimer: 0, driftActiveTime: 0, driftLostTimer: 0,
    noticeTimer: 0,
  };

  const camState = { pos: new Vector3(), lookAt: new Vector3(), fov: 56, orbitAngle: 0.34, garageYaw: 0.65, garagePitch: 0.24 };

  const getPlayer = () => racers[0];

  let isLoadingMap = false;
  const titleUI = createTitleScreen(titleRoot, {
    onStart: () => startRace(),
    onPanelChange: (panel) => {
      if (panel === 'garage') gameState.mode = 'garage';
      else if (panel !== 'hidden' && panel !== 'loading') gameState.mode = 'title';
      // Hide rival cars during Garage turntable so inspection stays pure & focused
      for (let i = 1; i < racers.length; i++) racers[i].rig.root.visible = panel !== 'garage';
    },
    onPreviewCar: (carId, colorHex) => {
      spawnRaceGrid(carId, colorHex);
      for (let i = 1; i < racers.length; i++) racers[i].rig.root.visible = titleUI.getActivePanel() !== 'garage';
    },
    onSelectCar: (carId) => {
      progress.selectedCarId = carId;
      currentCarDef = getCarById(carId);
      persistSave();
      spawnRaceGrid(carId, progress.selectedColor);
      for (let i = 1; i < racers.length; i++) racers[i].rig.root.visible = titleUI.getActivePanel() !== 'garage';
      titleUI.sync(getUiState());
    },
    onSelectColor: (hex) => {
      progress.selectedColor = hex;
      persistSave();
      getPlayer()?.rig.setPaintColor(hex);
      titleUI.sync(getUiState());
    },
    onSelectMap: async (mapId) => {
      if (isLoadingMap) return;
      progress.selectedMapId = mapId;
      persistSave();
      await loadMap(mapId, true);
      titleUI.sync(getUiState());
    },
    onToggleAudio: () => {
      toggleMute();
      titleUI.sync(getUiState());
    },
    onSelectQuality: (q) => {
      progress.autoQuality = false;
      const rung = adaptiveQuality.setPresetManual(q, true);
      applyQuality(rung.preset, rung.resScale, true);
      titleUI.sync(getUiState());
    },
    onToggleAutoQuality: () => {
      progress.autoQuality = !progress.autoQuality;
      adaptiveQuality.setEnabled(progress.autoQuality);
      persistSave();
      titleUI.sync(getUiState());
    },
    onSelectSteeringMode: async (mode) => {
      progress.steeringMode = mode === 'tilt' ? 'tilt' : 'buttons';
      persistSave();
      if (progress.steeringMode === 'tilt' && deviceProfile.isTouch) {
        await tilt.requestPermission();
      } else {
        tilt.setEnabled(false);
        tiltStatusText = 'Touch button steering selected';
      }
      syncMobileBodyClasses();
      titleUI.sync(getUiState());
    },
    onChangeTiltSensitivity: (lvl) => {
      progress.tiltSensitivity = lvl;
      tilt.setSensitivity(lvl);
      persistSave();
      titleUI.sync(getUiState());
    },
    onToggleAutoThrottle: () => {
      progress.autoThrottle = !progress.autoThrottle;
      persistSave();
      syncMobileBodyClasses();
      titleUI.sync(getUiState());
    },
  });

  async function loadMap(mapId, returnToTitle = false) {
    isLoadingMap = true;
    const cfg = getMapById(mapId);
    titleUI.setLoading(true, cfg.name, 0.05, 'Clearing previous circuit…');
    if (worldRef) {
      scene.remove(worldRef.worldGroup);
      disposeObjectTree(worldRef.worldGroup);
      worldRef = null;
    }
    effects.clearSkidmarks();

    currentMapConfig = cfg;
    const activePreset = QUALITY_PRESETS[progress.quality] || QUALITY_PRESETS.medium;
    scene.fog = new FogExp2(cfg.fogColor, cfg.fogDensity * activePreset.fogMult);
    hemiLight.color.setHex(cfg.hemiSky);
    hemiLight.groundColor.setHex(cfg.hemiGround);
    hemiLight.intensity = cfg.hemiIntensity;
    sunLight.color.setHex(cfg.sunColor);
    sunLight.intensity = cfg.sunIntensity;
    sunLight.position.copy(cfg.sunDir).multiplyScalar(140);

    worldRef = await buildMapAsync(cfg, maxAniso, (pct, text) => {
      titleUI.setLoading(true, cfg.name, pct, text);
    }, { propDensity: activePreset.propDensity, castPropShadows: activePreset.castPropShadows });
    scene.add(worldRef.worldGroup);
    syncSkyScaleToFar();
    trackData = worldRef.trackData;

    bakeEnvironment(cfg);
    renderAssetBanner();
    positionCarsOnGrid();
    resizeMinimap();
    drawMinimap();
    isLoadingMap = false;
    if (returnToTitle) titleUI.show('title');
    else titleUI.hide();
  }

  // Garage orbit drag
  let draggingGarage = false, dragLastX = 0, dragLastY = 0;
  canvas.addEventListener('pointerdown', (e) => {
    if (gameState.mode !== 'garage') return;
    draggingGarage = true; dragLastX = e.clientX; dragLastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!draggingGarage || gameState.mode !== 'garage') return;
    camState.garageYaw -= (e.clientX - dragLastX) * 0.0085;
    camState.garagePitch = clamp(camState.garagePitch + (e.clientY - dragLastY) * 0.004, 0.08, 0.65);
    dragLastX = e.clientX; dragLastY = e.clientY;
  });
  const endDrag = () => { draggingGarage = false; };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  // Input (desktop keyboard + multi-touch pointer Set tracking so simultaneous thumbs work!)
  const input = {
    up: false, down: false, left: false, right: false, handbrake: false,
    tLeft: false, tRight: false, tGas: false, tBrake: false, tDrift: false, anyDrivingInput: false,
  };
  window.addEventListener('keydown', (e) => {
    sound.unlock();
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
      if (gameState.mode === 'racing' || gameState.mode === 'countdown') e.preventDefault();
    }
    if (e.code === 'KeyW' || e.code === 'ArrowUp') input.up = true;
    if (e.code === 'KeyS' || e.code === 'ArrowDown') input.down = true;
    if (e.code === 'KeyA' || e.code === 'ArrowLeft') input.left = true;
    if (e.code === 'KeyD' || e.code === 'ArrowRight') input.right = true;
    if (e.code === 'Space') input.handbrake = true;
    if (e.repeat) return;
    if (e.code === 'KeyR' && gameState.mode === 'racing') resetCarToTrack();
    if (e.code === 'KeyC' && (gameState.mode === 'racing' || gameState.mode === 'countdown')) cycleCameraMode();
    if (e.code === 'KeyM') { toggleMute(); titleUI.sync(getUiState()); }
  });
  window.addEventListener('keyup', (e) => {
    if (e.code === 'KeyW' || e.code === 'ArrowUp') input.up = false;
    if (e.code === 'KeyS' || e.code === 'ArrowDown') input.down = false;
    if (e.code === 'KeyA' || e.code === 'ArrowLeft') input.left = false;
    if (e.code === 'KeyD' || e.code === 'ArrowRight') input.right = false;
    if (e.code === 'Space') input.handbrake = false;
  });
  window.addEventListener('blur', () => {
    input.up = input.down = input.left = input.right = input.handbrake = false;
    input.tLeft = input.tRight = input.tGas = input.tBrake = input.tDrift = false;
    for (const el of [btnTLeft, btnTRight, btnTGas, btnTBrake, btnTDrift]) el.classList.remove('is-pressed');
  });

  const btnTLeft = document.getElementById('touch-left'), btnTRight = document.getElementById('touch-right');
  const btnTGas = document.getElementById('touch-gas'), btnTBrake = document.getElementById('touch-brake');
  const btnTDrift = document.getElementById('touch-drift');
  const bindTouchHold = (el, key) => {
    const activePointers = new Set();
    const sync = () => {
      input[key] = activePointers.size > 0;
      el.classList.toggle('is-pressed', input[key]);
    };
    el.addEventListener('pointerdown', (e) => {
      sound.unlock();
      e.preventDefault();
      el.setPointerCapture?.(e.pointerId);
      activePointers.add(e.pointerId);
      sync();
    });
    const rel = (e) => {
      activePointers.delete(e.pointerId);
      sync();
    };
    el.addEventListener('pointerup', rel);
    el.addEventListener('pointercancel', rel);
    el.addEventListener('lostpointercapture', rel);
  };
  bindTouchHold(btnTLeft, 'tLeft');
  bindTouchHold(btnTRight, 'tRight');
  bindTouchHold(btnTGas, 'tGas');
  bindTouchHold(btnTBrake, 'tBrake');
  bindTouchHold(btnTDrift, 'tDrift');

  function showNotice(text, duration = 1.6, danger = false) {
    raceNotice.textContent = text;
    raceNotice.classList.toggle('is-danger', danger);
    raceNotice.classList.add('is-visible');
    gameState.noticeTimer = duration;
  }

  function resetCarToTrack() {
    const p = getPlayer();
    if (!p) return;
    const q = p.state.trackInfo || queryTrackAt(trackData, p.state.x, p.state.z, p.state.trackIdx);
    placeVehicleAtTrackOffset(p.state, trackData, q.s, 0);
    gameState.driftPending = 0; gameState.driftMult = 1; gameState.driftChainTimer = 0; gameState.driftActiveTime = 0;
    showNotice('Reset to Track', 0.9);
  }

  let countdownHideTimer = null;
  function clearCountdownTimer() {
    if (countdownHideTimer) { clearTimeout(countdownHideTimer); countdownHideTimer = null; }
  }

  function returnToMenu() {
    spawnRaceGrid(progress.selectedCarId, progress.selectedColor);
    gameState.mode = 'title';
    clearCountdownTimer();
    countdownEl.classList.remove('is-visible', 'is-go');
    tilt.setEnabled(false);
    unlockOrientation();
    document.body.classList.add('is-start');
    document.body.classList.remove('is-finished');
    hudEl.classList.add('is-hidden');
    finishScreen.classList.add('is-hidden');
    btnMenu.classList.add('is-hidden');
    syncMobileBodyClasses();
    titleUI.sync(getUiState());
    titleUI.show('title');
  }

  function startRace() {
    sound.unlock();
    lockLandscapeOrientation();
    if (deviceProfile.isTouch && progress.steeringMode === 'tilt') {
      // Request motion permission from user tap (required on iOS Safari) BEFORE starting the 1.2s sensor timeout
      tilt.setEnabled(true, false);
      tilt.recalibrate();
      tilt.requestPermission();
    } else {
      tilt.setEnabled(false);
    }
    spawnRaceGrid(progress.selectedCarId, progress.selectedColor);
    for (const r of racers) r.rig.root.visible = true;
    effects.clearSkidmarks();
    input.anyDrivingInput = false;
    keyHints.classList.remove('is-faded');

    clearCountdownTimer();
    countdownEl.classList.remove('is-visible', 'is-go');
    gameState.mode = 'countdown';
    gameState.countdownLeft = RACE_CONFIG.countdownSeconds;
    gameState.lastCountdownInt = RACE_CONFIG.countdownSeconds + 1;
    gameState.raceStartTime = performance.now() / 1000 + RACE_CONFIG.countdownSeconds;
    gameState.raceTime = 0; gameState.currentLapTime = 0;
    gameState.driftTotal = 0; gameState.driftPending = 0; gameState.driftMult = 1;
    gameState.driftChainTimer = 0; gameState.driftActiveTime = 0; gameState.driftLostTimer = 0;

    document.body.classList.remove('is-start', 'is-finished');
    titleUI.hide();
    finishScreen.classList.add('is-hidden');
    hudEl.classList.remove('is-hidden');
    btnMenu.classList.remove('is-hidden');
    syncMobileBodyClasses();
    hudLap.textContent = `1 / ${TOTAL_LAPS}`;
    hudTime.textContent = '00:00.00';
    hudBest.textContent = '--:--.--';
    hudDriftTotal.textContent = '0';
    hudPos.textContent = `${ordinal(racers.length)} / ${racers.length}`;

    // Snap camera immediately behind player so all 3 rivals are framed right ahead on the grid!
    const p = getPlayer().state;
    const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
    camState.pos.set(p.x - fx * 7.8, p.y + 3.05, p.z - fz * 7.8);
    camState.lookAt.set(p.x + fx * 12, p.y + 1.15, p.z + fz * 12);
    camera.position.copy(camState.pos);
    camera.lookAt(camState.lookAt);
  }

  function cycleCameraMode() {
    gameState.camMode = (gameState.camMode + 1) % CAM_MODES.length;
    camLabel.textContent = CAM_MODES[gameState.camMode];
  }

  function toggleMute() {
    sound.unlock();
    const next = !sound.muted;
    sound.setMuted(next);
    progress.muted = next;
    persistSave();
    btnMute.setAttribute('aria-pressed', String(next));
    iconSoundOn.style.display = next ? 'none' : '';
    iconSoundOff.style.display = next ? '' : 'none';
  }

  btnMenu.addEventListener('click', returnToMenu);
  btnFinMenu.addEventListener('click', returnToMenu);
  btnRestart.addEventListener('click', startRace);
  btnCam.addEventListener('click', () => { sound.unlock(); cycleCameraMode(); });
  btnRecenter.addEventListener('click', () => {
    sound.unlock();
    const ok = tilt.recalibrate();
    showNotice(ok ? 'Tilt Recentered' : 'Tilt Zero Armed', 1.1);
  });
  btnReset.addEventListener('click', () => { sound.unlock(); if (gameState.mode === 'racing') resetCarToTrack(); });
  btnMute.addEventListener('click', () => { toggleMute(); titleUI.sync(getUiState()); });

  function renderStandingsTable() {
    const ranked = sortStandings(racers.map((r) => r.state));
    const pRank = ranked.findIndex((c) => c.isPlayer) + 1;
    finPosEl.textContent = `${ordinal(pRank)} / ${ranked.length}`;
    finStandingsBody.innerHTML = ranked.map((c, idx) => {
      const timeStr = c.finished
        ? formatTime(c.finishTime - gameState.raceStartTime)
        : `Lap ${c.lap}/${TOTAL_LAPS}`;
      const bestStr = c.bestLapTime < Infinity ? formatTime(c.bestLapTime) : '--:--.--';
      return `<tr class="${c.isPlayer ? 'is-player' : ''}">
        <td>${ordinal(idx + 1)}</td>
        <td><span class="driver-dot" style="background:${c.color}"></span>${c.name}</td>
        <td>${timeStr}</td>
        <td>${bestStr}</td>
      </tr>`;
    }).join('');
  }

  function finishPlayerRace(playerState) {
    const prevRaces = progress.completedRaces;
    progress.completedRaces++;
    persistSave();

    const unlockedNames = [];
    for (const c of CAR_CATALOG) if (prevRaces < c.racesRequired && progress.completedRaces >= c.racesRequired) unlockedNames.push(c.name);
    for (const m of MAP_CATALOG) if (prevRaces < m.racesRequired && progress.completedRaces >= m.racesRequired) unlockedNames.push(m.name);

    gameState.mode = 'finished';
    document.body.classList.add('is-finished');
    tilt.setEnabled(false);
    syncMobileBodyClasses();
    gameState.raceTime = playerState.finishTime - gameState.raceStartTime;
    hudEl.classList.add('is-hidden');
    finTotalTime.textContent = formatTime(gameState.raceTime);
    finBestLap.textContent = formatTime(playerState.bestLapTime === Infinity ? gameState.raceTime : playerState.bestLapTime);
    finDriftScore.textContent = gameState.driftTotal.toLocaleString();
    finUnlockNote.textContent = unlockedNames.length > 0 ? `Unlocked: ${unlockedNames.join(', ')}` : '';
    renderStandingsTable();
    finishScreen.classList.remove('is-hidden');
    titleUI.sync(getUiState());
    sound.playChime([523.25, 659.25, 783.99, 1046.5, 1318.5]);
  }

  // Rolling AI & Physics perf instrumentation (logged once every 3s during active racing)
  let aiTimeAcc = 0, physTimeAcc = 0, perfSamples = 0, lastPerfLogMs = performance.now();

  const physicsHooks = {
    onShift: () => sound.playShiftPop(),
    onWallHit: (car, strength, impact, hx, hy, hz, nx, nz, spd) => {
      if (car.isPlayer) sound.playWallHit(strength);
      effects.spawnSparks(hx, hy, hz, nx, nz, spd);
      if (car.isPlayer && impact > 8.0 && gameState.driftPending > 25) {
        gameState.driftPending = 0; gameState.driftMult = 1; gameState.driftChainTimer = 0;
        gameState.driftActiveTime = 0; gameState.driftLostTimer = 1.1;
      }
    },
    onCarHit: (a, b, strength, hx, hy, hz, nx, nz) => {
      if (a.isPlayer || b.isPlayer) sound.playWallHit(strength * 0.85);
      effects.spawnSparks(hx, hy, hz, nx, nz, 8);
    },
    onLap: (car, lapSec, isBest) => {
      if (!car.isPlayer) return;
      if (isBest) hudBest.textContent = formatTime(lapSec);
      hudLap.textContent = `${car.lap} / ${TOTAL_LAPS}`;
      showNotice(isBest ? `Lap ${car.lap} · Best!` : `Lap ${car.lap}`, 2.1);
      sound.playChime([523.25, 659.25, 987.77]);
    },
    onFinish: (car, lapSec, isBest) => {
      if (!car.isPlayer) {
        if (gameState.mode === 'finished') renderStandingsTable();
        return;
      }
      if (isBest) hudBest.textContent = formatTime(lapSec);
      if (gameState.driftPending >= 20) { gameState.driftTotal += Math.round(gameState.driftPending); gameState.driftPending = 0; }
      finishPlayerRace(car);
    },
  };

  function stepSimulation(dt, nowSec) {
    if (!trackData || racers.length === 0) return;
    // Pause race cleanly while phone is held in portrait so rotating never ruins the race
    if (deviceProfile.isPhone && isPortraitViewport() && (gameState.mode === 'racing' || gameState.mode === 'countdown')) {
      sound.update(0, 0, 0, 0, false, true);
      return;
    }

    // Handle 3-2-1-GO countdown
    if (gameState.mode === 'countdown') {
      gameState.countdownLeft -= dt;
      const num = Math.ceil(gameState.countdownLeft);
      if (num !== gameState.lastCountdownInt && num >= 1) {
        gameState.lastCountdownInt = num;
        countdownEl.textContent = String(num);
        countdownEl.classList.remove('is-go');
        countdownEl.classList.add('is-visible');
        sound.playChime([440]);
      }
      if (gameState.countdownLeft <= 0) {
        gameState.mode = 'racing';
        gameState.raceStartTime = nowSec;
        for (const r of racers) r.state.lapStartTime = nowSec;
        countdownEl.textContent = 'GO!';
        countdownEl.classList.add('is-visible', 'is-go');
        gameState.noticeTimer = 0.85;
        sound.playChime([523.25, 659.25, 880]);
        clearCountdownTimer();
        countdownHideTimer = setTimeout(() => {
          countdownEl.classList.remove('is-visible', 'is-go');
          countdownHideTimer = null;
        }, 850);
      }
    }

    const canDrive = gameState.mode === 'racing' || gameState.mode === 'finished';
    const allStates = racers.map((r) => r.state);
    const sharedHandling = currentCarDef.handling;

    let aiMs = 0;
    const t0Phys = performance.now();
    let playerStepOut = null;

    for (let i = 0; i < racers.length; i++) {
      const r = racers[i];
      let controls;
      if (r.state.isPlayer) {
        const useTilt = deviceProfile.isTouch && progress.steeringMode === 'tilt';
        const tiltSteer = useTilt ? tilt.update(dt) : 0;
        if (useTilt && tiltNeedle) {
          tiltNeedle.style.transform = `translateX(${(-tiltSteer * 44).toFixed(1)}px)`;
        }
        const autoGas = deviceProfile.isTouch && progress.autoThrottle && gameState.mode === 'racing' && !input.down && !input.tBrake;
        const tIn = (input.up || input.tGas || autoGas) ? 1 : 0;
        const bIn = (input.down || input.tBrake) ? 1 : 0;
        const btnSteer = (input.left || input.tLeft ? 1 : 0) - (input.right || input.tRight ? 1 : 0);
        const sIn = clamp(btnSteer + tiltSteer, -1, 1);
        const hb = input.handbrake || input.tDrift || (input.tBrake && Math.abs(sIn) > 0 && Math.hypot(r.state.vx, r.state.vz) > 13);
        if (canDrive && (tIn || bIn || Math.abs(sIn) > 0.08) && !input.anyDrivingInput) {
          input.anyDrivingInput = true;
          keyHints.classList.add('is-faded');
        }
        controls = { throttle: tIn, brake: bIn, steer: sIn, handbrake: hb };
      } else {
        const tAi = performance.now();
        controls = computeRivalControls(r.state, allStates, trackData, sharedHandling, r.aiProfile, dt, canDrive);
        aiMs += performance.now() - tAi;
      }

      const out = stepVehiclePhysics(r.state, controls, trackData, sharedHandling, dt, canDrive && !(r.state.isPlayer && gameState.mode === 'finished'), nowSec, physicsHooks);
      if (r.state.isPlayer) playerStepOut = out;
    }

    // Dual-circle car-to-car collision impulse solver (no ghosting / no overlapping)
    resolveCarCollisions(allStates, trackData, physicsHooks);
    const physMs = performance.now() - t0Phys - aiMs;

    if (canDrive) {
      aiTimeAcc += aiMs;
      physTimeAcc += physMs;
      perfSamples++;
      if (performance.now() - lastPerfLogMs > 4000 && perfSamples > 0) {
        console.info(`[Horizon Coast] Perf (${racers.length} cars): AI=${(aiTimeAcc / perfSamples).toFixed(3)}ms, Physics=${(physTimeAcc / perfSamples).toFixed(3)}ms per substep`);
        aiTimeAcc = 0; physTimeAcc = 0; perfSamples = 0; lastPerfLogMs = performance.now();
      }
    }

    // Player drift scoring, wrong-way check, smoke/skidmarks & audio
    if (playerStepOut) {
      const p = getPlayer().state;
      const { speed, rpmNorm, nFwdX, nFwdZ, nRightX, nRightZ, postInfo } = playerStepOut;
      if (gameState.mode === 'racing') {
        const kmh = speed * 3.6;
        const driftingNow = kmh > 32 && Math.abs(p.slipAngle) > 0.19 && Math.abs(postInfo.lateral) <= ROAD_HALF + 1.2;
        if (driftingNow) {
          gameState.driftLostTimer = 0; gameState.driftChainTimer = 1.45; gameState.driftActiveTime += dt;
          gameState.driftMult = clamp(1 + Math.floor(gameState.driftActiveTime / 1.45), 1, 5);
          gameState.driftPending += (Math.abs(p.slipAngle) * 165 + kmh * 1.15) * dt * gameState.driftMult;
        } else if (gameState.driftChainTimer > 0) {
          gameState.driftChainTimer -= dt;
          if (gameState.driftChainTimer <= 0 && gameState.driftPending > 0) {
            const banked = Math.round(gameState.driftPending);
            if (banked >= 20) { gameState.driftTotal += banked; hudDriftTotal.textContent = gameState.driftTotal.toLocaleString(); sound.playChime([659.25, 880]); }
            gameState.driftPending = 0; gameState.driftMult = 1; gameState.driftActiveTime = 0;
          }
        }
        if (gameState.driftLostTimer > 0) gameState.driftLostTimer -= dt;

        if (nFwdX * postInfo.tx + nFwdZ * postInfo.tz < -0.45 && speed > 4) {
          p.wrongWayTimer += dt;
          if (p.wrongWayTimer > 0.65) showNotice('Wrong Way', 0.45, true);
        } else p.wrongWayTimer = 0;

        if (p.slipIntensity > 0.18 && Math.abs(postInfo.lateral) < GUARDRAIL_OFFSET) {
          const rlx = p.x - nFwdX * 1.36 - nRightX * 0.94, rlz = p.z - nFwdZ * 1.36 - nRightZ * 0.94;
          const rrx = p.x - nFwdX * 1.36 + nRightX * 0.94, rrz = p.z - nFwdZ * 1.36 + nRightZ * 0.94;
          if (p.prevRearL) {
            const dL = Math.hypot(rlx - p.prevRearL.x, rlz - p.prevRearL.z);
            if (dL > 0.45 && dL < 5.0) {
              const alpha = clamp(p.slipIntensity * 0.56, 0.14, 0.55);
              effects.addSkidQuad(p.prevRearL.x, p.prevRearL.y, p.prevRearL.z, rlx, p.y, rlz, nRightX, nRightZ, alpha);
              effects.addSkidQuad(p.prevRearR.x, p.prevRearR.y, p.prevRearR.z, rrx, p.y, rrz, nRightX, nRightZ, alpha);
              p.prevRearL = { x: rlx, y: p.y, z: rlz }; p.prevRearR = { x: rrx, y: p.y, z: rrz };
            } else if (dL >= 5.0) { p.prevRearL = { x: rlx, y: p.y, z: rlz }; p.prevRearR = { x: rrx, y: p.y, z: rrz }; }
          } else { p.prevRearL = { x: rlx, y: p.y, z: rlz }; p.prevRearR = { x: rrx, y: p.y, z: rrz }; }
          effects.tickSmoke(dt, rlx, p.y, rlz, rrx, rrz, p.vx, p.vz, p.slipIntensity);
        } else { p.prevRearL = null; p.prevRearR = null; }
      }
      sound.update(rpmNorm, p.throttleSmooth, p.slipIntensity, speed, gameState.mode === 'racing', document.hidden);
    }
  }

  const _vFwd = new Vector3(), _vBack = new Vector3(), _vRight = new Vector3(), _vUp = new Vector3();
  const _basisMat = new Matrix4(), _camTargetPos = new Vector3(), _camTargetLook = new Vector3();

  function syncCarsAndEffects(dt) {
    const nowMs = performance.now();
    for (const r of racers) {
      const c = r.state;
      const tInfo = c.trackInfo;
      if (!tInfo) continue;
      const fwdX = -Math.sin(c.yaw), fwdZ = -Math.cos(c.yaw);
      const rightX = Math.cos(c.yaw), rightZ = -Math.sin(c.yaw);
      _vFwd.set(fwdX, (fwdX * tInfo.tx + fwdZ * tInfo.tz) * tInfo.ty, fwdZ).normalize();
      _vRight.set(rightX, (rightX * tInfo.tx + rightZ * tInfo.tz) * tInfo.ty, rightZ).normalize();
      _vUp.crossVectors(_vRight, _vFwd).normalize();
      _vFwd.crossVectors(_vUp, _vRight).normalize();
      _vBack.copy(_vFwd).negate();
      _basisMat.makeBasis(_vRight, _vUp, _vBack);

      r.rig.root.position.set(c.x, c.y, c.z);
      r.rig.root.quaternion.setFromRotationMatrix(_basisMat);
      r.rig.chassisPivot.position.y = 0.40 + Math.sin(nowMs * 0.03) * (c.wallShake * 0.035);
      r.rig.chassisPivot.rotation.set(c.pitchVisual, 0, c.rollVisual);

      for (const w of r.rig.wheelRefs) {
        w.steerPivot.rotation.y = w.front ? c.steerAngle : 0;
        w.spinGroup.rotation.x = -c.wheelSpin;
      }
      const brakeInt = c.braking ? 6.8 : 1.45;
      for (const bm of r.rig.brakeMats) bm.emissiveIntensity = lerp(bm.emissiveIntensity, brakeInt, dt * 16);
      for (const spr of r.rig.brakeGlows) spr.material.opacity = lerp(spr.material.opacity, c.braking ? 0.90 : 0.16, dt * 16);
      const rpmNorm = clamp((c.rpm - IDLE_RPM) / (REDLINE_RPM - IDLE_RPM), 0, 1);
      for (const d of r.rig.exhaustGlows) d.material.opacity = 0.24 + rpmNorm * 0.42 + c.throttleSmooth * 0.24;
    }

    effects.update(dt);
    if (worldRef) {
      const sunDist = Math.min(1550, camera.far * 0.72);
      worldRef.skyDome.position.set(camera.position.x, 0, camera.position.z);
      worldRef.sunHaloSprite.position.set(
        camera.position.x + currentMapConfig.sunDir.x * sunDist,
        currentMapConfig.sunDir.y * sunDist,
        camera.position.z + currentMapConfig.sunDir.z * sunDist
      );
    }
  }

  function updateCamera(dt) {
    const p = getPlayer()?.state;
    if (!p) return;
    const speed = Math.hypot(p.vx, p.vz);
    const speedNorm = clamp(speed / currentCarDef.handling.topSpeedMps, 0, 1);

    if (gameState.mode === 'garage') {
      if (!draggingGarage) camState.garageYaw += dt * 0.22;
      const r = 7.6;
      _camTargetPos.set(p.x + Math.sin(camState.garageYaw) * Math.cos(camState.garagePitch) * r, p.y + 0.95 + Math.sin(camState.garagePitch) * r, p.z + Math.cos(camState.garageYaw) * Math.cos(camState.garagePitch) * r);
      _camTargetLook.set(p.x, p.y + 0.72, p.z);
      camState.pos.lerp(_camTargetPos, 1 - Math.exp(-8 * dt));
      camState.lookAt.lerp(_camTargetLook, 1 - Math.exp(-9 * dt));
      camera.position.copy(camState.pos); camera.lookAt(camState.lookAt);
      if (Math.abs(camera.fov - 46) > 0.05) { camera.fov = lerp(camera.fov, 46, dt * 4); camera.updateProjectionMatrix(); }
      return;
    }

    if (gameState.mode === 'title' || gameState.mode === 'finished') {
      camState.orbitAngle += dt * (gameState.mode === 'title' ? 0.14 : 0.28);
      const radius = gameState.mode === 'title' ? 8.2 : 9.4;
      const angle = gameState.mode === 'title' ? (p.yaw + 0.42 + Math.sin(camState.orbitAngle) * 0.46) : (p.yaw + camState.orbitAngle);
      _camTargetPos.set(p.x + Math.sin(angle) * radius, p.y + 2.35 + Math.sin(camState.orbitAngle * 0.7) * 0.25, p.z + Math.cos(angle) * radius);
      _camTargetLook.set(p.x + (gameState.mode === 'title' ? -Math.sin(p.yaw) * 4.5 : 0), p.y + 0.95, p.z + (gameState.mode === 'title' ? -Math.cos(p.yaw) * 4.5 : 0));
      camState.pos.lerp(_camTargetPos, dt * 3.8);
      camState.lookAt.lerp(_camTargetLook, dt * 4.8);
      camera.position.copy(camState.pos); camera.lookAt(camState.lookAt);
      if (Math.abs(camera.fov - 54) > 0.05) { camera.fov = lerp(camera.fov, 54, dt * 3); camera.updateProjectionMatrix(); }
      return;
    }

    const carFwdX = -Math.sin(p.yaw), carFwdZ = -Math.cos(p.yaw);
    let dirX = carFwdX, dirZ = carFwdZ;
    if (speed > 8) {
      const blend = clamp(speed / 35, 0, 0.42);
      dirX = lerp(carFwdX, p.vx / speed, blend); dirZ = lerp(carFwdZ, p.vz / speed, blend);
      const dl = Math.hypot(dirX, dirZ) || 1; dirX /= dl; dirZ /= dl;
    }
    const mode = gameState.camMode;
    let targetFov = 60 + speedNorm * 18;
    if (mode === 2) {
      _camTargetPos.set(p.x + carFwdX * 0.72, p.y + 1.33 + p.pitchVisual * 0.35, p.z + carFwdZ * 0.72);
      _camTargetLook.set(p.x + carFwdX * 28, p.y + 1.12 + p.pitchVisual * 6.0, p.z + carFwdZ * 28);
      camState.pos.copy(_camTargetPos); camState.lookAt.copy(_camTargetLook);
      targetFov = 66 + speedNorm * 18;
    } else {
      const backDist = mode === 0 ? 7.8 + speedNorm * 1.1 : 5.5 + speedNorm * 0.7;
      const height = mode === 0 ? 3.05 + speedNorm * 0.25 : 2.02;
      _camTargetPos.set(p.x - dirX * backDist, p.y + height, p.z - dirZ * backDist);
      _camTargetLook.set(p.x + carFwdX * (mode === 0 ? 11.5 : 10.5), p.y + 1.12, p.z + carFwdZ * (mode === 0 ? 11.5 : 10.5));
      camState.pos.lerp(_camTargetPos, 1 - Math.exp(-(mode === 0 ? 7.2 : 11.5) * dt));
      camState.lookAt.lerp(_camTargetLook, 1 - Math.exp(-13.5 * dt));
      targetFov = (mode === 0 ? 60 : 62) + speedNorm * (mode === 0 ? 18 : 20);
    }
    const shake = p.wallShake * 0.26 + (speedNorm > 0.72 ? (speedNorm - 0.72) * 0.045 : 0);
    camera.position.set(camState.pos.x + (shake > 0.002 ? (Math.random() - 0.5) * shake : 0), camState.pos.y + (shake > 0.002 ? (Math.random() - 0.5) * shake * 0.85 : 0), camState.pos.z);
    camera.lookAt(camState.lookAt);
    camState.fov = lerp(camState.fov, targetFov, dt * 5.2);
    if (Math.abs(camera.fov - camState.fov) > 0.02) { camera.fov = camState.fov; camera.updateProjectionMatrix(); }
  }

  let minimapCache = null;
  function resizeMinimap() {
    const rect = minimapCanvas.getBoundingClientRect();
    if (rect.width === 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    minimapCanvas.width = Math.round(rect.width * dpr);
    minimapCanvas.height = Math.round(rect.height * dpr);
    minimapCache = { w: minimapCanvas.width, h: minimapCanvas.height, dpr };
  }

  function drawMinimap() {
    if (!trackData || racers.length === 0) return;
    if (!minimapCache || minimapCache.w === 0) resizeMinimap();
    if (!minimapCache || minimapCache.w === 0) return;
    const { w, h, dpr } = minimapCache;
    const ctx = minimapCtx;
    ctx.clearRect(0, 0, w, h);
    const b = trackData.bounds, pad = 12 * dpr;
    const scale = Math.min((w - pad * 2) / (b.maxX - b.minX), (h - pad * 2) / (b.maxZ - b.minZ));
    const offX = (w - (b.maxX - b.minX) * scale) * 0.5 - b.minX * scale;
    const offZ = (h - (b.maxZ - b.minZ) * scale) * 0.5 - b.minZ * scale;
    const toX = (x) => x * scale + offX, toY = (z) => z * scale + offZ;

    ctx.beginPath();
    for (let i = 0; i < trackData.frames.length; i += 4) {
      const f = trackData.frames[i];
      if (i === 0) ctx.moveTo(toX(f.p.x), toY(f.p.z)); else ctx.lineTo(toX(f.p.x), toY(f.p.z));
    }
    ctx.closePath(); ctx.lineJoin = 'round';
    ctx.lineWidth = 6.5 * dpr; ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.stroke();
    ctx.lineWidth = 3.2 * dpr; ctx.strokeStyle = 'rgba(255,238,210,0.68)'; ctx.stroke();

    const f0 = trackData.frames[0];
    ctx.strokeStyle = '#ffd479'; ctx.lineWidth = 2.6 * dpr;
    ctx.beginPath();
    ctx.moveTo(toX(f0.p.x - f0.r.x * 16), toY(f0.p.z - f0.r.z * 16));
    ctx.lineTo(toX(f0.p.x + f0.r.x * 16), toY(f0.p.z + f0.r.z * 16));
    ctx.stroke();

    // Draw AI rival dots first
    for (let i = 1; i < racers.length; i++) {
      const r = racers[i].state;
      ctx.fillStyle = r.color;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2 * dpr;
      ctx.beginPath();
      ctx.arc(toX(r.x), toY(r.z), 3.6 * dpr, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
    }

    // Draw Player arrow on top
    const p = getPlayer().state;
    const heading = Math.atan2(-Math.sin(p.yaw), -Math.cos(p.yaw));
    ctx.save(); ctx.translate(toX(p.x), toY(p.z)); ctx.rotate(-heading);
    ctx.fillStyle = currentMapConfig.accent || '#ff6f3c'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.6 * dpr;
    ctx.beginPath(); ctx.moveTo(0, 6.2 * dpr); ctx.lineTo(-4.4 * dpr, -4.4 * dpr); ctx.lineTo(0, -2.0 * dpr); ctx.lineTo(4.4 * dpr, -4.4 * dpr); ctx.closePath();
    ctx.fill(); ctx.stroke(); ctx.restore();
  }

  function updateHUD(dt, nowSec) {
    if (gameState.noticeTimer > 0) {
      gameState.noticeTimer -= dt;
      if (gameState.noticeTimer <= 0) raceNotice.classList.remove('is-visible');
    }
    if (gameState.mode !== 'racing' && gameState.mode !== 'countdown') return;

    const p = getPlayer().state;
    const ranked = sortStandings(racers.map((r) => r.state));
    const pRank = ranked.findIndex((c) => c.isPlayer) + 1;
    hudPos.textContent = `${ordinal(pRank)} / ${ranked.length}`;

    if (gameState.mode === 'racing') {
      gameState.currentLapTime = nowSec - p.lapStartTime;
      hudTime.textContent = formatTime(gameState.currentLapTime);
    }

    const kmh = Math.round(Math.hypot(p.vx, p.vz) * 3.6);
    speedValue.textContent = String(kmh);
    gearValue.textContent = p.gear < 0 ? 'R' : kmh < 1 && !input.up && !input.tGas ? 'N' : String(p.gear);

    const litCount = Math.round(clamp((p.rpm - IDLE_RPM) / (REDLINE_RPM - IDLE_RPM), 0, 1) * rpmSegs.length);
    for (let i = 0; i < rpmSegs.length; i++) {
      rpmSegs[i].className = i < litCount
        ? (i >= 14 ? 'rpm-seg is-lit is-red' : i >= 11 ? 'rpm-seg is-lit is-high' : i >= 7 ? 'rpm-seg is-lit is-mid' : 'rpm-seg is-lit')
        : 'rpm-seg';
    }
    if (gameState.driftLostTimer > 0) {
      driftPopup.classList.add('is-active', 'is-lost'); driftLabel.textContent = 'Lost'; driftPointsEl.textContent = 'HIT'; driftMultEl.textContent = '';
    } else if (gameState.driftPending >= 15) {
      driftPopup.classList.add('is-active'); driftPopup.classList.remove('is-lost');
      driftLabel.textContent = 'Drift'; driftPointsEl.textContent = `+${Math.round(gameState.driftPending).toLocaleString()}`; driftMultEl.textContent = `\u00d7${gameState.driftMult}`;
    } else driftPopup.classList.remove('is-active');
    drawMinimap();
  }

  function handleViewportChange() {
    const preset = QUALITY_PRESETS[progress.quality] || QUALITY_PRESETS.medium;
    const baseDpr = deviceProfile.isPhone ? Math.min(window.devicePixelRatio || 1, 1.0) : Math.min(window.devicePixelRatio || 1, preset.maxDpr);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(baseDpr * activeResScale);
    renderer.setSize(window.innerWidth, window.innerHeight);
    resizeMinimap();
    syncMobileBodyClasses();
  }
  window.addEventListener('resize', handleViewportChange);
  window.addEventListener('orientationchange', () => {
    setTimeout(handleViewportChange, 120);
  });

  // Boot quality (Low phone / Medium tablet / High desktop unless overridden), grid & map
  applyQuality(progress.quality, 1.0, false);
  syncMobileBodyClasses();
  spawnRaceGrid(progress.selectedCarId, progress.selectedColor);
  titleUI.sync(getUiState());
  await loadMap(progress.selectedMapId, true);

  const p0 = getPlayer().state;
  camState.pos.set(p0.x + Math.sin(p0.yaw + 0.42) * 8.2, p0.y + 2.35, p0.z + Math.cos(p0.yaw + 0.42) * 8.2);
  camState.lookAt.set(p0.x - Math.sin(p0.yaw) * 4.5, p0.y + 0.95, p0.z - Math.cos(p0.yaw) * 4.5);
  camera.position.copy(camState.pos); camera.lookAt(camState.lookAt);

  let lastTimeMs = performance.now(), accumulator = 0;
  let lastRawFrameMs = 16.0;
  window.__HORIZON_PERF__ = () => ({
    device: deviceProfile,
    quality: progress.quality,
    autoQuality: progress.autoQuality,
    resScale: activeResScale,
    avgFrameMs: Number(adaptiveQuality.getState().avgFrameMs.toFixed(2)),
    lastFrameMs: Number(lastRawFrameMs.toFixed(2)),
    backend: renderer.backend?.isWebGPUBackend ? 'WebGPU' : 'WebGL2',
    mode: gameState.mode,
    steeringMode: progress.steeringMode,
    portraitBlocked: document.body.classList.contains('needs-landscape'),
  });

  function renderTick(nowMs) {
    if (document.hidden || isLoadingMap) { lastTimeMs = nowMs; return; }
    const rawMs = nowMs - lastTimeMs;
    lastTimeMs = nowMs;
    if (rawMs > 0 && rawMs < 500) lastRawFrameMs = rawMs;

    let frameDt = rawMs / 1000;
    if (frameDt > MAX_FRAME_DT) frameDt = MAX_FRAME_DT;
    if (frameDt < 0) frameDt = 0;

    // Adaptive quality loop (steps down >18ms for 3s, up <12ms for 10s)
    adaptiveQuality.sample(rawMs / 1000, gameState.mode === 'racing' && !document.body.classList.contains('needs-landscape'));

    const nowSec = nowMs * 0.001;
    accumulator += frameDt;
    let steps = 0;
    while (accumulator >= FIXED_DT && steps < 6) {
      stepSimulation(FIXED_DT, nowSec);
      accumulator -= FIXED_DT;
      steps++;
    }

    syncCarsAndEffects(frameDt);
    updateCamera(frameDt);
    updateHUD(frameDt, nowSec);
    renderPipeline.render();
  }

  renderer.setAnimationLoop(renderTick);

  // Stop the animation loop completely when tab is hidden to save mobile battery & GPU
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      renderer.setAnimationLoop(null);
      sound.update(0, 0, 0, 0, false, true);
    } else {
      lastTimeMs = performance.now();
      accumulator = 0;
      renderer.setAnimationLoop(renderTick);
    }
  });
}

init();
