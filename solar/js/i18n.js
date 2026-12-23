// Языки. L — тексты текущего языка, t(ключ, {подстановки}) — строка интерфейса.
export const LANGS = { ru: 'Русский', uz: 'Oʻzbekcha', en: 'English' };
export let L, lang;

export function firstLang() {
  let saved = null;
  try { saved = localStorage.getItem('solar.lang'); } catch { /* хранилище закрыто */ }
  const asked = new URLSearchParams(location.search).get('lang');
  return [asked, saved, ...(navigator.languages || []).map((l) => l.slice(0, 2).toLowerCase())].find((l) => LANGS[l]) || 'ru';
}
export async function loadLang(code) {
  L = (await import(`./lang/${code}.js`)).default; lang = code;
}
export async function saveLang(code) {
  await loadLang(code);
  try { localStorage.setItem('solar.lang', code); } catch { /* не страшно */ }
}
export const t = (key, vars) => {
  const s = L.ui[key] ?? key;
  return vars ? s.replace(/\{(\w+)\}/g, (_, k) => vars[k]) : s;
};
export const nf = (x, max = 0, min = max) => x.toLocaleString(L.locale, { minimumFractionDigits: min, maximumFractionDigits: max });

// Дата словами. Узбекский в части браузеров не поддержан, поэтому у него свой формат
export function dateWords(ms, { short = false, utc = false } = {}) {
  if (L.date) { const d = new Date(ms); return utc ? L.date(d.getUTCDate(), d.getUTCMonth(), d.getUTCFullYear()) : L.date(d.getDate(), d.getMonth(), d.getFullYear()); }
  return new Intl.DateTimeFormat(L.locale, { day: 'numeric', month: short ? 'short' : 'long', year: 'numeric', ...(utc && { timeZone: 'UTC' }) }).format(ms);
}

// Факт вида [ключ, значение, единица]
export const factLabel = ([key]) => L.labels[key];
export function factValue([, v, unit]) {
  if (Array.isArray(v)) return L.units.hm(...v);
  const s = typeof v === 'number' ? (unit === 'cal' ? String(v) : nf(v, 2, 0)) : L.locale.startsWith('en') ? v.replace(',', '.') : v;
  return L.units[unit](s, v);
}

// Тексты разметки: data-t — содержимое, data-ta — подпись для чтения с экрана
export function translatePage() {
  document.documentElement.lang = lang;
  document.title = t('title');
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = t(el.dataset.t);
  for (const el of document.querySelectorAll('[data-ta]')) el.setAttribute('aria-label', t(el.dataset.ta));
}
