// Система охлаждения: контуры A и B, теплоотвод в топливо и в набегающий поток.
// Обычно режим AUTO и экипаж о ней не думает. При перегреве автоматика сама
// повышает расход, соединяет контуры, переводит горячие сенсоры в резерв —
// и только если не справляется, спрашивает экипаж.
import { clamp, approach, rnd } from '../../core/util.js';

export const BAYS = { nose: 'носовой отсек', avionics: 'отсек авионики', sensor: 'отсек оптики', aft: 'хвостовой отсек' };

export class Cooling {
  constructor(sys, up) {
    this.sys = sys;
    this.auto = true;
    this.up = up;
    this.loop = {
      A: { id: 'A', health: 1, coolant: 1, leak: 0, flow: 0.6, bays: ['nose', 'avionics'] },
      B: { id: 'B', health: 1, coolant: 1, leak: 0, flow: 0.6, bays: ['sensor', 'aft'] },
    };
    this.cross = false;
    this.limitLoad = false;
    this.bay = { nose: 0.35, avionics: 0.35, sensor: 0.35, aft: 0.35 };
    this.cap = 0; this.load = 0; this.rejected = 0;
    this.stage = 0; // ступень автоматических мер
    this.stageT = 0;
  }

  damage(k, s) {
    const l = this.loop[k];
    l.health = clamp(l.health - s * (0.4 + rnd() * 0.5), 0, 1);
    l.leak += s * 0.004;
    this.sys.raise(`cool${k}`, 'caution', `ОХЛАЖДЕНИЕ ${k} ПОВРЕЖДЕНО`, 'auto', { area: 'cooling' });
    this.sys.auto(`Контур охлаждения ${k} повреждён, производительность падает. Слежу за температурами.`, { level: 'caution', area: 'cooling' });
  }

  loopCap(l) {
    return 26 * l.health * clamp(l.coolant * 1.3, 0, 1) * (0.5 + l.flow * 0.8);
  }

  update(dt, units) {
    const sys = this.sys, G = sys.G, ac = G.ac;
    for (const l of Object.values(this.loop)) l.coolant = Math.max(0, l.coolant - l.leak * dt);
    // теплоотвод: топливо (чем меньше топлива — тем хуже) + набегающий поток (на большой скорости он горячий)
    const fuelSink = clamp(sys.fuel.kg / sys.fuel.cap * 1.3, 0.25, 1.1) * clamp(1.4 - sys.fuel.temp / 90, 0.4, 1.2);
    const ram = clamp(1.15 - Math.max(0, ac.mach - 0.9) * 0.6, 0.4, 1.15);
    const sink = fuelSink * 0.6 + ram * 0.4;
    const capA = this.loopCap(this.loop.A) * sink * (this.up.cooling ? 1.3 : 1);
    const capB = this.loopCap(this.loop.B) * sink * (this.up.cooling ? 1.3 : 1);
    // тепловая нагрузка по отсекам
    const heat = { nose: 0, avionics: 0, sensor: 0, aft: 0 };
    for (const u of units) {
      if (!u.powered || u.mode !== 'on' || u.health <= 0.15) continue;
      let h = u.heat * (u.dutyHeat ? u.dutyHeat() : 1);
      if (this.limitLoad && u.group === 'sens') h *= 0.5;
      heat[u.bay] = (heat[u.bay] || 0) + h;
    }
    if (ac.mach > 1.3) heat.aft += (ac.mach - 1.3) * 12; heat.nose += Math.max(0, ac.mach - 1.3) * 8;
    const loadA = heat.nose + heat.avionics, loadB = heat.sensor + heat.aft;
    let effA = capA, effB = capB;
    if (this.cross) { const t = capA + capB, l = loadA + loadB || 1; effA = t * loadA / l; effB = t * loadB / l; }
    this.cap = capA + capB;
    this.load = loadA + loadB;
    this.rejected = Math.min(this.load, this.cap);
    const rA = loadA / Math.max(1, effA), rB = loadB / Math.max(1, effB);
    for (const b of Object.keys(this.bay)) {
      const r = this.loop.A.bays.includes(b) ? rA : rB;
      this.bay[b] = approach(this.bay[b], clamp(0.25 + r * 0.55, 0.2, 1.5), dt * 0.004);
    }
    for (const u of units) {
      const target = u.powered && u.mode === 'on' ? this.bay[u.bay] + (u.heat > 3 ? 0.06 : 0) : this.bay[u.bay] * 0.7;
      u.temp = approach(u.temp, target, dt * 0.006);
    }
    const worst = Math.max(...Object.values(this.bay));
    const worstBay = Object.keys(this.bay).find((b) => this.bay[b] === worst);
    // предупреждения
    if (worst > 1.0) sys.raise('cooling', 'warning', 'COOLING SYSTEM — WARNING', this.stage >= 3 ? 'semi' : 'auto', { area: 'cooling' });
    else if (worst > 0.85) sys.raise('cooling', 'caution', 'COOLING — CAUTION', 'auto', { area: 'cooling' });
    else if (worst < 0.78) { sys.clear('cooling'); if (this.stage > 0 && worst < 0.7) this.relax(); }
    if (!this.auto) return;
    // автоматика: ступени мер
    this.stageT -= dt;
    if (worst > 0.82 && this.stageT <= 0) {
      this.stageT = 25;
      if (this.stage === 0) {
        this.stage = 1;
        for (const l of Object.values(this.loop)) l.flow = 1;
        sys.auto(`Растёт температура: ${BAYS[worstBay]}. Поднимаю расход в контурах охлаждения.`, { level: 'info', area: 'cooling' });
      } else if (this.stage === 1) {
        this.stage = 2;
        this.cross = true;
        sys.auto('Соединяю контуры охлаждения, перераспределяю тепло.', { level: 'caution', area: 'cooling' });
      } else if (this.stage === 2) {
        this.stage = 3;
        const hot = units.filter((u) => u.mode === 'on' && u.powered && u.group === 'sens' && u.prio >= 4).sort((a, b) => b.heat - a.heat);
        if (hot.length) { for (const u of hot.slice(0, 2)) u.mode = 'stby'; sys.auto(`Перегрев не уходит. Перевожу в резерв: ${hot.slice(0, 2).map((u) => u.short).join(', ')}.`, { level: 'caution', area: 'cooling' }); }
      } else if (this.stage === 3 && worst > 0.95) {
        this.stage = 4;
        sys.escalate({ id: 'coolload', title: 'Охлаждение не справляется', area: 'cooling', text: 'Автоматика сделала всё, что могла: расход максимальный, контуры соединены, часть сенсоров в резерве. Ограничить нагрузку на систему?', options: [
          { label: 'Ограничить нагрузку (сенсоры в щадящем режиме)', kw: /огранич|да|нагруз/, act: () => { this.limitLoad = true; sys.auto('Сенсоры в щадящем режиме, анализ будет медленнее.', { level: 'info', area: 'cooling' }); } },
          { label: 'Снизить скорость — меньше нагрев', kw: /скор|сниз/, act: () => { ac.ap.dash = false; ac.ap.mach = Math.min(ac.ap.mach, 0.74); } },
          { label: 'Продолжать (риск отказа сенсоров)', kw: /продолж|риск/, act: () => {} },
        ], timeout: 35, def: 0 });
      }
    }
    // перегрев выше предела повреждает электронику
    for (const u of units) if (u.temp > 1.15 && u.mode === 'on' && rnd() < dt * 0.01) sys.hurtUnit(u.id, 0.15, 'перегрев');
  }

  relax() {
    this.stage = 0;
    this.cross = false;
    for (const l of Object.values(this.loop)) l.flow = 0.6;
    if (this.limitLoad) { this.limitLoad = false; }
    this.sys.auto('Температуры в норме. Охлаждение — обратно в обычный режим.', { level: 'info', area: 'cooling' });
  }
}
