// Общие утилиты: математика, ГСЧ, шум, геометрия на плоскости (км), форматирование.

export const DEG = Math.PI / 180;
export const FT2KM = 0.0003048;
export const KM2NM = 0.539957;

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => t * t * (3 - 2 * t);
export const sstep = (a, b, x) => smooth(clamp((x - a) / (b - a), 0, 1));
export const approach = (v, target, rate) => (v < target ? Math.min(target, v + rate) : Math.max(target, v - rate));

// Угол 0..360, курс 0 = север, по часовой.
export const norm360 = (a) => ((a % 360) + 360) % 360;
// Разница углов -180..180
export const angDiff = (a, b) => {
  let d = norm360(b - a);
  if (d > 180) d -= 360;
  return d;
};
export const bearing = (x1, y1, x2, y2) => norm360(Math.atan2(x2 - x1, y2 - y1) / DEG);
export const dist = (x1, y1, x2, y2) => Math.hypot(x2 - x1, y2 - y1);
export const fromBearing = (x, y, brg, d) => ({ x: x + Math.sin(brg * DEG) * d, y: y + Math.cos(brg * DEG) * d });

// Детерминированный ГСЧ (mulberry32)
export function makeRng(seed) {
  let s = seed >>> 0;
  const r = () => {
    s |= 0;
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  r.range = (a, b) => a + (b - a) * r();
  r.int = (a, b) => Math.floor(a + (b - a + 1) * r());
  r.pick = (arr) => arr[Math.floor(r() * arr.length)];
  r.chance = (p) => r() < p;
  r.gauss = () => {
    let u = 0, v = 0;
    while (u === 0) u = r();
    while (v === 0) v = r();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  r.shuffle = (arr) => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  };
  r.weighted = (items, wfn) => {
    let tot = 0;
    for (const it of items) tot += Math.max(0, wfn(it));
    let x = r() * tot;
    for (const it of items) {
      x -= Math.max(0, wfn(it));
      if (x <= 0) return it;
    }
    return items[items.length - 1];
  };
  return r;
}

// Глобальный нестрогий ГСЧ для «живости» (реплики, мелкие вариации)
export const rnd = makeRng((Date.now() ^ 0x5eed) >>> 0);

// Value-noise 2D + fbm
function hash2(ix, iy, seed) {
  let h = (ix * 374761393 + iy * 668265263 + seed * 982451653) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
export function vnoise(x, y, seed = 0) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed), b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed), d = hash2(ix + 1, iy + 1, seed);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
}
export function fbm(x, y, oct = 5, seed = 0) {
  let s = 0, a = 0.5, f = 1, n = 0;
  for (let i = 0; i < oct; i++) {
    s += a * vnoise(x * f, y * f, seed + i * 17);
    n += a;
    a *= 0.5;
    f *= 2.03;
  }
  return s / n;
}

// Расстояние от точки до отрезка
export function distToSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const L2 = dx * dx + dy * dy || 1e-9;
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / L2, 0, 1);
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

// Радиогоризонт (км) для высот в метрах
export const radioHorizon = (h1m, h2m) => 4.12 * (Math.sqrt(Math.max(0, h1m)) + Math.sqrt(Math.max(0, h2m)));

// Пересечение линий пеленга: взвешенный МНК (вес ~ 1/(r·σ)²),
// ошибка — эллипс 2σ из обратной информационной матрицы.
// lines: [{x,y,brg}] -> {x,y,errMaj,errMin,spread,n,ok}
export function triangulate(lines, sigmaDeg = 2) {
  if (lines.length < 2) return null;
  const sig = Math.max(0.2, sigmaDeg) * DEG;
  let est = null, A11 = 0, A12 = 0, A22 = 0, det = 0;
  for (let iter = 0; iter < 4; iter++) {
    A11 = 0; A12 = 0; A22 = 0;
    let b1 = 0, b2 = 0;
    for (const l of lines) {
      const th = l.brg * DEG;
      const nx = Math.cos(th), ny = -Math.sin(th);
      let w = 1;
      if (est) {
        const r = Math.max(3, Math.hypot(est.x - l.x, est.y - l.y));
        w = 1 / ((r * sig) ** 2);
      }
      A11 += w * nx * nx; A12 += w * nx * ny; A22 += w * ny * ny;
      const c = nx * l.x + ny * l.y;
      b1 += w * nx * c; b2 += w * ny * c;
    }
    det = A11 * A22 - A12 * A12;
    if (!(det > 0) || det < 1e-12 * (A11 + A22) * (A11 + A22)) return { ok: false, n: lines.length, spread: 0 };
    est = { x: (A22 * b1 - A12 * b2) / det, y: (A11 * b2 - A12 * b1) / det };
  }
  // точка должна лежать впереди по направлениям пеленгов
  let ahead = 0, minB = 1e9, maxB = -1e9;
  const ref = bearing(lines[0].x, lines[0].y, est.x, est.y);
  for (const l of lines) {
    const dx = est.x - l.x, dy = est.y - l.y;
    if (dx * Math.sin(l.brg * DEG) + dy * Math.cos(l.brg * DEG) > 0) ahead++;
    const d = angDiff(ref, bearing(l.x, l.y, est.x, est.y));
    minB = Math.min(minB, d); maxB = Math.max(maxB, d);
  }
  const spread = maxB - minB;
  const i11 = A22 / det, i22 = A11 / det, i12 = -A12 / det;
  const tr = (i11 + i22) / 2, dd = Math.sqrt(((i11 - i22) / 2) ** 2 + i12 * i12);
  let errMaj = 2 * Math.sqrt(Math.max(0, tr + dd));
  const errMin = 2 * Math.sqrt(Math.max(0, tr - dd));
  // наблюдаемость дальности: насколько реально «качнулся» измеренный пеленг
  const n = lines.length, k = Math.max(1, Math.floor(n / 3));
  const mean = (arr) => { let sx = 0, sy = 0; for (const l of arr) { sx += Math.sin(l.brg * DEG); sy += Math.cos(l.brg * DEG); } return Math.atan2(sx, sy) / DEG; };
  const swing = Math.abs(angDiff(mean(lines.slice(0, k)), mean(lines.slice(n - k))));
  const sSw = sigmaDeg * Math.sqrt(2 / k);
  let rsum = 0;
  for (const l of lines) rsum += Math.hypot(est.x - l.x, est.y - l.y);
  const range = rsum / n;
  errMaj = Math.max(errMaj, 2 * range * (sSw / Math.max(swing, 0.1)) * 0.9);
  const ok = ahead >= n * 0.8 && swing > Math.max(2.5, 4 * sSw) && spread > 2 && errMaj < 60;
  return { x: est.x, y: est.y, errMaj, errMin, spread, swing, n, ok, range };
}

// Форматирование
export const fmtInt = (n) => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
export const pad = (n, w = 3) => String(Math.round(n)).padStart(w, '0');
export const fmtHdg = (h) => pad(norm360(Math.round(h)) === 0 ? 360 : norm360(Math.round(h)), 3);
export function fmtClock(hours) {
  const h = Math.floor(norm360(hours * 15) / 15) % 24;
  const m = Math.floor((hours - Math.floor(hours)) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
export function fmtDur(sec) {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

// Сектор по пеленгу -> русское название
const SECT = ['северный', 'северо-восточный', 'восточный', 'юго-восточный', 'южный', 'юго-западный', 'западный', 'северо-западный'];
const SECT_SHORT = ['С', 'СВ', 'В', 'ЮВ', 'Ю', 'ЮЗ', 'З', 'СЗ'];
export const sectorIdx = (brg) => Math.round(norm360(brg) / 45) % 8;
export const sectorName = (brg) => SECT[sectorIdx(brg)];
export const sectorShort = (brg) => SECT_SHORT[sectorIdx(brg)];
export const clockPos = (relBrg) => {
  const c = Math.round(norm360(relBrg) / 30) % 12;
  return c === 0 ? 12 : c;
};
// «на 3 часа», «на 11 часов»
export const clockStr = (relBrg) => {
  const c = clockPos(relBrg);
  return `на ${c} ${c === 1 ? 'час' : c < 5 ? 'часа' : 'часов'}`;
};

// Склонение числительных: plural(5, 'цель','цели','целей')
export function plural(n, one, few, many) {
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b > 1 && b < 5) return few;
  if (b === 1) return one;
  return many;
}

let _uid = 1;
export const uid = (p = 'id') => `${p}${_uid++}`;
export const pickOne = (arr) => arr[Math.floor(rnd() * arr.length)];
