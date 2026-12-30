import { clamp } from './utils.js';

// Procedural Web Audio API synthesizer (no external audio assets)
export function createSoundEngine() {
  return {
    ctx: null,
    masterGain: null,
    engineGain: null,
    engineFilter: null,
    osc1: null,
    osc2: null,
    osc3: null,
    screechGain: null,
    screechFilter1: null,
    screechFilter2: null,
    windGain: null,
    noiseBuffer: null,
    muted: false,
    unlocked: false,

    unlock() {
      if (this.unlocked) {
        if (this.ctx && this.ctx.state === 'suspended') {
          this.ctx.resume().catch(() => {});
        }
        return;
      }
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      try {
        const ctx = new AudioCtx();
        this.ctx = ctx;
        this.masterGain = ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : 0.72;
        this.masterGain.connect(ctx.destination);

        const shaper = ctx.createWaveShaper();
        const curve = new Float32Array(256);
        for (let i = 0; i < 256; i++) {
          const x = (i / 128) - 1;
          curve[i] = Math.tanh(x * 1.9);
        }
        shaper.curve = curve;

        this.engineFilter = ctx.createBiquadFilter();
        this.engineFilter.type = 'lowpass';
        this.engineFilter.frequency.value = 340;
        this.engineFilter.Q.value = 2.6;

        this.engineGain = ctx.createGain();
        this.engineGain.gain.value = 0.08;

        this.osc1 = ctx.createOscillator();
        this.osc1.type = 'sawtooth';
        this.osc2 = ctx.createOscillator();
        this.osc2.type = 'triangle';
        this.osc3 = ctx.createOscillator();
        this.osc3.type = 'sawtooth';

        const g1 = ctx.createGain(); g1.gain.value = 0.42;
        const g2 = ctx.createGain(); g2.gain.value = 0.55;
        const g3 = ctx.createGain(); g3.gain.value = 0.16;

        this.osc1.connect(g1).connect(this.engineFilter);
        this.osc2.connect(g2).connect(this.engineFilter);
        this.osc3.connect(g3).connect(this.engineFilter);
        this.engineFilter.connect(shaper).connect(this.engineGain).connect(this.masterGain);

        this.osc1.frequency.value = 58;
        this.osc2.frequency.value = 29;
        this.osc3.frequency.value = 87;
        this.osc1.start();
        this.osc2.start();
        this.osc3.start();

        const bufLen = ctx.sampleRate * 2;
        const noiseBuf = ctx.createBuffer(1, bufLen, ctx.sampleRate);
        const data = noiseBuf.getChannelData(0);
        for (let i = 0; i < bufLen; i++) data[i] = Math.random() * 2 - 1;
        this.noiseBuffer = noiseBuf;

        const screechSrc = ctx.createBufferSource();
        screechSrc.buffer = noiseBuf;
        screechSrc.loop = true;

        this.screechFilter1 = ctx.createBiquadFilter();
        this.screechFilter1.type = 'bandpass';
        this.screechFilter1.frequency.value = 1080;
        this.screechFilter1.Q.value = 7.5;

        this.screechFilter2 = ctx.createBiquadFilter();
        this.screechFilter2.type = 'bandpass';
        this.screechFilter2.frequency.value = 1920;
        this.screechFilter2.Q.value = 9.0;

        this.screechGain = ctx.createGain();
        this.screechGain.gain.value = 0;

        screechSrc.connect(this.screechFilter1).connect(this.screechGain);
        screechSrc.connect(this.screechFilter2).connect(this.screechGain);
        this.screechGain.connect(this.masterGain);
        screechSrc.start();

        const windSrc = ctx.createBufferSource();
        windSrc.buffer = noiseBuf;
        windSrc.loop = true;
        const windFilter = ctx.createBiquadFilter();
        windFilter.type = 'bandpass';
        windFilter.frequency.value = 520;
        windFilter.Q.value = 0.7;
        this.windGain = ctx.createGain();
        this.windGain.gain.value = 0;
        windSrc.connect(windFilter).connect(this.windGain).connect(this.masterGain);
        windSrc.start();

        this.unlocked = true;
      } catch {
        // Silently ignore audio errors on restricted devices
      }
    },

    setMuted(m) {
      this.muted = m;
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.setTargetAtTime(m ? 0 : 0.72, this.ctx.currentTime, 0.03);
      }
    },

    update(rpmNorm, throttle, slipIntensity, speedMps, racing, paused) {
      if (!this.unlocked || !this.ctx || paused) return;
      const now = this.ctx.currentTime;
      const lope = racing ? 0 : Math.sin(now * 24) * 2.2;
      const baseHz = 46 + rpmNorm * 195 + lope;
      this.osc1.frequency.setTargetAtTime(baseHz, now, 0.03);
      this.osc2.frequency.setTargetAtTime(baseHz * 0.5, now, 0.03);
      this.osc3.frequency.setTargetAtTime(baseHz * 1.498, now, 0.03);

      const cutoff = (racing ? 280 : 210) + rpmNorm * 1750 + throttle * 520;
      this.engineFilter.frequency.setTargetAtTime(cutoff, now, 0.04);

      const engTarget = racing ? (0.10 + rpmNorm * 0.14 + throttle * 0.09) : 0.055;
      this.engineGain.gain.setTargetAtTime(engTarget, now, 0.045);

      const screechTarget = racing ? clamp(slipIntensity * 0.16, 0, 0.18) : 0;
      this.screechGain.gain.setTargetAtTime(screechTarget, now, 0.035);
      this.screechFilter1.frequency.setTargetAtTime(980 + slipIntensity * 260, now, 0.05);
      this.screechFilter2.frequency.setTargetAtTime(1780 + slipIntensity * 420, now, 0.05);

      const windTarget = racing ? clamp((speedMps - 28) / 55, 0, 1) * 0.085 : 0;
      this.windGain.gain.setTargetAtTime(windTarget, now, 0.12);
    },

    playShiftPop() {
      if (!this.unlocked || !this.ctx || !this.noiseBuffer || this.muted) return;
      const now = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const f = this.ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 340;
      f.Q.value = 1.4;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.24, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      src.connect(f).connect(g).connect(this.masterGain);
      src.start(now);
      src.stop(now + 0.12);
    },

    playWallHit(strength) {
      if (!this.unlocked || !this.ctx || !this.noiseBuffer || this.muted) return;
      const now = this.ctx.currentTime;
      const amp = clamp(strength, 0.15, 1.0);
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(145, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.18);
      const og = this.ctx.createGain();
      og.gain.setValueAtTime(0.32 * amp, now);
      og.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.connect(og).connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.24);

      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const f = this.ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 1400;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.18 * amp, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
      src.connect(f).connect(ng).connect(this.masterGain);
      src.start(now);
      src.stop(now + 0.16);
    },

    playChime(freqs) {
      if (!this.unlocked || !this.ctx || this.muted) return;
      const now = this.ctx.currentTime;
      freqs.forEach((hz, idx) => {
        const osc = this.ctx.createOscillator();
        osc.type = 'sine';
        const t0 = now + idx * 0.065;
        osc.frequency.setValueAtTime(hz, t0);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.001, t0);
        g.gain.linearRampToValueAtTime(0.11, t0 + 0.015);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.34);
        osc.connect(g).connect(this.masterGain);
        osc.start(t0);
        osc.stop(t0 + 0.36);
      });
    },
  };
}
