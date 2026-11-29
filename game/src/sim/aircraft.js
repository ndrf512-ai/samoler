// Модель полёта «Сирина» и автопилот.
import { DEG, clamp, approach, angDiff, norm360, bearing, dist, FT2KM, fromBearing } from '../core/util.js';

export function soundSpeedKmS(altFt) {
  if (altFt >= 36089) return 0.2951;
  return 0.3403 * Math.sqrt(Math.max(0.5, 1 - 6.875e-6 * altFt));
}

export class Aircraft {
  constructor(G, opt = {}) {
    this.G = G;
    this.x = opt.x ?? 100; this.y = opt.y ?? 100;
    this.altFt = opt.altFt ?? 31000;
    this.hdg = opt.hdg ?? 20;
    this.mach = 0.8;
    this.vsFpm = 0;
    this.bank = 0; this.pitch = 2;
    this.throttle = 0.8; // 1.0 — максимал, >1 — форсаж
    this.ap = { mode: 'NAV', alt: this.altFt, hdg: this.hdg, mach: 0.8, orbit: null, evade: null };
    this.route = opt.route || [];
    this.wp = 0;
    this.manual = { roll: 0, pitch: 0 };
    this.phase = 'cruise'; // cruise | approach | landed | lost
    this.gload = 1;
    this.turb = 0;
    this.track = this.hdg;
    this.gs = 0;
    this.distFlown = 0;
    this.history = []; // точки пути (для обучения противника и карты)
    this._histT = 0;
  }

  get altKm() { return this.altFt * FT2KM; }
  get altM() { return this.altFt * 0.3048; }
  get tas() { return this.mach * soundSpeedKmS(this.altFt); } // км/с

  ceilingFt() {
    const thr = this.G.sys.thrustAvail();
    const both = Math.min(...thr);
    const sum = thr[0] + thr[1];
    if (sum < 0.05) return 0;
    const fuelKg = this.G.sys.fuel.kg;
    return clamp(42000 + 31000 * (sum / 2) * (0.7 + 0.3 * both) - fuelKg * 0.1, 15000, 73000);
  }

  maxMach() {
    const thr = this.G.sys.thrustAvail();
    const sum = (thr[0] + thr[1]) / 2;
    const dash = this.throttle > 1.02 && Math.min(...thr) > 0.6;
    if (dash) return clamp(1.2 + (this.altFt - 30000) / 40000 * 1.1, 1.1, 2.3) * sum;
    return clamp(0.55 + 0.37 * sum, 0.3, 0.92);
  }

  setRoute(points) {
    this.route = points;
    this.wp = 0;
  }
  currentWp() { return this.route[this.wp] || null; }
  directTo(x, y, name = 'ТОЧКА') {
    this.route.splice(this.wp, 0, { x, y, name });
    this.ap.mode = 'NAV';
  }

  update(dt) {
    if (this.phase === 'landed' || this.phase === 'lost') return;
    const G = this.G, sys = G.sys;
    const lim = sys.flightLimits(); // {maxBank, maxG, ctrl}
    const ap = this.ap;
    let tgtBank = 0, tgtAlt = ap.alt, tgtMach = ap.mach;

    // ---- автопилот / ручное ----
    if (ap.mode === 'MAN' || !sys.ok('ap')) {
      tgtBank = this.manual.roll * lim.maxBank;
      tgtAlt = this.altFt + this.manual.pitch * 8000;
      if (ap.mode !== 'MAN' && !sys.ok('ap')) ap.mode = 'MAN';
      tgtMach = clamp(this.throttle * 0.95, 0.4, 2.4);
    } else {
      let desHdg = this.hdg;
      if (ap.mode === 'HDG') desHdg = ap.hdg;
      else if (ap.mode === 'NAV') {
        const w = this.currentWp();
        if (w) {
          desHdg = bearing(this.x, this.y, w.x, w.y);
          // поправка на снос ветром
          const wv = G.weather.windVec();
          const cross = (wv.x * Math.cos(desHdg * DEG) - wv.y * Math.sin(desHdg * DEG));
          desHdg -= Math.asin(clamp(cross / Math.max(0.05, this.tas), -0.3, 0.3)) / DEG;
          if (w.altFt && !ap.altLocked) tgtAlt = w.altFt;
          if (dist(this.x, this.y, w.x, w.y) < Math.max(2.5, this.tas * 12)) {
            G.bus.emit('waypoint', { wp: w, idx: this.wp });
            this.wp++;
          }
        } else {
          // маршрут закончился — встаём в вираж, а не уходим в никуда
          this.orbitAt(this.x, this.y, 20, 1);
          G.bus.emit('routeEnd', {});
        }
      } else if (ap.mode === 'ORBIT' && ap.orbit) {
        const o = ap.orbit;
        const d = dist(this.x, this.y, o.x, o.y);
        const b = bearing(o.x, o.y, this.x, this.y);
        const tangent = b + 90 * o.dir;
        const corr = clamp((d - o.r) / o.r, -1, 1) * 60 * o.dir;
        desHdg = norm360(tangent + corr);
        if (d > o.r * 2.2) desHdg = bearing(this.x, this.y, o.x, o.y);
      } else if (ap.mode === 'EVADE' && ap.evade) {
        const e = ap.evade;
        e.t -= dt;
        desHdg = norm360(this.hdg + e.dir * 90);
        tgtAlt = e.alt ?? this.altFt;
        if (e.t <= 0) {
          ap.mode = e.prev || 'NAV';
          ap.evade = null;
          G.bus.emit('evadeEnd', {});
        }
      }
      const dh = angDiff(this.hdg, desHdg);
      const bankLim = ap.mode === 'EVADE' ? lim.maxBank : Math.min(lim.maxBank, 30);
      tgtBank = clamp(dh * 1.6, -bankLim, bankLim);
      // тяга автомата
      if (ap.dash) tgtMach = this.maxMach();
      this.throttle = approach(this.throttle, ap.dash ? 1.25 : clamp(tgtMach / 0.95 + 0.05, 0.3, 1.0), dt * 0.3);
    }

    // крен
    const rollRate = (ap.mode === 'EVADE' ? 45 : 12) * lim.ctrl;
    this.bank = approach(this.bank, tgtBank, rollRate * dt);
    // поворот
    const v = this.tas * 1000; // м/с
    const turnRate = (9.81 * Math.tan(this.bank * DEG)) / Math.max(60, v) / DEG; // град/с
    this.hdg = norm360(this.hdg + turnRate * dt);
    this.gload = 1 / Math.cos(this.bank * DEG);

    // высота
    const ceil = this.ceilingFt();
    tgtAlt = clamp(tgtAlt, 1000, ceil);
    const dAlt = tgtAlt - this.altFt;
    const maxVs = (ap.mode === 'EVADE' ? 12000 : 5000) * clamp((ceil - this.altFt) / 6000 + 0.25, 0.15, 1) * lim.ctrl;
    const desVs = clamp(dAlt * 1.2, -9000 * lim.ctrl, maxVs);
    this.vsFpm = approach(this.vsFpm, desVs, 3000 * dt);
    if (this.altFt > ceil && this.vsFpm > -500) this.vsFpm = -500;
    this.altFt += (this.vsFpm / 60) * dt;
    this.pitch = clamp(this.vsFpm / 1500, -10, 15) + 2;

    // скорость
    const mm = this.maxMach();
    const machTarget = Math.min(mm, ap.mode === 'MAN' ? mm * clamp(this.throttle, 0.3, 1.3) / 1.0 : (ap.dash ? mm : tgtMach));
    this.mach = approach(this.mach, machTarget, dt * (this.mach > 1 ? 0.012 : 0.02));
    if (this.mach < 0.45 && this.altFt > 40000) this.vsFpm = Math.min(this.vsFpm, -1500);

    // турбулентность (грозы)
    const st = G.weather.stormAt(this.x, this.y);
    const inCloudTop = G.weather.storms.some((s) => dist(this.x, this.y, s.x, s.y) < s.r && this.altKm < s.top);
    this.turb = approach(this.turb, st * (inCloudTop ? 1 : 0.35), dt * 0.5);

    // перемещение
    const wv = G.weather.windVec();
    const vx = Math.sin(this.hdg * DEG) * this.tas + wv.x * clamp(this.altFt / 30000, 0.3, 1);
    const vy = Math.cos(this.hdg * DEG) * this.tas + wv.y * clamp(this.altFt / 30000, 0.3, 1);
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
    this.ap.evade = { dir, t: seconds, alt: this.altFt + altDeltaFt, prev };
  }

  // временный отворот с последующим возвратом к прежнему режиму
  tempHeading(hdg, sec, onBack) {
    const ap = this.ap;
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

  // Точка на N км впереди по курсу
  ahead(km) { return fromBearing(this.x, this.y, this.hdg, km); }

  // Время до точки, с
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
