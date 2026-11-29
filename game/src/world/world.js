// Мир кампании: рельеф, побережье, линия разграничения, города, аэродромы.
// Координаты в км: x — восток, y — север. Регион 0..640 x 0..480.
import { fbm, vnoise, clamp, dist, makeRng, sstep } from '../core/util.js';

export const W = 640, H = 480;
const SEED = 7331;

export function borderY(x) {
  return 168 + 26 * Math.sin(x / 95 + 1.2) + 12 * Math.sin(x / 37 + 0.4) + 6 * Math.sin(x / 13);
}

export function coastX(y) {
  // Море на западе, расширяется к северу (залив для флота).
  return 92 + 38 * (fbm(y / 70, 3.3, 3, SEED) - 0.5) * 2 + (y > 260 ? (y - 260) * 0.42 : 0) - (y < 60 ? (60 - y) * 0.3 : 0);
}

export function isSea(x, y) {
  return x < coastX(y);
}

export function isEnemy(x, y) {
  return y > borderY(x);
}

// Высота рельефа, м
export function height(x, y) {
  if (isSea(x, y)) return 0;
  const c = x - coastX(y);
  const coastRamp = sstep(0, 30, c);
  let h = fbm(x / 60, y / 60, 5, SEED) * 900;
  // горный массив на северо-востоке
  const m = sstep(330, 470, x) * sstep(250, 380, y);
  const ridge = 1 - Math.abs(vnoise(x / 40, y / 40, SEED + 9) * 2 - 1);
  h += m * (ridge * ridge * 3200 + fbm(x / 18, y / 18, 4, SEED + 3) * 700);
  // хребет вдоль юга
  h += sstep(40, 0, Math.abs(y - 70 - 20 * Math.sin(x / 50))) * sstep(300, 420, x) * 1100;
  return Math.max(2, h * coastRamp);
}

export function landType(x, y) {
  if (isSea(x, y)) return 'sea';
  const h = height(x, y);
  if (h > 2200) return 'snow';
  if (h > 1300) return 'rock';
  const f = fbm(x / 25, y / 25, 3, SEED + 21);
  return f > 0.57 ? 'forest' : 'field';
}

// Проверка прямой видимости между двумя точками с учётом рельефа (высоты в м).
export function lineOfSight(x1, y1, h1, x2, y2, h2, steps = 14) {
  const d = dist(x1, y1, x2, y2);
  if (d < 1) return true;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const x = x1 + (x2 - x1) * t, y = y1 + (y2 - y1) * t;
    // поправка на кривизну Земли
    const curv = (d * t * (d * (1 - t))) / (2 * 6371) * 1000;
    const hl = h1 + (h2 - h1) * t - curv;
    if (height(x, y) > hl) return false;
  }
  return true;
}

const ENEMY_CITIES = [
  ['Таргол', 330, 410, 1.0], ['Ведань', 500, 330, 0.8], ['Хорт', 280, 300, 0.6], ['Сарбаш', 420, 230, 0.5],
  ['Ирмень', 210, 440, 0.5], ['Ольтек', 590, 420, 0.6], ['Мерос', 175, 355, 0.6], ['Кальдер', 560, 250, 0.4],
  ['Брезь', 380, 340, 0.35], ['Тиль', 250, 220, 0.3],
];
const FRIENDLY_CITIES = [
  ['Заря', 110, 52, 0.7], ['Берёзов', 250, 70, 0.8], ['Каменск', 420, 60, 0.6], ['Светлогорск', 560, 90, 0.6],
  ['Озёрск', 180, 120, 0.4], ['Ладов', 340, 110, 0.4], ['Кречет', 600, 30, 0.3],
];

export const HOME = { name: 'Заря-Северный', x: 100, y: 62, rwy: 50 };

// Свои аэродромы: откуда взлетаем и куда можно сесть. rwy — курс полосы.
export const FIELDS = [
  HOME,
  { name: 'Берёзов-2', x: 252, y: 72, rwy: 80 },
  { name: 'Каменск', x: 418, y: 58, rwy: 20 },
  { name: 'Светлогорск', x: 556, y: 88, rwy: 110 },
];

export const AIRBASES = [
  { id: 'ab_hort', name: 'аэродром Хорт', x: 292, y: 312, side: 'enemy' },
  { id: 'ab_vedan', name: 'аэродром Ведань', x: 488, y: 312, side: 'enemy' },
  { id: 'ab_irmen', name: 'аэродром Ирмень', x: 232, y: 428, side: 'enemy' },
  { id: 'nb_meros', name: 'ВМБ Мерос', x: 162, y: 362, side: 'enemy', naval: true },
  { id: 'ab_olt', name: 'аэродром Ольтек', x: 575, y: 405, side: 'enemy' },
];

// Именованные районы для сообщений: «район Сарбаш», «квадрат 41».
export function gridRef(x, y) {
  const c = String.fromCharCode(1040 + clamp(Math.floor(x / 80), 0, 7)); // А..З
  const r = clamp(Math.floor(y / 60), 0, 7) + 1;
  return `${c}${r}`;
}

export class World {
  constructor() {
    this.cities = [];
    const add = (arr, side) => {
      for (const [name, x, y, size] of arr) {
        const yy = isSea(x, y) ? y : y;
        this.cities.push({ name, x, y: yy, size, side });
      }
    };
    add(ENEMY_CITIES, 'enemy');
    add(FRIENDLY_CITIES, 'friend');
    this.airbases = AIRBASES;
    this.home = HOME;
    // Ночные огни: кластеры точек вокруг городов + деревни
    const r = makeRng(SEED + 5);
    this.lights = [];
    for (const c of this.cities) {
      const n = Math.floor(220 * c.size + 40);
      for (let i = 0; i < n; i++) {
        const a = r() * Math.PI * 2;
        const rr = Math.pow(r(), 1.7) * (6 + 12 * c.size);
        const x = c.x + Math.cos(a) * rr, y = c.y + Math.sin(a) * rr;
        if (isSea(x, y)) continue;
        this.lights.push({ x, y, b: 0.4 + r() * 0.6 * (1 - rr / (20 * c.size + 8)), warm: r() < 0.7 });
      }
    }
    for (let i = 0; i < 900; i++) {
      const x = r() * W, y = r() * H;
      if (isSea(x, y) || height(x, y) > 1500) continue;
      const n = 1 + Math.floor(r() * 6);
      for (let k = 0; k < n; k++) this.lights.push({ x: x + r() * 1.5, y: y + r() * 1.5, b: 0.15 + r() * 0.3, warm: true });
    }
    for (const ab of AIRBASES.concat([{ ...HOME, side: 'friend' }])) {
      for (let i = 0; i < 26; i++) this.lights.push({ x: ab.x - 1.6 + (i / 25) * 3.2, y: ab.y + (i % 2) * 0.05, b: 0.9, warm: false });
    }
  }

  nearestCity(x, y, side = null) {
    let best = null, bd = 1e9;
    for (const c of this.cities) {
      if (side && c.side !== side) continue;
      const d = dist(x, y, c.x, c.y);
      if (d < bd) { bd = d; best = c; }
    }
    return { city: best, d: bd };
  }

  placeName(x, y) {
    const { city, d } = this.nearestCity(x, y);
    if (city && d < 40) return `район ${city.name}`;
    return `квадрат ${gridRef(x, y)}`;
  }
}
