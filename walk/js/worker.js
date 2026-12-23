// Помощник: прогоняет несколько вариантов мозга и возвращает результаты
import { plan } from './body.js';
import { trial } from './evo.js';
let key = '', P;
onmessage = ({ data: { id, design, cond, ws, limit } }) => {
  const k = JSON.stringify(design); if (k !== key) { key = k; P = plan(design); }
  postMessage({ id, res: ws.map((w) => trial(design, P, w, cond, limit)) });
};
