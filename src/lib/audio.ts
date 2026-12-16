class LunarAudioEngine {
  private ctx: AudioContext | null = null;
  private ambientGain: GainNode | null = null;
  private motorGain: GainNode | null = null;
  private motorOsc: OscillatorNode | null = null;
  private osc1: OscillatorNode | null = null;
  private osc2: OscillatorNode | null = null;
  private lfo: OscillatorNode | null = null;
  private enabled = false;

  isEnabled(): boolean {
    return this.enabled;
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  toggle(): boolean {
    this.enabled = !this.enabled;
    if (this.enabled) {
      this.startAmbient();
    } else {
      this.stopAmbient();
    }
    return this.enabled;
  }

  private startAmbient(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    if (this.ambientGain) {
      this.ambientGain.gain.setTargetAtTime(0.05, ctx.currentTime, 0.45);
      return;
    }

    // Wind-free lunar vacuum ambient + restrained chassis transducer hum
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, ctx.currentTime);
    master.gain.setTargetAtTime(0.05, ctx.currentTime, 0.65);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(190, ctx.currentTime);
    filter.Q.setValueAtTime(1.1, ctx.currentTime);

    const osc1 = ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(55, ctx.currentTime);

    const osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(82.41, ctx.currentTime);

    const osc2Gain = ctx.createGain();
    osc2Gain.gain.setValueAtTime(0.22, ctx.currentTime);

    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(0.07, ctx.currentTime);

    const lfoGain = ctx.createGain();
    lfoGain.gain.setValueAtTime(50, ctx.currentTime);

    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);

    osc1.connect(filter);
    osc2.connect(osc2Gain);
    osc2Gain.connect(filter);
    filter.connect(master);
    master.connect(ctx.destination);

    // Subtle rover servo/engine hum (idle silent, rises cleanly during drive)
    const motorOsc = ctx.createOscillator();
    motorOsc.type = 'triangle';
    motorOsc.frequency.setValueAtTime(96, ctx.currentTime);

    const motorFilter = ctx.createBiquadFilter();
    motorFilter.type = 'lowpass';
    motorFilter.frequency.setValueAtTime(240, ctx.currentTime);

    const motorGain = ctx.createGain();
    motorGain.gain.setValueAtTime(0.0001, ctx.currentTime);

    motorOsc.connect(motorFilter);
    motorFilter.connect(motorGain);
    motorGain.connect(ctx.destination);

    osc1.start();
    osc2.start();
    lfo.start();
    motorOsc.start();

    this.ambientGain = master;
    this.motorGain = motorGain;
    this.motorOsc = motorOsc;
    this.osc1 = osc1;
    this.osc2 = osc2;
    this.lfo = lfo;
  }

  private stopAmbient(): void {
    if (this.ctx && this.ambientGain) {
      this.ambientGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.25);
    }
    if (this.ctx && this.motorGain) {
      this.motorGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.15);
    }
  }

  setEngineActivity(level: number): void {
    if (!this.enabled || !this.ctx || !this.motorGain || !this.motorOsc) return;
    const clamped = Math.max(0, Math.min(1, level));
    const now = this.ctx.currentTime;
    this.motorGain.gain.setTargetAtTime(0.0001 + clamped * 0.028, now, 0.09);
    this.motorOsc.frequency.setTargetAtTime(92 + clamped * 38, now, 0.12);
  }

  playStep(slopeRatio = 0): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    const baseFreq = 220 + Math.min(1, Math.max(0, slopeRatio)) * 130;
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.72, now + 0.06);

    gain.gain.setValueAtTime(0.032, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  playCollision(): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.16);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(340, now);

    gain.gain.setValueAtTime(0.07, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.19);
  }

  private lastSensorBeepMs = 0;

  playSensorWarning(critical: boolean): void {
    if (!this.enabled) return;
    const nowMs = Date.now();
    const cooldown = critical ? 650 : 1200;
    if (nowMs - this.lastSensorBeepMs < cooldown) return;
    this.lastSensorBeepMs = nowMs;

    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = critical ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(critical ? 760 : 520, now);
    osc.frequency.exponentialRampToValueAtTime(critical ? 640 : 480, now + 0.08);
    gain.gain.setValueAtTime(critical ? 0.045 : 0.024, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  playGoalReached(): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const notes = [440, 554.37, 659.25];
    notes.forEach((freq, i) => {
      const now = ctx.currentTime + i * 0.09;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.05, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.36);
    });
  }

  dispose(): void {
    try {
      this.osc1?.stop();
      this.osc2?.stop();
      this.lfo?.stop();
      this.motorOsc?.stop();
      void this.ctx?.close();
    } catch {
      // ignore cleanup errors
    }
    this.ctx = null;
    this.ambientGain = null;
    this.motorGain = null;
    this.motorOsc = null;
    this.osc1 = null;
    this.osc2 = null;
    this.lfo = null;
    this.enabled = false;
  }
}

export const lunarAudio = new LunarAudioEngine();
