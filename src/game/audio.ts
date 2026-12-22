export class RaceAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineOscA: OscillatorNode | null = null;
  private engineOscB: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private noiseSource: AudioBufferSourceNode | null = null;
  private screechGain: GainNode | null = null;
  private screechFilter: BiquadFilterNode | null = null;
  private boostGain: GainNode | null = null;
  private muted = false;
  private unlocked = false;

  public unlock(): void {
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.34;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Dual-oscillator supercar engine
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 420;
      filter.Q.value = 2.6;

      const engGain = ctx.createGain();
      engGain.gain.value = 0;

      const oscA = ctx.createOscillator();
      oscA.type = 'sawtooth';
      oscA.frequency.value = 62;

      const oscB = ctx.createOscillator();
      oscB.type = 'triangle';
      oscB.frequency.value = 124;

      oscA.connect(filter);
      oscB.connect(filter);
      filter.connect(engGain);
      engGain.connect(master);

      oscA.start();
      oscB.start();

      this.engineOscA = oscA;
      this.engineOscB = oscB;
      this.engineFilter = filter;
      this.engineGain = engGain;

      // Shared white noise buffer for tire screech & nitro whoosh
      const sampleRate = ctx.sampleRate;
      const buffer = ctx.createBuffer(1, sampleRate * 2, sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        data[i] = Math.random() * 2 - 1;
      }

      const screechSrc = ctx.createBufferSource();
      screechSrc.buffer = buffer;
      screechSrc.loop = true;

      const screechFilter = ctx.createBiquadFilter();
      screechFilter.type = 'bandpass';
      screechFilter.frequency.value = 1400;
      screechFilter.Q.value = 3.5;

      const screechGain = ctx.createGain();
      screechGain.gain.value = 0;

      screechSrc.connect(screechFilter);
      screechFilter.connect(screechGain);
      screechGain.connect(master);
      screechSrc.start();

      this.noiseSource = screechSrc;
      this.screechFilter = screechFilter;
      this.screechGain = screechGain;

      const boostSrc = ctx.createBufferSource();
      boostSrc.buffer = buffer;
      boostSrc.loop = true;

      const boostFilter = ctx.createBiquadFilter();
      boostFilter.type = 'bandpass';
      boostFilter.frequency.value = 620;
      boostFilter.Q.value = 0.8;

      const boostGain = ctx.createGain();
      boostGain.gain.value = 0;

      boostSrc.connect(boostFilter);
      boostFilter.connect(boostGain);
      boostGain.connect(master);
      boostSrc.start();
      this.boostGain = boostGain;

      this.unlocked = true;
    } catch {
      // Ignore audio init errors in headless browsers
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.34, this.ctx.currentTime, 0.04);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public updateContinuous(params: {
    active: boolean;
    speed: number;
    throttle: boolean;
    drifting: boolean;
    boosting: boolean;
  }): void {
    if (!this.ctx || !this.engineGain || !this.engineOscA || !this.engineOscB || !this.engineFilter) return;
    const now = this.ctx.currentTime;
    if (!params.active || this.muted) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.06);
      this.screechGain?.gain.setTargetAtTime(0, now, 0.05);
      this.boostGain?.gain.setTargetAtTime(0, now, 0.05);
      return;
    }

    const speedRatio = Math.min(1.4, Math.abs(params.speed) / 56);
    const gearMod = (speedRatio * 5.2) % 1;
    const baseFreq = 58 + speedRatio * 145 + gearMod * 36 + (params.boosting ? 28 : 0);

    this.engineOscA.frequency.setTargetAtTime(baseFreq, now, 0.05);
    this.engineOscB.frequency.setTargetAtTime(baseFreq * 1.98, now, 0.05);
    this.engineFilter.frequency.setTargetAtTime(
      340 + speedRatio * 1200 + (params.throttle ? 320 : 0) + (params.boosting ? 600 : 0),
      now,
      0.06
    );
    this.engineGain.gain.setTargetAtTime(
      params.throttle ? 0.19 : 0.11,
      now,
      0.06
    );

    if (this.screechGain && this.screechFilter) {
      const targetScreech = params.drifting ? Math.min(0.14, speedRatio * 0.12) : 0;
      this.screechGain.gain.setTargetAtTime(targetScreech, now, 0.04);
      this.screechFilter.frequency.setTargetAtTime(1150 + speedRatio * 480, now, 0.05);
    }

    if (this.boostGain) {
      this.boostGain.gain.setTargetAtTime(params.boosting ? 0.14 : 0, now, 0.05);
    }
  }

  public playCountdownBeep(isGo: boolean): void {
    this.tone(isGo ? 880 : 440, isGo ? 0.34 : 0.16, isGo ? 'triangle' : 'sine', 0.28);
  }

  public playBoostPad(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(920, now + 0.24);
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.3);
  }

  public playCollision(strength = 0.5): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    const clamped = Math.max(0.15, Math.min(1, strength));
    osc.frequency.setValueAtTime(140 * (0.9 + Math.random() * 0.2), now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.16);
    gain.gain.setValueAtTime(0.28 * clamped, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  public playLapChime(): void {
    this.tone(523.25, 0.14, 'triangle', 0.24);
    setTimeout(() => this.tone(659.25, 0.14, 'triangle', 0.24), 90);
    setTimeout(() => this.tone(783.99, 0.28, 'triangle', 0.26), 180);
  }

  public playFinishFanfare(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => {
      setTimeout(() => this.tone(n, idx === notes.length - 1 ? 0.55 : 0.16, 'triangle', 0.28), idx * 120);
    });
  }

  private tone(freq: number, duration: number, type: OscillatorType, volume: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  public dispose(): void {
    try {
      this.noiseSource?.stop();
      this.engineOscA?.stop();
      this.engineOscB?.stop();
      void this.ctx?.close();
    } catch {
      // ignore
    }
    this.ctx = null;
    this.unlocked = false;
  }
}
