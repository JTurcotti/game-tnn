// WebAudio synthesis: meows (glottal sawtooth through moving formant
// filters), a continuous purr (amplitude-modulated filtered noise), and hisses.
// Sounds are panned and attenuated relative to the listener (the camera).

export class Audio {
  constructor() {
    this.ctx = null;
    this.listener = null; // { pos, yaw }
    this.purrLevel = 0;
    this.counts = { meow: 0, hiss: 0 };
  }

  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const c = this.ctx = new AC();
    this.master = c.createGain(); this.master.gain.value = 0.8;
    this.master.connect(c.destination);
    const len = c.sampleRate * 2;
    this.noise = c.createBuffer(1, len, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.buildPurr();
  }

  buildPurr() {
    const c = this.ctx;
    const src = c.createBufferSource(); src.buffer = this.noise; src.loop = true;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420; lp.Q.value = 0.7;
    const body = c.createBiquadFilter(); body.type = 'peaking'; body.frequency.value = 110; body.gain.value = 10;
    const am = c.createGain(); am.gain.value = 0;
    // 26 Hz pulse train modulating the noise: the purr's flutter.
    const lfo = c.createOscillator(); lfo.type = 'sawtooth'; lfo.frequency.value = 26;
    const lfoGain = c.createGain(); lfoGain.gain.value = 0.5;
    const off = c.createConstantSource(); off.offset.value = 0.5;
    lfo.connect(lfoGain).connect(am.gain); off.connect(am.gain);
    // Slow breathing swell.
    const breath = c.createGain(); breath.gain.value = 0.7;
    const blfo = c.createOscillator(); blfo.frequency.value = 0.55;
    const bg = c.createGain(); bg.gain.value = 0.3;
    blfo.connect(bg).connect(breath.gain);
    this.purrOut = c.createGain(); this.purrOut.gain.value = 0;
    src.connect(lp).connect(body).connect(am).connect(breath).connect(this.purrOut).connect(this.master);
    src.start(); lfo.start(); off.start(); blfo.start();
  }

  spatial(pos) {
    const c = this.ctx;
    const g = c.createGain(), pan = c.createStereoPanner();
    let vol = 1, p = 0;
    if (pos && this.listener) {
      const dx = pos.x - this.listener.pos.x, dz = pos.z - this.listener.pos.z;
      const d = Math.hypot(dx, dz);
      vol = 1 / (1 + d * 0.25);
      // Listener yaw: camera heading; right is -x when facing +z.
      const s = Math.sin(this.listener.yaw), co = Math.cos(this.listener.yaw);
      const right = -(dx * co - dz * s);
      p = Math.max(-1, Math.min(1, right / Math.max(d, 1)));
    }
    g.gain.value = vol; pan.pan.value = p;
    g.connect(pan).connect(this.master);
    return g;
  }

  // A meow: pitch and length vary by cat size and temperament.
  meow(pos = null, size = 1, type = 'player') {
    this.counts.meow++;
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime;
    const base = (type === 'player' ? 620 : 520 + Math.random() * 260) / size;
    const dur = (type === 'grumpy' ? 0.75 : 0.5) + Math.random() * 0.25;
    const osc = c.createOscillator(); osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(base * 0.8, t);
    osc.frequency.linearRampToValueAtTime(base * 1.25, t + dur * 0.35);
    osc.frequency.linearRampToValueAtTime(base * (type === 'grumpy' ? 0.55 : 0.75), t + dur);
    const vib = c.createOscillator(); vib.frequency.value = 6.5;
    const vg = c.createGain(); vg.gain.value = base * 0.02;
    vib.connect(vg).connect(osc.frequency);
    const f1 = c.createBiquadFilter(); f1.type = 'bandpass'; f1.Q.value = 6;
    f1.frequency.setValueAtTime(500, t); f1.frequency.linearRampToValueAtTime(1100, t + dur * 0.4);
    f1.frequency.linearRampToValueAtTime(650, t + dur);
    const f2 = c.createBiquadFilter(); f2.type = 'bandpass'; f2.Q.value = 8;
    f2.frequency.setValueAtTime(2300, t); f2.frequency.linearRampToValueAtTime(1500, t + dur);
    const env = c.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(0.9, t + 0.06);
    env.gain.setValueAtTime(0.9, t + dur * 0.6);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const out = this.spatial(pos);
    const mix = c.createGain(); mix.gain.value = 0.5;
    osc.connect(f1).connect(env); osc.connect(f2).connect(mix).connect(env);
    env.connect(out);
    osc.start(t); vib.start(t); osc.stop(t + dur + 0.05); vib.stop(t + dur + 0.05);
  }

  hiss(pos = null) {
    this.counts.hiss++;
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime;
    const src = c.createBufferSource(); src.buffer = this.noise;
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2600;
    const env = c.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(0.5, t + 0.05);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
    src.connect(hp).connect(env).connect(this.spatial(pos));
    src.start(t, Math.random()); src.stop(t + 1);
  }

  // Called each frame with the strongest purr level (0-1) among nearby cats.
  setPurr(level) {
    this.purrLevel = level;
    if (!this.ctx) return;
    this.purrOut.gain.setTargetAtTime(level * 0.6, this.ctx.currentTime, 0.3);
  }
}
