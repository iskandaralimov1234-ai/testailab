// Весь звук синтезируется в браузере, аудиофайлов нет.
export class Sound {
  constructor() { this.on = localStorage.getItem('solar.sound') !== 'off'; }

  start() {
    if (this.ctx) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const c = (this.ctx = new Ctx());
    this.master = c.createGain();
    this.master.gain.value = this.on ? 0.55 : 0;
    this.master.connect(c.destination);

    const len = c.sampleRate * 3, ir = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const a = ir.getChannelData(ch); for (let i = 0; i < len; i++) a[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2.6; }
    this.verb = c.createConvolver(); this.verb.buffer = ir;
    const wet = c.createGain(); wet.gain.value = 0.7;
    this.verb.connect(wet).connect(this.master);

    // Двигатель: отфильтрованный шум и низкий тон
    const nb = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), nd = nb.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    const noise = c.createBufferSource(); noise.buffer = nb; noise.loop = true;
    this.filter = c.createBiquadFilter(); this.filter.type = 'lowpass'; this.filter.frequency.value = 90;
    this.engine = c.createGain(); this.engine.gain.value = 0;
    this.hum = c.createOscillator(); this.hum.type = 'sawtooth'; this.hum.frequency.value = 42;
    const hg = c.createGain(); hg.gain.value = 0.25;
    noise.connect(this.filter); this.hum.connect(hg).connect(this.filter);
    this.filter.connect(this.engine).connect(this.master);
    noise.start(); this.hum.start();
    this.chord();
  }

  // Медленные аккорды: один сменяет другой каждые 11 секунд
  chord() {
    const set = [[110, 164.8, 220, 277.2], [92.5, 138.6, 220, 329.6], [73.4, 146.8, 220, 370], [82.4, 164.8, 246.9, 311.1]];
    this.n = (this.n ?? -1) + 1;
    if (this.ctx.state === 'running') for (const f of set[this.n % 4]) this.tone(f, 0.028, 5, 9, 'triangle');
    setTimeout(() => this.chord(), 11000);
  }

  tone(f, vol, attack, release, type = 'sine', delay = 0) {
    const c = this.ctx, t = c.currentTime + delay, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.value = f; o.detune.value = Math.random() * 10 - 5;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + release);
    o.connect(g); g.connect(this.verb); g.connect(this.master);
    o.start(t); o.stop(t + attack + release + 0.1);
  }

  power(p) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.engine.gain.setTargetAtTime(p * 0.32, t, 0.25);
    this.filter.frequency.setTargetAtTime(80 + p * 620, t, 0.3);
    this.hum.frequency.setTargetAtTime(38 + p * 46, t, 0.3);
  }

  discover() { if (this.ctx) [440, 554.4, 659.3, 880].forEach((f, i) => this.tone(f, 0.09, 0.01, 1.6, 'sine', i * 0.11)); }
  ring(n) { if (this.ctx) this.tone(440 * 2 ** ((n % 12) / 12), 0.1, 0.005, 0.5); }
  click() { if (this.ctx) this.tone(620, 0.035, 0.004, 0.09); }

  toggle() {
    this.on = !this.on;
    localStorage.setItem('solar.sound', this.on ? 'on' : 'off');
    if (this.ctx) this.master.gain.setTargetAtTime(this.on ? 0.55 : 0, this.ctx.currentTime, 0.1);
    return this.on;
  }
}
