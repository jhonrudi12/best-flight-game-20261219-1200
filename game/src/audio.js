// audio.js — fully procedural WebAudio sound: engine hum that follows the throttle,
// wind rush that follows airspeed, ring chimes, stall horn, touchdown thump, rain patter
// and a slow ambient pad for the menus. No audio files, nothing fetched; the context is
// created on the first user gesture so browsers never block it.

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.engineOsc = null;
    this.engineGain = null;
    this.engineFilter = null;
    this.windSource = null;
    this.windGain = null;
    this.windFilter = null;
    this.rainGain = null;
    this.padNodes = [];
    this.padGain = null;
    this.lastHorn = 0;
  }

  /** Create the context lazily on first interaction; safe to call repeatedly. */
  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return true;
    }
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return false;
    this.ctx = new AudioCtor();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.9;
    this.master.connect(this.ctx.destination);
    this.buildEngine();
    this.buildWind();
    this.buildRain();
    return true;
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master) this.master.gain.value = muted ? 0 : 0.9;
  }

  noiseBuffer(seconds = 2) {
    const rate = this.ctx.sampleRate;
    const buffer = this.ctx.createBuffer(1, rate * seconds, rate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i += 1) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.04 * white) / 1.04; // brown-ish, softer than white noise
      data[i] = last * 3.2;
    }
    return buffer;
  }

  buildEngine() {
    const ctx = this.ctx;
    this.engineOsc = ctx.createOscillator();
    this.engineOsc.type = 'sawtooth';
    this.engineOsc.frequency.value = 55;
    const sub = ctx.createOscillator();
    sub.type = 'square';
    sub.frequency.value = 28;
    this.engineSub = sub;
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 420;
    this.engineFilter.Q.value = 2.2;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineOsc.connect(this.engineFilter);
    sub.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.master);
    this.engineOsc.start();
    sub.start();
  }

  buildWind() {
    const ctx = this.ctx;
    this.windSource = ctx.createBufferSource();
    this.windSource.buffer = this.noiseBuffer(3);
    this.windSource.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 600;
    this.windFilter.Q.value = 0.6;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    this.windSource.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.master);
    this.windSource.start();
  }

  buildRain() {
    const ctx = this.ctx;
    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer(2);
    source.loop = true;
    source.playbackRate.value = 1.7;
    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 2400;
    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0;
    source.connect(filter);
    filter.connect(this.rainGain);
    this.rainGain.connect(this.master);
    source.start();
  }

  /** Called every frame while flying: engine pitch/gain and wind follow the aircraft. */
  updateFlight(flight, weatherRain) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const throttle = flight.engineOut ? 0 : flight.throttle;
    const rpm = 48 + throttle * 128 + flight.speed * 0.22;
    this.engineOsc.frequency.setTargetAtTime(rpm, t, 0.08);
    this.engineSub.frequency.setTargetAtTime(rpm * 0.5, t, 0.08);
    this.engineFilter.frequency.setTargetAtTime(320 + throttle * 1500, t, 0.1);
    const engineLevel = flight.crashed ? 0 : 0.028 + throttle * 0.085;
    this.engineGain.gain.setTargetAtTime(engineLevel, t, 0.12);
    const windLevel = Math.min(0.16, (flight.speed / 120) * 0.15) * (flight.onGround ? 0.35 : 1);
    this.windGain.gain.setTargetAtTime(windLevel, t, 0.15);
    this.windFilter.frequency.setTargetAtTime(380 + flight.speed * 11, t, 0.2);
    this.rainGain.gain.setTargetAtTime((weatherRain || 0) * 0.045, t, 0.4);
  }

  silenceFlight() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.engineGain.gain.setTargetAtTime(0, t, 0.15);
    this.windGain.gain.setTargetAtTime(0, t, 0.2);
    this.rainGain.gain.setTargetAtTime(0, t, 0.3);
  }

  tone(freq, duration, type = 'sine', gain = 0.12, delay = 0, slideTo = null) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, start + duration);
    amp.gain.setValueAtTime(0, start);
    amp.gain.linearRampToValueAtTime(gain, start + 0.015);
    amp.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(amp);
    amp.connect(this.master);
    osc.start(start);
    osc.stop(start + duration + 0.05);
  }

  /** Golden ring: a bright two-note chime, higher when flown through the centre. */
  ringChime(centred) {
    this.tone(centred ? 1046 : 880, 0.34, 'sine', 0.14);
    this.tone(centred ? 1568 : 1318, 0.42, 'sine', 0.1, 0.07);
    if (centred) this.tone(2093, 0.5, 'triangle', 0.07, 0.14);
  }

  objectiveDone() {
    this.tone(659, 0.22, 'triangle', 0.12);
    this.tone(988, 0.34, 'triangle', 0.12, 0.1);
  }

  click() {
    this.tone(720, 0.07, 'triangle', 0.06);
  }

  coin() {
    this.tone(1318, 0.12, 'square', 0.045);
    this.tone(1760, 0.22, 'square', 0.04, 0.07);
  }

  /** Stall horn: short repeating buzz, rate-limited by the caller through lastHorn. */
  stallHorn(nowSeconds) {
    if (!this.ctx || nowSeconds - this.lastHorn < 0.42) return;
    this.lastHorn = nowSeconds;
    this.tone(392, 0.3, 'square', 0.05, 0, 370);
  }

  touchdownThump(sink) {
    if (!this.ctx) return;
    const strength = Math.min(0.3, 0.06 + sink * 0.035);
    this.tone(74, 0.32, 'sine', strength, 0, 42);
    this.tone(120, 0.14, 'triangle', strength * 0.5, 0.01, 70);
  }

  crashNoise() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer(1);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(900, ctx.currentTime);
    filter.frequency.exponentialRampToValueAtTime(90, ctx.currentTime + 0.8);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.34, ctx.currentTime);
    amp.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.9);
    source.connect(filter);
    filter.connect(amp);
    amp.connect(this.master);
    source.start();
    this.tone(58, 0.8, 'sine', 0.26, 0, 30);
  }

  victoryFanfare(stars) {
    const notes = [523, 659, 784, 1046];
    notes.slice(0, 2 + stars).forEach((freq, i) => {
      this.tone(freq, 0.5, 'triangle', 0.13, i * 0.13);
    });
    this.tone(1318, 0.8, 'sine', 0.08, 0.55);
  }

  /** Slow major-pad chords under the menus; start/stop with screen changes. */
  startPad() {
    if (!this.ctx || this.padNodes.length) return;
    const ctx = this.ctx;
    this.padGain = ctx.createGain();
    this.padGain.gain.value = 0;
    this.padGain.gain.setTargetAtTime(0.035, ctx.currentTime, 1.2);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 900;
    this.padGain.connect(filter);
    filter.connect(this.master);
    // Cmaj9-ish voicing, gently detuned pairs for width.
    [130.81, 196.0, 246.94, 293.66, 392.0].forEach((freq) => {
      [-4, 4].forEach((detune) => {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.value = freq;
        osc.detune.value = detune;
        const lfo = ctx.createOscillator();
        lfo.frequency.value = 0.05 + Math.random() * 0.06;
        const lfoGain = ctx.createGain();
        lfoGain.gain.value = 3;
        lfo.connect(lfoGain);
        lfoGain.connect(osc.detune);
        osc.connect(this.padGain);
        osc.start();
        lfo.start();
        this.padNodes.push(osc, lfo);
      });
    });
  }

  stopPad() {
    if (!this.ctx || !this.padNodes.length) return;
    const nodes = this.padNodes;
    this.padNodes = [];
    if (this.padGain) this.padGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.4);
    window.setTimeout(() => nodes.forEach((node) => { try { node.stop(); } catch { /* already stopped */ } }), 1400);
  }
}
