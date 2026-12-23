// Голос бортового компьютера: готовая запись, а если её нет, синтез речи браузера.
import { L, lang } from './i18n.js';
import { VOICED } from './voiced.js';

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
  // id — имя записи: тело или номер урока
  say(text, onEnd, id) {
    this.stop();
    if (!VOICED[lang]?.includes(id)) return this.read(text, onEnd);
    const a = new Audio(new URL(`../voice/${lang}/${id}.mp3`, import.meta.url).href);
    const fail = () => { if (current !== a) return; current = after = null; if (!this.read(text, onEnd)) onEnd?.(); };
    a.onended = () => { if (current === a) this.stop(); }; a.onerror = fail;
    current = a; after = onEnd; a.play().catch(fail);
    return true;
  },
  read(text, onEnd) {
    const v = pickVoice(); if (!v) return false;
    const u = new SpeechSynthesisUtterance(text.replace(/«|»|“|”/g, '').replace(/≈/g, ''));
    u.voice = v; u.lang = v.lang; u.rate = 0.98;
    u.onend = u.onerror = () => { if (current === u) this.stop(); };
    current = u; after = onEnd; S.speak(u);
    return true;
  },
  stop() { const f = after; if (current instanceof Audio) current.pause(); current = after = null; S?.cancel(); f?.(); },
};
