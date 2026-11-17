import * as THREE from 'three';
import {
  CHUNK_SIZE, ADMIN_CELL, terrainHeight, riverInfo, getCitiesNear, getCityLayout,
  getCityBoundary, getUrbanBoundary, waterSurfaceY, districtNameAt, RIVER_FAMILIES,
} from './terrain.js';
import { hashInt, mulberry32, clamp } from './noise.js';

const UP = new THREE.Vector3(0, 1, 0);

const HYPSOMETRIC = [
  { h: -2.0, c: '#edf4f2' },
  { h: 0.0, c: '#fcfbf2' },
  { h: 1.8, c: '#f3f0dc' },
  { h: 3.5, c: '#e4eac4' },
  { h: 6.0, c: '#d0ddac' },
  { h: 9.0, c: '#c8d29a' },
  { h: 12.0, c: '#e0ce9f' },
  { h: 16.0, c: '#d0b47f' },
  { h: 20.0, c: '#c1a06a' },
  { h: 26.0, c: '#b28e5d' },
  { h: 32.0, c: '#ece7db' },
];

function elevationColor(h) {
  let a = HYPSOMETRIC[0];
  let b = HYPSOMETRIC[HYPSOMETRIC.length - 1];
  for (let i = 0; i < HYPSOMETRIC.length - 1; i++) {
    if (h >= HYPSOMETRIC[i].h && h <= HYPSOMETRIC[i + 1].h) {
      a = HYPSOMETRIC[i];
      b = HYPSOMETRIC[i + 1];
      break;
    }
    if (h > HYPSOMETRIC[HYPSOMETRIC.length - 1].h) {
      a = b = HYPSOMETRIC[HYPSOMETRIC.length - 1];
    }
  }
  const span = Math.max(0.001, b.h - a.h);
  const t = clamp((h - a.h) / span, 0, 1);
  return new THREE.Color(a.c).lerp(new THREE.Color(b.c), t);
}

function terrainVertexColor(x, z, h, river, detail) {
  const rv = river;
  if (rv.dist < rv.width + 0.7) return new THREE.Color('#e3efef');
  if (rv.dist < rv.width + 3.2) return new THREE.Color('#eef3ed');
  const c = elevationColor(h);
  const v = (detail - 0.5) * 0.035;
  c.offsetHSL(0, 0, v);
  return c;
}

function cityBoundarySegments(city, bounds) {
  const pts = getCityBoundary(city);
  const pos = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const mx = (a.x + b.x) / 2;
    const mz = (a.z + b.z) / 2;
    if (mx < bounds.x0 || mx > bounds.x1 || mz < bounds.z0 || mz > bounds.z1) continue;
    if (i % 4 === 3) continue;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.001) continue;
    const px = (-dz / len) * 0.32;
    const pz = (dx / len) * 0.32;
    const ya = terrainHeight(a.x, a.z) + 0.33;
    const yb = terrainHeight(b.x, b.z) + 0.33;
    pos.push(
      a.x - px, ya, a.z - pz,
      a.x + px, ya, a.z + pz,
      b.x - px, yb, b.z - pz,
      b.x + px, yb, b.z + pz,
    );
  }
  return pos;
}

function createFacadeTextures() {
  const make = (litOnly) => {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = litOnly ? '#000000' : '#ffffff';
    ctx.fillRect(0, 0, 128, 256);
    const rng = mulberry32(9182);
    const cols = 4;
    const rows = 12;
    const left = 10;
    const top = 15;
    const cellW = (128 - left * 2) / cols;
    const cellH = (256 - top - 14) / rows;
    if (!litOnly) {
      // subtle facade banding and vertical structure
      ctx.fillStyle = 'rgba(117, 127, 121, 0.10)';
      for (let r = 0; r < rows; r++) ctx.fillRect(0, top + r * cellH + cellH - 2, 128, 1.5);
      ctx.fillStyle = 'rgba(96, 107, 100, 0.08)';
      for (let c = 0; c <= cols; c++) ctx.fillRect(left - 2 + c * cellW - 1, top, 2, 240 - top);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
      ctx.fillRect(0, 7, 128, 3);
    }
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const lit = rng() > 0.66;
        if (litOnly && !lit) continue;
        const x = left + c * cellW + cellW * 0.18;
        const y = top + r * cellH + cellH * 0.22;
        const w = cellW * 0.64;
        const h = cellH * 0.48;
        if (litOnly) {
          ctx.fillStyle = rng() > 0.46 ? 'rgba(255, 196, 112, 0.96)' : 'rgba(255, 229, 173, 0.8)';
        } else {
          ctx.fillStyle = lit ? 'rgba(82, 113, 113, 0.62)' : 'rgba(51, 76, 79, 0.82)';
        }
        ctx.fillRect(x, y, w, h);
        if (!litOnly) {
          ctx.fillStyle = 'rgba(255,255,255,0.22)';
          ctx.fillRect(x + 1, y + 1, w - 2, 1);
        }
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = 4;
    return tex;
  };
  return { day: make(false), lit: make(true) };
}

function urbanBoundarySegments(city, bounds) {
  const pts = getUrbanBoundary(city);
  const pos = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const mx = (a.x + b.x) / 2;
    const mz = (a.z + b.z) / 2;
    if (mx < bounds.x0 || mx > bounds.x1 || mz < bounds.z0 || mz > bounds.z1) continue;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.001) continue;
    const px = (-dz / len) * 0.16;
    const pz = (dx / len) * 0.16;
    const ya = terrainHeight(a.x, a.z) + 0.3;
    const yb = terrainHeight(b.x, b.z) + 0.3;
    pos.push(
      a.x - px, ya, a.z - pz, a.x + px, ya, a.z + pz,
      b.x - px, yb, b.z - pz, b.x + px, yb, b.z + pz,
    );
  }
  return pos;
}

export class World {
  constructor(scene) {
    this.scene = scene;
    this.root = new THREE.Group();
    this.root.name = 'world';
    scene.add(this.root);
    this.chunks = new Map();
    this.terrainMeshes = [];
    this.stationObstacles = [];
    this.target = new THREE.Vector3();
    this.loadRadius = 260;
    this.viewMode = '3d';
    this.facadeTextures = createFacadeTextures();
    this.materials = {
      terrain: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0, flatShading: true }),
      water: new THREE.MeshStandardMaterial({
        color: '#cfe6ea', roughness: 1, metalness: 0, transparent: true, opacity: 0.92, depthWrite: false,
      }),
      terrainFlat: new THREE.MeshBasicMaterial({ vertexColors: true }),
      waterFlat: new THREE.MeshBasicMaterial({ color: '#cfe6ea', transparent: true, opacity: 0.95, depthWrite: false }),
      treeCrown: new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, flatShading: true }),
      treeTrunk: new THREE.MeshStandardMaterial({ color: '#65503b', roughness: 1 }),
      rock: new THREE.MeshStandardMaterial({ color: '#898981', roughness: 0.98, flatShading: true }),
      building: new THREE.MeshStandardMaterial({
        color: '#ffffff', roughness: 0.86, flatShading: false,
        map: this.facadeTextures.day, emissiveMap: this.facadeTextures.lit,
        emissive: '#ffca83', emissiveIntensity: 0,
      }),
      roof: new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.86 }),
      roofUnit: new THREE.MeshStandardMaterial({ color: '#6c736f', roughness: 0.92, metalness: 0.08 }),
      cityBoundary: new THREE.MeshBasicMaterial({ color: '#91a4a7', transparent: true, opacity: 0.62, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
      urbanBoundary: new THREE.MeshBasicMaterial({ color: '#b6a994', transparent: true, opacity: 0.72, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
      districtBoundary: new THREE.MeshBasicMaterial({ color: '#4f8989', transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
      lamppost: new THREE.MeshStandardMaterial({ color: '#494f4b', roughness: 0.6, metalness: 0.3 }),
    };
    this.buildingBodyGeo = new THREE.BoxGeometry(1, 1, 1);
    this.buildingBodyGeo.translate(0, 0.5, 0);
    this.buildingRoofGeo = new THREE.BoxGeometry(1, 1, 1);
    this.buildingRoofGeo.translate(0, 0.5, 0);
    this.roofUnitGeo = new THREE.BoxGeometry(1, 1, 1);
    this.roofUnitGeo.translate(0, 0.5, 0);
    this.treeCrownGeo = new THREE.ConeGeometry(1, 2.7, 6);
    this.treeCrownGeo.translate(0, 1.35, 0);
    this.treeTrunkGeo = new THREE.CylinderGeometry(0.11, 0.17, 1.8, 5);
    this.treeTrunkGeo.translate(0, 0.9, 0);
    this.rockGeo = new THREE.DodecahedronGeometry(1, 0);
    this.rockGeo.translate(0, 0.6, 0);
    this.sharedGeometries = new Set([
      this.buildingBodyGeo, this.buildingRoofGeo, this.roofUnitGeo, this.treeCrownGeo, this.treeTrunkGeo, this.rockGeo,
    ]);
    this.boundariesVisible = true;
    this.lastUpdate = 0;
  }

  setStations(stations) {
    this.stationObstacles = stations.map((s) => ({ x: s.x, z: s.z, r: 12 + (s.type === 'hub' ? 8 : s.type === 'intercity' ? 4 : 1) }));
    this.rebuildAll();
  }

  setBoundariesVisible(visible) {
    this.boundariesVisible = visible;
    this.root.traverse((obj) => {
      if (!obj.isMesh) return;
      if (obj.material === this.materials.cityBoundary || obj.material === this.materials.districtBoundary) obj.visible = visible;
    });
  }

  setViewMode(mode) {
    this.viewMode = mode;
    this.root.traverse((obj) => {
      if (obj.userData?.hideIn2D) obj.visible = mode === '3d';
      if (obj.userData?.isTerrain) obj.material = mode === '2d' ? this.materials.terrainFlat : this.materials.terrain;
      if (obj.userData?.isWater) obj.material = mode === '2d' ? this.materials.waterFlat : this.materials.water;
    });
    this.materials.cityBoundary.opacity = 0.62;
    this.materials.urbanBoundary.opacity = 0.72;
    this.materials.districtBoundary.opacity = 0;
  }

  rebuildAll() {
    for (const chunk of this.chunks.values()) this.disposeChunk(chunk);
    this.chunks.clear();
    this.terrainMeshes = [];
    this.update(this.target, this.loadRadius, true);
  }

  update(target, radius, force = false) {
    this.target.copy(target);
    this.loadRadius = radius;
    const now = performance.now();
    if (!force && now - this.lastUpdate < 110) return;
    this.lastUpdate = now;
    const cs = CHUNK_SIZE;
    const minCx = Math.floor((target.x - radius) / cs) - 1;
    const maxCx = Math.floor((target.x + radius) / cs) + 1;
    const minCz = Math.floor((target.z - radius) / cs) - 1;
    const maxCz = Math.floor((target.z + radius) / cs) + 1;

    for (const [key, chunk] of this.chunks) {
      if (chunk.cx < minCx - 1 || chunk.cx > maxCx + 1 || chunk.cz < minCz - 1 || chunk.cz > maxCz + 1) {
        this.disposeChunk(chunk);
        this.chunks.delete(key);
      }
    }

    let created = 0;
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const key = `${cx},${cz}`;
        if (this.chunks.has(key)) continue;
        if (created > 30) continue; // amortize huge jumps
        const chunk = this.buildChunk(cx, cz);
        this.chunks.set(key, chunk);
        created++;
      }
    }

    this.terrainMeshes = [];
    for (const chunk of this.chunks.values()) {
      if (chunk.terrain) this.terrainMeshes.push(chunk.terrain);
    }
  }

  disposeChunk(chunk) {
    chunk.group.traverse((obj) => {
      if (obj.geometry && !this.sharedGeometries.has(obj.geometry)) obj.geometry.dispose();
      if (obj.material && obj.material !== this.materials.terrain && obj.material !== this.materials.water) {
        // Shared materials are owned by the world; only per-chunk materials are disposed.
        if (!Object.values(this.materials).includes(obj.material)) obj.material.dispose();
      }
    });
    this.root.remove(chunk.group);
  }

  buildChunk(cx, cz) {
    const cs = CHUNK_SIZE;
    const x0 = cx * cs;
    const z0 = cz * cs;
    const group = new THREE.Group();
    group.name = `chunk-${cx}-${cz}`;
    const bounds = { x0, x1: x0 + cs, z0, z1: z0 + cs };
    const segmentCount = 48;
    const verts = (segmentCount + 1) * (segmentCount + 1);
    const positions = new Float32Array(verts * 3);
    const colors = new Float32Array(verts * 3);
    const heights = new Float32Array(verts);
    const rivers = [];

    let k = 0;
    for (let iz = 0; iz <= segmentCount; iz++) {
      const z = z0 + (iz / segmentCount) * cs;
      for (let ix = 0; ix <= segmentCount; ix++) {
        const x = x0 + (ix / segmentCount) * cs;
        const h = terrainHeight(x, z);
        const rv = riverInfo(x, z);
        const detail = ((x * 0.043 + z * 0.031) % 1 + 1) % 1;
        const col = terrainVertexColor(x, z, h, rv, detail);
        positions[k * 3] = x;
        positions[k * 3 + 1] = h;
        positions[k * 3 + 2] = z;
        colors[k * 3] = col.r;
        colors[k * 3 + 1] = col.g;
        colors[k * 3 + 2] = col.b;
        heights[k] = h;
        rivers[k] = rv;
        k++;
      }
    }

    const indices = [];
    for (let iz = 0; iz < segmentCount; iz++) {
      for (let ix = 0; ix < segmentCount; ix++) {
        const a = iz * (segmentCount + 1) + ix;
        const b = a + 1;
        const c = a + segmentCount + 1;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const terrain = new THREE.Mesh(geo, this.materials.terrain);
    terrain.receiveShadow = true;
    terrain.castShadow = false;
    terrain.userData.isTerrain = true;
    terrain.material = this.viewMode === '2d' ? this.materials.terrainFlat : this.materials.terrain;
    group.add(terrain);

    // Water is built as smooth ribbons along the two meandering river belts.
    this.addRiverRibbons(group, bounds);

    // Trees are deterministic per chunk and skip water, towns and stations.
    const rng = mulberry32(hashInt(cx, cz, 5531));
    const nearCities = getCitiesNear(x0 + cs / 2, z0 + cs / 2, cs + 45);
    if (this.viewMode === '2d') {
      // The map is deliberately reduced to terrain, water and rail assets.
      this.addContours(group, heights, segmentCount, x0, z0, cs / segmentCount);
      this.root.add(group);
      return { cx, cz, group, terrain };
    }
    const treeMats = [];
    const trunkMats = [];
    const treeColors = [];
    const treeCount = 96;
    for (let i = 0; i < treeCount; i++) {
      const tx = x0 + rng() * cs;
      const tz = z0 + rng() * cs;
      const rv = riverInfo(tx, tz);
      if (rv.dist < rv.width + 2.5) continue;
      const h = terrainHeight(tx, tz);
      if (h < 0.6 || h > 13.5) continue;
      if (nearCities.some((c) => Math.hypot(c.x - tx, c.z - tz) < c.radius * 0.95)) continue;
      if (this.stationObstacles.some((s) => Math.hypot(s.x - tx, s.z - tz) < s.r)) continue;
      const scale = 0.65 + rng() * 1.15;
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion().setFromAxisAngle(UP, rng() * Math.PI * 2);
      m.compose(new THREE.Vector3(tx, h, tz), q, new THREE.Vector3(scale, scale * (0.85 + rng() * 0.4), scale));
      treeMats.push(m);
      const tm = new THREE.Matrix4();
      tm.compose(new THREE.Vector3(tx, h, tz), q, new THREE.Vector3(scale * 0.9, scale, scale * 0.9));
      trunkMats.push(tm);
      const palettes = ['#5f7b4e', '#738c55', '#546e4d', '#86965b', '#66825b'];
      treeColors.push(new THREE.Color(palettes[Math.floor(rng() * palettes.length)]));
    }
    if (treeMats.length) {
      const crowns = new THREE.InstancedMesh(this.treeCrownGeo, this.materials.treeCrown, treeMats.length);
      treeMats.forEach((m, i) => {
        crowns.setMatrixAt(i, m);
        crowns.setColorAt(i, treeColors[i]);
      });
      crowns.instanceMatrix.needsUpdate = true;
      crowns.castShadow = false;
      crowns.receiveShadow = true;
      crowns.userData.hideIn2D = true;
      group.add(crowns);
      const trunks = new THREE.InstancedMesh(this.treeTrunkGeo, this.materials.treeTrunk, trunkMats.length);
      trunkMats.forEach((m, i) => trunks.setMatrixAt(i, m));
      trunks.instanceMatrix.needsUpdate = true;
      trunks.castShadow = false;
      trunks.userData.hideIn2D = true;
      group.add(trunks);
    }

    // Rocks on the high slopes.
    const rockMats = [];
    for (let i = 0; i < 36; i++) {
      const rx = x0 + rng() * cs;
      const rz = z0 + rng() * cs;
      const h = terrainHeight(rx, rz);
      if (h < 9) continue;
      const scale = 0.6 + rng() * 1.9;
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rng(), rng() * Math.PI * 2, rng()));
      m.compose(new THREE.Vector3(rx, h - 0.2, rz), q, new THREE.Vector3(scale, scale * (0.5 + rng() * 0.6), scale));
      rockMats.push(m);
    }
    if (rockMats.length) {
      const rocks = new THREE.InstancedMesh(this.rockGeo, this.materials.rock, rockMats.length);
      rockMats.forEach((m, i) => rocks.setMatrixAt(i, m));
      rocks.instanceMatrix.needsUpdate = true;
      rocks.receiveShadow = true;
      rocks.userData.hideIn2D = true;
      group.add(rocks);
    }

    this.addCityBuildings(group, bounds, nearCities);
    this.addBoundaries(group, bounds, nearCities);

    this.root.add(group);
    if (this.viewMode === '2d') {
      group.traverse((obj) => {
        if (obj.userData?.hideIn2D) obj.visible = false;
      });
    }
    return { cx, cz, group, terrain };
  }

  addRiverRibbons(group, bounds) {
    const positions = [];
    const step = 2.5;
    const margin = 18;
    const y = waterSurfaceY();
    const appendStrip = (points) => {
      for (let i = 0; i < points.length - 1; i++) {
        const a = points[i];
        const b = points[i + 1];
        const mx = (a.x + b.x) / 2;
        const mz = (a.z + b.z) / 2;
        if (mx < bounds.x0 || mx > bounds.x1 || mz < bounds.z0 || mz > bounds.z1) continue;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const len = Math.hypot(dx, dz) || 1;
        const px = (-dz / len);
        const pz = (dx / len);
        const axl = a.x - px * a.w;
        const azl = a.z - pz * a.w;
        const axr = a.x + px * a.w;
        const azr = a.z + pz * a.w;
        const bxl = b.x - px * b.w;
        const bzl = b.z - pz * b.w;
        const bxr = b.x + px * b.w;
        const bzr = b.z + pz * b.w;
        positions.push(
          axl, y, azl, axr, y, azr, bxl, y, bzl,
          axr, y, azr, bxr, y, bzr, bxl, y, bzl,
        );
      }
    };
    const corners = [
      [bounds.x0, bounds.z0], [bounds.x1, bounds.z0],
      [bounds.x0, bounds.z1], [bounds.x1, bounds.z1],
    ];
    for (const cfg of RIVER_FAMILIES) {
      const c = Math.cos(cfg.angle);
      const s = Math.sin(cfg.angle);
      let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
      for (const [x, z] of corners) {
        const u = x * c + z * s;
        const v = -x * s + z * c;
        uMin = Math.min(uMin, u);
        uMax = Math.max(uMax, u);
        vMin = Math.min(vMin, v);
        vMax = Math.max(vMax, v);
      }
      uMin -= 70; uMax += 70; vMin -= margin; vMax += margin;
      const k0 = Math.floor((uMin - cfg.phase) / cfg.spacing) - 1;
      const k1 = Math.ceil((uMax - cfg.phase) / cfg.spacing) + 1;
      for (let k = k0; k <= k1; k++) {
        const pts = [];
        for (let v = vMin; v <= vMax; v += step) {
          const spacing = cfg.spacing + cfg.jitter * Math.sin(k * 1.73 + cfg.phase * 0.05);
          const center = k * spacing + cfg.phase
            + cfg.warp1 * Math.sin(v * cfg.freq1 + k * 1.31)
            + cfg.warp2 * Math.sin(v * cfg.freq2 + k * 0.67);
          const w = cfg.width + cfg.widthVar * Math.pow(0.5 + 0.5 * Math.sin(v * cfg.widthFreq + k * 2.1), 2);
          const x = center * c - v * s;
          const z = center * s + v * c;
          if (x < bounds.x0 - 60 || x > bounds.x1 + 60 || z < bounds.z0 - 60 || z > bounds.z1 + 60) continue;
          pts.push({ x, z, w });
        }
        if (pts.length > 1) appendStrip(pts);
      }
    }

    if (!positions.length) return;
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    wg.computeVertexNormals();
    const water = new THREE.Mesh(wg, this.viewMode === '2d' ? this.materials.waterFlat : this.materials.water);
    water.receiveShadow = false;
    water.renderOrder = 1;
    water.userData.isWater = true;
    group.add(water);
  }

  addContours(group, heights, segmentCount, x0, z0, step) {
    const minor = [];
    const major = [];
    const levels = [];
    for (let h = 1; h <= 30; h += 1) levels.push(h);
    const corners = [
      [0, 0], [1, 0], [1, 1], [0, 1],
    ];
    for (let iz = 0; iz < segmentCount; iz++) {
      for (let ix = 0; ix < segmentCount; ix++) {
        const cell = [
          heights[iz * (segmentCount + 1) + ix],
          heights[iz * (segmentCount + 1) + ix + 1],
          heights[(iz + 1) * (segmentCount + 1) + ix + 1],
          heights[(iz + 1) * (segmentCount + 1) + ix],
        ];
        const lo = Math.min(...cell);
        const hi = Math.max(...cell);
        for (const level of levels) {
          if (level < lo || level > hi) continue;
          const pts = [];
          for (let e = 0; e < 4; e++) {
            const a = cell[e];
            const b = cell[(e + 1) % 4];
            if ((a < level && b >= level) || (b < level && a >= level)) {
              const t = (level - a) / (b - a);
              const ca = corners[e];
              const cb = corners[(e + 1) % 4];
              pts.push({
                x: x0 + (ix + ca[0] + (cb[0] - ca[0]) * t) * step,
                z: z0 + (iz + ca[1] + (cb[1] - ca[1]) * t) * step,
              });
            }
          }
          if (pts.length < 2) continue;
          const target = level % 5 === 0 ? major : minor;
          for (let p = 0; p < pts.length - 1; p += 2) {
            target.push(
              pts[p].x, level + 0.1, pts[p].z,
              pts[p + 1].x, level + 0.1, pts[p + 1].z,
            );
          }
        }
      }
    }
    const add = (positions, color, opacity) => {
      if (!positions.length) return;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
      const lines = new THREE.LineSegments(geo, mat);
      lines.renderOrder = 0.5;
      group.add(lines);
    };
    add(minor, '#6f7866', 0.22);
    add(major, '#505a47', 0.44);
  }


  addCityBuildings(group, bounds, cities) {
    const bodies = [];
    const bodyColors = [];
    const roofMatrices = [];
    const roofColors = [];
    const roofUnitMatrices = [];
    for (const city of cities) {
      const layout = getCityLayout(city);
      for (const b of layout.buildings) {
        if (b.x < bounds.x0 || b.x >= bounds.x1 || b.z < bounds.z0 || b.z >= bounds.z1) continue;
        if (this.stationObstacles.some((s) => Math.hypot(s.x - b.x, s.z - b.z) < s.r + Math.max(b.w, b.d) * 0.55)) continue;
        const ground = b.y;
        const q = new THREE.Quaternion().setFromAxisAngle(UP, b.rot);
        const foundation = 2.2;
        const m = new THREE.Matrix4();
        m.compose(new THREE.Vector3(b.x, ground - 1.8, b.z), q, new THREE.Vector3(b.w, b.h + foundation, b.d));
        bodies.push(m);
        bodyColors.push(new THREE.Color(b.color).multiplyScalar(0.92 + ((b.h / 24) % 0.14)));
        const rm = new THREE.Matrix4();
        rm.compose(new THREE.Vector3(b.x, ground + b.h + 0.36, b.z), q, new THREE.Vector3(b.w * 1.05, 0.22, b.d * 1.05));
        roofMatrices.push(rm);
        roofColors.push(new THREE.Color(b.roof));
        if (b.h > 3.6 && (b.w * b.d) > 11 && (Math.round(b.x * 3 + b.z * 7) & 1) === 0) {
          const ux = b.x + Math.sin(b.rot) * b.d * 0.16;
          const uz = b.z + Math.cos(b.rot) * b.d * 0.16;
          const um = new THREE.Matrix4();
          um.compose(new THREE.Vector3(ux, ground + b.h + 0.53, uz), q, new THREE.Vector3(b.w * 0.23, 0.42 + (b.h % 2) * 0.18, b.d * 0.2));
          roofUnitMatrices.push(um);
        }
      }
    }
    if (bodies.length) {
      const mesh = new THREE.InstancedMesh(this.buildingBodyGeo, this.materials.building, bodies.length);
      bodies.forEach((m, i) => {
        mesh.setMatrixAt(i, m);
        mesh.setColorAt(i, bodyColors[i]);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.hideIn2D = true;
      group.add(mesh);

      const roofs = new THREE.InstancedMesh(this.buildingRoofGeo, this.materials.roof, roofMatrices.length);
      roofMatrices.forEach((m, i) => {
        roofs.setMatrixAt(i, m);
        roofs.setColorAt(i, roofColors[i]);
      });
      roofs.instanceMatrix.needsUpdate = true;
      roofs.castShadow = false;
      roofs.userData.hideIn2D = true;
      group.add(roofs);

      if (roofUnitMatrices.length) {
        const units = new THREE.InstancedMesh(this.roofUnitGeo, this.materials.roofUnit, roofUnitMatrices.length);
        roofUnitMatrices.forEach((m, i) => units.setMatrixAt(i, m));
        units.instanceMatrix.needsUpdate = true;
        units.castShadow = false;
        units.receiveShadow = true;
        units.userData.hideIn2D = true;
        group.add(units);
      }
    }

    // Distinct civic landmarks at the centre of each city.
    for (const city of cities) {
      if (city.x < bounds.x0 || city.x >= bounds.x1 || city.z < bounds.z0 || city.z >= bounds.z1) continue;
      if (this.stationObstacles.some((s) => Math.hypot(s.x - city.x, s.z - city.z) < s.r)) continue;
      const layout = getCityLayout(city);
      const lm = layout.landmark;
      const h = terrainHeight(lm.x, lm.z);
      const g = new THREE.Group();
      if (lm.kind === 'tower') {
        const baseMat = new THREE.MeshStandardMaterial({ color: '#d9d3c3', roughness: 0.78 });
        const glassMat = new THREE.MeshStandardMaterial({ color: '#54777a', metalness: 0.35, roughness: 0.22 });
        const accentMat = new THREE.MeshStandardMaterial({ color: city.type === 'business' ? '#c35b46' : '#8b9b6a', roughness: 0.6 });
        const base = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 4.4, 2.2, 8), baseMat);
        base.position.y = 1.1;
        base.castShadow = true;
        g.add(base);
        const tower = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 2.1, 10 + city.tier * 3.5, 6), glassMat);
        tower.position.y = 2.2 + (10 + city.tier * 3.5) / 2;
        tower.castShadow = true;
        g.add(tower);
        const cap = new THREE.Mesh(new THREE.ConeGeometry(1.8, 3, 6), accentMat);
        cap.position.y = 2.2 + (10 + city.tier * 3.5) + 1.3;
        cap.castShadow = true;
        g.add(cap);
        const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 3.6, 4), accentMat);
        spire.position.y = 2.2 + (10 + city.tier * 3.5) + 4.2;
        g.add(spire);
      } else if (lm.kind === 'garden') {
        const stone = new THREE.MeshStandardMaterial({ color: '#d8d0be', roughness: 0.9 });
        const timber = new THREE.MeshStandardMaterial({ color: '#9e6042', roughness: 0.75 });
        const roof = new THREE.MeshStandardMaterial({ color: '#7a5745', roughness: 0.75 });
        for (let i = 0; i < 3; i++) {
          const w = 7 - i * 1.7;
          const body = new THREE.Mesh(new THREE.BoxGeometry(w, 1.9, w), i === 0 ? stone : timber);
          body.position.y = 1 + i * 2.25;
          body.castShadow = true;
          g.add(body);
          const r = new THREE.Mesh(new THREE.ConeGeometry(w * 0.95, 1.25, 4), roof);
          r.rotation.y = Math.PI / 4;
          r.position.y = 2.2 + i * 2.25;
          r.castShadow = true;
          g.add(r);
        }
        const tree = new THREE.Mesh(new THREE.ConeGeometry(2.3, 4.4, 7), new THREE.MeshStandardMaterial({ color: '#5f7b50', roughness: 0.9 }));
        tree.position.set(5, 2.2, 1.5);
        g.add(tree);
      } else {
        const hall = new THREE.Mesh(new THREE.BoxGeometry(10, 2.8, 6), new THREE.MeshStandardMaterial({ color: '#a7a798', roughness: 0.9 }));
        hall.position.y = 1.4;
        hall.castShadow = true;
        g.add(hall);
        const roof = new THREE.Mesh(new THREE.BoxGeometry(10.8, 0.32, 6.9), new THREE.MeshStandardMaterial({ color: '#6f7a74', roughness: 0.8 }));
        roof.position.y = 2.95;
        g.add(roof);
        for (let i = -1; i <= 1; i += 2) {
          const chimney = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.8, 8.5, 8), new THREE.MeshStandardMaterial({ color: '#c4b7a3', roughness: 0.9 }));
          chimney.position.set(i * 3, 4.2, -1.2);
          chimney.castShadow = true;
          g.add(chimney);
        }
      }
      g.position.set(lm.x, h, lm.z);
      g.userData.hideIn2D = true;
      group.add(g);
    }
  }

  addBoundaries(group, bounds, cities) {
    let cityPositions = [];
    let urbanPositions = [];
    for (const city of cities) {
      cityPositions = cityPositions.concat(cityBoundarySegments(city, bounds));
      urbanPositions = urbanPositions.concat(urbanBoundarySegments(city, bounds));
    }
    for (const [positions, material, order] of [
      [cityPositions, this.materials.cityBoundary, 3],
      [urbanPositions, this.materials.urbanBoundary, 3],
    ]) {
      if (!positions.length) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      const idx = [];
      for (let i = 0; i < positions.length / 3; i += 4) idx.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
      geo.setIndex(idx);
      const mesh = new THREE.Mesh(geo, material);
      mesh.renderOrder = order;
      mesh.visible = this.boundariesVisible;
      group.add(mesh);
    }
  }

  addDistrictBoundaries(group, bounds) {
    const positions = [];
    const step = 7;
    const margin = 17;
    const app = (a, b) => {
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 0.01) return;
      const px = (-dz / len) * 0.22;
      const pz = (dx / len) * 0.22;
      const ya = terrainHeight(a.x, a.z) + 0.26;
      const yb = terrainHeight(b.x, b.z) + 0.26;
      positions.push(
        a.x - px, ya, a.z - pz, a.x + px, ya, a.z + pz,
        b.x - px, yb, b.z - pz, b.x + px, yb, b.z + pz,
      );
    };

    const kV0 = Math.floor((bounds.x0 - margin) / ADMIN_CELL);
    const kV1 = Math.ceil((bounds.x1 + margin) / ADMIN_CELL);
    for (let k = kV0; k <= kV1; k++) {
      let prev = null;
      for (let z = bounds.z0 - margin; z <= bounds.z1 + margin; z += step) {
        const x = k * ADMIN_CELL + Math.sin(z * 0.011 + k * 1.8) * 7 + Math.sin(z * 0.038 + k) * 2.2;
        const p = { x, z };
        if (prev) {
          const mx = (prev.x + p.x) / 2;
          const mz = (prev.z + p.z) / 2;
          if (mx >= bounds.x0 && mx <= bounds.x1 && mz >= bounds.z0 && mz <= bounds.z1) app(prev, p);
        }
        prev = p;
      }
    }

    const kH0 = Math.floor((bounds.z0 - margin) / ADMIN_CELL);
    const kH1 = Math.ceil((bounds.z1 + margin) / ADMIN_CELL);
    for (let k = kH0; k <= kH1; k++) {
      let prev = null;
      for (let x = bounds.x0 - margin; x <= bounds.x1 + margin; x += step) {
        const z = k * ADMIN_CELL + Math.sin(x * 0.010 + k * 1.4) * 7 + Math.sin(x * 0.031 + k * 2.2) * 2.4;
        const p = { x, z };
        if (prev) {
          const mx = (prev.x + p.x) / 2;
          const mz = (prev.z + p.z) / 2;
          if (mx >= bounds.x0 && mx <= bounds.x1 && mz >= bounds.z0 && mz <= bounds.z1) app(prev, p);
        }
        prev = p;
      }
    }

    if (!positions.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    const idx = [];
    for (let i = 0; i < positions.length / 3; i += 4) idx.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
    geo.setIndex(idx);
    const mesh = new THREE.Mesh(geo, this.materials.districtBoundary);
    mesh.renderOrder = 2;
    mesh.visible = this.boundariesVisible;
    group.add(mesh);
  }

  // Build a small cluster of low-detail town lights for the 2D and night views.
  getVisibleCities(radius = 420) {
    return getCitiesNear(this.target.x, this.target.z, radius);
  }
}
