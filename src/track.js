import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { terrainHeight, riverInfo, terrainCostFactor, waterSurfaceY } from './terrain.js';
import { clamp } from './noise.js';

const _tangent = new THREE.Vector3();
const _perp = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

function smoothArray(arr, radius, passes = 2) {
  let src = arr.slice();
  for (let p = 0; p < passes; p++) {
    const out = new Array(src.length);
    for (let i = 0; i < src.length; i++) {
      let sum = 0;
      let n = 0;
      for (let k = -radius; k <= radius; k++) {
        const j = clamp(i + k, 0, src.length - 1);
        sum += src[j];
        n++;
      }
      out[i] = sum / n;
    }
    src = out;
  }
  return src;
}

function sampleCurve(anchors, closed = false) {
  const pts = anchors.map((a) => new THREE.Vector3(a.x, 0, a.z));
  if (pts.length < (closed ? 3 : 2)) return null;
  const curve = new THREE.CatmullRomCurve3(pts, closed, 'centripetal', 0.5);
  const approx = curve.getLength();
  const count = clamp(Math.round(approx * 1.45), 48, 1400);
  return { curve, points: curve.getSpacedPoints(count) };
}

export function planTrack(anchors, stations, options = {}) {
  const closed = Boolean(options.closed);
  const sampled = sampleCurve(anchors, closed);
  if (!sampled) return null;
  const { curve, points } = sampled;
  const rawHeights = [];
  const riverAtPoints = [];
  const groundAtPoints = [];

  for (const p of points) {
    const ground = terrainHeight(p.x, p.z);
    const river = riverInfo(p.x, p.z);
    rawHeights.push(ground);
    groundAtPoints.push(ground);
    riverAtPoints.push(river);
  }

  const smoothed = smoothArray(rawHeights, 7, 2);
  const samples = [];
  let dist = 0;
  let bridgeLength = 0;
  let mountainLength = 0;
  let terrainWeighted = 0;
  let waterSegments = 0;

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const t = curve.getTangent(i / Math.max(1, points.length - 1));
    t.y = 0;
    if (t.lengthSq() < 1e-5) t.set(0, 0, 1);
    t.normalize();
    const ground = groundAtPoints[i];
    const river = riverAtPoints[i];
    let y = Math.max(smoothed[i] + 0.55, ground + 0.28);
    if (river.dist < river.width + 3) y = Math.max(y, waterSurfaceY() + 1.2);
    if (i > 0) {
      const dx = p.x - points[i - 1].x;
      const dz = p.z - points[i - 1].z;
      dist += Math.hypot(dx, dz);
    }
    const isWater = river.inWater;
    const factor = terrainCostFactor(p.x, p.z);
    const segLen = i > 0 ? Math.hypot(p.x - points[i - 1].x, p.z - points[i - 1].z) : 0;
    if (isWater) { bridgeLength += segLen; waterSegments++; }
    if (ground > 10) mountainLength += segLen;
    terrainWeighted += segLen * 22 * factor;
    samples.push({
      x: p.x, y, z: p.z, ground, dist,
      tx: t.x, tz: t.z,
      river,
      bridge: isWater || ground < y - 1.15,
      mountain: ground > 10,
    });
  }

  const total = dist;
  const bridgeCost = bridgeLength * 72;
  const tunnelCost = mountainLength * 30;
  const signalCost = total * 4.5;
  const cost = Math.max(320, Math.round(terrainWeighted + bridgeCost + tunnelCost + signalCost));

  let maxFactor = 1;
  for (const s of samples) maxFactor = Math.max(maxFactor, terrainCostFactor(s.x, s.z));
  const bridgeFrac = total > 0 ? bridgeLength / total : 0;
  const mountainFrac = total > 0 ? mountainLength / total : 0;
  const speedFactor = clamp(0.98 - mountainFrac * 0.28 - bridgeFrac * 0.08 - (maxFactor > 3 ? 0.06 : 0), 0.58, 0.98);

  // Stations within a comfortable walking/rail connection radius become stops.
  const served = [];
  if (stations?.length) {
    for (const st of stations) {
      let best = null;
      for (let i = 0; i < samples.length; i += 1) {
        const s = samples[i];
        const d = Math.hypot(s.x - st.x, s.z - st.z);
        if (!best || d < best.d) best = { d, i, s };
      }
      if (best && best.d <= 9) {
        let stopDist = best.s.dist;
        if (closed && stopDist > total - 1.5) stopDist = 0;
        served.push({ stationId: st.id, dist: stopDist, x: st.x, z: st.z, offset: best.d });
      }
    }
  }
  served.sort((a, b) => a.dist - b.dist);
  const unique = [];
  for (const s of served) {
    if (!unique.some((u) => u.stationId === s.stationId)) unique.push(s);
  }

  return {
    anchors: anchors.map((a) => ({ x: a.x, z: a.z, stationId: a.stationId || null })),
    samples,
    length: total,
    cost,
    bridgeLength,
    mountainLength,
    avgFactor: total > 0 ? (terrainWeighted / (total * 22)) : 1,
    speedFactor,
    servedStations: unique,
    closed,
    curve,
  };
}

function ribbonGeometry(samples, offset, width, lift, start = 0, end = Infinity) {
  const pos = [];
  const indices = [];
  let vert = 0;
  let started = false;
  let prev = null;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (s.dist < start || s.dist > end) continue;
    _perp.set(-s.tz, 0, s.tx).normalize();
    const cx = s.x + _perp.x * offset;
    const cz = s.z + _perp.z * offset;
    const hw = width / 2;
    const y = s.y + lift;
    pos.push(cx - _perp.x * hw, y, cz - _perp.z * hw);
    pos.push(cx + _perp.x * hw, y, cz + _perp.z * hw);
    const cur = { x: cx, y, z: cz };
    if (started && prev) {
      const a = vert - 2;
      const b = vert - 1;
      const c = vert;
      const d = vert + 1;
      indices.push(a, b, c, b, d, c);
    }
    started = true;
    prev = cur;
    vert += 2;
  }
  if (!pos.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function addInstancedBoxes(group, geometry, material, matrices, castShadow = false) {
  if (!matrices.length) return null;
  const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
  matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
  mesh.instanceMatrix.needsUpdate = true;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

const lineMaterials = new Set();

function makeLineMaterial(opts) {
  const mat = new LineMaterial({
    linewidth: 4,
    worldUnits: false,
    transparent: false,
    depthWrite: false,
    toneMapped: false,
    ...opts,
  });
  mat.resolution.set(window.innerWidth, window.innerHeight);
  lineMaterials.add(mat);
  return mat;
}

export function updateTrackResolution(width, height) {
  for (const mat of lineMaterials) mat.resolution.set(width, height);
}

export function releaseTrackMaterial(material) {
  if (!material) return;
  lineMaterials.delete(material);
}

function linePoints(samples, closed) {
  const points = [];
  for (const s of samples) points.push(s.x, s.y + 0.9, s.z);
  if (closed && samples.length > 1) {
    const first = samples[0];
    const last = samples[samples.length - 1];
    if (Math.hypot(first.x - last.x, first.z - last.z) > 0.1) {
      points.push(first.x, first.y + 0.9, first.z);
    }
  }
  return points;
}

function makeScreenLine(samples, closed, material) {
  const geo = new LineGeometry();
  geo.setPositions(linePoints(samples, closed));
  const line = new Line2(geo, material);
  line.computeLineDistances();
  return line;
}

function bridgeRuns(samples, closed = false) {
  const n = samples?.length || 0;
  if (n < 2) return [];
  const segmentCount = closed ? n : n - 1;
  const runs = [];
  let current = null;
  for (let k = 0; k < segmentCount; k++) {
    const a = k % n;
    const b = (k + 1) % n;
    const bridge = Boolean(samples[a].bridge || samples[b].bridge);
    if (!current || current.bridge !== bridge) {
      current = { bridge, indices: [a] };
      runs.push(current);
    }
    current.indices.push(b);
  }
  return runs;
}

function makeRunLine(samples, run, material) {
  const positions = [];
  for (const index of run.indices) {
    const s = samples[index];
    positions.push(s.x, s.y + 0.9, s.z);
  }
  if (positions.length < 6) return null;
  const geometry = new LineGeometry();
  geometry.setPositions(positions);
  const line = new Line2(geometry, material);
  line.computeLineDistances();
  return line;
}

function addRailRuns(group, samples, closed) {
  const solidCasing = makeLineMaterial({ color: '#ffffff', linewidth: 8.5 });
  const dashCasing = makeLineMaterial({
    color: '#ffffff', linewidth: 8.5, dashed: true,
    dashSize: 2.4, gapSize: 1.7,
  });
  const solidCore = makeLineMaterial({ color: '#59655f', linewidth: 5.4 });
  const dashCore = makeLineMaterial({
    color: '#59655f', linewidth: 5.4, dashed: true,
    dashSize: 2.4, gapSize: 1.7,
  });
  for (const run of bridgeRuns(samples, closed)) {
    const casing = makeRunLine(samples, run, run.bridge ? dashCasing : solidCasing);
    if (casing) {
      casing.renderOrder = run.bridge ? 3.62 : 3.5;
      group.add(casing);
    }
    const core = makeRunLine(samples, run, run.bridge ? dashCore : solidCore);
    if (core) {
      core.renderOrder = run.bridge ? 5.12 : 5;
      group.add(core);
    }
  }
}

function addServiceRuns(group, samples, closed, colorHex, width, order, options = {}) {
  const base = {
    color: colorHex,
    linewidth: width,
    transparent: true,
    opacity: options.opacity ?? 0.97,
    depthTest: options.depthTest ?? true,
  };
  const solid = makeLineMaterial(base);
  const dashed = makeLineMaterial({
    ...base,
    dashed: true,
    dashSize: options.dashSize ?? 2.4,
    gapSize: options.gapSize ?? 1.7,
  });
  for (const run of bridgeRuns(samples, closed)) {
    const line = makeRunLine(samples, run, run.bridge ? dashed : solid);
    if (!line) continue;
    line.renderOrder = order + (run.bridge ? 0.02 : 0);
    group.add(line);
  }
}
export function createRailwayMesh(plan) {
  const group = new THREE.Group();
  group.userData.isRailway = true;
  const samples = plan.samples;
  if (!samples?.length) return group;

  addRailRuns(group, samples, plan.closed);

  const glowMat = makeLineMaterial({ color: '#59655f', linewidth: 14, transparent: true, opacity: 0, depthTest: false });
  const glow = makeScreenLine(samples, plan.closed, glowMat);
  glow.renderOrder = 6;
  glow.visible = false;
  group.add(glow);
  group.userData.glow = glow;
  group.userData.setSelected = (selected) => {
    glow.visible = selected;
    glowMat.opacity = selected ? 0.22 : 0;
  };

  const hitMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthWrite: false });
  const hit = new THREE.Mesh(ribbonGeometry(samples, 0, 11, 1.0), hitMat);
  hit.userData.isRailwayHit = true;
  hit.renderOrder = 7;
  group.add(hit);
  group.userData.hitMesh = hit;
  return group;
}

export function createTrackMesh(plan, colorHex, options = {}) {
  const group = new THREE.Group();
  group.userData.isTrack = true;
  const samples = plan.samples;
  if (!samples?.length) return group;
  const rank = Math.abs(Number(options.rank) || 0) % 3;
  const width = 4.9 - rank * 0.8;

  addServiceRuns(group, samples, plan.closed, colorHex, width, 8 + rank);

  const glowMat = makeLineMaterial({ color: colorHex, linewidth: width + 6.5, transparent: true, opacity: 0, depthTest: false });
  const glow = makeScreenLine(samples, plan.closed, glowMat);
  glow.renderOrder = 11;
  glow.visible = false;
  group.add(glow);
  group.userData.glow = glow;
  group.userData.setSelected = (selected) => {
    glow.visible = selected;
    glowMat.opacity = selected ? 0.2 : 0;
  };

  const hitMat = new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0, depthWrite: false });
  const hit = new THREE.Mesh(ribbonGeometry(samples, 0, 7.5, 1.1), hitMat);
  hit.userData.isLineHit = true;
  hit.renderOrder = 11.2;
  group.add(hit);
  group.userData.hitMesh = hit;
  group.userData.set2DMode = () => {};
  return group;
}


export function createPreviewMesh(plan, colorHex) {
  const group = new THREE.Group();
  if (!plan?.samples?.length) return group;
  const samples = plan.samples;

  addServiceRuns(group, samples, plan.closed, colorHex, 12, 24, { opacity: 0.16, depthTest: false });
  addServiceRuns(group, samples, plan.closed, colorHex, 5, 25, { opacity: 0.96, depthTest: false });

  const dotHaloMat = new THREE.MeshBasicMaterial({ color: '#ffffff', depthTest: false, toneMapped: false });
  const dotMat = new THREE.MeshBasicMaterial({ color: colorHex, depthTest: false, toneMapped: false });
  const count = plan.anchors.length;
  if (count) {
    const haloGeo = new THREE.CircleGeometry(1.35, 20);
    haloGeo.rotateX(-Math.PI / 2);
    const dotGeo = new THREE.CircleGeometry(0.72, 20);
    dotGeo.rotateX(-Math.PI / 2);
    const halos = new THREE.InstancedMesh(haloGeo, dotHaloMat, count);
    const dots = new THREE.InstancedMesh(dotGeo, dotMat, count);
    const matrix = new THREE.Matrix4();
    plan.anchors.forEach((a, i) => {
      const y = terrainHeight(a.x, a.z) + 1.5;
      matrix.makeTranslation(a.x, y, a.z);
      halos.setMatrixAt(i, matrix);
      matrix.makeTranslation(a.x, y + 0.01, a.z);
      dots.setMatrixAt(i, matrix);
    });
    halos.instanceMatrix.needsUpdate = true;
    dots.instanceMatrix.needsUpdate = true;
    halos.renderOrder = 26;
    dots.renderOrder = 27;
    group.add(halos, dots);
  }
  return group;
}

export function sampleAtDistance(samples, d) {
  if (!samples.length) return null;
  const target = clamp(d, 0, samples[samples.length - 1].dist);
  let lo = 0;
  let hi = samples.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].dist <= target) lo = mid;
    else hi = mid;
  }
  const a = samples[lo];
  const b = samples[Math.min(samples.length - 1, hi)];
  const span = Math.max(0.00001, b.dist - a.dist);
  const t = clamp((target - a.dist) / span, 0, 1);
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
    tx: a.tx + (b.tx - a.tx) * t,
    tz: a.tz + (b.tz - a.tz) * t,
  };
}

export const TRACK_LANE_OFFSET = 1.2;
