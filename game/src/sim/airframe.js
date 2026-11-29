// Планер «Сирина» как составной физический объект.
// Попадание приходится в конкретные отсеки с учётом направления подлёта ракеты,
// осколки задевают соседние отсеки; повреждения меняют поведение самолёта,
// а не просто «снимают проценты».
import { clamp, rnd, DEG, angDiff, bearing } from '../core/util.js';

// Система координат самолёта: bx — вправо, by — вверх, bz — к носу (м).
export const COMPONENTS = {
  nose: { name: 'Носовой отсек (РЛС)', short: 'НОС', p: [0, -0.4, 8], size: 1.0, systems: ['radar', 'wxr', 'irs', 'astro'] },
  cockpit: { name: 'Кабина экипажа', short: 'КАБ', p: [0, 0.2, 3], size: 0.9, systems: ['fcs', 'diag'] },
  sensorBay: { name: 'Отсек оптики', short: 'ОПТ', p: [0, -1.0, 1], size: 0.8, systems: ['eo', 'lorop', 'flir'] },
  avionics: { name: 'Отсек авионики', short: 'АВИ', p: [0, -0.3, -1], size: 1.0, systems: ['mc', 'aia', 'esm', 'elint', 'comint', 'comms', 'satcom', 'ins', 'gps'] },
  fuseCtr: { name: 'Центроплан', short: 'ЦЕНТР', p: [0, -0.3, -3.5], size: 1.4, systems: ['ap'], tank: 'ctr', hyd: ['A', 'B'] },
  fuseAft: { name: 'Хвостовая часть фюзеляжа', short: 'ХВОСТ Ф.', p: [0, 0, -8], size: 1.2, systems: ['ecm', 'cmds', 'apu', 'sig'], tank: 'aft', cool: ['A', 'B'] },
  wingL: { name: 'Левое крыло', short: 'КР. Л', p: [-7, -0.6, -4], size: 1.6, systems: ['rwr'], tank: 'L', surf: 'elevL', side: -1 },
  wingR: { name: 'Правое крыло', short: 'КР. П', p: [7, -0.6, -4], size: 1.6, systems: ['maws'], tank: 'R', surf: 'elevR', side: 1 },
  engL: { name: 'Левый двигатель', short: 'ДВ. 1', p: [-1.8, 0.4, -6.5], size: 1.0, engine: 0, systems: ['gen1'], hyd: ['A'] },
  engR: { name: 'Правый двигатель', short: 'ДВ. 2', p: [1.8, 0.4, -6.5], size: 1.0, engine: 1, systems: ['gen2'], hyd: ['B'] },
  tail: { name: 'Хвостовое оперение', short: 'ОПЕР.', p: [0, 1.6, -11.5], size: 0.9, systems: [], surf: 'rudder' },
};

const NEIGHBORS = {
  nose: ['cockpit', 'sensorBay'], cockpit: ['nose', 'sensorBay', 'avionics'], sensorBay: ['cockpit', 'avionics', 'nose'],
  avionics: ['sensorBay', 'fuseCtr', 'cockpit'], fuseCtr: ['avionics', 'fuseAft', 'wingL', 'wingR', 'engL', 'engR'],
  fuseAft: ['fuseCtr', 'engL', 'engR', 'tail'], wingL: ['fuseCtr', 'engL'], wingR: ['fuseCtr', 'engR'],
  engL: ['fuseAft', 'wingL', 'fuseCtr'], engR: ['fuseAft', 'wingR', 'fuseCtr'], tail: ['fuseAft', 'engL', 'engR'],
};

export const LEVELS = ['НОРМА', 'ПОВРЕЖДЕНИЯ', 'СЕРЬЁЗНЫЕ ПОВРЕЖДЕНИЯ', 'КРИТИЧЕСКОЕ СОСТОЯНИЕ', 'АВАРИЙНЫЙ РЕЖИМ'];

export class Airframe {
  constructor(G) {
    this.G = G;
    this.c = {};
    for (const [id, d] of Object.entries(COMPONENTS)) {
      this.c[id] = { id, ...d, integrity: 1, fire: 0, smoke: 0, holes: [], leak: 0, scorch: 0 };
    }
    this.surf = { elevL: 1, elevR: 1, rudder: 1 }; // эффективность рулей
    this.level = 0;
    this.hits = [];
    this.kick = 0; // импульс для камеры
    this.structStress = 0;
  }

  // Направление подлёта ракеты в системе самолёта (единичный вектор)
  bodyDir(fromX, fromY, fromAltFt) {
    const ac = this.G.ac;
    const brg = bearing(ac.x, ac.y, fromX, fromY);
    const rel = angDiff(ac.hdg, brg) * DEG;
    const dAlt = (fromAltFt - ac.altFt) * 0.0003048;
    const hd = Math.hypot(fromX - ac.x, fromY - ac.y) || 0.01;
    const el = Math.atan2(dAlt, hd);
    return [Math.sin(rel) * Math.cos(el), Math.sin(el), Math.cos(rel) * Math.cos(el)];
  }

  // Попадание: dir — откуда пришла ракета, sev 0..1
  hit(dir, sev, src = 'ракета') {
    const G = this.G;
    const weights = Object.values(this.c).map((c) => {
      const l = Math.hypot(...c.p) || 1;
      const dot = (c.p[0] * dir[0] + c.p[1] * dir[1] + c.p[2] * dir[2]) / l;
      return { c, w: c.size * Math.exp(dot * 2.2) * (0.7 + rnd() * 0.6) };
    });
    let tot = weights.reduce((a, b) => a + b.w, 0), x = rnd() * tot;
    let main = weights[0].c;
    for (const it of weights) { x -= it.w; if (x <= 0) { main = it.c; break; } }
    const affected = [{ c: main, s: sev }];
    for (const n of NEIGHBORS[main.id]) if (rnd() < 0.55) affected.push({ c: this.c[n], s: sev * (0.25 + rnd() * 0.3) });
    const rec = { t: G.t, main: main.id, sev, comps: affected.map((a) => a.c.id), src };
    this.hits.push(rec);
    this.kick = Math.max(this.kick, 0.5 + sev);
    for (const a of affected) this.damage(a.c, a.s);
    G.bus.emit('airframeHit', { main, sev, affected: affected.map((a) => a.c) });
    return rec;
  }

  damage(c, s) {
    const G = this.G;
    const before = c.integrity;
    c.integrity = clamp(c.integrity - s * (0.55 + rnd() * 0.5), 0, 1);
    c.scorch = clamp(c.scorch + s, 0, 1);
    c.holes.push({ u: rnd(), v: rnd(), r: 0.08 + s * 0.25 });
    if (c.holes.length > 8) c.holes.shift();
    c.smoke = clamp(c.smoke + s * 0.6, 0, 1);
    // системы внутри отсека
    for (const id of c.systems) G.sys.hurtUnit(id, s * (0.4 + rnd() * 0.9));
    if (c.engine != null) G.sys.engines.damage(c.engine, s);
    if (c.tank) G.sys.fuel.damageTank(c.tank, s);
    if (c.hyd) for (const h of c.hyd) if (rnd() < 0.35 + s) G.sys.hyd.damage(h, s);
    if (c.cool) for (const k of c.cool) if (rnd() < 0.3 + s * 0.6) G.sys.cooling.damage(k, s);
    if (c.surf) this.surf[c.surf] = clamp(this.surf[c.surf] - s * (0.4 + rnd() * 0.6), 0, 1);
    if (c.id === 'tail') this.surf.rudder = clamp(this.surf.rudder - s * 0.6, 0, 1);
    if (c.id === 'cockpit' && rnd() < s) G.sys.hurtUnit('fcs', s * 0.6);
    if (c.tank && rnd() < s * 0.45) c.fire = Math.max(c.fire, 0.4 + s * 0.4);
    if (c.integrity < 0.5 && before >= 0.5) G.bus.emit('componentHeavy', c);
  }

  // Аэродинамические последствия для модели полёта
  aero() {
    const L = this.c.wingL.integrity, R = this.c.wingR.integrity;
    const tail = this.c.tail.integrity;
    return {
      rollBias: (R - L) * 9, // град. крена, которые нужно парировать
      drag: (1 - L) * 0.06 + (1 - R) * 0.06 + (1 - tail) * 0.03 + (1 - this.c.fuseCtr.integrity) * 0.02,
      maxG: 1.3 + 1.9 * Math.min(L, R, 1) * (0.6 + 0.4 * tail),
      ceilingLoss: (2 - L - R) * 9000,
      yawStab: clamp(tail * 1.1, 0.15, 1), // устойчивость по рысканию
      rollAuth: clamp((this.surf.elevL + this.surf.elevR) / 2, 0.1, 1),
      pitchAuth: clamp(Math.min(this.surf.elevL, this.surf.elevR) * 0.5 + 0.5 * tail, 0.15, 1),
      yawAuth: clamp(this.surf.rudder, 0.1, 1),
    };
  }

  update(dt) {
    const G = this.G;
    this.kick = Math.max(0, this.kick - dt * 1.5);
    for (const c of Object.values(this.c)) {
      c.smoke = Math.max(c.fire * 0.8, c.smoke - dt * 0.004);
      if (c.fire > 0) {
        // пожар в баке/отсеке: автоматика тушит, иначе — растёт
        c.integrity = Math.max(0, c.integrity - dt * 0.004 * c.fire);
        if (G.sys.fireSuppression(c, dt)) { c.fire = 0; G.bus.emit('fireOut', c); }
        else c.fire = Math.min(1, c.fire + dt * 0.006);
        if (c.fire > 0.95 && c.tank && !this._boom) { this._boom = true; G.bus.emit('fireCritical', c); }
      }
    }
    // перегрузка повреждённого крыла
    const ae = this.aero();
    const gl = G.ac.gload || 1;
    if (gl > ae.maxG + 0.08) {
      this.structStress += (gl - ae.maxG) * dt;
      if (this.structStress > 2.5 && !this._overG) { this._overG = true; G.bus.emit('overG', {}); }
      if (this.structStress > 6) { G.combat.catastrophic('разрушение крыла от перегрузки'); }
    } else this.structStress = Math.max(0, this.structStress - dt * 0.2);
    this.level = this.computeLevel();
  }

  computeLevel() {
    const G = this.G;
    const C = Object.values(this.c);
    const minI = Math.min(...C.map((c) => c.integrity));
    const fires = C.filter((c) => c.fire > 0).length;
    const engOut = G.sys.engines.e.filter((e) => e.state !== 'RUN').length;
    const hydLost = ['A', 'B'].filter((h) => G.sys.hyd.c[h].press < 1200).length;
    const fcs = G.sys.fcsCh;
    const elecEmer = G.sys.elec.mode === 'EMERG';
    if (elecEmer || fcs <= 1 || (engOut >= 1 && hydLost >= 2) || G.sys.flightLaw === 'DIRECT') return 4;
    if (fires && C.some((c) => c.fire > 0.6) || minI < 0.25 || engOut >= 2 || hydLost >= 2 || this.aero().maxG < 1.5) return 3;
    if (minI < 0.55 || engOut || hydLost || G.sys.shedCount() > 0 || G.sys.fuel.totalLeak() > 0.15) return 2;
    if (minI < 0.95 || G.sys.list.some((u) => u.health < 0.85)) return 1;
    return 0;
  }

  // Для дебрифинга и экрана повреждений
  summary() {
    return Object.values(this.c).filter((c) => c.integrity < 0.97 || c.fire).map((c) => ({ id: c.id, name: c.name, short: c.short, integrity: c.integrity, fire: c.fire }));
  }
}
