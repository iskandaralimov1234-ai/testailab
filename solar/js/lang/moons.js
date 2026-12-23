// Имена спутников. Английские приходят из каталога, русские записаны здесь, узбекские получаются из русских записью латиницей.
const RU = {
  Phobos: 'Фобос', Deimos: 'Деймос',
  Metis: 'Метида', Adrastea: 'Адрастея', Amalthea: 'Амальтея', Thebe: 'Теба', Themisto: 'Фемисто', Leda: 'Леда', Ersa: 'Эрса', Himalia: 'Гималия', Pandia: 'Пандия', Lysithea: 'Лиситея', Elara: 'Элара', Dia: 'Дия', Carpo: 'Карпо', Valetudo: 'Валетудо',
  Euporie: 'Эвпорие', Eupheme: 'Эвфеме', Mneme: 'Мнеме', Euanthe: 'Эванте', Harpalyke: 'Гарпалике', Orthosie: 'Ортозие', Helike: 'Гелике', Praxidike: 'Праксидике', Thelxinoe: 'Тельксиное', Thyone: 'Тионе', Ananke: 'Ананке', Iocaste: 'Иокасте', Hermippe: 'Гермиппе', Philophrosyne: 'Филофросине',
  Pasithee: 'Пасифее', Eurydome: 'Эвридоме', Chaldene: 'Халдене', Isonoe: 'Изоное', Kallichore: 'Каллихоре', Erinome: 'Эриноме', Kale: 'Кале', Eirene: 'Эйрене', Aitne: 'Этне', Eukelade: 'Эвкеладе', Arche: 'Архе', Taygete: 'Тайгете', Carme: 'Карме', Herse: 'Герсе', Kalyke: 'Калике', Sponde: 'Спонде',
  Megaclite: 'Мегаклите', Callirrhoe: 'Каллирое', Sinope: 'Синопе', Autonoe: 'Автоное', Aoede: 'Аэде', Pasiphae: 'Пасифе', Cyllene: 'Киллене', Kore: 'Коре', Hegemone: 'Гегемоне',
  Pan: 'Пан', Daphnis: 'Дафнис', Atlas: 'Атлас', Prometheus: 'Прометей', Pandora: 'Пандора', Epimetheus: 'Эпиметей', Janus: 'Янус', Aegaeon: 'Эгеон', Mimas: 'Мимас', Methone: 'Мефона', Anthe: 'Анфа', Pallene: 'Паллена', Enceladus: 'Энцелад', Tethys: 'Тефия', Telesto: 'Телесто', Calypso: 'Калипсо',
  Dione: 'Диона', Helene: 'Елена', Polydeuces: 'Полидевк', Rhea: 'Рея', Hyperion: 'Гиперион', Iapetus: 'Япет', Phoebe: 'Феба', Kiviuq: 'Кивиок', Ijiraq: 'Иджирак', Paaliaq: 'Палиак', Skathi: 'Скади', Albiorix: 'Альбиорикс', Bebhionn: 'Бефинд', Erriapus: 'Эррипо', Siarnaq: 'Сиарнак', Skoll: 'Сколль',
  Tarvos: 'Тарвос', Tarqeq: 'Таркек', Greip: 'Грейп', Hyrrokkin: 'Гирроккин', Mundilfari: 'Мундильфари', Jarnsaxa: 'Ярнсакса', Narvi: 'Нарви', Bergelmir: 'Бергельмир', Suttungr: 'Суттунг', Hati: 'Хати', Bestla: 'Бестла', Farbauti: 'Фарбаути', Thrymr: 'Трюм', Aegir: 'Эгир', Kari: 'Кари', Fenrir: 'Фенрир',
  Surtur: 'Сурт', Ymir: 'Имир', Loge: 'Логе', Fornjot: 'Форньот', Gridr: 'Грид', Angrboda: 'Ангрбода', Skrymir: 'Скрюмир', Gerd: 'Герд', Eggther: 'Эгтер', Beli: 'Бели', Gunnlod: 'Гуннлёд', Thiazzi: 'Тьяцци', Alvaldi: 'Альвальди', Geirrod: 'Гейррёд',
  Cordelia: 'Корделия', Ophelia: 'Офелия', Bianca: 'Бианка', Cressida: 'Крессида', Desdemona: 'Дездемона', Juliet: 'Джульетта', Portia: 'Порция', Rosalind: 'Розалинда', Cupid: 'Купидон', Belinda: 'Белинда', Perdita: 'Пердита', Puck: 'Пак', Mab: 'Маб', Miranda: 'Миранда', Ariel: 'Ариэль', Umbriel: 'Умбриэль',
  Titania: 'Титания', Oberon: 'Оберон', Francisco: 'Франциско', Caliban: 'Калибан', Stephano: 'Стефано', Trinculo: 'Тринкуло', Sycorax: 'Сикоракса', Margaret: 'Маргарита', Prospero: 'Просперо', Setebos: 'Сетебос', Ferdinand: 'Фердинанд',
  Naiad: 'Наяда', Thalassa: 'Таласса', Despina: 'Деспина', Galatea: 'Галатея', Larissa: 'Ларисса', Hippocamp: 'Гиппокамп', Proteus: 'Протей', Triton: 'Тритон', Nereid: 'Нереида', Halimede: 'Галимеда', Sao: 'Сао', Laomedeia: 'Лаомедея', Psamathe: 'Псамафа', Neso: 'Несо',
  Charon: 'Харон', Styx: 'Стикс', Nix: 'Никта', Kerberos: 'Кербер', Hydra: 'Гидра',
};
const LAT = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ц: 's', ч: 'ch', ш: 'sh', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya' };
const latin = (s) => s.replace(/Джу/g, 'Жу').replace(/джи/g, 'жи').replace(/^Е/, 'Йе').replace(/[а-яё]/gi, (c) => { const l = LAT[c.toLowerCase()]; return c === c.toLowerCase() ? l : l[0].toUpperCase() + l.slice(1); });

export function moonName(en, lang) {
  if (lang === 'en' || !RU[en]) return en;
  return lang === 'uz' ? latin(RU[en]) : RU[en];
}
export const named = Object.keys(RU);
