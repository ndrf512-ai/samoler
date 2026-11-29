// Бортовые системы «Сирина».
//
// Архитектура: самолёт (Airframe) → подсистемы (двигатели, топливо, электрика,
// гидравлика, охлаждение) → потребители (сенсоры, навигация, связь, защита,
// вычислители, управление). Всё связано: двигатель крутит генератор и насос,
// генератор питает шины, шины — потребителей, потребители греют отсеки,
// охлаждение отдаёт тепло в топливо, давление гидравлики определяет рули.
//
// Каждое событие относится к одному из трёх уровней:
//   auto   — автоматика справилась сама, экипаж только информируется;
//   semi   — автоматика сообщает проблему, решение принимает экипаж;
//   manual — нужно непосредственное действие человека.
import { clamp, approach, rnd, pickOne } from '../core/util.js';
import { Engines } from './sys/engines.js';
import { Fuel } from './sys/fuel.js';
import { Electrical } from './sys/electrical.js';
import { Hydraulics } from './sys/hydraulics.js';
import { Cooling } from './sys/cooling.js';
import { Defense } from './sys/defense.js';

// id, название, код, ответственный, группа, шина, кВт, тепло кВт, отсек, приоритет сброса (1 — никогда)
const DEFS = [
  ['fcs', 'ЭДСУ — система управления полётом', 'FCS', 'pilot', 'flight', 'ESS', 2, 1, 'avionics', 1],
  ['sas', 'Демпферы и стабилизация', 'SAS', 'pilot', 'flight', 'ESS', 0.6, 0.2, 'avionics', 1],
  ['ap', 'Автопилот и автомат тяги', 'AP', 'pilot', 'flight', 'ESS', 1, 0.3, 'avionics', 2],
  ['ins', 'Инерциальная навигация', 'INS', 'operator', 'nav', 'ESS', 1, 0.3, 'avionics', 1],
  ['gps', 'Спутниковая навигация', 'GPS', 'operator', 'nav', 'L', 0.3, 0.1, 'avionics', 3],
  ['astro', 'Астроинерциальная коррекция', 'ASTRO', 'operator', 'nav', 'R', 0.8, 0.3, 'nose', 3],
  ['wxr', 'Метеорадар', 'WXR', 'pilot', 'sens', 'L', 2, 1.5, 'nose', 4],
  ['radar', 'Разведывательная РЛС (РСА)', 'SAR', 'operator', 'sens', 'R', 14, 12, 'nose', 4],
  ['esm', 'Пассивная РТР', 'ESM', 'operator', 'sens', 'L', 3, 2.5, 'avionics', 2],
  ['elint', 'Анализатор радиосигналов', 'ELINT', 'operator', 'sens', 'R', 3, 3, 'avionics', 3],
  ['comint', 'Радиоперехват', 'COMINT', 'operator', 'sens', 'R', 2, 1.5, 'avionics', 3],
  ['irs', 'ИК-сенсор кругового обзора', 'IRS', 'operator', 'sens', 'L', 1.5, 1.5, 'nose', 3],
  ['eo', 'Оптическая камера', 'EO', 'operator', 'sens', 'R', 1, 0.8, 'sensor', 4],
  ['lorop', 'Длиннофокусная камера', 'LOROP', 'operator', 'sens', 'R', 2, 1.5, 'sensor', 5],
  ['flir', 'Тепловизор', 'FLIR', 'operator', 'sens', 'L', 2, 3.5, 'sensor', 4],
  ['rwr', 'Предупреждение об облучении', 'RWR', 'pilot', 'def', 'ESS', 1, 0.5, 'avionics', 1],
  ['maws', 'Предупреждение о ракетной атаке', 'MAWS', 'pilot', 'def', 'ESS', 1, 0.5, 'aft', 1],
  ['ecm', 'Электронная защита (РЭП)', 'ECM', 'pilot', 'def', 'R', 9, 8, 'aft', 3],
  ['cmds', 'Автомат отстрела ловушек', 'CMDS', 'pilot', 'def', 'ESS', 0.3, 0, 'aft', 2],
  ['sig', 'Система снижения заметности', 'SIG', 'pilot', 'def', 'L', 2, 1, 'aft', 2],
  ['comms', 'Защищённая связь', 'COMMS', 'operator', 'comm', 'ESS', 1.5, 0.5, 'avionics', 1],
  ['satcom', 'Спутниковая связь', 'SATCOM', 'operator', 'comm', 'R', 3, 1, 'avionics', 3],
  ['mc', 'Бортовой вычислительный комплекс', 'MC', 'operator', 'comp', 'L', 4, 4, 'avionics', 2],
  ['aia', 'Автоматический анализ разведданных', 'AIA', 'operator', 'comp', 'R', 3, 3, 'avionics', 3],
  ['diag', 'Диагностика', 'DIAG', 'operator', 'comp', 'L', 0.5, 0.2, 'avionics', 4],
];

export const GROUP_NAMES = {
  flight: 'Управление', nav: 'Навигация', sens: 'Разведка', def: 'Защита', comm: 'Связь', comp: 'Вычисления',
  engines: 'Двигатели', fuel: 'Топливо', electrical: 'Электрика', hydraulics: 'Гидравлика', cooling: 'Охлаждение',
};

export const AREAS = {
  engines: { name: 'Двигатели', owner: 'pilot' }, fuel: { name: 'Топливо', owner: 'pilot' }, electrical: { name: 'Электрика', owner: 'pilot' },
  hydraulics: { name: 'Гидравлика', owner: 'pilot' }, cooling: { name: 'Охлаждение', owner: 'operator' }, flight: { name: 'Управление', owner: 'pilot' },
  nav: { name: 'Навигация', owner: 'operator' }, sens: { name: 'Разведкомплекс', owner: 'operator' }, def: { name: 'Защита', owner: 'pilot' },
  comm: { name: 'Связь', owner: 'operator' }, comp: { name: 'Вычислители', owner: 'operator' }, airframe: { name: 'Планер', owner: 'pilot' },
};

export class Systems {
  constructor(G, up = {}) {
    this.G = G;
    this.up = up;
    this.list = DEFS.map(([id, name, short, crew, group, bus, kw, heat, bay, prio]) => ({
      id, name, short, crew, group, bus, kw, heat, bay, prio,
      health: 1, mode: 'on', fault: null, temp: 0.35, powered: true, cbTrip: 0, tripT: null,
    }));
    this.by = Object.fromEntries(this.list.map((s) => [s.id, s]));
    for (const id of ['radar', 'ecm', 'lorop', 'wxr']) this.by[id].mode = 'stby';
    this.by.radar.dutyKw = () => (this.G.sensors?.sarActive ? 1 : 0.3);
    this.by.radar.dutyHeat = this.by.radar.dutyKw;
    this.by.ecm.dutyKw = () => (this.ecmActive ? 1 : 0.25);
    this.by.ecm.dutyHeat = this.by.ecm.dutyKw;
    this.engines = new Engines(this);
    this.fuel = new Fuel(this, 26000 * (up.fuel ? 1.15 : 1));
    this.elec = new Electrical(this);
    this.hyd = new Hydraulics(this);
    this.cooling = new Cooling(this, up);
    this.alerts = new Map();
    this.emcon = 1; // 0 — свободно, 1 — ограничено, 2 — радиомолчание
    this.ecmActive = false;
    this.satTx = 0;
    this.cm = { chaff: 30, flares: 24 };
    this.bayOpen = 0;
    this.gpsJam = 0;
    this.navErr = { x: 0, y: 0 };
    this.navQ = 1;
    this.inert = 3; // система нейтрального газа для баков и отсеков
    this.sasOn = true;
    this.flightLaw = 'NORMAL';
    this.fcsCh = 3;
    this.gentle = false;
    this.power = { supply: 120, demand: 50, g1: 60, g2: 60, apu: 0, backup: 0 };
    this.defense = new Defense(this);
    this.history = [];
    this._t = 0;
  }

  // ---------- совместимость и сводки ----------
  get eng() { return this.engines.e; }
  get cool() { return { cap: this.cooling.cap, load: this.cooling.load }; }
  get batt() { return this.elec.batt; }
  get apuRun() { return this.elec.apuRun; }
  get apuStart() { return this.elec.apuStart; }
  set apuStart(v) { if (v > 0) this.elec.startApu(); }
  get damageLevel() {
    const af = this.G.airframe ? Object.values(this.G.airframe.c) : [];
    const a = af.length ? 1 - af.reduce((s, c) => s + c.integrity, 0) / af.length : 0;
    const u = 1 - this.list.reduce((s, x) => s + x.health, 0) / this.list.length;
    return clamp(a * 0.6 + u * 0.4, 0, 1);
  }
  shedCount() { return this.elec.shed.size; }

  ok(id) {
    const s = this.by[id];
    return !!s && s.health > 0.15 && s.mode === 'on' && s.powered && !(s.fault && s.fault.sev === 'fail');
  }
  avail(id) {
    const s = this.by[id];
    return !!s && s.health > 0.15 && !(s.fault && s.fault.sev === 'fail');
  }
  eff(id) {
    const s = this.by[id];
    if (!this.ok(id)) return 0;
    let e = clamp(s.health * 1.15, 0, 1);
    if (s.temp > 0.85) e *= clamp(1 - (s.temp - 0.85) * 3, 0.2, 1);
    if (s.fault && s.fault.sev === 'degraded') e *= 0.55;
    if (this.cooling.limitLoad && s.group === 'sens') e *= 0.6;
    if (s.lowPower) e *= 0.65;
    return e;
  }
  setMode(id, mode) {
    const s = this.by[id];
    if (!s) return false;
    if (mode === 'on' && !this.avail(id)) return false;
    s.mode = mode;
    if (mode === 'on') this.elec.shed.delete(id);
    return true;
  }
  thrustAvail() { return this.engines.thrustAvail(); }

  // ---------- уровни оповещений ----------
  raise(id, level, text, tier = 'auto', opts = {}) {
    const prev = this.alerts.get(id);
    if (prev && prev.level === level && prev.text === text) return;
    const a = { id, level, text, tier, area: opts.area || 'airframe', t: this.G.t };
    this.alerts.set(id, a);
    this.G.bus.emit('alert', a);
    if (level === 'warning' && (!prev || prev.level !== 'warning')) this.G.bus.emit('master', { level });
  }
  clear(id) {
    if (this.alerts.delete(id)) this.G.bus.emit('alertClear', { id });
  }
  // Автоматика что-то сделала — экипаж узнаёт об этом
  auto(text, opts = {}) {
    this.G.bus.emit('autoAction', { text, level: opts.level || 'info', area: opts.area || 'airframe', t: this.G.t });
  }
  // Автоматика исчерпала возможности — решение за экипажем
  escalate(spec) {
    this.G.bus.emit('sysDecision', spec);
  }

  // ---------- повреждения ----------
  hurtUnit(id, s, why = '') {
    if (this.elec.src[id]) return this.elec.damage(id, s);
    if (id === 'apu') return this.elec.damage('apu', s);
    const u = this.by[id];
    if (!u) return;
    const before = u.health;
    u.health = clamp(u.health - s, 0, 1);
    if (u.health <= 0.15 && before > 0.15) {
      u.fault = { sev: 'fail', text: why || 'отказ' }; u.faultN = (u.faultN || 0) + 1;
      this.raise(`u_${id}`, u.prio <= 1 ? 'warning' : 'caution', `${u.short} ОТКАЗ`, 'auto', { area: u.group });
      this.auto(`${u.name}: отказ${why ? ` (${why})` : ''}. ${this.backupText(id)}`, { level: u.prio <= 1 ? 'warning' : 'caution', area: u.group });
    } else if (u.health < 0.55 && before >= 0.55) {
      u.fault = { sev: 'degraded', text: 'работает с ограничениями' }; u.faultN = (u.faultN || 0) + 1;
      this.raise(`u_${id}`, 'caution', `${u.short} ДЕГРАДАЦИЯ`, 'auto', { area: u.group });
      this.auto(`${u.name} работает с ограничениями. ${this.backupText(id)}`, { level: 'caution', area: u.group });
    }
    this.history.push({ t: this.G.t, id, s });
  }

  backupText(id) {
    return {
      mc: 'Обработка ушла на резервный вычислитель — анализ медленнее.', aia: 'Классифицирую вручную, дольше.',
      esm: 'Пассивная разведка частично ослепла.', satcom: 'Остаётся ретрансляция через «Око» или доставка на базу.',
      comms: 'Перешёл на резервную радиостанцию.', radar: 'РСА недоступна.', eo: 'Есть длиннофокусная камера и тепловизор.',
      ins: 'Опираемся на спутник и астрокоррекцию.', fcs: 'ЭДСУ перестроилась на оставшиеся каналы.', sas: 'Будет раскачка по рысканию — парирую.',
      ap: 'Пилотируем вручную.', rwr: 'Об облучениях узнаем хуже.', maws: 'Пуски ракет будем видеть только глазами и по «Оку».',
      lorop: 'Остаётся обычная оптика и тепловизор.', flir: 'Ночью будет тяжело.',
    }[id] || '';
  }

  // Совместимость со старым кодом: попадание по «зоне»
  damageZone(zone, sev) {
    const dir = { eng_l: [-0.4, 0.1, -0.9], eng_r: [0.4, 0.1, -0.9], center: [0, -0.8, -0.2], avionics: [0, -0.5, 0.4], nose: [0, -0.2, 1], tail: [0, 0.3, -1] }[zone] || [0, -0.5, -0.5];
    return this.G.airframe.hit(dir, sev, 'повреждение');
  }

  // Пожар в баке/отсеке: система нейтрального газа
  fireSuppression(c, dt) {
    c.supT = (c.supT ?? 4) - dt;
    if (c.supT > 0) return false;
    if (this.inert <= 0) return false;
    c.supT = 8;
    this.inert--;
    const ok = rnd() < 0.7;
    this.auto(ok ? `Пожар: ${c.name.toLowerCase()}. Подал нейтральный газ — пламя сбито.` : `Пожар: ${c.name.toLowerCase()}. Нейтральный газ подан, но горит. Осталось зарядов: ${this.inert}.`, { level: 'warning', area: 'airframe' });
    if (!ok && this.inert <= 0) this.escalate({ id: 'firebay', title: 'Пожар не потушен', area: 'airframe', text: `Горит ${c.name.toLowerCase()}, система пожаротушения исчерпана.`, options: [
      { label: 'Снижение и разгон — сорвать пламя', kw: /сниж|разгон/, act: () => { const ac = this.G.ac; ac.ap.alt = Math.max(18000, ac.altFt - 18000); ac.ap.altLocked = true; this.G.timers.push({ t: this.G.t + 25, fn: () => { if (c.fire > 0) { if (rnd() < 0.7) { c.fire = 0; this.auto('Пламя сорвало потоком!', { level: 'caution' }); } else this.G.combat.catastrophic('пожар'); } } }); } },
      { label: 'Покинуть самолёт', kw: /покин|катап/, act: () => this.G.combat.eject('пожар') },
    ], timeout: 25, def: 0 });
    return ok;
  }

  // ---------- главный цикл ----------
  update(dt) {
    const G = this.G, ac = G.ac;
    this._t += dt;
    this.engines.update(dt);
    const e = this.engines.e;
    this.fuel.update(dt, [e[0].ff, e[1].ff, this.elec.apuRun ? 0.08 : 0]);
    this.elec.update(dt, this.list);
    this.hyd.update(dt);
    this.cooling.update(dt, this.list);
    // управление: каналы ЭДСУ и закон управления
    const fcs = this.by.fcs;
    const essOk = this.elec.bus.ESS.powered;
    this.fcsCh = !essOk ? 0 : fcs.health > 0.66 ? 3 : fcs.health > 0.33 ? 2 : fcs.health > 0.15 ? 1 : 0;
    const auth = this.hyd.authority();
    const prevLaw = this.flightLaw;
    this.flightLaw = this.fcsCh === 0 || auth < 0.2 ? 'DIRECT' : this.fcsCh === 1 || auth < 0.55 || !this.sasOk() ? 'ALTERNATE' : 'NORMAL';
    if (prevLaw !== this.flightLaw) this.onLaw(prevLaw, this.flightLaw);
    // навигация
    this.gpsJam = approach(this.gpsJam, G.enemy ? G.enemy.gpsJamAt(ac.x, ac.y) : 0, dt * 0.2);
    const gpsOk = this.ok('gps') && this.gpsJam < 0.5;
    const astroOk = this.ok('astro') && (ac.altFt > 45000 || G.weather.night() > 0.6);
    const corr = gpsOk ? 0.02 : astroOk ? 0.004 : 0;
    const drift = this.ok('ins') ? 0.00018 : 0.002;
    if (corr > 0) { this.navErr.x *= Math.max(0, 1 - corr * dt * 5); this.navErr.y *= Math.max(0, 1 - corr * dt * 5); }
    else { this.navErr.x += (rnd() - 0.45) * drift * dt * 2; this.navErr.y += (rnd() - 0.5) * drift * dt * 2; }
    this.navQ = gpsOk ? 1 : astroOk ? 0.85 : clamp(1 - Math.hypot(this.navErr.x, this.navErr.y) / 4, 0.2, 0.8);
    if (!gpsOk && this.gpsJam > 0.5) this.raise('gpsjam', 'caution', 'GPS ПОДАВЛЕН', 'auto', { area: 'nav' });
    else this.clear('gpsjam');
    if (!gpsOk && this.gpsJam > 0.5 && !this._gpsWarned) {
      this._gpsWarned = true;
      this.auto(astroOk ? 'GPS подавлен помехами. Перешёл на астроинерциальную коррекцию, точность в норме.' : 'GPS подавлен помехами. Идём на инерциалке — погрешность координат будет расти, засечки станут хуже.', { level: 'caution', area: 'nav' });
    }
    if (gpsOk) this._gpsWarned = false;
    if (this.satTx > 0) this.satTx = Math.max(0, this.satTx - dt);
    // топливо кончилось
    if (this.fuel.kg <= 0) for (const x of e) if (x.run) this.engines.flameout(x.i, 'топливо выработано');
    // нестабильная станция на полной мощности постепенно выгорает
    this._wearT = (this._wearT || 0) + dt;
    if (this._wearT > 5) {
      this._wearT = 0;
      for (const id of ['radar', 'ecm', 'irs', 'esm']) {
        const u = this.by[id];
        const busy = id === 'radar' ? G.sensors?.sarActive : id === 'ecm' ? this.ecmActive : u.mode === 'on';
        if (u.fault?.sev === 'degraded' && !u.lowPower && busy) this.hurtUnit(id, 0.008, 'выгорел на полной мощности');
      }
    }
    // редкие случайные сбои (чаще при износе и повреждениях)
    if (rnd() < dt * (0.00003 + this.damageLevel * 0.0003)) this.randomFault();
  }

  sasOk() { return this.sasOn && this.ok('sas'); }

  onLaw(from, to) {
    const txt = {
      ALTERNATE: 'ЭДСУ перешла в резервный закон управления: ограничения по крену и перегрузке, автопилот работает, но мягче.',
      DIRECT: 'Аварийный режим управления! Прямая связь ручки с рулями, автопилот недоступен. Буду помогать — малые крены, плавно.',
      NORMAL: 'Управление восстановлено, нормальный закон.',
    }[to];
    if (to === 'NORMAL') this.clear('law'); else this.raise('law', to === 'DIRECT' ? 'warning' : 'caution', `FCS ${to === 'DIRECT' ? 'DIRECT' : 'ALTN'} LAW`, to === 'DIRECT' ? 'semi' : 'auto', { area: 'flight' });
    this.auto(txt, { level: to === 'DIRECT' ? 'warning' : to === 'ALTERNATE' ? 'caution' : 'info', area: 'flight' });
  }

  randomFault() {
    const cands = this.list.filter((s) => s.health > 0.6 && s.prio > 1);
    const s = pickOne(cands);
    if (!s) return;
    s.health = clamp(s.health - 0.25 - rnd() * 0.2, 0.2, 1);
    s.fault = { sev: 'degraded', text: pickOne(['плавает мощность передатчика', 'сбоит модуль обработки', 'перегрев выходного каскада', 'нестабильный опорный генератор']) };
    s.faultN = (s.faultN || 0) + 1;
    this.raise(`u_${s.id}`, 'caution', `${s.short} СБОЙ`, 'auto', { area: s.group });
    this.auto(`Диагностика: сбой — ${s.name.toLowerCase()}. Перезапускаю модуль.`, { level: 'info', area: s.group });
    this.G.timers.push({ t: this.G.t + 10, fn: () => {
      if (rnd() < 0.8) { s.health = Math.min(1, s.health + 0.3); s.fault = null; this.clear(`u_${s.id}`); this.auto(`${s.short}: перезапуск прошёл, работает.`, { level: 'info', area: s.group }); }
      else this.auto(`${s.short} после перезапуска работает хуже. Оставляю как есть.`, { level: 'caution', area: s.group });
    } });
  }

  // ---------- ограничения для модели полёта ----------
  flightLimits() {
    const ae = this.G.airframe ? this.G.airframe.aero() : { rollAuth: 1, pitchAuth: 1, yawAuth: 1, maxG: 3.2, yawStab: 1 };
    const auth = this.hyd.authority();
    const law = this.flightLaw;
    const ctrl = clamp(auth * 1.05, 0.12, 1) * (law === 'DIRECT' ? 0.45 : law === 'ALTERNATE' ? 0.8 : 1);
    let maxBank = law === 'DIRECT' ? 25 : law === 'ALTERNATE' ? 40 : 60;
    maxBank = Math.min(maxBank, 15 + 50 * ctrl * ae.rollAuth);
    if (this.gentle) maxBank = Math.min(maxBank, 25);
    // ЭДСУ не даёт превысить допустимую перегрузку повреждённого планера
    maxBank = Math.min(maxBank, Math.acos(1 / Math.max(1.05, Math.min(ae.maxG, 3.2))) * 57.3 - 3);
    return {
      maxBank, ctrl, law, maxG: Math.min(ae.maxG, law === 'DIRECT' ? 2 : 3.2),
      rollAuth: ae.rollAuth * ctrl, pitchAuth: ae.pitchAuth * ctrl, yawAuth: ae.yawAuth * ctrl,
      yawStab: ae.yawStab, sas: this.sasOk(), apOk: this.ok('ap') && law !== 'DIRECT', atOk: this.ok('ap'),
      rollBias: ae.rollBias, drag: ae.drag + (this.defense?.towedOn ? 0.02 : 0), ceilingLoss: ae.ceilingLoss,
    };
  }

  // ---------- сигнатуры ----------
  rcsFactor() {
    let f = 1;
    if (!this.ok('sig')) f *= 2.2; else f *= 1 + (1 - this.by.sig.health) * 1.5;
    f *= 1 + this.bayOpen * 0.8;
    if (this.G.airframe) for (const c of Object.values(this.G.airframe.c)) f *= 1 + (1 - c.integrity) * c.size * 0.6;
    if (this.up.coating) f *= 0.7;
    if (this.G.ac.bank && Math.abs(this.G.ac.bank) > 35) f *= 1.6;
    return f;
  }
  irFactor() {
    const ac = this.G.ac;
    let f = 0.5 + 0.5 * clamp(ac.throttle, 0.3, 1);
    if (ac.throttle > 1.02) f *= 4;
    if (ac.mach > 1.2) f *= 1 + (ac.mach - 1.2) * 1.5;
    if (this.ok('sig')) f *= this.up.irs ? 0.55 : 0.7;
    if (this.engines.e.some((e) => e.fire)) f *= 3;
    if (this.G.airframe && Object.values(this.G.airframe.c).some((c) => c.fire > 0)) f *= 2.5;
    return f;
  }
  emissions() {
    const out = [];
    if (this.G.sensors?.sarActive) out.push({ src: 'radar', band: 'X', pwr: (this.up.lpi ? 0.45 : 1) * (this.by.radar.lowPower ? 0.5 : 1) });
    if (this.ok('wxr') && this.by.wxr.mode === 'on') out.push({ src: 'wxr', band: 'X', pwr: 0.25 });
    if (this.ecmActive && this.ok('ecm')) out.push({ src: 'ecm', band: this.defense.program.band || 'X', pwr: (this.defense.program.band ? 0.6 : 0.9) * (this.by.ecm.lowPower ? 0.6 : 1) });
    if (this.satTx > 0) out.push({ src: 'satcom', band: 'Ku', pwr: this.up.satlpi ? 0.15 : 0.4 });
    if (this.G.comms?.losTx > 0) out.push({ src: 'comms', band: 'UHF', pwr: 0.12 });
    return out;
  }

  nominal() {
    return ![...this.alerts.values()].some((a) => a.level !== 'info') && (!this.G.airframe || this.G.airframe.level === 0);
  }
  cautions() {
    const out = [...this.alerts.values()].map((a) => ({ lvl: a.level === 'warning' ? 'W' : a.level === 'caution' ? 'C' : 'A', text: a.text, tier: a.tier, area: a.area }));
    return out.sort((a, b) => 'WCA'.indexOf(a.lvl) - 'WCA'.indexOf(b.lvl));
  }

  // Состояние области для интерфейса и доклада напарника
  areaState(area) {
    const al = [...this.alerts.values()].filter((a) => a.area === area);
    if (al.some((a) => a.level === 'warning')) return 'warning';
    if (al.some((a) => a.level === 'caution')) return 'caution';
    return 'ok';
  }

  // ---------- ручные действия экипажа ----------
  action(name, arg) {
    const G = this.G;
    const r = (ok, msg) => ({ ok, msg });
    switch (name) {
      case 'eng.shutdown': return r(this.engines.shutdown(arg), `Двигатель ${arg + 1} выключен.`);
      case 'eng.relight': { const x = this.engines.relight(arg); return r(x.ok, x.ok ? `Запуск двигателя ${arg + 1}…` : x.why); }
      case 'eng.idle': this.engines.setLimit(arg, 0.45); return r(true, `Двигатель ${arg + 1} — малый газ.`);
      case 'eng.normal': this.engines.setLimit(arg, 1); return r(true, `Двигатель ${arg + 1} — полный диапазон тяги.`);
      case 'elec.apu': { if (this.elec.apuRun) { this.elec.stopApu(); return r(true, 'ВСУ остановлена.'); } const x = this.elec.startApu(); return r(x.ok, x.ok ? 'Запуск ВСУ…' : x.why); }
      case 'elec.backup': this.elec.deployBackup(); return r(true, 'Резервный генератор выпущен.');
      case 'hyd.edp': this.hyd.edp.on = !this.hyd.edp.on; return r(true, `Резервный насос ${this.hyd.edp.on ? 'включён' : 'выключен'}.`);
      case 'hyd.isolate': this.hyd.isolate(arg); return r(true, `Контур ${arg}: участок изолирован.`);
      case 'cool.limit': this.cooling.limitLoad = !this.cooling.limitLoad; return r(true, this.cooling.limitLoad ? 'Нагрузка на охлаждение ограничена.' : 'Ограничение снято.');
      case 'cool.cross': this.cooling.cross = !this.cooling.cross; return r(true, this.cooling.cross ? 'Контуры охлаждения соединены.' : 'Контуры разделены.');
      case 'fuel.crossfeed': this.fuel.crossfeed = !this.fuel.crossfeed; return r(true, `Кольцевание ${this.fuel.crossfeed ? 'открыто' : 'закрыто'}.`);
      case 'fcs.sas': this.sasOn = !this.sasOn; return r(true, `Демпферы ${this.sasOn ? 'включены' : 'выключены'}.`);
      case 'auto': { const sub = { engines: this.engines, fuel: this.fuel, electrical: this.elec, hydraulics: this.hyd, cooling: this.cooling }[arg]; if (!sub) return r(false, 'нет такой подсистемы'); sub.auto = !sub.auto; return r(true, `${AREAS[arg].name}: ${sub.auto ? 'автоматический режим' : 'ручной режим'}.`); }
      default: return r(false, 'неизвестное действие');
    }
  }

  repairAll() {
    for (const s of this.list) { s.health = 1; s.fault = null; s.temp = 0.35; }
  }
}

// Отложенный вызов в симуляционном времени
export function setTimeoutSim(G, sec, fn) {
  G.timers.push({ t: G.t + sec, fn });
}
