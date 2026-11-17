import {
  STATION_TYPES, STATION_ORDER, TRAIN_TYPES, TRAIN_BY_ID, LINE_COLORS, FARE_PER_KM_WAN,
} from './catalog.js';
import { planTrack } from './track.js';
import { buildRailGraph, composeServicePlan, findShortestCycle, findShortestRoute } from './network.js';
import {
  terrainInfo, terrainCostFactor, terrainHeight, getCitiesNear, getCityById,
  getDemandFactor, nearestCity,
} from './terrain.js';
import { clamp } from './noise.js';

const DAY_NAMES = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const EVENT_POOL = [
  { title: '长三角商务峰会', kind: 'city', cityPick: 'business', mult: 1.85, demand: 1, desc: '商务客流集中涌入' },
  { title: '水岸音乐节', kind: 'city', cityPick: 'tourism', mult: 1.95, demand: 1, desc: '文旅客流大幅上扬' },
  { title: '产业博览周', kind: 'city', cityPick: 'industry', mult: 1.65, demand: 1, desc: '通勤与商务客流增加' },
];
const WEATHER_EVENTS = [
  { title: '强对流降雨', kind: 'weather', demand: 0.88, speed: 0.82, desc: '列车限速 · 短途客流减少' },
  { title: '大雾黄色预警', kind: 'weather', demand: 0.94, speed: 0.76, desc: '能见度下降 · 列车降速运行' },
  { title: '晴朗周末', kind: 'weather', demand: 1.16, speed: 1.0, desc: '出游意愿提升 · 客流增加' },
];

function roundTo(v, step = 1) {
  return Math.round(v / step) * step;
}

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return [74, 111, 108];
  return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
}

function mixHex(hex, target, t) {
  const a = hexToRgb(hex);
  const b = hexToRgb(target);
  return '#' + a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join('');
}

export class Game {
  constructor() {
    this.money = 20000;
    this.infiniteFunds = false;
    this.instantRnd = false;
    this.researchPanelUnlocked = false;
    this.totalMinutes = 7 * 60 + 20;
    this.stations = [];
    this.railways = [];
    this.lines = [];
    this.trains = [];
    this.customTrainTypes = [];
    this.rndProjects = [];
    this._railGraph = null;
    this._serviceRevision = 0;
    this._odWeightsCache = null;
    this.hooks = {};
    this.nextId = 1;
    this.stats = {
      delivered: 0,
      revenue: 0,
      expenses: 0,
      trackKm: 0,
      trainsBought: 0,
      stationsBuilt: 0,
    };
    this.revenueToday = 0;
    this.deliveredToday = 0;
    this.totalDemand = 0;
    this.lostDemand = 0;
    this.lastDay = 0;
    this.objectives = [
      { id: 'firstrail', title: '铺设第一段铁路', detail: '先建设可复用的铁路基础设施', target: 1, current: 0, reward: 900, done: false, kind: 'railways' },
      { id: 'firstline', title: '开行第一条运营线路', detail: '把铁路组合成一条客运服务线路', target: 1, current: 0, reward: 1100, done: false, kind: 'lines' },
      { id: 'firsttrain', title: '为线路配置首列动车组', detail: '在线路详情中采购一列车', target: 1, current: 0, reward: 1200, done: false, kind: 'trains' },
      { id: 'passengers', title: '累计运送 1,000 人次', detail: '让线路真正跑起来', target: 1000, current: 0, reward: 1500, done: false, kind: 'delivered' },
      { id: 'network', title: '建成 300 km 铁路网络', detail: '把铁路伸向更多城市', target: 300, current: 0, reward: 2200, done: false, kind: 'track' },
      { id: 'revenue', title: '累计营收达到 8,000 万', detail: '持续经营，扩张路网', target: 8000, current: 0, reward: 3000, done: false, kind: 'revenue' },
    ];
    this.unlockedMaglev = false;
    this.activeEvent = null;
    this.eventTimer = 95;
    this.eventSeq = 0;
    this.paused = false;
    this.fareMultiplier = 1;
  }

  setHooks(hooks) {
    this.hooks = hooks || {};
  }

  call(name, ...args) {
    if (typeof this.hooks[name] === 'function') this.hooks[name](...args);
  }

  newGame() {
    this.money = 20000;
    this.infiniteFunds = false;
    this.instantRnd = false;
    this.researchPanelUnlocked = false;
    this.totalMinutes = 7 * 60 + 20;
    this.stations = [];
    this.railways = [];
    this.lines = [];
    this.trains = [];
    this.customTrainTypes = [];
    this.rndProjects = [];
    this._railGraph = null;
    this._serviceRevision = 0;
    this._odWeightsCache = null;
    this.nextId = 1;
    this.stats = { delivered: 0, revenue: 0, expenses: 0, trackKm: 0, trainsBought: 0, stationsBuilt: 0 };
    this.revenueToday = 0;
    this.deliveredToday = 0;
    this.totalDemand = 0;
    this.lostDemand = 0;
    this.lastDay = 0;
    this.objectives = [
      { id: 'firstrail', title: '铺设第一段铁路', detail: '先建设可复用的铁路基础设施', target: 1, current: 0, reward: 900, done: false, kind: 'railways' },
      { id: 'firstline', title: '开行第一条运营线路', detail: '把铁路组合成一条客运服务线路', target: 1, current: 0, reward: 1100, done: false, kind: 'lines' },
      { id: 'firsttrain', title: '为线路配置首列动车组', detail: '在线路详情中采购一列车', target: 1, current: 0, reward: 1200, done: false, kind: 'trains' },
      { id: 'passengers', title: '累计运送 1,000 人次', detail: '让线路真正跑起来', target: 1000, current: 0, reward: 1500, done: false, kind: 'delivered' },
      { id: 'network', title: '建成 300 km 铁路网络', detail: '把铁路伸向更多城市', target: 300, current: 0, reward: 2200, done: false, kind: 'track' },
      { id: 'revenue', title: '累计营收达到 8,000 万', detail: '持续经营，扩张路网', target: 8000, current: 0, reward: 3000, done: false, kind: 'revenue' },
    ];
    this.unlockedMaglev = false;
    this.activeEvent = null;
    this.eventTimer = 95;

    this._spawnStarterStations();
    this.call('uiRefresh', true);
  }

  redeemGiftCode(rawCode) {
    const code = String(rawCode || '').trim();
    if (code === '2026123') {
      if (this.infiniteFunds) return { ok: true, message: '无限资金已生效' };
      this.infiniteFunds = true;
      this.money = 100000000;
      this.call('toast', '礼品码兑换成功：资金无限', 'objective');
      this.call('uiRefresh', true);
      return { ok: true, message: '兑换成功 · 运营资金无限' };
    }
    if (code === '2026456') {
      if (!this.instantRnd) this.instantRnd = true;
      let completed = 0;
      for (const project of this.rndProjects) {
        if (project.status !== 'active') continue;
        project.end = this.totalMinutes;
        this._completeRnd(project);
        completed++;
      }
      this.call('toast', completed ? '礼品码生效：进行中的研发已瞬间完成' : '礼品码兑换成功：研发瞬间完成', 'objective');
      this.call('uiRefresh', true);
      return { ok: true, message: completed ? '研发瞬间完成 · 进行中项目已交付' : '兑换成功 · 研发无需等待' };
    }
    if (code === '1232026') {
      if (this.researchPanelUnlocked) return { ok: true, message: '科研面板已启用' };
      this.researchPanelUnlocked = true;
      this.call('toast', '礼品码兑换成功：科研面板已启用', 'objective');
      this.call('uiRefresh', true);
      return { ok: true, message: '兑换成功 · 科研面板已启用' };
    }
    return { ok: false, reason: '礼品码无效或已过期' };
  }

  _spawnStarterStations() {
    const starter = [
      { x: -4, z: 11, type: 'hub', cityId: 'home-yunchuan', name: '云川站', waiting: 0 },
      { x: 61, z: 25, type: 'intercity', cityId: 'home-qinglan', name: '青岚站', waiting: 0 },
    ];
    for (const s of starter) {
      const station = this._createStationRecord(s.x, s.z, s.type, s.name, s.cityId);
      station.waiting = s.waiting;
      station.free = true;
      this.stations.push(station);
    }
  }

  _newId(prefix) {
    return `${prefix}-${this.nextId++}`;
  }

  _createStationRecord(x, z, typeId, forcedName = null, forcedCityId = null) {
    const type = STATION_TYPES[typeId] || STATION_TYPES.intercity;
    const city = forcedCityId ? getCityById(forcedCityId) : nearestCity(x, z);
    const marketCities = getCitiesNear(x, z, type.catchment);
    const market = marketCities.map((c) => ({
      id: c.id,
      factor: clamp(1 - Math.hypot(c.x - x, c.z - z) / type.catchment * 0.58, 0.15, 1),
    }));
    const info = terrainInfo(x, z);
    const name = forcedName || this._stationNameFor(city, x, z);
    return {
      id: this._newId('st'),
      name,
      type: typeId,
      cityId: city?.id || null,
      cityName: city?.name || '新原',
      x, z,
      ground: info.height,
      waiting: 0,
      od: {},
      lost: 0,
      flowRate: 0,
      market,
      boardings: 0,
      alightings: 0,
      invested: 0,
      createdAt: this.totalMinutes,
    };
  }

  _stationNameFor(city, x, z) {
    const base = city?.name || '新原';
    const candidates = [];
    if (city) {
      const dx = x - city.x;
      const dz = z - city.z;
      const dirs = [
        [1, 0, '东'], [-1, 0, '西'], [0, 1, '南'], [0, -1, '北'],
        [1, 1, '东南'], [-1, 1, '西南'], [1, -1, '东北'], [-1, -1, '西北'],
      ];
      dirs.sort((a, b) => {
        const da = Math.abs(a[0] * 40 - dx) + Math.abs(a[1] * 40 - dz);
        const db = Math.abs(b[0] * 40 - dx) + Math.abs(b[1] * 40 - dz);
        return da - db;
      });
      candidates.push(base + '站');
      for (const d of dirs) candidates.push(base + d[2] + '站');
    } else {
      candidates.push('新原站');
    }
    for (let i = 1; i < 20; i++) candidates.push(`${base}${i}站`);
    return candidates.find((n) => !this.stations.some((s) => s.name === n)) || `${base}新站`;
  }

  getStation(id) {
    return this.stations.find((s) => s.id === id) || null;
  }

  getRailway(id) {
    return this.railways.find((r) => r.id === id) || null;
  }

  getTrainType(id) {
    return TRAIN_BY_ID[id] || this.customTrainTypes.find((t) => t.id === id) || null;
  }

  getAllTrainTypes() {
    return [...TRAIN_TYPES, ...this.customTrainTypes];
  }

  _invalidateRailGraph() {
    this._railGraph = null;
    this._invalidateServiceNetwork();
  }

  _invalidateServiceNetwork() {
    this._serviceRevision += 1;
    this._odWeightsCache = null;
  }

  getRailGraph() {
    if (!this._railGraph) this._railGraph = buildRailGraph(this.railways);
    return this._railGraph;
  }

  getLine(id) {
    return this.lines.find((l) => l.id === id) || null;
  }

  getTrain(id) {
    return this.trains.find((t) => t.id === id) || null;
  }

  getStationType(id) {
    return STATION_TYPES[id] || STATION_TYPES.intercity;
  }

  getStationLineCount(stationId, excludeLineId = null) {
    return this.lines.filter((l) => l.id !== excludeLineId && l.stops.some((s) => s.stationId === stationId)).length;
  }

  getStationLineLimit(station) {
    return this.getStationType(station.type).maxLines || 2;
  }

  getHour() {
    return (this.totalMinutes / 60) % 24;
  }

  getDay() {
    return Math.floor(this.totalMinutes / 1440);
  }

  getWeekday() {
    return this.getDay() % 7;
  }

  getWeekdayName() {
    return DAY_NAMES[this.getWeekday()];
  }

  getClockString() {
    const total = Math.floor(this.totalMinutes) % 1440;
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  }

  getPeriodName() {
    const h = this.getHour();
    if (h < 5.5) return '夜间低谷';
    if (h < 9.5) return '早高峰';
    if (h < 16.5) return '日间平峰';
    if (h < 20) return '晚高峰';
    if (h < 23) return '夜间平峰';
    return '夜间低谷';
  }

  stationCostAt(x, z, typeId) {
    const type = STATION_TYPES[typeId] || STATION_TYPES.intercity;
    const factor = terrainCostFactor(x, z);
    const info = terrainInfo(x, z);
    let mult = 1 + Math.max(0, factor - 1) * 0.24;
    if (info.height > 12) mult += 0.15;
    return roundTo(type.cost * mult, 10);
  }

  canPlaceStation(x, z, typeId) {
    const info = terrainInfo(x, z);
    if (!info.buildable) {
      if (!info.river.inWater) return { ok: false, reason: '这里的地形过于陡峭，无法落站' };
      return { ok: false, reason: '河道中不能建设车站，请选择岸边高地' };
    }
    for (const s of this.stations) {
      const min = Math.max(26, (this.getStationType(s.type).platforms + (STATION_TYPES[typeId]?.platforms || 2)) * 4.5);
      if (Math.hypot(s.x - x, s.z - z) < min) return { ok: false, reason: '距离现有车站过近，请留出线路走廊' };
    }
    const cost = this.stationCostAt(x, z, typeId);
    if (!this.infiniteFunds && cost > this.money) return { ok: false, reason: '资金不足，无法完成站房建设', cost, noMoney: true };
    return { ok: true, cost };
  }

  buildStation(x, z, typeId) {
    const check = this.canPlaceStation(x, z, typeId);
    if (!check.ok) return { ok: false, reason: check.reason };
    const cost = check.cost;
    this.money -= cost;
    this.stats.expenses += cost;
    const station = this._createStationRecord(x, z, typeId);
    station.invested = cost;
    this.stations.push(station);
    this._invalidateServiceNetwork();
    this.stats.stationsBuilt += 1;
    this.call('stationCreated', station);
    this.call('toast', `${station.name} 建成，开始吸纳周边客流`, 'success');
    this._updateObjectives();
    this.call('uiRefresh');
    return { ok: true, station, cost };
  }

  getUpgradeTarget(station) {
    if (station.type === 'local') return 'intercity';
    if (station.type === 'intercity') return 'hub';
    return null;
  }

  getUpgradeCost(station) {
    const next = this.getUpgradeTarget(station);
    if (!next) return null;
    const from = STATION_TYPES[station.type];
    const to = STATION_TYPES[next];
    return roundTo(Math.max(0, to.cost - from.cost) * 1.18, 10);
  }

  upgradeStation(stationId) {
    const station = this.getStation(stationId);
    if (!station) return { ok: false, reason: '车站不存在' };
    const next = this.getUpgradeTarget(station);
    if (!next) return { ok: false, reason: '该车站已是最高等级' };
    const cost = this.getUpgradeCost(station);
    if (!this.infiniteFunds && this.money < cost) return { ok: false, reason: '资金不足，无法扩建车站' };
    this.money -= cost;
    this.stats.expenses += cost;
    station.invested = (station.invested || 0) + cost;
    station.type = next;
    this._invalidateServiceNetwork();
    const type = STATION_TYPES[next];
    const cities = getCitiesNear(station.x, station.z, type.catchment);
    station.market = cities.map((c) => ({
      id: c.id,
      factor: clamp(1 - Math.hypot(c.x - station.x, c.z - station.z) / type.catchment * 0.58, 0.15, 1),
    }));
    this.call('stationUpgraded', station, cost);
    this.call('toast', `${station.name} 扩建为${type.name}`, 'success');
    this.call('uiRefresh');
    return { ok: true, cost };
  }

  getStationRefund(station) {
    return Math.round((station.invested || 0) * 0.35);
  }

  removeStation(stationId) {
    const station = this.getStation(stationId);
    if (!station) return { ok: false, reason: '车站不存在' };
    const served = this.lines.filter((l) => l.stops.some((s) => s.stationId === stationId));
    if (served.length) return { ok: false, reason: '该车站仍有运营线路接入，请先拆除相关线路' };
    const rails = this.railways.filter((r) => (r.plan.servedStations || []).some((s) => s.stationId === stationId));
    if (rails.length) return { ok: false, reason: '该车站仍有铁路接入，请先拆除相关铁路段' };
    const refund = this.getStationRefund(station);
    this.stations = this.stations.filter((s) => s.id !== stationId);
    this._invalidateServiceNetwork();
    this.money += refund;
    this.call('stationRemoved', station, refund);
    this.call('toast', `${station.name} 已拆除，回收 ${refund.toLocaleString('zh-CN')} 万`, 'info');
    this.call('uiRefresh');
    return { ok: true, refund };
  }

  _uniqueRailwayName(base) {
    let name = base;
    let i = 2;
    while (this.railways.some((r) => r.name === name)) name = `${base} ${i++}`;
    return name;
  }

  _uniqueLineName(base) {
    let name = base;
    let i = 2;
    while (this.lines.some((l) => l.name === name)) name = `${base} ${i++}`;
    return name;
  }

  _stationPair(plan) {
    const anchors = plan.anchors || [];
    const ends = anchors.filter((a) => a.stationId);
    const served = (plan.servedStations || []).slice().sort((a, b) => a.dist - b.dist);
    const fromId = ends[0]?.stationId || served[0]?.stationId || null;
    const toId = ends[ends.length - 1]?.stationId || served[served.length - 1]?.stationId || null;
    return { fromId, toId };
  }

  validateRailwayPlan(plan) {
    if (!plan) return { ok: false, reason: '铁路规划失败' };
    if (plan.length < 12) return { ok: false, reason: '铁路段过短，请连接更远的车站' };
    if ((plan.servedStations || []).length < 2) return { ok: false, reason: '铁路需要至少连接两座车站' };
    const anchorStart = plan.anchors?.[0]?.stationId;
    const anchorEnd = plan.anchors?.[plan.anchors.length - 1]?.stationId;
    if (!anchorStart || !anchorEnd) {
      return { ok: false, reason: '铁路必须以车站作为起点和终点；最后一个控制点不能落在地形上' };
    }
    const { fromId, toId } = this._stationPair(plan);
    if (!fromId || !toId) return { ok: false, reason: '铁路必须以车站作为起点和终点' };
    if (!this.infiniteFunds && plan.cost > this.money) {
      return { ok: false, reason: `资金不足，还差 ${Math.round(plan.cost - this.money).toLocaleString('zh-CN')} 万` };
    }
    return { ok: true, fromId, toId };
  }

  buildRailway(plan, customName = '') {
    const check = this.validateRailwayPlan(plan);
    if (!check.ok) return check;
    const stops = (plan.servedStations || [])
      .map((s) => ({ ...s, station: this.getStation(s.stationId) }))
      .filter((s) => s.station)
      .sort((a, b) => a.dist - b.dist);
    const fromStation = this.getStation(check.fromId) || stops[0]?.station;
    const toStation = this.getStation(check.toId) || stops[stops.length - 1]?.station;
    if (!fromStation || !toStation) return { ok: false, reason: '铁路端点车站不存在' };
    const loop = Boolean(plan.closed);
    const baseName = loop
      ? `${fromStation.name.replace('站', '')}环线铁路`
      : `${fromStation.name.replace('站', '')}—${toStation.name.replace('站', '')}铁路`;
    const name = this._cleanName(customName) || this._uniqueRailwayName(baseName);
    if (this.railways.some((r) => r.name === name)) return { ok: false, reason: '铁路名称已存在' };
    this.money -= plan.cost;
    this.stats.expenses += plan.cost;
    this.stats.trackKm += plan.length;
    const railway = {
      id: this._newId('rw'),
      name,
      plan,
      anchors: plan.anchors,
      fromStationId: fromStation.id,
      toStationId: toStation.id,
      length: plan.length,
      cost: plan.cost,
      bridgeLength: plan.bridgeLength || 0,
      mountainLength: plan.mountainLength || 0,
      speedFactor: plan.speedFactor || 0.9,
      closed: loop,
      stops: stops.map((s) => ({ stationId: s.stationId, dist: s.dist })),
      createdAt: this.totalMinutes,
    };
    this.railways.push(railway);
    this._invalidateRailGraph();
    this.call('railwayCreated', railway);
    this.call('toast', `${railway.name} 铺轨完成 · ${plan.length.toFixed(0)} km`, 'success');
    this._updateObjectives();
    this.call('uiRefresh');
    return { ok: true, railway };
  }

  renameRailway(id, rawName) {
    const railway = this.getRailway(id);
    if (!railway) return { ok: false, reason: '铁路不存在' };
    const name = this._cleanName(rawName);
    if (!name) return { ok: false, reason: '名称不能为空' };
    if (name.length > 24) return { ok: false, reason: '名称最多 24 个字符' };
    if (this.railways.some((r) => r.id !== id && r.name === name)) return { ok: false, reason: '铁路名称已存在' };
    railway.name = name;
    this._invalidateRailGraph();
    this.call('railwayRenamed', railway);
    this.call('uiRefresh');
    return { ok: true, railway };
  }

  getRailwayUsage(railwayId) {
    return this.lines.filter((l) => (l.railwayIds || []).includes(railwayId));
  }

  removeRailway(id) {
    const railway = this.getRailway(id);
    if (!railway) return { ok: false, reason: '铁路不存在' };
    const used = this.getRailwayUsage(id);
    if (used.length) return { ok: false, reason: `仍有 ${used.length} 条运营线路使用该铁路，请先拆除线路` };
    const refund = Math.round((railway.cost || 0) * 0.35);
    this.railways = this.railways.filter((r) => r.id !== id);
    this.money += refund;
    this.stats.trackKm = Math.max(0, this.stats.trackKm - railway.length);
    this._invalidateRailGraph();
    this.call('railwayRemoved', railway, refund);
    this.call('toast', `${railway.name} 已拆除，回收 ${refund.toLocaleString('zh-CN')} 万`, 'info');
    this.call('uiRefresh');
    return { ok: true, refund };
  }

  _serviceRouteFromEdges(pathEdges, options = {}) {
    if (!pathEdges?.length) return { ok: false, reason: '线路拼接失败' };
    const plan = composeServicePlan(pathEdges, (id) => this.getStation(id));
    if (!plan || plan.servedStations.length < 2) return { ok: false, reason: '线路拼接失败' };
    const stops = plan.servedStations
      .map((s) => ({ ...s, station: this.getStation(s.stationId) }))
      .filter((s) => s.station);
    const fullStops = [];
    for (const stop of stops) {
      const station = this.getStation(stop.stationId);
      if (!station) continue;
      const used = this.getStationLineCount(station.id, options.excludeLineId || null);
      const limit = this.getStationLineLimit(station);
      if (!options.ignoreCapacity && used >= limit) {
        return { ok: false, reason: `${station.name} 的站台接入已满（${limit} 条），请扩建车站或改线` };
      }
      fullStops.push({ ...stop, station });
    }
    const fromStation = this.getStation(pathEdges[0].from);
    const closed = Boolean(plan.closed);
    const toStation = closed ? fromStation : this.getStation(pathEdges[pathEdges.length - 1].to);
    return {
      ok: true,
      plan,
      stops: fullStops,
      stationIds: options.stationIds || fullStops.map((s) => s.stationId),
      fromStation,
      toStation,
      closed,
      railwayIds: plan.railwayIds,
      length: plan.length,
      cost: Math.max(40, Math.round(plan.length * 0.42)),
      edges: pathEdges,
    };
  }

  previewServiceRoute(startId, endId, closed = false, options = {}) {
    const start = this.getStation(startId);
    const end = this.getStation(endId);
    if (!start || !end) return { ok: false, reason: '请选择起点与终点车站' };
    if (!this.railways.length) return { ok: false, reason: '还没有铁路，请先铺设铁路' };
    const graph = this.getRailGraph();
    const path = closed || startId === endId
      ? findShortestCycle(graph.adjacency, startId)
      : findShortestRoute(graph.adjacency, startId, endId);
    if (!path) {
      return {
        ok: false,
        reason: closed || startId === endId
          ? '没有可闭合的铁路环路，请先补全环线铁路'
          : '两座车站之间没有连通的铁路，请先补铺缺失区段',
      };
    }
    return this._serviceRouteFromEdges(path.edges, options);
  }

  previewOrderedServiceRoute(stationIds, options = {}) {
    const ids = (stationIds || []).map((id) => String(id));
    const closed = Boolean(options.closed);
    if (ids.length < 2) return { ok: false, reason: '至少按顺序选择两座车站' };
    if (closed && ids.length < 3) return { ok: false, reason: '闭环线路至少需要按顺序选择三座车站' };
    if (new Set(ids).size !== ids.length) return { ok: false, reason: '同一条线路不能重复经过同一车站' };
    const stations = ids.map((id) => this.getStation(id));
    if (stations.some((s) => !s)) return { ok: false, reason: '有车站已不存在，请重新选站' };
    if (!this.railways.length) return { ok: false, reason: '还没有铁路，请先铺设铁路' };
    const graph = this.getRailGraph();
    const pairs = [];
    for (let i = 0; i < ids.length - 1; i++) pairs.push([ids[i], ids[i + 1]]);
    if (closed) pairs.push([ids[ids.length - 1], ids[0]]);
    const pathEdges = [];
    for (const [from, to] of pairs) {
      const path = findShortestRoute(graph.adjacency, from, to);
      if (!path) {
        const a = this.getStation(from)?.name || '车站';
        const b = this.getStation(to)?.name || '车站';
        return { ok: false, reason: `${a} 与 ${b} 之间没有连通铁路` };
      }
      pathEdges.push(...path.edges);
    }
    if (closed) {
      const usedEdges = new Set();
      for (const edge of pathEdges) {
        if (usedEdges.has(edge.id) || usedEdges.has(edge.twinId)) {
          return { ok: false, reason: '闭环线路不能沿同一段铁路原路折返，请补全环线铁路' };
        }
        usedEdges.add(edge.id);
      }
    }
    const route = this._serviceRouteFromEdges(pathEdges, { ...options, stationIds: ids, ignoreCapacity: Boolean(options.ignoreCapacity) });
    if (!route.ok) return route;
    if (closed && !route.closed) return { ok: false, reason: '铁路网无法回到起点，请补全环线铁路' };
    return route;
  }

  _surfaceLineName(stops, closed) {
    if (!stops.length) return '新运营线路';
    const first = stops[0].station.name.replace('站', '');
    if (closed) return `${first}环线`;
    const last = stops[stops.length - 1].station.name.replace('站', '');
    return `${first}—${last}线`;
  }

  previewServiceName(startId, endId, closed = false) {
    const route = this.previewServiceRoute(startId, endId, closed);
    if (!route.ok) return '';
    return this._uniqueLineName(this._surfaceLineName(route.stops, route.closed));
  }

  previewOrderedServiceName(stationIds, closed = false) {
    const route = this.previewOrderedServiceRoute(stationIds, { closed, ignoreCapacity: true });
    if (!route.ok) return '';
    return this._uniqueLineName(this._surfaceLineName(route.stops, route.closed));
  }

  _commitServiceLine(route, rawName = '') {
    if (!route.ok) return route;
    if (!this.infiniteFunds && this.money < route.cost) {
      return { ok: false, reason: `开行准备费不足，还差 ${Math.round(route.cost - this.money).toLocaleString('zh-CN')} 万` };
    }
    let name = this._cleanName(rawName);
    if (name && this.lines.some((l) => l.name === name)) return { ok: false, reason: '线路名称已存在' };
    if (name && name.length > 24) return { ok: false, reason: '线路名称最多 24 个字符' };
    if (!name) name = this._uniqueLineName(this._surfaceLineName(route.stops, route.closed));
    this.money -= route.cost;
    this.stats.expenses += route.cost;
    const colorIndex = this.findNextLineColorIndex();
    const line = {
      id: this._newId('line'),
      name,
      colorIndex,
      color: LINE_COLORS[colorIndex].hex,
      colorName: LINE_COLORS[colorIndex].name,
      plan: route.plan,
      anchors: route.plan.anchors,
      length: route.length,
      cost: route.cost,
      bridgeLength: route.plan.bridgeLength,
      mountainLength: route.plan.mountainLength,
      speedFactor: route.plan.speedFactor,
      closed: route.closed,
      stops: route.stops,
      stationIds: route.stationIds || route.stops.map((s) => s.stationId),
      railwayIds: route.railwayIds,
      fromStationId: route.fromStation.id,
      toStationId: route.toStation.id,
      trains: [],
      revenue: 0,
      passengers: 0,
      createdAt: this.totalMinutes,
    };
    this.lines.push(line);
    this._invalidateServiceNetwork();
    this.call('lineCreated', line);
    this.call('toast', `${line.name} 开行 · ${route.length.toFixed(0)} km · ${route.railwayIds.length} 段铁路`, 'success');
    this._updateObjectives();
    this.call('uiRefresh');
    return { ok: true, line };
  }

  buildServiceLine(startId, endId, rawName = '', closed = false) {
    const route = this.previewServiceRoute(startId, endId, closed);
    if (!route.ok) return route;
    return this._commitServiceLine(route, rawName);
  }

  buildOrderedServiceLine(stationIds, rawName = '', closed = false) {
    const route = this.previewOrderedServiceRoute(stationIds, { closed });
    if (!route.ok) return route;
    return this._commitServiceLine(route, rawName);
  }

  updateOrderedServiceLine(lineId, stationIds, rawName = '', closed = false) {
    const line = this.getLine(lineId);
    if (!line) return { ok: false, reason: '线路不存在' };
    const route = this.previewOrderedServiceRoute(stationIds, { closed, excludeLineId: lineId });
    if (!route.ok) return route;
    const name = this._cleanName(rawName) || line.name;
    if (!name) return { ok: false, reason: '名称不能为空' };
    if (name.length > 24) return { ok: false, reason: '名称最多 24 个字符' };
    if (this.lines.some((l) => l.id !== lineId && l.name === name)) return { ok: false, reason: '线路名称已存在' };
    line.name = name;
    line.plan = route.plan;
    line.anchors = route.plan.anchors;
    line.length = route.length;
    line.cost = route.cost;
    line.bridgeLength = route.plan.bridgeLength;
    line.mountainLength = route.plan.mountainLength;
    line.speedFactor = route.plan.speedFactor;
    line.closed = route.closed;
    line.stops = route.stops;
    line.stationIds = route.stationIds || stationIds.slice();
    line.railwayIds = route.railwayIds;
    line.fromStationId = route.fromStation.id;
    line.toStationId = route.toStation.id;
    for (const train of line.trains) {
      train.dist = 0;
      train.dir = 1;
      train.dwell = 0;
      train.atEndpoint = false;
      train.onboard = [];
      train.load = 0;
    }
    this._invalidateServiceNetwork();
    this.call('lineUpdated', line);
    this._updateObjectives();
    this.call('toast', `${line.name} 已完成线路调整`, 'success');
    this.call('uiRefresh');
    return { ok: true, line };
  }

  updateRailway(railwayId, plan) {
    const railway = this.getRailway(railwayId);
    if (!railway) return { ok: false, reason: '铁路不存在' };
    const validation = this.validateRailwayPlan(plan);
    if (!validation.ok) return validation;
    const { fromId, toId } = this._stationPair(plan);
    const fromStation = this.getStation(fromId);
    const toStation = this.getStation(toId);
    if (!fromStation || !toStation) return { ok: false, reason: '铁路首末站无效' };
    const affected = this.lines.filter((l) => (l.railwayIds || []).includes(railwayId));
    const old = {
      plan: railway.plan,
      anchors: railway.anchors,
      fromStationId: railway.fromStationId,
      toStationId: railway.toStationId,
      length: railway.length,
      cost: railway.cost,
      bridgeLength: railway.bridgeLength,
      mountainLength: railway.mountainLength,
      speedFactor: railway.speedFactor,
      stops: railway.stops,
      closed: railway.closed,
    };
    const oldTrackKm = this.stats.trackKm;
    railway.plan = plan;
    railway.anchors = plan.anchors;
    railway.fromStationId = fromId;
    railway.toStationId = toId;
    railway.length = plan.length;
    railway.cost = plan.cost;
    railway.bridgeLength = plan.bridgeLength || 0;
    railway.mountainLength = plan.mountainLength || 0;
    railway.speedFactor = plan.speedFactor || 0.9;
    railway.stops = (plan.servedStations || []).map((s) => ({ stationId: s.stationId, dist: s.dist }));
    railway.closed = Boolean(plan.closed);
    this.stats.trackKm = Math.max(0, this.stats.trackKm - old.length + plan.length);
    this._invalidateRailGraph();
    const routes = new Map();
    for (const line of affected) {
      const ids = (line.stationIds?.length ? line.stationIds : line.stops.map((s) => s.stationId)).slice();
      const route = this.previewOrderedServiceRoute(ids, { closed: line.closed, excludeLineId: line.id, ignoreCapacity: true });
      if (!route.ok) {
        railway.plan = old.plan;
        railway.anchors = old.anchors;
        railway.fromStationId = old.fromStationId;
        railway.toStationId = old.toStationId;
        railway.length = old.length;
        railway.cost = old.cost;
        railway.bridgeLength = old.bridgeLength;
        railway.mountainLength = old.mountainLength;
        railway.speedFactor = old.speedFactor;
        railway.stops = old.stops;
        railway.closed = old.closed;
        this.stats.trackKm = oldTrackKm;
        this._invalidateRailGraph();
        return { ok: false, reason: `${line.name} 无法沿新铁路重组：${route.reason}` };
      }
      routes.set(line.id, route);
    }
    for (const line of affected) {
      const route = routes.get(line.id);
      line.plan = route.plan;
      line.anchors = route.plan.anchors;
      line.length = route.length;
      line.cost = route.cost;
      line.bridgeLength = route.plan.bridgeLength;
      line.mountainLength = route.plan.mountainLength;
      line.speedFactor = route.plan.speedFactor;
      line.closed = route.closed;
      line.stops = route.stops;
      line.stationIds = route.stationIds || line.stationIds;
      line.railwayIds = route.railwayIds;
      line.fromStationId = route.fromStation.id;
      line.toStationId = route.toStation.id;
      for (const train of line.trains) {
        train.dist = 0;
        train.dir = 1;
        train.dwell = 0;
        train.atEndpoint = false;
        train.onboard = [];
        train.load = 0;
      }
      this.call('lineUpdated', line);
    }
    this._invalidateServiceNetwork();
    this.call('railwayUpdated', railway);
    this._updateObjectives();
    this.call('toast', `${railway.name} 已完成改线`, 'success');
    this.call('uiRefresh');
    return { ok: true, railway, affected };
  }

  renameLine(id, rawName) {
    const line = this.getLine(id);
    if (!line) return { ok: false, reason: '线路不存在' };
    const name = this._cleanName(rawName);
    if (!name) return { ok: false, reason: '名称不能为空' };
    if (name.length > 24) return { ok: false, reason: '名称最多 24 个字符' };
    if (this.lines.some((l) => l.id !== id && l.name === name)) return { ok: false, reason: '线路名称已存在' };
    line.name = name;
    this.call('lineRenamed', line);
    this.call('uiRefresh');
    return { ok: true, line };
  }

  _cleanName(raw) {
    return String(raw || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 24);
  }

  get lineCount() {
    return this.lines.length;
  }

  findNextLineColorIndex() {
    const used = new Set(this.lines.map((l) => l.colorIndex));
    for (let i = 0; i < LINE_COLORS.length; i++) if (!used.has(i)) return i;
    return this.lines.length % LINE_COLORS.length;
  }

  getActiveRndProject() {
    return this.rndProjects.find((p) => p.status === 'active') || null;
  }

  getRndQuote(spec = {}) {
    const speedInput = Number(spec.speed);
    const capacityInput = Number(spec.capacity);
    const speed = Math.max(200, Math.round(Number.isFinite(speedInput) && speedInput > 0 ? speedInput : 320));
    const capacity = Math.max(300, Math.round(Number.isFinite(capacityInput) && capacityInput > 0 ? capacityInput : 560));
    const cars = clamp(Math.round(Number(spec.cars) || 4), 3, 6);
    const shape = ['streamlined', 'classic', 'metro', 'maglev'].includes(spec.shape) ? spec.shape : 'streamlined';
    const color = /^#[0-9a-f]{6}$/i.test(spec.color || '') ? spec.color : '#3f7b76';
    // Speed and capacity have no hard ceiling. Both budget and lead time grow
    // exponentially as either value moves above the 320 km/h / 560-seat baseline.
    const exp = (value) => Math.exp(Math.min(700, Math.max(-20, value)));
    const budgetRaw = 2960 * exp((speed - 320) / 300) * exp((capacity - 560) / 850) + (cars - 3) * 180;
    const budget = Math.min(Number.MAX_SAFE_INTEGER, roundTo(Number.isFinite(budgetRaw) ? budgetRaw : Number.MAX_SAFE_INTEGER, 10));
    const durationRaw = (413 + (cars - 3) * 30) * exp((speed - 320) / 360) * exp((capacity - 560) / 1000);
    const duration = this.instantRnd ? 0 : Math.max(120, Math.min(Number.MAX_SAFE_INTEGER - this.totalMinutes, Math.round(Number.isFinite(durationRaw) ? durationRaw : Number.MAX_SAFE_INTEGER)));
    const productionPrice = Math.min(Number.MAX_SAFE_INTEGER, roundTo(budget * 0.78 + 380, 10));
    const upkeep = Math.round(18 + speed * 0.085 + capacity * 0.035 + cars * 3);
    return { speed, capacity, cars, shape, color, budget, duration, productionPrice, upkeep, instant: Boolean(this.instantRnd) };
  }

  startRnd(spec = {}) {
    if (this.getActiveRndProject()) return { ok: false, reason: '研发中心已有进行中的项目' };
    const quote = this.getRndQuote(spec);
    const name = this._cleanName(spec.name) || `自研动车组 ${this.customTrainTypes.length + this.rndProjects.length + 1}`;
    if (name.length < 2) return { ok: false, reason: '车型名称至少需要 2 个字符' };
    if (this.getAllTrainTypes().some((t) => t.name === name) || this.rndProjects.some((p) => p.status === 'active' && p.name === name)) {
      return { ok: false, reason: '车型名称已存在' };
    }
    if (!this.infiniteFunds && this.money < quote.budget) {
      return { ok: false, reason: `研发预算不足，还差 ${Math.round(quote.budget - this.money).toLocaleString('zh-CN')} 万` };
    }
    this.money -= quote.budget;
    this.stats.expenses += quote.budget;
    const typeNumber = this.customTrainTypes.length + this.rndProjects.filter((p) => p.status === 'done').length + 1;
    const project = {
      id: this._newId('rnd'),
      typeId: `custom-${typeNumber}-${this.nextId}`,
      name,
      speed: quote.speed,
      capacity: quote.capacity,
      cars: quote.cars,
      shape: quote.shape,
      color: quote.color,
      budget: quote.budget,
      duration: quote.duration,
      productionPrice: quote.productionPrice,
      upkeep: quote.upkeep,
      start: this.totalMinutes,
      end: this.totalMinutes + quote.duration,
      status: 'active',
    };
    this.rndProjects.push(project);
    this.call('rndStarted', project);
    if (this.instantRnd) {
      project.end = this.totalMinutes;
      this._completeRnd(project);
    } else {
      this.call('toast', `研发立项：${project.name} · 预计 ${Math.round(project.duration / 60)} 小时`, 'objective');
    }
    this.call('uiRefresh');
    return { ok: true, project, quote, instant: this.instantRnd };
  }

  _completeRnd(project) {
    if (!project || project.status !== 'active') return;
    project.status = 'done';
    project.completedAt = this.totalMinutes;
    const type = {
      id: project.typeId,
      name: project.name,
      series: `CUSTOM-${project.typeId.split('-')[1] || '1'}`,
      family: '自主研发车组',
      speed: project.speed,
      capacity: project.capacity,
      price: project.productionPrice,
      upkeep: project.upkeep,
      cars: project.cars,
      color: project.color,
      stripe: '#f2efe7',
      unlock: 0,
      custom: true,
      visual: {
        shape: project.shape,
        gradient: [mixHex(project.color, '#ffffff', 0.84), mixHex(project.color, '#ffffff', 0.48), project.color],
        accent: mixHex(project.color, '#000000', 0.22),
      },
      blurb: `自主研发车组，${project.speed} km/h，${project.capacity} 座，${project.cars} 节编组。`,
    };
    if (!this.customTrainTypes.some((t) => t.id === type.id)) this.customTrainTypes.push(type);
    this.call('rndCompleted', project, type);
    this.call('toast', `研发完成：${type.name} 已可采购`, 'success');
    this.call('uiRefresh');
  }

  _updateRnd() {
    for (const project of this.rndProjects) {
      if (project.status === 'active' && this.totalMinutes >= project.end) this._completeRnd(project);
    }
  }

  getRndProgress(project) {
    if (!project) return 0;
    return clamp((this.totalMinutes - project.start) / Math.max(1, project.end - project.start), 0, 1);
  }

  isTrainUnlocked(typeId) {
    const type = this.getTrainType(typeId);
    if (!type) return false;
    if (type.unlock <= 0) return true;
    return this.unlockedMaglev || this.stats.delivered >= type.unlock;
  }

  addTrain(lineId, typeId) {
    const line = this.getLine(lineId);
    if (!line) return { ok: false, reason: '线路不存在' };
    const type = this.getTrainType(typeId);
    if (!type) return { ok: false, reason: '车型不存在' };
    if (!this.isTrainUnlocked(typeId)) return { ok: false, reason: `需累计运送 ${type.unlock} 人次后解锁` };
    if (!this.infiniteFunds && this.money < type.price) return { ok: false, reason: '资金不足，无法购车' };
    this.money -= type.price;
    this.stats.expenses += type.price;
    this.stats.trainsBought += 1;
    const train = {
      id: this._newId('tr'),
      lineId,
      typeId,
      dist: 0,
      dir: 1,
      dwell: 1.1,
      atEndpoint: false,
      onboard: [],
      load: 0,
      totalBoarded: 0,
      totalAlighted: 0,
      revenue: 0,
      speedFactor: line.speedFactor,
    };
    line.trains.push(train);
    this.trains.push(train);

    // Insert each new unit into the largest gap between existing trains, without
    // teleporting trains that already carry passengers.
    if (line.trains.length === 1) {
      train.dist = 0;
      train.dir = 1;
      train.dwell = 1.2;
      this._serviceAtStop(line, train, line.stops[0], true);
    } else {
      const occupied = line.trains
        .filter((t) => t.id !== train.id)
        .map((t) => clamp(t.dist, 0, line.length))
        .sort((a, b) => a - b);
      const points = [0, ...occupied, line.length];
      let bestGap = -1;
      let bestDist = line.length / 2;
      for (let i = 0; i < points.length - 1; i++) {
        const gap = points[i + 1] - points[i];
        if (gap > bestGap) {
          bestGap = gap;
          bestDist = (points[i] + points[i + 1]) / 2;
        }
      }
      train.dist = bestDist;
      train.dir = 1;
      train.dwell = 0.2;
    }
    this._invalidateServiceNetwork();
    this.call('trainCreated', train, line);
    this.call('toast', `${type.name} 已投入 ${line.name}`, 'success');
    this._updateObjectives();
    this.call('uiRefresh');
    return { ok: true, train };
  }

  removeTrain(trainId) {
    const train = this.getTrain(trainId);
    if (!train) return { ok: false, reason: '列车不存在' };
    const line = this.getLine(train.lineId);
    const type = this.getTrainType(train.typeId);
    const refund = Math.round(type.price * 0.45);
    this.money += refund;
    this.trains = this.trains.filter((t) => t.id !== trainId);
    if (line) line.trains = line.trains.filter((t) => t.id !== trainId);
    this._invalidateServiceNetwork();
    this.call('trainRemoved', train);
    this.call('toast', `列车已转售，回收 ${refund} 万`, 'info');
    this.call('uiRefresh');
    return { ok: true, refund };
  }

  removeLine(lineId) {
    const line = this.getLine(lineId);
    if (!line) return { ok: false, reason: '线路不存在' };
    line.trains.forEach((t) => this.call('trainRemoved', t));
    this.trains = this.trains.filter((t) => t.lineId !== lineId);
    this.lines = this.lines.filter((l) => l.id !== lineId);
    this._invalidateServiceNetwork();
    this.call('lineRemoved', line);
    this.call('toast', `${line.name} 已拆除`, 'info');
    this.call('uiRefresh');
    return { ok: true };
  }

  getResearchData() {
    const utilOf = (line) => {
      const cap = line.trains.reduce((sum, t) => sum + (this.getTrainType(t.typeId)?.capacity || 0), 0);
      const load = line.trains.reduce((sum, t) => sum + (Number(t.load) || 0), 0);
      return cap > 0 ? load / cap : 0;
    };
    const lineRows = this.lines.map((line) => {
      const passengers = Number(line.passengers) || 0;
      const revenue = Number(line.revenue) || 0;
      return {
        id: line.id, name: line.name, length: line.length, stops: line.stops.length,
        fleet: line.trains.length, utilization: utilOf(line), passengers, revenue,
        yieldRate: passengers > 0 ? revenue / passengers : 0,
      };
    });
    const railwayRows = this.railways.map((railway) => {
      const services = this.getRailwayUsage(railway.id);
      const trains = services.reduce((sum, line) => sum + line.trains.length, 0);
      const passengers = services.reduce((sum, line) => sum + (Number(line.passengers) || 0), 0);
      const revenue = services.reduce((sum, line) => sum + (Number(line.revenue) || 0), 0);
      const utilization = services.length
        ? services.reduce((sum, line) => sum + utilOf(line), 0) / services.length
        : 0;
      return {
        id: railway.id, name: railway.name, length: railway.length,
        stops: railway.plan?.servedStations?.length || 0, fleet: trains,
        services: services.length, utilization, passengers, revenue,
        yieldRate: passengers > 0 ? revenue / passengers : 0,
      };
    });
    const customRows = this.customTrainTypes.map((type) => {
      const trains = this.trains.filter((t) => t.typeId === type.id);
      const cap = trains.length * (type.capacity || 0);
      const load = trains.reduce((sum, t) => sum + (Number(t.load) || 0), 0);
      const passengers = trains.reduce((sum, t) => sum + (Number(t.totalAlighted) || 0), 0);
      const revenue = trains.reduce((sum, t) => sum + (Number(t.revenue) || 0), 0);
      return {
        id: type.id, name: type.name, speed: type.speed, capacity: type.capacity,
        cars: type.cars, color: type.color, fleet: trains.length,
        utilization: cap > 0 ? load / cap : 0, passengers, revenue,
        yieldRate: passengers > 0 ? revenue / passengers : 0,
      };
    });
    return { lines: lineRows, railways: railwayRows, custom: customRows };
  }

  deleteCustomTrainType(typeId) {
    const type = this.customTrainTypes.find((t) => t.id === typeId);
    if (!type) return { ok: false, reason: '自研车型不存在' };
    const trains = this.trains.filter((t) => t.typeId === typeId);
    let refund = 0;
    for (const train of trains) {
      refund += Math.round((type.price || 0) * 0.45);
      const line = this.getLine(train.lineId);
      if (line) line.trains = line.trains.filter((t) => t.id !== train.id);
      this.trains = this.trains.filter((t) => t.id !== train.id);
      this.call('trainRemoved', train);
    }
    this.customTrainTypes = this.customTrainTypes.filter((t) => t.id !== typeId);
    this.money += refund;
    this._invalidateServiceNetwork();
    this.call('customTrainDeleted', type, trains.length, refund);
    this.call('toast', `${type.name} 已删除${trains.length ? ` · 转售 ${trains.length} 列车` : ''}`, 'info');
    this.call('uiRefresh');
    return { ok: true, deleted: type, trainsRemoved: trains.length, refund };
  }

  _demandRateForStation(station) {
    if (!station.market?.length) return 0;
    const hour = this.getHour();
    const dow = this.getWeekday();
    const type = this.getStationType(station.type);
    let daily = 0;
    for (const entry of station.market) {
      const city = getCityById(entry.id);
      if (!city) continue;
      let mult = entry.factor * type.demand;
      if (this.activeEvent?.kind === 'city' && this.activeEvent.cityId === city.id) mult *= this.activeEvent.mult;
      if (this.activeEvent?.kind === 'weather' && this.activeEvent.demand) mult *= this.activeEvent.demand;
      daily += city.flow * mult * getDemandFactor(city, hour, dow);
    }
    // city.flow is a daily potential. Scale it to game pace and spread it over
    // the clock so a station's hourly rate is comparable to train capacity.
    return (daily * 6.2) / 24;
  }

  _buildOdWeights() {
    if (this._odWeightsCache) return this._odWeightsCache;
    const cache = new Map();
    for (const station of this.stations) {
      const dests = new Map();
      for (const line of this.lines) {
        const originStops = line.stops.filter((s) => s.stationId === station.id);
        if (!originStops.length) continue;
        const origin = originStops[0];
        for (const stop of line.stops) {
          if (stop.stationId === station.id) continue;
          const dest = this.getStation(stop.stationId);
          if (!dest) continue;
          let distance = Math.abs(stop.dist - origin.dist);
          if (line.closed) distance = Math.min(distance, line.length - distance);
          const city = dest.cityId ? getCityById(dest.cityId) : null;
          const cityPull = Math.pow(Math.max(60, city?.flow || 120), 0.62);
          const decay = Math.exp(-distance / 520);
          const weight = cityPull * decay * (1 + Math.min(0.25, (line.trains?.length || 0) * 0.04));
          dests.set(dest.id, Math.max(dests.get(dest.id) || 0, weight));
        }
      }
      cache.set(station.id, [...dests.entries()].map(([stationId, weight]) => ({ stationId, weight })));
    }
    this._odWeightsCache = cache;
    return cache;
  }

  _pruneStationOd(station, weights) {
    const valid = new Set(weights.map((w) => w.stationId));
    if (!station.od) station.od = {};
    let lost = 0;
    for (const key of Object.keys(station.od)) {
      if (!valid.has(key)) {
        lost += Number(station.od[key]) || 0;
        delete station.od[key];
      }
    }
    if (lost > 0) {
      station.lost += lost;
      this.lostDemand += lost;
    }
    const total = Object.values(station.od).reduce((a, b) => a + Number(b || 0), 0);
    station.waiting = total;
  }

  getLineWaiting(line) {
    const ids = new Set((line.stops || []).map((s) => s.stationId));
    let total = 0;
    for (const stop of line.stops || []) {
      const station = this.getStation(stop.stationId);
      if (!station?.od) continue;
      for (const [dest, count] of Object.entries(station.od)) {
        if (dest !== stop.stationId && ids.has(dest)) total += Number(count) || 0;
      }
    }
    return total;
  }


  simulate(dtReal, speed = 1) {
    if (this.paused || speed <= 0) return;
    const dt = Math.min(0.09, dtReal) * speed;
    const gameMin = dt;
    this.totalMinutes += gameMin;

    const day = this.getDay();
    if (day !== this.lastDay) {
      this._settleDay(day);
      this.lastDay = day;
    }

    // Service-aware origin/destination demand. Only destinations that can be
    // reached by at least one operating service line enter the queue.
    const weightsByStation = this._buildOdWeights();
    for (const station of this.stations) {
      const type = this.getStationType(station.type);
      const weights = weightsByStation.get(station.id) || [];
      this._pruneStationOd(station, weights);
      if (!station.od) station.od = {};
      const rate = weights.length ? this._demandRateForStation(station) : 0;
      station.flowRate = rate;
      if (!weights.length) continue;
      const generated = (rate / 60) * gameMin;
      this.totalDemand += generated;
      const totalWeight = weights.reduce((sum, w) => sum + w.weight, 0);
      if (totalWeight <= 0) continue;
      for (const w of weights) {
        station.od[w.stationId] = (Number(station.od[w.stationId]) || 0) + generated * w.weight / totalWeight;
      }
      station.waiting = Object.values(station.od).reduce((sum, n) => sum + Number(n || 0), 0);
      const cap = type.capacity * 1.2;
      if (station.waiting > cap) {
        const overflow = station.waiting - cap;
        const ratio = cap / Math.max(0.001, station.waiting);
        for (const key of Object.keys(station.od)) station.od[key] = Number(station.od[key]) * ratio;
        station.waiting = cap;
        station.lost += overflow;
        this.lostDemand += overflow;
      }
    }

    this._updateEvent(gameMin);
    this._updateRnd();
    for (const train of this.trains) this._advanceTrain(train, gameMin);
    this._updateObjectives();
    this._liveUpdateAccumulator = (this._liveUpdateAccumulator || 0) + dtReal;
    if (this._liveUpdateAccumulator > 0.25) {
      this._liveUpdateAccumulator = 0;
      this.call('uiRefresh');
    }
  }

  _advanceTrain(train, gameMin) {
    const line = this.getLine(train.lineId);
    if (!line || !line.stops.length) return;
    const type = this.getTrainType(train.typeId);
    if (!type) return;

    if (train.dwell > 0) {
      train.dwell -= gameMin;
      if (train.dwell <= 0 && !line.closed && train.atEndpoint) {
        train.atEndpoint = false;
        train.dir *= -1;
        const stop = this._nearestStop(line, train.dist);
        if (stop) this._boardAtStop(line, train, stop);
      }
      return;
    }

    const speedKmh = type.speed * line.speedFactor * (this.activeEvent?.speed || 1);
    const speed = Math.max(1.2, speedKmh / 60); // world units per game minute
    let travel = speed * gameMin;
    if (travel <= 0) return;

    if (line.closed) {
      // Continuous loop: choose the next stop in cyclic order and wrap at the loop seam.
      train.dir = 1;
      let next = null;
      let nextAbsolute = Infinity;
      for (const stop of line.stops) {
        let d = stop.dist;
        if (d <= train.dist + 0.03) d += line.length;
        if (d < nextAbsolute) {
          nextAbsolute = d;
          next = stop;
        }
      }
      if (!next) {
        train.dist = (train.dist + travel) % line.length;
        return;
      }
      const remaining = nextAbsolute - train.dist;
      if (travel < remaining) {
        train.dist += travel;
        if (train.dist >= line.length) train.dist %= line.length;
        return;
      }
      train.dist = nextAbsolute % line.length;
      train.dwell = 2.2 + minDwellByLoad(train.load);
      this._arriveAtStop(line, train, next);
      return;
    }

    const next = this._nextStopAhead(line, train);
    const targetDist = next ? next.dist : (train.dir > 0 ? line.length : 0);
    const remaining = (targetDist - train.dist) * train.dir;
    if (remaining <= 0.03) {
      // Safety: snap to endpoint and turn.
      train.dist = targetDist;
      train.atEndpoint = true;
      train.dwell = 1.5;
      return;
    }
    if (travel < remaining) {
      train.dist += travel * train.dir;
      return;
    }
    train.dist = targetDist;
    train.dwell = 2.2 + minDwellByLoad(train.load);
    if (next) {
      this._arriveAtStop(line, train, next);
    } else {
      train.atEndpoint = true;
      train.dir *= -1;
    }
  }

  _nearestStop(line, dist) {
    let best = null;
    for (const s of line.stops) {
      if (!best || Math.abs(s.dist - dist) < Math.abs(best.dist - dist)) best = s;
    }
    return best;
  }

  _nextStopAhead(line, train) {
    let best = null;
    for (const s of line.stops) {
      const ahead = train.dir > 0 ? s.dist > train.dist + 0.03 : s.dist < train.dist - 0.03;
      if (!ahead) continue;
      if (!best || (train.dir > 0 ? s.dist < best.dist : s.dist > best.dist)) best = s;
    }
    return best;
  }

  _arriveAtStop(line, train, stop) {
    const station = this.getStation(stop.stationId);
    if (!station) return;
    const lastIndex = line.stops.length - 1;
    const stopIndex = line.stops.indexOf(stop);
    const terminal = !line.closed && (train.dir > 0 ? stopIndex === lastIndex : stopIndex === 0);

    // Alight passengers destined for this station.
    let remaining = [];
    for (const batch of train.onboard) {
      if (batch.dest === station.id) {
        this._payPassengers(train, line, station, batch, stop.dist);
      } else {
        remaining.push(batch);
      }
    }
    train.onboard = remaining;
    train.load = remaining.reduce((sum, b) => sum + b.count, 0);

    if (terminal) {
      // Any passengers left are paid at the terminus.
      for (const batch of train.onboard) this._payPassengers(train, line, station, batch, stop.dist);
      train.onboard = [];
      train.load = 0;
      train.atEndpoint = true;
    } else {
      this._boardAtStop(line, train, stop);
    }
    this.call('trainArrived', train, line, station);
  }

  _payPassengers(train, line, station, batch, currentDist) {
    const traveled = line.closed
      ? ((currentDist - batch.boardDist + line.length) % line.length)
      : Math.abs(currentDist - batch.boardDist);
    const distance = Math.max(2.5, traveled);
    const amount = batch.count * distance * FARE_PER_KM_WAN * this.fareMultiplier;
    this.money += amount;
    this.stats.revenue += amount;
    this.revenueToday += amount;
    line.revenue += amount;
    train.revenue += amount;
    this.stats.delivered += batch.count;
    this.deliveredToday += batch.count;
    line.passengers += batch.count;
    train.totalAlighted += batch.count;
    station.alightings += batch.count;
    this.call('revenue', { amount, count: batch.count, line, station, train });
  }

  _boardAtStop(line, train, stop) {
    const station = this.getStation(stop.stationId);
    if (!station) return;
    const type = this.getTrainType(train.typeId);
    if (!type) return;
    if (!station.od) station.od = {};
    const stopIndex = line.stops.indexOf(stop);
    if (stopIndex < 0) return;
    const candidates = line.closed
      ? line.stops.filter((s) => s.stationId !== stop.stationId)
      : (train.dir > 0 ? line.stops.slice(stopIndex + 1) : line.stops.slice(0, stopIndex).slice().reverse());
    if (!candidates.length) return;
    const available = Math.max(0, Math.floor(type.capacity - train.load));
    if (available <= 0) return;
    const entries = candidates.map((candidate) => ({
      stop: candidate,
      demand: Math.max(0, Number(station.od[candidate.stationId]) || 0),
    })).filter((entry) => entry.demand > 0.001);
    if (!entries.length) return;
    const totalDemand = entries.reduce((sum, e) => sum + e.demand, 0);
    if (totalDemand <= 0) return;
    const seats = Math.min(available, Math.floor(totalDemand));
    if (seats <= 0) return;
    const allocations = entries.map(() => 0);
    let assigned = 0;
    for (let i = 0; i < entries.length; i++) {
      const ideal = seats * entries[i].demand / totalDemand;
      const take = Math.min(Math.floor(entries[i].demand), Math.floor(ideal));
      allocations[i] = take;
      assigned += take;
    }
    let left = seats - assigned;
    while (left > 0) {
      let best = -1;
      let bestUnmet = 0;
      for (let i = 0; i < entries.length; i++) {
        const unmet = Math.floor(entries[i].demand) - allocations[i];
        if (unmet > bestUnmet) { best = i; bestUnmet = unmet; }
      }
      if (best < 0) break;
      allocations[best] += 1;
      left -= 1;
    }
    let boarded = 0;
    for (let i = 0; i < entries.length; i++) {
      const count = allocations[i];
      if (count <= 0) continue;
      const destId = entries[i].stop.stationId;
      station.od[destId] = Math.max(0, Number(station.od[destId]) - count);
      if (station.od[destId] < 0.001) delete station.od[destId];
      boarded += count;
      const existing = train.onboard.find((b) => b.dest === destId && Math.abs(b.boardDist - stop.dist) < 0.01);
      if (existing) existing.count += count;
      else train.onboard.push({ dest: destId, count, boardDist: stop.dist, origin: station.id });
    }
    if (!boarded) return;
    station.waiting = Math.max(0, station.waiting - boarded);
    station.boardings += boarded;
    train.totalBoarded += boarded;
    train.load = train.onboard.reduce((sum, b) => sum + b.count, 0);
  }

  _serviceAtStop(line, train, stop, initial = false) {
    if (!stop) return;
    const station = this.getStation(stop.stationId);
    if (!station) return;
    train.dist = stop.dist;
    if (initial) {
      const stopIndex = line.stops.indexOf(stop);
      const terminal = !line.closed && (train.dir > 0 ? stopIndex === line.stops.length - 1 : stopIndex === 0);
      if (!terminal) this._boardAtStop(line, train, stop);
    }
  }

  _updateEvent(gameMin) {
    if (this.activeEvent) {
      if (this.totalMinutes >= this.activeEvent.end) {
        this.call('toast', `${this.activeEvent.title} 结束，运营恢复平稳`, 'info');
        this.activeEvent = null;
      }
    }
    this.eventTimer -= gameMin;
    if (this.eventTimer > 0) return;
    this.eventTimer = 80 + Math.random() * 70;
    this._triggerEvent();
  }

  _triggerEvent() {
    const useWeather = Math.random() < 0.45;
    let event;
    const duration = 110 + Math.random() * 60;
    if (useWeather) {
      const base = WEATHER_EVENTS[Math.floor(Math.random() * WEATHER_EVENTS.length)];
      event = { ...base, id: `event-${++this.eventSeq}`, start: this.totalMinutes, end: this.totalMinutes + duration };
    } else {
      const base = EVENT_POOL[Math.floor(Math.random() * EVENT_POOL.length)];
      const anchor = this.stations.length
        ? this.stations[Math.floor(Math.random() * this.stations.length)]
        : { x: 0, z: 0 };
      const candidates = getCitiesNear(anchor.x, anchor.z, 220)
        .filter((c) => (c.type === base.cityPick || Math.random() < 0.35) && c.tier >= 2);
      const city = candidates[Math.floor(Math.random() * candidates.length)] || getCityById('home-yunchuan');
      event = {
        ...base,
        id: `event-${++this.eventSeq}`,
        cityId: city.id,
        cityName: city.name,
        title: `${city.name}·${base.title}`,
        desc: `${base.desc} · 客流 ×${base.mult.toFixed(1)}`,
        start: this.totalMinutes,
        end: this.totalMinutes + duration,
      };
    }
    this.activeEvent = event;
    this.call('eventStarted', event);
    this.call('toast', `运营事件：${event.title}`, event.kind === 'weather' ? 'warning' : 'event');
    this.call('uiRefresh');
  }

  _settleDay(day) {
    const stationUpkeep = this.stations.reduce((sum, s) => sum + this.getStationType(s.type).upkeep, 0);
    const trainUpkeep = this.trains.reduce((sum, t) => sum + (this.getTrainType(t.typeId)?.upkeep || 0), 0);
    const trackUpkeep = this.railways.reduce((sum, r) => sum + r.length * 0.11, 0);
    const serviceUpkeep = this.lines.reduce((sum, l) => sum + l.length * 0.035, 0);
    const total = Math.round(stationUpkeep + trainUpkeep + trackUpkeep + serviceUpkeep);
    this.money -= total;
    this.stats.expenses += total;
    const info = {
      upkeep: total,
      stationUpkeep,
      trainUpkeep: Math.round(trainUpkeep),
      trackUpkeep: Math.round(trackUpkeep + serviceUpkeep),
      revenueToday: Math.round(this.revenueToday),
      deliveredToday: this.deliveredToday,
      day,
    };
    this.revenueToday = 0;
    this.deliveredToday = 0;
    this.call('dayPassed', info);
    this.call('toast', `第 ${day + 1} 天 · 运营维护支出 ${total.toLocaleString('zh-CN')} 万`, 'info');
    this.call('uiRefresh');
  }

  _updateObjectives() {
    let changed = false;
    for (const obj of this.objectives) {
      if (obj.done) continue;
      let current = 0;
      if (obj.kind === 'railways') current = this.railways.length;
      else if (obj.kind === 'lines') current = this.lines.length;
      else if (obj.kind === 'trains') current = this.trains.length;
      else if (obj.kind === 'delivered') current = this.stats.delivered;
      else if (obj.kind === 'track') current = Math.round(this.stats.trackKm);
      else if (obj.kind === 'revenue') current = Math.round(this.stats.revenue);
      obj.current = Math.min(current, obj.target);
      if (current >= obj.target) {
        obj.done = true;
        obj.current = obj.target;
        this.money += obj.reward;
        changed = true;
        this.call('objectiveCompleted', obj);
        this.call('toast', `目标达成：${obj.title} · 奖励 ${obj.reward} 万`, 'objective');
      }
    }
    if (!this.unlockedMaglev && this.stats.delivered >= 3000) {
      this.unlockedMaglev = true;
      this.call('toast', '新车型解锁：磁浮 · 云雀 600', 'success');
    }
    if (changed) this.call('uiRefresh');
  }

  getEventRemaining() {
    if (!this.activeEvent) return 0;
    return Math.max(0, this.activeEvent.end - this.totalMinutes);
  }

  getNetworkSummary() {
    const railwayKm = this.railways.reduce((sum, r) => sum + r.length, 0);
    const serviceKm = this.lines.reduce((sum, l) => sum + l.length, 0);
    const totalKm = railwayKm;
    const totalTrains = this.trains.length;
    const totalWaiting = this.stations.reduce((a, b) => a + b.waiting, 0);
    const totalPassengers = this.stats.delivered;
    const dailyUpkeep = Math.round(
      this.stations.reduce((sum, s) => sum + this.getStationType(s.type).upkeep, 0)
      + this.trains.reduce((sum, t) => sum + (this.getTrainType(t.typeId)?.upkeep || 0), 0)
      + this.railways.reduce((sum, r) => sum + r.length * 0.11, 0)
      + this.lines.reduce((sum, l) => sum + l.length * 0.035, 0),
    );
    return {
      totalKm, railwayKm, serviceKm, totalTrains, totalWaiting,
      totalPassengers, dailyUpkeep,
      railwayCount: this.railways.length, lineCount: this.lines.length,
    };
  }

  getLineRailwayNames(line) {
    return (line?.railwayIds || [])
      .map((id) => this.getRailway(id)?.name)
      .filter(Boolean);
  }

  getLineServiceFrequency(line) {
    if (!line?.trains?.length || !line.length) return 0;
    const types = line.trains.map((t) => this.getTrainType(t.typeId)).filter(Boolean);
    if (!types.length) return 0;
    const avgSpeed = types.reduce((sum, t) => sum + t.speed, 0) / types.length;
    const oneWay = line.length / Math.max(1.2, avgSpeed / 60) + line.stops.length * 2.2;
    const tripMinutes = oneWay * 2;
    return line.trains.length * 60 / Math.max(1, tripMinutes);
  }

  serialize() {
    const planData = (plan) => plan ? {
      length: plan.length,
      closed: Boolean(plan.closed),
      bridgeLength: plan.bridgeLength || 0,
      mountainLength: plan.mountainLength || 0,
      speedFactor: plan.speedFactor || 0.9,
      samples: plan.samples.map((s) => ({
        x: s.x, y: s.y, z: s.z, ground: s.ground, dist: s.dist,
        tx: s.tx, tz: s.tz, bridge: Boolean(s.bridge), mountain: Boolean(s.mountain),
      })),
    } : null;
    return {
      v: 3,
      money: this.money,
      infiniteFunds: this.infiniteFunds,
      instantRnd: this.instantRnd,
      researchPanelUnlocked: this.researchPanelUnlocked,
      totalMinutes: this.totalMinutes,
      nextId: this.nextId,
      stats: { ...this.stats },
      revenueToday: this.revenueToday,
      deliveredToday: this.deliveredToday,
      totalDemand: this.totalDemand,
      lostDemand: this.lostDemand,
      lastDay: this.lastDay,
      unlockedMaglev: this.unlockedMaglev,
      objectives: this.objectives.map((o) => ({ id: o.id, done: o.done, current: o.current })),
      stations: this.stations.map((s) => ({
        id: s.id, name: s.name, type: s.type, cityId: s.cityId, cityName: s.cityName,
        x: s.x, z: s.z, waiting: s.waiting || 0, od: s.od || {}, lost: s.lost || 0,
        boardings: s.boardings || 0, alightings: s.alightings || 0, invested: s.invested || 0,
      })),
      railways: this.railways.map((r) => ({
        id: r.id, name: r.name, anchors: r.anchors,
        fromStationId: r.fromStationId, toStationId: r.toStationId,
        closed: r.closed, createdAt: r.createdAt,
      })),
      lines: this.lines.map((l) => ({
        id: l.id, name: l.name, colorIndex: l.colorIndex, color: l.color, colorName: l.colorName,
        fromStationId: l.fromStationId, toStationId: l.toStationId, closed: l.closed,
        railwayIds: l.railwayIds || [], revenue: l.revenue, passengers: l.passengers,
        cost: l.cost, length: l.length, bridgeLength: l.bridgeLength, mountainLength: l.mountainLength,
        speedFactor: l.speedFactor, createdAt: l.createdAt,
        plan: planData(l.plan),
        stops: (l.stops || []).map((s) => ({ stationId: s.stationId, dist: s.dist })),
      })),
      trains: this.trains.map((t) => ({
        id: t.id, lineId: t.lineId, typeId: t.typeId, dist: t.dist, dir: t.dir,
        dwell: t.dwell, atEndpoint: t.atEndpoint, onboard: t.onboard, load: t.load,
        totalBoarded: t.totalBoarded, totalAlighted: t.totalAlighted, revenue: t.revenue,
      })),
      customTrainTypes: this.customTrainTypes,
      rndProjects: this.rndProjects,
    };
  }

  _planFromSaved(saved, fallbackAnchors) {
    if (saved?.plan?.samples?.length) {
      const samples = saved.plan.samples.map((s) => ({ ...s }));
      const stops = (saved.stops || []).map((s) => ({ ...s, station: this.getStation(s.stationId) })).filter((s) => s.station);
      return {
        samples,
        anchors: stops.map((s) => ({ x: s.station.x, z: s.station.z, stationId: s.stationId })),
        length: saved.plan.length,
        closed: Boolean(saved.plan.closed),
        bridgeLength: saved.plan.bridgeLength || 0,
        mountainLength: saved.plan.mountainLength || 0,
        speedFactor: saved.plan.speedFactor || 0.9,
        servedStations: stops.map((s) => ({ stationId: s.stationId, dist: s.dist, x: s.station.x, z: s.station.z, offset: 0 })),
        cost: saved.cost || 0,
        railwayIds: saved.railwayIds || [],
      };
    }
    return planTrack(fallbackAnchors, this.stations, { closed: Boolean(saved?.closed) });
  }

  load(data) {
    if (!data || (data.v !== 2 && data.v !== 3)) return false;
    this.money = data.money;
    this.infiniteFunds = Boolean(data.infiniteFunds);
    this.instantRnd = Boolean(data.instantRnd);
    this.researchPanelUnlocked = Boolean(data.researchPanelUnlocked);
    this.totalMinutes = data.totalMinutes;
    this.nextId = data.nextId || 1;
    this.stats = { ...this.stats, ...data.stats };
    this.revenueToday = data.revenueToday || 0;
    this.deliveredToday = data.deliveredToday || 0;
    this.totalDemand = data.totalDemand || 0;
    this.lostDemand = data.lostDemand || 0;
    this.lastDay = data.lastDay ?? Math.floor(this.totalMinutes / 1440);
    this.unlockedMaglev = !!data.unlockedMaglev;
    this.objectives = this.objectives.map((o) => {
      const saved = data.objectives?.find((x) => x.id === o.id);
      return saved ? { ...o, done: saved.done, current: saved.current } : o;
    });
    this.stations = (data.stations || []).map((s) => {
      const type = STATION_TYPES[s.type] || STATION_TYPES.intercity;
      const marketCities = getCitiesNear(s.x, s.z, type.catchment);
      const od = (s.od && typeof s.od === 'object') ? { ...s.od } : {};
      return {
        ...s,
        ground: terrainHeight(s.x, s.z),
        od,
        waiting: Object.values(od).reduce((sum, n) => sum + Number(n || 0), 0),
        lost: s.lost || 0,
        boardings: s.boardings || 0,
        alightings: s.alightings || 0,
        invested: s.invested || 0,
        flowRate: 0,
        market: marketCities.map((c) => ({
          id: c.id,
          factor: clamp(1 - Math.hypot(c.x - s.x, c.z - s.z) / type.catchment * 0.58, 0.15, 1),
        })),
      };
    });

    this.railways = [];
    if (Array.isArray(data.railways)) {
      for (const saved of data.railways) {
        const plan = planTrack(saved.anchors, this.stations, { closed: Boolean(saved.closed) });
        if (!plan) continue;
        const stops = (plan.servedStations || []).map((s) => ({ ...s, station: this.getStation(s.stationId) })).filter((s) => s.station);
        const fromId = saved.fromStationId || stops[0]?.stationId;
        const toId = saved.toStationId || stops[stops.length - 1]?.stationId;
        if (!fromId || !toId) continue;
        this.railways.push({
          ...saved,
          plan,
          fromStationId: fromId,
          toStationId: toId,
          length: plan.length,
          cost: plan.cost,
          bridgeLength: plan.bridgeLength || 0,
          mountainLength: plan.mountainLength || 0,
          speedFactor: plan.speedFactor || 0.9,
          closed: Boolean(plan.closed),
          stops: stops.map((s) => ({ stationId: s.stationId, dist: s.dist })),
        });
      }
    }

    const legacyLayout = !Array.isArray(data.railways) || data.railways.length === 0;
    this.lines = [];
    for (const saved of data.lines || []) {
      let plan = this._planFromSaved(saved, saved.anchors);
      if (!plan) continue;
      let stops = (saved.stops?.length
        ? saved.stops.map((s) => ({ ...s, station: this.getStation(s.stationId) }))
        : (plan.servedStations || []).map((s) => ({ ...s, station: this.getStation(s.stationId) })))
        .filter((s) => s.station)
        .sort((a, b) => a.dist - b.dist);
      if (!stops.length) continue;
      if (legacyLayout && plan) {
        const railway = {
          id: this._newId('rw'),
          name: this._uniqueRailwayName(`${stops[0].station.name.replace('站', '')}—${stops[stops.length - 1].station.name.replace('站', '')}铁路`),
          plan, anchors: saved.anchors || plan.anchors,
          fromStationId: stops[0].stationId, toStationId: stops[stops.length - 1].stationId,
          length: plan.length, cost: plan.cost, bridgeLength: plan.bridgeLength || 0,
          mountainLength: plan.mountainLength || 0, speedFactor: plan.speedFactor || 0.9,
          closed: Boolean(plan.closed), stops: stops.map((s) => ({ stationId: s.stationId, dist: s.dist })),
          createdAt: this.totalMinutes,
        };
        this.railways.push(railway);
      }
      const railwayIds = saved.railwayIds?.length
        ? saved.railwayIds
        : this.railways.filter((r) => (r.plan.servedStations || []).some((rs) => stops.some((s) => s.stationId === rs.stationId))).map((r) => r.id);
      this.lines.push({
        ...saved,
        plan,
        stops,
        stationIds: saved.stationIds?.length ? saved.stationIds : stops.map((s) => s.stationId),
        railwayIds,
        closed: Boolean(plan.closed),
        speedFactor: plan.speedFactor || saved.speedFactor || 0.9,
        revenue: saved.revenue || 0,
        passengers: saved.passengers || 0,
        trains: [],
      });
    }
    this.trains = [];
    for (const saved of data.trains || []) {
      const line = this.getLine(saved.lineId);
      if (!line) continue;
      const train = {
        ...saved,
        onboard: saved.onboard || [],
        load: saved.load || 0,
        totalBoarded: saved.totalBoarded || 0,
        totalAlighted: saved.totalAlighted || 0,
        revenue: saved.revenue || 0,
      };
      line.trains.push(train);
      this.trains.push(train);
    }
    this.customTrainTypes = Array.isArray(data.customTrainTypes) ? data.customTrainTypes : [];
    this.rndProjects = Array.isArray(data.rndProjects) ? data.rndProjects : [];
    this._railGraph = null;
    this._odWeightsCache = null;
    this._invalidateRailGraph();
    this._invalidateServiceNetwork();
    this.activeEvent = null;
    this.eventTimer = 80;
    return true;
  }

}

function minDwellByLoad(load) {
  return clamp(load / 400, 0, 1.4);
}

