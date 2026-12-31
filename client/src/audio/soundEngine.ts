/**
 * Web Audio API playback & SFX engine designed for tight 0.5s synchronized races
 * and reliable mobile browser autoplay unlocking.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private masterGain: GainNode | null = null;
  private currentSource: AudioBufferSourceNode | null = null;
  private revealAudio: HTMLAudioElement | null = null;
  private clipBuffers = new Map<string, AudioBuffer>();
  private pendingLoads = new Map<string, Promise<AudioBuffer | null>>();
  private sfxEnabled = true;
  private volume = 0.9;
  private scheduledTimer: number | null = null;

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume;
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 64;
      this.analyser.smoothingTimeConstant = 0.72;
      this.masterGain.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  /** Call on any user tap (Create / Join / Start / Replay) to unlock mobile AudioContext. */
  async unlock(): Promise<void> {
    try {
      const ctx = this.ensureContext();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      // Play a 1-sample silent buffer to satisfy strict iOS Safari audio gating
      const silent = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = silent;
      src.connect(ctx.destination);
      src.start(0);
    } catch {
      // Ignore if blocked before first user gesture
    }
  }

  setSfxEnabled(enabled: boolean): void {
    this.sfxEnabled = enabled;
  }

  setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.masterGain) {
      this.masterGain.gain.value = this.volume;
    }
    if (this.revealAudio) {
      this.revealAudio.volume = this.volume;
    }
  }

  async preloadClip(clipToken: string, clipUrl: string): Promise<boolean> {
    if (this.clipBuffers.has(clipToken)) return true;
    const existingPromise = this.pendingLoads.get(clipToken);
    if (existingPromise) {
      return (await existingPromise) !== null;
    }

    const loader = (async () => {
      try {
        const res = await fetch(clipUrl, { cache: 'no-store' });
        if (!res.ok) return null;
        const arrayBuf = await res.arrayBuffer();
        const ctx = this.ensureContext();
        const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
        // Keep cache bounded to recent clips
        if (this.clipBuffers.size > 12) {
          const firstKey = this.clipBuffers.keys().next().value;
          if (firstKey) this.clipBuffers.delete(firstKey);
        }
        this.clipBuffers.set(clipToken, decoded);
        return decoded;
      } catch {
        return null;
      } finally {
        this.pendingLoads.delete(clipToken);
      }
    })();

    this.pendingLoads.set(clipToken, loader);
    return (await loader) !== null;
  }

  stopClip(): void {
    if (this.scheduledTimer !== null) {
      window.clearTimeout(this.scheduledTimer);
      this.scheduledTimer = null;
    }
    if (this.currentSource) {
      try {
        this.currentSource.stop();
        this.currentSource.disconnect();
      } catch {
        // Already ended
      }
      this.currentSource = null;
    }
  }

  stopReveal(): void {
    if (this.revealAudio) {
      this.revealAudio.pause();
      this.revealAudio.currentTime = 0;
      this.revealAudio = null;
    }
  }

  stopAll(): void {
    this.stopClip();
    this.stopReveal();
  }

  /** Schedule playback of a preloaded clip after delayMs (synchronized with server playAtServerMs). */
  async playClip(
    clipToken: string,
    clipUrl: string,
    delayMs = 0,
    onStart?: () => void,
    onEnd?: () => void
  ): Promise<void> {
    this.stopReveal();
    this.stopClip();

    let buffer = this.clipBuffers.get(clipToken);
    if (!buffer) {
      await this.preloadClip(clipToken, clipUrl);
      buffer = this.clipBuffers.get(clipToken);
    }
    if (!buffer) return;

    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }

    const startNow = () => {
      this.stopClip();
      const source = ctx.createBufferSource();
      source.buffer = buffer!;
      source.connect(this.masterGain!);
      source.onended = () => {
        if (this.currentSource === source) {
          this.currentSource = null;
          onEnd?.();
        }
      };
      this.currentSource = source;
      source.start(0);
      onStart?.();
    };

    if (delayMs > 15) {
      this.scheduledTimer = window.setTimeout(() => {
        this.scheduledTimer = null;
        startNow();
      }, delayMs);
    } else {
      startNow();
    }
  }

  playRevealUrl(url: string): void {
    this.stopAll();
    const audio = new Audio(url);
    audio.volume = this.volume;
    this.revealAudio = audio;
    void audio.play().catch(() => {});
  }

  /** Sample 12 frequency bars (0..1) for the live equalizer animation. */
  getEqualizerLevels(barCount = 12): number[] {
    if (!this.analyser || !this.currentSource) {
      return Array.from({ length: barCount }, () => 0.12);
    }
    const bins = new Uint8Array(this.analyser.frequencyBinCount);
    this.analyser.getByteFrequencyData(bins);
    const levels: number[] = [];
    for (let i = 0; i < barCount; i++) {
      const idx = Math.min(bins.length - 1, Math.floor((i * bins.length) / barCount));
      levels.push(Math.max(0.14, bins[idx] / 255));
    }
    return levels;
  }

  playSfx(kind: 'correct' | 'wrong' | 'grace' | 'podium'): void {
    if (!this.sfxEnabled) return;
    try {
      const ctx = this.ensureContext();
      if (ctx.state === 'suspended') return;
      const now = ctx.currentTime;

      const playTone = (freq: number, start: number, dur: number, type: OscillatorType, gainVal: number) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, start);
        g.gain.setValueAtTime(0.001, start);
        g.gain.exponentialRampToValueAtTime(gainVal * this.volume, start + 0.015);
        g.gain.exponentialRampToValueAtTime(0.001, start + dur);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + dur + 0.02);
      };

      if (kind === 'correct') {
        playTone(587.33, now, 0.14, 'triangle', 0.2);
        playTone(880, now + 0.09, 0.22, 'triangle', 0.24);
      } else if (kind === 'wrong') {
        playTone(196, now, 0.16, 'sawtooth', 0.14);
        playTone(155.56, now + 0.11, 0.2, 'sawtooth', 0.14);
      } else if (kind === 'grace') {
        playTone(740, now, 0.1, 'sine', 0.14);
      } else if (kind === 'podium') {
        playTone(523.25, now, 0.16, 'triangle', 0.18);
        playTone(659.25, now + 0.12, 0.16, 'triangle', 0.18);
        playTone(783.99, now + 0.24, 0.18, 'triangle', 0.2);
        playTone(1046.5, now + 0.36, 0.35, 'triangle', 0.24);
      }
    } catch {
      // Ignore SFX errors
    }
  }
}

export const soundEngine = new SoundEngine();
