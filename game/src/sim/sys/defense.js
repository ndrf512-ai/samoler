// Оборонительный комплекс — зона боевого оператора.
//
// РЭП работает лучше, если её программа настроена под конкретную станцию:
// для этого нужна классификация от разведчика (диапазон и тип). Своя РЭП
// при этом мешает собственной РТР — разведчик хуже слышит эфир.
// Ловушки (диполи, ИК), буксируемая ложная цель, две ракеты самообороны.
import { clamp, dist, bearing, angDiff, rnd } from '../../core/util.js';

export const ECM_PROGRAMS = {
  auto: { name: 'Широкополосная', short: 'ШП' },
  noise: { name: 'Шумовая заградительная', short: 'ШУМ' },
  deceive: { name: 'Уводящая по дальности', short: 'УВОД' },
};

export class Defense {
  constructor(sys) {
    this.sys = sys;
    this.G = sys.G;
    this.cmMode = 'auto'; // auto — отстрел по MAWS сам; semi — по команде оператора; manual
    this.program = { kind: 'auto', band: null, src: null, by: null }; // настройка РЭП
    this.towed = { state: 'stowed', spares: 1, cable: 0 }; // stowed · deploying · deployed · lost
    this.aam = 2;
    this.aamArmed = false;
    this.readiness = 0.6; // 0..1: готовность комплекса (прогрев ГСН, проверка)
    this.readyTgt = 0.6;
    this.shots = [];
  }

  get ecmOn() { return this.sys.ecmActive && this.sys.ok('ecm'); }

  // настройка программы РЭП под классифицированную станцию
  tune(tr, by = null) {
    const kind = tr.type === 'fc' ? 'deceive' : 'noise';
    this.program = { kind, band: tr.band, src: tr.obj, track: tr.id, by, t: this.G.t };
    return this.program;
  }
  programText() {
    const p = this.program;
    return p.band ? `${ECM_PROGRAMS[p.kind].name}, ${p.band}-диапазон${p.track ? ` (${p.track})` : ''}` : ECM_PROGRAMS.auto.name;
  }

  // насколько РЭП снижает вероятность поражения ракетой от этого источника
  ecmFactor(src) {
    if (!this.ecmOn) return 1;
    const em = src?.emit?.find((e) => e.type === 'fc') || src?.em;
    const p = this.program;
    if (p.band && em && em.band === p.band) return p.kind === 'deceive' ? 0.32 : 0.45;
    if (p.band) return 0.78; // программа под другую станцию — почти бесполезна
    return 0.6;
  }
  // во сколько раз своя РЭП сокращает дальность обнаружения станцией этого диапазона
  detFactor(band) {
    if (!this.ecmOn) return 1;
    const p = this.program;
    if (p.band && p.band === band) return 0.4;
    if (p.band) return 0.85;
    return band === 'X' || band === 'Ku' ? 0.55 : 0.8;
  }
  // помеха своей РТР
  esmPenalty() { return this.ecmOn ? (this.program.band ? 0.62 : 0.45) : 1; }

  // буксируемая ловушка
  deployTowed() {
    const t = this.towed;
    if (t.state === 'deployed' || t.state === 'deploying') return { ok: false, why: 'уже выпущена' };
    if (t.state === 'lost' && t.spares <= 0) return { ok: false, why: 'ловушек больше нет' };
    if (!this.sys.ok('cmds')) return { ok: false, why: 'автомат отстрела неисправен' };
    if (t.state === 'lost') t.spares--;
    t.state = 'deploying'; t.cable = 0;
    return { ok: true };
  }
  retractTowed() {
    const t = this.towed;
    if (t.state !== 'deployed' && t.state !== 'deploying') return { ok: false, why: 'не выпущена' };
    t.state = 'stowed'; t.cable = 0;
    return { ok: true };
  }
  get towedOn() { return this.towed.state === 'deployed'; }

  update(dt) {
    const t = this.towed;
    if (t.state === 'deploying') { t.cable = Math.min(1, t.cable + dt / 14); if (t.cable >= 1) { t.state = 'deployed'; this.G.bus.emit('towedDeployed', {}); } }
    // трос не выдерживает крутых манёвров и больших скоростей
    if (t.state === 'deployed' && (this.G.ac.mach > 1.3 || Math.abs(this.G.ac.bank) > 55) && rnd() < dt * 0.05) this.loseTowed('оборвался трос');
    this.readiness += clamp(this.readyTgt - this.readiness, -dt * 0.02, dt * 0.05);
  }
  loseTowed(why) {
    if (this.towed.state !== 'deployed') return;
    this.towed.state = 'lost';
    this.G.bus.emit('towedLost', { why });
  }

  // ракета самообороны (две, ближний бой — только по явно атакующей цели)
  canFire(a) {
    const G = this.G, ac = G.ac;
    if (this.aam <= 0) return { ok: false, why: 'ракет не осталось' };
    if (!this.sys.ok('mc')) return { ok: false, why: 'вычислитель не даёт целеуказание' };
    if (!a) return { ok: false, why: 'нет цели' };
    const d = dist(ac.x, ac.y, a.x, a.y);
    if (d > 28) return { ok: false, why: `далеко — ${Math.round(d)} км, нужно ближе 28` };
    if (!G.sensors.irs.some((i) => i.a === a) && !G.allies.picture.has(a)) return { ok: false, why: 'нет устойчивого сопровождения цели' };
    return { ok: true, d };
  }
  fire(a) {
    const G = this.G, ac = G.ac;
    const c = this.canFire(a);
    if (!c.ok) return c;
    this.aam--;
    const src = { x: ac.x, y: ac.y, altFt: ac.altFt, hdg: bearing(ac.x, ac.y, a.x, a.y), type: 'own', own: true, def: { name: 'Сирин' } };
    const m = G.combat.launch(src, 'aam', a);
    m.pk = 0.62 * (this.readiness > 0.8 ? 1 : 0.8);
    m.own = true;
    // пуск демаскирует: вспышка двигателя, поток данных
    G.enemy.report(ac.x, ac.y, 3, 7, 'пуск ракеты');
    G.bus.emit('aamLaunch', { m, a });
    return { ok: true, m };
  }
}

export { angDiff };
