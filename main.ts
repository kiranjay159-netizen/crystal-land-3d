import * as THREE from 'three';
import { loadState, saveState, registerAutoSave } from '@pillowfort/web-kit/platform';
import {
  BREAK_REMINDER_SECONDS,
  CAR_OPTIONS,
  COINS_PER_STAR,
  DEFAULT_FRIENDS,
  DEFAULT_PROFILE,
  HOME_BG_OPTIONS,
  LOCATION_OPTIONS,
  STARS_PER_LEVEL,
  TOTAL_ROAD_METERS,
  type CameraMode,
  type DriveTelemetry,
  type FriendOption,
  type GameScreen,
  type GearMode,
  type PlayerProfile,
} from './types';
import { GameAudio } from './audio';
import { GameWorld } from './world';
import { HudController } from './hud';

const SAVE_KEY = 'crystal_land_3d_profile_v1';

class CrystalLandGame {
  private world: GameWorld;
  private audio: GameAudio;
  private hud: HudController;
  private timer = new THREE.Timer();

  private profile: PlayerProfile = { ...DEFAULT_PROFILE };
  private friends: FriendOption[] = DEFAULT_FRIENDS.map((f) => ({ ...f }));

  private screen: GameScreen = 'title';
  private controlsOn = false;
  private gear: GearMode = 'D';
  private cameraMode: CameraMode = 'third';
  private micOn = false;
  private elapsedSec = 0;

  // 15-minute (900s) active play time reminder tracker
  private sessionPlaySec = 0;
  private nextReminderSec = BREAK_REMINDER_SECONDS;
  private breakReminderVisible = false;
  private screenBeforeReminder: GameScreen = 'playing';

  // Showroom state
  private showroomPreviewCarId: string = DEFAULT_PROFILE.selectedCarId;

  // Input state (touch + keyboard + gamepad)
  private touchAccel = false;
  private touchBrake = false;
  private touchSteer = 0;
  private keys = new Set<string>();
  private smoothSteer = 0;

  private simAccum = 0;
  private hudThrottle = 0;
  private runStarsAwarded = 0;
  private coinsCollectedRun = 0;
  private ready = false;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.world = new GameWorld(canvas);
    this.audio = new GameAudio();
    this.hud = new HudController({
      onStartDrive: () => this.startDriving(),
      onReturnHome: () => this.returnHome(),
      onRestartDrive: () => this.restartDriving(),
      onResumeDrive: () => this.resumeDriving(),
      onOpenPause: () => this.pauseDriving(),
      onToggleControlsC: () => this.toggleControlsC(),
      onSetGear: (g) => this.setGear(g),
      onCycleCamera: () => this.cycleCamera(),
      onToggleMic: () => this.toggleMic(),
      onHorn: () => {
        this.audio.unlockAndInit();
        this.audio.playHorn();
        this.hud.showToast('Beep Beep! 📯', 1000);
      },
      onAccelChange: (pressed) => {
        this.audio.unlockAndInit();
        if (pressed && !this.controlsOn && this.screen === 'playing') {
          this.hud.showToast('Tap C (or press Space) to turn driving controls ON!', 1800);
        }
        this.touchAccel = pressed;
      },
      onBrakeChange: (pressed) => {
        this.audio.unlockAndInit();
        this.touchBrake = pressed;
      },
      onSteerChange: (val) => {
        this.touchSteer = val;
      },
      onProfileUpdate: (patch) => this.updateProfile(patch),
      onToggleFriend: (fid) => this.toggleFriend(fid),
      onOpenShowroom: () => this.openShowroom(),
      onPreviewCar: (carId) => this.previewShowroomCar(carId),
      onSelectShowroomCar: (carId) => this.selectShowroomCar(carId),
      onCloseShowroom: () => this.closeShowroom(),
      onBreakContinue: () => this.handleBreakContinue(),
      onBreakExit: () => this.handleBreakExit(),
      onResetProgress: () => this.resetProgress(),
      onClickSound: () => {
        this.audio.unlockAndInit();
        this.audio.playClick();
      },
    });

    this.bindSystemEvents(canvas);
    this.registerWindowHandle();
  }

  public async boot(): Promise<void> {
    const startBtn = document.getElementById('btn-start-main');
    startBtn?.setAttribute('data-gate', 'loading');

    const loaded = await loadState<Partial<PlayerProfile>>(SAVE_KEY, DEFAULT_PROFILE);
    const loadedCoins = Number.isFinite(loaded.coins) ? Math.max(0, Number(loaded.coins)) : DEFAULT_PROFILE.coins;
    const loadedStars = Number.isFinite(loaded.stars) ? Math.max(0, Number(loaded.stars)) : DEFAULT_PROFILE.stars;
    const syncedStars = Math.max(loadedStars, Math.floor(loadedCoins / COINS_PER_STAR));
    const loadedLevel = Number.isFinite(loaded.level) ? Math.max(1, Number(loaded.level)) : DEFAULT_PROFILE.level;
    const syncedLevel = Math.max(loadedLevel, 1 + Math.floor(syncedStars / STARS_PER_LEVEL));

    const validCarId = CAR_OPTIONS.some((c) => c.id === loaded.selectedCarId)
      ? String(loaded.selectedCarId)
      : DEFAULT_PROFILE.selectedCarId;
    const validLocId = LOCATION_OPTIONS.some((l) => l.id === loaded.selectedLocationId)
      ? String(loaded.selectedLocationId)
      : DEFAULT_PROFILE.selectedLocationId;
    const validBgId = HOME_BG_OPTIONS.some((b) => b.id === loaded.selectedBgId)
      ? String(loaded.selectedBgId)
      : DEFAULT_PROFILE.selectedBgId;

    this.profile = {
      ...DEFAULT_PROFILE,
      ...loaded,
      coins: loadedCoins,
      stars: syncedStars,
      level: syncedLevel,
      selectedCarId: validCarId,
      selectedLocationId: validLocId,
      selectedBgId: validBgId,
    };

    const car = CAR_OPTIONS.find((c) => c.id === this.profile.selectedCarId) ?? CAR_OPTIONS[0];
    const loc = LOCATION_OPTIONS.find((l) => l.id === this.profile.selectedLocationId) ?? LOCATION_OPTIONS[0];
    const bg = HOME_BG_OPTIONS.find((b) => b.id === this.profile.selectedBgId) ?? HOME_BG_OPTIONS[0];

    this.audio.setSettings(this.profile.sfxEnabled, this.profile.musicEnabled);
    this.world.setQuality(this.profile.quality);

    await this.world.initAssets(this.friends, car, loc, bg);
    this.hud.syncProfileAndFriends(this.profile, this.friends);
    this.hud.setScreen('title');

    registerAutoSave(() => ({ [SAVE_KEY]: this.profile }), { intervalMs: 12000 });

    this.ready = true;
    startBtn?.setAttribute('data-gate', 'ready');
    const loader = document.getElementById('boot-loader');
    loader?.classList.add('hidden');

    this.timer.reset();
    requestAnimationFrame((t) => this.loop(t));
  }

  private bindSystemEvents(canvas: HTMLCanvasElement): void {
    window.addEventListener('resize', () => {
      this.world.resize(window.innerWidth, window.innerHeight);
    });

    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
    });

    // Click directly on the 3D car in Showroom to select it!
    canvas.addEventListener('pointerup', (e) => {
      if (this.screen !== 'showroom') return;
      if (this.world.raycastPlayerCar(e.clientX, e.clientY)) {
        this.audio.unlockAndInit();
        this.audio.playClick();
        this.selectShowroomCar(this.showroomPreviewCarId);
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.audio.suspend();
      } else {
        this.audio.resume();
        this.timer.reset();
      }
    });

    window.addEventListener('keydown', (e) => {
      if (document.activeElement?.tagName === 'INPUT') return;
      const code = e.code;
      this.keys.add(code);

      if (this.screen === 'playing') {
        if (code === 'Space' || code === 'KeyC') {
          e.preventDefault();
          this.toggleControlsC();
        } else if (code === 'Digit1') {
          this.setGear('D');
        } else if (code === 'Digit2' || code === 'KeyR') {
          this.setGear('R');
        } else if (code === 'KeyV') {
          this.cycleCamera();
        } else if (code === 'KeyM') {
          this.toggleMic();
        } else if (code === 'KeyH') {
          this.audio.unlockAndInit();
          this.audio.playHorn();
        } else if (code === 'Escape') {
          this.pauseDriving();
          this.hud.openThreeDotMenu();
        }
      } else if (this.screen === 'paused' && code === 'Escape' && !this.breakReminderVisible) {
        this.hud.closeModal();
        this.resumeDriving();
      } else if (this.screen === 'showroom' && code === 'Escape') {
        this.closeShowroom();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });
  }

  /**
   * Coin -> Star -> Level automatic progression:
   * - Never removes collected coins from the player's saved balance!
   * - Every 10 coins earned = +1 Star
   * - Every 5 stars earned = +1 Level
   */
  private awardCoins(amount: number, showCoinPop = true): void {
    const cleanAmount = Math.floor(amount);
    if (!Number.isFinite(cleanAmount) || cleanAmount <= 0) return;
    const oldCoins = this.profile.coins;
    const newCoins = oldCoins + cleanAmount;
    const starsFromCoinMilestone =
      Math.floor(newCoins / COINS_PER_STAR) - Math.floor(oldCoins / COINS_PER_STAR);

    const oldStars = this.profile.stars;
    const newStars = Math.max(oldStars + starsFromCoinMilestone, Math.floor(newCoins / COINS_PER_STAR));
    const oldLevel = this.profile.level;
    const newLevel = Math.max(oldLevel, 1 + Math.floor(newStars / STARS_PER_LEVEL));

    this.updateProfile(
      {
        coins: newCoins,
        stars: newStars,
        level: newLevel,
      },
      true
    );
    this.hud.pulseCurrencyLabels();
    if (showCoinPop) {
      this.hud.showCoinCollectPop(cleanAmount);
    }

    if (newLevel > oldLevel) {
      this.audio.playStarOrLevelUp(true);
      this.hud.showToast(`🏆 Level ${newLevel} Unlocked! (${newStars} Stars)`, 2800);
    } else if (newStars > oldStars) {
      this.runStarsAwarded += newStars - oldStars;
      this.audio.playStarOrLevelUp(false);
      this.hud.showToast(`⭐ +${newStars - oldStars} Star Earned! (10 Coins = 1 Star)`, 2200);
    }
  }

  public openShowroom(): void {
    if (!this.ready) return;
    this.screen = 'showroom';
    this.showroomPreviewCarId = this.profile.selectedCarId;
    const thumbs = this.world.captureCarThumbnails(CAR_OPTIONS);
    const car = CAR_OPTIONS.find((c) => c.id === this.showroomPreviewCarId) ?? CAR_OPTIONS[0];
    this.world.enterShowroom(car);
    this.hud.setScreen('showroom');
    this.hud.renderShowroom(this.showroomPreviewCarId, this.profile.selectedCarId, thumbs);
    this.syncWindowState();
  }

  private previewShowroomCar(carId: string): void {
    const car = CAR_OPTIONS.find((c) => c.id === carId);
    if (!car) return;
    this.showroomPreviewCarId = car.id;
    this.world.previewShowroomCar(car);
    const thumbs = this.world.captureCarThumbnails(CAR_OPTIONS);
    this.hud.renderShowroom(this.showroomPreviewCarId, this.profile.selectedCarId, thumbs);
  }

  private selectShowroomCar(carId: string): void {
    const car = CAR_OPTIONS.find((c) => c.id === carId);
    if (!car) return;
    this.showroomPreviewCarId = car.id;
    const owned = this.profile.ownedCarIds.includes(car.id)
      ? this.profile.ownedCarIds
      : [...this.profile.ownedCarIds, car.id];
    // Never remove collected coins when selecting cars!
    this.updateProfile({ selectedCarId: car.id, ownedCarIds: owned });
    this.world.exitShowroom(car);
    this.screen = 'title';
    this.hud.setScreen('title');
    this.hud.showToast(`Selected ${car.name} (${car.colorName})!`, 2000);
    this.syncWindowState();
  }

  private closeShowroom(): void {
    const car = CAR_OPTIONS.find((c) => c.id === this.profile.selectedCarId) ?? CAR_OPTIONS[0];
    this.world.exitShowroom(car);
    this.screen = 'title';
    this.hud.setScreen('title');
    this.syncWindowState();
  }

  public triggerBreakReminder(): void {
    if (this.breakReminderVisible) return;
    this.screenBeforeReminder = this.screen === 'playing' ? 'playing' : 'title';
    this.breakReminderVisible = true;
    if (this.screen === 'playing') {
      this.screen = 'paused';
      this.touchAccel = false;
      this.touchBrake = false;
      this.audio.updateEngine(false, 0, false, false, 'asphalt');
    }
    saveState(SAVE_KEY, this.profile).catch(() => {});
    this.hud.openBreakReminderModal();
    this.syncWindowState();
  }

  private handleBreakContinue(): void {
    this.breakReminderVisible = false;
    this.nextReminderSec = this.sessionPlaySec + BREAK_REMINDER_SECONDS;
    this.hud.closeModal();
    if (this.screenBeforeReminder === 'playing') {
      this.screen = 'playing';
      this.timer.reset();
    }
    this.syncWindowState();
  }

  private handleBreakExit(): void {
    this.breakReminderVisible = false;
    this.nextReminderSec = this.sessionPlaySec + BREAK_REMINDER_SECONDS;
    saveState(SAVE_KEY, this.profile).catch(() => {});
    this.hud.closeModal();
    this.returnHome();
    this.hud.showToast('Progress saved! Have a great break.', 2400);
  }

  public startDriving(): void {
    if (!this.ready) return;
    this.audio.unlockAndInit();
    this.world.showroomActive = false;
    this.screen = 'playing';
    this.controlsOn = false;
    this.gear = 'D';
    this.cameraMode = 'third';
    this.elapsedSec = 0;
    this.runStarsAwarded = 0;
    this.coinsCollectedRun = 0;
    this.touchAccel = false;
    this.touchBrake = false;
    this.touchSteer = 0;
    this.world.resetDriveState(true);
    this.hud.setScreen('playing');
    this.syncWindowState();
  }

  public restartDriving(): void {
    this.startDriving();
    this.hud.showToast('Race Restarted — 3.0 km Himalayan Road!', 2000);
  }

  public returnHome(): void {
    this.world.showroomActive = false;
    this.screen = 'title';
    this.controlsOn = false;
    this.touchAccel = false;
    this.touchBrake = false;
    this.touchSteer = 0;
    this.audio.updateEngine(false, 0, false, false, 'asphalt');
    this.world.resetDriveState(false);
    this.hud.setScreen('title');
    this.syncWindowState();
  }

  public pauseDriving(): void {
    if (this.screen !== 'playing') return;
    this.screen = 'paused';
    this.touchAccel = false;
    this.touchBrake = false;
    this.audio.updateEngine(false, 0, false, false, 'asphalt');
    this.syncWindowState();
  }

  public resumeDriving(): void {
    if (this.screen !== 'paused' || this.breakReminderVisible) return;
    this.screen = 'playing';
    this.timer.reset();
    this.syncWindowState();
  }

  public toggleControlsC(force?: boolean): void {
    this.audio.unlockAndInit();
    const next = typeof force === 'boolean' ? force : !this.controlsOn;
    if (this.controlsOn && !next && Math.abs(this.world.speedMs) > 3) {
      this.audio.playBrake(Math.min(1, Math.abs(this.world.speedMs) / 25));
    }
    this.controlsOn = next;
    this.audio.playControlsToggle(this.controlsOn);
    this.hud.showToast(
      this.controlsOn ? 'Driving Controls ON — Press A to Drive!' : 'Driving Controls OFF — Braking',
      1700
    );
    this.syncWindowState();
  }

  private setGear(g: GearMode): void {
    this.audio.unlockAndInit();
    this.gear = g;
    this.audio.playGearShift();
    const label = g === 'D' ? 'Gear D — Forward' : 'Gear R — Backward';
    this.hud.showToast(this.controlsOn ? label : `${label} (Tap C ON to drive)`, 1500);
    this.syncWindowState();
  }

  public setCamera(mode: CameraMode): void {
    this.cameraMode = mode;
    const labels: Record<CameraMode, string> = {
      third: 'Third-Person Camera',
      first: 'First-Person Cockpit Camera',
      front: 'Front Car Camera',
    };
    this.hud.showToast(labels[mode], 1400);
    this.syncWindowState();
  }

  private cycleCamera(): void {
    this.audio.unlockAndInit();
    this.audio.playClick();
    const order: CameraMode[] = ['third', 'first', 'front'];
    const next = order[(order.indexOf(this.cameraMode) + 1) % order.length];
    this.setCamera(next);
  }

  private toggleMic(): void {
    this.audio.unlockAndInit();
    this.audio.playClick();
    const connectedFriends = this.friends.filter((f) => f.connected).length;
    if (connectedFriends === 0) {
      this.micOn = false;
      this.hud.showToast('Join at least 1 friend to use Voice Chat!', 2000);
      return;
    }
    this.micOn = !this.micOn;
    this.hud.showToast(
      this.micOn
        ? `Voice Chat ON (${connectedFriends} connected friends)`
        : 'Voice Chat OFF',
      1800
    );
    this.syncWindowState();
  }

  private updateProfile(patch: Partial<PlayerProfile>, allowCurrencyUpdate = false): void {
    // Only legitimate gameplay coin rewards may increase coins/stars/level; protect saved balance from fake/accidental changes
    const safeCoins =
      allowCurrencyUpdate && patch.coins !== undefined && Number.isFinite(patch.coins)
        ? Math.max(this.profile.coins, Math.floor(patch.coins))
        : this.profile.coins;
    const safeStars =
      allowCurrencyUpdate && patch.stars !== undefined && Number.isFinite(patch.stars)
        ? Math.max(this.profile.stars, Math.floor(patch.stars))
        : this.profile.stars;
    const safeLevel =
      allowCurrencyUpdate && patch.level !== undefined && Number.isFinite(patch.level)
        ? Math.max(this.profile.level, Math.floor(patch.level))
        : this.profile.level;
    this.profile = {
      ...this.profile,
      ...patch,
      coins: safeCoins,
      stars: safeStars,
      level: safeLevel,
    };
    this.audio.setSettings(this.profile.sfxEnabled, this.profile.musicEnabled);
    this.world.setQuality(this.profile.quality);

    if (patch.selectedCarId) {
      const car = CAR_OPTIONS.find((c) => c.id === patch.selectedCarId);
      if (car) this.world.buildPlayerCar(car);
    }
    if (patch.selectedLocationId) {
      const loc = LOCATION_OPTIONS.find((l) => l.id === patch.selectedLocationId);
      if (loc) this.world.setLocation(loc);
    }
    if (patch.selectedBgId) {
      const bg = HOME_BG_OPTIONS.find((b) => b.id === patch.selectedBgId);
      if (bg) this.world.setHomeBackground(bg);
    }

    this.hud.syncProfileAndFriends(this.profile, this.friends);
    saveState(SAVE_KEY, this.profile).catch(() => {});
    this.syncWindowState();
  }

  private toggleFriend(friendId: string): void {
    const f = this.friends.find((x) => x.id === friendId);
    if (!f) return;
    f.connected = !f.connected;
    this.world.syncFriends(this.friends);
    this.hud.syncProfileAndFriends(this.profile, this.friends);
    this.hud.showToast(f.connected ? `${f.name} joined your group!` : `${f.name} left the group`, 1600);
    this.syncWindowState();
  }

  private resetProgress(): void {
    this.profile = { ...DEFAULT_PROFILE };
    this.friends = DEFAULT_FRIENDS.map((f) => ({ ...f }));
    this.world.buildPlayerCar(CAR_OPTIONS[0]);
    this.world.setLocation(LOCATION_OPTIONS[0]);
    this.world.setHomeBackground(HOME_BG_OPTIONS[0]);
    this.world.syncFriends(this.friends);
    this.hud.syncProfileAndFriends(this.profile, this.friends);
    saveState(SAVE_KEY, this.profile).catch(() => {});
    this.syncWindowState();
  }

  private readGamepad(): { throttle: boolean; brake: boolean; steer: number } {
    const pads = navigator.getGamepads?.();
    if (!pads) return { throttle: false, brake: false, steer: 0 };
    for (const gp of pads) {
      if (!gp) continue;
      const steer = Math.abs(gp.axes[0] || 0) > 0.14 ? gp.axes[0] : 0;
      const throttle = (gp.buttons[7]?.value || 0) > 0.25 || Boolean(gp.buttons[0]?.pressed);
      const brake = (gp.buttons[6]?.value || 0) > 0.25 || Boolean(gp.buttons[1]?.pressed);
      return { throttle, brake, steer };
    }
    return { throttle: false, brake: false, steer: 0 };
  }

  private stepFixed(dt: number): void {
    const isPlaying = this.screen === 'playing';
    const gp = this.readGamepad();

    const keyThrottle = this.keys.has('KeyW') || this.keys.has('ArrowUp');
    const keyBrake = this.keys.has('KeyS') || this.keys.has('ArrowDown');
    let keySteer = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) keySteer -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) keySteer += 1;

    const rawSteer = this.touchSteer !== 0 ? this.touchSteer : keySteer !== 0 ? keySteer : gp.steer;
    this.smoothSteer = THREE.MathUtils.lerp(this.smoothSteer, rawSteer, Math.min(1, dt * 11));

    const throttle = this.touchAccel || keyThrottle || gp.throttle;
    const brake = this.touchBrake || keyBrake || gp.brake;

    if (isPlaying) {
      this.elapsedSec += dt;
      this.sessionPlaySec += dt;
      if (this.sessionPlaySec >= this.nextReminderSec && !this.breakReminderVisible) {
        this.triggerBreakReminder();
        return;
      }
      if (brake && Math.abs(this.world.speedMs) > 4) {
        this.audio.playBrake(0.8);
      }
    }

    const res = this.world.step(dt, {
      throttle,
      brake,
      steer: this.smoothSteer,
      controlsOn: this.controlsOn,
      gear: this.gear,
      cameraMode: this.cameraMode,
      isPlaying,
    });

    this.audio.updateEngine(
      isPlaying && this.controlsOn,
      this.world.speedMs * 3.6,
      throttle && this.controlsOn,
      this.gear === 'R',
      res.surfaceType
    );

    if (isPlaying && res.coinsCollectedNow > 0) {
      this.coinsCollectedRun += res.coinsCollectedNow;
      this.audio.playCoinCollect();
      this.awardCoins(res.coinsCollectedNow, true);
    }

    if (isPlaying && res.pedestrianSafetyNow) {
      this.audio.playPedestrianWarning();
      this.audio.playBrake(0.95);
      this.hud.showToast('Pedestrian Safety! Watch out for people walking.', 1800);
    } else if (isPlaying && res.cityCurbBlocked) {
      this.audio.playCollision(0.55);
      this.hud.showToast('City Area: Please stay on the paved road!', 1800);
    } else if (isPlaying && res.solidHitLabel) {
      this.audio.playCollision(0.95);
      this.hud.showToast(`Blocked by ${res.solidHitLabel}!`, 1400);
    } else if (isPlaying && res.trafficHitNow) {
      this.audio.playCollision(0.85);
      this.hud.showToast('Watch out for highway traffic!', 1400);
    }

    if (isPlaying && res.finishedNow) {
      this.screen = 'finished';
      this.audio.updateEngine(false, 0, false, false, 'asphalt');
      this.audio.playFinishFanfare();
      const finishCoins = 20;
      const prevStars = this.profile.stars;
      this.awardCoins(finishCoins, false);
      const starsWonTotal = Math.max(this.runStarsAwarded, this.profile.stars - prevStars);
      this.hud.openFinishModal(
        this.elapsedSec,
        this.world.fuelPct,
        finishCoins + this.coinsCollectedRun,
        starsWonTotal,
        this.profile.coins,
        this.profile.stars,
        this.profile.level
      );
    }

    this.syncWindowState();
  }

  private loop(now: number): void {
    if (this.disposed) return;
    requestAnimationFrame((t) => this.loop(t));

    this.timer.update(now);
    const frameDt = Math.min(this.timer.getDelta(), 0.05);

    if (this.screen !== 'paused') {
      const fixedStep = 1 / 60;
      this.simAccum += frameDt;
      while (this.simAccum >= fixedStep) {
        this.stepFixed(fixedStep);
        this.simAccum -= fixedStep;
      }
    }

    this.world.render();

    this.hudThrottle += frameDt;
    if (this.hudThrottle >= 0.04) {
      this.hudThrottle = 0;
      const connectedFriends = this.friends.filter((f) => f.connected);
      const telemetry: DriveTelemetry = {
        screen: this.screen,
        controlsOn: this.controlsOn,
        gear: this.gear,
        cameraMode: this.cameraMode,
        micOn: this.micOn,
        speedKmh: this.world.speedMs * 3.6,
        distanceM: this.world.distanceM,
        laneX: this.world.laneX,
        totalDistanceM: TOTAL_ROAD_METERS,
        remainingM: Math.max(0, TOTAL_ROAD_METERS - this.world.distanceM),
        fuelPct: this.world.fuelPct,
        consumptionLph: this.world.consumptionLph,
        elapsedSec: this.elapsedSec,
        steerAngle: this.smoothSteer,
        nightFactor: this.world.nightFactor,
        surfaceType: this.world.surfaceType,
        zoneType: this.world.zoneType,
        connectedCount: connectedFriends.length + 1,
        totalSlots: 4,
        pingMs: connectedFriends[0]?.pingMs ?? 52,
        isBraking: !this.controlsOn || this.touchBrake || this.keys.has('KeyS') || this.keys.has('ArrowDown'),
        isAccelerating:
          this.controlsOn &&
          (this.touchAccel || this.keys.has('KeyW') || this.keys.has('ArrowUp')),
        level: this.profile.level,
        stars: this.profile.stars,
        runStars: this.runStarsAwarded,
        coinsCollectedRun: this.coinsCollectedRun,
      };
      this.hud.updateTelemetry(telemetry, this.world.road, this.world.getFriendRuntimeStates());
    }
  }

  private registerWindowHandle(): void {
    const self = this;
    window.game = {
      state: {
        screen: 'title',
        score: 0,
        lives: 1,
        level: DEFAULT_PROFILE.level,
        player: {
          x: 0,
          y: 0,
          z: 0,
          distanceM: 0,
          laneX: 0,
          speedKmh: 0,
          fuelPct: 100,
          surfaceType: 'asphalt',
          zoneType: 'village',
          controlsOn: false,
          gear: 'D',
          cameraMode: 'third',
          micOn: false,
        },
        coins: DEFAULT_PROFILE.coins,
        coinsCollectedRun: 0,
        stars: DEFAULT_PROFILE.stars,
        friendsConnected: 3,
        nightFactor: 0,
        trafficCount: 0,
        playTimeSec: 0,
        breakReminderVisible: false,
        selectedCarId: DEFAULT_PROFILE.selectedCarId,
        selectedLocationId: DEFAULT_PROFILE.selectedLocationId,
      },
      sim(seconds: number) {
        const steps = Math.max(1, Math.round(seconds * 60));
        for (let i = 0; i < steps; i++) {
          self.stepFixed(1 / 60);
        }
        self.world.render();
      },
      pause() {
        self.pauseDriving();
      },
      resume() {
        self.resumeDriving();
      },
      startDriving() {
        self.startDriving();
      },
      setDistance(meters: number) {
        self.world.setDistance(meters);
        self.stepFixed(1 / 60);
        self.world.render();
      },
      setLaneX(laneX: number) {
        self.world.setLaneX(laneX);
        self.stepFixed(1 / 60);
        self.world.render();
      },
      toggleControls(force?: boolean) {
        self.toggleControlsC(force);
      },
      setCamera(mode: CameraMode) {
        self.setCamera(mode);
      },
      triggerBreakReminder() {
        self.triggerBreakReminder();
      },
      openShowroom() {
        self.openShowroom();
      },
      selectLocation(locationId: string) {
        const found = LOCATION_OPTIONS.find((l) => l.id === locationId);
        if (found) self.updateProfile({ selectedLocationId: found.id });
      },
    };
  }

  private syncWindowState(): void {
    if (!window.game) return;
    const p = this.world.getPlayerPosition();
    const mappedScreen =
      this.screen === 'finished'
        ? 'gameover'
        : this.screen === 'paused'
          ? 'playing'
          : this.screen === 'showroom'
            ? 'title'
            : this.screen;
    window.game.state = {
      screen: mappedScreen,
      score: Math.round(this.world.distanceM),
      lives: this.world.fuelPct > 0 ? 1 : 0,
      level: this.profile.level,
      player: {
        x: Math.round(p.x * 100) / 100,
        y: Math.round(p.y * 100) / 100,
        z: Math.round(p.z * 100) / 100,
        distanceM: Math.round(this.world.distanceM * 10) / 10,
        laneX: Math.round(this.world.laneX * 100) / 100,
        speedKmh: Math.round(this.world.speedMs * 3.6 * 10) / 10,
        fuelPct: Math.round(this.world.fuelPct * 10) / 10,
        surfaceType: this.world.surfaceType,
        zoneType: this.world.zoneType,
        controlsOn: this.controlsOn,
        gear: this.gear,
        cameraMode: this.cameraMode,
        micOn: this.micOn,
      },
      coins: this.profile.coins,
      coinsCollectedRun: this.coinsCollectedRun,
      stars: this.profile.stars,
      friendsConnected: this.friends.filter((f) => f.connected).length + 1,
      nightFactor: Math.round(this.world.nightFactor * 100) / 100,
      trafficCount: this.world.getTrafficCount(),
      playTimeSec: Math.round(this.sessionPlaySec * 10) / 10,
      breakReminderVisible: this.breakReminderVisible,
      selectedCarId: this.profile.selectedCarId,
      selectedLocationId: this.profile.selectedLocationId,
    };
  }
}

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const app = new CrystalLandGame(canvas);
app.boot().catch((err) => {
  console.error('Crystal Land 3D boot error:', err);
});
