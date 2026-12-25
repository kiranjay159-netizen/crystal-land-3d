import { createAudio, type AudioManager } from '@pillowfort/web-kit/audio';
import type { SurfaceType } from './types';

export class GameAudio {
  private mgr: AudioManager;
  private sfxEnabled = true;
  private musicEnabled = true;
  private bgmLoaded = false;
  private bgmStarted = false;

  // Continuous engine synthesizer nodes
  private engineOsc1: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;
  private engineRunning = false;

  // Continuous tire / gravel / off-road surface noise nodes
  private tireFilter: BiquadFilterNode | null = null;
  private tireGain: GainNode | null = null;
  private tireRunning = false;

  // Cooldown timers
  private lastBrakeTime = 0;
  private lastCoinTime = 0;

  constructor() {
    this.mgr = createAudio({
      bgmVolume: 0.34,
      sfxVolume: 0.72,
      muteStorageKey: 'crystal_land_3d_muted',
    });
  }

  public setSettings(sfxEnabled: boolean, musicEnabled: boolean): void {
    this.sfxEnabled = sfxEnabled;
    this.musicEnabled = musicEnabled;
    this.mgr.setSfxVolume(sfxEnabled ? 0.72 : 0);
    this.mgr.setBgmVolume(musicEnabled ? 0.34 : 0);
    if (!musicEnabled) {
      this.mgr.stopBgm();
      this.bgmStarted = false;
    } else if (this.bgmLoaded && !this.bgmStarted && this.mgr.context) {
      this.mgr.playBgm('drive', { loop: true, volume: 0.34, fadeMs: 400 });
      this.bgmStarted = true;
    }
    if (!sfxEnabled && this.mgr.context) {
      const now = this.mgr.context.currentTime;
      this.engineGain?.gain.setTargetAtTime(0, now, 0.05);
      this.tireGain?.gain.setTargetAtTime(0, now, 0.05);
    }
  }

  public unlockAndInit(): void {
    this.mgr.unlock();
    if (!this.bgmLoaded) {
      this.bgmLoaded = true;
      this.mgr
        .load({ drive: 'assets/audio/bgm_drive.mp3' })
        .then(() => {
          if (this.musicEnabled && !this.bgmStarted) {
            this.mgr.playBgm('drive', { loop: true, volume: 0.34, fadeMs: 600 });
            this.bgmStarted = true;
          }
        })
        .catch(() => {
          // Ignore audio load failures in headless environments
        });
    } else if (this.musicEnabled && !this.bgmStarted) {
      this.mgr.playBgm('drive', { loop: true, volume: 0.34, fadeMs: 400 });
      this.bgmStarted = true;
    }
    this.ensureEngineNodes();
    this.ensureTireNodes();
  }

  private ensureEngineNodes(): void {
    const ctx = this.mgr.context;
    const sfxBus = this.mgr.sfxGain;
    if (!ctx || !sfxBus || this.engineRunning) return;

    try {
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc1.type = 'sawtooth';
      osc2.type = 'triangle';
      osc1.frequency.value = 54;
      osc2.frequency.value = 108;

      filter.type = 'lowpass';
      filter.frequency.value = 210;
      filter.Q.value = 2.6;

      gain.gain.value = 0.0001;

      osc1.connect(filter);
      osc2.connect(filter);
      filter.connect(gain);
      gain.connect(sfxBus);

      osc1.start();
      osc2.start();

      this.engineOsc1 = osc1;
      this.engineOsc2 = osc2;
      this.engineFilter = filter;
      this.engineGain = gain;
      this.engineRunning = true;
    } catch {
      // Ignore if AudioContext cannot start yet
    }
  }

  private ensureTireNodes(): void {
    const ctx = this.mgr.context;
    const sfxBus = this.mgr.sfxGain;
    if (!ctx || !sfxBus || this.tireRunning) return;

    try {
      const len = Math.floor(ctx.sampleRate * 1.5);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      let prev = 0;
      for (let i = 0; i < len; i++) {
        // Pink-ish noise for realistic tire road contact & gravel crunch
        const white = Math.random() * 2 - 1;
        prev = prev * 0.65 + white * 0.35;
        data[i] = prev;
      }

      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 420;
      filter.Q.value = 0.85;

      const gain = ctx.createGain();
      gain.gain.value = 0.0001;

      src.connect(filter);
      filter.connect(gain);
      gain.connect(sfxBus);
      src.start();

      this.tireFilter = filter;
      this.tireGain = gain;
      this.tireRunning = true;
    } catch {
      // Ignore if AudioContext cannot start yet
    }
  }

  public updateEngine(
    active: boolean,
    speedKmh: number,
    throttle: boolean,
    reverse: boolean,
    surface: SurfaceType = 'asphalt'
  ): void {
    const ctx = this.mgr.context;
    if (!ctx) return;
    const now = ctx.currentTime;

    if (this.engineRunning && this.engineOsc1 && this.engineOsc2 && this.engineFilter && this.engineGain) {
      if (!active || !this.sfxEnabled) {
        this.engineGain.gain.setTargetAtTime(0.0001, now, 0.08);
      } else {
        const norm = Math.min(Math.abs(speedKmh) / 165, 1.0);
        const gearBand = (norm * 4.5) % 1.0;
        const baseFreq = reverse
          ? 64 + norm * 92
          : 54 + norm * 82 + gearBand * 42 + (throttle ? 16 : 0);

        this.engineOsc1.frequency.setTargetAtTime(baseFreq, now, 0.055);
        this.engineOsc2.frequency.setTargetAtTime(baseFreq * 1.98, now, 0.055);
        this.engineFilter.frequency.setTargetAtTime(
          210 + norm * 780 + (throttle ? 290 : 0),
          now,
          0.065
        );
        const targetVol = 0.058 + norm * 0.075 + (throttle ? 0.042 : 0);
        this.engineGain.gain.setTargetAtTime(targetVol, now, 0.065);
      }
    }

    // Surface-aware tire & off-road gravel audio
    if (this.tireRunning && this.tireFilter && this.tireGain) {
      const absSpeed = Math.abs(speedKmh);
      if (!active || !this.sfxEnabled || absSpeed < 3) {
        this.tireGain.gain.setTargetAtTime(0.0001, now, 0.08);
      } else {
        const speedNorm = Math.min(absSpeed / 130, 1.0);
        const isOffRoad = surface === 'dirt' || surface === 'grass';
        const freq =
          surface === 'dirt'
            ? 880 + speedNorm * 620
            : surface === 'grass'
              ? 640 + speedNorm * 440
              : surface === 'bridge'
                ? 520 + speedNorm * 350
                : 340 + speedNorm * 300;
        const vol = isOffRoad
          ? 0.045 + speedNorm * 0.115
          : 0.015 + speedNorm * 0.048;

        this.tireFilter.frequency.setTargetAtTime(freq, now, 0.08);
        this.tireGain.gain.setTargetAtTime(vol, now, 0.08);
      }
    }
  }

  public playCoinCollect(): void {
    if (!this.sfxEnabled) return;
    this.mgr.unlock();
    const ctx = this.mgr.context;
    const bus = this.mgr.sfxGain;
    if (!ctx || !bus) return;

    const now = ctx.currentTime;
    if (now - this.lastCoinTime < 0.055) return;
    this.lastCoinTime = now;

    // Bright two-note shimmering gold coin chime (B5 -> E6)
    const freqs = [987.77, 1318.51];
    freqs.forEach((f, idx) => {
      const start = now + idx * 0.055;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, start);
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.22, start + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.24);
      osc.connect(g);
      g.connect(bus);
      osc.start(start);
      osc.stop(start + 0.26);
    });
  }

  public playClick(): void {
    if (!this.sfxEnabled) return;
    this.mgr.unlock();
    const ctx = this.mgr.context;
    const bus = this.mgr.sfxGain;
    if (!ctx || !bus) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(640, now);
    osc.frequency.exponentialRampToValueAtTime(320, now + 0.055);
    g.gain.setValueAtTime(0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(g);
    g.connect(bus);
    osc.start(now);
    osc.stop(now + 0.065);
  }

  public playControlsToggle(on: boolean): void {
    if (!this.sfxEnabled) return;
    this.mgr.unlock();
    const ctx = this.mgr.context;
    const bus = this.mgr.sfxGain;
    if (!ctx || !bus) return;

    const now = ctx.currentTime;
    const freqs = on ? [440, 660] : [520, 310];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + idx * 0.07);
      g.gain.setValueAtTime(0.18, now + idx * 0.07);
      g.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.07 + 0.14);
      osc.connect(g);
      g.connect(bus);
      osc.start(now + idx * 0.07);
      osc.stop(now + idx * 0.07 + 0.15);
    });
  }

  public playGearShift(): void {
    if (!this.sfxEnabled) return;
    this.mgr.unlock();
    const ctx = this.mgr.context;
    const bus = this.mgr.sfxGain;
    if (!ctx || !bus) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.08);
    g.gain.setValueAtTime(0.12, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.connect(g);
    g.connect(bus);
    osc.start(now);
    osc.stop(now + 0.095);
  }

  public playHorn(): void {
    if (!this.sfxEnabled) return;
    this.mgr.unlock();
    const ctx = this.mgr.context;
    const bus = this.mgr.sfxGain;
    if (!ctx || !bus) return;

    const now = ctx.currentTime;
    const tones = [392, 493.88];
    tones.forEach((freq) => {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now);
      filter.type = 'bandpass';
      filter.frequency.value = 900;
      filter.Q.value = 1.1;
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.18, now + 0.025);
      g.gain.setValueAtTime(0.18, now + 0.28);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      osc.connect(filter);
      filter.connect(g);
      g.connect(bus);
      osc.start(now);
      osc.stop(now + 0.4);
    });
  }

  public playBrake(intensity = 1.0): void {
    if (!this.sfxEnabled) return;
    const ctx = this.mgr.context;
    const bus = this.mgr.sfxGain;
    if (!ctx || !bus) return;

    const now = ctx.currentTime;
    if (now - this.lastBrakeTime < 0.25) return;
    this.lastBrakeTime = now;

    const length = Math.floor(ctx.sampleRate * 0.22);
    const buf = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / length);
    }

    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1850;
    filter.Q.value = 3.5;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.16 * Math.min(intensity, 1), now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.21);

    src.connect(filter);
    filter.connect(g);
    g.connect(bus);
    src.start(now);
  }

  public playFinishFanfare(): void {
    if (!this.sfxEnabled) return;
    this.mgr.unlock();
    const ctx = this.mgr.context;
    const bus = this.mgr.sfxGain;
    if (!ctx || !bus) return;

    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now + i * 0.11);
      g.gain.setValueAtTime(0.22, now + i * 0.11);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.11 + 0.35);
      osc.connect(g);
      g.connect(bus);
      osc.start(now + i * 0.11);
      osc.stop(now + i * 0.11 + 0.38);
    });
  }

  public playCollision(intensity = 1.0): void {
    if (!this.sfxEnabled) return;
    const ctx = this.mgr.context;
    const bus = this.mgr.sfxGain;
    if (!ctx || !bus) return;

    const now = ctx.currentTime;
    if (now - this.lastBrakeTime < 0.16) return;
    this.lastBrakeTime = now;

    const amp = Math.min(1, Math.max(0.25, intensity));

    // Low-end impact thud
    const osc = ctx.createOscillator();
    const og = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(135, now);
    osc.frequency.exponentialRampToValueAtTime(36, now + 0.18);
    og.gain.setValueAtTime(0.32 * amp, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    osc.connect(og);
    og.connect(bus);
    osc.start(now);
    osc.stop(now + 0.22);

    // Metallic crunch burst
    const len = Math.floor(ctx.sampleRate * 0.16);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 1.8);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 950;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.24 * amp, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    src.connect(filter);
    filter.connect(ng);
    ng.connect(bus);
    src.start(now);
  }

  public playPedestrianWarning(): void {
    if (!this.sfxEnabled) return;
    const ctx = this.mgr.context;
    const bus = this.mgr.sfxGain;
    if (!ctx || !bus) return;

    const now = ctx.currentTime;
    [720, 580].forEach((freq, i) => {
      const start = now + i * 0.09;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      g.gain.setValueAtTime(0.16, start);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.085);
      osc.connect(g);
      g.connect(bus);
      osc.start(start);
      osc.stop(start + 0.09);
    });
  }

  public playStarOrLevelUp(isLevelUp = false): void {
    if (!this.sfxEnabled) return;
    this.mgr.unlock();
    const ctx = this.mgr.context;
    const bus = this.mgr.sfxGain;
    if (!ctx || !bus) return;

    const now = ctx.currentTime;
    const notes = isLevelUp ? [523.25, 659.25, 783.99, 1046.5, 1318.5] : [659.25, 880, 1174.66];
    notes.forEach((f, i) => {
      const start = now + i * 0.075;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, start);
      g.gain.setValueAtTime(0.2, start);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.28);
      osc.connect(g);
      g.connect(bus);
      osc.start(start);
      osc.stop(start + 0.3);
    });
  }

  public suspend(): void {
    if (this.mgr.context && this.mgr.context.state === 'running') {
      this.mgr.context.suspend().catch(() => {});
    }
  }

  public resume(): void {
    if (this.mgr.context && this.mgr.context.state === 'suspended') {
      this.mgr.context.resume().catch(() => {});
    }
  }
}
