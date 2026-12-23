// Голос бортового компьютера: синтез речи браузера.
import { L } from './i18n.js';

const S = window.speechSynthesis;
S?.getVoices(); // часть браузеров отдаёт список только после первого запроса
const pickVoice = () => {
  const fit = (S?.getVoices() || []).filter((v) => v.lang.toLowerCase().replace('_', '-').split('-')[0] === L.voice);
  return fit.find((v) => /natural|premium|enhanced|google/i.test(v.name)) || fit[0];
};
let current = null, after = null;
export const voice = {
  get can() { return !!pickVoice(); },
  get talking() { return !!current; },
  say(text, onEnd) {
    this.stop();
    const v = pickVoice(); if (!v) return false;
    const u = new SpeechSynthesisUtterance(text.replace(/«|»|“|”/g, '').replace(/≈/g, ''));
    u.voice = v; u.lang = v.lang; u.rate = 0.98;
    u.onend = u.onerror = () => { if (current === u) this.stop(); };
    current = u; after = onEnd; S.speak(u);
    return true;
  },
  stop() { const f = after; current = after = null; S?.cancel(); f?.(); },
};
