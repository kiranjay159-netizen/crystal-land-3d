import {
  CAR_OPTIONS,
  COINS_PER_STAR,
  DEFAULT_PROFILE,
  HOME_BG_OPTIONS,
  LOCATION_OPTIONS,
  STARS_PER_LEVEL,
  TOTAL_ROAD_METERS,
  type CameraMode,
  type DriveTelemetry,
  type FriendOption,
  type FriendRuntimeState,
  type GameScreen,
  type GearMode,
  type PlayerProfile,
} from './types';
import type { RoadPath } from './road';

export interface HudCallbacks {
  onStartDrive: () => void;
  onReturnHome: () => void;
  onRestartDrive: () => void;
  onResumeDrive: () => void;
  onOpenPause: () => void;
  onToggleControlsC: () => void;
  onSetGear: (gear: GearMode) => void;
  onCycleCamera: () => void;
  onToggleMic: () => void;
  onHorn: () => void;
  onAccelChange: (pressed: boolean) => void;
  onBrakeChange: (pressed: boolean) => void;
  onSteerChange: (value: number) => void;
  onProfileUpdate: (patch: Partial<PlayerProfile>) => void;
  onToggleFriend: (friendId: string) => void;
  onOpenShowroom: () => void;
  onPreviewCar: (carId: string) => void;
  onSelectShowroomCar: (carId: string) => void;
  onCloseShowroom: () => void;
  onBreakContinue: () => void;
  onBreakExit: () => void;
  onResetProgress: () => void;
  onClickSound: () => void;
}

export class HudController {
  private cb: HudCallbacks;
  private homeEl: HTMLElement;
  private driveEl: HTMLElement;
  private showroomEl: HTMLElement;
  private modalOverlay: HTMLElement;
  private modalContent: HTMLElement;
  private toastEl: HTMLElement;
  private coinPopEl: HTMLElement | null;
  private nameplatesEl: HTMLElement;

  // Dynamic HUD element refs
  private wheelEl: HTMLElement;
  private btnA: HTMLElement;
  private btnB: HTMLElement;
  private btnC: HTMLElement;
  private btnD: HTMLElement;
  private btnR: HTMLElement;
  private btnDriveMic: HTMLElement | null;
  private btnCamera: HTMLElement;
  private driveHintEl: HTMLElement;

  private miniMapCanvas: HTMLCanvasElement;
  private miniMapCtx: CanvasRenderingContext2D;

  private wheelDragging = false;
  private wheelPointerId = -1;
  private wheelStartX = 0;
  private currentTouchSteer = 0;
  private toastTimer = 0;
  private coinPopTimer = 0;
  private modalBackdropLocked = false;

  private profile: PlayerProfile = { ...DEFAULT_PROFILE };
  private friends: FriendOption[] = [];

  constructor(cb: HudCallbacks) {
    this.cb = cb;
    this.homeEl = document.getElementById('home-screen')!;
    this.driveEl = document.getElementById('drive-hud')!;
    this.showroomEl = document.getElementById('showroom-overlay')!;
    this.modalOverlay = document.getElementById('modal-overlay')!;
    this.modalContent = document.getElementById('modal-content')!;
    this.toastEl = document.getElementById('toast-banner')!;
    this.coinPopEl = document.getElementById('coin-pop-float');
    this.nameplatesEl = document.getElementById('friend-nameplates')!;

    this.wheelEl = document.getElementById('steering-wheel')!;
    this.btnA = document.getElementById('btn-accel-a')!;
    this.btnB = document.getElementById('btn-brake-b')!;
    this.btnC = document.getElementById('btn-brake-c')!;
    this.btnD = document.getElementById('btn-gear-d')!;
    this.btnR = document.getElementById('btn-gear-r')!;
    this.btnDriveMic = document.getElementById('btn-drive-mic');
    this.btnCamera = document.getElementById('btn-camera')!;
    this.driveHintEl = document.getElementById('controls-hint')!;

    this.miniMapCanvas = document.getElementById('minimap-canvas') as HTMLCanvasElement;
    this.miniMapCtx = this.miniMapCanvas.getContext('2d')!;

    if (window.matchMedia?.('(pointer: coarse)').matches) {
      this.driveHintEl.textContent = 'Tap C to turn Driving Controls ON, then hold A';
    }

    this.bindHomeEvents();
    this.bindDriveEvents();
  }

  public syncProfileAndFriends(profile: PlayerProfile, friends: FriendOption[]): void {
    this.profile = profile;
    this.friends = friends;
    const connectedCount = friends.filter((f) => f.connected).length + 1;

    document.querySelectorAll('.js-player-name').forEach((el) => (el.textContent = profile.name));
    document.querySelectorAll('.js-player-level').forEach((el) => (el.textContent = `Lv.${profile.level}`));
    document.querySelectorAll('.js-coins-val').forEach((el) => (el.textContent = String(profile.coins)));
    document.querySelectorAll('.js-stars-val').forEach((el) => (el.textContent = String(profile.stars)));

    const slotsEl = document.getElementById('drive-players-count');
    if (slotsEl) slotsEl.textContent = `${connectedCount}/4`;

    const sfxBtn = document.getElementById('btn-top-sfx');
    if (sfxBtn) sfxBtn.classList.toggle('is-muted', !profile.sfxEnabled);
    const musBtn = document.getElementById('btn-top-music');
    if (musBtn) musBtn.classList.toggle('is-muted', !profile.musicEnabled);

    const statusText = document.getElementById('home-status-sub');
    if (statusText) {
      const names = friends.filter((f) => f.connected).map((f) => f.name).join(', ');
      statusText.textContent = names
        ? `Connected (${connectedCount}/4): ${names}`
        : 'Enjoy the game with your friends...';
    }
  }

  public setScreen(screen: GameScreen): void {
    this.homeEl.classList.toggle('hidden', screen !== 'title');
    this.driveEl.classList.toggle('hidden', screen !== 'playing' && screen !== 'paused' && screen !== 'finished');
    this.showroomEl.classList.toggle('hidden', screen !== 'showroom');
    if (screen === 'title' || screen === 'playing' || screen === 'showroom') {
      this.closeModal();
    }
  }

  public renderShowroom(
    previewCarId: string,
    selectedCarId: string,
    thumbnails: Record<string, string>
  ): void {
    const previewCar = CAR_OPTIONS.find((c) => c.id === previewCarId) ?? CAR_OPTIONS[0];
    const isEquipped = previewCar.id === selectedCarId;

    const titleEl = document.getElementById('showroom-car-title');
    const colorEl = document.getElementById('showroom-car-color');
    const statsEl = document.getElementById('showroom-car-stats');
    const selectBtn = document.getElementById('btn-showroom-select');
    const cardsEl = document.getElementById('showroom-cards');

    if (titleEl) titleEl.textContent = previewCar.name;
    if (colorEl) {
      colorEl.innerHTML = `<span class="sr-dot" style="background:${previewCar.swatch}"></span>${previewCar.colorName} • ${previewCar.model.toUpperCase()}`;
    }
    if (statsEl) {
      statsEl.innerHTML = `
        <span>⚡ Speed: <strong>${previewCar.topSpeedKmh} km/h</strong></span>
        <span>🚀 Accel: <strong>${Math.round(previewCar.accel * 5)}%</strong></span>
        <span>🏔️ Off-Road: <strong>${previewCar.offroadRating}%</strong></span>
      `;
    }
    if (selectBtn) {
      selectBtn.textContent = isEquipped ? '✓ SELECTED — BACK HOME' : 'SELECT THIS CAR';
      selectBtn.classList.toggle('is-equipped', isEquipped);
    }
    if (cardsEl) {
      cardsEl.innerHTML = CAR_OPTIONS.map((c) => {
        const isPrev = c.id === previewCarId;
        const isSel = c.id === selectedCarId;
        const thumbSrc = thumbnails[c.id] || '';
        return `
          <button class="sr-car-card ${isPrev ? 'is-preview' : ''} ${isSel ? 'is-active' : ''}" data-sr-car="${c.id}">
            <div class="sr-thumb-wrap">
              ${
                thumbSrc
                  ? `<img src="${thumbSrc}" alt="${c.name}" />`
                  : `<div class="sr-thumb-fallback" style="background:${c.swatch}"></div>`
              }
              <span class="sr-color-chip" style="background:${c.swatch}"></span>
              ${isSel ? '<span class="sr-active-badge">ACTIVE</span>' : ''}
            </div>
            <strong>${c.name}</strong>
            <span>${c.colorName}</span>
          </button>
        `;
      }).join('');

      cardsEl.querySelectorAll('[data-sr-car]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const cid = (btn as HTMLElement).dataset.srCar!;
          this.cb.onClickSound();
          if (cid === previewCarId) {
            this.cb.onSelectShowroomCar(cid);
          } else {
            this.cb.onPreviewCar(cid);
          }
        });
      });
    }
  }

  public showToast(msg: string, durationMs = 2400): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.add('show');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.remove('show');
    }, durationMs);
  }

  public showCoinCollectPop(amount: number): void {
    if (!this.coinPopEl) return;
    this.coinPopEl.textContent = `+${amount} 🪙`;
    this.coinPopEl.classList.remove('is-popping');
    void this.coinPopEl.offsetWidth;
    this.coinPopEl.classList.add('is-popping');
    window.clearTimeout(this.coinPopTimer);
    this.coinPopTimer = window.setTimeout(() => {
      this.coinPopEl?.classList.remove('is-popping');
    }, 850);
  }

  public updateTelemetry(t: DriveTelemetry, road: RoadPath, friendsRuntime: FriendRuntimeState[]): void {
    const mins = Math.floor(t.elapsedSec / 60);
    const secs = Math.floor(t.elapsedSec % 60);
    const timeStr = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    const topTime = document.getElementById('drive-top-time');
    const botTime = document.getElementById('drive-bottom-time');
    if (topTime) topTime.textContent = timeStr;
    if (botTime) botTime.textContent = timeStr;

    const homeTime = document.getElementById('home-clock');
    if (homeTime) {
      const hrs = Math.floor(t.elapsedSec / 3600);
      homeTime.textContent = `${String(hrs).padStart(2, '0')}:${timeStr}`;
    }

    const distKm = (t.distanceM / 1000).toFixed(2);
    const remKm = (t.remainingM / 1000).toFixed(2);
    const distEl = document.getElementById('hud-distance');
    const remEl = document.getElementById('hud-remaining');
    const fuelEl = document.getElementById('hud-fuel');
    const consEl = document.getElementById('hud-consumption');
    const fuelFill = document.getElementById('hud-fuel-bar-fill');
    const speedEl = document.getElementById('hud-speed');
    const phaseEl = document.getElementById('hud-phase-badge');

    if (distEl) distEl.textContent = `${distKm} / 3.0 km`;
    if (remEl) remEl.textContent = `${remKm} km left`;
    const lvlStarsEl = document.getElementById('hud-level-stars');
    if (lvlStarsEl) lvlStarsEl.textContent = `Lv.${t.level} • ⭐ ${t.stars}`;
    if (fuelEl) fuelEl.textContent = `${Math.round(t.fuelPct)}%`;
    if (consEl) consEl.textContent = `${t.consumptionLph.toFixed(1)} L/h`;
    if (fuelFill) {
      fuelFill.style.width = `${Math.max(0, Math.min(100, t.fuelPct))}%`;
      fuelFill.style.background =
        t.fuelPct < 20 ? '#ef4444' : t.fuelPct < 45 ? '#f59e0b' : 'linear-gradient(90deg,#22c55e,#86efac)';
    }
    if (speedEl) speedEl.textContent = `${Math.round(Math.abs(t.speedKmh))} km/h`;
    if (phaseEl) {
      let zoneLabel = 'VILLAGE • ROAD';
      if (t.zoneType === 'bridge') {
        zoneLabel = 'BRIDGE';
      } else if (t.zoneType === 'city') {
        zoneLabel = t.nightFactor > 0.5 ? 'CITY • NIGHT' : 'CITY • PAVED';
      } else if (t.surfaceType === 'dirt') {
        zoneLabel = 'VILLAGE • DIRT';
      } else if (t.surfaceType === 'grass') {
        zoneLabel = 'VILLAGE • OFF-ROAD';
      }
      phaseEl.textContent = zoneLabel;
      phaseEl.classList.toggle('is-night', t.zoneType === 'city');
      phaseEl.classList.toggle('is-offroad', t.zoneType === 'village' && (t.surfaceType === 'dirt' || t.surfaceType === 'grass'));
    }

    this.btnC.classList.toggle('is-active', t.controlsOn);
    const cBadge = document.getElementById('c-state-badge');
    if (cBadge) cBadge.textContent = t.controlsOn ? 'ON' : 'OFF';

    this.btnA.classList.toggle('is-locked', !t.controlsOn);
    this.btnA.classList.toggle('is-pressed', t.isAccelerating);
    this.btnB.classList.toggle('is-pressed', t.isBraking && t.controlsOn);
    this.btnD.classList.toggle('is-selected', t.gear === 'D');
    this.btnR.classList.toggle('is-selected', t.gear === 'R');
    this.btnDriveMic?.classList.toggle('is-mic-on', t.micOn);

    const camLabel: Record<CameraMode, string> = { third: '3P', first: '1P', front: 'FR' };
    const camBadge = document.getElementById('cam-mode-badge');
    if (camBadge) camBadge.textContent = camLabel[t.cameraMode];

    this.driveHintEl.classList.toggle('hidden', t.controlsOn || t.screen !== 'playing');

    this.wheelEl.style.transform = `rotate(${(t.steerAngle * 135).toFixed(1)}deg)`;
    this.wheelEl.classList.toggle('is-steering', Math.abs(t.steerAngle) > 0.06 || this.wheelDragging);

    if (t.screen === 'playing' || t.screen === 'paused') {
      this.drawMiniMap(road, t.distanceM, t.laneX, friendsRuntime);
      this.updateNameplates(friendsRuntime);
    } else {
      this.nameplatesEl.innerHTML = '';
    }
  }

  private drawMiniMap(
    road: RoadPath,
    playerDistM: number,
    playerLaneX: number,
    friends: FriendRuntimeState[]
  ): void {
    const ctx = this.miniMapCtx;
    const w = this.miniMapCanvas.width;
    const h = this.miniMapCanvas.height;

    ctx.clearRect(0, 0, w, h);

    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#0f2942');
    grad.addColorStop(0.5, '#1e4d38');
    grad.addColorStop(1, '#265c3e');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    const toMapX = (wx: number) => w * 0.5 + wx * 0.42;
    const toMapY = (s: number) => h - 14 - (s / TOTAL_ROAD_METERS) * (h - 28);

    ctx.beginPath();
    for (let s = 0; s <= TOTAL_ROAD_METERS; s += 60) {
      const pt = road.getPoint(s);
      const mx = toMapX(pt.x);
      const my = toMapY(s);
      if (s === 0) ctx.moveTo(mx, my);
      else ctx.lineTo(mx, my);
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.88)';
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.stroke();

    const midPt = road.getPoint(1500);
    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    ctx.arc(toMapX(midPt.x), toMapY(1500), 3.5, 0, Math.PI * 2);
    ctx.fill();

    const endPt = road.getPoint(TOTAL_ROAD_METERS);
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(toMapX(endPt.x), toMapY(TOTAL_ROAD_METERS), 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    for (const f of friends) {
      const fpt = road.getPoint(f.distanceM);
      const fx = toMapX(fpt.x + f.laneX);
      const fy = toMapY(f.distanceM);
      ctx.fillStyle = f.isLeader ? '#f59e0b' : '#22c55e';
      ctx.beginPath();
      ctx.arc(fx, fy, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }

    const ppt = road.getPoint(playerDistM);
    const px = Math.max(8, Math.min(w - 8, toMapX(ppt.x + playerLaneX)));
    const py = toMapY(playerDistM);
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(px, py, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  private updateNameplates(friends: FriendRuntimeState[]): void {
    const visible = friends
      .filter((f) => f.visible)
      .sort((a, b) => a.distanceM - b.distanceM);
    const placed: Array<{ x: number; y: number }> = [];
    let html = '';
    for (const f of visible) {
      let y = f.screenY;
      for (const prev of placed) {
        if (Math.abs(f.screenX - prev.x) < 105 && Math.abs(y - prev.y) < 30) {
          y = prev.y - 30;
        }
      }
      if (y < 46) continue;
      placed.push({ x: f.screenX, y });
      html += `<div class="friend-plate" style="left:${f.screenX.toFixed(0)}px;top:${y.toFixed(0)}px;">
        ${f.isLeader ? '<span class="plate-crown">👑</span>' : ''}<span>${f.name}</span>
      </div>`;
    }
    this.nameplatesEl.innerHTML = html;
  }

  private bindHomeEvents(): void {
    const click = (id: string, fn: () => void) => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener('click', () => {
          this.cb.onClickSound();
          fn();
        });
      }
    };

    click('btn-start-main', () => this.cb.onStartDrive());

    click('btn-top-sfx', () => {
      this.cb.onProfileUpdate({ sfxEnabled: !this.profile.sfxEnabled });
      this.showToast(`Sound Effects ${!this.profile.sfxEnabled ? 'OFF' : 'ON'}`);
    });
    click('btn-top-music', () => {
      this.cb.onProfileUpdate({ musicEnabled: !this.profile.musicEnabled });
      this.showToast(`Background Music ${!this.profile.musicEnabled ? 'OFF' : 'ON'}`);
    });
    click('btn-top-settings', () => this.openSettingsModal(false));
    click('btn-top-power', () => this.openExitResetModal());

    click('btn-left-coin', () => this.openCoinInfoModal());
    click('btn-left-label', () => this.openProfileModal());
    click('btn-bg-change', () => this.openBgModal());

    click('btn-right-settings', () => this.openProfileModal());
    click('btn-right-car', () => this.cb.onOpenShowroom());
    click('btn-right-place', () => this.openLocationsModal());

    // Showroom buttons
    click('btn-showroom-back', () => this.cb.onCloseShowroom());
    click('btn-showroom-select', () => {
      const activePreview = document.querySelector('.sr-car-card.is-preview') as HTMLElement | null;
      const cid = activePreview?.dataset.srCar ?? this.profile.selectedCarId;
      this.cb.onSelectShowroomCar(cid);
    });

    this.modalOverlay.addEventListener('click', (e) => {
      if (e.target === this.modalOverlay && !this.modalBackdropLocked) {
        this.cb.onClickSound();
        this.closeModal();
      }
    });
  }

  private bindDriveEvents(): void {
    const setAccel = (down: boolean) => this.cb.onAccelChange(down);
    this.btnA.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.btnA.setPointerCapture?.(e.pointerId);
      setAccel(true);
    });
    const endAccel = () => setAccel(false);
    this.btnA.addEventListener('pointerup', endAccel);
    this.btnA.addEventListener('pointercancel', endAccel);
    this.btnA.addEventListener('lostpointercapture', endAccel);

    const setBrake = (down: boolean) => this.cb.onBrakeChange(down);
    this.btnB.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.btnB.setPointerCapture?.(e.pointerId);
      setBrake(true);
    });
    const endBrake = () => setBrake(false);
    this.btnB.addEventListener('pointerup', endBrake);
    this.btnB.addEventListener('pointercancel', endBrake);
    this.btnB.addEventListener('lostpointercapture', endBrake);

    this.btnC.addEventListener('click', () => this.cb.onToggleControlsC());
    this.btnD.addEventListener('click', () => this.cb.onSetGear('D'));
    this.btnR.addEventListener('click', () => this.cb.onSetGear('R'));

    this.wheelEl.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.wheelDragging = true;
      this.wheelPointerId = e.pointerId;
      this.wheelStartX = e.clientX;
      this.wheelEl.setPointerCapture?.(e.pointerId);
      const rect = this.wheelEl.getBoundingClientRect();
      const relX = (e.clientX - (rect.left + rect.width * 0.5)) / (rect.width * 0.5);
      if (Math.abs(relX) > 0.35) {
        this.currentTouchSteer = Math.max(-1, Math.min(1, relX * 0.85));
        this.cb.onSteerChange(this.currentTouchSteer);
      }
    });
    this.wheelEl.addEventListener('pointermove', (e) => {
      if (!this.wheelDragging || e.pointerId !== this.wheelPointerId) return;
      const rect = this.wheelEl.getBoundingClientRect();
      const dragRange = Math.max(56, rect.width * 0.44);
      const dx = e.clientX - this.wheelStartX;
      this.currentTouchSteer = Math.max(-1, Math.min(1, dx / dragRange));
      this.cb.onSteerChange(this.currentTouchSteer);
    });
    const endWheel = () => {
      if (!this.wheelDragging) return;
      this.wheelDragging = false;
      this.wheelPointerId = -1;
      this.currentTouchSteer = 0;
      this.cb.onSteerChange(0);
    };
    this.wheelEl.addEventListener('pointerup', endWheel);
    this.wheelEl.addEventListener('pointercancel', endWheel);
    this.wheelEl.addEventListener('lostpointercapture', endWheel);

    document.getElementById('btn-three-dot')?.addEventListener('click', () => {
      this.cb.onClickSound();
      this.cb.onOpenPause();
      this.openThreeDotMenu();
    });
    document.getElementById('btn-drive-menu')?.addEventListener('click', () => {
      this.cb.onClickSound();
      this.cb.onOpenPause();
      this.openThreeDotMenu();
    });
    document.getElementById('btn-drive-home')?.addEventListener('click', () => {
      this.cb.onClickSound();
      this.cb.onReturnHome();
    });
    document.getElementById('btn-drive-resume')?.addEventListener('click', () => {
      this.cb.onClickSound();
      this.cb.onResumeDrive();
      this.showToast('Driving Resumed');
    });
    this.btnDriveMic?.addEventListener('click', () => this.cb.onToggleMic());
    this.btnCamera.addEventListener('click', () => this.cb.onCycleCamera());
    document.getElementById('btn-horn')?.addEventListener('click', () => this.cb.onHorn());
  }

  private openModal(html: string, wide = false, lockBackdrop = false): void {
    this.modalBackdropLocked = lockBackdrop;
    this.modalContent.classList.toggle('is-wide', wide);
    this.modalContent.innerHTML = html;
    this.modalOverlay.classList.remove('hidden');
  }

  public closeModal(): void {
    this.modalBackdropLocked = false;
    this.modalOverlay.classList.add('hidden');
    this.modalContent.classList.remove('is-wide');
    this.modalContent.innerHTML = '';
  }

  private openCoinInfoModal(): void {
    const coinsToNextStar = COINS_PER_STAR - (this.profile.coins % COINS_PER_STAR);
    const starsToNextLevel = STARS_PER_LEVEL - (this.profile.stars % STARS_PER_LEVEL);
    this.openModal(`
      <div class="modal-header">
        <h2>🪙 Coin Balance</h2>
        <button class="modal-close" id="m-close">✕</button>
      </div>
      <div class="modal-body">
        <div class="stat-row">
          <div class="stat-box"><span>Saved Coins</span><strong>🪙 ${this.profile.coins}</strong></div>
          <div class="stat-box"><span>Stars</span><strong>⭐ ${this.profile.stars}</strong></div>
          <div class="stat-box"><span>Level</span><strong>Lv.${this.profile.level}</strong></div>
        </div>
        <p class="sub-txt" style="margin-bottom:14px;text-align:center;">
          Collect golden coins on the road while driving to earn coins.<br/>
          ${COINS_PER_STAR} Coins = 1 Star (${coinsToNextStar} more 🪙) • ${STARS_PER_LEVEL} Stars = 1 Level (${starsToNextLevel} more ⭐)
        </p>
        <button class="primary-btn" id="m-coin-ok">Close</button>
      </div>
    `);
    document.getElementById('m-close')?.addEventListener('click', () => this.closeModal());
    document.getElementById('m-coin-ok')?.addEventListener('click', () => this.closeModal());
  }

  private openProfileModal(): void {
    const coinsToNextStar = COINS_PER_STAR - (this.profile.coins % COINS_PER_STAR);
    const starsToNextLevel = STARS_PER_LEVEL - (this.profile.stars % STARS_PER_LEVEL);
    this.openModal(`
      <div class="modal-header">
        <h2>Player Profile</h2>
        <button class="modal-close" id="m-close">✕</button>
      </div>
      <div class="modal-body">
        <label class="field-label">Driver Name</label>
        <input id="input-profile-name" class="text-input" type="text" maxlength="16" value="${this.profile.name}" />
        <div class="stat-row">
          <div class="stat-box"><span>Level</span><strong>Lv.${this.profile.level}</strong></div>
          <div class="stat-box"><span>Coins</span><strong>🪙 ${this.profile.coins}</strong></div>
          <div class="stat-box"><span>Stars</span><strong>⭐ ${this.profile.stars}</strong></div>
        </div>
        <p class="sub-txt" style="margin-bottom:12px;text-align:center;">
          ${COINS_PER_STAR} Coins = 1 Star (${coinsToNextStar} more 🪙) • ${STARS_PER_LEVEL} Stars = 1 Level (${starsToNextLevel} more ⭐)
        </p>
        <button class="primary-btn" id="m-save-profile">Save Profile</button>
      </div>
    `);
    document.getElementById('m-close')?.addEventListener('click', () => this.closeModal());
    document.getElementById('m-save-profile')?.addEventListener('click', () => {
      const inp = document.getElementById('input-profile-name') as HTMLInputElement;
      const name = (inp?.value || '').trim().slice(0, 16) || 'JayaYT';
      this.cb.onProfileUpdate({ name });
      this.closeModal();
      this.showToast(`Profile updated: ${name}`);
    });
  }

  private openFriendsModal(): void {
    const render = () => {
      const connectedCount = this.friends.filter((f) => f.connected).length + 1;
      const rows = this.friends
        .map(
          (f) => `
        <div class="friend-row">
          <div>
            <strong>${f.name} ${f.isLeader ? '👑' : ''}</strong>
            <div class="sub-txt">${f.connected ? `Connected • ${f.pingMs}ms` : 'Offline • Invite to Group'}</div>
          </div>
          <button class="friend-toggle-btn ${f.connected ? 'is-joined' : ''}" data-fid="${f.id}">
            ${f.connected ? 'Connected ✓' : 'Join Friend'}
          </button>
        </div>`
        )
        .join('');

      this.openModal(`
        <div class="modal-header">
          <h2>Multiplayer Group (${connectedCount}/4)</h2>
          <button class="modal-close" id="m-close">✕</button>
        </div>
        <div class="modal-body">
          <p class="sub-txt" style="margin-bottom:10px;">Connected friends drive alongside you on the 3 km road, appear on the mini-map, and can use voice chat.</p>
          <div class="card-list">${rows}</div>
        </div>
      `);
      document.getElementById('m-close')?.addEventListener('click', () => this.closeModal());
      this.modalContent.querySelectorAll('[data-fid]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.cb.onClickSound();
          this.cb.onToggleFriend((btn as HTMLElement).dataset.fid!);
          render();
        });
      });
    };
    render();
  }

  /**
   * Direct Picture-Grid Location Selection:
   * Shows all 6 Nepalese locations directly with their preview pictures.
   * Clicking any location's picture immediately selects it with consistent appearance.
   */
  private openLocationsModal(): void {
    const cards = LOCATION_OPTIONS.map((loc) => {
      const selected = loc.id === this.profile.selectedLocationId;
      return `
        <button class="loc-pic-card ${selected ? 'is-selected' : ''}" data-loc="${loc.id}">
          <div class="loc-pic-wrap">
            <img src="${loc.image}" alt="${loc.name}" loading="eager" />
            <span class="loc-pic-badge">${selected ? 'SELECTED' : 'CHOOSE'}</span>
          </div>
          <div class="loc-pic-meta">
            <strong>${loc.name}</strong>
            <span>${loc.region}</span>
          </div>
        </button>
      `;
    }).join('');
    this.openModal(
      `
      <div class="modal-header">
        <h2>Choose Location (Tap a Picture)</h2>
        <button class="modal-close" id="m-close">✕</button>
      </div>
      <div class="modal-body">
        <div class="loc-pic-grid">${cards}</div>
      </div>
    `,
      true
    );
    document.getElementById('m-close')?.addEventListener('click', () => this.closeModal());
    this.modalContent.querySelectorAll('[data-loc]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const locId = (btn as HTMLElement).dataset.loc!;
        this.cb.onClickSound();
        this.cb.onProfileUpdate({ selectedLocationId: locId });
        this.closeModal();
        const found = LOCATION_OPTIONS.find((x) => x.id === locId);
        this.showToast(`Location set to ${found?.name ?? 'Himalayan Pass'}!`);
      });
    });
  }

  private openBgModal(): void {
    const cards = HOME_BG_OPTIONS.map((bg) => {
      const selected = bg.id === this.profile.selectedBgId;
      return `
        <button class="option-card ${selected ? 'is-selected' : ''}" data-bg="${bg.id}">
          <span class="car-swatch" style="background:linear-gradient(180deg,${bg.zenith},${bg.horizon})"></span>
          <div class="opt-info">
            <strong>${bg.name}</strong>
            <span>Live 3D Home Backdrop</span>
          </div>
          <span class="opt-tag">${selected ? 'ACTIVE' : 'APPLY'}</span>
        </button>
      `;
    }).join('');
    this.openModal(`
      <div class="modal-header">
        <h2>Background Change</h2>
        <button class="modal-close" id="m-close">✕</button>
      </div>
      <div class="modal-body card-list">${cards}</div>
    `);
    document.getElementById('m-close')?.addEventListener('click', () => this.closeModal());
    this.modalContent.querySelectorAll('[data-bg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const bgId = (btn as HTMLElement).dataset.bg!;
        this.cb.onClickSound();
        this.cb.onProfileUpdate({ selectedBgId: bgId });
        this.closeModal();
        const found = HOME_BG_OPTIONS.find((x) => x.id === bgId);
        this.showToast(`Background: ${found?.name}`);
      });
    });
  }

  /** 15-minute Game Time Reminder modal with exact required message and Continue / Exit Game buttons */
  public openBreakReminderModal(): void {
    this.openModal(
      `
      <div class="modal-header">
        <h2>⏰ Healthy Break Reminder</h2>
      </div>
      <div class="modal-body">
        <p class="reminder-copy">
          You have been playing for a long time. Please take a break, avoid unnecessary gaming, and pay attention to your studies and other important activities.
        </p>
        <div class="menu-stack" style="margin-top:16px;">
          <button class="menu-item-btn is-green" id="m-break-continue">Continue</button>
          <button class="menu-item-btn is-red" id="m-break-exit">Exit Game</button>
        </div>
      </div>
    `,
      false,
      true
    );
    document.getElementById('m-break-continue')?.addEventListener('click', () => {
      this.cb.onClickSound();
      this.cb.onBreakContinue();
    });
    document.getElementById('m-break-exit')?.addEventListener('click', () => {
      this.cb.onClickSound();
      this.cb.onBreakExit();
    });
  }

  public openThreeDotMenu(): void {
    this.openModal(`
      <div class="modal-header">
        <h2>Game Menu</h2>
        <button class="modal-close" id="m-close">✕</button>
      </div>
      <div class="modal-body menu-stack">
        <button class="menu-item-btn is-green" id="m-resume">Resume Game</button>
        <button class="menu-item-btn is-blue" id="m-restart">Restart Game</button>
        <button class="menu-item-btn is-amber" id="m-home">Return Home</button>
        <button class="menu-item-btn" id="m-settings">Game Settings</button>
        <button class="menu-item-btn is-red" id="m-exit">Exit Game</button>
      </div>
    `);
    document.getElementById('m-close')?.addEventListener('click', () => {
      this.closeModal();
      this.cb.onResumeDrive();
    });
    document.getElementById('m-resume')?.addEventListener('click', () => {
      this.closeModal();
      this.cb.onResumeDrive();
    });
    document.getElementById('m-restart')?.addEventListener('click', () => {
      this.closeModal();
      this.cb.onRestartDrive();
    });
    document.getElementById('m-home')?.addEventListener('click', () => {
      this.closeModal();
      this.cb.onReturnHome();
    });
    document.getElementById('m-settings')?.addEventListener('click', () => this.openSettingsModal(true));
    document.getElementById('m-exit')?.addEventListener('click', () => {
      this.closeModal();
      this.cb.onReturnHome();
      this.showToast('Returned to Crystal Land 3D Home');
    });
  }

  private openSettingsModal(fromDrive: boolean): void {
    this.openModal(`
      <div class="modal-header">
        <h2>Game Settings</h2>
        <button class="modal-close" id="m-close">✕</button>
      </div>
      <div class="modal-body menu-stack">
        <button class="menu-item-btn" id="m-toggle-sfx">Sound Effects: ${this.profile.sfxEnabled ? 'ON' : 'OFF'}</button>
        <button class="menu-item-btn" id="m-toggle-music">Background Music: ${this.profile.musicEnabled ? 'ON' : 'OFF'}</button>
        <button class="menu-item-btn" id="m-toggle-qual">Graphics Quality: ${this.profile.quality.toUpperCase()}</button>
        <button class="primary-btn" id="m-done">Done</button>
      </div>
    `);
    const finish = () => {
      if (fromDrive) this.openThreeDotMenu();
      else this.closeModal();
    };
    document.getElementById('m-close')?.addEventListener('click', finish);
    document.getElementById('m-done')?.addEventListener('click', finish);
    document.getElementById('m-toggle-sfx')?.addEventListener('click', () => {
      this.cb.onProfileUpdate({ sfxEnabled: !this.profile.sfxEnabled });
      this.openSettingsModal(fromDrive);
    });
    document.getElementById('m-toggle-music')?.addEventListener('click', () => {
      this.cb.onProfileUpdate({ musicEnabled: !this.profile.musicEnabled });
      this.openSettingsModal(fromDrive);
    });
    document.getElementById('m-toggle-qual')?.addEventListener('click', () => {
      this.cb.onProfileUpdate({ quality: this.profile.quality === 'high' ? 'medium' : 'high' });
      this.openSettingsModal(fromDrive);
    });
  }

  private openExitResetModal(): void {
    this.openModal(`
      <div class="modal-header">
        <h2>System Options</h2>
        <button class="modal-close" id="m-close">✕</button>
      </div>
      <div class="modal-body menu-stack">
        <button class="menu-item-btn is-red" id="m-reset">Reset Saved Progress</button>
        <button class="primary-btn" id="m-cancel">Keep Playing</button>
      </div>
    `);
    document.getElementById('m-close')?.addEventListener('click', () => this.closeModal());
    document.getElementById('m-cancel')?.addEventListener('click', () => this.closeModal());
    document.getElementById('m-reset')?.addEventListener('click', () => {
      this.cb.onResetProgress();
      this.closeModal();
      this.showToast('Progress reset to Lv.1');
    });
  }

  public pulseCurrencyLabels(): void {
    document.querySelectorAll('.currency-pill, .js-coin-chip, .js-star-chip').forEach((el) => {
      el.classList.remove('is-reward-pop');
      void (el as HTMLElement).offsetWidth;
      el.classList.add('is-reward-pop');
    });
  }

  public openFinishModal(
    elapsedSec: number,
    fuelPct: number,
    coinsWon: number,
    starsWon: number,
    totalCoins: number,
    totalStars: number,
    level: number
  ): void {
    const mins = Math.floor(elapsedSec / 60);
    const secs = Math.floor(elapsedSec % 60);
    const timeStr = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    this.openModal(`
      <div class="modal-header">
        <h2>🏆 You Win! 3.0 KM Complete!</h2>
      </div>
      <div class="modal-body">
        <p class="sub-txt" style="text-align:center;margin-bottom:10px;">
          You conquered the Nepalese Himalayan Village &amp; City Route!
        </p>
        <div class="finish-reward-banner">
          <span>🪙 Coins: <strong>${totalCoins}</strong> (+${coinsWon})</span>
          <span>⭐ Stars: <strong>${totalStars}</strong> (+${starsWon})</span>
          <span>🏆 <strong>Lv.${level}</strong></span>
        </div>
        <div class="stat-row">
          <div class="stat-box"><span>Score</span><strong>3,000 m</strong></div>
          <div class="stat-box"><span>Time</span><strong>${timeStr}</strong></div>
          <div class="stat-box"><span>Fuel Left</span><strong>${Math.round(fuelPct)}%</strong></div>
        </div>
        <div class="menu-stack" style="margin-top:14px;">
          <button class="menu-item-btn is-green" id="m-finish-again">Drive Again</button>
          <button class="menu-item-btn is-amber" id="m-finish-home">Return Home</button>
        </div>
      </div>
    `);
    document.getElementById('m-finish-again')?.addEventListener('click', () => {
      this.closeModal();
      this.cb.onRestartDrive();
    });
    document.getElementById('m-finish-home')?.addEventListener('click', () => {
      this.closeModal();
      this.cb.onReturnHome();
    });
  }
}
