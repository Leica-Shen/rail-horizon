import { STATION_TYPES, STATION_ORDER } from './catalog.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function moneyParts(v) {
  const abs = Math.abs(v);
  if (abs >= 10000) return { num: (v / 10000).toFixed(2), unit: '亿', raw: `${(v / 10000).toFixed(2)} 亿` };
  return { num: Math.round(v).toLocaleString('zh-CN'), unit: '万', raw: `${Math.round(v).toLocaleString('zh-CN')} 万` };
}

function money(v) {
  const p = moneyParts(v);
  return `${p.num}${p.unit}`;
}

function int(v) {
  return Math.floor(v || 0).toLocaleString('zh-CN');
}

function pct(v, digits = 0) {
  return `${(v || 0).toFixed(digits)}%`;
}

function plural(n, one, many = one) {
  return `${n} ${many}`;
}

function lineEndpoints(line) {
  const stops = line.stops || [];
  if (!stops.length) return '未连接车站';
  if (line.closed) return `环线 · ${stops.length} 站`;
  const first = stops[0].station?.name?.replace('站', '') || '起点';
  const last = stops[stops.length - 1].station?.name?.replace('站', '') || '终点';
  return `${first} → ${last}`;
}

function trainCardSvg(type, lineColor) {
  const visual = type.visual || { shape: 'classic', gradient: ['#fbfaf6', '#e7e3d9', '#d5d0c4'], accent: type.color };
  const cars = Math.min(4, type.cars);
  const carHtml = Array.from({ length: cars }, (_, i) => (
    `<span class="mini-car${i === 0 ? ' head' : ''}${i === cars - 1 ? ' tail' : ''}"></span>`
  )).join('');
  return `<div class="mini-train shape-${visual.shape}" style="--mini-a:${visual.gradient[0]};--mini-b:${visual.gradient[1]};--mini-c:${visual.gradient[2]};--mini-accent:${visual.accent || type.color}">${carHtml}</div>`;
}

export class UI {
  constructor(game, handlers) {
    this.game = game;
    this.handlers = handlers;
    this.selection = { type: 'network', id: null };
    this.tool = 'select';
    this.stationType = 'hub';
    this.speed = 1;
    this.viewMode = '2d';
    this.inspectorOpen = true;
    this.stationTypeListeners = new Set();
    this._modalOpen = false;
    this._confirmCallback = null;
    this._lastInspectRender = 0;
    this._lastNetworkLive = 0;
    this._welcomeShown = false;
    this.pendingService = null;
    this._collapsedSections = new Set();
    this.init();
  }

  init() {
    this.inspector = $('#inspector');
    this.toolButtons = $$('.tool[data-tool]');
    this.buildBar = $('#build-bar');
    this.buildTitle = $('#build-title');
    this.buildKicker = $('#build-kicker');
    this.buildMetrics = $('#build-metrics');
    this.buildSubmit = $('#build-submit');
    this.buildReset = $('#build-reset');
    this.toastStack = $('#toast-stack');
    this.modalRoot = $('#modal-root');
    this.eventBanner = $('#event-banner');
    this.eventTitle = $('#event-title');
    this.eventRemain = $('#event-remain');
    this.speedButtons = $$('[data-speed]');
    this.mapHint = $('#map-hint');

    for (const btn of this.toolButtons) {
      btn.addEventListener('click', () => this.handlers.setTool(btn.dataset.tool));
    }
    for (const btn of $$('[data-map-action]')) {
      btn.addEventListener('click', () => {
        const action = btn.dataset.mapAction;
        if (action === 'zoom-in') this.handlers.zoomMap?.(1.25);
        else if (action === 'zoom-out') this.handlers.zoomMap?.(0.8);
        else if (action === 'reset') this.handlers.resetMap?.();
      });
    }
    for (const btn of this.speedButtons) {
      btn.addEventListener('click', () => {
        const val = Number(btn.dataset.speed);
        this.handlers.setSpeed(val);
      });
    }
    for (const el of $$('[data-action]')) {
      el.addEventListener('click', () => {
        const action = el.dataset.action;
        if (action === 'help') this.showHelp();
        else if (action === 'save') this.handlers.saveGame?.();
        else if (action === 'new-save') this.handlers.openSaveMenu?.('new');
        else if (action === 'language') this.handlers.toggleLanguage?.();
        else if (action === 'research') this.handlers.openResearch?.();
        else if (action === 'gift') this.showGiftModal();
        else if (action === 'home-view') this.handlers.homeView?.();
        else if (action === 'layers') this.handlers.toggleLayers?.();
      });
    }
    $('#build-cancel').addEventListener('click', () => this.handlers.cancelBuild?.());
    this.buildReset?.addEventListener('click', () => this.handlers.resetBuild?.());
    this.buildSubmit?.addEventListener('click', () => {
      if (this.tool === 'service') this.handlers.finishServiceLine?.();
      else this.handlers.finishTrack?.();
    });
    this.eventBanner.addEventListener('click', () => this.handlers.openNetwork?.());
    this.clockChip = $('#clock-chip');
    this.clockChip?.addEventListener('click', () => this.handlers.openNetwork?.());

    this.inspector.addEventListener('click', (e) => this.onInspectorClick(e));
    this.modalRoot.addEventListener('click', (e) => this.onModalClick(e));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (this._modalOpen) {
          const type = this.modalRoot.querySelector('.modal-backdrop')?.dataset.modalType;
          if (type !== 'welcome-modal') this.closeModal();
        } else if (this.selection.type === 'build-station' || this.selection.type === 'build-track') {
          this.handlers.cancelBuild?.();
        }
      }
    });
    this.updateTopbar();
    this.setTool('select');
  }

  onInspectorClick(e) {
    const el = e.target.closest('[data-ui]');
    if (!el) return;
    const action = el.dataset.ui;
    const id = el.dataset.id;
    switch (action) {
      case 'close-inspector':
        this.closeInspector();
        break;
      case 'select-station':
        this.handlers.selectStation?.(id, true);
        break;
      case 'select-line':
        this.handlers.selectLine?.(id, true);
        break;
      case 'select-railway':
        this.handlers.selectRailway?.(id, true);
        break;
      case 'new-service':
        this.handlers.startServiceLine?.();
        break;
      case 'new-railway':
        this.handlers.setTool?.('track');
        break;
      case 'rename-line':
        this.showRenameModal('line', id, this.game.getLine(id)?.name || '');
        break;
      case 'edit-line':
        this.handlers.editLine?.(id);
        break;
      case 'toggle-section': {
        const section = el.closest('.panel-section');
        const key = el.dataset.sectionKey;
        if (!section || !key) break;
        const collapsed = section.classList.toggle('collapsed');
        el.classList.toggle('collapsed', collapsed);
        if (collapsed) this._collapsedSections.add(key);
        else this._collapsedSections.delete(key);
        break;
      }
      case 'rename-railway':
        this.showRenameModal('railway', id, this.game.getRailway(id)?.name || '');
        break;
      case 'edit-railway':
        this.handlers.editRailway?.(id);
        break;
      case 'remove-railway':
        this.confirm('拆除铁路', '只有未被运营线路使用的铁路可以拆除。确定拆除该段铁路吗？', () => this.handlers.removeRailway?.(id));
        break;
      case 'open-rnd':
        this.showRndModal();
        break;
      case 'open-research':
        this.handlers.openResearch?.();
        break;
      case 'focus-line':
        this.handlers.selectLine?.(id, true);
        this.handlers.focusLine?.(id);
        break;
      case 'back-network':
        this.selection = { type: 'network', id: null };
        this.openInspector();
        this.renderInspector();
        break;
      case 'set-station-type':
        this.selectStationType(id);
        break;
      case 'upgrade-station':
        this.handlers.upgradeStation?.(id);
        break;
      case 'finish-track':
        this.handlers.finishTrack?.();
        break;
      case 'remove-station':
        this.confirm('拆除车站', '车站拆除后会回收 35% 的历史建设投入。接入该站的线路必须先拆除。确定拆除吗？', () => this.handlers.removeStation?.(id));
        break;
      case 'open-train-shop':
        this.openTrainShop(id || this.selection.id);
        break;
      case 'remove-line':
        this.confirm('拆除线路', '线路与沿线列车会被一并移除，已投入建设资金不会返还。确定拆除该线路吗？', () => this.handlers.removeLine?.(id));
        break;
      case 'remove-train':
        this.confirm('转售列车', '将以 45% 的购置价回收该列车。确定转售吗？', () => this.handlers.removeTrain?.(id));
        break;
      case 'new-line':
        this.handlers.setTool?.('track');
        break;
      case 'open-fleet':
        this.handlers.setTool?.('fleet');
        break;
      case 'focus-station':
        this.handlers.focusStation?.(id);
        break;
      default:
        break;
    }
  }

  onModalClick(e) {
    const close = e.target.closest('[data-modal-action="close"], [data-modal-close]');
    if (close) {
      this.closeModal();
      return;
    }
    if (e.target.classList.contains('modal-backdrop')) {
      const type = e.target.dataset.modalType;
      if (type !== 'welcome-modal') this.closeModal();
      return;
    }
    const actionEl = e.target.closest('[data-modal-action]');
    if (!actionEl) return;
    const action = actionEl.dataset.modalAction;
    if (action === 'start') {
      this.closeModal();
      this.handlers.startGame?.();
    } else if (action === 'resume') {
      this.closeModal();
      this.handlers.loadSave?.();
    } else if (action === 'help') {
      this.showHelp();
    } else if (action === 'gift') {
      this.showGiftModal();
    } else if (action === 'reset' || action === 'new-save') {
      this.handlers.openSaveMenu?.('new');
    } else if (action === 'saves') {
      this.handlers.openSaveMenu?.('load');
    } else if (action === 'load-save-slot') {
      const slot = Number(actionEl.dataset.slot);
      if (this.handlers.loadSave?.(slot)) this.closeModal();
    } else if (action === 'new-save-slot') {
      const slot = Number(actionEl.dataset.slot);
      if (actionEl.dataset.exists === '1') {
        this.confirm('覆盖存档', `存档 ${slot} 将被清空并重新开始。该操作无法撤销。`, () => {
          this.handlers.newSave?.(slot);
          this.closeModal();
        });
      } else {
        this.handlers.newSave?.(slot);
        this.closeModal();
      }
    } else if (action === 'delete-save-slot') {
      const slot = Number(actionEl.dataset.slot);
      this.confirm('删除存档', `确定删除存档 ${slot} 吗？删除后当前游戏仍会保留在内存中，下一次自动保存会重新创建当前槽位。`, () => {
        this.handlers.deleteSave?.(slot);
        this.handlers.openSaveMenu?.('load');
      });
    } else if (action === 'refresh-save-slots') {
      this.handlers.openSaveMenu?.('load');
    } else if (action === 'refresh-research') {
      this.showResearchPanel();
    } else if (action === 'delete-custom-train') {
      const id = actionEl.dataset.id;
      this.confirm('删除自研车型', '删除后该车型会从采购列表移除；如仍有在役列车，会一并转售并按 45% 回收。', () => {
        const result = this.handlers.deleteCustomTrain?.(id);
        if (result?.ok) this.showResearchPanel();
      });
    } else if (action === 'open-rnd') {
      this.showRndModal();
    } else if (action === 'create-ordered-service-line') {
      const pending = this.pendingService;
      const input = this.modalRoot.querySelector('#service-name');
      const error = this.modalRoot.querySelector('#service-error');
      if (!pending) {
        if (error) error.textContent = '选站状态已失效，请重新选站';
        return;
      }
      const result = this.handlers.createOrderedServiceLine?.(pending.stationIds, input?.value || '', pending.closed);
      if (result?.ok) {
        this.pendingService = null;
        this.closeModal();
      } else if (error) error.textContent = result?.reason || '线路创建失败';
    } else if (action === 'update-ordered-service-line') {
      const pending = this.pendingService;
      const input = this.modalRoot.querySelector('#service-name');
      const error = this.modalRoot.querySelector('#service-error');
      if (!pending?.editLineId) {
        if (error) error.textContent = '编辑状态已失效，请重新进入编辑';
        return;
      }
      const result = this.handlers.updateOrderedServiceLine?.(pending.editLineId, pending.stationIds, input?.value || '', pending.closed);
      if (result?.ok) {
        this.pendingService = null;
        this.closeModal();
      } else if (error) error.textContent = result?.reason || '线路调整失败';
    } else if (action === 'rename-confirm') {
      const input = this.modalRoot.querySelector('#rename-input');
      const kind = actionEl.dataset.kind;
      const id = actionEl.dataset.id;
      const error = this.modalRoot.querySelector('#rename-error');
      const result = kind === 'line' ? this.handlers.renameLine?.(id, input?.value || '') : this.handlers.renameRailway?.(id, input?.value || '');
      if (result?.ok) this.closeModal();
      else if (error) error.textContent = result?.reason || '重命名失败';
    } else if (action === 'start-rnd') {
      const name = this.modalRoot.querySelector('#rnd-name');
      const speed = this.modalRoot.querySelector('#rnd-speed');
      const capacity = this.modalRoot.querySelector('#rnd-capacity');
      const cars = this.modalRoot.querySelector('#rnd-cars');
      const shape = this.modalRoot.querySelector('#rnd-shape');
      const color = this.modalRoot.querySelector('#rnd-color');
      const error = this.modalRoot.querySelector('#rnd-error');
      const result = this.handlers.startRnd?.({ name: name?.value || '', speed: speed?.value, capacity: capacity?.value, cars: cars?.value, shape: shape?.value, color: color?.value });
      if (result?.ok) this.closeModal();
      else if (error) error.textContent = result?.reason || '无法启动研发';
    } else if (action === 'choose-line') {
      this.shopLineId = actionEl.dataset.id;
      this.renderTrainShopModal();
    } else if (action === 'redeem-gift') {
      const input = this.modalRoot.querySelector('#gift-code-input');
      const resultEl = this.modalRoot.querySelector('.gift-result');
      const code = input?.value?.trim?.() || '';
      if (!code) {
        if (resultEl) resultEl.textContent = '请输入礼品码';
        return;
      }
      const result = this.handlers.redeemGift?.(code);
      if (result?.ok) {
        this.showGiftModal(result.message || '兑换成功', true);
      } else if (resultEl) {
        resultEl.textContent = result?.reason || '礼品码无效';
        resultEl.classList.remove('ok');
        input?.focus?.();
      }
    } else if (action === 'buy-train') {
      const typeId = actionEl.dataset.id;
      const result = this.handlers.buyTrain?.(this.shopLineId, typeId);
      if (result?.ok) this.renderTrainShopModal();
    } else if (action === 'confirm-ok') {
      const cb = this._confirmCallback;
      this._confirmCallback = null;
      this.closeModal();
      cb?.();
    } else if (action === 'confirm-cancel') {
      this._confirmCallback = null;
      this.closeModal();
    }
  }

  setTool(tool) {
    this.tool = tool;
    document.body.classList.toggle('service-mode', tool === 'service');
    for (const btn of this.toolButtons) btn.classList.toggle('active', btn.dataset.tool === tool || (tool === 'service' && btn.dataset.tool === 'lines'));
    if (tool === 'station') {
      this.selection = { type: 'build-station', id: null };
      this.openInspector();
      this.renderInspector();
    } else if (tool === 'track') {
      this.selection = { type: 'build-track', id: null };
      this.openInspector();
      this.renderInspector();
    } else if (tool === 'lines') {
      this.selection = { type: 'network', id: null };
      this.openInspector();
      this.renderInspector();
    } else if (tool === 'fleet') {
      this.selection = { type: 'fleet', id: null };
      this.openInspector();
      this.renderInspector();
    } else if (tool === 'select') {
      if (this.selection.type === 'build-station' || this.selection.type === 'build-track' || this.selection.type === 'fleet') {
        this.selection = { type: 'network', id: null };
      }
      this.openInspector();
      this.renderInspector();
    }
    this.mapHint.textContent = tool === 'service'
      ? '按顺序点击车站建立运营线路 · 完成时点击“完成线路”'
      : '拖拽平移 · 滚轮缩放 · 双击放大 · 点击车站查看';
  }

  setLanguageLabel(lang) {
    const btn = this.toolButtons?.length ? document.querySelector('[data-action="language"]') : null;
    if (!btn) return;
    btn.textContent = lang === 'en' ? '中文' : 'EN';
    btn.title = lang === 'en' ? 'Switch to Chinese' : 'Switch to English';
    btn.setAttribute('aria-label', btn.title);
  }

  selectStationType(typeId) {
    this.stationType = typeId;
    for (const card of $$('[data-station-type]', this.inspector)) {
      card.classList.toggle('active', card.dataset.stationType === typeId);
    }
    for (const fn of this.stationTypeListeners) fn(typeId);
    this.updateBuildBarForStationType();
  }

  onStationTypeChange(fn) {
    this.stationTypeListeners.add(fn);
  }

  openInspector() {
    this.inspectorOpen = true;
    this.inspector.classList.remove('closed');
  }

  closeInspector() {
    this.inspectorOpen = false;
    this.inspector.classList.add('closed');
  }

  selectStation(id) {
    this.selection = { type: 'station', id };
    this.tool = 'select';
    for (const btn of this.toolButtons) btn.classList.toggle('active', btn.dataset.tool === 'select');
    this.openInspector();
    this.renderInspector();
  }

  selectLine(id) {
    this.selection = { type: 'line', id };
    this.tool = 'select';
    for (const btn of this.toolButtons) btn.classList.toggle('active', btn.dataset.tool === 'select');
    this.openInspector();
    this.renderInspector();
  }

  selectRailway(id) {
    this.selection = { type: 'railway', id };
    this.tool = 'select';
    for (const btn of this.toolButtons) btn.classList.toggle('active', btn.dataset.tool === 'select');
    this.openInspector();
    this.renderInspector();
  }

  showNetwork() {
    this.selection = { type: 'network', id: null };
    this.openInspector();
    this.renderInspector();
  }

  setSpeed(speed) {
    this.speed = speed;
    for (const btn of this.speedButtons) {
      const val = Number(btn.dataset.speed);
      btn.classList.toggle('active', val === speed);
      if (val === 0) {
        btn.innerHTML = `<svg class="ic"><use href="#${speed === 0 ? 'i-play' : 'i-pause'}"></use></svg>`;
      }
    }
  }

  setViewMode(mode) {
    this.viewMode = mode;
    const label = this.viewToggle?.querySelector('span');
    this.mapHint.textContent = '拖拽平移 · 滚轮缩放 · 双击放大 · 点击车站查看';
  }

  showBuildBar(kicker, title, metrics = []) {
    this.buildBar.hidden = false;
    if (this.buildSubmit) this.buildSubmit.hidden = true;
    this.buildKicker.textContent = kicker;
    this.buildTitle.textContent = title;
    this.buildMetrics.innerHTML = metrics.map((m) => `
      <div class="build-metric ${m.accent ? 'accent' : ''}"><span>${esc(m.label)}</span><strong>${m.value}</strong></div>
    `).join('');
  }

  hideBuildBar() {
    this.buildBar.hidden = true;
    if (this.buildSubmit) this.buildSubmit.hidden = true;
    if (this.buildReset) this.buildReset.hidden = true;
  }

  setBuildSubmit(label, enabled, visible = true) {
    if (!this.buildSubmit) return;
    this.buildSubmit.hidden = !visible;
    this.buildSubmit.textContent = label;
    this.buildSubmit.disabled = !enabled;
    const panelFinish = this.inspector?.querySelector('[data-ui="finish-track"]');
    if (panelFinish) {
      panelFinish.textContent = label;
      panelFinish.disabled = !enabled;
    }
  }

  setBuildReset(visible, label = '重选') {
    if (!this.buildReset) return;
    this.buildReset.hidden = !visible;
    this.buildReset.textContent = label;
  }

  updateBuildBarForStationType() {
    if (this.tool !== 'station') return;
    const type = STATION_TYPES[this.stationType];
    this.showBuildBar('STATION', `新建${type.name}`, [
      { label: '类型', value: type.short },
      { label: '站台 · 容量', value: `${type.platforms}<em>台</em> / ${type.capacity}<em>人</em>` },
      { label: '基础造价', value: `${type.cost.toLocaleString('zh-CN')}<em>万</em>`, accent: true },
    ]);
  }

  setStationGhost(info) {
    if (!this.buildBar || this.buildBar.hidden) return;
    const costEl = this.buildMetrics.querySelector('.build-metric.accent strong');
    if (!costEl || !info) return;
    if (info.ok) {
      costEl.innerHTML = `${Math.round(info.cost).toLocaleString('zh-CN')}<em>万</em>`;
    } else {
      costEl.innerHTML = `<span style="font-family:var(--font-sans);font-size:9px;color:#f0a58e">${esc(info.reason || '不可建设')}</span>`;
    }
  }

  updateTrackDraft(info) {
    if (this.tool !== 'track') return;
    const steps = this.inspector.querySelectorAll('.step-item');
    const anchors = info?.anchors || 0;
    const closed = Boolean(info?.closed);
    const canFinish = Boolean(info?.canFinish);
    if (steps.length >= 3) {
      steps[0].classList.toggle('done', anchors > 0);
      steps[0].classList.toggle('active', anchors === 0);
      steps[1].classList.toggle('done', anchors > 1 || closed);
      steps[1].classList.toggle('active', anchors > 0 && !closed);
      steps[2].classList.toggle('active', closed || canFinish);
      steps[2].classList.toggle('done', canFinish);
    }
    const editing = Boolean(info?.editing);
    let stageTitle = editing ? '编辑铁路 · 调整控制点' : '选择起点车站';
    if (editing && anchors >= 1) {
      stageTitle = canFinish ? '可保存改线' : '编辑铁路 · 调整控制点';
    } else if (anchors >= 1) {
      if (closed) stageTitle = canFinish ? '闭环铁路已形成 · 可完成' : '闭环铁路规划中';
      else stageTitle = canFinish ? '可完成铁路段' : '加入控制点或铁路终点';
    }
    this.showBuildBar('RAILWAY', stageTitle, [
      { label: '铁路长度', value: `${info?.length ? info.length.toFixed(0) : '0'}<em>km</em>` },
      { label: '经过车站', value: `${info?.served || 0}<em>座</em>` },
      { label: '预估造价', value: info?.cost ? `${Math.round(info.cost).toLocaleString('zh-CN')}<em>万</em>` : '—', accent: true },
    ]);
    const actionLabel = editing ? '保存改线' : (closed ? '完成闭环铁路' : '完成铁路段');
    this.setBuildSubmit(actionLabel, canFinish, anchors > 0);
    this.setBuildReset(anchors > 0, '重选');

    const routeSummary = this.inspector.querySelector('.js-track-summary');
    if (!routeSummary) return;
    if (!info || anchors <= 0) {
      routeSummary.innerHTML = `<div class="empty-block"><strong>等待铁路起点</strong><p>先点击一座车站作为铁路起点，再点击地形控制点，最后点击另一座车站完成铁路段。</p></div>`;
      return;
    }
    if (!info.length || info.length < 0.5) {
      routeSummary.innerHTML = `<div class="info-strip"><svg class="ic"><use href="#i-target"></use></svg>起点已选定。移动指针或悬停另一座车站，查看铁路走向与造价预估。</div>`;
      return;
    }
    const canPay = editing || this.game.infiniteFunds || (info.cost || 0) <= this.game.money;
    const issue = info.issue
      ? `<div class="info-strip warn"><svg class="ic"><use href="#i-info"></use></svg>${esc(info.issue)}</div>`
      : (!canPay ? '<div class="info-strip warn"><svg class="ic"><use href="#i-info"></use></svg>资金不足，这条线路暂时无法开工。</div>' : '');
    routeSummary.innerHTML = `
      <div class="route-summary">
        <div class="metric"><span>规划长度</span><strong>${(info.length || 0).toFixed(0)}<small>km</small></strong></div>
        <div class="metric"><span>经过车站</span><strong>${info.served || 0}<small>座</small></strong></div>
        <div class="metric"><span>桥梁里程</span><strong>${(info.bridge || 0).toFixed(0)}<small>km</small></strong></div>
        <div class="metric"><span>山地里程</span><strong>${(info.mountain || 0).toFixed(0)}<small>km</small></strong></div>
      </div>
      <div class="cost-highlight"><span>工程预估造价</span><strong>${Math.round(info.cost || 0).toLocaleString('zh-CN')}<small>万</small></strong></div>
      ${issue}
      ${closed ? '<div class="info-strip"><svg class="ic"><use href="#i-route"></use></svg>闭环铁路已形成，之后可组合成环线运营线路。</div>' : ''}
      <div class="info-strip"><svg class="ic"><use href="#i-info"></use></svg>${canFinish ? (editing ? '改线已可保存。点击“保存改线”应用新的铁路走向。' : '铁路段已可建设。点击“完成铁路段”投入施工。') : (editing ? '继续调整控制点或首末站；使用“重选”可从头规划。' : '继续点击地形增加控制点；再次点击起点站可生成闭环铁路。铁路建成后，到“线路”里组合运营线路。')}</div>
    `;
  }

  updateServiceDraft(info = {}) {
    if (this.tool !== 'service') return;
    const ids = info.stationIds || [];
    const route = info.route;
    const closed = Boolean(info.closed);
    const editLine = info.editLineId ? this.game.getLine(info.editLineId) : null;
    let stageTitle = editLine ? `编辑线路 · ${editLine.name}` : '按顺序点击车站';
    if (ids.length === 0) stageTitle = editLine ? `编辑线路 · ${editLine.name} · 重新选站` : '按顺序点击车站';
    else if (ids.length === 1) stageTitle = '选择下一座车站';
    else if (ids.length >= 2 && closed && route?.ok) stageTitle = '闭环线路已形成';
    else if (ids.length >= 2) stageTitle = '继续选站或完成线路';
    this.showBuildBar('SERVICE', stageTitle, [
      { label: '已选车站', value: `${ids.length}<em>站</em>` },
      { label: '线路里程', value: route?.ok ? `${route.length.toFixed(0)}<em>km</em>` : '0<em>km</em>' },
      { label: '开行准备费', value: route?.ok ? `${Math.round(route.cost).toLocaleString('zh-CN')}<em>万</em>` : '—', accent: true },
    ]);
    this.setBuildSubmit(editLine ? '保存线路' : (closed ? '完成环线' : '完成线路'), Boolean(route?.ok && ids.length >= 2), ids.length > 0);
    this.setBuildReset(ids.length > 0, '重选');
  }

  refresh(force = false) {
    this.updateTopbar();
    this.updateLive();
    if (force) this.renderInspector();
    else if (!this._modalOpen && performance.now() - this._lastInspectRender > 2000 &&
      ['network', 'line', 'station', 'fleet', 'railway'].includes(this.selection.type)) {
      // Refresh the open panel's KPIs, OD queues, train loads and R&D progress.
      this.renderInspector();
    }
  }

  updateTopbar() {
    const g = this.game;
    const mp = moneyParts(g.money);
    const moneyEl = $('#stat-money');
    if (moneyEl) {
      moneyEl.innerHTML = g.infiniteFunds ? '∞<small>无限</small>' : `${esc(mp.num)}<small>${mp.unit}</small>`;
      moneyEl.classList.toggle('infinite-money', g.infiniteFunds);
    }
    const cashflow = $('#stat-cashflow');
    if (cashflow) {
      const rev = Math.round(g.revenueToday);
      cashflow.innerHTML = g.infiniteFunds ? '<span>礼品码 · 资金不受限制</span>' : `<span>今日营收</span> +${int(rev)}<span> 万</span>`;
      cashflow.classList.toggle('negative', !g.infiniteFunds && rev < 0);
    }
    $('#stat-delivered').innerHTML = `${int(g.stats.delivered)}<small>人次</small>`;
    $('#stat-network').innerHTML = `${Math.round(g.stats.trackKm)}<small>km</small>`;
    $('#stat-lines').textContent = g.lines.length;
    $('#stat-trains').textContent = g.trains.length;
    $('#stat-waiting').innerHTML = `${int(g.stations.reduce((s, st) => s + st.waiting, 0))}<small>人</small>`;
    $('#stat-today').textContent = int(g.deliveredToday);
    const researchButton = $('#research-button');
    if (researchButton) researchButton.hidden = !g.researchPanelUnlocked;
    const eventPenalty = g.activeEvent?.kind === 'weather' ? 2.8 : 0;
    $('#stat-punctuality').textContent = `${(98.8 - eventPenalty).toFixed(1)}%`;
    $('#clock-time').textContent = g.getClockString();
    $('#clock-day').innerHTML = `<span>第 ${g.getDay() + 1} 天</span> · <span>${g.getWeekdayName()}</span>`;
    $('#clock-period').textContent = g.getPeriodName();
    this.speed = g.paused ? 0 : this.handlers.getSpeed?.() ?? this.speed;
    this.setSpeed(this.speed);

    if (g.activeEvent) {
      this.eventBanner.hidden = false;
      this.eventTitle.textContent = g.activeEvent.title;
      const remain = g.getEventRemaining();
      this.eventRemain.textContent = `${String(Math.floor(remain / 60)).padStart(2, '0')}:${String(Math.floor(remain % 60)).padStart(2, '0')}`;
      this.toastStack.classList.add('has-event');
    } else {
      this.eventBanner.hidden = true;
      this.toastStack.classList.remove('has-event');
    }
  }

  updateLive() {
    if (!this.inspector) return;
    const g = this.game;
    const set = (key, html) => {
      for (const el of $$(`[data-live="${key}"]`, this.inspector)) el.innerHTML = html;
    };
    if (this.selection.type === 'station') {
      const st = g.getStation(this.selection.id);
      if (!st) return;
      set('station-demand', int(st.flowRate));
      set('station-waiting', int(st.waiting));
      set('station-lost', int(st.lost));
      set('station-cumulative', int(st.boardings + st.alightings));
      const type = g.getStationType(st.type);
      set('station-load-factor', pct(Math.min(100, st.waiting / type.capacity * 100), 0));
      const bar = this.inspector.querySelector('[data-live-bar="station-load"]');
      if (bar) bar.style.width = `${Math.min(100, st.waiting / type.capacity * 100)}%`;
      const upgrade = this.inspector.querySelector('[data-upgrade-btn]');
      if (upgrade) {
        const cost = g.getUpgradeCost(st);
        upgrade.disabled = cost != null && !g.infiniteFunds && cost > g.money;
      }
    } else if (this.selection.type === 'line') {
      const line = g.getLine(this.selection.id);
      if (!line) return;
      set('line-revenue', money(line.revenue));
      set('line-passengers', int(line.passengers));
      set('line-waiting', int(g.getLineWaiting(line)));
      set('line-train-count', String(line.trains.length));
      for (const t of line.trains) {
        const type = this.game.getTrainType(t.typeId);
        const loadPct = Math.min(100, (t.load / type.capacity) * 100);
        const fill = this.inspector.querySelector(`[data-train-bar="${t.id}"]`);
        if (fill) fill.style.width = `${loadPct}%`;
        const loadText = this.inspector.querySelector(`[data-train-load="${t.id}"]`);
        if (loadText) loadText.textContent = `${Math.floor(t.load)} / ${type.capacity}`;
      }
    } else if (this.selection.type === 'network') {
      set('network-waiting', int(g.stations.reduce((s, st) => s + st.waiting, 0)));
      set('network-revenue-today', `${int(g.revenueToday)}`);
      set('network-upkeep', `${int(g.getNetworkSummary().dailyUpkeep)}`);
      set('network-lines', String(g.lines.length));
      set('network-stations', String(g.stations.length));
      set('network-objectives-done', `${g.objectives.filter((o) => o.done).length}/${g.objectives.length}`);
      for (const obj of g.objectives) {
        const row = this.inspector.querySelector(`[data-objective-row="${obj.id}"]`);
        if (row) {
          row.classList.toggle('done', obj.done);
          const bar = row.querySelector('.objective-progress i');
          if (bar) bar.style.width = `${Math.min(100, (obj.current / obj.target) * 100)}%`;
          const progress = row.querySelector('[data-objective-progress]');
          if (progress) progress.textContent = `${obj.done ? obj.target : Math.floor(obj.current)} / ${obj.target}`;
        }
      }
      for (const row of $$('[data-line-live-id]', this.inspector)) {
        const line = g.getLine(row.dataset.lineLiveId);
        if (!line) continue;
        const rev = row.querySelector('[data-line-row-rev]');
        if (rev) rev.textContent = `${Math.round(line.revenue)}`;
      }
    }
    if (this.selection.type === 'fleet') {
      for (const t of g.trains) {
        const type = this.game.getTrainType(t.typeId);
        const fill = this.inspector.querySelector(`[data-fleet-train-bar="${t.id}"]`);
        if (fill) fill.style.width = `${Math.min(100, (t.load / type.capacity) * 100)}%`;
        const waitingEl = this.inspector.querySelector(`[data-fleet-line-waiting="${t.lineId}"]`);
        if (waitingEl) {
          const line = g.getLine(t.lineId);
          if (line) waitingEl.textContent = `${int(g.getLineWaiting(line))} 人候车`;
        }
      }
    }
    this.updateRndLive();
  }

  updateRndLive() {
    const project = this.game.getActiveRndProject();
    if (!project) return;
    const p = this.game.getRndProgress(project);
    for (const bar of $$('[data-rnd-bar] i')) bar.style.width = `${Math.round(p * 100)}%`;
    for (const el of $$('[data-rnd-remain]')) {
      const hours = Math.max(0, Math.ceil((project.end - this.game.totalMinutes) / 6) / 10);
      el.textContent = `剩余 ${hours} 小时`;
    }
  }

  renderInspector() {
    if (!this.inspectorOpen) return;
    const scrollEl = this.inspector.querySelector('.panel-scroll');
    const prevScroll = scrollEl?.scrollTop || 0;
    const previousKey = this._renderKey;
    const nextKey = `${this.selection.type}:${this.selection.id || ''}`;
    const preserveScroll = previousKey === nextKey;
    let html = '';
    if (this.selection.type === 'station') html = this.renderStationPanel();
    else if (this.selection.type === 'line') html = this.renderLinePanel();
    else if (this.selection.type === 'railway') html = this.renderRailwayPanel();
    else if (this.selection.type === 'fleet') html = this.renderFleetPanel();
    else if (this.selection.type === 'build-station') html = this.renderBuildStationPanel();
    else if (this.selection.type === 'build-track') html = this.renderBuildTrackPanel();
    else html = this.renderNetworkPanel();
    this.inspector.innerHTML = html;
    this.enhanceCollapsibleSections();
    this.inspectorOpen = true;
    this.inspector.classList.remove('closed');
    const scroll = this.inspector.querySelector('.panel-scroll');
    if (scroll) scroll.scrollTop = preserveScroll ? prevScroll : 0;
    this._renderKey = nextKey;
    this._lastInspectRender = performance.now();
    this.updateLive();
  }

  enhanceCollapsibleSections() {
    const base = `${this.selection.type}:${this.selection.id || ''}`;
    const sections = $$('.panel-section', this.inspector);
    sections.forEach((section, index) => {
      const head = section.querySelector(':scope > .section-head');
      if (!head) return;
      const title = head.querySelector('h3')?.textContent?.trim() || `section-${index}`;
      const key = `${base}:${index}:${title}`;
      let btn = head.querySelector('.section-collapse');
      if (!btn) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'section-collapse';
        btn.dataset.ui = 'toggle-section';
        btn.dataset.sectionKey = key;
        btn.title = '折叠 / 展开';
        btn.innerHTML = '<svg class="ic"><use href="#i-chevron"></use></svg>';
        head.appendChild(btn);
      } else {
        btn.dataset.sectionKey = key;
      }
      section.classList.toggle('collapsed', this._collapsedSections.has(key));
      btn.classList.toggle('collapsed', section.classList.contains('collapsed'));
    });
  }

  panelHead(eyebrow, title, accent = '') {
    return `
      <div class="panel-head">
        <div><span class="eyebrow">${esc(eyebrow)}</span><h2 class="panel-title">${esc(title)}${accent ? `<span class="title-accent">${esc(accent)}</span>` : ''}</h2></div>
        <button class="panel-close" data-ui="close-inspector" aria-label="收起面板"><svg class="ic"><use href="#i-close"></use></svg></button>
      </div>`;
  }

  renderNetworkPanel() {
    const g = this.game;
    const summary = g.getNetworkSummary();
    const done = g.objectives.filter((o) => o.done).length;
    const objectives = g.objectives.map((o) => `
      <div class="objective-row ${o.done ? 'done' : ''}" data-objective-row="${o.id}">
        <span class="objective-mark">${o.done ? '✓' : ''}</span>
        <div class="objective-copy">
          <strong>${esc(o.title)}</strong>
          <span><span>${esc(o.detail)}</span> · <b data-objective-progress>${o.done ? o.target : Math.floor(o.current)} / ${o.target}</b></span>
          <div class="objective-progress"><i style="width:${Math.min(100, o.current / o.target * 100)}%"></i></div>
        </div>
        <span class="objective-reward ${o.done ? 'done' : ''}">+${o.reward}</span>
      </div>`).join('');
    const lines = g.lines.length ? g.lines.map((l) => `
      <button class="line-row" data-ui="select-line" data-id="${l.id}" data-line-live-id="${l.id}">
        <span class="line-swatch" style="background:${l.color}"></span>
        <span class="line-main"><strong>${esc(l.name)}</strong><span>${esc(lineEndpoints(l))} · ${Math.round(l.length)} km</span></span>
        <span class="line-row-meta"><b data-line-row-rev>${Math.round(l.revenue)}</b><span>累计营收 / 万</span></span>
        <svg class="ic row-chevron"><use href="#i-chevron"></use></svg>
      </button>`).join('') : `<div class="empty-block"><strong>还没有运营线路</strong><p>${g.railways.length ? '铁路已就绪，组合两座车站开行第一条服务线路。' : '先铺设铁路，再组合成运营线路。'}</p><button class="btn btn-primary" data-ui="new-service" ${g.railways.length ? '' : 'disabled'}>新建运营线路 <svg class="ic"><use href="#i-arrow"></use></svg></button></div>`;
    const railways = g.railways.length ? g.railways.map((r) => {
      const usage = g.getRailwayUsage(r.id).length;
      const from = g.getStation(r.fromStationId);
      const to = g.getStation(r.toStationId);
      return `<button class="line-row railway-row" data-ui="select-railway" data-id="${r.id}">
        <span class="line-swatch" style="background:#65716b"></span>
        <span class="line-main"><strong>${esc(r.name)}</strong><span>${esc(from?.name?.replace('站','') || '—')} — ${esc(to?.name?.replace('站','') || '—')} · ${Math.round(r.length)} km</span></span>
        <span class="line-row-meta"><b>${usage}</b><span>服务线路</span></span>
        <svg class="ic row-chevron"><use href="#i-chevron"></use></svg>
      </button>`;
    }).join('') : `<div class="empty-block"><strong>还没有铁路设施</strong><p>先铺一段车站间的铁路，之后可被多条运营线路复用。</p><button class="btn btn-primary" data-ui="new-railway"><svg class="ic"><use href="#i-plus"></use></svg>铺设铁路</button></div>`;
    const activeRnd = g.getActiveRndProject();
    const rndLine = activeRnd
      ? `<div class="rnd-inline"><span class="rnd-pulse"></span><div><strong>自主研发 · ${esc(activeRnd.name)}</strong><span>${Math.round(activeRnd.duration / 60)} 小时项目 · <span data-rnd-remain>剩余 ${Math.max(0, Math.ceil((activeRnd.end - g.totalMinutes) / 6) / 10)} 小时</span></span><div class="load-bar" data-rnd-bar><i style="width:${Math.round(g.getRndProgress(activeRnd) * 100)}%"></i></div></div><button class="section-link" data-ui="open-rnd">进度</button></div>`
      : '';
    const stationChips = g.stations.slice(0, 7).map((s) => {
      const type = g.getStationType(s.type);
      return `<button class="line-tag" data-ui="select-station" data-id="${s.id}"><i style="background:${type.color}"></i>${esc(s.name)}</button>`;
    }).join('');
    return `
      ${this.panelHead('NETWORK CONTROL', '运营总览')}
      <div class="panel-scroll">
        <div class="kpi-strip">
          <div><span>铁路里程</span><strong>${Math.round(summary.railwayKm)}<small>km</small></strong></div>
          <div><span>累计客流</span><strong>${int(g.stats.delivered)}<small>人次</small></strong></div>
          <div><span>在役车组</span><strong>${summary.totalTrains}<small>列</small></strong></div>
          <div><span>站台总数</span><strong>${g.stations.reduce((sum, st) => sum + g.getStationType(st.type).platforms, 0)}<small>台</small></strong></div>
        </div>
        <div class="hero-card">
          <span class="hero-kicker">TODAY ON THE NETWORK</span>
          <div class="hero-value"><span data-live="network-revenue-today">${int(g.revenueToday)}</span><small>万 · 今日营收</small></div>
          <div class="hero-caption"><span>${esc(g.getPeriodName())}</span> · <span>${g.getWeekdayName()}</span> · <span>${g.activeEvent ? esc(g.activeEvent.title) : '网络运行平稳'}</span></div>
          <div class="hero-grid">
            <div class="hero-mini"><span>日均维护支出</span><strong>${int(summary.dailyUpkeep)}<small> 万</small></strong></div>
            <div class="hero-mini"><span>站内候车</span><strong><span data-live="network-waiting">${int(summary.totalWaiting)}</span><small> 人</small></strong></div>
          </div>
        </div>
        ${rndLine}
        ${g.researchPanelUnlocked ? '<div class="panel-section"><button class="btn btn-ghost btn-full" data-ui="open-research"><svg class="ic"><use href="#i-lab"></use></svg>科研面板 · 线路 / 铁路 / 自研数据</button></div>' : ''}
        <div class="panel-section">
          <div class="section-head"><h3>本阶段目标</h3><span class="section-meta"><span data-live="network-objectives-done">${done}/${g.objectives.length}</span> 完成</span></div>
          <div class="objective-list">${objectives}</div>
        </div>
        <div class="panel-section">
          <div class="section-head"><h3>运营线路</h3><div class="section-actions"><button class="section-link" data-ui="new-service" ${g.railways.length ? '' : 'disabled'}>新建线路 <svg class="ic"><use href="#i-plus"></use></svg></button></div></div>
          <div class="line-list">${lines}</div>
        </div>
        <div class="panel-section">
          <div class="section-head"><h3>铁路设施</h3><button class="section-link" data-ui="new-railway">铺设铁路 <svg class="ic"><use href="#i-plus"></use></svg></button></div>
          <div class="line-list">${railways}</div>
          <div class="info-strip"><svg class="ic"><use href="#i-info"></use></svg>铁路是物理资产，可被多条运营线路复用。线路只在车站停靠，并受站台接入容量限制。</div>
        </div>
        <div class="panel-section">
          <div class="section-head"><h3>车站</h3><span class="section-meta"><span data-live="network-stations">${g.stations.length}</span> 座</span></div>
          <div class="tag-list">${stationChips}</div>
          ${g.stations.length > 7 ? `<div class="info-strip"><svg class="ic"><use href="#i-info"></use></svg>还有 ${g.stations.length - 7} 座车站；拖动地图可查看完整网络。</div>` : ''}
        </div>
        <div class="panel-section">
          <button class="btn btn-ghost btn-full" data-ui="open-rnd"><svg class="ic"><use href="#i-train"></use></svg>自主研发车组 · 指数研发投入</button>
        </div>
      </div>`;
  }


  renderStationPanel() {
    const g = this.game;
    const st = g.getStation(this.selection.id);
    if (!st) return this.renderNetworkPanel();
    const type = g.getStationType(st.type);
    const lines = g.lines.filter((l) => l.stops.some((s) => s.stationId === st.id));
    const rails = g.railways.filter((r) => (r.plan.servedStations || []).some((s) => s.stationId === st.id));
    const demand = Math.round(st.flowRate);
    const odTop = Object.entries(st.od || {})
      .map(([destId, count]) => ({ dest: g.getStation(destId), count: Number(count) }))
      .filter((x) => x.dest && x.count > 0)
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
    const loadPct = Math.min(100, st.waiting / type.capacity * 100);
    const next = g.getUpgradeTarget(st);
    const nextType = next ? STATION_TYPES[next] : null;
    const upgradeCost = g.getUpgradeCost(st);
    const market = st.market?.map((m) => {
      const city = g.stations.find((x) => x.cityId === m.id);
      return city;
    }).filter(Boolean);
    return `
      ${this.panelHead('STATION PROFILE', '车站详情')}
      <div class="panel-scroll">
        <div class="detail-banner">
          <div class="detail-badge" style="background:${type.color}"><svg class="ic"><use href="#i-station"></use></svg></div>
          <div class="detail-headcopy"><h3>${esc(st.name)}</h3><p>${esc(st.cityName)} · ${type.name} · ${type.platforms} 站台</p></div>
          <span class="detail-tag ${loadPct > 85 ? 'warn' : 'good'}">${loadPct > 85 ? '客流拥挤' : '运行正常'}</span>
        </div>
        ${st.lost > 0 ? `<div class="info-strip warn"><svg class="ic"><use href="#i-users"></use></svg>本站已溢出 ${int(st.lost)} 人次需求，增配列车或升级车站可以提升吞吐能力。</div>` : ''}
        <div class="kpi-strip">
          <div><span>站台规模</span><strong>${type.platforms}<small>台</small></strong></div>
          <div><span>服务线路</span><strong>${lines.length}<small>/ ${type.maxLines} 条</small></strong></div>
          <div><span>接入铁路</span><strong>${rails.length}<small>段</small></strong></div>
          <div><span>候车人数</span><strong>${int(st.waiting)}<small>人</small></strong></div>
        </div>
        <div class="metric-grid" style="margin-bottom:12px">
          <div class="metric teal"><span>当前客流</span><strong><span data-live="station-demand">${int(demand)}</span><small>人 / 时</small></strong><div class="metric-note">${esc(g.getPeriodName())}实时强度</div></div>
          <div class="metric ${loadPct > 85 ? 'warn' : ''}"><span>候车人数</span><strong><span data-live="station-waiting">${int(st.waiting)}</span><small>人</small></strong><div class="metric-note">候车容量 ${type.capacity}</div></div>
          <div class="metric"><span>累计乘降</span><strong><span data-live="station-cumulative">${int(st.boardings + st.alightings)}</span><small>人次</small></strong><div class="metric-note">自开站以来</div></div>
          <div class="metric"><span>服务线路</span><strong>${lines.length}<small>/ ${type.maxLines} 条</small></strong><div class="metric-note">${lines.map((l) => esc(l.name)).join(' · ') || '尚未接入线路'}</div></div>
        </div>
        <div class="panel-section">
          <div class="section-head"><h3>站内负载</h3><span class="section-meta"><span data-live="station-load-factor">${pct(loadPct)}</span></span></div>
          <div class="load-bar" style="height:5px"><i data-live-bar="station-load" style="width:${loadPct}%;background:${loadPct > 85 ? 'var(--accent)' : 'var(--teal)'}"></i></div>
          <div class="detail-list" style="margin-top:8px">
            <div class="detail-line-row"><span>溢出需求</span><strong><span data-live="station-lost">${int(st.lost)}</span> 人次</strong></div>
            <div class="detail-line-row"><span>站台数</span><strong>${type.platforms} <span>台</span></strong></div>
            <div class="detail-line-row"><span>线路接入</span><strong>${lines.length} / ${type.maxLines} <span>条</span></strong></div>
            <div class="detail-line-row"><span>辐射半径</span><strong>${type.catchment} <span>km</span></strong></div>
          </div>
        </div>
        <div class="panel-section">
          <div class="section-head"><h3>候车去向</h3><span class="section-meta">OD 需求</span></div>
          ${odTop.length ? `<div class="tag-list">${odTop.map((x) => `<span class="line-tag"><i style="background:var(--teal)"></i>去往 ${esc(x.dest.name.replace('站', ''))} · ${int(x.count)} 人</span>`).join('')}</div>` : `<div class="empty-block"><strong>暂无可用去向</strong><p>开行停靠本站的运营线路后，OD 候车需求才会生成。</p></div>`}
        </div>
        <div class="panel-section">
          <div class="section-head"><h3>接入线路</h3><span class="section-meta">${lines.length} 条</span></div>
          ${lines.length ? `<div class="line-list">${lines.map((l) => `
            <button class="line-row" data-ui="select-line" data-id="${l.id}">
              <span class="line-swatch" style="background:${l.color}"></span>
              <span class="line-main"><strong>${esc(l.name)}</strong><span>${esc(lineEndpoints(l))}</span></span>
              <span class="line-row-meta"><b>${l.trains.length}</b><span>列车</span></span>
              <svg class="ic row-chevron"><use href="#i-chevron"></use></svg>
            </button>`).join('')}</div>` : `<div class="empty-block"><strong>暂未接入线路</strong><p>铁路已就绪后，组合一条停靠本站的运营线路。</p><button class="btn btn-primary" data-ui="${rails.length ? 'new-service' : 'new-railway'}">${rails.length ? '开行运营线路' : '先从本站铺设铁路'}</button></div>`}
        </div>
        <div class="panel-section">
          <div class="section-head"><h3>接入铁路</h3><span class="section-meta">${rails.length} 段</span></div>
          ${rails.length ? `<div class="line-list">${rails.map((r) => `<button class="line-row railway-row" data-ui="select-railway" data-id="${r.id}"><span class="line-swatch" style="background:#65716b"></span><span class="line-main"><strong>${esc(r.name)}</strong><span>${Math.round(r.length)} km · ${g.getRailwayUsage(r.id).length} 条服务线路</span></span><svg class="ic row-chevron"><use href="#i-chevron"></use></svg></button>`).join('')}</div>` : `<div class="empty-block"><strong>暂无铁路接入</strong><p>先从本站铺设一段铁路，或连接已有铁路。</p><button class="btn btn-primary" data-ui="new-railway">铺设铁路</button></div>`}
        </div>
        ${nextType ? `<div class="panel-section">
          <div class="section-head"><h3>车站扩建</h3><span class="section-meta">${esc(nextType.name)}</span></div>
          <div class="info-strip"><svg class="ic"><use href="#i-upgrade"></use></svg>扩建后辐射 ${nextType.catchment} km，候车容量提升至 ${nextType.capacity} 人。</div>
          <button class="btn btn-ghost btn-full" data-ui="upgrade-station" data-id="${st.id}" data-upgrade-btn ${!g.infiniteFunds && upgradeCost > g.money ? 'disabled' : ''}>
            <svg class="ic"><use href="#i-upgrade"></use></svg>扩建为${esc(nextType.name)} · ${upgradeCost.toLocaleString('zh-CN')} 万
          </button>
        </div>` : `<div class="info-strip"><svg class="ic"><use href="#i-info"></use></svg>这是全线网最高等级的车站，已拥有最大的客流吸纳能力。</div>`}
        <div class="panel-section">
          <div class="section-head"><h3>站址管理</h3><span class="section-meta">${lines.length || rails.length ? '仍有接入' : '可拆除'}</span></div>
          <button class="btn btn-danger btn-full" data-ui="remove-station" data-id="${st.id}" ${lines.length || rails.length ? 'disabled' : ''}>
            <svg class="ic"><use href="#i-trash"></use></svg>${lines.length ? '拆除前请先拆除运营线路' : rails.length ? '拆除前请先拆除接入铁路' : `拆除车站 · 回收 ${g.getStationRefund(st).toLocaleString('zh-CN')} 万`}
          </button>
        </div>
      </div>`;
  }

  renderLinePanel() {
    const g = this.game;
    const line = g.getLine(this.selection.id);
    if (!line) return this.renderNetworkPanel();
    const waiting = g.getLineWaiting(line);
    const trains = line.trains;
    const stops = line.stops || [];
    const first = stops[0]?.station?.name || '—';
    const last = stops[stops.length - 1]?.station?.name || '—';
    const loadTotal = trains.reduce((s, t) => s + t.load, 0);
    const capTotal = trains.reduce((s, t) => s + (g.getTrainType(t.typeId)?.capacity || 0), 0);
    const occupancy = capTotal ? loadTotal / capTotal * 100 : 0;
    const railwayNames = g.getLineRailwayNames(line);
    const trainHtml = trains.length ? trains.map((t) => {
      const type = g.getTrainType(t.typeId);
      const fill = type ? Math.min(100, t.load / type.capacity * 100) : 0;
      return `<div class="train-row">
        <span class="train-dot" style="background:${line.color}"></span>
        <div class="train-row-main"><strong>${esc(type?.name || '未知列车')}${type?.custom ? '<em class="custom-badge">自研</em>' : ''}</strong><span>${line.closed ? '环行' : (t.dir > 0 ? '上行' : '下行')} · 载客 <b data-train-load="${t.id}">${Math.floor(t.load)} / ${type?.capacity || 0}</b></span>
          <span class="load-bar"><i data-train-bar="${t.id}" style="width:${fill}%"></i></span>
        </div>
        <button class="icon-button-sm" data-ui="remove-train" data-id="${t.id}" title="转售列车"><svg class="ic"><use href="#i-trash"></use></svg></button>
      </div>`;
    }).join('') : `<div class="train-empty">还没有配置列车 · 采购第一列动车组开始运营</div>`;
    return `
      ${this.panelHead('SERVICE CORRIDOR', '线路详情')}
      <div class="panel-scroll">
        <div class="detail-banner" style="background:linear-gradient(135deg, ${line.color}14, rgba(235,229,216,.7))">
          <div class="detail-badge" style="background:${line.color}"><svg class="ic"><use href="#i-rail"></use></svg></div>
          <div class="detail-headcopy"><h3>${esc(line.name)}</h3><div class="terminal-route">${line.closed ? `<span>环线运行</span><span class="route-line"></span><svg class="ic"><use href="#i-route"></use></svg><span>${stops.length} 站</span>` : `<span>${esc(first.replace('站', ''))}</span><span class="route-line"></span><svg class="ic"><use href="#i-arrow"></use></svg><span>${esc(last.replace('站', ''))}</span>`}</div></div>
          <span class="detail-tag ${trains.length ? 'good' : 'warn'}">${line.closed ? '环线 · ' : ''}${trains.length ? '运营中' : '待配车'}</span>
        </div>
        <div class="kpi-strip">
          <div><span>线路里程</span><strong>${Math.round(line.length)}<small>km</small></strong></div>
          <div><span>累计客流</span><strong><span data-live="line-passengers">${int(line.passengers)}</span><small>人次</small></strong></div>
          <div><span>车组规模</span><strong><span data-live="line-train-count">${trains.length}</span><small>列</small></strong></div>
          <div><span>停靠站</span><strong>${stops.length}<small>站</small></strong></div>
        </div>
        <div class="metric-grid" style="margin-bottom:12px">
          <div class="metric teal"><span>累计营收</span><strong><span data-live="line-revenue">${money(line.revenue)}</span></strong><div class="metric-note">票款收入</div></div>
          <div class="metric"><span>沿线候车</span><strong><span data-live="line-waiting">${int(waiting)}</span><small>人</small></strong><div class="metric-note">可乘坐本线的 OD 需求</div></div>
          <div class="metric"><span>平均满载率</span><strong>${occupancy.toFixed(0)}<small>%</small></strong><div class="metric-note">${trains.length} 列车 · 在线</div></div>
          <div class="metric"><span>每小时班次</span><strong>${g.getLineServiceFrequency(line).toFixed(1)}<small>班</small></strong><div class="metric-note">按当前车组估算</div></div>
        </div>
        <div class="panel-section">
          <div class="section-head"><h3>线路条件</h3><div class="section-actions"><button class="section-link" data-ui="edit-line" data-id="${line.id}">编辑线路</button><button class="section-link" data-ui="rename-line" data-id="${line.id}">重命名</button></div></div>
          <div class="detail-list">
            <div class="detail-line-row"><span>运营里程</span><strong>${line.length.toFixed(1)} <span>km</span></strong></div>
            <div class="detail-line-row"><span>设计均速系数</span><strong>${(line.speedFactor * 100).toFixed(0)}<span>%</span></strong></div>
            <div class="detail-line-row"><span>桥梁 / 山地</span><strong>${(line.bridgeLength || 0).toFixed(1)} <span>km</span> / ${(line.mountainLength || 0).toFixed(1)} <span>km</span></strong></div>
            <div class="detail-line-row"><span>开行准备费</span><strong>${Math.round(line.cost || 0).toLocaleString('zh-CN')} <span>万</span></strong></div>
            <div class="detail-line-row"><span>铁路构成</span><strong>${railwayNames.length} <span>段</span></strong></div>
          </div>
        </div>
        <div class="panel-section">
          <div class="section-head"><h3>使用铁路</h3><span class="section-meta">${railwayNames.length} 段</span></div>
          <div class="line-list">${(line.railwayIds || []).map((id) => { const r = g.getRailway(id); if (!r) return ''; return `<button class="line-row railway-row" data-ui="select-railway" data-id="${r.id}"><span class="line-swatch" style="background:#65716b"></span><span class="line-main"><strong>${esc(r.name)}</strong><span>${Math.round(r.length)} km · ${r.plan.servedStations.length} 站</span></span><svg class="ic row-chevron"><use href="#i-chevron"></use></svg></button>`; }).join('')}</div>
        </div>
        <div class="panel-section">
          <div class="section-head"><h3>运营列车</h3><span class="section-meta">${trains.length} 列</span></div>
          <div class="train-list">${trainHtml}</div>
          <div class="btn-row">
            <button class="btn btn-primary" data-ui="open-train-shop" data-id="${line.id}"><svg class="ic"><use href="#i-plus"></use></svg>增配列车</button>
            <button class="btn btn-ghost" data-ui="remove-line" data-id="${line.id}"><svg class="ic"><use href="#i-trash"></use></svg>拆除线路</button>
          </div>
        </div>
        <div class="panel-section">
          <div class="section-head"><h3>停靠站序</h3><span class="section-meta">${stops.length} 站</span></div>
          <div class="tag-list">${stops.map((s, i) => `<button class="line-tag" data-ui="select-station" data-id="${s.stationId}"><i style="background:${line.color}"></i>${i + 1}. ${esc(s.station?.name?.replace('站', '') || '车站')}</button>`).join('')}</div>
        </div>
        <div class="info-strip"><svg class="ic"><use href="#i-info"></use></svg>${line.closed ? '环线列车将沿闭合线路持续循环运行。增加列车可提高班次密度，但每列车都会产生每日维护费用。' : '列车在终点站折返。增加列车可提高发车密度，但每列车都会产生每日维护费用。'}</div>
      </div>`;
  }


  renderRailwayPanel() {
    const g = this.game;
    const railway = g.getRailway(this.selection.id);
    if (!railway) return this.renderNetworkPanel();
    const services = g.getRailwayUsage(railway.id);
    const stops = (railway.plan.servedStations || []).slice().sort((a, b) => a.dist - b.dist);
    const from = g.getStation(railway.fromStationId);
    const to = g.getStation(railway.toStationId);
    const fromName = from?.name?.replace('站', '') || '—';
    const toName = to?.name?.replace('站', '') || '—';
    return `
      ${this.panelHead('RAILWAY ASSET', '铁路详情')}
      <div class="panel-scroll">
        <div class="detail-banner">
          <div class="detail-badge" style="background:#65716b"><svg class="ic"><use href="#i-rail"></use></svg></div>
          <div class="detail-headcopy"><h3>${esc(railway.name)}</h3><div class="terminal-route"><span>${esc(fromName)}</span><span class="route-line"></span><svg class="ic"><use href="#i-arrow"></use></svg><span>${esc(toName)}</span></div></div>
          <span class="detail-tag ${services.length ? 'good' : 'warn'}">${services.length} 条服务</span>
        </div>
        <div class="metric-grid" style="margin-bottom:12px">
          <div class="metric teal"><span>铁路里程</span><strong>${railway.length.toFixed(1)}<small>km</small></strong><div class="metric-note">物理基础设施</div></div>
          <div class="metric"><span>经过车站</span><strong>${stops.length}<small>座</small></strong><div class="metric-note">可作为线路换乘点</div></div>
          <div class="metric"><span>服务线路</span><strong>${services.length}<small>条</small></strong><div class="metric-note">可被多条线路复用</div></div>
          <div class="metric"><span>桥梁 / 山地</span><strong>${(railway.bridgeLength || 0).toFixed(1)}<small>/ ${(railway.mountainLength || 0).toFixed(1)} km</small></strong><div class="metric-note">工程条件</div></div>
        </div>
        <div class="panel-section">
          <div class="section-head"><h3>线路资产</h3><div class="section-actions"><button class="section-link" data-ui="edit-railway" data-id="${railway.id}">改线</button><button class="section-link" data-ui="rename-railway" data-id="${railway.id}">重命名</button></div></div>
          <div class="detail-list">
            <div class="detail-line-row"><span>起点</span><strong>${esc(from?.name || '—')}</strong></div>
            <div class="detail-line-row"><span>终点</span><strong>${esc(to?.name || '—')}</strong></div>
            <div class="detail-line-row"><span>建设投入</span><strong>${Math.round(railway.cost || 0).toLocaleString('zh-CN')} <span>万</span></strong></div>
            <div class="detail-line-row"><span>设计均速系数</span><strong>${Math.round((railway.speedFactor || 0.9) * 100)}%</strong></div>
            <div class="detail-line-row"><span>铁路编号</span><strong>${esc(railway.id)}</strong></div>
          </div>
        </div>
        <div class="panel-section">
          <div class="section-head"><h3>经过站点</h3><span class="section-meta">${stops.length} 站</span></div>
          <div class="tag-list">${stops.map((s, i) => { const st = g.getStation(s.stationId); return `<button class="line-tag" data-ui="select-station" data-id="${s.stationId}"><i style="background:#7a857f"></i>${i + 1}. ${esc(st?.name?.replace('站', '') || '车站')}</button>`; }).join('')}</div>
        </div>
        <div class="panel-section">
          <div class="section-head"><h3>复用此铁路的线路</h3><span class="section-meta">${services.length} 条</span></div>
          ${services.length ? `<div class="line-list">${services.map((l) => `<button class="line-row" data-ui="select-line" data-id="${l.id}"><span class="line-swatch" style="background:${l.color}"></span><span class="line-main"><strong>${esc(l.name)}</strong><span>${Math.round(l.length)} km · ${l.stops.length} 站</span></span><span class="line-row-meta"><b>${l.trains.length}</b><span>列车</span></span><svg class="ic row-chevron"><use href="#i-chevron"></use></svg></button>`).join('')}</div>` : `<div class="empty-block"><strong>尚未被服务线路使用</strong><p>先建设另一段铁路，再组合成一条跨区运营线路。</p><button class="btn btn-primary" data-ui="new-service">新建运营线路</button></div>`}
        </div>
        <div class="panel-section">
          <div class="section-head"><h3>铁路维护</h3><span class="section-meta">不可逆</span></div>
          <button class="btn btn-danger btn-full" data-ui="remove-railway" data-id="${railway.id}" ${services.length ? 'disabled' : ''}><svg class="ic"><use href="#i-trash"></use></svg>${services.length ? '仍有运营线路使用，不能拆除' : `拆除铁路 · 回收 ${Math.round((railway.cost || 0) * 0.35).toLocaleString('zh-CN')} 万`}</button>
        </div>
      </div>`;
  }

  renderFleetPanel() {
    const g = this.game;
    const totalCap = g.trains.reduce((s, t) => s + (g.getTrainType(t.typeId)?.capacity || 0), 0);
    const load = g.trains.reduce((s, t) => s + t.load, 0);
    const activeRnd = g.getActiveRndProject();
    const rndBlock = activeRnd ? `<div class="rnd-card">
      <div class="rnd-card-head"><span class="eyebrow">RESEARCH & DEVELOPMENT</span><strong>${esc(activeRnd.name)}</strong></div>
      <div class="rnd-card-meta"><span>${activeRnd.speed} km/h · ${activeRnd.capacity} 座 · ${activeRnd.cars} 节</span><span data-rnd-remain>剩余 ${Math.max(0, Math.ceil((activeRnd.end - g.totalMinutes) / 6) / 10)} 小时</span></div>
      <div class="load-bar" data-rnd-bar><i style="width:${Math.round(g.getRndProgress(activeRnd) * 100)}%"></i></div>
      <div class="rnd-card-foot"><span>研发投入 ${activeRnd.budget.toLocaleString('zh-CN')} 万</span><span>${Math.round(g.getRndProgress(activeRnd) * 100)}%</span></div>
    </div>` : `<div class="rnd-card muted"><div class="rnd-card-head"><span class="eyebrow">RESEARCH & DEVELOPMENT</span><strong>自主研发车组</strong></div><p>自定义速度、定员、编组与涂装；速度与定员无上限，预算和周期指数增长。</p><button class="btn btn-ghost btn-full" data-ui="open-rnd"><svg class="ic"><use href="#i-train"></use></svg>进入研发中心</button></div>`;
    const body = g.lines.length ? g.lines.map((line) => `
      <div class="panel-section fleet-line-block">
        <div class="section-head"><h3><span class="line-tag" style="padding:3px 6px"><i style="background:${line.color}"></i>${esc(line.name)}</span></h3><button class="section-link" data-ui="open-train-shop" data-id="${line.id}">增配 <svg class="ic"><use href="#i-plus"></use></svg></button></div>
        <div class="fleet-line-stats"><span>${Math.round(line.length)} km</span><span>${int(line.passengers)} 人次</span><span>${line.stops.length} 站</span><span>${line.trains.length} 列</span></div>
        ${line.trains.length ? `<div class="train-list">${line.trains.map((t) => {
          const type = g.getTrainType(t.typeId);
          const fill = type ? Math.min(100, t.load / type.capacity * 100) : 0;
          return `<div class="train-row"><span class="train-dot" style="background:${line.color}"></span><div class="train-row-main"><strong>${esc(type?.name || '未知列车')}${type?.custom ? '<em class="custom-badge">自研</em>' : ''}</strong><span>${line.closed ? '环行' : (t.dir > 0 ? '上行' : '下行')} · ${Math.floor(t.load)} / ${type?.capacity || 0} 人 · ${type?.speed || 0} km/h</span><span class="load-bar"><i data-fleet-train-bar="${t.id}" style="width:${fill}%"></i></span></div></div>`;
        }).join('')}</div>` : `<div class="train-empty">该线路暂无列车</div>`}
        <div class="detail-line-row" style="margin-top:5px"><span>沿线候车</span><strong data-fleet-line-waiting="${line.id}">${int(g.getLineWaiting(line))} 人候车</strong></div>
      </div>`).join('') : `<div class="empty-block"><strong>车队为空</strong><p>先开行一条运营线路，再采购你的第一列高速动车组。</p><button class="btn btn-primary" data-ui="new-service">新建运营线路</button></div>`;
    return `
      ${this.panelHead('ROLLING STOCK', '车队管理')}
      <div class="panel-scroll">
        <div class="kpi-strip">
          <div><span>在役车组</span><strong>${g.trains.length}<small>列</small></strong></div>
          <div><span>总定员</span><strong>${int(totalCap)}<small>人</small></strong></div>
          <div><span>当前载客</span><strong>${int(load)}<small>人</small></strong></div>
          <div><span>车均载客</span><strong>${g.trains.length ? Math.round(load / g.trains.length) : 0}<small>人</small></strong></div>
        </div>
        ${rndBlock}
        ${body}
        <div class="info-strip"><svg class="ic"><use href="#i-info"></use></svg>票价收益按实际乘车里程计算；列车容量、班次与 OD 候车需求共同决定满载率。自主研发车组会进入可选车型列表。</div>
      </div>`;
  }


  renderBuildStationPanel() {
    const cards = STATION_ORDER.map((id) => {
      const type = STATION_TYPES[id];
      return `<button class="type-card ${this.stationType === id ? 'active' : ''}" data-ui="set-station-type" data-station-type="${id}" data-id="${id}">
        <span class="type-icon"><svg class="ic"><use href="#i-station"></use></svg></span>
        <span class="type-copy"><strong>${type.name}</strong><p>${type.blurb}</p><span class="type-meta">${type.platforms} 站台 · 支持 ${type.maxLines} 条线路 · ${type.catchment} km 辐射</span></span>
        <span class="type-price">${type.cost.toLocaleString('zh-CN')}<small>万起</small></span>
      </button>`;
    }).join('');
    return `
      ${this.panelHead('CONSTRUCTION', '建设车站')}
      <div class="panel-scroll">
        <div class="info-strip"><svg class="ic"><use href="#i-info"></use></svg>选择车站规模，然后在地图上点击落位。规模决定站台数与可接入线路数，建成后仍可扩建。</div>
        <div class="panel-section">
          <div class="section-head"><h3>车站规模</h3><span class="section-meta">3 种规模</span></div>
          <div class="type-list">${cards}</div>
        </div>
        <div class="panel-section">
          <div class="section-head"><h3>选站建议</h3><span class="section-meta">SITING</span></div>
          <div class="detail-list">
            <div class="detail-line-row"><span>最近城市</span><strong>${esc(this.game.stations[0]?.cityName || '云川')}</strong></div>
            <div class="detail-line-row"><span>现有车站</span><strong>${this.game.stations.length} 座</strong></div>
            <div class="detail-line-row"><span>建议间距</span><strong>26 km 以上</strong></div>
          </div>
        </div>
        <div class="info-strip"><svg class="ic"><use href="#i-users"></use></svg>客流强度受城市类型、时段、周末与运营事件影响。站台满后可在车站详情中扩建为更高规模。</div>
      </div>`;
  }

  renderBuildTrackPanel() {
    return `
      ${this.panelHead('RAILWAY ENGINEERING', '铺设铁路')}
      <div class="panel-scroll">
        <div class="step-list">
          <div class="step-item active"><span class="step-number">1</span><div class="step-copy"><strong>从车站开始</strong><span>点击车站标记或站名牌，作为铁路段起点。</span></div></div>
          <div class="step-item"><span class="step-number">2</span><div class="step-copy"><strong>站间铁路</strong><span>点击地形加入任意数量控制点，最后点击另一座车站。铁路会经过沿途 9 km 内的车站。</span></div></div>
          <div class="step-item"><span class="step-number">3</span><div class="step-copy"><strong>完成铁路段</strong><span>点击“完成铁路段”施工。铁路是共享资产，之后可在“运营线路”中复用并组合跨区线路。</span></div></div>
        </div>
        <div class="js-track-summary">
          <div class="empty-block"><strong>等待铁路起点</strong><p>先点击一座车站，再在这片山河间落下控制点。</p></div>
        </div>
        <div class="info-strip"><svg class="ic"><use href="#i-mountain"></use></svg>跨河会生成桥梁，穿越山地会增加造价并降低设计速度。铁路本身不受“站台线路数”限制；站台容量约束运营线路。</div>
        <button class="btn btn-primary btn-full" data-ui="finish-track" disabled>完成铁路段</button>
        <button class="btn btn-ghost btn-full" data-ui="cancel-build" style="margin-top:7px">取消施工 <kbd>Esc</kbd></button>
      </div>`;
  }

  openTrainShop(lineId = null) {
    const lines = this.game.lines;
    if (!lines.length) {
      this.toast('请先建设一条线路，再配置列车', 'info');
      return;
    }
    this.shopLineId = lineId && this.game.getLine(lineId) ? lineId : (this.selection.type === 'line' ? this.selection.id : lines[0].id);
    this.renderTrainShopModal();
  }

  renderTrainShopModal() {
    const g = this.game;
    const line = g.getLine(this.shopLineId) || g.lines[0];
    if (!line) return;
    this.shopLineId = line.id;
    const lineChips = g.lines.map((l) => `<button class="line-select-chip ${l.id === line.id ? 'active' : ''}" data-modal-action="choose-line" data-id="${l.id}"><i style="background:${l.color}"></i>${esc(l.name)}</button>`).join('');
    const allTypes = g.getAllTrainTypes();
    const cards = allTypes.map((type) => {
      const locked = !g.isTrainUnlocked(type.id);
      const noMoney = !g.infiniteFunds && g.money < type.price;
      const disabled = locked || noMoney;
      const remain = Math.max(0, type.unlock - g.stats.delivered);
      return `
        <article class="train-shop-card ${locked ? 'locked' : ''}">
          <div class="train-visual">${trainCardSvg(type, line.color)}</div>
          <div class="shop-top"><div><strong>${esc(type.name)}${type.custom ? '<em class="custom-badge">自研</em>' : ''}</strong><span>${esc(type.family)} · ${esc(type.series)}</span></div><div class="shop-price">${type.price.toLocaleString('zh-CN')}<small>万 / 列</small></div></div>
          <p class="shop-desc">${esc(type.blurb)}</p>
          <div class="shop-specs">
            <span class="shop-spec">${type.speed}<span>km/h</span></span>
            <span class="shop-spec">${type.capacity}<span>座</span></span>
            <span class="shop-spec">${type.cars}<span>节编组</span></span>
            <span class="shop-spec">${type.upkeep}<span>万/日</span></span>
          </div>
          <div class="shop-card-foot">
            <span class="shop-unlock">${locked ? `需累计运送 ${type.unlock.toLocaleString('zh-CN')} 人次<br><strong>还差 ${int(remain)} 人次</strong>` : noMoney ? '运营资金不足' : '可立即投入运营'}</span>
            <button class="shop-purchase" data-modal-action="buy-train" data-id="${type.id}" ${disabled ? 'disabled' : ''}>${locked ? '未解锁' : '采购并投入'}</button>
          </div>
        </article>`;
    }).join('');
    const totalCap = line.trains.reduce((s, t) => s + (this.game.getTrainType(t.typeId)?.capacity || 0), 0);
    const body = `
      <div class="modal-head">
        <div><span class="eyebrow">ROLLING STOCK DEPOT</span><h3 class="modal-title">增配列车</h3><p class="modal-sub">将新车投入 ${esc(line.name)}。不同车型会在速度、定员与维护成本之间取舍。</p></div>
        <button class="modal-close" data-modal-action="close" aria-label="关闭"><svg class="ic"><use href="#i-close"></use></svg></button>
      </div>
      <div class="modal-body">
        <div class="line-select-row"><span>投放线路</span>${lineChips}</div>
        <div class="shop-summary"><span>本线当前 ${line.trains.length} 列 · 总定员 ${int(totalCap)} 人</span><strong>可用资金 ${g.infiniteFunds ? '∞' : money(g.money)}</strong></div>
        <div class="shop-section-title"><h4>可选动车组</h4><span>${allTypes.length} 款车型 · <button class="text-link" data-modal-action="open-rnd">自主研发</button></span></div>
        <div class="shop-grid">${cards}</div>
        <div class="info-strip" style="margin-top:14px"><svg class="ic"><use href="#i-info"></use></svg>开放线路列车会在两端终点站折返，闭环线路则持续循环运行。车辆日常维护在每日结算时扣除。</div>
      </div>`;
    this.showModal(`<div class="modal-card">${body}</div>`, 'shop-modal');
  }

  showWelcome(hasSave = false) {
    if (this._welcomeShown) return;
    this._welcomeShown = true;
    const html = `
      <div class="modal-card welcome-card">
        <div class="welcome-grid">
          <div class="welcome-left">
            <div>
              <div class="welcome-brandline"><div class="welcome-logo"><svg viewBox="0 0 48 48"><rect x="5" y="5" width="38" height="38" rx="12" fill="none" stroke="currentColor" stroke-width="1.2" opacity=".3"/><path d="M12 35c9 0 6-22 15-22 6 0 8 6 9 12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><circle cx="36" cy="25" r="3.2" fill="var(--accent)"/><circle cx="12" cy="35" r="2.2" fill="currentColor"/></svg></div><div><h1>轨界</h1><h2>RAILSCAPE · HIGH SPEED RAIL</h2></div></div>
              <p class="welcome-quote">从一座车站开始，<br>把山川、河谷与城市<br><em>连接成一张没有边界的路网。</em></p>
              <svg class="welcome-rail" viewBox="0 0 420 170" fill="none">
                <path d="M-20 150C80 120 105 35 225 42c92 6 108 88 220 38" stroke="rgba(241,235,222,.22)" stroke-width="1" stroke-dasharray="5 6"/>
                <path d="M-30 155C70 125 95 40 215 47c92 6 118 88 230 38" stroke="rgba(241,235,222,.08)" stroke-width="1"/>
                <circle cx="80" cy="116" r="5" fill="#d89b55"/><circle cx="225" cy="42" r="4" fill="rgba(241,235,222,.5)"/><circle cx="365" cy="80" r="5" fill="#d89b55"/>
                <path d="M76 122v22M225 48v18M361 86v22" stroke="rgba(241,235,222,.16)"/>
                <text x="60" y="166" fill="rgba(241,235,222,.4)" font-size="8" font-family="Avenir Next, sans-serif" letter-spacing="2">云川</text>
                <text x="350" y="126" fill="rgba(241,235,222,.4)" font-size="8" font-family="Avenir Next, sans-serif" letter-spacing="2">青岚</text>
              </svg>
            </div>
            <div class="welcome-foot"><span>ENDLESS TERRAIN · TAILORED OPERATIONS</span><span>2026</span></div>
          </div>
          <div class="welcome-right">
            <span class="eyebrow">WELCOME ABOARD</span>
            <h3>铺设属于你的<br>高速铁路时代</h3>
            <p>没有预设终点，也没有地图边界。先铺设可复用的铁路，再把铁路组合成运营线路；配置动车组、研发专属车型，回应城市在早晚高峰与活动中不断变化的客流。</p>
            <div class="feature-grid">
              <div class="feature"><strong><svg class="ic"><use href="#i-map"></use></svg>等高线地图</strong><p>无边界地理高度色与等高线，去掉市界和建筑，只留下阅读线路需要的信息。</p></div>
              <div class="feature"><strong><svg class="ic"><use href="#i-rail"></use></svg>共享铁路</strong><p>铁路只是基础设施；按顺序点击车站，A—C 线路可以复用 A—B 与 B—C 两段铁路。</p></div>
              <div class="feature"><strong><svg class="ic"><use href="#i-train"></use></svg>自主研发</strong><p>速度与定员无上限，预算和周期指数增长；研发完成后进入采购列表。</p></div>
              <div class="feature"><strong><svg class="ic"><use href="#i-users"></use></svg>OD 客流</strong><p>候车需求按起讫站与可达线路分配，班次、容量、票价与维护共同决定收益。</p></div>
            </div>
            <div class="welcome-keys">
              <span><kbd>拖拽</kbd>平移</span><span><kbd>滚轮</kbd>缩放</span><span><kbd>V</kbd>选择</span><span><kbd>S</kbd>建站</span><span><kbd>T</kbd>铺轨</span><span><kbd>空格</kbd>暂停</span>
            </div>
            <div class="welcome-actions">
              <button class="btn btn-primary" data-modal-action="start">打开地图 <svg class="ic"><use href="#i-arrow"></use></svg></button>
              ${hasSave ? '<button class="btn btn-ghost" data-modal-action="saves">选择存档</button>' : ''}
              <button class="btn btn-ghost" data-modal-action="new-save">新开存档</button>
              <span class="welcome-note">进度自动保存在本地浏览器</span>
            </div>
          </div>
        </div>
      </div>`;
    this.showModal(html, 'welcome-modal');
  }

  showHelp() {
    if (!this.game) return;
    const html = `
      <div class="modal-card">
        <div class="modal-head">
          <div><span class="eyebrow">OPERATIONS MANUAL</span><h3 class="modal-title">怎么经营一张高铁网络</h3><p class="modal-sub">从选线、建站到动态调度，几步就能开始。</p></div>
          <button class="modal-close" data-modal-action="close"><svg class="ic"><use href="#i-close"></use></svg></button>
        </div>
        <div class="modal-body">
          <div class="help-grid">
            <div class="help-block">
              <h4>01 · 建站与铺铁路</h4>
              <p>先建至少两座车站。点击“铺轨”，从车站出发、加入任意数量控制点，最后点击另一座车站，完成一段物理铁路。</p>
              <ul><li>铁路可被多条运营线路复用，不直接载客。</li><li>车站规模决定可停靠的运营线路数，站台满后可扩建。</li><li>跨河铁路以虚线表示桥梁，山地会提高造价并降低速度。</li><li>控制点数量不限；再次点击起点可建闭环铁路。</li></ul>
            </div>
            <div class="help-block">
              <h4>02 · 组合运营线路</h4>
              <p>到“线路”面板点击“新建线路”，然后按顺序点击地图上的车站。系统会沿铁路拼接相邻车站之间的路径，最后确认线路名称。</p>
              <ul><li>A—B、B—C 两段铁路可以组合成 A—C 线路，并在 B 停靠。</li><li>再次点击起点站可形成闭环线路；按 Enter 完成，Backspace 撤销上一站。</li><li>线路名称可自定义；已建线路和铁路都可编辑、改线、增站或更换首末站。</li><li>同一段铁路可以被多条线路复用，容量约束只作用于车站服务线路数。</li></ul>
            </div>
            <div class="help-block">
              <h4>03 · 车组与研发</h4>
              <p>在线路详情或车队页采购列车。进入“自主研发”可按速度、定员、编组与主色设计新车型。</p>
              <ul><li>速度与定员不设硬上限；研发预算和周期随两项数值指数增长。</li><li>线路车队无数量上限；线路详情中的调度面板可折叠。</li><li>自研车型完成后会出现在采购列表中。</li><li>磁浮列车需累计运送 3,000 人次解锁；礼品码 2026456 可让研发瞬间完成。\n\n礼品码 1232026 可解锁科研面板，查看线路、铁路与自研车辆的里程、经停、车队、利用率、客流和收益率。</li></ul>
            </div>
            <div class="help-block">
              <h4>04 · 地图与交互</h4>
              <p>地图用地理高度色与等高线表达地形，不再显示市界或城区界；桥梁区段的铁路以虚线绘制。城市名是点标注，车站是线路色站徽与信息卡。</p>
              <ul><li>拖拽平移、滚轮缩放、双击放大，触屏支持双指缩放。</li><li>点击城市名聚焦城市；点击铁路或运营线路查看资产详情。</li><li>点击左侧“图层”可隐藏城市名；右上角存档管理可选择 3 个本地存档，EN/中文可切换界面语言。</li></ul>
            </div>
          </div>
          <div class="help-tips"><strong>快捷键</strong>
            <table class="shortcut-table">
              <tr><td>选择 / 建站 / 铺轨 / 线路 / 车队</td><td><kbd>V</kbd> <kbd>S</kbd> <kbd>T</kbd> <kbd>L</kbd> <kbd>F</kbd></td></tr>
              <tr><td>暂停 / 继续</td><td><kbd>空格</kbd></td></tr>
              <tr><td>完成铁路段 / 线路选站 / 取消</td><td><kbd>Enter</kbd> / <kbd>Esc</kbd></td></tr>
              <tr><td>撤销上一个铁路控制点 / 线路选站</td><td><kbd>Backspace</kbd></td></tr>
              <tr><td>存档</td><td><kbd>⌘/Ctrl</kbd> + <kbd>S</kbd></td></tr>
            </table>
          </div>
          <div class="modal-footer">
            <button class="btn btn-ghost" data-modal-action="gift"><svg class="ic"><use href="#i-gift"></use></svg>兑换礼品码</button>
            <button class="btn btn-danger" data-modal-action="new-save"><svg class="ic"><use href="#i-file-plus"></use></svg>新开存档</button>
            <button class="btn btn-dark" data-modal-action="close">继续运营</button>
          </div>
        </div>
      </div>`;
    this.showModal(html, 'help-modal');
  }

  showServiceConfirm(route, stationIds, closed = false, editLineId = null) {
    const g = this.game;
    const editingLine = editLineId ? g.getLine(editLineId) : null;
    this.pendingService = { stationIds: stationIds.slice(), closed: Boolean(closed), editLineId };
    const auto = editingLine?.name || g.previewOrderedServiceName(stationIds, closed) || '新运营线路';
    const selectedNames = stationIds.map((id) => g.getStation(id)?.name.replace('站', '') || '?');
    const selectedMarkup = selectedNames.map((name, i) => `<span class="service-stop-chip"><b>${i + 1}</b>${esc(name)}</span>`).join('<span class="service-stop-arrow">›</span>');
    const routeNames = route.stops.map((s) => s.station.name.replace('站', '')).join(' → ');
    const html = `<div class="modal-card line-builder-card">
      <div class="modal-head"><div><span class="eyebrow">SERVICE PLANNER</span><h3 class="modal-title">${editingLine ? '编辑运营线路' : '确认运营线路'}</h3><p class="modal-sub">${editingLine ? '调整后的车站顺序将替换原线路，列车会从起点重新发车。' : '车站顺序按点击顺序锁定。系统已沿铁路拼接相邻车站之间的路径，铁路可被多条线路复用。'}</p></div><button class="modal-close" data-modal-action="close"><svg class="ic"><use href="#i-close"></use></svg></button></div>
      <div class="modal-body">
        <div class="service-stop-sequence">${selectedMarkup}</div>
        <div class="form-grid">
          <label class="field"><span>线路名称 <em>留空自动命名</em></span><input id="service-name" class="field-input" maxlength="24" value="${editingLine ? esc(editingLine.name) : ''}" placeholder="${esc(auto)}" /></label>
          <div class="service-route-kind"><span>线路类型</span><strong>${closed ? '闭环线路' : '顺序线路'}</strong><small>${route.stops.length} 个停靠站 · ${route.railwayIds.length} 段铁路</small></div>
        </div>
        <div class="service-preview">
          <div class="preview-route"><span>${esc(routeNames)}</span><b>${route.length.toFixed(1)} km</b></div>
          <div class="preview-meta"><span>${route.stops.length} 个停靠站</span><span>${route.railwayIds.length} 段铁路复用</span><span>准备费 ${route.cost.toLocaleString('zh-CN')} 万</span></div>
        </div>
        <div class="modal-error" id="service-error"></div>
        <div class="modal-footer"><button class="btn btn-ghost" data-modal-action="close">取消</button><button class="btn btn-primary" data-modal-action="${editingLine ? 'update-ordered-service-line' : 'create-ordered-service-line'}">${editingLine ? '保存调整' : '开行线路'}</button></div>
      </div>
    </div>`;
    this.showModal(html, 'line-builder-modal');
    const input = this.modalRoot.querySelector('#service-name');
    input?.addEventListener('input', () => { input.dataset.touched = '1'; });
    input?.focus();
  }

  showRenameModal(kind, id, currentName) {
    const isLine = kind === 'line';
    const html = `<div class="modal-card small-modal">
      <div class="modal-head"><div><span class="eyebrow">RENAME</span><h3 class="modal-title">${isLine ? '重命名运营线路' : '重命名铁路设施'}</h3></div><button class="modal-close" data-modal-action="close"><svg class="ic"><use href="#i-close"></use></svg></button></div>
      <div class="modal-body">
        <label class="field"><span>${isLine ? '线路名称' : '铁路名称'}</span><input id="rename-input" class="field-input" maxlength="24" value="${esc(currentName)}" /></label>
        <div class="modal-error" id="rename-error"></div>
        <div class="modal-footer"><button class="btn btn-ghost" data-modal-action="close">取消</button><button class="btn btn-primary" data-modal-action="rename-confirm" data-kind="${isLine ? 'line' : 'railway'}" data-id="${id}">保存名称</button></div>
      </div>
    </div>`;
    this.showModal(html, 'rename-modal');
    const input = this.modalRoot.querySelector('#rename-input');
    input?.focus();
    input?.select();
  }

  showRndModal() {
    const g = this.game;
    const active = g.getActiveRndProject();
    const custom = g.customTrainTypes;
    const activeMarkup = active ? `<div class="rnd-active-panel"><span class="eyebrow">IN DEVELOPMENT</span><div class="rnd-active-head"><strong>${esc(active.name)}</strong><b>${Math.round(g.getRndProgress(active) * 100)}%</b></div><div class="rnd-spec-line">${active.speed} km/h · ${active.capacity} 座 · ${active.cars} 节编组 · ${active.shape}</div><div class="load-bar" data-rnd-bar><i style="width:${Math.round(g.getRndProgress(active) * 100)}%"></i></div><div class="rnd-meta"><span>预算 ${active.budget.toLocaleString('zh-CN')} 万</span><span data-rnd-remain>剩余 ${Math.max(0, Math.ceil((active.end - g.totalMinutes) / 6) / 10)} 小时</span></div></div>` : '';
    const form = active ? '' : `<div class="form-grid">
      <label class="field"><span>车组名称</span><input id="rnd-name" class="field-input" maxlength="24" placeholder="例如：云驰 600" /></label>
      <label class="field"><span>研发方向</span><select id="rnd-shape" class="field-input"><option value="streamlined">流线型高速车头</option><option value="classic">经典圆润车头</option><option value="metro">城际方头</option><option value="maglev">磁浮低风阻</option></select></label>
    </div>
    <div class="form-grid three">
      <label class="field"><span>最高速度 <em>km/h · 无上限</em></span><input id="rnd-speed" type="number" class="field-input" min="200" step="10" value="320" /></label>
      <label class="field"><span>定员 <em>人 · 无上限</em></span><input id="rnd-capacity" type="number" class="field-input" min="300" step="20" value="560" /></label>
      <label class="field"><span>编组</span><select id="rnd-cars" class="field-input"><option value="3">3 节</option><option value="4" selected>4 节</option><option value="5">5 节</option><option value="6">6 节</option></select></label>
    </div>
    <div class="rnd-note">速度与定员不设硬上限；研发预算与周期会随两项数值呈指数增长。${g.instantRnd ? '<strong>礼品码已生效：投入后瞬间完成。</strong>' : ''}</div>
    <div class="form-grid">
      <label class="field"><span>车组主色</span><input id="rnd-color" type="color" value="#3f7b76" /></label>
      <div class="rnd-quote" id="rnd-quote"></div>
    </div>`;
    const html = `<div class="modal-card rnd-modal">
      <div class="modal-head"><div><span class="eyebrow">CUSTOM ROLLING STOCK</span><h3 class="modal-title">自主研发车组</h3><p class="modal-sub">速度与定员不设上限；研发预算和周期按指数增长。完成后车型会进入采购列表。</p></div><button class="modal-close" data-modal-action="close"><svg class="ic"><use href="#i-close"></use></svg></button></div>
      <div class="modal-body">
        ${activeMarkup}
        ${form}
        ${custom.length ? `<div class="rnd-library"><div class="section-head"><h3>已完成的自研车型</h3><span class="section-meta">${custom.length} 款</span></div><div class="tag-list">${custom.map((t) => `<span class="line-tag"><i style="background:${t.color}"></i>${esc(t.name)}</span>`).join('')}</div></div>` : ''}
        <div class="modal-error" id="rnd-error"></div>
        <div class="modal-footer"><button class="btn btn-ghost" data-modal-action="close">关闭</button>${active ? '' : '<button class="btn btn-primary" data-modal-action="start-rnd">投入研发</button>'}</div>
      </div>
    </div>`;
    this.showModal(html, 'rnd-modal');
    if (active) return;
    const speed = this.modalRoot.querySelector('#rnd-speed');
    const capacity = this.modalRoot.querySelector('#rnd-capacity');
    const cars = this.modalRoot.querySelector('#rnd-cars');
    const shape = this.modalRoot.querySelector('#rnd-shape');
    const color = this.modalRoot.querySelector('#rnd-color');
    const name = this.modalRoot.querySelector('#rnd-name');
    const quote = this.modalRoot.querySelector('#rnd-quote');
    const update = () => {
      const q = g.getRndQuote({ speed: speed?.value, capacity: capacity?.value, cars: cars?.value, shape: shape?.value, color: color?.value });
      if (quote) quote.innerHTML = `<span>研发预算</span><strong>${q.budget.toLocaleString('zh-CN')} 万</strong><span>研发周期</span><strong>${q.instant ? '瞬间完成' : `${Math.round(q.duration / 6) / 10} 小时`}</strong><span>量产单价</span><strong>${q.productionPrice.toLocaleString('zh-CN')} 万 / 列</strong><span>日维护</span><strong>${q.upkeep} 万</strong>`;
    };
    for (const el of [speed, capacity, cars, shape, color]) el?.addEventListener('input', update);
    update();
  }

  showResearchPanel() {
    const g = this.game;
    if (!g.researchPanelUnlocked) {
      this.toast('需要礼品码 1232026 解锁科研面板', 'warning');
      return;
    }
    const data = g.getResearchData();
    const pct = (v) => `${((v || 0) * 100).toFixed(0)}%`;
    const lineRows = data.lines.length ? data.lines.map((row) => `<tr><td><strong>${esc(row.name)}</strong></td><td>${row.length.toFixed(1)} km</td><td>${row.stops}</td><td>${row.fleet}</td><td>${pct(row.utilization)}</td><td>${int(row.passengers)}</td><td>${money(row.revenue)}</td><td>${row.yieldRate.toFixed(2)} 万/人次</td></tr>`).join('') : '<tr><td colspan="8" class="research-empty">还没有运营线路</td></tr>';
    const railRows = data.railways.length ? data.railways.map((row) => `<tr><td><strong>${esc(row.name)}</strong></td><td>${row.length.toFixed(1)} km</td><td>${row.stops}</td><td>${row.services}</td><td>${row.fleet}</td><td>${pct(row.utilization)}</td><td>${int(row.passengers)}</td><td>${money(row.revenue)}</td><td>${row.yieldRate.toFixed(2)} 万/人次</td></tr>`).join('') : '<tr><td colspan="9" class="research-empty">还没有铁路资产</td></tr>';
    const customRows = data.custom.length ? data.custom.map((row) => `<tr><td><strong>${esc(row.name)}</strong><span class="research-sub">${row.speed} km/h · ${row.capacity} 人 · ${row.cars} 节</span></td><td>${row.fleet}</td><td>${pct(row.utilization)}</td><td>${int(row.passengers)}</td><td>${money(row.revenue)}</td><td>${row.yieldRate.toFixed(2)} 万/人次</td><td><button class="icon-button-sm" data-modal-action="delete-custom-train" data-id="${row.id}" title="删除自研车型"><svg class="ic"><use href="#i-trash"></use></svg></button></td></tr>`).join('') : '<tr><td colspan="8" class="research-empty">还没有自研车型</td></tr>';
    const html = `<div class="modal-card research-modal">
      <div class="modal-head"><div><span class="eyebrow">RESEARCH OBSERVATORY</span><h3 class="modal-title">科研面板</h3><p class="modal-sub">礼品码解锁的全线路、铁路与自研车辆运营观测台。</p></div><button class="modal-close" data-modal-action="close"><svg class="ic"><use href="#i-close"></use></svg></button></div>
      <div class="modal-body">
        <div class="research-summary"><span><b>${data.lines.length}</b> 条线路</span><span><b>${data.railways.length}</b> 段铁路</span><span><b>${data.custom.length}</b> 款自研车</span><span><b>${g.trains.length}</b> 列在役</span></div>
        <div class="research-section"><div class="research-section-head"><h4>线路运营数据</h4><span>里程 · 经停 · 车队 · 利用率 · 客流 · 收益率</span></div><div class="research-table-wrap"><table class="research-table"><thead><tr><th>线路</th><th>里程</th><th>经停</th><th>车队</th><th>利用率</th><th>客流量</th><th>累计收益</th><th>收益率</th></tr></thead><tbody>${lineRows}</tbody></table></div></div>
        <div class="research-section"><div class="research-section-head"><h4>铁路资产数据</h4><span>服务线路 · 列车密度 · 利用率 · 客流</span></div><div class="research-table-wrap"><table class="research-table wide"><thead><tr><th>铁路</th><th>里程</th><th>站点</th><th>服务</th><th>车队</th><th>利用率</th><th>客流量</th><th>累计收益</th><th>收益率</th></tr></thead><tbody>${railRows}</tbody></table></div></div>
        <div class="research-section"><div class="research-section-head"><h4>自研车辆运营数据</h4><span>可删除车型；在役列车会一并转售</span></div><div class="research-table-wrap"><table class="research-table"><thead><tr><th>车型</th><th>在役</th><th>利用率</th><th>客流量</th><th>累计收益</th><th>收益率</th><th></th></tr></thead><tbody>${customRows}</tbody></table></div></div>
        <div class="modal-footer"><button class="btn btn-ghost" data-modal-action="close">关闭</button><button class="btn btn-dark" data-modal-action="refresh-research"><svg class="ic"><use href="#i-refresh"></use></svg>刷新数据</button></div>
      </div>
    </div>`;
    this.showModal(html, 'research-modal');
  }

  showGiftModal(message = '', ok = false) {
    const funds = this.game.infiniteFunds;
    const instant = this.game.instantRnd;
    const research = this.game.researchPanelUnlocked;
    const allActive = funds && instant && research;
    const activeNotes = [
      funds ? '<div class="info-strip"><svg class="ic"><use href="#i-gift"></use></svg>无限运营资金已启用。</div>' : '',
      instant ? '<div class="info-strip"><svg class="ic"><use href="#i-gift"></use></svg>研发瞬间完成已启用。</div>' : '',
      research ? '<div class="info-strip"><svg class="ic"><use href="#i-gift"></use></svg>科研面板已启用。</div>' : '',
    ].join('');
    const html = `
      <div class="modal-card gift-modal">
        <div class="modal-head">
          <div><span class="eyebrow">SPECIAL TICKET</span><h3 class="modal-title">兑换礼品码</h3><p class="modal-sub">输入活动礼品码，解锁该存档的特殊运营权益。</p></div>
          <button class="modal-close" data-modal-action="close"><svg class="ic"><use href="#i-close"></use></svg></button>
        </div>
        <div class="modal-body">
          ${activeNotes}
          <input id="gift-code-input" class="gift-input" inputmode="numeric" autocomplete="off" maxlength="24" placeholder="请输入礼品码" value="" ${allActive ? 'disabled' : ''} />
          <p class="gift-hint">礼品码仅对当前浏览器存档生效，同一权益只需兑换一次。新礼品码可让研发瞬间完成，或解锁科研面板。</p>
          <div class="gift-result ${(message || allActive) && (ok || allActive) ? 'ok' : ''}">${esc(message || (allActive ? '全部礼品权益已启用' : ''))}</div>
          <div class="modal-footer" style="justify-content:space-between">
            <button class="btn btn-ghost" data-modal-action="close">稍后再说</button>
            <button class="btn btn-primary" data-modal-action="redeem-gift" ${allActive ? 'disabled' : ''}>兑换权益</button>
          </div>
        </div>
      </div>`;
    this.showModal(html, 'gift-modal');
    const input = this.modalRoot.querySelector('#gift-code-input');
    if (input && !allActive) {
      setTimeout(() => input.focus(), 80);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') this.modalRoot.querySelector('[data-modal-action="redeem-gift"]')?.click();
      });
    }
  }

  showSaveSlots(slots = [], currentSlot = 1, mode = 'load') {
    const dateText = (ts) => {
      if (!ts) return '—';
      const d = new Date(ts);
      return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    };
    const cards = slots.map((slot) => {
      const s = slot.summary;
      const isCurrent = slot.current;
      return `<article class="save-slot-card ${isCurrent ? 'current' : ''} ${slot.exists ? '' : 'empty'}">
        <div class="save-slot-head"><div><span class="eyebrow">LOCAL SAVE</span><h4>存档 ${slot.slot}${isCurrent ? '<em>当前</em>' : ''}</h4></div>${slot.exists ? `<span class="save-slot-state">${s.day} 天</span>` : '<span class="save-slot-state empty">空</span>'}</div>
        ${slot.exists ? `
          <div class="save-slot-stats">
            <span><b>${s.stations}</b> 车站</span><span><b>${s.lines}</b> 线路</span><span><b>${s.railways}</b> 铁路</span><span><b>${s.trains}</b> 列车</span>
          </div>
          <div class="save-slot-meta"><span>资金 ${s.infiniteFunds ? '∞' : `${(s.money / 10000).toFixed(2)} 亿`}</span><span>${dateText(s.savedAt)}</span></div>
          <div class="save-slot-actions">
            <button class="btn btn-primary btn-sm" data-modal-action="load-save-slot" data-slot="${slot.slot}">载入</button>
            <button class="btn btn-ghost btn-sm" data-modal-action="new-save-slot" data-slot="${slot.slot}" data-exists="1">覆盖新开</button>
            ${isCurrent ? '' : `<button class="icon-button-sm save-delete" data-modal-action="delete-save-slot" data-slot="${slot.slot}" title="删除存档"><svg class="ic"><use href="#i-trash"></use></svg></button>`}
          </div>` : `
          <div class="save-slot-empty-copy">空存档位，可从云川枢纽开始新的路网。</div>
          <div class="save-slot-actions"><button class="btn btn-primary btn-sm" data-modal-action="new-save-slot" data-slot="${slot.slot}">新开存档</button></div>`}
      </article>`;
    }).join('');
    const html = `<div class="modal-card save-modal">
      <div class="modal-head"><div><span class="eyebrow">SAVE ARCHIVE</span><h3 class="modal-title">选择存档</h3><p class="modal-sub">三个本地存档位。当前游戏会自动保存到你正在使用的存档。</p></div><button class="modal-close" data-modal-action="close"><svg class="ic"><use href="#i-close"></use></svg></button></div>
      <div class="modal-body">
        <div class="save-slot-grid">${cards}</div>
        <div class="info-strip"><svg class="ic"><use href="#i-info"></use></svg>进度保存在当前浏览器；载入其他存档前，当前进度会先自动保存。</div>
        <div class="modal-footer"><button class="btn btn-ghost" data-modal-action="close">关闭</button><button class="btn btn-dark" data-modal-action="refresh-save-slots"><svg class="ic"><use href="#i-save"></use></svg>刷新存档列表</button></div>
      </div>
    </div>`;
    this.showModal(html, 'save-modal');
  }

  confirm(title, body, cb) {
    this._confirmCallback = cb;
    const html = `
      <div class="modal-card" style="width:min(460px,100%)">
        <div class="modal-head"><div><span class="eyebrow">CONFIRM ACTION</span><h3 class="modal-title">${esc(title)}</h3></div><button class="modal-close" data-modal-action="close"><svg class="ic"><use href="#i-close"></use></svg></button></div>
        <div class="modal-body"><p style="margin:0;font-size:10px;line-height:1.8;color:var(--muted)">${esc(body)}</p><div class="modal-footer"><button class="btn btn-ghost" data-modal-action="confirm-cancel">取消</button><button class="btn btn-danger" data-modal-action="confirm-ok">确定</button></div></div>
      </div>`;
    this.showModal(html, 'confirm-modal');
  }

  showModal(content, type = '') {
    this._modalOpen = true;
    this.modalRoot.innerHTML = `<div class="modal-backdrop" data-modal-type="${esc(type)}">${content}</div>`;
    document.body.classList.add('modal-open');
  }

  closeModal() {
    this._modalOpen = false;
    this.modalRoot.innerHTML = '';
    document.body.classList.remove('modal-open');
  }

  toast(message, type = 'info') {
    if (!this.toastStack) return;
    while (this.toastStack.children.length >= 3) this.toastStack.firstElementChild.remove();
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    this.toastStack.appendChild(el);
    setTimeout(() => {
      el.classList.add('out');
      setTimeout(() => el.remove(), 320);
    }, 3800);
  }

  setCoordinates(text) {
    const el = $('#legend-coord');
    if (el) el.textContent = text;
  }

  hideLoading() {
    const el = $('#loading-screen');
    if (el) el.classList.add('done');
  }

  isModalOpen() {
    return this._modalOpen;
  }
}
