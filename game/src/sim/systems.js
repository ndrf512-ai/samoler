// Бортовые системы «Сирина»: питание, охлаждение, гидравлика, ЭДСУ, навигация,
// сенсоры, защита, связь. Системы связаны между собой; автоматика выполняет
// рутинные процедуры и эскалирует решения экипажу.
import { clamp, approach, rnd, pickOne } from '../core/util.js';

// id, название, код, член экипажа, группа, кВт, тепло кВт, приоритет сброса (1 — никогда)
const DEFS = [
  ['eng1', 'Двигатель №1', 'ENG 1', 'pilot', 'prop', 0, 0, 1],
  ['eng2', 'Двигатель №2', 'ENG 2', 'pilot', 'prop', 0, 0, 1],
  ['fuel', 'Топливная система', 'FUEL', 'pilot', 'prop', 2, 0.5, 1],
  ['gen1', 'Генератор №1', 'GEN 1', 'pilot', 'power', 0, 1, 1],
  ['gen2', 'Генератор №2', 'GEN 2', 'pilot', 'power', 0, 1, 1],
  ['apu', 'Резервное питание (ВСУ)', 'APU', 'pilot', 'power', 0, 0, 1],
  ['batt', 'Аккумуляторные батареи', 'BATT', 'pilot', 'power', 0, 0, 1],
  ['cool1', 'Контур охлаждения A', 'COOL A', 'operator', 'cool', 3, 0, 1],
  ['cool2', 'Контур охлаждения B', 'COOL B', 'operator', 'cool', 3, 0, 1],
  ['hydA', 'Гидросистема A', 'HYD A', 'pilot', 'hyd', 0, 0, 1],
  ['hydB', 'Гидросистема B', 'HYD B', 'pilot', 'hyd', 0, 0, 1],
  ['hydE', 'Резервный гидронасос', 'HYD E', 'pilot', 'hyd', 4, 1, 1],
  ['fcs', 'ЭДСУ (система управления полётом)', 'FCS', 'pilot', 'flight', 2, 1, 1],
  ['ap', 'Автопилот', 'AP', 'pilot', 'flight', 1, 0.3, 2],
  ['ins', 'Инерциальная навигация', 'INS', 'operator', 'nav', 1, 0.3, 1],
  ['gps', 'Спутниковая навигация', 'GPS', 'operator', 'nav', 0.3, 0.1, 3],
  ['astro', 'Астроинерциальная коррекция', 'ASTRO', 'operator', 'nav', 0.8, 0.3, 3],
  ['wxr', 'Метеорадар', 'WXR', 'pilot', 'sens', 2, 1.5, 4],
  ['radar', 'Разведывательная РЛС (РСА)', 'SAR', 'operator', 'sens', 14, 12, 4],
  ['esm', 'Пассивная РТР', 'ESM', 'operator', 'sens', 3, 2.5, 2],
  ['elint', 'Анализатор радиосигналов', 'ELINT', 'operator', 'sens', 3, 3, 3],
  ['comint', 'Радиоперехват', 'COMINT', 'operator', 'sens', 2, 1.5, 3],
  ['irs', 'ИК-сенсор кругового обзора', 'IRS', 'operator', 'sens', 1.5, 1.5, 3],
  ['eo', 'Оптическая камера', 'EO', 'operator', 'sens', 1, 0.8, 4],
  ['lorop', 'Длиннофокусная камера', 'LOROP', 'operator', 'sens', 2, 1.5, 5],
  ['flir', 'Тепловизор', 'FLIR', 'operator', 'sens', 2, 3.5, 4],
  ['rwr', 'Предупреждение об облучении', 'RWR', 'pilot', 'def', 1, 0.5, 1],
  ['maws', 'Предупреждение о ракетной атаке', 'MAWS', 'pilot', 'def', 1, 0.5, 1],
  ['ecm', 'Электронная защита (РЭП)', 'ECM', 'pilot', 'def', 9, 8, 3],
  ['cmds', 'Автомат отстрела ловушек', 'CMDS', 'pilot', 'def', 0.3, 0, 2],
  ['sig', 'Система снижения заметности', 'SIG', 'pilot', 'def', 2, 1, 2],
  ['comms', 'Защищённая связь', 'COMMS', 'operator', 'comm', 1.5, 0.5, 2],
  ['satcom', 'Спутниковая связь', 'SATCOM', 'operator', 'comm', 3, 1, 3],
  ['mc', 'Бортовой вычислительный комплекс', 'MC', 'operator', 'comp', 4, 4, 1],
  ['aia', 'Автоматический анализ разведданных', 'AIA', 'operator', 'comp', 3, 3, 3],
  ['diag', 'Диагностика', 'DIAG', 'operator', 'comp', 0.5, 0.2, 4],
  ['dmg', 'Контроль повреждений', 'DMG', 'pilot', 'comp', 0.5, 0.2, 1],
  ['emer', 'Аварийный режим', 'EMER', 'pilot', 'comp', 0, 0, 1],
];

export const GROUP_NAMES = {
  prop: 'Силовая установка', power: 'Электроснабжение', cool: 'Охлаждение', hyd: 'Гидравлика',
  flight: 'Управление', nav: 'Навигация', sens: 'Разведка', def: 'Защита', comm: 'Связь', comp: 'Вычисления',
};

const ZONES = {
  eng_l: ['eng1', 'gen1', 'hydA', 'fuel'],
  eng_r: ['eng2', 'gen2', 'hydB', 'fuel'],
  center: ['fuel', 'hydA', 'hydB', 'cool1', 'fcs', 'apu'],
  avionics: ['mc', 'aia', 'esm', 'elint', 'comint', 'comms', 'satcom', 'cool2', 'ins'],
  nose: ['radar', 'wxr', 'eo', 'lorop', 'flir', 'irs', 'astro'],
  tail: ['fcs', 'rwr', 'maws', 'ecm', 'cmds', 'sig', 'hydB'],
};

export class Systems {
  constructor(G, up = {}) {
    this.G = G;
    this.up = up;
    this.list = DEFS.map(([id, name, short, crew, group, kw, heat, prio]) => ({
      id, name, short, crew, group, kw, heat, prio,
      health: 1, mode: 'on', fault: null, temp: 0.35, shed: false, note: '',
    }));
    this.by = Object.fromEntries(this.list.map((s) => [s.id, s]));
    // по умолчанию в резерве
    for (const id of ['radar', 'ecm', 'apu', 'lorop', 'wxr']) this.by[id].mode = 'stby';
    this.fuel = { kg: 26000 * (up.fuel ? 1.15 : 1), cap: 26000 * (up.fuel ? 1.15 : 1), leak: 0, flow: 0, imbalance: 0 };
    this.eng = [
      { n1: 88, egt: 610, run: true, fire: false, bottles: 1 },
      { n1: 88, egt: 610, run: true, fire: false, bottles: 1 },
    ];
    this.batt = 1;
    this.apuRun = false; this.apuStart = 0;
    this.hyd = { A: 3000, B: 3000, E: 0 };
    this.fcsCh = 3;
    this.navErr = { x: 0, y: 0 };
    this.navQ = 1;
    this.power = { supply: 0, demand: 0 };
    this.cool = { cap: 0, load: 0 };
    this.emcon = 1; // 0 — свободно, 1 — ограничено, 2 — радиомолчание
    this.ecmActive = false;
    this.satTx = 0; // идёт передача (с)
    this.cm = { chaff: 30, flares: 24 };
    this.bayOpen = 0; // открыт люк камер (растёт ЭПР)
    this.gpsJam = 0;
    this.procs = []; // процедуры автоматики
    this.events = [];
    this._t = 0;
    this._lastShedMsg = 0;
    this._heatWarn = 0;
    this.damageLevel = 0;
    this.history = []; // журнал неисправностей для дебрифинга
  }

  ok(id) {
    const s = this.by[id];
    return s && s.health > 0.15 && s.mode === 'on' && !s.shed && !(s.fault && s.fault.sev === 'fail');
  }
  avail(id) { // исправна (может быть в резерве)
    const s = this.by[id];
    return s && s.health > 0.15 && !(s.fault && s.fault.sev === 'fail');
  }
  eff(id) { // эффективность 0..1
    const s = this.by[id];
    if (!this.ok(id)) return 0;
    let e = clamp(s.health * 1.15, 0, 1);
    if (s.temp > 0.85) e *= clamp(1 - (s.temp - 0.85) * 3, 0.2, 1);
    if (s.fault && s.fault.sev === 'degraded') e *= 0.55;
    return e;
  }

  setMode(id, mode) {
    const s = this.by[id];
    if (!s) return false;
    if (mode === 'on' && !this.avail(id)) return false;
    s.mode = mode;
    if (mode === 'on') s.shed = false;
    return true;
  }

  thrustAvail() {
    return this.eng.map((e, i) => {
      const s = this.by[i ? 'eng2' : 'eng1'];
      if (!e.run || this.fuel.kg <= 0) return 0;
      return clamp(s.health * 1.1, 0, 1) * (s.fault?.sev === 'degraded' ? 0.6 : 1);
    });
  }

  flightLimits() {
    const p = Math.max(this.hyd.A, this.hyd.B, this.hyd.E) / 3000;
    const fcs = this.by.fcs;
    let ctrl = clamp(p * 1.1, 0.1, 1) * (this.fcsCh >= 2 ? 1 : this.fcsCh === 1 ? 0.6 : 0.15) * clamp(fcs.health * 1.3, 0.2, 1);
    let maxBank = ctrl > 0.9 ? 60 : ctrl > 0.6 ? 40 : ctrl > 0.3 ? 25 : 12;
    if (this.gentle) maxBank = Math.min(maxBank, 25);
    return { maxBank, ctrl, maxG: 1 + 2.5 * ctrl };
  }

  // ---------- главный цикл ----------
  update(dt) {
    const G = this.G, ac = G.ac;
    this._t += dt;

    // Двигатели и топливо
    let flow = 0;
    this.eng.forEach((e, i) => {
      const s = this.by[i ? 'eng2' : 'eng1'];
      if (e.fire) {
        s.health = Math.max(0, s.health - dt * 0.02);
        if (rnd() < dt * 0.01) this.by[i ? 'hydB' : 'hydA'].health -= 0.1;
      }
      if (!e.run) { e.n1 = approach(e.n1, 0, dt * 8); e.egt = approach(e.egt, 120, dt * 20); return; }
      const thr = clamp(ac.throttle, 0.3, 1.3);
      e.n1 = approach(e.n1, 60 + 32 * Math.min(1, thr) + (thr > 1 ? 6 : 0), dt * 5);
      e.egt = approach(e.egt, 420 + 230 * thr + (1 - s.health) * 180 + (e.fire ? 300 : 0), dt * 30);
      const alt = ac.altFt;
      const base = 0.62 * (0.5 + 0.7 * Math.min(1, thr)) * (1.35 - 0.45 * clamp(alt / 50000, 0, 1));
      flow += (thr > 1.02 ? base * 5.5 : base) * (s.health < 0.5 ? 1.2 : 1);
    });
    if (this.apuRun) flow += 0.08;
    this.fuel.flow = flow;
    this.fuel.kg = Math.max(0, this.fuel.kg - (flow + this.fuel.leak) * dt);
    if (this.fuel.kg <= 0) this.eng.forEach((e) => (e.run = false));

    // ВСУ
    if (this.apuStart > 0) {
      this.apuStart -= dt;
      if (this.apuStart <= 0) {
        this.apuRun = this.by.apu.health > 0.2 && ac.altFt < 52000 ? true : false;
        this.say(this.apuRun ? 'ВСУ запущена, резервное питание в сети.' : 'ВСУ не запускается на этой высоте. Нужно ниже пятидесяти тысяч.', 2);
        if (this.apuRun) this.by.apu.mode = 'on';
      }
    }

    // Электроснабжение
    const g1 = this.eng[0].run && this.avail('gen1') ? 60 * clamp(this.by.gen1.health * 1.2, 0, 1) : 0;
    const g2 = this.eng[1].run && this.avail('gen2') ? 60 * clamp(this.by.gen2.health * 1.2, 0, 1) : 0;
    const apu = this.apuRun ? 38 * this.by.apu.health : 0;
    let supply = g1 + g2 + apu;
    let demand = 0;
    for (const s of this.list) {
      if (s.health <= 0.15) continue;
      if (s.mode === 'on' && !s.shed) demand += s.kw * (s.id === 'radar' && !this.radarActive ? 0.3 : s.id === 'ecm' && !this.ecmActive ? 0.25 : 1);
      else if (s.mode === 'stby') demand += s.kw * 0.12;
    }
    if (this.satTx > 0) demand += 4;
    if (supply < demand) {
      const deficit = demand - supply;
      if (this.batt > 0 && this.by.batt.health > 0.2) {
        this.batt = Math.max(0, this.batt - (deficit / 15) * dt / 900);
        supply += Math.min(15, deficit);
      }
    } else if (this.batt < 1) this.batt = Math.min(1, this.batt + dt / 1200);
    this.power = { supply, demand, g1, g2, apu };
    if (demand > supply + 0.5) this.loadShed(demand - supply);
    else this.restoreShed(supply - demand);

    // Охлаждение
    const cap = (this.ok('cool1') ? 26 * this.by.cool1.health : 0) + (this.ok('cool2') ? 26 * this.by.cool2.health : 0);
    const capUp = cap * (this.up.cooling ? 1.3 : 1);
    let load = 0;
    for (const s of this.list) {
      if (!this.ok(s.id)) continue;
      let h = s.heat;
      if (s.id === 'radar') h *= this.radarActive ? 1 : 0.2;
      if (s.id === 'ecm') h *= this.ecmActive ? 1 : 0.2;
      load += h;
    }
    if (ac.mach > 1.3) load += (ac.mach - 1.3) * 18; // кинетический нагрев
    this.cool = { cap: capUp, load };
    const ratio = load / Math.max(1, capUp);
    for (const s of this.list) {
      if (s.group !== 'sens' && s.group !== 'comp' && s.id !== 'ecm') continue;
      const target = this.ok(s.id) ? clamp(0.25 + ratio * 0.55 + (s.heat > 3 ? 0.08 : 0), 0, 1.4) : 0.2;
      s.temp = approach(s.temp, target, dt * 0.004);
    }
    this.thermalManage(dt, ratio);

    // Гидравлика
    const hA = this.eng[0].run && this.avail('hydA') ? 3000 * clamp(this.by.hydA.health * 1.3, 0, 1) : 0;
    const hB = this.eng[1].run && this.avail('hydB') ? 3000 * clamp(this.by.hydB.health * 1.3, 0, 1) : 0;
    this.hyd.A = approach(this.hyd.A, hA, dt * 400);
    this.hyd.B = approach(this.hyd.B, hB, dt * 400);
    const needE = this.hyd.A < 1500 && this.hyd.B < 1500;
    if (needE && this.by.hydE.mode !== 'on' && this.avail('hydE')) {
      this.by.hydE.mode = 'on';
      this.say('Давление в основных гидросистемах ниже нормы. Включил резервный насос.', 2);
    }
    const hE = this.ok('hydE') && this.power.supply > 10 ? 2400 * clamp(this.by.hydE.health * 1.2, 0, 1) : 0;
    this.hyd.E = approach(this.hyd.E, this.by.hydE.mode === 'on' ? hE : 0, dt * 300);

    // ЭДСУ: каналы
    const fh = this.by.fcs.health;
    this.fcsCh = this.power.supply < 5 ? 0 : fh > 0.66 ? 3 : fh > 0.33 ? 2 : fh > 0.15 ? 1 : 0;

    // Навигация
    this.gpsJam = approach(this.gpsJam, G.enemy ? G.enemy.gpsJamAt(ac.x, ac.y) : 0, dt * 0.2);
    const gpsOk = this.ok('gps') && this.gpsJam < 0.5;
    const astroOk = this.ok('astro') && (ac.altFt > 45000 || G.weather.night() > 0.6);
    const corr = gpsOk ? 0.02 : astroOk ? 0.004 : 0;
    const drift = this.ok('ins') ? 0.00018 : 0.002;
    if (corr > 0) {
      this.navErr.x *= Math.max(0, 1 - corr * dt * 5);
      this.navErr.y *= Math.max(0, 1 - corr * dt * 5);
    } else {
      this.navErr.x += (rnd() - 0.45) * drift * dt * 2;
      this.navErr.y += (rnd() - 0.5) * drift * dt * 2;
    }
    this.navQ = gpsOk ? 1 : astroOk ? 0.85 : clamp(1 - Math.hypot(this.navErr.x, this.navErr.y) / 4, 0.2, 0.8);
    if (!gpsOk && this.gpsJam > 0.5 && !this._gpsWarned) {
      this._gpsWarned = true;
      this.say(astroOk ? 'GPS подавлен помехами. Перешёл на астроинерциальную коррекцию, точность в норме.'
        : 'GPS подавлен помехами. Идём на чистой инерциалке, погрешность координат будет расти.', 2);
    }
    if (gpsOk) this._gpsWarned = false;

    // SATCOM
    if (this.satTx > 0) this.satTx = Math.max(0, this.satTx - dt);

    // Случайные отказы (редко, чаще при перегреве и повреждениях)
    if (rnd() < dt * (0.00004 + this.damageLevel * 0.0004)) this.randomFault();

    // Процедуры автоматики
    for (const p of this.procs) {
      p.t -= dt;
      if (p.t <= 0 && !p.done) {
        const next = p.step();
        if (next === undefined || next === null) p.done = true;
        else p.t = next;
      }
    }
    this.procs = this.procs.filter((p) => !p.done);

    this.damageLevel = 1 - this.list.reduce((a, s) => a + s.health, 0) / this.list.length;
  }

  get radarActive() { return this.G.sensors?.sarActive || false; }

  // ---------- автоматика ----------
  loadShed(deficit) {
    const cands = this.list.filter((s) => s.mode === 'on' && !s.shed && s.prio > 1 && s.kw > 0).sort((a, b) => b.prio - a.prio || b.kw - a.kw);
    const shed = [];
    let rem = deficit;
    for (const s of cands) {
      if (rem <= 0) break;
      s.shed = true;
      shed.push(s.short);
      rem -= s.kw;
    }
    if (shed.length && this._t - this._lastShedMsg > 8) {
      this._lastShedMsg = this._t;
      this.say(`Дефицит питания. Сбрасываю нагрузку: ${shed.join(', ')}.`, 2);
      if (!this.apuRun && this.apuStart <= 0 && this.avail('apu')) {
        this.apuStart = 25;
        this.say('Запускаю ВСУ для резервного питания.', 2);
      }
    }
  }
  restoreShed(margin) {
    const shed = this.list.filter((s) => s.shed).sort((a, b) => a.prio - b.prio);
    for (const s of shed) {
      if (s.kw < margin - 2) {
        s.shed = false;
        margin -= s.kw;
      }
    }
  }

  thermalManage(dt, ratio) {
    const hot = this.list.filter((s) => s.temp > 1.0 && this.ok(s.id));
    if (hot.length && this._t - this._heatWarn > 25) {
      this._heatWarn = this._t;
      const victim = hot.sort((a, b) => b.heat - a.heat)[0];
      if (['radar', 'flir', 'ecm', 'lorop', 'elint'].includes(victim.id) && victim.mode === 'on') {
        this.say(`Перегрев: ${victim.name.toLowerCase()}. Перевожу в резерв, пока не остынет.`, 2);
        victim.mode = 'stby';
        if (victim.id === 'radar' && this.G.sensors) this.G.sensors.stopSar('перегрев');
        if (ratio > 1.25 && !this._coolDecision) {
          this._coolDecision = true;
          this.G.decide({
            id: 'cooling', title: 'Не хватает охлаждения',
            text: 'Мощности охлаждения не хватает на весь комплекс. Что держим в работе?',
            options: [
              { label: 'Приоритет — РТР и анализ', act: () => { this.setMode('flir', 'stby'); this.setMode('lorop', 'stby'); this.setMode('radar', 'stby'); this.say('Держу пассивную разведку, оптику и РСА — в резерв.'); } },
              { label: 'Приоритет — съёмка', act: () => { this.setMode('elint', 'stby'); this.setMode('comint', 'stby'); this.say('Оставляю камеры. Анализ сигналов приостановлен.'); } },
              { label: 'Снизить скорость и нагрузку', act: () => { this.G.ac.ap.dash = false; this.G.ac.ap.mach = 0.75; this.say('Сбавляю скорость, снимаю кинетический нагрев.'); } },
            ],
            timeout: 30, def: 0, onDone: () => { this._coolDecision = false; },
          });
        }
      }
    }
  }

  // ---------- повреждения ----------
  damageZone(zone, sev) {
    const ids = ZONES[zone] || ZONES.center;
    const hit = [];
    for (const id of ids) {
      if (rnd() < 0.35 + sev * 0.6) {
        const s = this.by[id];
        const d = sev * (0.35 + rnd() * 0.75);
        s.health = clamp(s.health - d, 0, 1);
        hit.push(s);
      }
    }
    if (!hit.length) { const s = this.by[pickOne(ids)]; s.health = clamp(s.health - sev * 0.6, 0, 1); hit.push(s); }
    this.history.push({ t: this.G.t, zone, sev, ids: hit.map((h) => h.id) });
    this.G.bus.emit('damage', { zone, sev, hit });
    for (const s of hit) this.onDamaged(s, sev);
    if (zone === 'eng_l' || zone === 'eng_r') {
      if (rnd() < sev * 0.7) this.engineFire(zone === 'eng_l' ? 0 : 1);
      if (rnd() < sev * 0.8) this.startLeak(sev);
    }
    if (zone === 'center' && rnd() < sev) this.startLeak(sev);
    this.by.sig.health = clamp(this.by.sig.health - sev * 0.3, 0, 1);
  }

  onDamaged(s, sev) {
    const G = this.G;
    if (s.health <= 0.15) s.fault = { sev: 'fail', text: 'отказ' };
    else if (s.health < 0.55) s.fault = { sev: 'degraded', text: 'работает с ограничениями' };
    switch (s.group) {
      case 'hyd':
        if (s.id !== 'hydE') this.hydProc(s);
        break;
      case 'power':
        if (s.health < 0.5) this.say(`${s.name}: отказ. Перераспределяю нагрузку на оставшиеся источники.`, 2);
        break;
      case 'cool':
        this.say(`${s.name} повреждён, падает производительность. Буду следить за температурой сенсоров.`, 2);
        break;
      case 'flight':
        if (s.id === 'fcs') this.fcsProc();
        break;
      case 'sens':
      case 'comp':
      case 'comm':
        if (s.health < 0.55) this.say(`${s.name}: ${s.health <= 0.15 ? 'отказ' : 'неисправность'}. ${this.backupText(s.id)}`, 2);
        break;
      case 'def':
        if (s.health < 0.55) this.say(`${s.name}: ${s.health <= 0.15 ? 'отказ' : 'работает частично'}.`, 2);
        break;
      default:
        break;
    }
  }

  backupText(id) {
    return {
      mc: 'Переключаю обработку на резервный вычислитель, анализ будет медленнее.',
      aia: 'Автоанализ недоступен, классифицирую вручную — дольше.',
      esm: 'Пассивная разведка ослепла частично.',
      satcom: 'Остаётся передача через ретранслятор ДРЛО или доставка на базу.',
      comms: 'Перехожу на резервную радиостанцию.',
      radar: 'РСА недоступна.',
      eo: 'Есть дальнобойная камера и тепловизор.',
      ins: 'Опираемся на спутниковую и астрокоррекцию.',
    }[id] || '';
  }

  hydProc(s) {
    const key = s.id === 'hydA' ? 'A' : 'B';
    const other = key === 'A' ? 'hydB' : 'hydA';
    this.say(`Потеря давления в гидросистеме ${key}.`, 3);
    const self = this;
    let stage = 0;
    this.procs.push({
      t: 2.5,
      step() {
        if (stage === 0) {
          stage++;
          if (self.avail(other)) self.say(`Переключаю приводы на систему ${key === 'A' ? 'B' : 'A'}. Управление в норме.`, 2);
          else { self.setMode('hydE', 'on'); self.say('Переключаю на резервный контур.', 2); }
          return 25 + rnd() * 30;
        }
        if (stage === 1) {
          stage++;
          const p = Math.max(self.hyd.A, self.hyd.B, self.hyd.E);
          if (p < 2200 || self.by.hydE.health < 0.6 || !self.avail(other)) {
            self.say('Резервный контур работает нестабильно. Давление скачет.', 3);
            self.G.decide({
              id: 'hyd', title: 'Нестабильная гидравлика',
              text: 'Резервный контур нестабилен. Манёвренность ограничена, при резком манёвре возможен отказ. Решение за тобой.',
              options: [
                { label: 'Продолжаем, щадящий режим', act: () => { self.gentle = true; self.say('Принял. Крен не больше двадцати пяти, без резких манёвров.'); } },
                { label: 'Сворачиваем разведку, домой', act: () => { self.G.copilot.prepareEgress(true); } },
                { label: 'Домой с сопровождением', act: () => { self.G.copilot.prepareEgress(true); self.G.allies.requestEscortHome('повреждена гидросистема'); } },
              ],
              timeout: 40, def: 0,
            });
          }
          return null;
        }
        return null;
      },
    });
  }

  fcsProc() {
    const ch = this.fcsCh;
    if (ch >= 2) this.say(`Отказ одного канала ЭДСУ. Работаем на ${ch === 3 ? 'трёх' : 'двух'} каналах, резерв есть.`, 2);
    else if (ch === 1) {
      this.say('ЭДСУ на последнем канале! Управление ограничено.', 3);
      this.G.decide({
        id: 'fcs', title: 'Последний канал ЭДСУ',
        text: 'Остался один канал управления. Если откажет — самолёт станет неуправляемым. Продолжать задание опасно.',
        options: [
          { label: 'Немедленно уходим домой', act: () => this.G.copilot.prepareEgress(true) },
          { label: 'Закончить съёмку и уйти', act: () => this.say('Понял. Закончим текущую задачу и уходим. Держу аккуратно.') },
        ],
        timeout: 30, def: 0,
      });
    } else {
      this.say('Полный отказ ЭДСУ! Перехожу на аварийное механическое управление!', 3);
      this.by.emer.mode = 'on';
    }
  }

  engineFire(i) {
    const e = this.eng[i];
    if (e.fire) return;
    e.fire = true;
    const n = i + 1;
    this.say(`Пожар двигателя ${n}!`, 3);
    this.G.bus.emit('master', { level: 'warning' });
    const self = this;
    let stage = 0;
    this.procs.push({
      t: 1.5,
      step() {
        if (stage === 0) {
          stage++;
          e.run = false;
          self.say(`Двигатель ${n} — стоп-кран, топливо перекрыто. Разряжаю первую очередь огнетушителя.`, 3);
          return 6;
        }
        if (stage === 1) {
          stage++;
          if (rnd() < 0.75) { e.fire = false; self.say(`Пожар двигателя ${n} потушен. Летим на одном. Потолок и скорость снижены.`, 2); return null; }
          self.say('Пожар продолжается. Вторая очередь.', 3);
          e.bottles = 0;
          return 6;
        }
        if (stage === 2) {
          stage++;
          if (rnd() < 0.7) { e.fire = false; self.say(`Потушили. Двигатель ${n} выключен.`, 2); return null; }
          self.say('Огонь не сбит! Огнетушители пусты. Нужно решение!', 3);
          self.G.decide({
            id: 'fire', title: 'Пожар не потушен',
            text: `Двигатель ${n} горит, средства пожаротушения исчерпаны. Огонь может перекинуться на топливные баки.`,
            options: [
              { label: 'Снижение и разгон — сбить пламя', act: () => { self.G.ac.ap.alt = Math.max(20000, self.G.ac.altFt - 15000); self.say('Снижаюсь с разгоном, попробуем сорвать пламя потоком.'); setTimeoutSim(self.G, 20, () => { if (rnd() < 0.8) { e.fire = false; self.say('Пожар прекратился!'); } else self.G.combat.catastrophic('пожар'); }); } },
              { label: 'Покинуть самолёт', act: () => self.G.combat.eject('пожар') },
            ],
            timeout: 25, def: 0,
          });
          return null;
        }
        return null;
      },
    });
  }

  startLeak(sev) {
    const add = 0.15 + sev * 1.2;
    this.fuel.leak += add;
    this.say(`Утечка топлива, около ${Math.round(add * 3600)} килограммов в час. Изолирую повреждённый бак.`, 3);
    const self = this;
    this.procs.push({
      t: 12,
      step() {
        if (rnd() < 0.6) { self.fuel.leak *= 0.25; self.say('Бак изолирован, утечка почти остановлена.', 2); }
        else {
          self.say(`Изолировать не удалось. Теряем ${Math.round(self.fuel.leak * 3600)} кг в час. Пересчитываю запас до базы.`, 3);
          self.G.copilot.fuelCheck(true);
        }
        return null;
      },
    });
  }

  randomFault() {
    const cands = this.list.filter((s) => s.health > 0.5 && !['eng1', 'eng2', 'batt', 'emer', 'dmg'].includes(s.id));
    const s = pickOne(cands);
    if (!s) return;
    s.health = clamp(s.health - 0.3 - rnd() * 0.3, 0.1, 1);
    this.history.push({ t: this.G.t, zone: 'fault', ids: [s.id] });
    if (this.ok('diag')) this.say(`Диагностика: сбой — ${s.name.toLowerCase()}. ${s.health > 0.4 ? 'Перезапускаю модуль.' : this.backupText(s.id)}`, 2);
    if (s.health > 0.4) {
      const self = this;
      this.procs.push({ t: 8, step() { s.health = Math.min(1, s.health + 0.3); s.fault = null; self.say(`${s.short}: перезапуск прошёл, работает.`, 1); return null; } });
    } else this.onDamaged(s, 0.3);
  }

  // ---------- сигнатуры ----------
  // Множитель ЭПР (1 — штатная малозаметность)
  rcsFactor() {
    let f = 1;
    if (!this.ok('sig')) f *= 2.2; else f *= 1 + (1 - this.by.sig.health) * 1.5;
    f *= 1 + this.bayOpen * 0.8;
    f *= 1 + this.damageLevel * 3;
    if (this.up.coating) f *= 0.7;
    if (this.G.ac.bank && Math.abs(this.G.ac.bank) > 35) f *= 1.6; // вспышка ЭПР в крене
    return f;
  }
  irFactor() {
    const ac = this.G.ac;
    let f = 0.5 + 0.5 * clamp(ac.throttle, 0.3, 1);
    if (ac.throttle > 1.02) f *= 4;
    if (ac.mach > 1.2) f *= 1 + (ac.mach - 1.2) * 1.5;
    if (this.ok('sig')) f *= this.up.irs ? 0.55 : 0.7;
    if (this.eng.some((e) => e.fire)) f *= 3;
    return f;
  }
  // Что мы излучаем
  emissions() {
    const out = [];
    if (this.G.sensors?.sarActive) out.push({ src: 'radar', band: 'X', pwr: this.up.lpi ? 0.45 : 1 });
    if (this.ok('wxr') && this.by.wxr.mode === 'on') out.push({ src: 'wxr', band: 'X', pwr: 0.25 });
    if (this.ecmActive && this.ok('ecm')) out.push({ src: 'ecm', band: 'X', pwr: 0.9 });
    if (this.satTx > 0) out.push({ src: 'satcom', band: 'Ku', pwr: this.up.satlpi ? 0.15 : 0.4 });
    if (this.G.comms?.losTx > 0) out.push({ src: 'comms', band: 'UHF', pwr: 0.12 });
    return out;
  }

  nominal() {
    return this.list.every((s) => s.health > 0.85 && !s.fault && !s.shed) && this.eng.every((e) => e.run && !e.fire) && this.fuel.leak < 0.01;
  }
  cautions() {
    const c = [];
    for (const s of this.list) {
      if (s.fault?.sev === 'fail' || s.health <= 0.15) c.push({ lvl: 'W', text: `${s.short} FAIL` });
      else if (s.fault || s.health < 0.55) c.push({ lvl: 'C', text: `${s.short} DEGR` });
      else if (s.shed) c.push({ lvl: 'A', text: `${s.short} SHED` });
      else if (s.temp > 1.0) c.push({ lvl: 'C', text: `${s.short} HOT` });
    }
    this.eng.forEach((e, i) => { if (e.fire) c.unshift({ lvl: 'W', text: `ENG ${i + 1} FIRE` }); else if (!e.run) c.unshift({ lvl: 'W', text: `ENG ${i + 1} OUT` }); });
    if (this.fuel.leak > 0.05) c.unshift({ lvl: 'W', text: 'FUEL LEAK' });
    if (this.gpsJam > 0.5) c.push({ lvl: 'A', text: 'GPS JAM' });
    if (this.fcsCh < 3) c.push({ lvl: this.fcsCh <= 1 ? 'W' : 'C', text: `FCS CH ${this.fcsCh}` });
    return c;
  }

  say(text, prio = 1) { this.G.crewSay(text, prio, 'sys'); }

  repairAll() {
    for (const s of this.list) { s.health = 1; s.fault = null; s.shed = false; s.temp = 0.35; }
  }
}

// Отложенный вызов в симуляционном времени
export function setTimeoutSim(G, sec, fn) {
  G.timers.push({ t: G.t + sec, fn });
}
