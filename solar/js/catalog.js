// Список всех спутников: по планетам, с поиском. Нажатие ведёт к спутнику.
import { L, t, nf, lang } from './i18n.js';

const $ = (id) => document.getElementById(id);

export class Catalog {
  // game: { moons, world, found, open(dialogId), choose(id), family(planetId) }
  constructor(game) {
    this.game = game; this.at = 'saturn';
    this.tabs = game.moons.fams.map((f) => {
      const b = document.createElement('button'); b.type = 'button'; b.dataset.id = f.id; b.style.setProperty('--c', f.planet.color);
      b.onclick = () => { this.at = f.id; this.show(true); };
      $('mTabs').append(b); return b;
    });
    $('mFind').oninput = () => this.show();
    $('mWhole').onclick = () => { $('moons').close(); game.family(this.at); };
  }
  open(id) { this.at = id; $('mFind').value = ''; this.game.open('moons'); this.show(true); if (matchMedia('(pointer: fine)').matches) $('mFind').focus(); }
  show(top) {
    $('mFind').placeholder = t('moonsFind');
    if (!$('moons').open) return;
    const { moons, world, found } = this.game, fam = moons.fams.find((f) => f.id === this.at), ask = $('mFind').value.trim().toLowerCase();
    moons.fams.forEach((f, i) => { this.tabs[i].innerHTML = `${L.bodies[f.id][0]} <b>${f.ids.length}</b>`; this.tabs[i].setAttribute('aria-pressed', f === fam); });
    const plain = (s) => s.toLowerCase().replace(/[\s/]/g, '');
    // С запросом ищем сразу у всех планет
    const list = (ask ? moons.fams.flatMap((f) => f.ids) : fam.ids).map((id) => world.byId[id]).filter((b) => !ask || plain(`${b.name}|${b.en ?? b.id}`).includes(plain(ask)));
    list.sort((a, b) => b.km - a.km || a.name.localeCompare(b.name, L.locale, { numeric: true }));
    $('mHead').textContent = ask ? t('moonsFound', { n: list.length }) : L.moonsAbout[this.at];
    $('mWhole').hidden = !!ask; $('mWhole').textContent = t('moonsWhole', { n: L.bodies[this.at][0] });
    $('mRows').replaceChildren(...list.map((b) => {
      const r = document.createElement('button'), size = b.unknown ? '?' : `${b.est ? '≈ ' : ''}${nf(b.km * 2, b.km < 5 ? 1 : 0, 0)}`;
      r.type = 'button'; r.style.setProperty('--c', b.color); r.className = found.has(b.id) ? 'found' : ''; r.lang = lang;
      r.innerHTML = '<i></i><span></span><em></em><small></small>';
      r.children[1].textContent = b.name; r.children[2].textContent = t('kmShort', { n: size }); r.children[3].textContent = b.year ?? moons.years?.[b.id] ?? '';
      if (found.has(b.id)) r.setAttribute('aria-label', `${b.name}, ${t('studied')}`);
      r.onclick = () => { $('moons').close(); this.game.choose(b.id); };
      return r;
    }));
    if (top) $('mRows').scrollTop = 0;
  }
}
