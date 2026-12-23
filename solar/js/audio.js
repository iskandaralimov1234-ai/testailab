// Весь звук синтезируется в браузере, аудиофайлов нет. Он спокойный, но рассчитан и на динамики ноутбука и телефона: ниже 200 Гц они почти не играют.
const LOUD = 0.8;
// Мягкие созвучия без повторяющейся мелодии: каждый раз берётся случайное, но не то же самое
const PADS = [[261.6, 392, 587.3], [220, 329.6, 493.9], [196, 293.7, 493.9], [233.1, 349.2, 523.3], [174.6, 261.6, 440]];

export class Sound {
  constructor() { this.on = localStorage.getItem('solar.sound') !== 'off'; this.last = 0; this.p = 0; this.heat = 0; }

  start(ctx) {
    if (this.ctx) { if (this.on && this.ctx.state !== 'running') this.ctx.resume?.(); return; }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!ctx && !Ctx) return;
    const c = (this.ctx = ctx ?? new Ctx());
    this.master = c.createGain();
    this.master.gain.value = this.on ? LOUD : 0;
    const soft = c.createBiquadFilter(); soft.type = 'lowpass'; soft.frequency.value = 3200; soft.Q.value = 0.3; // без резких верхов
    this.master.connect(soft).connect(c.destination);

    const len = c.sampleRate * 3, ir = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const a = ir.getChannelData(ch); for (let i = 0; i < len; i++) a[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2.6; }
    this.verb = c.createConvolver(); this.verb.buffer = ir;
    const wet = c.createGain(); wet.gain.value = 0.5;
    this.verb.connect(wet).connect(this.master);

    // Двигатель: глухой шорох без гудения
    const n = c.sampleRate * 6, nb = c.createBuffer(1, n, c.sampleRate), d = nb.getChannelData(0);
    let b = 0;
    for (let i = 0; i < n; i++) { b = (b + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = b * 3.5; }
    const fade = c.sampleRate >> 1; // концы сведены, чтобы повтор не щёлкал
    for (let i = 0; i < fade; i++) { const k = i / fade; d[i] = d[i] * Math.sqrt(k) + d[n - fade + i] * Math.sqrt(1 - k); }
    const noise = c.createBufferSource(); noise.buffer = nb; noise.loop = true; noise.loopEnd = (n - fade) / c.sampleRate;
    this.filter = c.createBiquadFilter(); this.filter.type = 'lowpass'; this.filter.frequency.value = 260;
    this.engine = c.createGain(); this.engine.gain.value = 0;
    noise.connect(this.filter).connect(this.engine).connect(this.master);
    noise.start();

    if (ctx) return;
    document.addEventListener('visibilitychange', () => { if (document.hidden) c.suspend(); else if (this.on) c.resume(); });
    if (!this.on) c.suspend();
    setTimeout(() => this.pad(), 1200);
  }

  // Мягкое созвучие, между ними остаётся тишина
  pad() {
    if (this.ctx.state === 'running') {
      let i; do i = Math.floor(Math.random() * PADS.length); while (i === this.n);
      this.n = i;
      for (const f of PADS[i]) this.tone(f, 0.03, 4, 9, 'triangle', Math.random() * 2);
    }
    setTimeout(() => this.pad(), 22000 + Math.random() * 14000);
  }

  tone(f, vol, attack, release, type = 'sine', delay = 0) {
    const c = this.ctx, t = c.currentTime + delay, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.value = f; o.detune.value = Math.random() * 6 - 3;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + release);
    o.connect(g); g.connect(this.verb); g.connect(this.master);
    o.start(t); o.stop(t + attack + release + 0.1);
  }

  // Двигатель слышен при разгоне, а на ровном ходу становится тише
  power(p, dt = 0.016) {
    if (!this.ctx) return;
    this.heat += (p - this.heat) * (1 - Math.exp(-dt / 2.5));
    const v = p * 0.13 + Math.max(0, p - this.heat) * 0.4;
    if (Math.abs(v - this.p) < 0.002) return;
    this.p = v;
    const t = this.ctx.currentTime;
    this.engine.gain.setTargetAtTime(v, t, 0.5);
    this.filter.frequency.setTargetAtTime(260 + p * 900, t, 0.6);
  }

  // Шум воздуха вокруг падающего зонда
  air(v, f) {
    if (!this.ctx) return;
    this.p = v; const t = this.ctx.currentTime;
    this.engine.gain.setTargetAtTime(v, t, 0.25); this.filter.frequency.setTargetAtTime(f, t, 0.3);
  }

  get live() { return this.ctx && this.on; }
  discover() { if (this.live) [392, 587.3].forEach((f, i) => this.tone(f, 0.075, 0.02, 1.5, 'sine', i * 0.16)); }
  ring(n) { if (this.live) this.tone(392 * 2 ** ((n % 12) / 12), 0.08, 0.01, 0.5); }
  click() { const now = performance.now(); if (this.live && now - this.last > 120) { this.last = now; this.tone(520, 0.035, 0.005, 0.09); } }

  toggle() {
    this.on = !this.on;
    localStorage.setItem('solar.sound', this.on ? 'on' : 'off');
    if (this.ctx) {
      if (this.on) this.ctx.resume();
      this.master.gain.setTargetAtTime(this.on ? LOUD : 0, this.ctx.currentTime, 0.1);
      if (this.on) this.discover(); // сразу слышно, что звук включён
      if (!this.on) setTimeout(() => { if (!this.on) this.ctx.suspend(); }, 600);
    }
    return this.on;
  }
}
