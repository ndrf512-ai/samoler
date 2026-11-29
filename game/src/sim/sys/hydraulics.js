// Гидросистема: контуры A (насос двигателя 1) и B (насос двигателя 2),
// резервный электронасос на контуре B, изоляция повреждённых участков.
// Давление определяет эффективность рулей — а значит, управляемость.
import { clamp, approach, rnd } from '../../core/util.js';

export class Hydraulics {
  constructor(sys) {
    this.sys = sys;
    this.auto = true;
    this.c = {
      A: { id: 'A', qty: 40, cap: 40, press: 3000, pump: 1, leak: 0, isolated: false, lost: false },
      B: { id: 'B', qty: 40, cap: 40, press: 3000, pump: 1, leak: 0, isolated: false, lost: false },
    };
    this.edp = { on: false, health: 1 };
  }
  get A() { return this.c.A.press; }
  get B() { return this.c.B.press; }
  get E() { return this.edp.on ? this.c.B.press : 0; }

  damage(h, s) {
    const c = this.c[h];
    const again = c.leak > 0;
    c.leak += 0.05 + s * 0.35;
    if (rnd() < s) c.pump = clamp(c.pump - s, 0, 1);
    this.sys.raise(`hyd${h}leak`, 'warning', `ГИДРО ${h} УТЕЧКА`, 'auto', { area: 'hydraulics' });
    if (again) { this.sys.auto(`Гидросистема ${h}: новое повреждение, утечка усилилась.`, { level: 'warning', area: 'hydraulics' }); return; }
    this.sys.auto(`Потеря давления в гидросистеме ${h}. ${this.auto ? 'Изолирую повреждённый участок.' : ''}`, { level: 'warning', area: 'hydraulics' });
    if (this.auto) this.sys.G.timers.push({ t: this.sys.G.t + 3, fn: () => this.isolate(h, true) });
  }

  isolate(h, auto = false) {
    const c = this.c[h];
    if (c.isolated) return;
    c.isolated = true;
    c.leak *= 0.2;
    this.sys.auto(`Контур ${h}: повреждённый участок отсечён. Внешние секции элевонов на одном контуре — запас управления меньше.`, { level: 'caution', area: 'hydraulics' });
    // если утечка продолжается — эскалация через мониторинг количества
  }

  // эффективность приводов рулей (0..1)
  authority() {
    const pa = this.c.A.press / 3000, pb = this.c.B.press / 3000;
    const iso = (this.c.A.isolated ? 0.15 : 0) + (this.c.B.isolated ? 0.15 : 0);
    return clamp(Math.max(pa, pb) * 0.75 + Math.min(pa, pb) * 0.25 - iso, 0, 1);
  }

  update(dt) {
    const sys = this.sys, eng = sys.engines.e;
    for (const k of ['A', 'B']) {
      const c = this.c[k];
      const e = eng[k === 'A' ? 0 : 1];
      c.qty = Math.max(0, c.qty - c.leak * dt);
      let p = e.run && e.n2 > 45 ? 3000 * clamp(c.pump * 1.15, 0, 1) : (e.n1 > 10 ? 900 : 0); // авторотация даёт немного
      if (k === 'B' && this.edp.on && sys.elec.bus.ESS.powered) p = Math.max(p, 2400 * this.edp.health);
      if (c.qty < c.cap * 0.18) p *= clamp((c.qty / (c.cap * 0.18)), 0, 1);
      c.press = approach(c.press, p, dt * 600);
      const lostNow = c.press < 1200;
      if (lostNow && !c.lost) {
        c.lost = true;
        sys.raise(`hyd${k}`, 'warning', `ГИДРО ${k} — НЕТ ДАВЛЕНИЯ`, 'auto', { area: 'hydraulics' });
        const other = k === 'A' ? 'B' : 'A';
        sys.auto(this.c[other].press > 2000 ? `Контур ${k} потерян. Рули работают от контура ${other}, управление в норме.` : `Контур ${k} потерян, и контур ${other} слабый!`, { level: 'warning', area: 'hydraulics' });
      } else if (!lostNow && c.lost && c.press > 2200) { c.lost = false; sys.clear(`hyd${k}`); }
      if (c.qty < c.cap * 0.5 && c.leak > 0.01 && !sys.alerts.has(`hyd${k}qty`)) sys.raise(`hyd${k}qty`, 'caution', `ГИДРО ${k} МАЛО ЖИДКОСТИ`, 'auto', { area: 'hydraulics' });
    }
    // резервный насос — автоматически, когда контур B просел
    if (this.auto && !this.edp.on && this.c.B.press < 1500 && this.edp.health > 0.2 && this.c.B.qty > 3) {
      this.edp.on = true;
      sys.auto('Давление в контуре B упало. Включил резервный электронасос.', { level: 'caution', area: 'hydraulics' });
    }
    const both = this.c.A.press < 1200 && this.c.B.press < 1200;
    if (both && !this._bothWarned) {
      this._bothWarned = true;
      sys.raise('hydboth', 'warning', 'ГИДРАВЛИКА — ОБА КОНТУРА', 'semi', { area: 'hydraulics' });
      sys.escalate({ id: 'hydboth', title: 'Отказ гидравлики', area: 'hydraulics', text: 'Оба контура без давления. Рули работают от аккумулятора и авторотации — управление очень вялое. Нужны малые крены и снижение скорости.', options: [
        { label: 'Щадящий режим, домой', kw: /домой|щад|уход/, act: () => { sys.gentle = true; sys.G.copilot.prepareEgress(true); } },
        { label: 'Аварийная посадка на ближайшем аэродроме', kw: /посад|аэродр/, act: () => sys.G.copilot.emergencyLanding() },
      ], timeout: 30, def: 0 });
    }
  }
}
