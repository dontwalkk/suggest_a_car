export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.started = false;
    this.categories = {
      master: { vol: 0.75, muted: false },
      engine: { vol: 0.65, muted: false },
      sfx: { vol: 0.75, muted: false },
      ambient: { vol: 0.4, muted: false },
      music: { vol: 0.45, muted: false }
    };
    this.gains = {};
    this.engineNodes = null;
    this.squealNode = null;
    this.nitroNode = null;
    this.sirenTimer = 0;
    this.musicTimer = null;
    this.musicPlaying = false;
  }

  init() {
    if (this.started) {
      if (this.ctx?.state === 'suspended') this.ctx.resume();
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.started = true;

    const master = this.ctx.createGain();
    master.connect(this.ctx.destination);
    this.gains.master = master;

    for (const key of ['engine', 'sfx', 'ambient', 'music']) {
      const g = this.ctx.createGain();
      g.connect(master);
      this.gains[key] = g;
    }

    this.applyVolumes();
    this.setupEngine();
    this.setupNoiseLoops();
    this.setupAmbient();
  }

  applyVolumes() {
    if (!this.ctx) return;
    for (const [key, cfg] of Object.entries(this.categories)) {
      const g = this.gains[key];
      if (g) {
        g.gain.setTargetAtTime(cfg.muted ? 0 : cfg.vol, this.ctx.currentTime, 0.03);
      }
    }
  }

  setCategory(cat, vol, muted) {
    if (!this.categories[cat]) return;
    if (typeof vol === 'number') this.categories[cat].vol = Math.max(0, Math.min(1, vol));
    if (typeof muted === 'boolean') this.categories[cat].muted = muted;
    this.applyVolumes();
  }

  setupEngine() {
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc1.type = 'sawtooth';
    osc2.type = 'triangle';
    osc1.frequency.value = 55;
    osc2.frequency.value = 27.5;

    filter.type = 'lowpass';
    filter.frequency.value = 260;
    filter.Q.value = 2.5;
    gain.gain.value = 0.06;

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(this.gains.engine);

    osc1.start();
    osc2.start();
    this.engineNodes = { osc1, osc2, filter, gain };
  }

  createNoiseBuffer() {
    const bufferSize = this.ctx.sampleRate * 2;
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  setupNoiseLoops() {
    const noiseBuf = this.createNoiseBuffer();

    // Tire squeal
    const squealSrc = this.ctx.createBufferSource();
    squealSrc.buffer = noiseBuf;
    squealSrc.loop = true;
    const squealFilter = this.ctx.createBiquadFilter();
    squealFilter.type = 'bandpass';
    squealFilter.frequency.value = 1150;
    squealFilter.Q.value = 7;
    const squealGain = this.ctx.createGain();
    squealGain.gain.value = 0;
    squealSrc.connect(squealFilter);
    squealFilter.connect(squealGain);
    squealGain.connect(this.gains.sfx);
    squealSrc.start();
    this.squealNode = { gain: squealGain, filter: squealFilter };

    // Nitro whoosh
    const nitroSrc = this.ctx.createBufferSource();
    nitroSrc.buffer = noiseBuf;
    nitroSrc.loop = true;
    const nitroFilter = this.ctx.createBiquadFilter();
    nitroFilter.type = 'bandpass';
    nitroFilter.frequency.value = 600;
    nitroFilter.Q.value = 1.6;
    const nitroGain = this.ctx.createGain();
    nitroGain.gain.value = 0;
    nitroSrc.connect(nitroFilter);
    nitroFilter.connect(nitroGain);
    nitroGain.connect(this.gains.sfx);
    nitroSrc.start();
    this.nitroNode = { gain: nitroGain, filter: nitroFilter };
  }

  setupAmbient() {
    const noiseBuf = this.createNoiseBuffer();
    const ambSrc = this.ctx.createBufferSource();
    ambSrc.buffer = noiseBuf;
    ambSrc.loop = true;
    const ambFilter = this.ctx.createBiquadFilter();
    ambFilter.type = 'lowpass';
    ambFilter.frequency.value = 190;
    const ambGain = this.ctx.createGain();
    ambGain.gain.value = 0.08;
    ambSrc.connect(ambFilter);
    ambFilter.connect(ambGain);
    ambGain.connect(this.gains.ambient);
    ambSrc.start();
  }

  updateDriving({ rpmNorm, throttle, enginePitch = 1, isElectric = false, driftIntensity = 0, nitro = false, inVehicle = true, speedMph = 0, wantedLevel = 0, dt = 0.016 }) {
    if (!this.started || !this.ctx) return;
    const now = this.ctx.currentTime;

    if (this.engineNodes) {
      if (isElectric) {
        // High-tech EV inverter whine
        const evHz = 95 + Math.min(750, speedMph * 7.2);
        this.engineNodes.osc1.type = 'sine';
        this.engineNodes.osc2.type = 'triangle';
        this.engineNodes.osc1.frequency.setTargetAtTime(evHz, now, 0.03);
        this.engineNodes.osc2.frequency.setTargetAtTime(evHz * 2, now, 0.03);
        this.engineNodes.filter.frequency.setTargetAtTime(1400 + speedMph * 8, now, 0.04);
        const evVol = inVehicle ? (throttle ? 0.06 + Math.min(0.08, speedMph * 0.001) : 0.015) : 0.003;
        this.engineNodes.gain.gain.setTargetAtTime(evVol, now, 0.05);
      } else {
        this.engineNodes.osc1.type = 'sawtooth';
        this.engineNodes.osc2.type = 'triangle';
        const baseHz = (38 + rpmNorm * 145) * enginePitch;
        this.engineNodes.osc1.frequency.setTargetAtTime(baseHz, now, 0.04);
        this.engineNodes.osc2.frequency.setTargetAtTime(baseHz * 0.5, now, 0.04);
        this.engineNodes.filter.frequency.setTargetAtTime(220 + rpmNorm * 950 + (throttle ? 240 : 0), now, 0.05);
        const targetVol = inVehicle ? 0.045 + rpmNorm * 0.09 + (throttle ? 0.03 : 0) : 0.005;
        this.engineNodes.gain.gain.setTargetAtTime(targetVol, now, 0.06);
      }
    }

    if (this.squealNode) {
      const squealVol = inVehicle && driftIntensity > 0.15 && speedMph > 12 ? Math.min(0.24, driftIntensity * 0.22) : 0;
      this.squealNode.gain.gain.setTargetAtTime(squealVol, now, 0.05);
      this.squealNode.filter.frequency.setTargetAtTime(950 + Math.min(500, speedMph * 5), now, 0.05);
    }

    if (this.nitroNode) {
      this.nitroNode.gain.gain.setTargetAtTime(nitro && inVehicle ? 0.22 : 0, now, 0.04);
      this.nitroNode.filter.frequency.setTargetAtTime(nitro ? 850 : 400, now, 0.08);
    }

    if (wantedLevel > 0) {
      this.sirenTimer += dt;
      if (this.sirenTimer >= 0.45) {
        this.sirenTimer = 0;
        this.playSirenChirp(wantedLevel);
      }
    }
  }

  playSirenChirp(level) {
    if (!this.started || !this.ctx) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    const now = this.ctx.currentTime;
    osc.frequency.setValueAtTime(640, now);
    osc.frequency.linearRampToValueAtTime(920, now + 0.22);
    osc.frequency.linearRampToValueAtTime(640, now + 0.44);
    g.gain.setValueAtTime(0.035 + level * 0.008, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.44);
    osc.connect(g);
    g.connect(this.gains.ambient);
    osc.start(now);
    osc.stop(now + 0.45);
  }

  playCrash(intensity = 0.5) {
    if (!this.started || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(32, now + 0.25);
    g.gain.setValueAtTime(Math.min(0.45, 0.15 + intensity * 0.35), now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(g);
    g.connect(this.gains.sfx);
    osc.start(now);
    osc.stop(now + 0.3);
  }

  playBeep(freq = 660, duration = 0.12) {
    if (!this.started || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(g);
    g.connect(this.gains.sfx);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  startMenuMusic() {
    this.init();
    if (!this.ctx || this.musicPlaying) return;
    this.musicPlaying = true;
    const notes = [110, 130.81, 164.81, 196, 220, 196, 164.81, 146.83];
    let step = 0;

    this.musicTimer = setInterval(() => {
      if (!this.musicPlaying || !this.ctx) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(notes[step % notes.length], now);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(620, now);
      g.gain.setValueAtTime(0.06, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
      osc.connect(filter);
      filter.connect(g);
      g.connect(this.gains.music);
      osc.start(now);
      osc.stop(now + 0.34);
      step++;
    }, 340);
  }

  stopMenuMusic() {
    this.musicPlaying = false;
    if (this.musicTimer) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
  }
}

