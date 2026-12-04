import {
  VEHICLES,
  VEHICLE_MAP,
  PAINT_SWATCHES,
  CUSTOMIZATION_PARTS,
  WORLD_EVENTS,
  xpRequiredForLevel,
  defaultCustomization
} from '/shared/catalog.js';
import { getZoneName, ROAD_COORDS, GAS_STATIONS } from './world.js';

export class UIController {
  constructor(app) {
    this.app = app;
    this.authMode = 'guest';
    this.settings = {
      graphics: 'high',
      sensitivity: 1.0,
      touchControls: 'ontouchstart' in window || navigator.maxTouchPoints > 0
    };

    this.els = {
      hud: document.getElementById('hud'),
      mainMenu: document.getElementById('main-menu'),
      subModal: document.getElementById('sub-modal'),
      subTitle: document.getElementById('sub-modal-title'),
      subBody: document.getElementById('sub-modal-body'),
      modalMoney: document.getElementById('modal-money'),
      authForm: document.getElementById('auth-form'),
      authUser: document.getElementById('auth-username'),
      authPass: document.getElementById('auth-password'),
      authSubmit: document.getElementById('auth-submit-btn'),
      authError: document.getElementById('auth-error'),
      authLoggedIn: document.getElementById('auth-logged-in'),
      menuUser: document.getElementById('menu-username'),
      menuLevel: document.getElementById('menu-level'),
      menuMoney: document.getElementById('menu-money'),
      hudUser: document.getElementById('hud-username'),
      hudLevel: document.getElementById('hud-level-badge'),
      hudXpFill: document.getElementById('hud-xp-fill'),
      hudMoney: document.getElementById('hud-money'),
      hudZone: document.getElementById('hud-zone'),
      hudTime: document.getElementById('hud-time'),
      hudServerName: document.getElementById('hud-server-name'),
      hudPlayerCount: document.getElementById('hud-player-count'),
      hudCarName: document.getElementById('hud-car-name'),
      hudCamMode: document.getElementById('hud-cam-mode'),
      hudHealthFill: document.getElementById('hud-health-fill'),
      hudNitroFill: document.getElementById('hud-nitro-fill'),
      hudSpeed: document.getElementById('hud-speed'),
      hudGear: document.getElementById('hud-gear'),
      tachArc: document.getElementById('tach-arc'),
      wantedBar: document.getElementById('wanted-bar'),
      wantedStars: document.getElementById('wanted-stars'),
      escapeFill: document.getElementById('escape-fill'),
      activityBanner: document.getElementById('activity-banner'),
      activityTitle: document.getElementById('activity-title'),
      activityPos: document.getElementById('activity-pos'),
      activityCp: document.getElementById('activity-cp'),
      activityTimer: document.getElementById('activity-timer'),
      driftPill: document.getElementById('drift-pill'),
      driftScore: document.getElementById('drift-score'),
      driftMult: document.getElementById('drift-mult'),
      promptPill: document.getElementById('prompt-pill'),
      countdown: document.getElementById('countdown-overlay'),
      chatMessages: document.getElementById('chat-messages'),
      chatForm: document.getElementById('chat-form'),
      chatInput: document.getElementById('chat-input'),
      toasts: document.getElementById('toast-container'),
      minimap: document.getElementById('minimap'),
      touchControls: document.getElementById('touch-controls')
    };

    this.minimapCtx = this.els.minimap.getContext('2d');
    this.bindStaticEvents();
    this.syncTouchVisibility();
  }

  bindStaticEvents() {
    document.querySelectorAll('[data-auth-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-auth-tab]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.authMode = btn.dataset.authTab;
        this.els.authPass.classList.toggle('hidden', this.authMode === 'guest');
        this.els.authSubmit.textContent =
          this.authMode === 'guest'
            ? 'Continue as Guest'
            : this.authMode === 'login'
              ? 'Sign In'
              : 'Create Account';
        this.els.authError.textContent = '';
      });
    });

    this.els.authForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      this.els.authError.textContent = '';
      try {
        await this.app.authenticate(this.authMode, this.els.authUser.value, this.els.authPass.value);
      } catch (err) {
        this.els.authError.textContent = err.message;
      }
    });

    document.getElementById('btn-switch-account').addEventListener('click', () => {
      this.els.authLoggedIn.classList.add('hidden');
      this.els.authForm.classList.remove('hidden');
    });

    document.getElementById('btn-menu-play').addEventListener('click', () => this.app.enterWorld());
    document.getElementById('btn-menu-garage').addEventListener('click', () => this.openModal('garage'));
    document.getElementById('btn-menu-shop').addEventListener('click', () => this.openModal('shop'));
    document.getElementById('btn-menu-multiplayer').addEventListener('click', () => this.openModal('multiplayer'));
    document.getElementById('btn-menu-leaderboards').addEventListener('click', () => this.openModal('leaderboards'));
    document.getElementById('btn-menu-settings').addEventListener('click', () => this.openModal('settings'));

    document.getElementById('btn-hud-garage').addEventListener('click', () => this.openModal('garage'));
    document.getElementById('btn-hud-shop').addEventListener('click', () => this.openModal('shop'));
    document.getElementById('btn-hud-pause').addEventListener('click', () => this.openModal('pause'));
    document.getElementById('btn-hud-police').addEventListener('click', () => this.app.activities.triggerPoliceChase());
    document.getElementById('btn-close-modal').addEventListener('click', () => this.closeModal());

    this.els.chatForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = this.els.chatInput.value.trim();
      if (text) {
        this.app.network.sendChat(text);
        this.els.chatInput.value = '';
      }
      this.els.chatInput.blur();
    });
  }

  syncTouchVisibility() {
    this.els.touchControls.classList.toggle('hidden', !this.settings.touchControls);
  }

  showMainMenu() {
    this.els.mainMenu.classList.remove('hidden');
    this.els.hud.classList.add('hidden');
    this.closeModal();
  }

  showHUD() {
    this.els.mainMenu.classList.add('hidden');
    this.els.hud.classList.remove('hidden');
  }

  updatePlayerInfo(player) {
    if (!player) return;
    this.els.authLoggedIn.classList.remove('hidden');
    this.els.authForm.classList.add('hidden');
    this.els.menuUser.textContent = player.username;
    this.els.menuLevel.textContent = player.level;
    this.els.menuMoney.textContent = `$${player.money.toLocaleString()}`;

    this.els.hudUser.textContent = player.username;
    this.els.hudLevel.textContent = `LV ${player.level}`;
    this.els.hudMoney.textContent = `$${player.money.toLocaleString()}`;
    this.els.modalMoney.textContent = `$${player.money.toLocaleString()}`;

    const need = xpRequiredForLevel(player.level);
    this.els.hudXpFill.style.width = `${Math.min(100, (player.xp / need) * 100)}%`;

    const car = VEHICLE_MAP[player.activeCarId];
    this.els.hudCarName.textContent = car ? `${car.name} (${car.hp || 200} HP • ${car.fuelType || 'Gas'})` : player.activeCarId;
  }

  toast(msg) {
    const div = document.createElement('div');
    div.className = 'toast';
    div.textContent = msg;
    this.els.toasts.appendChild(div);
    setTimeout(() => div.remove(), 4000);
  }

  appendChat(msg, isSystem) {
    const line = document.createElement('div');
    line.className = `chat-line${isSystem ? ' system' : ''}`;
    if (isSystem) {
      line.textContent = msg.text;
    } else {
      const user = document.createElement('span');
      user.className = 'chat-user';
      user.textContent = `${msg.username}: `;
      line.appendChild(user);
      line.appendChild(document.createTextNode(msg.text));
    }
    this.els.chatMessages.appendChild(line);
    while (this.els.chatMessages.children.length > 35) {
      this.els.chatMessages.firstChild.remove();
    }
    this.els.chatMessages.scrollTop = this.els.chatMessages.scrollHeight;
  }

  updateHUD({ physics, worldTime, camLabel, activityState, promptText, wantedLevel, escapeProgress, nitroCap, roomName, playerCount }) {
    this.els.hudSpeed.textContent = physics.speedMph;
    this.els.hudGear.textContent = physics.gear;
    this.els.hudCamMode.textContent = camLabel;
    this.els.hudHealthFill.style.width = `${Math.max(0, 100 - physics.damage)}%`;
    this.els.hudNitroFill.style.width = `${Math.min(100, (physics.nitroAmount / (nitroCap || 100)) * 100)}%`;

    const dashTotal = 315;
    this.els.tachArc.style.strokeDashoffset = String(dashTotal - dashTotal * physics.rpmNorm);
    this.els.tachArc.style.stroke = physics.rpmNorm > 0.85 ? '#ff2a5f' : '#00e5ff';

    const hr = Math.floor(worldTime);
    const min = Math.floor((worldTime - hr) * 60);
    this.els.hudTime.textContent = `${String(hr).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
    this.els.hudZone.textContent = getZoneName(physics.x, physics.z);

    if (roomName) this.els.hudServerName.textContent = roomName;
    if (typeof playerCount === 'number') this.els.hudPlayerCount.textContent = `${playerCount}/25`;

    // Drift pill
    if (physics.driftChainScore > 15) {
      this.els.driftPill.classList.remove('hidden');
      this.els.driftScore.textContent = `+${Math.floor(physics.driftChainScore).toLocaleString()}`;
      this.els.driftMult.textContent = `x${physics.driftMultiplier.toFixed(1)}`;
    } else {
      this.els.driftPill.classList.add('hidden');
    }

    // Prompt pill
    if (promptText) {
      this.els.promptPill.classList.remove('hidden');
      this.els.promptPill.textContent = promptText;
    } else {
      this.els.promptPill.classList.add('hidden');
    }

    // Wanted bar
    if (wantedLevel > 0) {
      this.els.wantedBar.classList.remove('hidden');
      this.els.wantedStars.textContent = '★'.repeat(wantedLevel) + '☆'.repeat(5 - wantedLevel);
      this.els.escapeFill.style.width = `${Math.min(100, escapeProgress)}%`;
    } else {
      this.els.wantedBar.classList.add('hidden');
    }

    // Activity banner & countdown
    if (activityState?.countdownText) {
      this.els.countdown.classList.remove('hidden');
      this.els.countdown.textContent = activityState.countdownText;
    } else {
      this.els.countdown.classList.add('hidden');
    }

    if (activityState?.active) {
      const run = activityState.active;
      this.els.activityBanner.classList.remove('hidden');
      this.els.activityTitle.textContent = run.def.name.toUpperCase();
      if (run.def.type === 'drift') {
        this.els.activityPos.textContent = `SCORE ${Math.floor(run.driftScore).toLocaleString()}`;
        this.els.activityCp.textContent = `TARGET ${run.def.targetScore.toLocaleString()}`;
        this.els.activityTimer.textContent = `${(activityState.remainSec || 0).toFixed(1)}s`;
      } else {
        this.els.activityPos.textContent = `RACE`;
        this.els.activityCp.textContent = `CP ${run.cpIndex}/${run.def.checkpoints.length}`;
        this.els.activityTimer.textContent = `${(run.elapsedMs / 1000).toFixed(2)}s`;
      }
    } else {
      this.els.activityBanner.classList.add('hidden');
    }
  }

  drawMinimap(physics, remotePlayers, world, activeTarget) {
    const ctx = this.minimapCtx;
    const w = 180;
    const h = 180;
    const scale = 0.16;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#09111f';
    ctx.fillRect(0, 0, w, h);

    const toMini = (wx, wz) => [w / 2 + (wx - physics.x) * scale, h / 2 + (wz - physics.z) * scale];

    // Roads
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 3;
    for (const r of ROAD_COORDS) {
      const [vx] = toMini(r, 0);
      ctx.beginPath();
      ctx.moveTo(vx, 0);
      ctx.lineTo(vx, h);
      ctx.stroke();

      const [, hz] = toMini(0, r);
      ctx.beginPath();
      ctx.moveTo(0, hz);
      ctx.lineTo(w, hz);
      ctx.stroke();
    }

    // Gas stations
    ctx.fillStyle = '#10b981';
    for (const gs of GAS_STATIONS) {
      const [gx, gz] = toMini(gs.x, gs.z);
      ctx.fillRect(gx - 3, gz - 3, 6, 6);
    }

    // Event markers
    for (const ev of WORLD_EVENTS) {
      const [ex, ez] = toMini(ev.start.x, ev.start.z);
      ctx.fillStyle = ev.color;
      ctx.beginPath();
      ctx.arc(ex, ez, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Active race checkpoint
    if (activeTarget) {
      const [tx, tz] = toMini(activeTarget.x, activeTarget.z);
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(tx, tz, 6, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Police cruisers
    for (const cop of world.policeUnits) {
      const [cx, cz] = toMini(cop.x, cop.z);
      ctx.fillStyle = Math.floor(performance.now() / 180) % 2 === 0 ? '#ef4444' : '#3b82f6';
      ctx.beginPath();
      ctx.arc(cx, cz, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Remote players
    ctx.fillStyle = '#00e5ff';
    for (const p of remotePlayers) {
      const [px, pz] = toMini(p.x, p.z);
      ctx.beginPath();
      ctx.arc(px, pz, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Local player arrow
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.rotate(-physics.heading);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(0, -6);
    ctx.lineTo(4.5, 5);
    ctx.lineTo(-4.5, 5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  isModalOpen() {
    return !this.els.subModal.classList.contains('hidden');
  }

  closeModal() {
    this.els.subModal.classList.add('hidden');
  }

  async openModal(kind) {
    this.els.subModal.classList.remove('hidden');
    const body = this.els.subBody;
    body.innerHTML = '';

    if (kind === 'garage') {
      this.els.subTitle.textContent = 'CUSTOMIZATION GARAGE';
      this.renderGarage(body);
    } else if (kind === 'shop') {
      this.els.subTitle.textContent = 'HORIZON DEALERSHIP';
      this.renderDealership(body);
    } else if (kind === 'multiplayer') {
      this.els.subTitle.textContent = 'MULTIPLAYER SERVERS & ACTIVITIES';
      await this.renderMultiplayer(body);
    } else if (kind === 'leaderboards') {
      this.els.subTitle.textContent = 'GLOBAL LEADERBOARDS';
      await this.renderLeaderboards(body);
    } else if (kind === 'settings') {
      this.els.subTitle.textContent = 'SETTINGS';
      this.renderSettings(body);
    } else if (kind === 'pause') {
      this.els.subTitle.textContent = 'PAUSED';
      this.renderPause(body);
    }
  }

  renderGarage(container) {
    const player = this.app.player;
    if (!player) return;
    const car = VEHICLE_MAP[player.activeCarId] || VEHICLES[0];
    const custom = player.customizations[car.id] || defaultCustomization(car.id);

    const wrap = document.createElement('div');
    wrap.className = 'garage-layout';

    const left = document.createElement('div');
    left.innerHTML = `
      <h3>Owned Vehicles</h3>
      <div class="grid-cards" id="garage-owned"></div>
      <h3 style="margin-top:16px">Performance Upgrades</h3>
      <div id="garage-upgrades" class="stat-bars"></div>
    `;

    const right = document.createElement('div');
    right.innerHTML = `
      <h3>Paint &amp; Visual Styling (${car.name})</h3>
      <div class="swatch-row" id="garage-swatches"></div>
      <div style="margin-top:14px" id="garage-parts"></div>
    `;

    wrap.append(left, right);
    container.appendChild(wrap);

    const ownedEl = left.querySelector('#garage-owned');
    for (const cid of player.ownedCars) {
      const v = VEHICLE_MAP[cid];
      if (!v) continue;
      const card = document.createElement('div');
      card.className = `item-card ${cid === player.activeCarId ? 'active' : ''}`;
      card.innerHTML = `<strong>${v.name}</strong><span style="color:var(--muted);font-size:12px">${v.category} • ${v.topSpeedMph} MPH</span>`;
      const btn = document.createElement('button');
      btn.className = 'btn small';
      btn.textContent = cid === player.activeCarId ? 'Equipped' : 'Select';
      btn.onclick = async () => {
        await this.app.selectCar(cid);
        this.openModal('garage');
      };
      card.appendChild(btn);
      ownedEl.appendChild(card);
    }

    const swEl = right.querySelector('#garage-swatches');
    for (const sw of PAINT_SWATCHES) {
      const dot = document.createElement('div');
      dot.className = `swatch ${custom.color.toLowerCase() === sw.hex.toLowerCase() ? 'selected' : ''}`;
      dot.style.background = sw.hex;
      dot.title = sw.name;
      dot.onclick = async () => {
        await this.app.customizeCar({ color: sw.hex });
        this.openModal('garage');
      };
      swEl.appendChild(dot);
    }

    const partsEl = right.querySelector('#garage-parts');
    const partGroups = [
      ['Paint Finish', 'finish', CUSTOMIZATION_PARTS.finishes],
      ['Rims', 'rims', CUSTOMIZATION_PARTS.rims],
      ['Spoiler', 'spoiler', CUSTOMIZATION_PARTS.spoilers],
      ['Body Kit', 'bodyKit', CUSTOMIZATION_PARTS.bodyKits]
    ];

    for (const [label, key, items] of partGroups) {
      const row = document.createElement('div');
      row.style.marginBottom = '12px';
      row.innerHTML = `<div style="font-size:12px;color:var(--muted);margin-bottom:6px">${label}</div>`;
      const btnRow = document.createElement('div');
      btnRow.style.display = 'flex';
      btnRow.style.flexWrap = 'wrap';
      btnRow.style.gap = '6px';
      for (const item of items) {
        const b = document.createElement('button');
        b.className = `btn small ${custom[key] === item.id ? 'primary' : ''}`;
        b.textContent = item.price > 0 && custom[key] !== item.id ? `${item.name} ($${item.price})` : item.name;
        b.onclick = async () => {
          await this.app.customizeCar({ [key]: item.id });
          this.openModal('garage');
        };
        btnRow.appendChild(b);
      }
      row.appendChild(btnRow);
      partsEl.appendChild(row);
    }

    const underBtn = document.createElement('button');
    underBtn.className = `btn small ${custom.underglowEnabled ? 'primary' : ''}`;
    underBtn.textContent = custom.underglowEnabled ? 'Underglow Neon: ON' : 'Install Neon Underglow ($1,500)';
    underBtn.onclick = async () => {
      await this.app.customizeCar({ underglowEnabled: !custom.underglowEnabled, underglow: custom.color });
      this.openModal('garage');
    };
    partsEl.appendChild(underBtn);

    const upEl = left.querySelector('#garage-upgrades');
    for (const [uKey, spec] of Object.entries(CUSTOMIZATION_PARTS.upgrades)) {
      const lvl = custom.upgrades?.[uKey] || 0;
      const nextCost = spec.basePrice * (lvl + 1);
      const row = document.createElement('div');
      row.className = 'item-card';
      row.innerHTML = `<div style="display:flex;justify-content:space-between"><strong>${spec.name}</strong><span>Lv ${lvl}/${spec.maxLevel}</span></div>`;
      const b = document.createElement('button');
      b.className = 'btn small primary';
      b.disabled = lvl >= spec.maxLevel;
      b.textContent = lvl >= spec.maxLevel ? 'MAXED' : `Upgrade ($${nextCost.toLocaleString()})`;
      b.onclick = async () => {
        await this.app.customizeCar({ upgradeKey: uKey });
        this.openModal('garage');
      };
      row.appendChild(b);
      upEl.appendChild(row);
    }
  }

  renderDealership(container) {
    const player = this.app.player;
    let selectedCategory = 'all';
    let searchQuery = '';

    const controls = document.createElement('div');
    controls.style.marginBottom = '16px';
    controls.style.display = 'flex';
    controls.style.flexDirection = 'column';
    controls.style.gap = '10px';

    const searchInput = document.createElement('input');
    searchInput.className = 'input-field';
    searchInput.placeholder = 'Search 52 vehicles by brand or model (Toyota, Porsche, Tesla, Corvette...)...';
    searchInput.style.width = '100%';
    controls.appendChild(searchInput);

    const tabsRow = document.createElement('div');
    tabsRow.style.display = 'flex';
    tabsRow.style.flexWrap = 'wrap';
    tabsRow.style.gap = '6px';

    const categories = [
      { id: 'all', label: 'All (53)' },
      { id: 'Sports', label: 'Sports (9)' },
      { id: 'Sedan', label: 'Sedans (15)' },
      { id: 'SUV', label: 'SUVs (15)' },
      { id: 'Truck', label: 'Trucks (8)' },
      { id: 'Minivan', label: 'Minivans (6)' },
      { id: 'electric', label: 'EV & Hybrid (24)' }
    ];

    const tabButtons = [];
    for (const cat of categories) {
      const tb = document.createElement('button');
      tb.className = `btn small ${selectedCategory === cat.id ? 'primary' : ''}`;
      tb.textContent = cat.label;
      tb.onclick = () => {
        selectedCategory = cat.id;
        tabButtons.forEach((b) => b.classList.remove('primary'));
        tb.classList.add('primary');
        updateGrid();
      };
      tabButtons.push(tb);
      tabsRow.appendChild(tb);
    }
    controls.appendChild(tabsRow);
    container.appendChild(controls);

    const grid = document.createElement('div');
    grid.className = 'grid-cards';
    container.appendChild(grid);

    const updateGrid = () => {
      grid.innerHTML = '';
      const q = searchQuery.toLowerCase().trim();

      const filtered = VEHICLES.filter((v) => {
        if (selectedCategory === 'electric') {
          if (!v.isElectric && !v.isHybrid) return false;
        } else if (selectedCategory !== 'all') {
          if (v.category !== selectedCategory) return false;
        }
        if (q) {
          const matchName = (v.name || '').toLowerCase().includes(q);
          const matchBrand = (v.brand || '').toLowerCase().includes(q);
          const matchFuel = (v.fuelType || '').toLowerCase().includes(q);
          if (!matchName && !matchBrand && !matchFuel) return false;
        }
        return true;
      });

      if (filtered.length === 0) {
        grid.innerHTML = `<div style="grid-column: 1 / -1; text-align: center; color: var(--muted); padding: 30px;">No vehicles match your search.</div>`;
        return;
      }

      for (const v of filtered) {
        const owned = player.ownedCars.includes(v.id);
        const active = player.activeCarId === v.id;
        const card = document.createElement('div');
        card.className = `item-card ${active ? 'active' : ''}`;
        card.style.display = 'flex';
        card.style.flexDirection = 'column';
        card.style.justifyContent = 'space-between';

        const fuelBadgeColor = v.isElectric ? '#00e5ff' : v.isHybrid ? '#10b981' : '#f59e0b';
        const imageTag = v.image
          ? `<div style="position:relative;height:120px;border-radius:10px;overflow:hidden;margin-bottom:8px;background:#0f172a;">
              <img src="${v.image}" alt="${v.name}" style="width:100%;height:100%;object-fit:cover;" onerror="this.style.display='none'"/>
              <span style="position:absolute;bottom:6px;right:6px;font-size:10px;font-weight:800;background:rgba(0,0,0,0.7);padding:2px 6px;border-radius:4px;color:${fuelBadgeColor};border:1px solid ${fuelBadgeColor}44">${v.fuelType}</span>
            </div>`
          : '';

        card.innerHTML = `
          <div>
            ${imageTag}
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:6px;margin-bottom:4px;">
              <div>
                <strong style="font-size:14px;color:#fff;">${v.name}</strong>
                <div style="font-size:11px;color:var(--muted);">${v.brand || ''} • ${v.category}</div>
              </div>
              <span style="font-size:13px;font-weight:800;color:var(--green);">${v.price === 0 ? 'FREE' : '$' + v.price.toLocaleString()}</span>
            </div>
            <div style="font-size:11px;color:var(--muted);line-height:1.35;margin-bottom:8px;" class="line-clamp-2">${v.description || ''}</div>
            <div style="display:grid;grid-template-columns:repeat(3, 1fr);gap:4px;background:rgba(255,255,255,0.03);padding:6px;border-radius:8px;font-size:11px;text-align:center;margin-bottom:10px;">
              <div><b style="color:#fff;">${v.hp || 200}</b><div style="font-size:9px;color:var(--muted);">HP</div></div>
              <div><b style="color:#fff;">${v.accelTime ? v.accelTime.replace(' 0-60', '') : v.accel}</b><div style="font-size:9px;color:var(--muted);">0-60</div></div>
              <div><b style="color:#fff;">${v.topSpeedMph}</b><div style="font-size:9px;color:var(--muted);">MPH</div></div>
            </div>
          </div>
          <div style="display:flex;flex-direction:column;gap:6px;">
            <button class="btn small primary" style="background:linear-gradient(135deg, #00e5ff, #0284c7);color:#020617;font-weight:800;" id="test-drive-${v.id}">
              🏎️ Test Drive Now
            </button>
            <button class="btn small ${owned ? '' : 'ghost'}" id="buy-equip-${v.id}">
              ${active ? 'Equipped in Garage' : owned ? 'Equip Vehicle' : `Purchase ($${v.price.toLocaleString()})`}
            </button>
          </div>
        `;

        card.querySelector(`#test-drive-${v.id}`).onclick = () => {
          this.closeModal();
          this.app.testDriveCar(v.id);
        };

        const buyBtn = card.querySelector(`#buy-equip-${v.id}`);
        if (active) {
          buyBtn.disabled = true;
        } else if (owned) {
          buyBtn.onclick = async () => {
            await this.app.selectCar(v.id);
            this.openModal('shop');
          };
        } else {
          buyBtn.onclick = async () => {
            await this.app.buyCar(v.id);
            this.openModal('shop');
          };
        }

        grid.appendChild(card);
      }
    };

    searchInput.oninput = (e) => {
      searchQuery = e.target.value;
      updateGrid();
    };

    updateGrid();
  }

  async renderMultiplayer(container) {
    const res = await fetch('/api/servers');
    const { servers } = await res.json();
    const room = this.app.network.currentRoom;

    const top = document.createElement('div');
    top.className = 'item-card';
    top.style.marginBottom = '16px';
    const inviteLink = room?.inviteCode ? `${location.origin}/?room=${room.inviteCode}#/game` : '';
    top.innerHTML = `
      <div><strong>Current Server:</strong> ${room?.name || 'Connecting...'} ${room?.inviteCode ? `(Invite Code: <code>${room.inviteCode}</code>)` : ''}</div>
      ${inviteLink ? `<div style="font-size:12px;color:var(--cyan)">Share Friend Invite URL: <input class="input-field" style="width:100%;margin-top:4px" readonly value="${inviteLink}" onclick="this.select()" /></div>` : ''}
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px">
        <button class="btn primary small" id="mp-create-priv">Create Private Friend Server</button>
        <input class="input-field" id="mp-join-code" placeholder="Enter Invite Code" style="width:160px" />
        <button class="btn small" id="mp-join-code-btn">Join Code</button>
      </div>
    `;
    container.appendChild(top);

    top.querySelector('#mp-create-priv').onclick = () => {
      this.app.network.createPrivateRoom();
      this.app.enterWorld();
    };
    top.querySelector('#mp-join-code-btn').onclick = () => {
      const code = top.querySelector('#mp-join-code').value.trim();
      if (code) {
        this.app.network.joinRoom(code);
        this.app.enterWorld();
      }
    };

    const grid = document.createElement('div');
    grid.className = 'grid-cards';
    for (const srv of servers) {
      const card = document.createElement('div');
      card.className = `item-card ${room?.id === srv.id ? 'active' : ''}`;
      card.innerHTML = `
        <strong>${srv.name}</strong>
        <div style="font-size:12px;color:var(--muted)">Players: ${srv.players}/${srv.maxPlayers} • Weather: ${srv.weather}</div>
      `;
      const btn = document.createElement('button');
      btn.className = 'btn small primary';
      btn.textContent = room?.id === srv.id ? 'Connected' : 'Join Server';
      btn.onclick = () => {
        this.app.network.joinRoom(srv.id);
        this.app.enterWorld();
      };
      card.appendChild(btn);
      grid.appendChild(card);
    }
    container.appendChild(grid);

    // Quick-Launch Activities & Active Lobbies
    const actTitle = document.createElement('h3');
    actTitle.textContent = 'World Activities & Street Races';
    actTitle.style.marginTop = '18px';
    container.appendChild(actTitle);

    const actGrid = document.createElement('div');
    actGrid.className = 'grid-cards';
    for (const ev of WORLD_EVENTS) {
      const card = document.createElement('div');
      card.className = 'item-card';
      card.innerHTML = `<strong>${ev.name}</strong><span class="badge">${ev.type.toUpperCase()}</span><div style="font-size:12px;color:var(--muted)">${ev.description}</div>`;
      const row = document.createElement('div');
      row.style.display = 'flex';
      row.style.gap = '6px';

      const goBtn = document.createElement('button');
      goBtn.className = 'btn small primary';
      goBtn.textContent = 'Race Now';
      goBtn.onclick = () => {
        this.closeModal();
        this.app.enterWorld();
        this.app.activities.beginCountdown(ev.id, null, null, this.app.physics);
      };

      const hostBtn = document.createElement('button');
      hostBtn.className = 'btn small';
      hostBtn.textContent = 'Host Lobby';
      hostBtn.onclick = () => {
        this.closeModal();
        this.app.enterWorld();
        this.app.activities.hostMultiplayerLobby(ev.id);
      };

      row.append(goBtn, hostBtn);
      card.appendChild(row);
      actGrid.appendChild(card);
    }
    container.appendChild(actGrid);
  }

  async renderLeaderboards(container) {
    const res = await fetch('/api/leaderboards');
    const data = await res.json();

    const makeTable = (title, headers, rows) => {
      const box = document.createElement('div');
      box.style.marginBottom = '18px';
      box.innerHTML = `<h3>${title}</h3>`;
      const tbl = document.createElement('table');
      tbl.className = 'table-list';
      tbl.innerHTML = `<thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead>`;
      const tb = document.createElement('tbody');
      if (rows.length === 0) {
        tb.innerHTML = `<tr><td colspan="${headers.length}" style="color:var(--muted)">No records yet — complete an event to set the first record!</td></tr>`;
      } else {
        rows.forEach((r, idx) => {
          const tr = document.createElement('tr');
          tr.innerHTML = r.map((c) => `<td>${c}</td>`).join('');
          tb.appendChild(tr);
        });
      }
      tbl.appendChild(tb);
      box.appendChild(tbl);
      container.appendChild(box);
    };

    makeTable(
      'Fastest Race & Time Trial Records',
      ['#', 'Driver', 'Event', 'Vehicle', 'Time'],
      data.fastestTimes.map((r, i) => [i + 1, r.username, r.event_id, VEHICLE_MAP[r.car_id]?.name || r.car_id, r.display_value])
    );

    makeTable(
      'Best Drift Scores',
      ['#', 'Driver', 'Event', 'Vehicle', 'Score'],
      data.bestDrifts.map((r, i) => [i + 1, r.username, r.event_id, VEHICLE_MAP[r.car_id]?.name || r.car_id, r.display_value])
    );

    makeTable(
      'Highest Driver Levels',
      ['#', 'Driver', 'Level', 'Vehicle', 'Bank'],
      data.highestLevels.map((r, i) => [i + 1, r.username, `Lv ${r.level}`, VEHICLE_MAP[r.car_id]?.name || r.car_id, `$${r.money.toLocaleString()}`])
    );
  }

  renderSettings(container) {
    const audio = this.app.audio;
    const card = document.createElement('div');
    card.className = 'garage-layout';

    const left = document.createElement('div');
    left.className = 'item-card';
    left.innerHTML = `
      <h3>Graphics, Controls &amp; World</h3>
      <label>Graphics Quality
        <select id="set-gfx" class="input-field" style="width:100%;margin-top:4px">
          <option value="high" ${this.settings.graphics === 'high' ? 'selected' : ''}>High (Shadows + Full Effects)</option>
          <option value="perf" ${this.settings.graphics === 'perf' ? 'selected' : ''}>Performance (Max FPS)</option>
        </select>
      </label>
      <label style="margin-top:8px">Steering &amp; Camera Sensitivity (<span id="sens-val">${this.settings.sensitivity.toFixed(1)}</span>)
        <input id="set-sens" type="range" min="0.5" max="2.0" step="0.1" value="${this.settings.sensitivity}" style="width:100%" />
      </label>
      <label style="margin-top:8px;display:flex;align-items:center;gap:8px">
        <input id="set-touch" type="checkbox" ${this.settings.touchControls ? 'checked' : ''} /> Show Mobile Touch Controls
      </label>
      <div style="margin-top:12px">
        <div style="font-size:12px;color:var(--muted);margin-bottom:6px">Server Time &amp; Weather</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button class="btn small" data-env="day">Day / Sunny</button>
          <button class="btn small" data-env="night">Night / Neon</button>
          <button class="btn small" data-env="rain">Storm Rain</button>
          <button class="btn small" data-env="fog">Dense Fog</button>
        </div>
      </div>
    `;

    const right = document.createElement('div');
    right.className = 'item-card';
    right.innerHTML = `<h3>Audio Mixers</h3>`;
    for (const [cat, label] of [
      ['master', 'Master Volume'],
      ['engine', 'Engine Audio'],
      ['sfx', 'Tires, Nitro & Crash SFX'],
      ['ambient', 'City & Police Sirens'],
      ['music', 'Menu Music']
    ]) {
      const cfg = audio.categories[cat];
      const row = document.createElement('div');
      row.style.marginBottom = '8px';
      row.innerHTML = `
        <div style="display:flex;justify-content:space-between;font-size:12px">
          <span>${label}</span>
          <label><input type="checkbox" data-mute="${cat}" ${cfg.muted ? 'checked' : ''} /> Mute</label>
        </div>
        <input type="range" min="0" max="1" step="0.05" value="${cfg.vol}" data-vol="${cat}" style="width:100%" />
      `;
      right.appendChild(row);
    }

    card.append(left, right);
    container.appendChild(card);

    left.querySelector('#set-gfx').onchange = (e) => {
      this.settings.graphics = e.target.value;
      this.app.world.setShadowsEnabled(this.settings.graphics === 'high');
    };
    left.querySelector('#set-sens').oninput = (e) => {
      this.settings.sensitivity = Number(e.target.value);
      left.querySelector('#sens-val').textContent = this.settings.sensitivity.toFixed(1);
    };
    left.querySelector('#set-touch').onchange = (e) => {
      this.settings.touchControls = e.target.checked;
      this.syncTouchVisibility();
    };
    left.querySelectorAll('[data-env]').forEach((b) => {
      b.onclick = () => {
        const mode = b.dataset.env;
        if (mode === 'day') this.app.network.setWorldEnv(12, 'sunny');
        if (mode === 'night') this.app.network.setWorldEnv(23, 'sunny');
        if (mode === 'rain') this.app.network.setWorldEnv(null, 'rain');
        if (mode === 'fog') this.app.network.setWorldEnv(null, 'fog');
      };
    });

    right.querySelectorAll('[data-vol]').forEach((el) => {
      el.oninput = (e) => audio.setCategory(e.target.dataset.vol, Number(e.target.value), undefined);
    });
    right.querySelectorAll('[data-mute]').forEach((el) => {
      el.onchange = (e) => audio.setCategory(e.target.dataset.mute, undefined, e.target.checked);
    });
  }

  renderPause(container) {
    const box = document.createElement('div');
    box.style.display = 'grid';
    box.style.gap = '10px';
    box.style.maxWidth = '420px';
    box.style.margin = '0 auto';

    const items = [
      ['Resume Driving', 'primary', () => this.closeModal()],
      ['Open Garage', '', () => this.openModal('garage')],
      ['Open Dealership', '', () => this.openModal('shop')],
      ['Multiplayer & Races', '', () => this.openModal('multiplayer')],
      ['Leaderboards', '', () => this.openModal('leaderboards')],
      ['Settings', '', () => this.openModal('settings')],
      ['Repair & Reset Car to Road', '', () => { this.app.physics.summonOrRecoverCar(); this.closeModal(); }],
      ['Return to Main Menu', 'danger', () => this.showMainMenu()]
    ];

    for (const [label, cls, fn] of items) {
      const b = document.createElement('button');
      b.className = `btn ${cls}`;
      b.textContent = label;
      b.onclick = fn;
      box.appendChild(b);
    }
    container.appendChild(box);
  }
}
