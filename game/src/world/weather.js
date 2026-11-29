// Время суток, положение солнца/луны, облачность, грозы, инверсионные следы.
import { DEG, clamp, fbm, dist, sstep, makeRng, lerp } from '../core/util.js';

const LAT = 54 * DEG;
const DECL = 12 * DEG;

export const TIME_WINDOWS = {
  dawn: { label: 'Рассвет', hour: 4.85 },
  day: { label: 'День', hour: 11.0 },
  dusk: { label: 'Закат', hour: 18.75 },
  night: { label: 'Ночь', hour: 23.2 },
};

export class Weather {
  constructor(seed, opts = {}) {
    const r = makeRng(seed);
    this.r = r;
    this.clock = opts.hour ?? 18.2;
    this.coverage = opts.coverage ?? r.range(0.25, 0.75); // нижняя облачность
    this.deckAlt = opts.deckAlt ?? r.range(1.8, 3.6); // км
    this.windDir = r.range(200, 320);
    this.windKts = r.range(40, 110);
    this.contrailLo = r.range(28000, 33000);
    this.contrailHi = this.contrailLo + r.range(5000, 9000);
    this.cirrus = r.range(0, 0.6);
    this.storms = [];
    const nStorms = opts.storms ?? r.int(0, 3);
    for (let i = 0; i < nStorms; i++) {
      this.storms.push({
        x: r.range(120, 600), y: r.range(80, 440), r: r.range(9, 22), top: r.range(11, 16),
        intensity: r.range(0.5, 1), vx: r.range(-0.004, 0.004), vy: r.range(-0.004, 0.004),
        flash: 0, nextFlash: r.range(1, 8),
      });
    }
    // турбулентность ясного неба: слои на эшелонах (уходят сменой высоты)
    this.cat = [];
    const nCat = r.int(1, 3);
    for (let i = 0; i < nCat; i++) this.cat.push({ x: r.range(80, 600), y: r.range(60, 420), r: r.range(40, 110), alt: r.range(26000, 52000), thick: r.range(3000, 6000), k: r.range(0.35, 0.7) });
    this.lightning = []; // события вспышек для рендера
    this.t = 0;
    this.moonPhase = r.range(0.2, 1);
  }

  update(dt) {
    this.t += dt;
    this.clock = (this.clock + dt / 3600) % 24;
    for (const s of this.storms) {
      s.x += s.vx * dt; s.y += s.vy * dt;
      s.flash = Math.max(0, s.flash - dt * 4);
      s.nextFlash -= dt;
      if (s.nextFlash <= 0) {
        s.flash = 1;
        s.nextFlash = this.r.range(0.6, 7) / s.intensity;
        this.lightning.push({ x: s.x + this.r.range(-s.r, s.r) * 0.6, y: s.y + this.r.range(-s.r, s.r) * 0.6, t: 0, s });
      }
    }
    this.lightning = this.lightning.filter((l) => (l.t += dt) < 0.6);
  }

  // Солнце: азимут/высота (рад)
  sun() {
    const Hh = (this.clock - 12) * 15 * DEG;
    const el = Math.asin(Math.sin(LAT) * Math.sin(DECL) + Math.cos(LAT) * Math.cos(DECL) * Math.cos(Hh));
    let az = Math.atan2(-Math.sin(Hh), Math.tan(DECL) * Math.cos(LAT) - Math.sin(LAT) * Math.cos(Hh));
    return { el, az };
  }
  moon() {
    const Hh = (this.clock - 0.5 - 12 * this.moonPhase) * 15 * DEG;
    const el = Math.asin(Math.sin(LAT) * Math.sin(-DECL * 0.5) + Math.cos(LAT) * Math.cos(DECL) * Math.cos(Hh + Math.PI));
    const az = Math.atan2(-Math.sin(Hh + Math.PI), Math.tan(-DECL * 0.5) * Math.cos(LAT) - Math.sin(LAT) * Math.cos(Hh + Math.PI));
    return { el, az };
  }
  // 0 — день, 1 — глубокая ночь
  night() {
    const el = this.sun().el / DEG;
    return clamp(sstep(4, -10, el), 0, 1);
  }
  daylight() { return 1 - this.night(); }
  isNight() { return this.night() > 0.7; }

  // Локальная плотность нижней облачности 0..1
  cloudAt(x, y) {
    const n = fbm(x / 55 + this.t * 0.00002, y / 55, 4, 99);
    return clamp((n - (1 - this.coverage) * 0.75 - 0.12) * 2.6, 0, 1);
  }

  stormAt(x, y) {
    let v = 0;
    for (const s of this.storms) {
      const d = dist(x, y, s.x, s.y);
      v = Math.max(v, s.intensity * sstep(s.r * 1.4, s.r * 0.4, d));
    }
    return v;
  }

  // слой турбулентности ясного неба в точке
  catAt(x, y, altFt) {
    for (const c of this.cat) {
      const d = dist(x, y, c.x, c.y);
      if (d < c.r && Math.abs(altFt - c.alt) < c.thick / 2) return c;
    }
    return null;
  }
  catLevel(x, y, altFt) {
    let k = 0;
    for (const c of this.cat) {
      const d = dist(x, y, c.x, c.y);
      if (d > c.r) continue;
      const v = clamp(1 - Math.abs(altFt - c.alt) / (c.thick / 2), 0, 1);
      k = Math.max(k, c.k * sstep(0, 0.35, v) * sstep(c.r, c.r * 0.7, d));
    }
    return k;
  }

  nearestStorm(x, y) {
    let best = null, bd = 1e9;
    for (const s of this.storms) {
      const d = dist(x, y, s.x, s.y) - s.r;
      if (d < bd) { bd = d; best = s; }
    }
    return { storm: best, d: bd };
  }

  contrail(altFt) {
    return altFt > this.contrailLo && altFt < this.contrailHi;
  }

  // Возможность оптической съёмки точки с самолёта (0..1)
  opticalQuality(px, py, altFt, tx, ty) {
    const day = this.daylight();
    let q = day;
    // нижняя облачность перекрывает, если мы выше неё
    if (altFt * 0.0003048 > this.deckAlt) q *= 1 - 0.95 * this.cloudAt(tx, ty);
    q *= 1 - 0.9 * this.stormAt(tx, ty);
    return clamp(q, 0, 1);
  }
  // ИК/тепловизор — ночью даже лучше, облака мешают сильнее дымки
  irQuality(px, py, altFt, tx, ty) {
    let q = lerp(0.8, 1, this.night());
    if (altFt * 0.0003048 > this.deckAlt) q *= 1 - 0.8 * this.cloudAt(tx, ty);
    q *= 1 - 0.85 * this.stormAt(tx, ty);
    return clamp(q, 0, 1);
  }

  windVec() {
    const a = this.windDir * DEG;
    // направление «откуда», переводим в «куда», км/с
    const v = this.windKts * 0.000514;
    return { x: -Math.sin(a) * v, y: -Math.cos(a) * v };
  }

  describe() {
    const parts = [];
    parts.push(this.coverage > 0.65 ? 'плотная нижняя облачность' : this.coverage > 0.35 ? 'переменная облачность' : 'малооблачно');
    if (this.storms.length) parts.push(`грозовые очаги: ${this.storms.length}`);
    parts.push(`инверсия ${Math.round(this.contrailLo / 1000)}–${Math.round(this.contrailHi / 1000)} тыс. фт`);
    return parts.join(', ');
  }
}
