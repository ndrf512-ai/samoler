// Топливная система: 5 баков, подача к двигателям, кольцевание, центровка.
// Топливо — ещё и теплоноситель для системы охлаждения.
import { clamp, rnd } from '../../core/util.js';

const TANKS = { fwd: ['Передний', 0.15], ctr: ['Центральный', 0.35], L: ['Левый крыльевой', 0.17], R: ['Правый крыльевой', 0.17], aft: ['Задний', 0.16] };

export class Fuel {
  constructor(sys, cap) {
    this.sys = sys;
    this.auto = true;
    this.crossfeed = false;
    this.t = {};
    for (const [id, [name, k]] of Object.entries(TANKS)) this.t[id] = { id, name, cap: cap * k, kg: cap * k, leak: 0, isolated: false, damaged: 0 };
    this.flow = 0;
    this.temp = 20;
  }
  get cap() { return Object.values(this.t).reduce((a, t) => a + t.cap, 0); }
  get kg() { return Object.values(this.t).reduce((a, t) => a + t.kg, 0); }
  set kg(v) {
    let add = v - this.kg;
    const order = add > 0 ? ['ctr', 'L', 'R', 'fwd', 'aft'] : ['fwd', 'aft', 'L', 'R', 'ctr'];
    for (const id of order) {
      const t = this.t[id];
      const room = add > 0 ? t.cap - t.kg : -t.kg;
      const d = add > 0 ? Math.min(add, room) : Math.max(add, room);
      t.kg += d; add -= d;
      if (Math.abs(add) < 0.01) break;
    }
  }
  get leak() { return this.totalLeak(); }
  totalLeak() { return Object.values(this.t).reduce((a, t) => a + (t.kg > 0 ? t.leak : 0), 0); }
  imbalance() { return this.t.L.kg - this.t.R.kg; }
  cgShift() { return (this.t.fwd.kg - this.t.aft.kg) / Math.max(1, this.cap) * 10; }

  feedOk() {
    const c = this.t.ctr.kg > 1, l = this.t.L.kg > 1, r = this.t.R.kg > 1;
    const any = this.kg > 1;
    if (this.auto && any && !this.crossfeed && (!(c || l) || !(c || r))) {
      this.crossfeed = true;
      this.sys.auto('Расходные баки пустеют — открыл кольцевание, двигатели питаются из всех баков.', { level: 'info', area: 'fuel' });
    }
    return [c || l || (this.crossfeed && any), c || r || (this.crossfeed && any)];
  }

  damageTank(id, s) {
    const t = this.t[id];
    t.damaged = clamp(t.damaged + s, 0, 1);
    t.leak += 0.08 + s * 0.9;
    this.sys.raise(`leak_${id}`, 'warning', `УТЕЧКА ТОПЛ. ${id.toUpperCase()}`, 'auto', { area: 'fuel' });
    this.sys.auto(`Утечка топлива: ${t.name.toLowerCase()} бак, около ${Math.round(t.leak * 3600)} кг в час. ${this.auto ? 'Перекачиваю из него топливо в целые баки.' : ''}`, { level: 'warning', area: 'fuel' });
  }

  update(dt, burn) {
    const sys = this.sys;
    this.flow = burn[0] + burn[1] + (burn[2] || 0);
    // расход: двигатели едят из центрального и своих крыльевых
    const take = (ids, amount) => {
      for (const id of ids) {
        const t = this.t[id];
        const d = Math.min(t.kg, amount);
        t.kg -= d; amount -= d;
        if (amount <= 0) return 0;
      }
      return amount;
    };
    let rem0 = take(['ctr', 'L'], burn[0] * dt);
    let rem1 = take(['ctr', 'R'], burn[1] * dt);
    if ((rem0 > 0 || rem1 > 0) && this.auto && !this.crossfeed && this.kg > 50) {
      this.crossfeed = true;
      sys.auto('Открыл кольцевание топлива — двигатели питаются из всех баков.', { level: 'info', area: 'fuel' });
    }
    if (this.crossfeed) { take(['L', 'R', 'fwd', 'aft'], rem0); take(['R', 'L', 'fwd', 'aft'], rem1); }
    if (burn[2]) take(['aft', 'ctr'], burn[2] * dt); // ВСУ
    // утечки
    for (const t of Object.values(this.t)) {
      if (t.leak > 0 && t.kg > 0) {
        t.kg = Math.max(0, t.kg - t.leak * dt * (0.4 + 0.6 * t.kg / Math.max(1, t.cap)));
        if (t.kg <= 0) { t.leak = 0; sys.clear(`leak_${t.id}`); sys.auto(`${t.name} бак пуст, утечка прекратилась.`, { level: 'info', area: 'fuel' }); }
      }
    }
    if (!this.auto) return;
    // автоматика: спасаем топливо из текущих баков, держим центровку и баланс крыла
    const rate = 6 * dt; // кг/с перекачки
    for (const t of Object.values(this.t)) {
      if (t.leak > 0.01 && t.kg > 0) {
        const dest = Object.values(this.t).filter((x) => x !== t && x.leak < 0.01 && x.kg < x.cap).sort((a, b) => (b.cap - b.kg) - (a.cap - a.kg))[0];
        if (dest) { const d = Math.min(t.kg, rate * 2, dest.cap - dest.kg); t.kg -= d; dest.kg += d; }
      }
    }
    const ctr = this.t.ctr;
    if (ctr.kg < ctr.cap * 0.6 && ctr.leak < 0.01) {
      const src = this.t.fwd.kg > this.t.aft.kg ? this.t.fwd : this.t.aft;
      const d = Math.min(src.kg, rate, ctr.cap - ctr.kg);
      src.kg -= d; ctr.kg += d;
    }
    const imb = this.imbalance();
    if (Math.abs(imb) > 150) {
      const [a, b] = imb > 0 ? [this.t.L, this.t.R] : [this.t.R, this.t.L];
      if (b.leak < 0.01) { const d = Math.min(a.kg, rate * 0.5, b.cap - b.kg); a.kg -= d; b.kg += d; }
    }
    if (Math.abs(imb) > 1200 && !sys.alerts.has('fuelimb')) sys.raise('fuelimb', 'caution', 'ДИСБАЛАНС ТОПЛИВА', 'auto', { area: 'fuel' });
    else if (Math.abs(imb) < 500) sys.clear('fuelimb');
    // температура топлива — растёт, когда топлива мало (меньше теплоёмкость)
    const frac = this.kg / this.cap;
    this.temp = clamp(20 + (1 - frac) * 35 + sys.cooling.rejected * 0.3, 10, 90);
  }
}
