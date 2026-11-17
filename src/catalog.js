export const STATION_TYPES = {
  hub: {
    id: 'hub', name: '高铁枢纽', short: '枢纽', code: 'HUB',
    cost: 3600, catchment: 118, platforms: 6, capacity: 2200, maxLines: 6,
    demand: 1.5, upkeep: 38, color: '#d7563f',
    blurb: '大跨度候车厅与六站台，辐射整座城市，建设与维护成本最高。',
  },
  intercity: {
    id: 'intercity', name: '城际车站', short: '城际', code: 'CTY',
    cost: 1850, catchment: 82, platforms: 4, capacity: 1150, maxLines: 4,
    demand: 1.08, upkeep: 20, color: '#3c7f82',
    blurb: '四站台标准站房，适配城际与干线动车，性价比均衡。',
  },
  local: {
    id: 'local', name: '郊野车站', short: '郊野', code: 'LOC',
    cost: 780, catchment: 52, platforms: 2, capacity: 620, maxLines: 2,
    demand: 0.68, upkeep: 8, color: '#b79046',
    blurb: '双站台轻量站房，造价低、山地适应性强，适合支线探路。',
  },
};

export const STATION_ORDER = ['hub', 'intercity', 'local'];

export const TRAIN_TYPES = [
  {
    id: 'cr400af', name: '复兴号 CR400AF', series: 'CR400AF', family: '高速动车组',
    speed: 350, capacity: 576, price: 2850, upkeep: 54, cars: 4,
    color: '#c9463f', stripe: '#f2ece0', unlock: 0,
    visual: { shape: 'streamlined', gradient: ['#fffdf9', '#efd2ca', '#d96a5a'], accent: '#b83d35' },
    blurb: '中国标准动车组，350 km/h 运营，长编组大容量，适合高客流干线。',
  },
  {
    id: 'cr400bf', name: '复兴号 CR400BF 智能型', series: 'CR400BF-S', family: '智能动车组',
    speed: 350, capacity: 612, price: 3480, upkeep: 63, cars: 4,
    color: '#b89b57', stripe: '#f4efe4', unlock: 0,
    visual: { shape: 'streamlined', gradient: ['#fffef9', '#ede1c7', '#c8ab6a'], accent: '#9a7d40' },
    blurb: '智能运维与更低能耗，载客量最高，购置成本也更高。',
  },
  {
    id: 'crh380a', name: '和谐号 CRH380A', series: 'CRH380A', family: '高速动车组',
    speed: 310, capacity: 494, price: 1760, upkeep: 37, cars: 4,
    color: '#416d9c', stripe: '#edf1f0', unlock: 0,
    visual: { shape: 'classic', gradient: ['#fafdff', '#d5e1ea', '#6f96b6'], accent: '#315b8e' },
    blurb: '成熟可靠的干线车型，采购门槛低，适合作为初始运力。',
  },
  {
    id: 'crh6a', name: '城际动车 CRH6A', series: 'CRH6A', family: '城际动车组',
    speed: 200, capacity: 334, price: 940, upkeep: 22, cars: 3,
    color: '#d38a42', stripe: '#f3eadd', unlock: 0,
    visual: { shape: 'metro', gradient: ['#fffdf7', '#f1ddc5', '#d99a55'], accent: '#b36b27' },
    blurb: '高密度启停、快速乘降，适合短途城际走廊与低客流支线。',
  },
  {
    id: 'maglev', name: '磁浮 · 云雀 600', series: 'MAGLEV-600', family: '磁浮列车',
    speed: 430, capacity: 448, price: 4680, upkeep: 82, cars: 3,
    color: '#d9e4e2', stripe: '#d8a94c', unlock: 3000,
    visual: { shape: 'maglev', gradient: ['#ffffff', '#dcecee', '#a8cdd1'], accent: '#c39a3f' },
    blurb: '完成 3,000 人次运输后解锁。极速 430 km/h，山区与曲线路段仍能保持高均速。',
  },
  {
    id: 'cr300af', name: '复兴号 CR300AF', series: 'CR300AF', family: '高速动车组',
    speed: 250, capacity: 448, price: 1320, upkeep: 29, cars: 4,
    color: '#3c8883', stripe: '#eef3ee', unlock: 0,
    visual: { shape: 'classic', gradient: ['#fbfffd', '#d2e7e0', '#69a79e'], accent: '#2c786f' },
    blurb: '250 km/h 级别复兴号，采购与维护成本更低，适合中距离区域线路。',
  },
  {
    id: 'crh2a', name: '和谐号 CRH2A', series: 'CRH2A', family: '高速动车组',
    speed: 250, capacity: 470, price: 1180, upkeep: 26, cars: 4,
    color: '#345b8d', stripe: '#eef2f4', unlock: 0,
    visual: { shape: 'classic', gradient: ['#fbfdff', '#d4e0eb', '#6b8fb3'], accent: '#284d7e' },
    blurb: '成熟可靠的经典车型，采购门槛低，适合承担城际与干线辅助运输。',
  },
  {
    id: 'crh6f', name: '城际动车 CRH6F', series: 'CRH6F', family: '城际动车组',
    speed: 160, capacity: 410, price: 760, upkeep: 18, cars: 3,
    color: '#708449', stripe: '#f1f1e3', unlock: 0,
    visual: { shape: 'metro', gradient: ['#fcfdf5', '#e4e8c9', '#a9b572'], accent: '#5c6f38' },
    blurb: '小编组高密度城际列车，运营成本低，适合短途联络与环形线路。',
  },
  {
    id: 'cr400afz', name: '复兴号 CR400AF-Z 智能型', series: 'CR400AF-Z', family: '智能动车组',
    speed: 350, capacity: 598, price: 3380, upkeep: 60, cars: 4,
    color: '#c9473b', stripe: '#f1ece1', unlock: 1500,
    visual: { shape: 'streamlined', gradient: ['#fffdfb', '#ecd1c9', '#c95a4d'], accent: '#ae352d' },
    blurb: '累计运送 1,500 人次后解锁。智能运维、低能耗，适合高客流干线。',
  },
];

export const TRAIN_BY_ID = Object.fromEntries(TRAIN_TYPES.map((t) => [t.id, t]));
export const STATION_BY_ID = STATION_TYPES;

export const LINE_COLORS = [
  { hex: '#e05b43', name: '朱砂' },
  { hex: '#2f8b89', name: '青碧' },
  { hex: '#d4a23f', name: '山吹' },
  { hex: '#4f6fa8', name: '黛蓝' },
  { hex: '#7e9163', name: '苔绿' },
  { hex: '#a6667b', name: '绛紫' },
  { hex: '#7a746c', name: '岩灰' },
];

export const FARE_PER_KM_WAN = 0.0022;
