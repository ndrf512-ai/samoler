// Модель полёта «Сирина»: масса, инерция, плавные переходные процессы.
// Автопилот: курс/маршрут/вираж (боковой канал), удержание высоты (продольный),
// автомат тяги (скорость). Ручной режим и аварийный закон управления.
// Повреждения крыла, оперения, асимметрия тяги и отказ демпферов
// заметно меняют поведение машины.
import { DEG, clamp, approach, angDiff, norm360, bearing, dist, FT2KM, fromBearing, vnoise } from '../core/util.js';

export function soundSpeedKmS(altFt) {
  if (altFt >= 36089) return 0.2951;
  return 0.3403 * Math.sqrt(Math.max(0.5, 1 - 6.875e-6 * altFt));
}

const lp = (v, target, tau, dt) => v + (target - v) * (1 - Math.exp(-dt / Math.max(0.001, tau)));

// Высота глаз экипажа над полосой, когда самолёт стоит на шасси (футы)
export const GROUND_FT = 17;
// Скорости взлёта, м/с: подъём носа и отрыв
const VR = 78, VLOF = 85;

export class Aircraft {
  constructor(G, opt = {}) {
    this.G = G;
    this.x = opt.x ?? 100; this.y = opt.y ?? 100;
    this.altFt = opt.altFt ?? 31000;
    this.hdg = opt.hdg ?? 20;
    this.mach = 0.8;
    this.vsFpm = 0; this.vsCmdF = 0;
    this.bank = 0; this.bankCmdF = 0; this.p = 0; // крен, фильтр команды, угловая скорость крена
    this.pitch = 2.5;
    this.beta = 0; this.betaRate = 0; // скольжение (раскачка по рысканию)
    this.throttle = 0.8;
    this.manualThrottle = 0.8;
    this.ap = { mode: 'NAV', alt: this.altFt, hdg: this.hdg, mach: 0.8, at: true, orbit: null, evade: null, dash: false, altLocked: false };
    this.route = opt.route || [];
    this.wp = 0;
    this.manual = { roll: 0, pitch: 0 };
    this.stick = { x: 0, y: 0 };
    this.surf = { elevL: 0, elevR: 0, rudder: 0 };
    this.phase = 'cruise';
    this.gload = 1; this.gloadF = 1;
    this.turb = 0;
    this.track = this.hdg;
    this.gs = 0;
    this.distFlown = 0;
    this.history = [];
    this._histT = 0;
    this.tNoise = Math.random() * 100;
    this.alt0 = this.altFt;
  }

  get altKm() { return this.altFt * FT2KM; }
  get altM() { return this.altFt * 0.3048; }
  get tas() { return this.mach * soundSpeedKmS(this.altFt); }

  ceilingFt() {
    const thr = this.G.sys.thrustAvail();
    const sum = thr[0] + thr[1];
    if (sum < 0.05) return 0;
    const both = Math.min(...thr);
    const lim = this.G.sys.flightLimits();
    return clamp(42000 + 31000 * (sum / 2) * (0.7 + 0.3 * both) - this.G.sys.fuel.kg * 0.1 - lim.ceilingLoss, 12000, 73000);
  }

  maxMach() {
    const thr = this.G.sys.thrustAvail();
    const sum = (thr[0] + thr[1]) / 2;
    const dash = this.throttle > 1.02 && Math.min(...thr) > 0.6;
    const drag = this.G.sys.flightLimits().drag;
    if (dash) return clamp(1.2 + (this.altFt - 30000) / 40000 * 1.1, 1.1, 2.3) * sum * (1 - drag);
    return clamp(0.55 + 0.37 * sum - drag, 0.3, 0.92);
  }

  setRoute(points) { this.route = points; this.wp = 0; }
  currentWp() { return this.route[this.wp] || null; }
  directTo(x, y, name = 'ТОЧКА') {
    this.route.splice(this.wp, 0, { x, y, name });
    if (this.ap.mode !== 'MAN') this.ap.mode = 'NAV';
  }

  turnRadiusKm(bankDeg = 25) {
    const v = this.tas * 1000;
    return (v * v) / (9.81 * Math.tan(bankDeg * DEG)) / 1000;
  }

  // ---------- взлёт: тормоза, разбег, подъём носа, отрыв, уборка шасси, начальный набор ----------
  startTakeoff(rwyHdg) {
    this.phase = 'takeoff';
    this.to = { stage: 'hold', v: 0, t: 0, rwyHdg, called: {} };
    this.hdg = rwyHdg; this.track = rwyHdg; this.altFt = GROUND_FT; this.mach = 0; this.vsFpm = 0; this.vsCmdF = 0;
    this.bank = 0; this.p = 0; this.pitch = -0.4; this.gearDown = true;
    this.throttle = 0.32; this.manualThrottle = 0.32;
    this.ap.mode = 'TO'; this.ap.alt = 31000; this.ap.at = true; this.ap.hdg = rwyHdg;
  }
  releaseBrakes() {
    if (this.to?.stage !== 'hold') return false;
    this.to.stage = 'roll';
    this.G.bus.emit('toCall', { e: 'roll' });
    return true;
  }
  updateTakeoff(dt) {
    const G = this.G, sys = G.sys, T = this.to;
    T.t += dt;
    const call = (e) => { if (!T.called[e]) { T.called[e] = true; G.bus.emit('toCall', { e }); } };
    this.throttle = approach(this.throttle, T.stage === 'hold' ? 0.45 : 1.0, dt * (T.stage === 'hold' ? 0.1 : 0.3));
    const runN1 = sys.eng.filter((e) => e.run).map((e) => e.n1);
    const n1 = runN1.length ? runN1.reduce((a, b) => a + b, 0) / runN1.length : 0;
    const thrEff = clamp((n1 - 58) / 34, 0, 1.15) * (runN1.length / 2);
    if (T.stage !== 'hold') T.v = Math.max(0, T.v + (2.7 * thrEff - 0.00011 * T.v * T.v - (T.stage === 'air' ? 0.0 : 0.15)) * dt);
    if (T.v > 51) call('100');
    if (T.stage === 'roll' && T.v >= VR) { T.stage = 'rotate'; call('vr'); }
    if (T.stage === 'rotate') {
      this.pitch = approach(this.pitch, 9, dt * 2.6);
      if (T.v >= VLOF && this.pitch > 7) { T.stage = 'air'; call('liftoff'); }
    } else if (T.stage !== 'air') this.pitch = approach(this.pitch, -0.4, dt);
    if (T.stage === 'air') {
      this.vsFpm = approach(this.vsFpm, 2600, dt * 500);
      this.pitch = approach(this.pitch, 10, dt * 1.2);
      this.altFt += (this.vsFpm / 60) * dt;
      if (this.altFt > GROUND_FT + 350 && this.gearDown) { this.gearDown = false; call('gearup'); }
      if (this.altFt > 1600) {
        this.phase = 'cruise';
        this.ap.mode = this.currentWp() ? 'NAV' : 'HDG'; this.ap.hdg = this.hdg; this.ap.mach = 0.8; this.ap.alt = 31000;
        this.vsCmdF = this.vsFpm; this.mach = Math.max(0.3, T.v / 340);
        this.to = null;
        call('done');
        return;
      }
    }
    this.mach = T.v / 340;
    // лёгкое покачивание на стыках плит полосы и в воздухе у земли
    const bump = T.stage === 'air' ? 0 : Math.sin(this.distFlown * 2400) * 0.0006 * T.v;
    this.gload = 1 + bump + (T.stage === 'rotate' ? 0.12 : 0);
    this.gloadF = lp(this.gloadF, this.gload, 0.15, dt);
    this.turb = approach(this.turb, T.stage === 'air' ? 0.06 : clamp(T.v / 400, 0, 0.12), dt);
    this.stick.x = 0; this.stick.y = T.stage === 'rotate' ? 0.55 : T.stage === 'air' ? 0.25 : 0;
    this.surf.elevL = this.surf.elevR = this.stick.y * 0.5;
    const v = T.v / 1000;
    this.x += Math.sin(this.hdg * DEG) * v * dt; this.y += Math.cos(this.hdg * DEG) * v * dt;
    this.gs = v; this.track = this.hdg;
    this.distFlown += v * dt;
  }

  update(dt) {
    if (this.phase === 'landed' || this.phase === 'lost') return;
    if (this.phase === 'takeoff') { this.updateTakeoff(dt); return; }
    const G = this.G, sys = G.sys;
    const lim = sys.flightLimits();
    const ap = this.ap;
    if (!lim.apOk && ap.mode !== 'MAN' && ap.mode !== 'EVADE') {
      ap.mode = 'MAN';
      if (!this._apLost) G.bus.emit('apDisconnect', { why: lim.law === 'DIRECT' ? 'аварийный закон управления' : 'отказ автопилота' });
      this._apLost = true;
    } else if (lim.apOk && this._apLost) { this._apLost = false; G.bus.emit('apRestored', {}); }
    const man = ap.mode === 'MAN';
    // ---------- турбулентность: плавный шум, не дрожь ----------
    this.tNoise += dt;
    const st = G.weather.stormAt(this.x, this.y);
    const inCell = G.weather.storms.some((s) => dist(this.x, this.y, s.x, s.y) < s.r && this.altKm < s.top);
    const cat = G.weather.catLevel ? G.weather.catLevel(this.x, this.y, this.altFt) : 0;
    this.turb = approach(this.turb, Math.max(st * (inCell ? 1 : 0.35), cat) + 0.04, dt * 0.4);
    const tn = (k, s) => (vnoise(this.tNoise * k, s) - 0.5) * 2;
    const turbRoll = (tn(0.5, 3) * 0.7 + tn(1.7, 7) * 0.3) * this.turb * 6;
    const turbVs = (tn(0.4, 11) * 0.7 + tn(1.3, 13) * 0.3) * this.turb * 900;

    // ---------- боковой канал ----------
    let bankCmd = 0, maxP, pAcc, kp = 0.9;
    if (man) {
      bankCmd = this.manual.roll * lim.maxBank;
      maxP = 16 * lim.rollAuth; pAcc = 22;
      if (lim.law === 'DIRECT') { maxP = 8 * lim.rollAuth; pAcc = 10; }
    } else {
      let desHdg = this.hdg;
      let bankLim = Math.min(lim.maxBank, 25);
      if (ap.mode === 'HDG') desHdg = ap.hdg;
      else if (ap.mode === 'NAV') {
        const w = this.currentWp();
        if (w) {
          desHdg = bearing(this.x, this.y, w.x, w.y);
          const wv = G.weather.windVec();
          const cross = wv.x * Math.cos(desHdg * DEG) - wv.y * Math.sin(desHdg * DEG);
          desHdg -= Math.asin(clamp(cross / Math.max(0.05, this.tas), -0.3, 0.3)) / DEG;
          if (w.altFt && !ap.altLocked) ap.alt = w.altFt;
          // упреждение разворота: следующий участок начинаем заранее, по радиусу
          const nxt = this.route[this.wp + 1];
          const d = dist(this.x, this.y, w.x, w.y);
          let lead = Math.max(2.5, this.tas * 8);
          if (nxt) {
            const turn = Math.abs(angDiff(bearing(this.x, this.y, w.x, w.y), bearing(w.x, w.y, nxt.x, nxt.y)));
            lead = Math.max(lead, Math.min(10, this.turnRadiusKm(22) * Math.tan(Math.min(turn, 120) * DEG / 2)));
          }
          if (d < lead) { G.bus.emit('waypoint', { wp: w, idx: this.wp }); this.wp++; }
        } else {
          this.orbitAt(this.x, this.y, 20, 1);
          G.bus.emit('routeEnd', {});
        }
      } else if (ap.mode === 'ORBIT' && ap.orbit) {
        const o = ap.orbit;
        const d = dist(this.x, this.y, o.x, o.y);
        const b = bearing(o.x, o.y, this.x, this.y);
        const tangent = b + 90 * o.dir;
        const corr = clamp((d - o.r) / Math.max(5, o.r * 0.6), -1, 1) * 45 * o.dir;
        desHdg = norm360(tangent + corr);
        if (d > o.r * 2.2) desHdg = bearing(this.x, this.y, o.x, o.y);
        bankLim = Math.min(bankLim, clamp(Math.atan((this.tas * 1000) ** 2 / (9.81 * o.r * 1000)) / DEG + 4, 10, 30));
      } else if (ap.mode === 'EVADE' && ap.evade) {
        const e = ap.evade;
        e.t -= dt;
        desHdg = norm360(e.h0 + e.dir * 100);
        bankLim = lim.maxBank;
        if (e.t <= 0) { ap.mode = e.prev || 'NAV'; ap.evade = null; G.bus.emit('evadeEnd', {}); }
      }
      const dh = angDiff(this.hdg, desHdg);
      bankCmd = clamp(dh * 1.4, -bankLim, bankLim);
      const evade = ap.mode === 'EVADE';
      maxP = (evade ? 24 : 4.5) * lim.rollAuth;
      // выход из энергичного манёвра: ЭДСУ гасит угловую скорость решительнее
      pAcc = evade ? 40 : Math.abs(this.p) > maxP + 1 || Math.abs(this.bank) > bankLim + 8 ? 22 : 3.2;
      kp = evade ? 1.6 : 0.75;
      if (lim.law === 'ALTERNATE') { maxP *= 0.7; pAcc *= 0.7; }
    }
    // команда сглаживается (масса, инерция), затем ограничивается ускорение крена
    this.bankCmdF = lp(this.bankCmdF, bankCmd, man ? 0.25 : ap.mode === 'EVADE' ? 0.3 : 1.4, dt);
    const pDes = clamp((this.bankCmdF - this.bank) * kp, -maxP, maxP);
    this.p = approach(this.p, pDes, pAcc * dt);
    // возмущения: повреждённое крыло тянет в крен (ЭДСУ парирует в пределах запаса рулей)
    const trimCap = lim.law === 'DIRECT' ? 2 : 10 * lim.rollAuth;
    const bias = lim.rollBias;
    const residual = Math.sign(bias) * Math.max(0, Math.abs(bias) - trimCap);
    this.p += (residual * 0.6 + turbRoll) * dt;
    this.bank = clamp(this.bank + this.p * dt, -85, 85);
    // защита ЭДСУ: крен не больше того, что выдерживает планер по перегрузке
    if (lim.law !== 'DIRECT') {
      const prot = Math.acos(1 / Math.max(1.05, lim.maxG * 0.96)) / DEG;
      if (Math.abs(this.bank) > prot) { this.bank = Math.sign(this.bank) * prot; if (Math.sign(this.p) === Math.sign(this.bank)) this.p = 0; }
    }

    // ---------- рыскание: асимметрия тяги и раскачка ----------
    const thr = sys.thrustAvail();
    const asym = (thr[0] - thr[1]) * clamp(this.throttle, 0.3, 1);
    const rudderNeeded = asym * 1.2;
    const rudder = clamp(rudderNeeded, -lim.yawAuth * 1.3, lim.yawAuth * 1.3);
    const yawResidual = (asym * 1.2 - rudder) * 2.5; // град/с
    const damp = lim.sas ? 0.7 : 0.06;
    const w = 1.1 * lim.yawStab + 0.3;
    const force = turbRoll * 0.3 + (this.p - (this._pPrev || 0)) * 0.12 + yawResidual * 0.4;
    this._pPrev = this.p;
    const bAcc = -w * w * this.beta - 2 * damp * w * this.betaRate + force;
    this.betaRate += bAcc * dt;
    this.beta = clamp(this.beta + this.betaRate * dt, -8, 8);
    this.surf.rudder = clamp(rudder + (lim.sas ? -this.betaRate * 0.3 : 0), -1, 1);

    // ---------- курс ----------
    const v = Math.max(60, this.tas * 1000);
    const turnRate = (9.81 * Math.tan(this.bank * DEG)) / v / DEG;
    this.hdg = norm360(this.hdg + (turnRate + yawResidual * 0.25) * dt);

    // ---------- продольный канал ----------
    const ceil = this.ceilingFt();
    let vsCmd;
    if (man) vsCmd = this.manual.pitch * 6000 * lim.pitchAuth;
    else {
      let tgt = clamp(ap.mode === 'EVADE' && ap.evade ? ap.evade.alt : ap.alt, 1000, ceil);
      const e = tgt - this.altFt;
      const a = ap.mode === 'EVADE' ? 18 : 3.5; // ft/s² — профиль плавного захвата высоты
      const vsMax = ap.mode === 'EVADE' ? 12000 : 3500;
      vsCmd = Math.sign(e) * Math.min(vsMax, Math.sqrt(2 * a * Math.abs(e)) * 60);
    }
    if (this.altFt > ceil - 300) vsCmd = Math.min(vsCmd, -300 * clamp((this.altFt - ceil + 300) / 300, 0, 3));
    const climbPower = clamp((ceil - this.altFt) / 8000 + 0.2, 0.1, 1);
    vsCmd = clamp(vsCmd, -9000 * lim.pitchAuth, 6000 * climbPower * lim.pitchAuth);
    // ограничитель перегрузки ЭДСУ: темп изменения вертикальной скорости по запасу «g»
    // в ручном режиме перегрузку в крене создаёт пилот: не тянет ручку — самолёт не
    // «держит» вираж, а теряет высоту (крыло разгружено)
    const gLevel = 1 / Math.cos(this.bank * DEG);
    const load = man ? clamp(0.5 + this.manual.pitch * 1.2, 0.1, 1) : 1;
    const gTurn = 1 + (gLevel - 1) * load;
    if (man && load < 1) vsCmd -= (gLevel - 1) * (1 - load) * 2500;
    const gRoom = Math.max(0.15, (lim.law === 'DIRECT' ? 9 : lim.maxG) - gTurn) * 0.9;
    const vsRate = Math.min(man ? 1800 : ap.mode === 'EVADE' ? 3000 : 550, gRoom * 9.81 * 196.85);
    this.vsCmdF = approach(this.vsCmdF, vsCmd, vsRate * dt * lim.pitchAuth);
    const vsPrev = this.vsFpm;
    this.vsFpm = lp(this.vsFpm, this.vsCmdF + turbVs, 0.9, dt);
    // вертикальное ускорение вверх догружает крыло, отдача ручки от себя — разгружает
    this.gload = gTurn + (this.vsFpm - vsPrev) / Math.max(dt, 0.01) / 196.85 / 9.81;
    this.gloadF = lp(this.gloadF, this.gload, 0.4, dt);
    this.altFt += (this.vsFpm / 60) * dt;
    const aoa = 2.2 + clamp((0.85 - this.mach) * 6, -1, 4) + clamp((this.altFt - 50000) / 10000, 0, 2.5);
    const gamma = Math.atan2(this.vsFpm * 0.00508, v) / DEG;
    this.pitch = lp(this.pitch, gamma + aoa, 0.8, dt);

    // ---------- скорость и тяга ----------
    const mm = this.maxMach();
    if (ap.at && lim.atOk && !man) {
      const tgtMach = ap.dash ? mm : Math.min(ap.mach, mm);
      const want = ap.dash ? 1.25 : clamp(tgtMach / 0.95 + (tgtMach - this.mach) * 3 + this.vsFpm / 30000, 0.3, 1.0);
      this.throttle = approach(this.throttle, want, dt * (ap.dash ? 0.25 : 0.07));
    } else {
      this.throttle = approach(this.throttle, this.manualThrottle, dt * 0.35);
    }
    // тяга следует за оборотами (двигатели раскручиваются не мгновенно)
    const runN1 = sys.eng.filter((e) => e.run).map((e) => e.n1);
    const n1 = runN1.length ? runN1.reduce((a, b) => a + b, 0) / runN1.length : 0;
    const thrEff = clamp((n1 - 58) / 34, 0, 1.2);
    const machEq = this.throttle > 1.02 ? mm : Math.min(mm, clamp(thrEff, 0.3, 1) * 0.95);
    const climbCost = this.vsFpm / 60000;
    this.mach = Math.max(0.3, this.mach + ((machEq - this.mach) / (this.mach > 1 ? 45 : 28) - climbCost * 0.02) * dt);
    // планирование: без тяги высоту приходится менять на скорость
    const thrustRatio = (thr[0] + thr[1]) / 2 * clamp(this.throttle, 0.3, 1.3);
    if (thrustRatio < 0.3 && this.phase === 'cruise') {
      const vGlide = -(v / 16) * 196.85 * (1 - thrustRatio / 0.3); // аэродинамическое качество ~16
      this.vsFpm = Math.min(this.vsFpm, vGlide);
      this.vsCmdF = Math.min(this.vsCmdF, vGlide);
      this.mach = Math.max(this.mach, 0.58);
    }
    if (this.mach < 0.45 && this.altFt > 40000) this.vsCmdF = Math.min(this.vsCmdF, -1500);

    // ---------- органы управления (для анимации кабины) ----------
    this.stick.x = clamp(this.p / 18 + (this.bankCmdF - this.bank) / 60, -1, 1);
    this.stick.y = clamp((this.vsCmdF - this.vsFpm) / 3000 + this.vsCmdF / 12000, -1, 1);
    if (man) { this.stick.x = this.manual.roll; this.stick.y = this.manual.pitch; }
    this.surf.elevL = clamp(-this.stick.x * 0.8 + this.stick.y * 0.5, -1, 1);
    this.surf.elevR = clamp(this.stick.x * 0.8 + this.stick.y * 0.5, -1, 1);

    // ---------- перемещение ----------
    const wv = G.weather.windVec();
    const wk = clamp(this.altFt / 30000, 0.3, 1);
    const vx = Math.sin(this.hdg * DEG) * this.tas + wv.x * wk;
    const vy = Math.cos(this.hdg * DEG) * this.tas + wv.y * wk;
    this.x += vx * dt; this.y += vy * dt;
    this.gs = Math.hypot(vx, vy);
    this.track = norm360(Math.atan2(vx, vy) / DEG);
    this.distFlown += this.gs * dt;
    this._histT += dt;
    if (this._histT > 20) {
      this._histT = 0;
      this.history.push({ x: this.x, y: this.y, alt: this.altFt, t: G.t });
      if (this.history.length > 2000) this.history.shift();
    }
  }

  evade(dir, seconds, altDeltaFt = 0) {
    const prev = this.ap.mode === 'EVADE' ? this.ap.evade?.prev : this.ap.mode;
    this.ap.mode = 'EVADE';
    this.ap.evade = { dir, t: seconds, alt: this.altFt + altDeltaFt, prev, h0: this.hdg };
  }

  // временный отворот с последующим возвратом к прежнему режиму
  tempHeading(hdg, sec, onBack) {
    const ap = this.ap;
    if (ap.mode === 'MAN' || !this.G.sys.flightLimits().apOk) {
      // автопилота нет — курс держит тот, кто пилотирует вручную
      ap.hdgOverride = { hdg, until: this.G.t + sec };
      this.G.timers.push({ t: this.G.t + sec, fn: () => onBack?.() });
      return;
    }
    const prev = ap.mode === 'HDG' && ap.tempPrev ? ap.tempPrev : { mode: ap.mode, orbit: ap.orbit };
    ap.tempPrev = prev;
    ap.mode = 'HDG'; ap.hdg = hdg;
    const token = (ap.tempTok = (ap.tempTok || 0) + 1);
    this.G.timers.push({ t: this.G.t + sec, fn: () => {
      if (ap.mode !== 'HDG' || ap.tempTok !== token) return;
      ap.mode = prev.mode === 'EVADE' || prev.mode === 'MAN' ? 'NAV' : prev.mode; ap.orbit = prev.orbit; ap.tempPrev = null;
      onBack?.();
    } });
  }

  orbitAt(x, y, r = 18, dir = 1) {
    this.ap.mode = 'ORBIT';
    this.ap.orbit = { x, y, r, dir };
  }

  ahead(km) { return fromBearing(this.x, this.y, this.hdg, km); }
  etaTo(x, y) { return dist(this.x, this.y, x, y) / Math.max(0.05, this.gs || this.tas); }
  remainingRouteKm() {
    let d = 0, px = this.x, py = this.y;
    for (let i = this.wp; i < this.route.length; i++) {
      d += dist(px, py, this.route[i].x, this.route[i].y);
      px = this.route[i].x; py = this.route[i].y;
    }
    return d;
  }
}
