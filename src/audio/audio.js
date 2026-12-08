// All sound is synthesised live with the Web Audio API: a synthwave radio loop, engine, sirens, SFX.
// No audio files, nothing to license. Rex Static's voice uses the browser's built-in speech synthesis.

const NOTE = (n) => 440 * Math.pow(2, (n - 69) / 12);
// A minor synthwave progression: Am - F - C - G (two bars each at 100 bpm)
const PROG = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];

export class Audio {
  constructor() { this.ctx = null; this.musicOn = true; this.voiceOn = true; this.started = false; }

  start() {
    if (this.started) { this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.started = true;
    const c = this.ctx;
    this.master = c.createGain(); this.master.gain.value = 0.7; this.master.connect(c.destination);
    this.music = c.createGain(); this.music.gain.value = 0.32; this.music.connect(this.master);
    this.sfx = c.createGain(); this.sfx.gain.value = 0.6; this.sfx.connect(this.master);
    // radio-ish filter on the music bus
    this.musicFilter = c.createBiquadFilter(); this.musicFilter.type = 'lowpass'; this.musicFilter.frequency.value = 5200;
    this.musicFilter.connect(this.music);
    this.noiseBuf = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const d = this.noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // engine
    this.engOsc = c.createOscillator(); this.engOsc.type = 'sawtooth';
    this.engOsc2 = c.createOscillator(); this.engOsc2.type = 'square';
    this.engFilter = c.createBiquadFilter(); this.engFilter.type = 'lowpass'; this.engFilter.frequency.value = 400;
    this.engGain = c.createGain(); this.engGain.gain.value = 0;
    this.engOsc.connect(this.engFilter); this.engOsc2.connect(this.engFilter); this.engFilter.connect(this.engGain); this.engGain.connect(this.sfx);
    this.engOsc.start(); this.engOsc2.start();
    // siren
    this.sirenOsc = c.createOscillator(); this.sirenOsc.type = 'triangle';
    this.sirenGain = c.createGain(); this.sirenGain.gain.value = 0;
    this.sirenOsc.connect(this.sirenGain); this.sirenGain.connect(this.sfx); this.sirenOsc.start();
    this.nextBeat = c.currentTime + 0.1; this.step = 0;
    this.setMusic(this.musicOn);
  }

  setMusic(on) { this.musicOn = on; if (this.music) this.music.gain.setTargetAtTime(on ? 0.32 : 0, this.ctx.currentTime, 0.2); }
  duck(on) { if (this.music && this.musicOn) this.music.gain.setTargetAtTime(on ? 0.12 : 0.32, this.ctx.currentTime, 0.3); }

  // called every frame: schedules the music a little ahead and updates engine/siren
  update(sim, paused) {
    if (!this.ctx) return;
    const c = this.ctx, spb = 60 / 100 / 4; // 16th notes at 100 bpm
    while (this.nextBeat < c.currentTime + 0.2) { this.playStep(this.step, this.nextBeat); this.nextBeat += spb; this.step++; }
    const p = sim?.player;
    const sp = p && !paused ? p.speed : 0;
    this.engOsc.frequency.setTargetAtTime(48 + sp * 0.32, c.currentTime, 0.05);
    this.engOsc2.frequency.setTargetAtTime(24 + sp * 0.16, c.currentTime, 0.05);
    this.engFilter.frequency.setTargetAtTime(300 + sp * 3, c.currentTime, 0.05);
    this.engGain.gain.setTargetAtTime(p && !paused ? 0.05 + sp / 440 * 0.08 : 0, c.currentTime, 0.1);
    let near = 1e9;
    if (sim && !paused) for (const q of sim.police) near = Math.min(near, Math.hypot(q.x - p.x, q.y - p.y));
    const sv = near < 1100 ? (1 - near / 1100) * 0.09 : 0;
    this.sirenGain.gain.setTargetAtTime(sv, c.currentTime, 0.2);
    this.sirenOsc.frequency.setTargetAtTime(Math.sin(c.currentTime * 3) > 0 ? 960 : 720, c.currentTime, 0.03);
  }

  playStep(step, t) {
    const c = this.ctx;
    const bar = Math.floor(step / 16) % 8, s = step % 16;
    const chord = PROG[Math.floor(bar / 2)];
    // kick on 1 & 3, snare on 2 & 4, hats on 8ths
    if (s % 8 === 0) this.kick(t);
    if (s % 8 === 4) this.noise(t, 0.18, 0.22, 1800, 'bandpass');
    if (s % 2 === 0) this.noise(t, 0.03, 0.06, 8000, 'highpass');
    // bass: driving 8ths on the root
    if (s % 2 === 0) this.tone(t, NOTE(chord[0] - 24), 0.16, 'sawtooth', 0.22, 600);
    // arp
    const arp = [0, 1, 2, 1, 0, 2, 1, 2];
    if (s % 2 === 1 || bar >= 4) this.tone(t, NOTE(chord[arp[s % 8]] + 12), 0.11, 'square', 0.05, 2600);
    // pad at the start of each chord
    if (s === 0 && bar % 2 === 0) for (const n of chord) this.tone(t, NOTE(n), 3.0, 'triangle', 0.04, 1400, 0.4);
  }

  tone(t, f, dur, type, vol, cutoff, attack = 0.005) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain(), fl = c.createBiquadFilter();
    o.type = type; o.frequency.value = f; fl.type = 'lowpass'; fl.frequency.value = cutoff;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(fl); fl.connect(g); g.connect(this.musicFilter); o.start(t); o.stop(t + dur + 0.05);
  }
  kick(t) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.15);
    g.gain.setValueAtTime(0.5, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    o.connect(g); g.connect(this.musicFilter); o.start(t); o.stop(t + 0.3);
  }
  noise(t, dur, vol, freq, type, bus) {
    const c = this.ctx, s = c.createBufferSource(), g = c.createGain(), f = c.createBiquadFilter();
    s.buffer = this.noiseBuf; f.type = type; f.frequency.value = freq;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f); f.connect(g); g.connect(bus || this.musicFilter); s.start(t); s.stop(t + dur + 0.05);
  }

  // --- sound effects ---
  sfxCrash(power = 1) { if (!this.ctx) return; this.noise(this.ctx.currentTime, 0.35, 0.5 * Math.min(1, power), 900, 'lowpass', this.sfx); }
  sfxCash() {
    if (!this.ctx) return; const t = this.ctx.currentTime;
    [76, 83, 88].forEach((n, i) => this.blip(t + i * 0.07, NOTE(n), 0.18));
  }
  sfxFail() { if (!this.ctx) return; const t = this.ctx.currentTime; [64, 60, 55].forEach((n, i) => this.blip(t + i * 0.12, NOTE(n), 0.25, 'sawtooth')); }
  sfxPickup() { if (!this.ctx) return; const t = this.ctx.currentTime; [69, 76].forEach((n, i) => this.blip(t + i * 0.06, NOTE(n), 0.15)); }
  blip(t, f, dur, type = 'square') {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.value = f; g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(this.sfx); o.start(t); o.stop(t + dur + 0.05);
  }

  // Rex Static's voice: browser text-to-speech, ducking the music while he talks
  speak(text) {
    if (!this.voiceOn || typeof speechSynthesis === 'undefined') return;
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      const voices = speechSynthesis.getVoices();
      const v = voices.find((x) => /en[-_]US/i.test(x.lang) && /male|david|alex|daniel|guy|fred/i.test(x.name)) || voices.find((x) => /^en/i.test(x.lang));
      if (v) u.voice = v;
      u.rate = 1.07; u.pitch = 0.75; u.volume = 0.9;
      u.onstart = () => this.duck(true); u.onend = () => this.duck(false);
      speechSynthesis.speak(u);
    } catch { /* speech is optional */ }
  }
  stopVoice() { try { speechSynthesis.cancel(); } catch { /* */ } }
}
