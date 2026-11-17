import * as THREE from 'three';
import { ADMIN_CELL, CITY_TYPES, districtNameAt, getCitiesNear, terrainHeight } from './terrain.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export class LabelManager {
  constructor(game, container, actions, getSelected) {
    this.game = game;
    this.container = container;
    this.actions = actions;
    this.getSelected = getSelected;
    this.cityNodes = new Map();
    this.stationNodes = new Map();
    this.lineNodes = new Map();
    this.districtNodes = new Map();
    this._v = new THREE.Vector3();
    this._vCam = new THREE.Vector3();
    this._frame = 0;
    this._lastCitySync = 0;
    this._lastContentSync = 0;
    this._visibleCities = [];
    this.serviceSelection = [];
    this.serviceClosed = false;
    this.container.addEventListener('click', (e) => {
      const city = e.target.closest('[data-city-id]');
      if (city) {
        e.preventDefault();
        e.stopPropagation();
        this.actions.cityActivated?.(Number(city.dataset.cityX), Number(city.dataset.cityZ));
        return;
      }
      const station = e.target.closest('[data-station-id]');
      if (station) {
        e.preventDefault();
        e.stopPropagation();
        this.actions.stationActivated?.(station.dataset.stationId);
      }
    });
  }

  resetGame(game) {
    this.game = game;
    for (const node of this.stationNodes.values()) node.el.remove();
    for (const node of this.lineNodes.values()) node.el.remove();
    for (const node of this.cityNodes.values()) node.el.remove();
    for (const node of this.districtNodes.values()) node.el.remove();
    this.stationNodes.clear();
    this.lineNodes.clear();
    this.cityNodes.clear();
    this.districtNodes.clear();
    this.syncStations();
    this.syncLines();
  }

  setTool(tool) {
    this.container.classList.toggle('mode-build', tool === 'station');
    this.container.classList.toggle('mode-track', tool === 'track');
    this.container.classList.toggle('mode-service', tool === 'service');
  }

  setServiceSelection(ids = [], closed = false) {
    this.serviceSelection = Array.isArray(ids) ? ids.slice() : [];
    this.serviceClosed = Boolean(closed);
  }

  syncStations() {
    const existing = new Set(this.game.stations.map((s) => s.id));
    for (const [id, node] of this.stationNodes) {
      if (!existing.has(id)) {
        node.el.remove();
        this.stationNodes.delete(id);
      }
    }
    for (const st of this.game.stations) {
      if (this.stationNodes.has(st.id)) continue;
      const el = document.createElement('div');
      el.className = 'world-label';
      const color = this.game.getStationType(st.type).color;
      el.innerHTML = `<div class="station-label" data-station-id="${st.id}" style="--label-color:${color}">
        <span class="station-order"></span>
        <span class="station-marker"><svg viewBox="0 0 24 24"><use href="#i-train"></use></svg></span>
        <span class="station-card"><span class="station-name">${esc(st.name)}<em>${this.game.getStationType(st.type).code}</em></span><span class="station-meta"></span></span>
      </div>`;
      this.container.appendChild(el);
      const labelEl = el.querySelector('.station-label');
      labelEl.addEventListener('pointerenter', () => this.actions.stationHover?.(st.id, true));
      labelEl.addEventListener('pointerleave', () => this.actions.stationHover?.(st.id, false));
      this.stationNodes.set(st.id, { el, meta: el.querySelector('.station-meta') });
    }
  }

  syncLines() {
    const existing = new Set(this.game.lines.map((l) => l.id));
    for (const [id, node] of this.lineNodes) {
      if (!existing.has(id)) {
        node.el.remove();
        this.lineNodes.delete(id);
      }
    }
    for (const line of this.game.lines) {
      if (this.lineNodes.has(line.id)) {
        const node = this.lineNodes.get(line.id);
        node.line = line;
        const chip = node.el.querySelector('.line-chip');
        chip.style.setProperty('--line-color', line.color);
        if (chip.textContent !== line.name) chip.textContent = line.name;
        continue;
      }
      const el = document.createElement('div');
      el.className = 'world-label';
      el.innerHTML = `<div class="line-label"><span class="line-chip" style="--line-color:${line.color}">${esc(line.name)}</span></div>`;
      this.container.appendChild(el);
      this.lineNodes.set(line.id, { el, line });
    }
  }

  _syncCities(target, radius, force = false) {
    const now = performance.now();
    if (!force && now - this._lastCitySync < 500) return;
    this._lastCitySync = now;
    const cities = getCitiesNear(target.x, target.z, radius + 90)
      .filter((c) => Math.hypot(c.x - target.x, c.z - target.z) < radius + 30)
      .slice(0, 20);
    const cityKeySet = new Set(cities.map((c) => c.id));
    for (const [id, node] of this.cityNodes) {
      if (!cityKeySet.has(id)) {
        node.el.remove();
        this.cityNodes.delete(id);
      }
    }
    const stationPositions = this.game.stations.map((s) => ({ x: s.x, z: s.z }));
    for (const city of cities) {
      if (stationPositions.some((s) => Math.hypot(s.x - city.x, s.z - city.z) < 7)) {
        if (this.cityNodes.has(city.id)) {
          this.cityNodes.get(city.id).el.remove();
          this.cityNodes.delete(city.id);
        }
        continue;
      }
      let node = this.cityNodes.get(city.id);
      if (!node) {
        const el = document.createElement('div');
        el.className = 'world-label';
        const type = CITY_TYPES[city.type] || CITY_TYPES.business;
        el.innerHTML = `<div class="city-marker tier-${city.tier}" data-city-id="${esc(city.id)}" data-city-x="${city.x}" data-city-z="${city.z}"><span class="city-dot"></span><span class="city-name">${esc(city.name)}</span><span class="city-meta">${esc(city.pop)} · ${esc(type.short)}</span></div>`;
        this.container.appendChild(el);
        node = { el, city };
        this.cityNodes.set(city.id, node);
      }
      node.city = city;
    }
    this._visibleCities = cities;
  }

  _syncDistricts(target, radius) {
    const cells = new Set();
    const minX = Math.floor((target.x - radius) / ADMIN_CELL);
    const maxX = Math.floor((target.x + radius) / ADMIN_CELL);
    const minZ = Math.floor((target.z - radius) / ADMIN_CELL);
    const maxZ = Math.floor((target.z + radius) / ADMIN_CELL);
    let count = 0;
    for (let cx = minX; cx <= maxX && count < 10; cx++) {
      for (let cz = minZ; cz <= maxZ && count < 10; cz++) {
        const id = `d:${cx}:${cz}`;
        cells.add(id);
        count++;
        if (this.districtNodes.has(id)) continue;
        const el = document.createElement('div');
        el.className = 'world-label';
        const wx = (cx + 0.5) * ADMIN_CELL + 7;
        const wz = (cz + 0.5) * ADMIN_CELL + 7;
        el.innerHTML = `<div class="district-label">${esc(districtNameAt(cx, cz))} · ${String(cx).padStart(2, '0')}${String(cz).padStart(2, '0')}</div>`;
        this.container.appendChild(el);
        this.districtNodes.set(id, { el, x: wx, z: wz });
      }
    }
    for (const [id, node] of this.districtNodes) {
      if (!cells.has(id)) {
        node.el.remove();
        this.districtNodes.delete(id);
      }
    }
  }

  _project(worldX, worldY, worldZ, camera, width, height) {
    this._v.set(worldX, worldY, worldZ);
    this._vCam.copy(this._v).applyMatrix4(camera.matrixWorldInverse);
    if (this._vCam.z > -0.15) return null;
    this._v.project(camera);
    if (this._v.z < -1 || this._v.z > 1) return null;
    const x = (this._v.x * 0.5 + 0.5) * width;
    const y = (-this._v.y * 0.5 + 0.5) * height;
    if (x < -70 || x > width + 70 || y < -50 || y > height + 50) return null;
    return { x, y };
  }

  update(camera, width, height, target, radius, viewMode) {
    this._frame++;
    if (this._frame % 2 !== 0) return;
    this._syncCities(target, radius);
    this.syncStations();
    this.syncLines();
    const now = performance.now();
    const updateContent = now - this._lastContentSync > 420;
    if (updateContent) this._lastContentSync = now;
    const selected = this.getSelected?.() || {};
    const scale = viewMode === '2d' ? 1 : 1;

    for (const [id, node] of this.stationNodes) {
      const st = this.game.getStation(id);
      if (!st) continue;
      if (updateContent) {
        const lines = this.game.getStationLineCount(id);
        const type = this.game.getStationType(st.type);
        node.meta.innerHTML = `<b>${Math.floor(st.waiting).toLocaleString('zh-CN')}</b> 候车 <i></i> ${lines}/${type.maxLines} 线`;
        node.el.classList.toggle('capacity-full', lines >= type.maxLines);
        const codeEl = node.el.querySelector('.station-name em');
        if (codeEl && codeEl.textContent !== type.code) codeEl.textContent = type.code;
        node.el.querySelector('.station-label')?.style.setProperty('--label-color', type.color);
      }
      const p = this._project(st.x, st.ground + 7.3, st.z, camera, width, height);
      if (!p) { node.el.style.display = 'none'; continue; }
      node.el.style.display = '';
      node.el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`;
      node.el.style.zIndex = String(3 + Math.round(10000 - this._vCam.z * 100));
      const label = node.el.querySelector('.station-label');
      label.classList.toggle('selected', selected.type === 'station' && selected.id === id);
      const order = this.serviceSelection.indexOf(id);
      const picked = order >= 0;
      label.classList.toggle('service-picked', picked);
      label.classList.toggle('service-first', picked && order === 0);
      label.classList.toggle('service-last', picked && order === this.serviceSelection.length - 1);
      const orderEl = label.querySelector('.station-order');
      if (orderEl) {
        orderEl.textContent = picked ? String(order + 1) : '';
      }
      node.el.style.opacity = viewMode === '2d' ? '1' : (Math.hypot(st.x - target.x, st.z - target.z) > radius ? '0.35' : '1');
    }

    for (const [id, node] of this.cityNodes) {
      const city = node.city;
      const p = this._project(city.x, terrainHeight(city.x, city.z) + 1.8, city.z, camera, width, height);
      if (!p) { node.el.style.display = 'none'; continue; }
      node.el.style.display = '';
      node.el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`;
      const dist = Math.hypot(city.x - target.x, city.z - target.z);
      node.el.style.opacity = viewMode === '2d' ? '1' : String(Math.max(0.36, 1 - dist / (radius + 70)));
    }

    for (const [id, node] of this.lineNodes) {
      const line = this.game.getLine(id);
      if (!line?.plan?.samples?.length) continue;
      const sample = line.plan.samples[Math.floor(line.plan.samples.length * 0.5)];
      const p = this._project(sample.x, sample.y + 5.2 * scale, sample.z, camera, width, height);
      if (!p) { node.el.style.display = 'none'; continue; }
      node.el.style.display = '';
      node.el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${(p.y - (viewMode === '2d' ? 11 : 0)).toFixed(1)}px, 0)`;
      node.el.style.opacity = viewMode === '2d' ? '0.92' : '0.64';
    }


}
}
