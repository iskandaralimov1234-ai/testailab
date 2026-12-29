// Экран обучения: node watch.js, потом открыть http://localhost:8774
// Только читает файл обучения: scratch.json, steps.json или пробную копию try-*.json, смотря что записано последним. Бой считает браузер, обучение ничего не ждёт.
'use strict';
const fs = require('fs'), http = require('http'), path = require('path');
const PORT = 8774;
const newest = () => fs.readdirSync(__dirname).filter((n) => ['scratch.json', 'steps.json'].includes(n) || /^try-.*\.json$/.test(n)).map((n) => path.join(__dirname, n)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
let seen = 0, state = null;
function load() {
  try {
    const FILE = newest(), at = fs.statSync(FILE).mtimeMs;
    if (at !== seen) { state = JSON.parse(fs.readFileSync(FILE, 'utf8')); seen = at; } // недописанный файл: оставляем прежний
  } catch { /* файла ещё нет или он пишется */ }
  return state;
}
const module_ = (name) => `defs['./${name}'] = (module, require) => {\n${fs.readFileSync(path.join(__dirname, name + '.js'), 'utf8')}\n};\n`;
http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x'), send = (type, body, code = 200) => { res.writeHead(code, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(body); };
  const s = load();
  if (url.pathname === '/') send('text/html', fs.readFileSync(path.join(__dirname, 'watch.html')));
  else if (url.pathname === '/sim.js') send('text/javascript', `const defs = {}, done = {};\nfunction load(n) { if (!done[n]) { const m = { exports: {} }; done[n] = m; defs[n](m, load); } return done[n].exports; }\n${['sim', 'net', 'duel'].map(module_).join('')}`);
  else if (url.pathname === '/state') send('application/json', JSON.stringify({ log: s ? s.log : [], champs: !!s && !s.net, age: seen ? (Date.now() - seen) / 1000 : null }));
  else if (url.pathname === '/snap') { const w = s && s.snaps[Number(url.searchParams.get('i'))]; w ? send('application/json', JSON.stringify(w)) : send('text/plain', 'нет такого этапа', 404); }
  else send('text/plain', 'нет', 404);
}).listen(PORT, '127.0.0.1', () => console.log(`http://localhost:${PORT}`));
