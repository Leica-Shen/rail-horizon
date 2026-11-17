import './styles.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { World } from './world.js';
import { Game } from './game.js';
import { UI } from './ui.js';
import { LabelManager } from './labels.js';
import { createPreviewMesh, createRailwayMesh, createTrackMesh, planTrack, releaseTrackMaterial, sampleAtDistance, updateTrackResolution } from './track.js';
import { LINE_COLORS } from './catalog.js';
import { terrainHeight } from './terrain.js';
import { clamp } from './noise.js';
import { getLanguage, initI18n, setLanguage } from './i18n.js';

const SAVE_PREFIX = 'railscape.save.v2.slot';
const LEGACY_SAVE_KEY = 'railscape.save.v2';
const SAVE_SLOT_KEY = 'railscape.slot.v1';
const SAVE_SLOTS = 3;
const app = document.getElementById('app');
const canvas = document.getElementById('scene');
const labelsContainer = document.getElementById('world-labels');
const vehicleLayerEl = document.getElementById('vehicle-layer');

// ---------------------------------------------------------------------------
// Renderer and scene
// ---------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xdde4d8, 170, 430);

const camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.5, 1200);
const HOME_TARGET = new THREE.Vector3(26, 0, 8);
const HOME_OFFSET = new THREE.Vector3(-105, 118, 102);
camera.position.copy(HOME_TARGET).add(HOME_OFFSET);

const controls = new OrbitControls(camera, canvas);
controls.target.copy(HOME_TARGET);
controls.enableDamping = true;
controls.dampingFactor = 0.075;
controls.screenSpacePanning = false;
controls.minDistance = 48;
controls.maxDistance = 400;
controls.minPolarAngle = 0.24;
controls.maxPolarAngle = 1.32;
controls.zoomSpeed = 0.85;
controls.rotateSpeed = 0.55;
controls.panSpeed = 0.9;
controls.mouseButtons = {
  LEFT: THREE.MOUSE.PAN,
  MIDDLE: THREE.MOUSE.DOLLY,
  RIGHT: THREE.MOUSE.ROTATE,
};
controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
controls.enabled = false;
controls.update();

const orthoCamera = new THREE.OrthographicCamera(-100, 100, 100, -100, 1, 1000);
const orthoTarget = new THREE.Vector3(HOME_TARGET.x, 0, HOME_TARGET.z);
let orthoHalfHeight = 145;
orthoCamera.up.set(0, 0, -1);
orthoCamera.position.set(orthoTarget.x, 400, orthoTarget.z);
orthoCamera.lookAt(orthoTarget.x, 0, orthoTarget.z);

function updateOrthoProjection() {
  const aspect = window.innerWidth / Math.max(1, window.innerHeight);
  orthoCamera.left = -orthoHalfHeight * aspect;
  orthoCamera.right = orthoHalfHeight * aspect;
  orthoCamera.top = orthoHalfHeight;
  orthoCamera.bottom = -orthoHalfHeight;
  orthoCamera.updateProjectionMatrix();
}
updateOrthoProjection();

const hemi = new THREE.HemisphereLight('#dfe9ec', '#7c7b64', 1.15);
scene.add(hemi);
const sun = new THREE.DirectionalLight('#fff2d8', 2.15);
sun.position.copy(HOME_TARGET).add(new THREE.Vector3(-95, 155, 85));
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -150;
sun.shadow.camera.right = 150;
sun.shadow.camera.top = 150;
sun.shadow.camera.bottom = -150;
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 480;
sun.shadow.bias = -0.00025;
sun.shadow.normalBias = 0.045;
scene.add(sun);
scene.add(sun.target);
const fill = new THREE.DirectionalLight('#c7d9db', 0.48);
fill.position.set(90, 80, -100);
scene.add(fill);

// ---------------------------------------------------------------------------
// Game, world and visual registries
// ---------------------------------------------------------------------------
const world = new World(scene);
const game = new Game();

const stationRoot = new THREE.Group();
stationRoot.name = 'stations';
const railwayRoot = new THREE.Group();
railwayRoot.name = 'railways';
const lineRoot = new THREE.Group();
lineRoot.name = 'lines';
const trainRoot = new THREE.Group();
trainRoot.name = 'trains';
const fxRoot = new THREE.Group();
fxRoot.name = 'effects';
const stationHitRoot = new THREE.Group();
stationHitRoot.name = 'station-hit-areas';
scene.add(stationRoot, railwayRoot, lineRoot, trainRoot, fxRoot, stationHitRoot);

const stationVisuals = new Map();
const railwayVisuals = new Map();
const lineVisuals = new Map();
const trainVisuals = new Map();
let stationHitMeshes = [];
let railwayHitMeshes = [];
let lineHitMeshes = [];

let ui = null;
let labelManager = null;
let currentTool = 'select';
let speed = 1;
let lastSpeed = 1;
let viewMode = '2d';
let boundariesVisible = true;
let initialSaveLoaded = false;

const trackState = {
  editRailwayId: null,
  anchors: [],
  hoverPoint: null,
  hoverStation: null,
  plan: null,
  committedPlan: null,
  committedValidation: { ok: false, reason: '' },
  committedKey: '',
  previewGroup: null,
  lastCalc: 0,
  canFinish: false,
  closed: false,
  issue: null,
};

const serviceState = {
  editLineId: null,
  stationIds: [],
  closed: false,
  route: null,
  previewGroup: null,
  issue: null,
};

let stationGhost = null;
let pointerDown = null;
let pointerMoved = false;
let pointerDownPos = { x: 0, y: 0 };
let lastPointer = { x: 0, y: 0, inside: false };
let isPanning2D = false;
let pan2DStart = null;
const activePointers = new Map();
let pinchStart = null;
let tween = null;
let lastEnvUpdate = 0;
let lastPickPoint = null;
let lastScaleUpdate = 0;
let lastTopbarTick = 0;

const raycaster = new THREE.Raycaster();
const pointerNdc = new THREE.Vector2();
const tempVec = new THREE.Vector3();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function currentCamera() {
  return viewMode === '2d' ? orthoCamera : camera;
}

function viewRadius() {
  if (viewMode === '2d') {
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    return Math.max(orthoHalfHeight, orthoHalfHeight * aspect) * 1.35 + 50;
  }
  const dist = camera.position.distanceTo(controls.target);
  return clamp(dist * 1.08 + 50, 150, 500);
}

function disposeObject(root) {
  root.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        releaseTrackMaterial(m);
        if (m.map) m.map.dispose();
        m.dispose();
      }
    }
  });
}

function clearChildren(root) {
  while (root.children.length) {
    const child = root.children[0];
    root.remove(child);
    disposeObject(child);
  }
}

function setCursor(cursor) {
  canvas.style.cursor = cursor;
}

// ---------------------------------------------------------------------------
// Visual construction
// ---------------------------------------------------------------------------
function addStationHitArea(station) {
  const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
  hitMat.visible = false; // Raycastable, but never drawn.
  const hit = new THREE.Mesh(new THREE.CylinderGeometry(9.6, 9.6, 18, 12), hitMat);
  hit.position.set(station.x, station.ground + 8.8, station.z);
  hit.userData.stationId = station.id;
  hit.userData.isStationHit = true;
  stationHitRoot.add(hit);
  stationHitMeshes.push(hit);
}

function removeStationHitArea(stationId) {
  const idx = stationHitMeshes.findIndex((m) => m.userData.stationId === stationId);
  if (idx < 0) return;
  const hit = stationHitMeshes[idx];
  stationHitRoot.remove(hit);
  hit.geometry.dispose();
  hit.material.dispose();
  stationHitMeshes.splice(idx, 1);
}

function createStationVisual(station) {
  // Stations are map markers in this 2D product. Keep a lightweight scene node
  // for station state/selection hooks, but do not construct a 3D station model.
  const model = new THREE.Group();
  model.position.set(station.x, station.ground, station.z);
  model.userData.stationId = station.id;
  stationRoot.add(model);
  stationVisuals.set(station.id, model);
  addStationHitArea(station);
  return model;
}

function removeStationVisual(stationId) {
  removeStationHitArea(stationId);
  const visual = stationVisuals.get(stationId);
  if (!visual) return;
  stationRoot.remove(visual);
  disposeObject(visual);
  stationVisuals.delete(stationId);
}

function lineColorFor(line) {
  return line.color || LINE_COLORS[line.colorIndex % LINE_COLORS.length].hex;
}

function createRailwayVisual(railway) {
  const group = createRailwayMesh(railway.plan);
  group.userData.railwayId = railway.id;
  if (group.userData.hitMesh) {
    group.userData.hitMesh.userData.railwayId = railway.id;
    railwayHitMeshes.push(group.userData.hitMesh);
  }
  railwayRoot.add(group);
  railwayVisuals.set(railway.id, group);
  return group;
}

function removeRailwayVisual(railwayId) {
  const group = railwayVisuals.get(railwayId);
  if (!group) return;
  railwayRoot.remove(group);
  if (group.userData.hitMesh) railwayHitMeshes = railwayHitMeshes.filter((m) => m !== group.userData.hitMesh);
  disposeObject(group);
  railwayVisuals.delete(railwayId);
}

function createLineVisual(line) {
  const group = createTrackMesh(line.plan, lineColorFor(line), { rank: line.colorIndex || 0 });
  group.userData.lineId = line.id;
  if (group.userData.hitMesh) {
    group.userData.hitMesh.userData.lineId = line.id;
    lineHitMeshes.push(group.userData.hitMesh);
  }
  // Hide catenary details in the 2D map.
  group.traverse((obj) => {
    if (obj.userData?.hideIn2D) obj.visible = viewMode === '3d';
  });
  group.userData.set2DMode?.(viewMode === '2d');
  lineRoot.add(group);
  lineVisuals.set(line.id, group);
  return group;
}

function removeLineVisual(lineId) {
  const group = lineVisuals.get(lineId);
  if (!group) return;
  lineRoot.remove(group);
  if (group.userData.hitMesh) {
    lineHitMeshes = lineHitMeshes.filter((m) => m !== group.userData.hitMesh);
  }
  disposeObject(group);
  lineVisuals.delete(lineId);
}

function createTrainVisualRecord(train) {
  const type = game.getTrainType(train.typeId);
  if (!type) return null;
  const visual = type.visual || { shape: 'classic', gradient: ['#fbfaf6', '#e6e2d9', '#d4cfc5'], accent: type.color };
  const cars = [];
  const carSpacing = 4.5;
  for (let i = 0; i < type.cars; i++) {
    const el = document.createElement('div');
    el.className = `vehicle-car shape-${visual.shape}${i === 0 ? ' head' : ''}${i === type.cars - 1 ? ' tail' : ''}`;
    el.dataset.type = train.typeId;
    el.style.setProperty('--car-a', visual.gradient?.[0] || '#fffdf7');
    el.style.setProperty('--car-b', visual.gradient?.[1] || '#eae5dc');
    el.style.setProperty('--car-c', visual.gradient?.[2] || '#d7d2c8');
    el.style.setProperty('--car-accent', visual.accent || type.color);
    vehicleLayerEl.appendChild(el);
    cars.push({ el, angle: null, width: 0, height: 0 });
  }
  const record = { type, visual, cars, carSpacing, carLength: 4.15 };
  trainVisuals.set(train.id, record);
  return record;
}


function removeTrainVisual(trainId) {
  const visual = trainVisuals.get(trainId);
  if (!visual) return;
  for (const car of visual.cars) car.el?.remove();
  trainVisuals.delete(trainId);
}

function clearAllVisuals() {
  clearChildren(stationRoot);
  clearChildren(railwayRoot);
  clearChildren(lineRoot);
  clearChildren(trainRoot);
  clearChildren(fxRoot);
  if (vehicleLayerEl) vehicleLayerEl.innerHTML = '';
  clearChildren(stationHitRoot);
  stationVisuals.clear();
  railwayVisuals.clear();
  lineVisuals.clear();
  trainVisuals.clear();
  stationHitMeshes = [];
  railwayHitMeshes = [];
  lineHitMeshes = [];
}

function rebuildVisuals() {
  clearAllVisuals();
  world.setStations(game.stations);
  for (const st of game.stations) createStationVisual(st);
  for (const railway of game.railways) createRailwayVisual(railway);
  for (const line of game.lines) createLineVisual(line);
  for (const train of game.trains) createTrainVisualRecord(train);
  if (labelManager) labelManager.resetGame(game);
  syncSelectionVisuals();
}

function refreshStationVisual(station) {
  removeStationVisual(station.id);
  createStationVisual(station);
  syncSelectionVisuals();
}

function syncSelectionVisuals() {
  const sel = ui?.selection || { type: 'none', id: null };
  for (const [id, visual] of railwayVisuals) {
    const isSelected = sel.type === 'railway' && sel.id === id;
    visual.userData.setSelected?.(isSelected);
  }
  for (const [id, visual] of stationVisuals) {
    const isSelected = sel.type === 'station' && sel.id === id;
    visual.userData.setSelected?.(isSelected);
  }
  for (const [id, group] of lineVisuals) {
    const isSelected = sel.type === 'line' && sel.id === id;
    group.userData.setSelected?.(isSelected);
  }
}

// ---------------------------------------------------------------------------
// Trains
// ---------------------------------------------------------------------------
function sampleExtended(samples, dist, closed = false, totalLength = 0) {
  if (!samples?.length) return null;
  if (closed) {
    const total = totalLength || samples[samples.length - 1].dist;
    if (total <= 0) return samples[0];
    const wrapped = ((dist % total) + total) % total;
    return sampleAtDistance(samples, wrapped);
  }
  const first = samples[0];
  const last = samples[samples.length - 1];
  if (dist < 0) {
    return { x: first.x + first.tx * dist, y: first.y, z: first.z + first.tz * dist, tx: first.tx, tz: first.tz };
  }
  if (dist > last.dist) {
    const extra = dist - last.dist;
    return { x: last.x + last.tx * extra, y: last.y, z: last.z + last.tz * extra, tx: last.tx, tz: last.tz };
  }
  return sampleAtDistance(samples, dist);
}

function angleDelta(from, to) {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function updateTrains(dt = 0.016) {
  if (!vehicleLayerEl) return;
  const pxPerUnit = window.innerHeight / Math.max(1, orthoCamera.top - orthoCamera.bottom);
  const lerpAmount = 1 - Math.exp(-Math.min(0.1, dt) * 18);
  const symbolScale = clamp(pxPerUnit / 2.65, 0.82, 1.55);
  for (const train of game.trains) {
    const visual = trainVisuals.get(train.id);
    const line = game.getLine(train.lineId);
    if (!visual || !line) continue;
    const spacingPx = 20.5 * symbolScale;
    const targetSpacing = spacingPx / Math.max(0.1, pxPerUnit);
    const count = visual.cars.length;
    const fit = Math.min(1, (line.length * 0.88) / Math.max(1, count * targetSpacing));
    const visualSpacing = targetSpacing * fit;
    const widthPx = 17 * symbolScale * Math.max(0.55, fit);
    const heightPx = 8.4 * symbolScale * Math.max(0.7, fit);
    // Keep the map train body inside an open line, and keep its centre
    // independent of travel direction so reversal never makes cars jump.
    const bodyHalf = ((count - 1) * 0.5 + 0.5) * visualSpacing;
    const rawCenter = train.dist;
    const bodyCenter = line.closed
      ? rawCenter
      : clamp(rawCenter, bodyHalf, Math.max(bodyHalf, line.length - bodyHalf));
    for (let i = 0; i < count; i++) {
      const car = visual.cars[i];
      const centerD = bodyCenter + (((count - 1) * 0.5) - i) * visualSpacing;
      const halfWheelbase = visualSpacing * 0.34;
      const frontS = sampleExtended(line.plan.samples, centerD + halfWheelbase, line.closed, line.length);
      const rearS = sampleExtended(line.plan.samples, centerD - halfWheelbase, line.closed, line.length);
      if (!frontS || !rearS) { car.el.style.display = 'none'; continue; }
      const frontP = worldToScreen(frontS.x, frontS.y + 1.0, frontS.z);
      const rearP = worldToScreen(rearS.x, rearS.y + 1.0, rearS.z);
      if (frontP.z < -1 || frontP.z > 1) { car.el.style.display = 'none'; continue; }
      const cx = (frontP.x + rearP.x) / 2;
      const cy = (frontP.y + rearP.y) / 2;
      if (cx < -80 || cx > window.innerWidth + 80 || cy < -80 || cy > window.innerHeight + 80) {
        car.el.style.display = 'none';
        continue;
      }
      car.el.style.display = '';
      const angle = Math.atan2(frontP.y - rearP.y, frontP.x - rearP.x);
      // Smooth heading changes so long curves feel like an articulated train.
      if (car.angle == null) car.angle = angle;
      car.angle += angleDelta(car.angle, angle) * lerpAmount;
      car.el.style.width = `${widthPx.toFixed(1)}px`;
      car.el.style.height = `${heightPx.toFixed(1)}px`;
      car.el.style.transform = `translate3d(${cx.toFixed(1)}px, ${cy.toFixed(1)}px, 0) translate(-50%, -50%) rotate(${car.angle}rad)`;
      car.el.style.zIndex = String(Math.round(cy + (i === 0 ? 1 : 0)));
    }
  }
}


// ---------------------------------------------------------------------------
// Floating revenue and labels
// ---------------------------------------------------------------------------
function projectToScreen(x, y, z) {
  const cam = currentCamera();
  tempVec.set(x, y, z).project(cam);
  return {
    x: (tempVec.x * 0.5 + 0.5) * window.innerWidth,
    y: (-tempVec.y * 0.5 + 0.5) * window.innerHeight,
    z: tempVec.z,
  };
}

const lastRevenueFloat = new Map();
function showFloatingRevenue(station, amount) {
  if (!station || amount < 0.1) return;
  const now = performance.now();
  const last = lastRevenueFloat.get(station.id) || 0;
  if (now - last < 650) return;
  lastRevenueFloat.set(station.id, now);
  const p = projectToScreen(station.x, station.ground + 8.5, station.z);
  if (p.z < -1 || p.z > 1) return;
  const el = document.createElement('div');
  el.className = 'revenue-float';
  el.style.left = `${p.x}px`;
  el.style.top = `${p.y}px`;
  el.innerHTML = `+${amount.toFixed(1)}<small>万</small>`;
  labelsContainer.appendChild(el);
  setTimeout(() => el.remove(), 2000);
}

// ---------------------------------------------------------------------------
// Save / load (three local slots)
// ---------------------------------------------------------------------------
function saveSlotKey(slot) {
  return `${SAVE_PREFIX}${slot}`;
}

function readSaveSlot(slot) {
  try {
    const raw = localStorage.getItem(saveSlotKey(slot));
    if (!raw) return null;
    const data = JSON.parse(raw);
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

function migrateLegacySave() {
  try {
    if (!localStorage.getItem(saveSlotKey(1)) && localStorage.getItem(LEGACY_SAVE_KEY)) {
      localStorage.setItem(saveSlotKey(1), localStorage.getItem(LEGACY_SAVE_KEY));
      localStorage.removeItem(LEGACY_SAVE_KEY);
    }
    if (!localStorage.getItem(SAVE_SLOT_KEY)) localStorage.setItem(SAVE_SLOT_KEY, '1');
  } catch { /* ignore */ }
}

migrateLegacySave();
let currentSlot = clamp(Math.round(Number(localStorage.getItem(SAVE_SLOT_KEY)) || 1), 1, SAVE_SLOTS);

function readSave() {
  return readSaveSlot(currentSlot);
}

function readSaveSlots() {
  return Array.from({ length: SAVE_SLOTS }, (_, index) => {
    const slot = index + 1;
    const data = readSaveSlot(slot);
    return {
      slot,
      current: slot === currentSlot,
      exists: Boolean(data),
      summary: data ? {
        day: Math.floor((data.totalMinutes || 0) / 1440) + 1,
        money: Number(data.money) || 0,
        infiniteFunds: Boolean(data.infiniteFunds),
        stations: data.stations?.length || 0,
        lines: data.lines?.length || 0,
        railways: data.railways?.length || 0,
        trains: data.trains?.length || 0,
        savedAt: Number(data.savedAt) || 0,
      } : null,
    };
  });
}

let saveTimer = null;
function scheduleSave(delay = 800) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => saveGame(false), delay);
}

function saveGame(showToast = true) {
  try {
    const data = game.serialize();
    data.savedAt = Date.now();
    localStorage.setItem(saveSlotKey(currentSlot), JSON.stringify(data));
    localStorage.setItem(SAVE_SLOT_KEY, String(currentSlot));
    if (showToast) ui.toast(`进度已保存到存档 ${currentSlot}`, 'success');
  } catch {
    if (showToast) ui.toast('浏览器未允许本地存档', 'warning');
  }
}

// ---------------------------------------------------------------------------
// UI handlers
// ---------------------------------------------------------------------------
const handlers = {
  setTool(tool) {
    setTool(tool);
  },
  setSpeed(value) {
    if (value === 0) {
      if (game.paused) {
        game.paused = false;
        if (speed === 0) speed = lastSpeed || 1;
      } else {
        lastSpeed = speed || 1;
        game.paused = true;
      }
    } else {
      game.paused = false;
      speed = value;
      lastSpeed = value;
    }
    ui.setSpeed(game.paused ? 0 : speed);
  },
  getSpeed() {
    return game.paused ? 0 : speed;
  },
  zoomMap(factor) {
    orthoHalfHeight = clamp(orthoHalfHeight / factor, 55, 380);
    updateOrthoCamera();
    updateScaleBar(performance.now() + 999);
  },
  resetMap() {
    orthoTarget.set(HOME_TARGET.x, 0, HOME_TARGET.z);
    orthoHalfHeight = 170;
    updateOrthoCamera();
    updateScaleBar(performance.now() + 999);
  },
  focusMap(x, z, height = 90) {
    orthoTarget.set(x, 0, z);
    orthoHalfHeight = clamp(height, 55, 380);
    updateOrthoCamera();
    updateScaleBar(performance.now() + 999);
  },
  saveGame() {
    saveGame(true);
  },
  homeView() {
    flyHome();
  },
  toggleLayers() {
    boundariesVisible = !boundariesVisible;
    document.body.classList.toggle('hide-city-labels', !boundariesVisible);
    ui.toast(`城市标注已${boundariesVisible ? '显示' : '隐藏'}`, 'info');
  },
  cancelBuild() {
    setTool('select');
  },
  finishTrack() {
    finishTrack();
  },
  selectStation(id) {
    selectStation(id);
  },
  selectLine(id) {
    selectLine(id);
  },
  selectRailway(id) {
    selectRailway(id);
  },
  startServiceLine() {
    if (!game.railways.length) {
      ui.toast('还没有铁路设施，请先铺设铁路', 'warning');
      return false;
    }
    const graph = game.getRailGraph();
    const connected = game.stations.filter((st) => graph.adjacency.has(st.id));
    if (connected.length < 2) {
      ui.toast('铁路网至少需要两座接入车站', 'warning');
      return false;
    }
    setTool('service');
    return true;
  },
  createServiceLine(startId, endId, name, closed) {
    const res = game.buildServiceLine(startId, endId, name, closed);
    if (!res.ok) {
      ui.toast(res.reason, 'warning');
      return res;
    }
    ui.selectLine(res.line.id);
    syncSelectionVisuals();
    scheduleSave();
    return res;
  },
  createOrderedServiceLine(stationIds, name, closed) {
    const res = game.buildOrderedServiceLine(stationIds, name, closed);
    if (!res.ok) {
      ui.toast(res.reason, 'warning');
      return res;
    }
    ui.selectLine(res.line.id);
    syncSelectionVisuals();
    scheduleSave();
    return res;
  },
  editLine(id) {
    const line = game.getLine(id);
    if (!line) {
      ui.toast('线路不存在', 'warning');
      return false;
    }
    setTool('service');
    serviceState.editLineId = id;
    serviceState.stationIds = (line.stationIds?.length ? line.stationIds : line.stops.map((s) => s.stationId)).slice();
    serviceState.closed = Boolean(line.closed);
    serviceState.route = null;
    serviceState.issue = null;
    refreshServiceDraft();
    return true;
  },
  updateOrderedServiceLine(lineId, stationIds, name, closed) {
    const res = game.updateOrderedServiceLine(lineId, stationIds, name, closed);
    if (!res.ok) {
      ui.toast(res.reason, 'warning');
      return res;
    }
    ui.selectLine(lineId);
    syncSelectionVisuals();
    scheduleSave();
    return res;
  },
  editRailway(id) {
    const railway = game.getRailway(id);
    if (!railway) {
      ui.toast('铁路不存在', 'warning');
      return false;
    }
    setTool('track');
    trackState.editRailwayId = id;
    trackState.anchors = (railway.anchors || []).map((a) => ({ ...a }));
    trackState.closed = Boolean(railway.closed);
    trackState.committedKey = '';
    trackState.committedPlan = null;
    trackState.committedValidation = { ok: false, reason: '' };
    refreshCommittedTrackPlan();
    buildTrackPlanForHover(performance.now(), true);
    ui.toast(`正在编辑 ${railway.name} · 调整控制点后完成铁路段`, 'info');
    return true;
  },
  resetBuild() {
    if (currentTool === 'track') {
      trackState.anchors = [];
      trackState.closed = false;
      trackState.plan = null;
      trackState.committedPlan = null;
      trackState.committedKey = '';
      trackState.committedValidation = { ok: false, reason: '' };
      trackState.canFinish = false;
      removeTrackPreview();
      ui.updateTrackDraft({ anchors: 0, editing: Boolean(trackState.editRailwayId) });
    } else if (currentTool === 'service') {
      serviceState.stationIds = [];
      serviceState.closed = false;
      serviceState.route = null;
      refreshServiceDraft();
    }
  },
  finishServiceLine() {
    finishServiceLine();
  },
  renameLine(id, name) {
    const res = game.renameLine(id, name);
    if (!res.ok) ui.toast(res.reason, 'warning');
    else scheduleSave();
    return res;
  },
  renameRailway(id, name) {
    const res = game.renameRailway(id, name);
    if (!res.ok) ui.toast(res.reason, 'warning');
    else scheduleSave();
    return res;
  },
  removeRailway(id) {
    const res = game.removeRailway(id);
    if (!res.ok) ui.toast(res.reason, 'warning');
    else if (ui.selection.type === 'railway' && ui.selection.id === id) ui.showNetwork();
    scheduleSave();
    return res;
  },
  startRnd(spec) {
    const res = game.startRnd(spec);
    if (!res.ok) ui.toast(res.reason, 'warning');
    else scheduleSave();
    return res;
  },
  focusLine(id) {
    const line = game.getLine(id);
    if (line) flyTo(line.plan.samples[Math.floor(line.plan.samples.length / 2)]);
  },
  focusStation(id) {
    const st = game.getStation(id);
    if (st) flyTo({ x: st.x, z: st.z });
  },
  upgradeStation(id) {
    const res = game.upgradeStation(id);
    if (!res.ok) ui.toast(res.reason, 'warning');
    syncSelectionVisuals();
  },
  removeStation(id) {
    const res = game.removeStation(id);
    if (!res.ok) ui.toast(res.reason, 'warning');
    else if (ui.selection.type === 'station' && ui.selection.id === id) ui.showNetwork();
    scheduleSave();
  },
  removeLine(id) {
    const res = game.removeLine(id);
    if (!res.ok) ui.toast(res.reason, 'warning');
    else if (ui.selection.type === 'line' && ui.selection.id === id) ui.showNetwork();
    scheduleSave();
  },
  removeTrain(id) {
    const res = game.removeTrain(id);
    if (!res.ok) ui.toast(res.reason, 'warning');
    scheduleSave();
  },
  redeemGift(code) {
    const res = game.redeemGiftCode(code);
    if (res.ok) {
      ui.refresh(true);
      scheduleSave();
    }
    return res;
  },
  buyTrain(lineId, typeId) {
    const res = game.addTrain(lineId, typeId);
    if (!res.ok) {
      ui.toast(res.reason, 'warning');
      return res;
    }
    scheduleSave();
    return res;
  },
  startGame() {
    game.paused = false;
    speed = 1;
    lastSpeed = 1;
    ui.setSpeed(1);
    setTool('select');
    ui.showNetwork();
    ui.toast('先从左侧“铺轨”开始，连接云川站与青岚站', 'info');
  },
  getSaveSlots() {
    return readSaveSlots();
  },
  openSaveMenu(mode = 'load') {
    ui.showSaveSlots(readSaveSlots(), currentSlot, mode);
  },
  loadSave(slot = currentSlot) {
    const target = clamp(Math.round(Number(slot) || currentSlot), 1, SAVE_SLOTS);
    if (target !== currentSlot) saveGame(false);
    const saved = readSaveSlot(target);
    if (!saved) {
      ui.toast('该存档为空', 'warning');
      return false;
    }
    if (!game.load(saved)) {
      ui.toast('存档版本不兼容，已开始新游戏', 'warning');
      return false;
    }
    currentSlot = target;
    try { localStorage.setItem(SAVE_SLOT_KEY, String(currentSlot)); } catch { /* ignore */ }
    rebuildVisuals();
    world.update(orthoTarget, viewRadius(), true);
    ui.showNetwork();
    ui.refresh(true);
    ui.toast(`已读取存档 ${currentSlot}`, 'success');
    return true;
  },
  newSave(slot = currentSlot) {
    const target = clamp(Math.round(Number(slot) || currentSlot), 1, SAVE_SLOTS);
    if (target !== currentSlot) saveGame(false);
    currentSlot = target;
    try {
      localStorage.removeItem(saveSlotKey(target));
      localStorage.setItem(SAVE_SLOT_KEY, String(currentSlot));
    } catch { /* ignore */ }
    clearActiveBuild();
    setTool('select');
    game.newGame();
    game.paused = false;
    speed = 1;
    lastSpeed = 1;
    ui.setSpeed(1);
    rebuildVisuals();
    orthoTarget.set(HOME_TARGET.x, 0, HOME_TARGET.z);
    orthoHalfHeight = 170;
    updateOrthoCamera();
    world.update(orthoTarget, viewRadius(), true);
    ui.showNetwork();
    ui.refresh(true);
    saveGame(false);
    ui.toast(`存档 ${currentSlot} 已新建`, 'success');
    return true;
  },
  deleteSave(slot) {
    const target = clamp(Math.round(Number(slot) || currentSlot), 1, SAVE_SLOTS);
    try { localStorage.removeItem(saveSlotKey(target)); } catch { /* ignore */ }
    return readSaveSlots();
  },
  resetGame() {
    return handlers.newSave(currentSlot);
  },
  openNetwork() {
    setTool('lines');
  },
  openResearch() {
    if (!game.researchPanelUnlocked) {
      ui.toast('需要礼品码 1232026 解锁科研面板', 'warning');
      return false;
    }
    ui.showResearchPanel();
    return true;
  },
  deleteCustomTrain(typeId) {
    const res = game.deleteCustomTrainType(typeId);
    if (!res.ok) ui.toast(res.reason, 'warning');
    else scheduleSave();
    return res;
  },
  toggleLanguage() {
    const next = getLanguage() === 'zh' ? 'en' : 'zh';
    setLanguage(next);
    ui.setLanguageLabel(next);
    ui.refresh(true);
  },
};

ui = new UI(game, handlers);
labelManager = new LabelManager(
  game,
  labelsContainer,
  {
    stationActivated(id) {
      const station = game.getStation(id);
      if (!station) return;
      if (currentTool === 'track') {
        activateTrackStation(station);
      } else if (currentTool === 'service') {
        activateServiceStation(station);
      } else if (currentTool === 'station') {
        ui.toast('这里已有车站，请在地图空白处选择站址', 'info');
      } else {
        selectStation(id);
      }
    },
    cityActivated(x, z) {
      if (currentTool !== 'select') return;
      handlers.focusMap(x, z, 92);
    },
    stationHover(id, entering) {
      if (currentTool === 'service') {
        setCursor(entering ? 'pointer' : 'crosshair');
        return;
      }
      if (currentTool !== 'track') return;
      const station = game.getStation(id);
      if (!station) return;
      if (entering) {
        trackState.hoverStation = station;
        setCursor('pointer');
        if (trackState.anchors.length) buildTrackPlanForHover(performance.now(), true);
      } else if (trackState.hoverStation?.id === id) {
        trackState.hoverStation = null;
        if (trackState.anchors.length) buildTrackPlanForHover(performance.now(), true);
      }
    },
  },
  () => ui.selection,
);

initI18n();
ui.setLanguageLabel(getLanguage());

game.setHooks({
  stationCreated(st) {
    world.setStations(game.stations);
    createStationVisual(st);
    labelManager.syncStations();
    ui.refresh(true);
    scheduleSave();
  },
  stationUpgraded(st) {
    refreshStationVisual(st);
    world.setStations(game.stations);
    labelManager.syncStations();
    ui.refresh(true);
    scheduleSave();
  },
  stationRemoved(st) {
    removeStationVisual(st.id);
    world.setStations(game.stations);
    labelManager.syncStations();
    ui.refresh(true);
    scheduleSave();
  },
  railwayCreated(railway) {
    createRailwayVisual(railway);
    ui.refresh(true);
    scheduleSave();
  },
  railwayRemoved(railway) {
    removeRailwayVisual(railway.id);
    ui.refresh(true);
    scheduleSave();
  },
  railwayRenamed() {
    ui.refresh(true);
    scheduleSave();
  },
  customTrainDeleted() {
    ui.refresh(true);
    scheduleSave();
  },
  lineUpdated(line) {
    removeLineVisual(line.id);
    createLineVisual(line);
    labelManager.syncLines();
    ui.refresh(true);
    scheduleSave();
  },
  railwayUpdated(railway) {
    removeRailwayVisual(railway.id);
    createRailwayVisual(railway);
    ui.refresh(true);
    scheduleSave();
  },
  lineCreated(line) {
    createLineVisual(line);
    labelManager.syncLines();
    ui.refresh(true);
    scheduleSave();
  },
  lineRenamed() {
    labelManager.syncLines();
    ui.refresh(true);
    scheduleSave();
  },
  rndStarted() {
    ui.refresh(true);
    scheduleSave();
  },
  rndCompleted() {
    if (ui.modalRoot?.querySelector('[data-modal-type="rnd-modal"]')) ui.showRndModal();
    else ui.refresh(true);
    scheduleSave();
  },
  trainCreated() {
    const train = game.trains[game.trains.length - 1];
    if (train) createTrainVisualRecord(train);
    ui.refresh(true);
    scheduleSave();
  },
  trainRemoved(train) {
    removeTrainVisual(train.id);
    ui.refresh(true);
    scheduleSave();
  },
  lineRemoved(line) {
    removeLineVisual(line.id);
    labelManager.syncLines();
    ui.refresh(true);
    scheduleSave();
  },
  toast(message, type) {
    ui.toast(message, type);
  },
  revenue({ amount, station }) {
    showFloatingRevenue(station, amount);
  },
  eventStarted() {
    ui.refresh(true);
  },
  objectiveCompleted() {
    ui.refresh(true);
    scheduleSave();
  },
  dayPassed() {
    ui.refresh(true);
    scheduleSave();
  },
  uiRefresh(force) {
    if (force) ui.refresh(false);
    else ui.refresh(false);
  },
});

// ---------------------------------------------------------------------------
// Initial state
// ---------------------------------------------------------------------------
const existingSave = readSave();
const anySave = readSaveSlots().some((slot) => slot.exists);
if (existingSave && game.load(existingSave)) {
  initialSaveLoaded = true;
} else {
  game.newGame();
}
// The game is now a dedicated minimalist 2D map.
viewMode = '2d';
document.body.classList.add('view-2d');
renderer.shadowMap.enabled = false;
scene.fog = null;
stationRoot.visible = false;
trainRoot.visible = false;
world.setViewMode('2d');
orthoTarget.set(HOME_TARGET.x, 0, HOME_TARGET.z);
orthoHalfHeight = 170;
updateOrthoCamera();
rebuildVisuals();
world.update(orthoTarget, viewRadius(), true);
ui.refresh(true);
ui.setViewMode('2d');
ui.setSpeed(1);
labelManager.syncStations();
labelManager.syncLines();

// ---------------------------------------------------------------------------
// Tool modes
// ---------------------------------------------------------------------------
function createStationGhost() {
  const group = new THREE.Group();
  const ringMat = new THREE.MeshBasicMaterial({
    color: '#4ca57c', transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false, depthTest: false, toneMapped: false,
  });
  const fillMat = new THREE.MeshBasicMaterial({
    color: '#4ca57c', transparent: true, opacity: 0.13, side: THREE.DoubleSide, depthWrite: false, depthTest: false, toneMapped: false,
  });
  const ring = new THREE.Mesh(new THREE.RingGeometry(9.2, 10.0, 48), ringMat);
  ring.rotation.x = -Math.PI / 2;
  const disc = new THREE.Mesh(new THREE.CircleGeometry(9.2, 48), fillMat);
  disc.rotation.x = -Math.PI / 2;
  disc.position.y = -0.02;
  const beaconMat = new THREE.MeshBasicMaterial({ color: '#4ca57c', transparent: true, opacity: 0.82, depthWrite: false, depthTest: false, toneMapped: false });
  const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 17, 6), beaconMat);
  beacon.position.y = 8.5;
  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.7, 1.5, 8), beaconMat);
  cap.position.y = 17.5;
  group.add(ring, disc, beacon, cap);
  group.userData.materials = [ringMat, fillMat, beaconMat];
  ring.renderOrder = 30;
  disc.renderOrder = 30;
  beacon.renderOrder = 30;
  cap.renderOrder = 30;
  beacon.visible = false;
  cap.visible = false;
  group.visible = false;
  fxRoot.add(group);
  return group;
}

function setGhostColor(valid) {
  if (!stationGhost) return;
  const color = valid ? '#4ca57c' : '#d9583f';
  for (const m of stationGhost.userData.materials) m.color.set(color);
}

function clearActiveBuild() {
  if (stationGhost) stationGhost.visible = false;
  trackState.editRailwayId = null;
  clearServiceMode();
  if (trackState.previewGroup) {
    fxRoot.remove(trackState.previewGroup);
    disposeObject(trackState.previewGroup);
    trackState.previewGroup = null;
  }
  trackState.anchors = [];
  trackState.plan = null;
  trackState.committedPlan = null;
  trackState.committedValidation = { ok: false, reason: '' };
  trackState.committedKey = '';
  trackState.closed = false;
  trackState.issue = null;
  trackState.hoverStation = null;
  trackState.hoverPoint = null;
  trackState.canFinish = false;
  ui.hideBuildBar();
}

function startStationMode() {
  if (!stationGhost) stationGhost = createStationGhost();
  stationGhost.visible = false;
  ui.updateBuildBarForStationType();
  if (lastPickPoint && lastPointer.inside) updateStationGhost(lastPickPoint);
}

function startTrackMode() {
  trackState.editRailwayId = null;
  trackState.anchors = [];
  trackState.plan = null;
  trackState.committedPlan = null;
  trackState.committedValidation = { ok: false, reason: '' };
  trackState.committedKey = '';
  trackState.closed = false;
  trackState.issue = null;
  trackState.hoverStation = null;
  trackState.hoverPoint = null;
  trackState.canFinish = false;
  ui.updateTrackDraft({ anchors: 0 });
  if (trackState.previewGroup) {
    fxRoot.remove(trackState.previewGroup);
    disposeObject(trackState.previewGroup);
    trackState.previewGroup = null;
  }
}

function removeServicePreview() {
  if (!serviceState.previewGroup) return;
  fxRoot.remove(serviceState.previewGroup);
  disposeObject(serviceState.previewGroup);
  serviceState.previewGroup = null;
}

function syncServiceSelection() {
  labelManager?.setServiceSelection(serviceState.stationIds, serviceState.closed);
}

function refreshServiceDraft() {
  const ids = serviceState.stationIds;
  const route = ids.length >= 2
    ? game.previewOrderedServiceRoute(ids, { closed: serviceState.closed, ignoreCapacity: true })
    : null;
  serviceState.route = route;
  serviceState.issue = route && !route.ok ? route.reason : null;
  removeServicePreview();
  if (route?.ok) {
    serviceState.previewGroup = createPreviewMesh(route.plan, '#a65f49');
    fxRoot.add(serviceState.previewGroup);
  }
  syncServiceSelection();
  ui.updateServiceDraft({
    stationIds: ids,
    closed: serviceState.closed,
    route,
    issue: serviceState.issue,
    editLineId: serviceState.editLineId,
  });
}

function startServiceMode() {
  if (window.innerWidth <= 960) ui.closeInspector();
  serviceState.editLineId = null;
  serviceState.stationIds = [];
  serviceState.closed = false;
  serviceState.route = null;
  serviceState.issue = null;
  removeServicePreview();
  syncServiceSelection();
  ui.updateServiceDraft({ stationIds: [], closed: false, route: null });
  ui.toast('运营线路：按顺序点击车站；再次点击起点站可形成闭环', 'info');
}

function clearServiceMode() {
  removeServicePreview();
  serviceState.editLineId = null;
  serviceState.stationIds = [];
  serviceState.closed = false;
  serviceState.route = null;
  serviceState.issue = null;
  labelManager?.setServiceSelection([], false);
}

function activateServiceStation(station) {
  if (!station || currentTool !== 'service') return;
  if (serviceState.closed) {
    ui.toast('闭环线路已形成，请点击“完成环线”', 'info');
    return;
  }
  const ids = serviceState.stationIds;
  if (!ids.length) {
    if (!game.getRailGraph().adjacency.has(station.id)) {
      ui.toast(`${station.name} 还没有接入铁路`, 'warning');
      return;
    }
    ids.push(station.id);
    refreshServiceDraft();
    ui.toast(`线路起点：${station.name} · 继续点击下一座车站`, 'info');
    return;
  }
  if (station.id === ids[ids.length - 1]) {
    ui.toast('这里已经是当前线路的最后一站', 'info');
    return;
  }
  if (station.id === ids[0]) {
    if (ids.length < 3) {
      ui.toast('闭环线路至少需要三座车站', 'warning');
      return;
    }
    const check = game.previewOrderedServiceRoute(ids, { closed: true, ignoreCapacity: true });
    if (!check.ok) {
      ui.toast(check.reason, 'warning');
      return;
    }
    serviceState.closed = true;
    refreshServiceDraft();
    ui.toast('闭环线路已形成，点击“完成环线”确认', 'success');
    return;
  }
  if (ids.includes(station.id)) {
    ui.toast('同一条线路不能重复经过同一车站', 'warning');
    return;
  }
  const check = game.previewOrderedServiceRoute([...ids, station.id], { closed: false, ignoreCapacity: true });
  if (!check.ok) {
    ui.toast(check.reason, 'warning');
    return;
  }
  ids.push(station.id);
  refreshServiceDraft();
  ui.toast(`已按顺序加入 ${station.name}`, 'info');
}

function finishServiceLine() {
  if (currentTool !== 'service') return;
  if (serviceState.stationIds.length < 2) {
    ui.toast('至少按顺序选择两座车站', 'warning');
    return;
  }
  const route = game.previewOrderedServiceRoute(serviceState.stationIds, { closed: serviceState.closed, excludeLineId: serviceState.editLineId || null });
  if (!route.ok) {
    ui.toast(route.reason || '线路暂不满足开行条件', 'warning');
    refreshServiceDraft();
    return;
  }
  const ids = serviceState.stationIds.slice();
  const closed = serviceState.closed;
  const editLineId = serviceState.editLineId;
  setTool('select');
  ui.showServiceConfirm(route, ids, closed, editLineId);
}

function setTool(tool) {
  if (tool === currentTool && tool !== 'select' && tool !== 'lines' && tool !== 'fleet') {
    // Keep active; still reset a half-finished action when clicking the same tool.
  }
  if (tool !== 'track') {
    if (trackState.previewGroup) {
      fxRoot.remove(trackState.previewGroup);
      disposeObject(trackState.previewGroup);
      trackState.previewGroup = null;
    }
    trackState.editRailwayId = null;
    trackState.anchors = [];
    trackState.plan = null;
    trackState.committedPlan = null;
    trackState.committedValidation = { ok: false, reason: '' };
    trackState.committedKey = '';
    trackState.closed = false;
    trackState.issue = null;
    trackState.canFinish = false;
  }
  if (tool !== 'station' && stationGhost) stationGhost.visible = false;
  if (tool !== 'service') clearServiceMode();
  currentTool = tool;
  ui.hideBuildBar();
  ui.setTool(tool);
  labelManager.setTool(tool);
  if (tool === 'station') {
    startStationMode();
    setCursor('crosshair');
  } else if (tool === 'track') {
    startTrackMode();
    setCursor('crosshair');
    ui.updateTrackDraft({ anchors: 0 });
  } else if (tool === 'service') {
    startServiceMode();
    setCursor('pointer');
  } else {
    setCursor('default');
  }
  syncSelectionVisuals();
}

function selectStation(id) {
  currentTool = 'select';
  ui.setTool('select');
  ui.selectStation(id);
  labelManager.setTool('select');
  setCursor('default');
  syncSelectionVisuals();
}

function selectLine(id) {
  currentTool = 'select';
  ui.setTool('select');
  ui.selectLine(id);
  labelManager.setTool('select');
  setCursor('default');
  syncSelectionVisuals();
}

function selectRailway(id) {
  if (!game.getRailway(id)) return;
  currentTool = 'select';
  ui.setTool('select');
  ui.selectRailway(id);
  labelManager.setTool('select');
  setCursor('default');
  syncSelectionVisuals();
}

// ---------------------------------------------------------------------------
// Pick helpers
// ---------------------------------------------------------------------------
function setPointerFromEvent(e) {
  const rect = canvas.getBoundingClientRect();
  pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
}

function pickGround(e) {
  setPointerFromEvent(e);
  raycaster.setFromCamera(pointerNdc, currentCamera());
  const hits = raycaster.intersectObjects(world.terrainMeshes, false);
  if (hits.length) return hits[0].point.clone();
  // Fall back to the y=0 plane for gaps at the edge of loaded chunks.
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const out = new THREE.Vector3();
  return raycaster.ray.intersectPlane(plane, out) ? out : null;
}

function worldToScreen(x, y, z) {
  tempVec.set(x, y, z).project(currentCamera());
  return {
    x: (tempVec.x * 0.5 + 0.5) * window.innerWidth,
    y: (-tempVec.y * 0.5 + 0.5) * window.innerHeight,
    z: tempVec.z,
  };
}

function pickStation(e) {
  // Large invisible hit volumes make the whole station model clickable, not just
  // a few pixels around its projected base point.
  if (stationHitMeshes.length) {
    setPointerFromEvent(e);
    raycaster.setFromCamera(pointerNdc, currentCamera());
    const hits = raycaster.intersectObjects(stationHitMeshes, false);
    if (hits.length) {
      const st = game.getStation(hits[0].object.userData.stationId);
      if (st) return st;
    }
  }
  const rect = canvas.getBoundingClientRect();
  let best = null;
  const threshold = viewMode === '2d' ? 38 : 40;
  for (const st of game.stations) {
    const p = worldToScreen(st.x, st.ground + 1.8, st.z);
    if (p.z < -1 || p.z > 1) continue;
    const d = Math.hypot(p.x - (e.clientX - rect.left), p.y - (e.clientY - rect.top));
    if (d < threshold && (!best || d < best.d)) best = { station: st, d };
  }
  return best?.station || null;
}

function pickLine(e) {
  if (!lineHitMeshes.length) return null;
  setPointerFromEvent(e);
  raycaster.setFromCamera(pointerNdc, currentCamera());
  const hits = raycaster.intersectObjects(lineHitMeshes, false);
  if (!hits.length) return null;
  const id = hits[0].object.userData.lineId;
  return game.getLine(id);
}

function pickRailway(e) {
  if (!railwayHitMeshes.length) return null;
  setPointerFromEvent(e);
  raycaster.setFromCamera(pointerNdc, currentCamera());
  const hits = raycaster.intersectObjects(railwayHitMeshes, false);
  if (!hits.length) return null;
  const id = hits[0].object.userData.railwayId;
  return game.getRailway(id);
}

// ---------------------------------------------------------------------------
// Hover and previews
// ---------------------------------------------------------------------------
function updateStationGhost(point) {
  if (!stationGhost || !point) return;
  const height = terrainHeight(point.x, point.z);
  stationGhost.position.set(point.x, height + 0.2, point.z);
  const check = game.canPlaceStation(point.x, point.z, ui.stationType);
  setGhostColor(check.ok);
  ui.setStationGhost(check);
  stationGhost.visible = true;
}

function refreshCommittedTrackPlan() {
  const anchors = trackState.anchors;
  const minAnchors = trackState.closed ? 3 : 2;
  const key = `${trackState.closed ? 'C' : 'O'}:${anchors.map((a) => a.stationId || `${a.x.toFixed(1)},${a.z.toFixed(1)}`).join('|')}`;
  if (key === trackState.committedKey && trackState.committedPlan) {
    return trackState.committedPlan;
  }
  trackState.committedKey = key;
  if (anchors.length < minAnchors) {
    trackState.committedPlan = null;
    trackState.committedValidation = {
      ok: false,
      reason: trackState.closed ? '闭环至少需要 3 个路径点' : '至少需要一个起点车站和一个后续路径点',
    };
  } else {
    const plan = planTrack(anchors, game.stations, { closed: trackState.closed });
    trackState.committedPlan = plan;
    trackState.committedValidation = plan
      ? game.validateRailwayPlan(plan)
      : { ok: false, reason: '铁路规划失败' };
  }
  trackState.canFinish = Boolean(trackState.committedPlan && trackState.committedValidation.ok);
  trackState.issue = trackState.committedPlan && !trackState.committedValidation.ok
    ? trackState.committedValidation.reason
    : null;
  return trackState.committedPlan;
}

function removeTrackPreview() {
  if (trackState.previewGroup) {
    fxRoot.remove(trackState.previewGroup);
    disposeObject(trackState.previewGroup);
    trackState.previewGroup = null;
  }
}

function buildTrackPlanForHover(now, force = false) {
  if (currentTool !== 'track') return;
  if (now - trackState.lastCalc < 85 && !force) return;
  trackState.lastCalc = now;
  if (!trackState.anchors.length) {
    removeTrackPreview();
    trackState.plan = null;
    ui.updateTrackDraft({ anchors: 0 });
    return;
  }

  refreshCommittedTrackPlan();

  let previewPlan = null;
  let candidate = null;
  if (!trackState.closed) {
    if (trackState.hoverStation) {
      const st = trackState.hoverStation;
      const alreadyUsed = trackState.anchors.some((a) => a.stationId === st.id);
      if (!alreadyUsed) candidate = { x: st.x, z: st.z, stationId: st.id };
    } else if (trackState.hoverPoint) {
      const last = trackState.anchors[trackState.anchors.length - 1];
      if (Math.hypot(trackState.hoverPoint.x - last.x, trackState.hoverPoint.z - last.z) > 1.5) {
        candidate = { x: trackState.hoverPoint.x, z: trackState.hoverPoint.z };
      }
    }
    if (candidate) {
      previewPlan = planTrack(trackState.anchors.concat(candidate), game.stations, { closed: false });
    }
  }

  if (!previewPlan) previewPlan = trackState.committedPlan;
  if (previewPlan) {
    trackState.plan = previewPlan;
    removeTrackPreview();
    const previewColor = '#65716b';
    trackState.previewGroup = createPreviewMesh(previewPlan, previewColor);
    fxRoot.add(trackState.previewGroup);
    ui.updateTrackDraft({
      anchors: trackState.anchors.length,
      length: previewPlan.length,
      cost: previewPlan.cost,
      bridge: previewPlan.bridgeLength,
      mountain: previewPlan.mountainLength,
      served: previewPlan.servedStations.length,
      canFinish: trackState.canFinish,
      closed: trackState.closed,
      issue: trackState.issue,
      editing: Boolean(trackState.editRailwayId),
    });
  } else {
    trackState.plan = null;
    removeTrackPreview();
    ui.updateTrackDraft({
      anchors: trackState.anchors.length,
      canFinish: false,
      closed: trackState.closed,
      issue: trackState.issue,
      editing: Boolean(trackState.editRailwayId),
    });
  }
}


function updateHover(e) {
  if (!e) return;
  const point = pickGround(e);
  lastPointer = { x: e.clientX, y: e.clientY, inside: true };
  const station = pickStation(e);
  trackState.hoverStation = station;
  trackState.hoverPoint = point;
  lastPickPoint = point;
  if (point) {
    ui.setCoordinates(`E ${String(Math.round(point.x + 500)).padStart(3, '0')} / N ${String(Math.round(500 - point.z)).padStart(3, '0')}`);
  }
  if (currentTool === 'station') {
    if (point) updateStationGhost(point);
    else if (stationGhost) stationGhost.visible = false;
    setCursor('crosshair');
  } else if (currentTool === 'track') {
    buildTrackPlanForHover(performance.now());
    setCursor(station ? 'pointer' : 'crosshair');
  } else if (currentTool === 'service') {
    setCursor(station ? 'pointer' : 'crosshair');
  } else {
    if (station || pickLine(e) || pickRailway(e)) setCursor('pointer');
    else setCursor(isPanning2D ? 'grabbing' : 'default');
  }
}

// ---------------------------------------------------------------------------
// Track station intents (shared by canvas clicks and clickable station labels)
// ---------------------------------------------------------------------------
function activateTrackStation(station) {
  if (!station || currentTool !== 'track') return;
  if (trackState.closed) {
    ui.toast('闭环已形成，请点击“完成闭环并通车”', 'info');
    return;
  }
  if (trackState.anchors.length === 0) {
    trackState.anchors = [{ x: station.x, z: station.z, stationId: station.id }];
    trackState.closed = false;
    trackState.committedKey = '';
    trackState.hoverStation = null;
    ui.updateTrackDraft({ anchors: 1 });
    ui.toast(`铁路起点：${station.name} · 加入控制点，最后点击另一座车站并完成铁路段`, 'info');
    setCursor('crosshair');
    buildTrackPlanForHover(performance.now(), true);
    return;
  }
  const startStationId = trackState.anchors[0].stationId;
  if (station.id === startStationId) {
    if (trackState.anchors.length < 3) {
      ui.toast('闭环至少需要 3 个路径点，请继续增加车站或控制点', 'warning');
      return;
    }
    trackState.closed = true;
    trackState.committedKey = '';
    trackState.hoverStation = null;
    buildTrackPlanForHover(performance.now(), true);
    ui.toast('线路已闭合成环 · 点击“完成闭环并通车”即可建设', 'success');
    return;
  }
  if (trackState.anchors.some((a) => a.stationId === station.id)) {
    ui.toast('该车站已在当前线路路径中', 'info');
    return;
  }
  trackState.anchors.push({ x: station.x, z: station.z, stationId: station.id });
  trackState.committedKey = '';
  trackState.hoverStation = null;
  buildTrackPlanForHover(performance.now(), true);
  ui.toast(`已加入经停站：${station.name}`, 'info');
}

function finishTrack() {
  if (currentTool !== 'track') return;
  refreshCommittedTrackPlan();
  if (!trackState.committedPlan) {
    ui.toast(trackState.committedValidation.reason || '请先规划一条完整线路', 'warning');
    return;
  }
  if (!trackState.committedValidation.ok) {
    ui.toast(trackState.committedValidation.reason || '线路暂不满足通车条件', 'warning');
    return;
  }
  const editingRailwayId = trackState.editRailwayId;
  const result = editingRailwayId
    ? game.updateRailway(editingRailwayId, trackState.committedPlan)
    : game.buildRailway(trackState.committedPlan);
  if (!result.ok) {
    ui.toast(result.reason, 'warning');
    return;
  }
  const railwayId = editingRailwayId || result.railway.id;
  removeTrackPreview();
  trackState.editRailwayId = null;
  trackState.anchors = [];
  trackState.plan = null;
  trackState.committedPlan = null;
  trackState.committedKey = '';
  trackState.closed = false;
  setTool('select');
  ui.selectRailway(railwayId);
  syncSelectionVisuals();
  scheduleSave();
}

// ---------------------------------------------------------------------------
// Canvas interactions
// ---------------------------------------------------------------------------
function handleCanvasClick(e) {
  if (ui.isModalOpen()) return;
  const station = pickStation(e);
  if (currentTool === 'service') {
    if (!station) {
      ui.toast('请按顺序点击车站建立运营线路', 'info');
      return;
    }
    activateServiceStation(station);
    return;
  }
  if (currentTool === 'station') {
    const point = pickGround(e);
    if (!point) return;
    const result = game.buildStation(point.x, point.z, ui.stationType);
    if (!result.ok) {
      ui.toast(result.reason, 'warning');
      return;
    }
    setTool('select');
    ui.selectStation(result.station.id);
    syncSelectionVisuals();
    ui.toast(`选择线路，把 ${result.station.name} 接入路网`, 'info');
    return;
  }
  if (currentTool === 'track') {
    if (!station && trackState.anchors.length === 0) {
      ui.toast('铺轨需要从一座车站开始', 'warning');
      return;
    }
    if (station) {
      activateTrackStation(station);
      return;
    }
    if (trackState.closed) {
      ui.toast('闭环已形成，请点击“完成闭环并通车”', 'info');
      return;
    }
    const point = pickGround(e);
    if (!point) return;
    trackState.anchors.push({ x: point.x, z: point.z });
    trackState.committedKey = '';
    buildTrackPlanForHover(performance.now(), true);
    ui.toast('已加入线路控制点', 'info');
    return;
  }

  // Selection / overview modes.
  if (station) {
    setTool('select');
    ui.selectStation(station.id);
    syncSelectionVisuals();
    return;
  }
  const line = pickLine(e);
  if (line) {
    setTool('select');
    ui.selectLine(line.id);
    syncSelectionVisuals();
    return;
  }
  const railway = pickRailway(e);
  if (railway) {
    setTool('select');
    ui.selectRailway(railway.id);
    syncSelectionVisuals();
    return;
  }
  if (currentTool === 'lines' || currentTool === 'fleet') {
    ui.showNetwork();
  }
}

function onPointerDown(e) {
  if (e.button !== 0) return;
  activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (activePointers.size === 2) {
    const pts = [...activePointers.values()];
    pinchStart = {
      distance: Math.max(12, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)),
      halfHeight: orthoHalfHeight,
    };
    isPanning2D = false;
    pan2DStart = null;
    pointerMoved = true;
  }
  pointerDown = { x: e.clientX, y: e.clientY, time: performance.now() };
  pointerMoved = false;
  pointerDownPos = { x: e.clientX, y: e.clientY };
  if (viewMode === '2d') {
    isPanning2D = true;
    pan2DStart = {
      x: e.clientX,
      y: e.clientY,
      targetX: orthoTarget.x,
      targetZ: orthoTarget.z,
      scale: (2 * orthoHalfHeight) / window.innerHeight,
    };
    canvas.setPointerCapture?.(e.pointerId);
  }
  if (currentTool === 'select' && !pickStation(e)) setCursor(viewMode === '2d' ? 'grabbing' : 'grabbing');
}

function onPointerMove(e) {
  if (activePointers.has(e.pointerId)) activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinchStart && activePointers.size >= 2) {
    const pts = [...activePointers.values()];
    const distance = Math.max(12, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
    orthoHalfHeight = clamp(pinchStart.halfHeight * (pinchStart.distance / distance), 55, 380);
    updateOrthoCamera();
    pointerMoved = true;
    return;
  }
  if (pointerDown) {
    const dx = e.clientX - pointerDownPos.x;
    const dy = e.clientY - pointerDownPos.y;
    if (Math.hypot(dx, dy) > 5) pointerMoved = true;
  }
  if (viewMode === '2d' && isPanning2D && pan2DStart) {
    const dx = e.clientX - pan2DStart.x;
    const dy = e.clientY - pan2DStart.y;
    orthoTarget.x = pan2DStart.targetX - dx * pan2DStart.scale;
    orthoTarget.z = pan2DStart.targetZ - dy * pan2DStart.scale;
    updateOrthoCamera();
    if (Math.hypot(dx, dy) > 3) pointerMoved = true;
    setCursor('grabbing');
    return;
  }
  lastPointer.inside = true;
  updateHover(e);
}

function onPointerUp(e) {
  if (e.button !== 0) return;
  activePointers.delete(e.pointerId);
  if (activePointers.size < 2) pinchStart = null;
  const wasClick = pointerDown && !pointerMoved;
  if (viewMode === '2d' && isPanning2D && pan2DStart) {
    const dx = e.clientX - pan2DStart.x;
    const dy = e.clientY - pan2DStart.y;
    if (Math.hypot(dx, dy) > 3) pointerMoved = true;
    isPanning2D = false;
    pan2DStart = null;
    try { canvas.releasePointerCapture?.(e.pointerId); } catch { /* ignore */ }
  }
  pointerDown = null;
  if (wasClick && e.target === canvas) {
    handleCanvasClick(e);
  } else {
    setCursor(currentTool === 'station' || currentTool === 'track' ? 'crosshair' : 'default');
  }
}

function onPointerLeave() {
  lastPointer.inside = false;
  if (stationGhost && currentTool === 'station') {
    stationGhost.visible = false;
    ui.setStationGhost({ ok: false, reason: '移动到地图上选择站址' });
  }
  if (currentTool === 'track' && trackState.anchors.length) {
    trackState.hoverStation = null;
    trackState.hoverPoint = null;
    buildTrackPlanForHover(performance.now(), true);
  }
}

canvas.addEventListener('pointerdown', onPointerDown);
canvas.addEventListener('pointermove', onPointerMove);
canvas.addEventListener('pointerup', onPointerUp);
canvas.addEventListener('pointerleave', onPointerLeave);
canvas.addEventListener('pointercancel', (e) => {
  activePointers.delete(e.pointerId);
  if (activePointers.size < 2) pinchStart = null;
  isPanning2D = false;
  pan2DStart = null;
  pointerDown = null;
});
canvas.addEventListener('dblclick', (e) => {
  if (viewMode !== '2d' || currentTool !== 'select') return;
  e.preventDefault();
  const rect = canvas.getBoundingClientRect();
  const mx = e.clientX - rect.left;
  const my = e.clientY - rect.top;
  const aspect = rect.width / Math.max(1, rect.height);
  const nx = (mx / rect.width) * 2 - 1;
  const ny = (my / rect.height) * 2 - 1;
  const oldH = orthoHalfHeight;
  const wx = orthoTarget.x + nx * oldH * aspect;
  const wz = orthoTarget.z + ny * oldH;
  const newH = clamp(oldH * 0.68, 55, 380);
  orthoTarget.x = wx - nx * newH * aspect;
  orthoTarget.z = wz - ny * newH;
  orthoHalfHeight = newH;
  updateOrthoCamera();
  updateScaleBar(performance.now() + 999);
});
window.addEventListener('pointerup', (e) => {
  activePointers.delete(e.pointerId);
  if (activePointers.size < 2) pinchStart = null;
  if (pointerDown && (e.target !== canvas)) {
    pointerDown = null;
    isPanning2D = false;
    pan2DStart = null;
  }
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

canvas.addEventListener('wheel', (e) => {
  if (viewMode !== '2d') return;
  e.preventDefault();
  const rect = canvas.getBoundingClientRect();
  const mx = e.clientX - rect.left;
  const my = e.clientY - rect.top;
  const nx = (mx / rect.width) * 2 - 1;
  const ny = (my / rect.height) * 2 - 1;
  const aspect = rect.width / Math.max(1, rect.height);
  const worldX = orthoTarget.x + nx * orthoHalfHeight * aspect;
  const worldZ = orthoTarget.z + ny * orthoHalfHeight;
  const factor = Math.exp(e.deltaY * 0.0012);
  const nextH = clamp(orthoHalfHeight * factor, 55, 380);
  orthoTarget.x = worldX - nx * nextH * aspect;
  orthoTarget.z = worldZ - ny * nextH;
  orthoHalfHeight = nextH;
  updateOrthoCamera();
  updateScaleBar(performance.now());
}, { passive: false });

// ---------------------------------------------------------------------------
// Camera views
// ---------------------------------------------------------------------------
function updateOrthoCamera() {
  orthoCamera.position.set(orthoTarget.x, 400, orthoTarget.z);
  orthoCamera.lookAt(orthoTarget.x, 0, orthoTarget.z);
  updateOrthoProjection();
  orthoCamera.updateMatrixWorld();
}

function flyHome() {
  if (viewMode === '2d') {
    orthoTarget.set(HOME_TARGET.x, 0, HOME_TARGET.z);
    orthoHalfHeight = 145;
    updateOrthoCamera();
  } else {
    tween = {
      start: performance.now(),
      duration: 700,
      fromTarget: controls.target.clone(),
      toTarget: HOME_TARGET.clone(),
      fromPos: camera.position.clone(),
      toPos: HOME_TARGET.clone().add(HOME_OFFSET),
    };
  }
  world.update(controls.target, viewRadius(), true);
}

function flyTo(point) {
  if (!point) return;
  const p = { x: point.x, y: point.y || 0, z: point.z };
  if (viewMode === '2d') {
    orthoTarget.set(p.x, 0, p.z);
    updateOrthoCamera();
    return;
  }
  const offset = camera.position.clone().sub(controls.target);
  const target = new THREE.Vector3(p.x, 0, p.z);
  tween = {
    start: performance.now(),
    duration: 650,
    fromTarget: controls.target.clone(),
    toTarget: target,
    fromPos: camera.position.clone(),
    toPos: target.clone().add(offset),
  };
}

// ---------------------------------------------------------------------------
// Environment / sky
// ---------------------------------------------------------------------------
const ENV_STOPS = [
  { h: 0, top: '#25363d', mid: '#3c4d50', bottom: '#6d604f', fog: '#46575a', hemiSky: '#8da5ad', hemiGround: '#4c4738', sun: '#a8c1d2', sunI: 0.56, hemiI: 1.02, fillI: 0.2, exposure: 0.95 },
  { h: 5.3, top: '#506a74', mid: '#b8a68e', bottom: '#e0bf9b', fog: '#b4a694', hemiSky: '#c6ced2', hemiGround: '#716654', sun: '#f0b884', sunI: 1.05, hemiI: 1.12, fillI: 0.28, exposure: 1.0 },
  { h: 7.2, top: '#b9d0d5', mid: '#dde4d8', bottom: '#f0e6d2', fog: '#dde4d8', hemiSky: '#dfe9ec', hemiGround: '#7c7b64', sun: '#fff2d8', sunI: 2.15, hemiI: 1.15, fillI: 0.48, exposure: 1.05 },
  { h: 15.6, top: '#c1d5d9', mid: '#e1e4d5', bottom: '#f0e4cc', fog: '#e0e2d4', hemiSky: '#e1e9e9', hemiGround: '#7e7a62', sun: '#ffebca', sunI: 2.0, hemiI: 1.1, fillI: 0.45, exposure: 1.05 },
  { h: 18.0, top: '#8198a1', mid: '#d9b18f', bottom: '#e4c39f', fog: '#c7b19b', hemiSky: '#c1c8ca', hemiGround: '#6e604e', sun: '#f0a76f', sunI: 1.25, hemiI: 1.0, fillI: 0.26, exposure: 1.0 },
  { h: 20.4, top: '#3a5058', mid: '#6d6460', bottom: '#8c6b52', fog: '#625f58', hemiSky: '#99a7ab', hemiGround: '#504838', sun: '#b4a39e', sunI: 0.62, hemiI: 0.93, fillI: 0.18, exposure: 0.94 },
  { h: 24, top: '#25363d', mid: '#3c4d50', bottom: '#6d604f', fog: '#46575a', hemiSky: '#8da5ad', hemiGround: '#4c4738', sun: '#a8c1d2', sunI: 0.56, hemiI: 1.02, fillI: 0.2, exposure: 0.95 },
];

function lerpColor(a, b, t) {
  return new THREE.Color(a).lerp(new THREE.Color(b), t);
}

function updateEnvironment(force = false) {
  const now = performance.now();
  if (!force && now - lastEnvUpdate < 900) return;
  lastEnvUpdate = now;
  document.body.classList.toggle('weather', viewMode === '3d' && game.activeEvent?.kind === 'weather');
  if (viewMode === '2d') {
    world.materials.building.emissiveIntensity = 0;
    document.documentElement.style.setProperty('--sky-top', '#e8e2d4');
    document.documentElement.style.setProperty('--sky-mid', '#e6dfd0');
    document.documentElement.style.setProperty('--sky-bottom', '#e5dece');
    hemi.intensity = 1.55;
    sun.intensity = 1.45;
    fill.intensity = 0.22;
    renderer.toneMappingExposure = 1.12;
    return;
  }
  const hour = game.getHour();
  let a = ENV_STOPS[ENV_STOPS.length - 2];
  let b = ENV_STOPS[ENV_STOPS.length - 1];
  for (let i = 0; i < ENV_STOPS.length - 1; i++) {
    if (hour >= ENV_STOPS[i].h && hour <= ENV_STOPS[i + 1].h) {
      a = ENV_STOPS[i];
      b = ENV_STOPS[i + 1];
      break;
    }
  }
  const span = Math.max(0.001, b.h - a.h);
  const t = clamp((hour - a.h) / span, 0, 1);
  const s = t * t * (3 - 2 * t);
  const blend = (key) => lerpColor(a[key], b[key], s);
  const skyTop = blend('top');
  const skyMid = blend('mid');
  const skyBottom = blend('bottom');
  const fogColor = blend('fog');
  document.documentElement.style.setProperty('--sky-top', `#${skyTop.getHexString()}`);
  document.documentElement.style.setProperty('--sky-mid', `#${skyMid.getHexString()}`);
  document.documentElement.style.setProperty('--sky-bottom', `#${skyBottom.getHexString()}`);
  if (scene.fog) scene.fog.color.copy(fogColor);
  hemi.color.copy(blend('hemiSky'));
  hemi.groundColor.copy(blend('hemiGround'));
  hemi.intensity = a.hemiI + (b.hemiI - a.hemiI) * s;
  sun.color.copy(blend('sun'));
  sun.intensity = a.sunI + (b.sunI - a.sunI) * s;
  fill.intensity = a.fillI + (b.fillI - a.fillI) * s;
  renderer.toneMappingExposure = a.exposure + (b.exposure - a.exposure) * s;
  const nightGlow = clamp(1 - sun.intensity / 1.7, 0, 1);
  world.materials.building.emissiveIntensity = nightGlow * 0.9;
}

function updateLightTarget() {
  const target = viewMode === '2d' ? orthoTarget : controls.target;
  sun.position.set(target.x - 95, 155, target.z + 85);
  sun.target.position.set(target.x, 0, target.z);
  sun.target.updateMatrixWorld();
  fill.position.set(target.x + 90, 80, target.z - 100);
}

function updateScaleBar(now) {
  if (now - lastScaleUpdate < 250) return;
  lastScaleUpdate = now;
  const el = document.getElementById('scalebar');
  if (!el) return;
  let unitsPerPixel;
  if (viewMode === '2d') unitsPerPixel = (2 * orthoHalfHeight) / window.innerHeight;
  else {
    const dist = camera.position.distanceTo(controls.target);
    const visibleHeight = 2 * dist * Math.tan((camera.fov * Math.PI / 180) / 2);
    unitsPerPixel = visibleHeight / window.innerHeight;
  }
  const choices = [2, 5, 10, 20, 25, 50, 100, 200, 500];
  const targetPx = 62;
  let chosen = choices[0];
  for (const c of choices) {
    const px = c / unitsPerPixel;
    if (px <= 90) chosen = c;
  }
  const width = clamp(chosen / unitsPerPixel, 20, 100);
  el.querySelector('i').style.width = `${width.toFixed(0)}px`;
  el.querySelector('span').textContent = `${chosen} km`;
}

// ---------------------------------------------------------------------------
// Animation loop
// ---------------------------------------------------------------------------
let lastTime = performance.now();
let lastSaveAt = performance.now();

function animate(frameTime) {
  requestAnimationFrame(animate);
  const now = performance.now();
  const dt = clamp((now - lastTime) / 1000, 0, 0.05);
  lastTime = now;

  if (viewMode === '2d') {
    tween = null;
    updateOrthoCamera();
  } else if (tween) {
    const t = clamp((now - tween.start) / tween.duration, 0, 1);
    const smooth = t * t * (3 - 2 * t);
    controls.target.lerpVectors(tween.fromTarget, tween.toTarget, smooth);
    camera.position.lerpVectors(tween.fromPos, tween.toPos, smooth);
    if (t >= 1) tween = null;
  } else {
    controls.update();
    if (Math.abs(controls.target.y) > 0.001) {
      const dy = controls.target.y;
      controls.target.y = 0;
      camera.position.y -= dy;
    }
    camera.updateMatrixWorld();
  }

  if (!ui.isModalOpen()) {
    game.simulate(dt, game.paused ? 0 : speed);
  }
  updateTrains(dt);
  updateEnvironment();
  updateLightTarget();

  const activeTarget = viewMode === '2d' ? orthoTarget : controls.target;
  world.update(activeTarget, viewRadius(), false);
  if (scene.fog) {
    const dist = camera.position.distanceTo(controls.target);
    scene.fog.near = Math.max(90, dist * 0.72);
    scene.fog.far = Math.max(230, dist * 1.72 + 90);
  }
  updateStationGhostHoverOnCamera();
  syncSelectionVisuals();

  renderer.render(scene, currentCamera());
  labelManager.update(currentCamera(), window.innerWidth, window.innerHeight, activeTarget, viewRadius(), viewMode);
  if (now - lastTopbarTick > 140) {
    lastTopbarTick = now;
    ui.updateTopbar();
  }
  updateScaleBar(now);

  if (now - lastSaveAt > 15000) {
    lastSaveAt = now;
    if (!ui.isModalOpen()) saveGame(false);
  }
}

function updateStationGhostHoverOnCamera() {
  if (currentTool !== 'station' || !stationGhost || !lastPointer.inside || !lastPickPoint) return;
  // Keep the ghost anchored to the sampled terrain as the camera moves.
  stationGhost.position.y = terrainHeight(lastPickPoint.x, lastPickPoint.z) + 0.2;
}

// ---------------------------------------------------------------------------
// Resize / keyboard / boot
// ---------------------------------------------------------------------------
function onResize() {
  renderer.setSize(window.innerWidth, window.innerHeight);
  camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
  camera.updateProjectionMatrix();
  updateOrthoProjection();
  updateOrthoCamera();
  updateScaleBar(performance.now() + 999);
}
window.addEventListener('resize', onResize);

document.addEventListener('keydown', (e) => {
  if (ui.isModalOpen()) return;
  const interactive = e.target?.closest?.('button, input, textarea, select, [contenteditable="true"]');
  if (interactive && e.key !== 'Escape') return;
  const cmd = e.metaKey || e.ctrlKey;
  if (cmd && e.key.toLowerCase() === 's') {
    e.preventDefault();
    saveGame(true);
    return;
  }
  if (e.key === 'Escape') {
    if (currentTool === 'track' || currentTool === 'station' || currentTool === 'service') setTool('select');
    return;
  }
  if (e.code === 'Space') {
    e.preventDefault();
    handlers.setSpeed(game.paused ? lastSpeed : 0);
    return;
  }
  if (e.key === 'Enter' && currentTool === 'track') {
    e.preventDefault();
    finishTrack();
    return;
  }
  if (e.key === 'Enter' && currentTool === 'service') {
    e.preventDefault();
    finishServiceLine();
    return;
  }
  if (e.key === 'Backspace' && currentTool === 'service' && serviceState.stationIds.length > 0) {
    e.preventDefault();
    if (serviceState.closed) {
      serviceState.closed = false;
      refreshServiceDraft();
      ui.toast('已重新打开闭环，可继续添加车站', 'info');
    } else {
      const removed = serviceState.stationIds.pop();
      refreshServiceDraft();
      ui.toast(`已撤销 ${game.getStation(removed)?.name || '上一站'}`, 'info');
    }
    return;
  }
  if (e.key === 'Backspace' && currentTool === 'track' && trackState.anchors.length > 0) {
    e.preventDefault();
    if (trackState.closed) {
      trackState.closed = false;
      trackState.committedKey = '';
      buildTrackPlanForHover(performance.now(), true);
      ui.toast('已重新打开闭环，可继续增加路径点', 'info');
    } else {
      trackState.anchors.pop();
      trackState.committedKey = '';
      buildTrackPlanForHover(performance.now(), true);
      ui.toast('已撤销上一个控制点', 'info');
    }
    return;
  }
  const key = e.key.toLowerCase();
  if (key === 'v') setTool('select');
  else if (key === 's') setTool('station');
  else if (key === 't') setTool('track');
  else if (key === 'l') setTool('lines');
  else if (key === 'f') setTool('fleet');
});

window.addEventListener('beforeunload', () => {
  try { saveGame(false); } catch { /* ignore */ }
});

// Boot polish: small delay lets initial terrain chunks settle before revealing the scene.
setTimeout(() => {
  updateEnvironment(true);
  ui.setSpeed(1);
  ui.hideLoading();
  if (!initialSaveLoaded) {
    game.paused = true;
    ui.showWelcome(anySave);
  } else {
    ui.toast('已恢复上次运营进度', 'info');
  }
}, 420);

updateEnvironment(true);
updateScaleBar(performance.now() + 999);

// Debug / developer bridge (also handy for automated visual checks).
window.__RAILSCAPE__ = {
  game,
  ui,
  world,
  camera,
  orthoCamera,
  controls,
  renderer,
  setTool,
  selectStation,
  selectLine,
  planTrack,
  saveGame,
  setLanguage,
  getLanguage,
  readSaveSlots,
  resetGame: handlers.resetGame,
  finishTrack,
  addTrain: handlers.buyTrain,
  rebuildVisuals,
  focusMap: handlers.focusMap,
  zoomMap: handlers.zoomMap,
  resetMap: handlers.resetMap,
  editLine: handlers.editLine,
  editRailway: handlers.editRailway,
  worldToScreen,
  terrainHeight,
  get viewMode() { return viewMode; },
  get lineVisuals() { return lineVisuals; },
  get trainVisuals() { return trainVisuals; },
  get initialSaveLoaded() { return initialSaveLoaded; },
};

requestAnimationFrame(animate);
