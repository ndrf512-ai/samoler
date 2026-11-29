// Электросистема: две основные шины (Л/П), шина питания жизненно важных систем (ESS),
// генераторы на двигателях, резервный генератор, ВСУ и аккумулятор.
// Автоматика соединяет шины, сбрасывает нагрузку, запускает резервы.
import { clamp, approach, rnd } from '../../core/util.js';

export const MODE_NAMES = { NORM: 'НОРМА', SINGLE: 'ОДИН ГЕНЕРАТОР', APU: 'ВСУ', BACKUP: 'РЕЗЕРВНЫЙ ГЕНЕРАТОР', EMERG: 'АВАРИЙНОЕ ПИТАНИЕ' };

export class Electrical {
  constructor(sys) {
    this.sys = sys;
    this.auto = true;
    this.src = {
      gen1: { name: 'Генератор 1', health: 1, out: 0, cap: 60, on: true },
      gen2: { name: 'Генератор 2', health: 1, out: 0, cap: 60, on: true },
      backup: { name: 'Резервный генератор', health: 1, out: 0, cap: 22, deployed: false },
      apu: { name: 'ВСУ', health: 1, out: 0, cap: 38, run: false, startT: 0 },
      batt: { name: 'Аккумулятор', health: 1, charge: 1, out: 0, cap: 15 },
    };
    this.tie = true;
    this.mode = 'NORM';
    this.bus = { L: { load: 0, cap: 0, powered: true }, R: { load: 0, cap: 0, powered: true }, ESS: { load: 0, cap: 0, powered: true } };
    this.shed = new Set();
    this.limitShed = new Set();
  }

  get apuRun() { return this.src.apu.run; }
  get apuStart() { return this.src.apu.startT; }
  get batt() { return this.src.batt.charge; }

  damage(id, s) {
    const g = this.src[id];
    if (!g) return;
    g.health = clamp(g.health - s * (0.5 + rnd() * 0.6), 0, 1);
    if (g.health < 0.3) this.sys.raise(`${id}fail`, 'caution', `${id.toUpperCase()} ОТКАЗ`, 'auto', { area: 'electrical' });
  }

  startApu(by = 'auto') {
    const a = this.src.apu, ac = this.sys.G.ac;
    if (a.run || a.startT > 0) return { ok: false, why: 'ВСУ уже работает' };
    if (a.health < 0.3) return { ok: false, why: 'ВСУ неисправна' };
    if (ac.altFt > 52000) return { ok: false, why: 'ВСУ запускается только ниже 52 000 футов' };
    a.startT = 28;
    return { ok: true };
  }
  stopApu() { this.src.apu.run = false; this.src.apu.startT = 0; }
  deployBackup() { this.src.backup.deployed = true; }

  update(dt, units) {
    const sys = this.sys, G = sys.G, ac = G.ac;
    const eng = sys.engines.e;
    const S = this.src;
    S.gen1.out = eng[0].run && S.gen1.on && eng[0].n2 > 50 ? S.gen1.cap * clamp(S.gen1.health * 1.2, 0, 1) : 0;
    S.gen2.out = eng[1].run && S.gen2.on && eng[1].n2 > 50 ? S.gen2.cap * clamp(S.gen2.health * 1.2, 0, 1) : 0;
    // ВСУ
    const a = S.apu;
    if (a.startT > 0) {
      a.startT -= dt;
      if (a.startT <= 0) {
        a.run = a.health > 0.3 && ac.altFt < 54000;
        sys.auto(a.run ? 'ВСУ вышла на режим, резервное питание в сети.' : 'ВСУ не запустилась.', { level: a.run ? 'info' : 'caution', area: 'electrical' });
      }
    }
    if (a.run && (ac.altFt > 56000 || a.health < 0.2)) { a.run = false; sys.auto('ВСУ остановилась — слишком большая высота.', { level: 'caution', area: 'electrical' }); }
    a.out = a.run ? a.cap * a.health : 0;
    // резервный генератор (выпускается автоматически при потере обоих)
    const b = S.backup;
    if (!S.gen1.out && !S.gen2.out && this.auto && !b.deployed && b.health > 0.2) { b.deployed = true; sys.auto('Оба генератора потеряны. Выпускаю резервный генератор.', { level: 'warning', area: 'electrical' }); }
    b.out = b.deployed ? b.cap * b.health * clamp((ac.mach - 0.35) * 3, 0, 1) : 0;

    // нагрузки по шинам
    const load = { L: 0, R: 0, ESS: 0 };
    for (const u of units) {
      if (u.health <= 0.15 || u.mode === 'off') continue;
      let kw = u.mode === 'on' ? u.kw * (u.dutyKw ? u.dutyKw() : 1) : u.kw * 0.12;
      if (this.shed.has(u.id) || this.limitShed.has(u.id)) kw = 0;
      load[u.bus] += kw;
    }
    if (sys.satTx > 0) load.R += 4;
    if (sys.hyd.edp.on) load.ESS += 6;
    const mains = S.gen1.out + S.gen2.out + a.out;
    let mode;
    if (S.gen1.out && S.gen2.out) mode = 'NORM';
    else if (S.gen1.out || S.gen2.out) mode = 'SINGLE';
    else if (a.out) mode = 'APU';
    else if (b.out > 2) mode = 'BACKUP';
    else mode = 'EMERG';
    if (mode !== this.mode) this.onMode(this.mode, mode);
    this.mode = mode;
    // питание шин
    let supply, demand;
    if (mode === 'NORM' || mode === 'SINGLE' || mode === 'APU') {
      supply = mains; demand = load.L + load.R + load.ESS;
      this.bus.L.powered = this.bus.R.powered = this.bus.ESS.powered = true;
    } else {
      // только ESS: резервный генератор или аккумулятор
      supply = b.out + (S.batt.charge > 0 ? S.batt.cap * S.batt.health : 0);
      demand = load.ESS;
      this.bus.L.powered = this.bus.R.powered = false;
      this.bus.ESS.powered = supply > 1;
      if (mode === 'EMERG' || b.out < load.ESS) S.batt.charge = Math.max(0, S.batt.charge - Math.max(0, load.ESS - b.out) / 15 * dt / 1800);
    }
    if (mode === 'NORM' && S.batt.charge < 1) S.batt.charge = Math.min(1, S.batt.charge + dt / 1200);
    for (const k of ['L', 'R', 'ESS']) { this.bus[k].load = load[k]; }
    this.bus.L.cap = S.gen1.out + (mode !== 'NORM' ? a.out / 2 + S.gen2.out : 0);
    this.bus.R.cap = S.gen2.out + (mode !== 'NORM' ? a.out / 2 + S.gen1.out : 0);
    this.supply = supply; this.demand = demand;

    // перегрузка → сброс нагрузки по приоритету
    if (demand > supply + 0.5) {
      if (this.auto) this.autoShed(units, demand - supply);
      else if (!sys.alerts.has('elecover')) sys.raise('elecover', 'warning', 'ПЕРЕГРУЗКА ЭЛЕКТРОСЕТИ', 'manual', { area: 'electrical' });
      if (mode === 'SINGLE' && this.auto && !a.run && a.startT <= 0 && !this._apuTried) {
        this._apuTried = true;
        const r = this.startApu();
        if (r.ok) sys.auto('Запускаю ВСУ для резервного питания.', { level: 'info', area: 'electrical' });
        else sys.escalate({ id: 'apualt', title: 'Нужна ВСУ', area: 'electrical', text: `Один генератор не тянет всю нагрузку, часть систем отключена. ВСУ запускается только ниже 52 тысяч — сейчас ${Math.round(ac.altFt / 1000)}.`, options: [
          { label: 'Снизиться и запустить ВСУ', kw: /сниз|всу|запус/, act: () => { ac.ap.alt = 48000; ac.ap.altLocked = true; G.timers.push({ t: G.t + 90, fn: () => { this._apuTried = false; } }); } },
          { label: 'Работать с урезанной нагрузкой', kw: /урез|остав|так/, act: () => {} },
        ], timeout: 30, def: 1 });
      }
    } else {
      sys.clear('elecover');
      this.restore(units, supply - demand);
    }
    // перегрузка отдельного потребителя: автомат защиты
    for (const u of units) {
      if (u.mode === 'on' && u.health < 0.45 && u.health > 0.15 && u.tripT == null && (u.trips || 0) < 2 && rnd() < dt * 0.003) {
        u.trips = (u.trips || 0) + 1;
        u.tripT = 6;
        if (u.trips === 1) sys.auto(`${u.short}: сработал автомат защиты — перегрузка повреждённой цепи. Пробую включить снова.`, { level: 'info', area: 'electrical' });
      }
      if (u.tripT != null) {
        u.tripT -= dt;
        if (u.tripT <= 0) {
          u.tripT = null;
          if (u.trips < 2 && rnd() < 0.7) { if (u.trips === 1) sys.auto(`${u.short} снова в работе.`, { level: 'info', area: 'electrical' }); }
          else { u.fault = { sev: 'fail', text: 'отключён автоматом защиты' }; u.trips = 2; sys.raise(`cb_${u.id}`, 'caution', `${u.short} ЦЕПЬ ОБЕСТОЧЕНА`, 'manual', { area: 'electrical' }); sys.auto(`${u.short}: цепь снова перегружена — оставляю обесточенной, чтобы не поджечь проводку.`, { level: 'caution', area: 'electrical' }); }
        }
      }
    }
    for (const u of units) u.powered = this.bus[u.bus].powered && !this.shed.has(u.id) && !this.limitShed.has(u.id) && u.tripT == null;
    sys.power = { supply, demand, g1: S.gen1.out, g2: S.gen2.out, apu: a.out, backup: b.out };
  }

  onMode(from, to) {
    const sys = this.sys;
    const txt = {
      SINGLE: 'Потеря генератора. Шины объединены, работаем от одного.',
      APU: 'Оба генератора потеряны. Питание только от ВСУ.',
      BACKUP: 'Питание только от резервного генератора. Включена лишь жизненно важная шина: управление, навигация, связь.',
      EMERG: 'Аварийное питание от аккумулятора! Только самое необходимое. Минут тридцать, не больше.',
      NORM: 'Оба генератора в сети. Электроснабжение в норме.',
    }[to];
    const lvl = to === 'NORM' ? 'info' : to === 'SINGLE' ? 'caution' : 'warning';
    if (to === 'NORM') { sys.clear('elecmode'); this.shed.clear(); }
    else sys.raise('elecmode', lvl, `ЭЛЕКТРО: ${MODE_NAMES[to]}`, to === 'EMERG' ? 'semi' : 'auto', { area: 'electrical' });
    sys.auto(txt, { level: lvl, area: 'electrical' });
    if (to === 'EMERG') {
      const G = sys.G;
      sys.escalate({ id: 'emerpower', title: 'Аварийное питание', area: 'electrical', text: 'Живём от аккумулятора. Разведкомплекс обесточен. Нужно домой или к ближайшему аэродрому, пока есть заряд.', options: [
        { label: 'Аварийная посадка на ближайшем аэродроме', kw: /посад|аэродр|ближ/, act: () => G.copilot.emergencyLanding() },
        { label: 'Домой по прямой', kw: /домой|баз/, act: () => G.copilot.prepareEgress(true) },
      ], timeout: 30, def: 0 });
    }
  }

  autoShed(units, deficit) {
    const cands = units.filter((u) => u.mode === 'on' && !this.shed.has(u.id) && u.prio > 1 && u.kw > 0).sort((a, b) => b.prio - a.prio || b.kw - a.kw);
    const names = [];
    let rem = deficit;
    for (const u of cands) {
      if (rem <= 0) break;
      this.shed.add(u.id); names.push(u.short); rem -= u.kw;
    }
    if (names.length) this.sys.auto(`Дефицит питания. Сбрасываю нагрузку: ${names.join(', ')}.`, { level: 'caution', area: 'electrical' });
  }
  restore(units, margin) {
    const back = [];
    for (const id of [...this.shed]) {
      const u = units.find((x) => x.id === id);
      if (u && u.kw < margin - 3) { this.shed.delete(id); margin -= u.kw; back.push(u.short); }
    }
    if (back.length) this.sys.auto(`Питания хватает, возвращаю: ${back.join(', ')}.`, { level: 'info', area: 'electrical' });
  }
}
