import type { CardTier } from '../types';

const STORAGE_KEY = 'val_manager_sfx_muted';

export class SfxEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private noiseBufferCtx: AudioContext | null = null;
  private muted: boolean = false;
  private listeners = new Set<(muted: boolean) => void>();
  private lastShotAt = 0;
  private lastKillAt = 0;

  constructor() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        this.muted = window.localStorage.getItem(STORAGE_KEY) === '1';
      }
    } catch {
      this.muted = false;
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(next: boolean): void {
    this.muted = next;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(STORAGE_KEY, next ? '1' : '0');
      }
    } catch {
      // ignore storage quota errors
    }
    for (const fn of this.listeners) fn(next);
  }

  toggleMute(): boolean {
    const next = !this.muted;
    this.setMuted(next);
    if (!next) this.playUiTap();
    return next;
  }

  subscribe(fn: (muted: boolean) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private getContext(): AudioContext | null {
    if (this.muted) return null;
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      try {
        this.ctx = new AudioCtx();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  /**
   * Allocates and caches a reusable noise AudioBuffer once per AudioContext
   * to avoid per-shot heap allocations during intense gunfights.
   */
  getOrCreateNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuffer && this.noiseBufferCtx === ctx) {
      return this.noiseBuffer;
    }
    const sampleRate = ctx.sampleRate;
    const frameCount = Math.max(1, Math.floor(sampleRate * 0.08));
    const buffer = ctx.createBuffer(1, frameCount, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < frameCount; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp((-i / frameCount) * 4.5);
    }
    this.noiseBuffer = buffer;
    this.noiseBufferCtx = ctx;
    return buffer;
  }

  private tone(
    freq: number,
    durationSec: number,
    opts: {
      type?: OscillatorType;
      gain?: number;
      delaySec?: number;
      endFreq?: number;
    } = {}
  ): void {
    const ctx = this.getContext();
    if (!ctx) return;
    const now = ctx.currentTime + (opts.delaySec ?? 0);
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = opts.type ?? 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    if (opts.endFreq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, opts.endFreq), now + durationSec);
    }
    const peak = opts.gain ?? 0.08;
    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(peak, now + Math.min(0.012, durationSec * 0.25));
    amp.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
    osc.connect(amp);
    amp.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.015);
  }

  private noiseBurst(durationSec: number, filterHz: number, gain: number): void {
    const ctx = this.getContext();
    if (!ctx) return;
    const buffer = this.getOrCreateNoiseBuffer(ctx);
    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = filterHz;
    filter.Q.value = 1.4;

    const amp = ctx.createGain();
    amp.gain.setValueAtTime(gain, ctx.currentTime);
    amp.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + durationSec);

    src.connect(filter);
    filter.connect(amp);
    amp.connect(ctx.destination);
    src.start(ctx.currentTime, 0, Math.min(durationSec, buffer.duration));
  }

  playUiTap(): void {
    this.tone(540, 0.04, { type: 'triangle', gain: 0.05, endFreq: 720 });
  }

  playCardFlip(tier: CardTier): void {
    if (tier === '钻') {
      this.tone(659.25, 0.18, { type: 'sine', gain: 0.085, delaySec: 0 });
      this.tone(880, 0.2, { type: 'sine', gain: 0.09, delaySec: 0.055 });
      this.tone(1318.5, 0.24, { type: 'triangle', gain: 0.08, delaySec: 0.11 });
      this.tone(1760, 0.32, { type: 'sine', gain: 0.075, delaySec: 0.165 });
      return;
    }
    if (tier === '金') {
      this.tone(587.33, 0.14, { type: 'triangle', gain: 0.08, delaySec: 0 });
      this.tone(880, 0.22, { type: 'sine', gain: 0.085, delaySec: 0.065 });
      return;
    }
    if (tier === '银') {
      this.tone(520, 0.055, { type: 'triangle', gain: 0.05, endFreq: 690 });
      return;
    }
    this.tone(420, 0.045, { type: 'triangle', gain: 0.04, endFreq: 560 });
  }

  /** Foil tear burst when ripping open a card pack */
  playPackRip(): void {
    this.noiseBurst(0.08, 2200, 0.07);
    this.tone(280, 0.12, { type: 'triangle', gain: 0.06, endFreq: 760 });
    this.tone(520, 0.14, { type: 'sine', gain: 0.055, delaySec: 0.05, endFreq: 980 });
  }

  /** Anticipation shimmer right after pack tear indicating peak rarity inside */
  playRarityTeaser(tier: CardTier): void {
    if (tier === '钻') {
      this.tone(440, 0.24, { type: 'sine', gain: 0.06, delaySec: 0.02, endFreq: 880 });
      this.tone(659.25, 0.26, { type: 'triangle', gain: 0.065, delaySec: 0.09, endFreq: 1318.5 });
      this.tone(1046.5, 0.3, { type: 'sine', gain: 0.07, delaySec: 0.16 });
      return;
    }
    if (tier === '金') {
      this.tone(392, 0.18, { type: 'triangle', gain: 0.06, delaySec: 0.02, endFreq: 587.33 });
      this.tone(783.99, 0.24, { type: 'sine', gain: 0.065, delaySec: 0.1 });
      return;
    }
    this.tone(493.88, 0.12, { type: 'triangle', gain: 0.045, delaySec: 0.02, endFreq: 659.25 });
  }

  /** Broadcast walkout fanfare for Diamond & marquee Gold spotlight reveals */
  playWalkoutFanfare(tier: CardTier): void {
    if (tier === '钻') {
      this.tone(523.25, 0.18, { type: 'triangle', gain: 0.08, delaySec: 0 });
      this.tone(659.25, 0.2, { type: 'sine', gain: 0.085, delaySec: 0.07 });
      this.tone(783.99, 0.22, { type: 'sine', gain: 0.09, delaySec: 0.14 });
      this.tone(1046.5, 0.34, { type: 'triangle', gain: 0.095, delaySec: 0.22 });
      this.tone(1567.98, 0.42, { type: 'sine', gain: 0.075, delaySec: 0.3 });
      return;
    }
    this.tone(440, 0.15, { type: 'triangle', gain: 0.075, delaySec: 0 });
    this.tone(554.37, 0.18, { type: 'sine', gain: 0.08, delaySec: 0.075 });
    this.tone(659.25, 0.26, { type: 'sine', gain: 0.085, delaySec: 0.15 });
  }

  /** Crisp stamp chime when officially signing a player */
  playSigningStamp(): void {
    this.tone(330, 0.09, { type: 'triangle', gain: 0.075, delaySec: 0, endFreq: 220 });
    this.tone(659.25, 0.14, { type: 'sine', gain: 0.07, delaySec: 0.07 });
    this.tone(987.77, 0.22, { type: 'sine', gain: 0.075, delaySec: 0.14 });
  }

  playShot(playbackSpeed = 1): void {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const minIntervalMs = Math.max(24, Math.round(85 / Math.max(0.5, playbackSpeed)));
    if (now - this.lastShotAt < minIntervalMs) return;
    this.lastShotAt = now;
    this.noiseBurst(0.038, 1650, 0.055);
    this.tone(155, 0.035, { type: 'sine', gain: 0.045, endFreq: 68 });
  }

  playKill(headshot: boolean, playbackSpeed = 1): void {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const minIntervalMs = Math.max(22, Math.round(70 / Math.max(0.5, playbackSpeed)));
    if (now - this.lastKillAt < minIntervalMs) return;
    this.lastKillAt = now;
    if (headshot) {
      this.tone(2180, 0.09, { type: 'sine', gain: 0.09, endFreq: 1960 });
      this.tone(3240, 0.075, { type: 'triangle', gain: 0.055, delaySec: 0.012 });
    } else {
      this.tone(460, 0.07, { type: 'triangle', gain: 0.065, endFreq: 640 });
    }
  }

  playSpikePlant(): void {
    this.tone(920, 0.075, { type: 'square', gain: 0.04, delaySec: 0 });
    this.tone(1240, 0.09, { type: 'square', gain: 0.045, delaySec: 0.095 });
  }

  playSpikeDefuse(): void {
    this.tone(523.25, 0.1, { type: 'sine', gain: 0.075, delaySec: 0 });
    this.tone(659.25, 0.1, { type: 'sine', gain: 0.075, delaySec: 0.08 });
    this.tone(783.99, 0.18, { type: 'sine', gain: 0.085, delaySec: 0.16 });
  }

  playStarMoment(): void {
    this.tone(783.99, 0.12, { type: 'sine', gain: 0.075, delaySec: 0 });
    this.tone(1174.66, 0.18, { type: 'triangle', gain: 0.075, delaySec: 0.07 });
    this.tone(1567.98, 0.24, { type: 'sine', gain: 0.07, delaySec: 0.14 });
  }

  playTimeoutWhistle(): void {
    this.tone(1046.5, 0.07, { type: 'sine', gain: 0.06, delaySec: 0 });
    this.tone(1318.5, 0.11, { type: 'sine', gain: 0.065, delaySec: 0.09 });
  }

  playRoundEnd(homeWon: boolean): void {
    if (homeWon) {
      this.tone(523.25, 0.11, { type: 'triangle', gain: 0.07, delaySec: 0 });
      this.tone(659.25, 0.11, { type: 'triangle', gain: 0.07, delaySec: 0.08 });
      this.tone(783.99, 0.16, { type: 'sine', gain: 0.08, delaySec: 0.16 });
    } else {
      this.tone(349.23, 0.13, { type: 'triangle', gain: 0.06, delaySec: 0 });
      this.tone(261.63, 0.18, { type: 'triangle', gain: 0.06, delaySec: 0.11 });
    }
  }
}

export const sfx = new SfxEngine();
