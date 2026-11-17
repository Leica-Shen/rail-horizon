import { fbm, hash01, hashInt, clamp, lerp, smoothstep, mulberry32, valueNoise } from './noise.js';

export const CHUNK_SIZE = 160;
export const CITY_CELL = 150;
export const ADMIN_CELL = 280;

export const CITY_TYPES = {
  business: { name: '商务都会', short: '商务', flow: 1.2, weekend: 0.86, peaks: [[7, 9.5], [17, 20]], color: '#e15b45' },
  tourism:  { name: '文旅名城', short: '文旅', flow: 0.92, weekend: 1.42, peaks: [[10, 16], [18, 21]], color: '#e09b42' },
  industry: { name: '制造重镇', short: '工业', flow: 1.08, weekend: 0.72, peaks: [[6.5, 8.5], [17, 19.5]], color: '#7f8e94' },
  tech:     { name: '科创新城', short: '科创', flow: 1.18, weekend: 0.9, peaks: [[8.5, 10.5], [19, 22]], color: '#5188a7' },
  college:  { name: '学府之城', short: '学府', flow: 0.86, weekend: 1.22, peaks: [[7, 9], [16.5, 19]], color: '#7c8f57' },
  port:     { name: '临港商埠', short: '商埠', flow: 1.05, weekend: 0.95, peaks: [[8, 11], [16, 19]], color: '#527f81' },
};

const CITY_PREFIX = ['云', '青', '临', '望', '白', '鹿', '南', '北', '龙', '鹤', '嘉', '清', '洛', '岚', '沙', '金', '苍', '宁', '安', '新', '松', '桐', '石', '江', '星', '天', '海', '高', '平', '沐'];
const CITY_SUFFIX = ['川', '城', '州', '港', '原', '岭', '泽', '阳', '江', '陵', '海', '丘', '溪', '桥', '野', '源', '湖', '关', '津', '谷', '坪', '洲', '湾', '坡', '里'];
const PROVINCE_PREFIX = ['云岫', '青岚', '北川', '南泽', '临海', '望岳', '长宁', '嘉禾', '青川', '白鹿', '玉衡', '星原'];

const POP_BY_TIER = [0, '8.6万', '32万', '96万', '218万'];

export const RIVER_A = 420;
export const RIVER_B = 760;
export const RIVER_FAMILIES = [
  { angle: 0.36, spacing: 420, phase: 34, warp1: 78, warp2: 22, freq1: 0.0062, freq2: 0.019, width: 4.5, widthVar: 2.7, widthFreq: 0.013, jitter: 34 },
  { angle: 1.22, spacing: 760, phase: -54, warp1: 54, warp2: 15, freq1: 0.0054, freq2: 0.021, width: 3.0, widthVar: 2.0, widthFreq: 0.009, jitter: 58 },
];

export const FIXED_CITIES = [
  {
    id: 'home-yunchuan', name: '云川', cx: 0, cz: 0, x: -24, z: 7, tier: 3,
    type: 'business', radius: 34, boundaryRadius: 59, pop: '96万',
    flow: 1120, landmark: 'tower',
  },
  {
    id: 'home-qinglan', name: '青岚', cx: 1, cz: 0, x: 78, z: 38, tier: 2,
    type: 'tourism', radius: 25, boundaryRadius: 48, pop: '32万',
    flow: 610, landmark: 'garden',
  },
  {
    id: 'home-beiling', name: '北岭', cx: -1, cz: -1, x: -74, z: -118, tier: 2,
    type: 'industry', radius: 24, boundaryRadius: 44, pop: '28万',
    flow: 480, landmark: 'works',
  },
];

const fixedByName = new Map(FIXED_CITIES.map((c) => [c.id, c]));
const cityCache = new Map();
const cityLayoutCache = new Map();
const boundaryCache = new Map();

// High ground around the handcrafted home region, procedural beyond.
export function naturalHeight(x, z) {
  const broad = fbm(x * 0.0062 + 13.7, z * 0.0062 - 8.2, 4, 41);
  const rolling = fbm(x * 0.017, z * 0.017 + 4.1, 4, 17);
  const fine = fbm(x * 0.048, z * 0.048, 2, 77);
  let h = 0.75 + broad * 4.6 + rolling * 3.2 + fine * 0.8;

  const ridgeMask = smoothstep(0.55, 0.76, fbm(x * 0.0044 + 21.3, z * 0.0044 - 4.4, 4, 5));
  h += ridgeMask * (4.5 + fbm(x * 0.013, z * 0.013, 4, 101) * 23);

  // A named, winding mountain range north of the starting valley.
  const ridgeZ = -58 + Math.sin(x * 0.018 + 0.7) * 17 + Math.sin(x * 0.052) * 6;
  const ridgeD = (z - ridgeZ) / 15.5;
  h += Math.exp(-ridgeD * ridgeD) * (13.5 + 7 * Math.sin(x * 0.014 + 0.2));

  // Eastern foothills frame the second city.
  const ridgeX = 176 + Math.sin(z * 0.017 + 1.3) * 28 + Math.sin(z * 0.045) * 8;
  const ridgeDX = (x - ridgeX) / 12;
  h += Math.exp(-ridgeDX * ridgeDX) * (8.5 + 6 * Math.sin(z * 0.02));

  return h;
}

function cityBaseHeight(city) {
  const n = naturalHeight(city.x, city.z);
  return Math.max(1.1, Math.min(13, n));
}

const fixedBaseHeights = new Map(FIXED_CITIES.map((c) => [c.id, cityBaseHeight(c)]));

// Meandering, world-spanning river belts. Returns the closest channel.
export function riverInfo(x, z) {
  let bestD = Infinity;
  let bestWidth = 1;
  let family = 0;
  let bestX = x;
  let bestZ = z;
  for (let f = 0; f < RIVER_FAMILIES.length; f++) {
    const cfg = RIVER_FAMILIES[f];
    const c = Math.cos(cfg.angle);
    const s = Math.sin(cfg.angle);
    const u = x * c + z * s;
    const v = -x * s + z * c;
    const base = Math.round((u - cfg.phase) / cfg.spacing);
    for (let k = base - 1; k <= base + 1; k++) {
      const spacing = cfg.spacing + cfg.jitter * Math.sin(k * 1.73 + cfg.phase * 0.05);
      const center = k * spacing + cfg.phase
        + cfg.warp1 * Math.sin(v * cfg.freq1 + k * 1.31)
        + cfg.warp2 * Math.sin(v * cfg.freq2 + k * 0.67);
      const width = cfg.width + cfg.widthVar * Math.pow(0.5 + 0.5 * Math.sin(v * cfg.widthFreq + k * 2.1), 2);
      const d = Math.abs(u - center);
      if (d < bestD) {
        bestD = d;
        bestWidth = width;
        family = f + 1;
        bestX = center * c - v * s;
        bestZ = center * s + v * c;
      }
    }
  }
  return {
    dist: bestD,
    width: bestWidth,
    family,
    inWater: bestD < bestWidth,
    proximity: clamp(1 - bestD / (bestWidth + 16), 0, 1),
    cx: bestX,
    cz: bestZ,
  };
}

export function terrainHeight(x, z) {
  let h = naturalHeight(x, z);

  // Flatten the three authored home cities into generous, believable valleys.
  for (const city of FIXED_CITIES) {
    const dx = x - city.x;
    const dz = z - city.z;
    const d = Math.hypot(dx, dz);
    const R = city.radius * 1.22;
    if (d < R) {
      const base = fixedBaseHeights.get(city.id);
      const t = smoothstep(R * 0.22, R, d);
      h = lerp(base, h, t * t * (3 - 2 * t));
    }
  }

  const river = riverInfo(x, z);
  if (river.dist < river.width + 13) {
    const t = smoothstep(river.width * 0.88, river.width + 13, river.dist);
    h = lerp(-1.65, h, t);
  }

  return h;
}

export function terrainInfo(x, z) {
  const height = terrainHeight(x, z);
  const river = riverInfo(x, z);
  const mountain = smoothstep(7.5, 20, height);
  const buildable = !river.inWater && river.dist > river.width + 2.2 && height < 28;
  return { height, river, mountain, buildable };
}

export function terrainCostFactor(x, z) {
  const info = terrainInfo(x, z);
  if (info.river.dist < info.river.width + 7) return 4.1;
  if (info.height > 18) return 3.5;
  if (info.height > 10) return 2.05;
  if (info.height > 5.5) return 1.35;
  return 1;
}

export function waterSurfaceY() {
  return 0.12;
}

const GRID_TYPE_KEYS = ['business', 'tourism', 'industry', 'tech', 'college', 'port'];

function weightedCityType(seed) {
  const r = (seed >>> 8) % 100;
  if (r < 24) return 'industry';
  if (r < 47) return 'tourism';
  if (r < 65) return 'tech';
  if (r < 81) return 'college';
  if (r < 93) return 'business';
  return 'port';
}

function makeGridCity(cx, cz) {
  const key = `g:${cx}:${cz}`;
  if (cityCache.has(key)) return cityCache.get(key);

  const seed = hashInt(cx, cz, 9331);
  // Sparse enough that towns breathe; most cells contain one city.
  if ((seed >>> 5) % 100 < 14) {
    cityCache.set(key, null);
    return null;
  }

  let chosen = null;
  const rng = mulberry32(seed);
  for (let attempt = 0; attempt < 6; attempt++) {
    const jx = (hash01(cx * 5 + attempt, cz * 3 - attempt, 711) - 0.5) * 82;
    const jz = (hash01(cx * 3 - attempt, cz * 5 + attempt, 977) - 0.5) * 82;
    const x = (cx + 0.5) * CITY_CELL + jx;
    const z = (cz + 0.5) * CITY_CELL + jz;
    if (FIXED_CITIES.some((c) => Math.hypot(c.x - x, c.z - z) < 118)) continue;
    const rv = riverInfo(x, z);
    const h = naturalHeight(x, z);
    if (rv.dist < rv.width + 8 || h > 15.5) continue;
    chosen = { x, z, h };
    break;
  }
  if (!chosen) {
    cityCache.set(key, null);
    return null;
  }

  const tierRoll = rng();
  const tier = tierRoll > 0.91 ? 4 : tierRoll > 0.66 ? 3 : tierRoll > 0.29 ? 2 : 1;
  const type = weightedCityType(seed);
  const nameIndex = seed % CITY_PREFIX.length;
  const suffixIndex = (seed >>> 7) % CITY_SUFFIX.length;
  const name = CITY_PREFIX[nameIndex] + CITY_SUFFIX[suffixIndex];
  const radius = [0, 17, 25, 34, 45][tier];
  const flowBase = [0, 260, 520, 940, 1540][tier];
  const city = {
    id: key, name, cx, cz, x: chosen.x, z: chosen.z, tier, type,
    radius,
    boundaryRadius: 28 + tier * 12 + (seed % 17),
    pop: POP_BY_TIER[tier],
    flow: Math.round(flowBase * CITY_TYPES[type].flow),
    landmark: seed % 3 === 0 ? 'tower' : seed % 3 === 1 ? 'garden' : 'works',
    grid: true,
  };
  cityCache.set(key, city);
  return city;
}

export function getCityById(id) {
  if (fixedByName.has(id)) return fixedByName.get(id);
  if (typeof id === 'string' && id.startsWith('g:')) {
    const [, cx, cz] = id.split(':').map(Number);
    return makeGridCity(cx, cz);
  }
  return null;
}

export function getCitiesNear(x, z, radius) {
  const out = new Map();
  for (const c of FIXED_CITIES) {
    if (Math.hypot(c.x - x, c.z - z) <= radius + c.radius) out.set(c.id, c);
  }
  const minCx = Math.floor((x - radius) / CITY_CELL) - 1;
  const maxCx = Math.ceil((x + radius) / CITY_CELL) + 1;
  const minCz = Math.floor((z - radius) / CITY_CELL) - 1;
  const maxCz = Math.ceil((z + radius) / CITY_CELL) + 1;
  for (let cx = minCx; cx <= maxCx; cx++) {
    for (let cz = minCz; cz <= maxCz; cz++) {
      const c = makeGridCity(cx, cz);
      if (!c) continue;
      if (Math.hypot(c.x - x, c.z - z) <= radius + c.radius) out.set(c.id, c);
    }
  }
  return [...out.values()].sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z));
}

export function nearestCity(x, z) {
  return getCitiesNear(x, z, 170)[0] || null;
}

export function getCityLayout(city) {
  if (cityLayoutCache.has(city.id)) return cityLayoutCache.get(city.id);
  const seed = hashInt(Math.round(city.x * 7), Math.round(city.z * 7), 5129);
  const rng = mulberry32(seed);
  const count = [0, 14, 24, 36, 52][city.tier] + Math.floor(rng() * 8);
  const buildings = [];
  const palette = ['#d9d0bd', '#c6bda9', '#eee7d7', '#b9c1bb', '#d6c3ab', '#e2ddd0', '#c6cbd0'];
  const accentPalette = ['#9d6b54', '#657b83', '#8d7c66', '#6d8274', '#a28b74'];

  const placed = [];
  const attempts = Math.max(80, count * 9);
  const landmarkRadius = 5.5 + city.tier * 1.35;
  for (let i = 0; i < attempts && buildings.length < count; i++) {
    const angle = rng() * Math.PI * 2;
    const dist = 7 + Math.sqrt(rng()) * city.radius * 0.87;
    const bx = city.x + Math.cos(angle) * dist;
    const bz = city.z + Math.sin(angle) * dist;
    const rv = riverInfo(bx, bz);
    if (rv.inWater) continue;
    const tall = Math.pow(rng(), 2.4);
    const w = 1.8 + rng() * (1.8 + city.tier * 0.6);
    const d = 1.8 + rng() * (1.8 + city.tier * 0.55);
    const h = 1.2 + tall * (5 + city.tier * 5.2) + rng() * 2;
    const radius = Math.max(w, d) * 0.52;
    if (dist < landmarkRadius + radius) continue;
    if (placed.some((b) => Math.hypot(b.x - bx, b.z - bz) < b.r + radius + 1.15)) continue;
    const ground = terrainHeight(bx, bz);
    buildings.push({
      x: bx, z: bz, y: ground, w, d, h, r: radius,
      rot: rng() * Math.PI,
      color: palette[Math.floor(rng() * palette.length)],
      roof: accentPalette[Math.floor(rng() * accentPalette.length)],
    });
    placed.push({ x: bx, z: bz, r: radius });
  }

  const landmark = {
    x: city.x,
    z: city.z,
    y: terrainHeight(city.x, city.z),
    kind: city.landmark,
    tier: city.tier,
    rot: rng() * Math.PI,
  };

  const layout = { buildings, landmark };
  cityLayoutCache.set(city.id, layout);
  return layout;
}

const urbanBoundaryCache = new Map();
export function getUrbanBoundary(city) {
  if (urbanBoundaryCache.has(city.id)) return urbanBoundaryCache.get(city.id);
  const seed = hashInt(Math.round(city.x * 17), Math.round(city.z * 19), 8123);
  const rng = mulberry32(seed);
  const points = [];
  const count = 56;
  const base = city.radius * 1.02;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const wobble = 1 + (valueNoise(Math.cos(a) * 2.7 + city.x * 0.03, Math.sin(a) * 2.7 + city.z * 0.03, 713) - 0.5) * 0.34;
    const r = base * wobble + Math.sin(a * 4 + rng() * 0.25) * base * 0.055;
    points.push({ x: city.x + Math.cos(a) * r, z: city.z + Math.sin(a) * r });
  }
  urbanBoundaryCache.set(city.id, points);
  return points;
}

export function getCityBoundary(city) {
  if (boundaryCache.has(city.id)) return boundaryCache.get(city.id);
  const seed = hashInt(Math.round(city.x * 11), Math.round(city.z * 13), 2963);
  const rng = mulberry32(seed);
  const points = [];
  const count = 72;
  const base = city.boundaryRadius;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const wobble = 1 + (valueNoise(Math.cos(a) * 2.1 + city.x * 0.02, Math.sin(a) * 2.1 + city.z * 0.02, 151) - 0.5) * 0.36;
    const r = base * wobble + Math.sin(a * 3 + rng() * 0.3) * base * 0.05;
    points.push({ x: city.x + Math.cos(a) * r, z: city.z + Math.sin(a) * r });
  }
  boundaryCache.set(city.id, points);
  return points;
}

export function cityTypeInfo(city) {
  return CITY_TYPES[city.type] || CITY_TYPES.business;
}

export function getDemandFactor(city, hour, dayOfWeek) {
  const t = cityTypeInfo(city);
  const weekend = dayOfWeek === 0 || dayOfWeek === 6;
  let factor = 0.7;
  for (const [start, end] of t.peaks) {
    if (hour >= start && hour < end) {
      const mid = (start + end) / 2;
      const half = Math.max(0.65, (end - start) / 2);
      factor = Math.max(factor, 1 + 0.85 * Math.exp(-((hour - mid) / half) * ((hour - mid) / half)));
    }
  }
  factor *= weekend ? t.weekend : 1;
  const night = hour < 5.5 || hour >= 23;
  if (night) factor *= 0.35;
  return factor;
}

export function districtNameAt(cx, cz) {
  const h = hashInt(cx, cz, 1801);
  return PROVINCE_PREFIX[h % PROVINCE_PREFIX.length] + '区';
}
