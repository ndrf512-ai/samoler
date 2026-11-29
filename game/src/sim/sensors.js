// Сенсоры: РТР (ESM) + анализ сигналов (ELINT), радиоперехват (COMINT),
// РСА, оптика/ЛОРОП, тепловизор, ИК-обзор, СПО (RWR).
// Сенсоры видят только то, что физически можно увидеть. Истина хранится
// в G.objects и G.enemy.air, игрок получает лишь наблюдения.
import { clamp, dist, bearing, rnd, radioHorizon, angDiff, uid, triangulate, DEG } from '../core/util.js';
import { height, lineOfSight } from '../world/world.js';
import { KINDS, emitterTypeName } from './catalog.js';

let trackNo = 1;

export class Sensors {
  constructor(G) {
    this.G = G;
    this.tracks = []; // треки излучателей ESM
    this.byEm = new Map();
    this.comintLog = [];
    this.rwr = [];
    this.irs = [];
    this.tasks = []; // задачи съёмки: {type:'sar'|'eo'|'lorop'|'flir', x,y, r, t, dur, target}
    this.sarActive = false;
    this.watch = null; // объект/контакт под постоянным наблюдением
    this.focus = null; // трек в фокусе анализатора
    this._t = 0;
    this.images = []; // последние снимки для экрана
    this.lastSarMsg = 0;
  }

  // -------- главный цикл --------
  update(dt) {
    const G = this.G;
    this._t += dt;
    this.updateESM(dt);
    this.updateCOMINT(dt);
    this.updateRWR(dt);
    this.updateIRS(dt);
    this.updateTasks(dt);
    this.updateWatch(dt);
    G.sys.bayOpen = this.tasks.some((t) => t.type === 'eo' || t.type === 'lorop') ? 1 : Math.max(0, G.sys.bayOpen - dt * 0.2);
    this.sarActive = this.tasks.some((t) => t.type === 'sar' && t.started);
  }

  ownPos() {
    const ac = this.G.ac, e = this.G.sys.navErr;
    return { x: ac.x + e.x, y: ac.y + e.y };
  }

  // Все излучатели мира: наземные и воздушные
  *allEmitters() {
    for (const o of this.G.objects) {
      if (o.dead) continue;
      for (const em of o.emit) yield { o, em, air: false, x: o.x, y: o.y, hM: height(o.x, o.y) + 25 };
    }
    for (const a of this.G.enemy.air) {
      if (a.dead || !a.em) continue;
      yield { o: a, em: a.em, air: true, x: a.x, y: a.y, hM: a.altFt * 0.3048 };
    }
  }

  canHear(src, rangeKm) {
    const ac = this.G.ac;
    const d = dist(ac.x, ac.y, src.x, src.y);
    if (d > rangeKm) return false;
    if (d > radioHorizon(ac.altM, src.hM)) return false;
    if (!src.air && ac.altFt < 20000 && !lineOfSight(src.x, src.y, src.hM, ac.x, ac.y, ac.altM, 10)) return false;
    return d;
  }

  updateESM(dt) {
    const G = this.G, sys = G.sys, ac = G.ac;
    const eff = sys.eff('esm');
    if (eff <= 0) return;
    // своя РЭП глушит собственную РТР; болтанка размывает пеленг
    const jamSelf = sys.defense ? sys.defense.esmPenalty() : 1;
    const sens = (G.career.up.esm ? 1.3 : 1) * eff * jamSelf;
    const sigma = (G.career.up.esm ? 0.5 : 0.8) / Math.max(0.3, eff) * (1 + ac.turb * 1.4) / Math.sqrt(jamSelf);
    const own = this.ownPos();
    for (const src of this.allEmitters()) {
      const { em } = src;
      if (!em.on) continue;
      if (em.type === 'comms' || em.type === 'beacon') continue; // это область COMINT
      const range = 430 * Math.sqrt(em.pwr) * sens * (em.lpi ? 0.45 : 1);
      const d = this.canHear(src, range);
      if (d === false) continue;
      // вероятность перехвата за dt
      const p = em.scan > 0 ? clamp(dt / (em.scan * 0.55), 0, 1) : clamp(dt * 1.5, 0, 1);
      if (rnd() > p) continue;
      let tr = this.byEm.get(em);
      if (!tr) {
        tr = {
          id: `E-${String(trackNo++).padStart(2, '0')}`, em, obj: src.o, air: src.air,
          band: em.band, f: em.f * (1 + (rnd() - 0.5) * 0.04), prf: 0, scanM: 0, type: null,
          progress: 0, lines: [], first: G.t, lastHeard: G.t, heard: 0, onTransitions: 0, wasOn: true,
          fix: null, contact: null, decoySusp: 0, classText: `${em.band}-диапазон`, activity: [],
        };
        this.tracks.push(tr);
        this.byEm.set(em, tr);
        tr.brg = bearing(ac.x, ac.y, src.x, src.y);
        tr.d = d;
        G.bus.emit('esmNew', tr);
      }
      tr.heard++;
      tr.lastHeard = G.t;
      tr.brgTrue = bearing(ac.x, ac.y, src.x, src.y);
      // случайная ошибка + систематическая ошибка пеленгатора для этого излучателя
      if (tr.bias == null) tr.bias = G.r.gauss() * 0.3;
      const meas = tr.brgTrue + tr.bias + G.r.gauss() * sigma;
      tr.brg = meas;
      tr.d = d;
      // линия пеленга не чаще раза в 4 с и при смещении
      const last = tr.lines[tr.lines.length - 1];
      if (!src.air && (!last || (G.t - last.t > 4 && dist(last.x, last.y, own.x, own.y) > 1.2))) {
        tr.lines.push({ x: own.x, y: own.y, brg: meas, t: G.t });
        // совместная пеленгация: второй секретный самолёт даёт свою линию
        const mate = G.crew?.coopDF && G.allies.flights.find((f) => f.role === 'stealth' && !f.lost && f.dir.type === 'baseline');
        if (mate && dist(mate.x, mate.y, src.x, src.y) < range) {
          tr.lines.push({ x: mate.x, y: mate.y, brg: bearing(mate.x, mate.y, src.x, src.y) + G.r.gauss() * sigma, t: G.t, coop: true });
        }
        if (tr.lines.length > 40) tr.lines.splice(1, 1);
        const fx = triangulate(tr.lines, Math.hypot(sigma, 0.3));
        if (fx && fx.ok) {
          // заявленная погрешность не может быть меньше фактической (без «ложной точности»)
          const trueE = dist(fx.x, fx.y, src.x, src.y);
          fx.errMaj = Math.max(fx.errMaj, trueE * (1.15 + rnd() * 0.35));
          tr.fix = fx;
          G.intel.fromEsm(tr);
        }
      }
      if (src.air) tr.lines = [{ x: own.x, y: own.y, brg: meas, t: G.t }];
    }
    // анализ сигналов
    const elint = sys.eff('elint') * (sys.ok('mc') ? 1 : 0.35) * (sys.ok('aia') ? 1.5 : 1) * (G.career.up.aia ? 1.3 : 1) * (sys.defense?.ecmOn ? 0.6 : 1);
    for (const tr of this.tracks) {
      const active = G.t - tr.lastHeard < 12;
      if (tr.wasOn !== active) { tr.onTransitions++; tr.wasOn = active; tr.activity.push({ t: G.t, on: active }); }
      tr.active = active;
      if (!active || elint <= 0) continue;
      const focus = this.focus === tr ? 2.6 : 1;
      const before = tr.progress;
      tr.progress = clamp(tr.progress + dt * 0.0035 * elint * focus * (tr.air ? 1.6 : 1), 0, 1);
      this.revealParams(tr, before);
    }
  }

  revealParams(tr, before) {
    const G = this.G, em = tr.em;
    const cross = (x) => before < x && tr.progress >= x;
    if (cross(0.25)) {
      tr.prf = em.prf ? Math.round(em.prf * (1 + (rnd() - 0.5) * 0.03)) : 0;
      tr.classText = `${em.band}, ${tr.f.toFixed(2)} ГГц${tr.prf ? `, ЧПИ ${tr.prf} Гц` : ''}`;
    }
    if (cross(0.5)) {
      tr.scanM = em.scan;
      tr.type = em.type;
      tr.classText = `${emitterTypeName(em.type)}, ${em.band}${em.scan ? `, обзор ${em.scan.toFixed(1)} с` : ''}`;
      G.bus.emit('esmClass', tr);
    }
    if (cross(0.8)) {
      const k = tr.air ? null : KINDS[tr.obj.kind];
      tr.classText = tr.air ? tr.obj.def.esmClass : k.esmClass;
      tr.classified = true;
      if (em.fake) tr.decoySusp = 0.6;
      if (!tr.air) G.intel.addEvidence(tr.obj, 'elint', tr.classText, { kindHint: em.fake ? 'sam_lr' : tr.obj.kind, decoy: em.fake ? 0.35 : -0.1, approx: { brg: tr.brg, own: this.ownPos() } });
      G.bus.emit('esmIdent', tr);
    }
    if (cross(0.99) && em.fake) {
      tr.decoySusp = 0.9;
      G.intel.addEvidence(tr.obj, 'elint', 'Параметры сигнала идеально стабильны — нет дрейфа частоты и модуляции, характерной для реальной РЛС', { decoy: 0.6, approx: { brg: tr.brg, own: this.ownPos() } });
      G.bus.emit('esmDecoy', tr);
    }
  }

  // -------- радиоперехват --------
  updateCOMINT(dt) {
    const G = this.G;
    const eff = G.sys.eff('comint');
    if (eff <= 0) return;
    for (const src of this.allEmitters()) {
      const { em, o } = src;
      if (!em.on || (em.type !== 'comms' && em.type !== 'beacon' && em.type !== 'datalink')) continue;
      const d = this.canHear(src, 320 * Math.sqrt(em.pwr) * eff);
      if (d === false) continue;
      const rate = em.duty * 0.03 * (o.chatter || 1);
      if (rnd() > dt * rate) continue;
      const msg = G.enemy.comintMessage(o, em, d);
      if (!msg) continue;
      const brg = bearing(G.ac.x, G.ac.y, src.x, src.y) + G.r.gauss() * 4;
      const entry = { t: G.t, clock: G.weather.clock, text: msg.text, brg, src: o, kind: msg.kind, enc: msg.enc };
      this.comintLog.push(entry);
      if (this.comintLog.length > 80) this.comintLog.shift();
      if (!src.air) {
        G.intel.addEvidence(o, 'comint', msg.text, { kindHint: msg.hint || o.kind, w: msg.enc ? 0.6 : 0.4, approx: { brg, own: this.ownPos() } });
        if (msg.activity) G.intel.logActivity(o, msg.activity, 'comint');
      }
      G.bus.emit('comint', entry);
    }
  }

  // -------- СПО --------
  updateRWR(dt) {
    const G = this.G, ac = G.ac;
    this.rwr = [];
    if (!G.sys.ok('rwr')) return;
    for (const src of this.allEmitters()) {
      const { em, o } = src;
      if (!em.on || !em.det) continue;
      if (em.type === 'comms' || em.type === 'beacon' || em.type === 'jammer') continue;
      const d = dist(ac.x, ac.y, src.x, src.y);
      if (d > em.det * 1.6 || d > radioHorizon(ac.altM, src.hM)) continue;
      const lock = !!em.lockOn;
      this.rwr.push({ brg: bearing(ac.x, ac.y, src.x, src.y), type: em.type, band: em.band, lock, air: src.air, d, sym: src.air ? (o.def.short || 'AI') : (KINDS[o.kind]?.short || '?') });
    }
  }

  // -------- ИК-обзор (воздушные цели) --------
  updateIRS(dt) {
    const G = this.G, ac = G.ac;
    this.irs = [];
    const eff = G.sys.eff('irs');
    if (eff <= 0) return;
    for (const a of G.enemy.air) {
      if (a.dead) continue;
      const d = dist(ac.x, ac.y, a.x, a.y);
      const r = 75 * eff * (a.ab ? 1.8 : 1);
      if (d < r) this.irs.push({ a, brg: bearing(ac.x, ac.y, a.x, a.y), d, alt: a.altFt });
    }
  }

  // -------- активная/оптическая съёмка --------
  canTask(type) {
    const G = this.G, sys = G.sys;
    const map = { sar: 'radar', eo: 'eo', lorop: 'lorop', flir: 'flir' };
    const id = map[type];
    if (!sys.avail(id)) return { ok: false, why: `${sys.by[id].name} неисправна` };
    if (type === 'sar' && sys.emcon >= 2) return { ok: false, why: 'режим радиомолчания запрещает РСА' };
    return { ok: true };
  }

  rangeOf(type) {
    const alt = this.G.ac.altKm;
    const low = this.G.sys.by.radar.lowPower ? 0.72 : 1;
    return { sar: 150 * low, eo: 18 + alt * 1.0, lorop: 42 + alt * 2.6, flir: 28 + alt * 1.3 }[type];
  }

  startTask(type, x, y, target = null, by = 'player') {
    const G = this.G;
    const c = this.canTask(type);
    if (!c.ok) return c;
    const d = dist(G.ac.x, G.ac.y, x, y);
    const rng = this.rangeOf(type);
    if (d > rng) return { ok: false, why: `цель вне дальности: ${Math.round(d)} км, нужно ближе ${Math.floor(rng)} км` };
    this.tasks = this.tasks.filter((t) => t.type !== type);
    const id = { sar: 'radar', eo: 'eo', lorop: 'lorop', flir: 'flir' }[type];
    G.sys.setMode(id, 'on');
    const dur = { sar: 26, eo: 7, lorop: 9, flir: 8 }[type] * (G.sys.ok('mc') ? 1 : 1.6);
    const task = { id: uid('task'), type, x, y, r: type === 'sar' ? 7 : type === 'lorop' ? 2.6 : 3.2, t: 0, dur, target, by, started: true };
    this.tasks.push(task);
    G.bus.emit('taskStart', task);
    return { ok: true, task };
  }

  stopSar(why) {
    const had = this.tasks.some((t) => t.type === 'sar');
    this.tasks = this.tasks.filter((t) => t.type !== 'sar');
    if (had && why) this.G.crewSay(`РСА остановлена: ${why}.`, 1, 'recon');
  }

  updateTasks(dt) {
    const G = this.G;
    for (const t of this.tasks) {
      t.t += dt;
      // если цель ушла из дальности — прерываем
      const d = dist(G.ac.x, G.ac.y, t.x, t.y);
      if (d > this.rangeOf(t.type) * 1.08) { t.failed = 'цель вышла из зоны'; t.done = true; continue; }
      if (t.type === 'sar' && G.sys.emcon >= 2) { t.failed = 'радиомолчание'; t.done = true; continue; }
      t.turbAcc = (t.turbAcc || 0) + G.ac.turb * dt;
      if (t.t >= t.dur) { this.completeTask(t); t.done = true; }
    }
    const fin = this.tasks.filter((t) => t.done);
    this.tasks = this.tasks.filter((t) => !t.done);
    for (const t of fin) {
      if (t.failed) G.bus.emit('taskFail', t);
      const id = { sar: 'radar', eo: 'eo', lorop: 'lorop', flir: 'flir' }[t.type];
      if (t.type === 'sar' || t.type === 'lorop') G.sys.setMode(id, 'stby');
    }
  }

  completeTask(t) {
    const G = this.G, ac = G.ac, sys = G.sys;
    const found = [];
    let q = 1;
    if (t.type === 'eo' || t.type === 'lorop') q = G.weather.opticalQuality(ac.x, ac.y, ac.altFt, t.x, t.y);
    if (t.type === 'flir') q = G.weather.irQuality(ac.x, ac.y, ac.altFt, t.x, t.y);
    const eff = sys.eff({ sar: 'radar', eo: 'eo', lorop: 'lorop', flir: 'flir' }[t.type]) || 0.5;
    // болтанка смазывает кадр (у РСА — компенсация движения справляется лучше)
    t.blur = clamp((t.turbAcc || 0) / Math.max(1, t.t), 0, 1);
    q *= 1 - t.blur * (t.type === 'sar' ? 0.25 : 0.65);
    const d = dist(ac.x, ac.y, t.x, t.y);
    const rangeF = clamp(1.25 - d / this.rangeOf(t.type), 0.3, 1);
    for (const o of G.objects) {
      if (o.dead) continue;
      if (dist(o.x, o.y, t.x, t.y) > t.r) continue;
      const k = KINDS[o.kind];
      let p, text;
      if (t.type === 'sar') {
        p = k.sar * eff * (o.camo ? 0.7 : 1);
        text = o.moving ? `${k.sarClass} — движется` : k.sarClass;
      } else if (t.type === 'flir') {
        const heat = k.ir * (0.4 + 0.6 * (o.activity ?? 0.6));
        p = Math.max(heat, 0.25) * q * eff * rangeF * 1.3;
        text = heat < 0.12 ? 'тепловая сигнатура отсутствует — объект холодный' : heat > 0.6 ? 'сильное тепловое излучение — работающая техника' : 'умеренная тепловая сигнатура';
      } else {
        p = k.eo * q * eff * rangeF * (o.camo ? 0.55 : 1) * (t.type === 'lorop' ? 1.1 : 1);
        text = k.eoClass;
      }
      if (rnd() < clamp(p, 0, 0.98)) {
        found.push({ o, text });
        let decoy = 0;
        if (t.type === 'flir' && k.decoy) decoy = 0.75;
        else if (t.type === 'flir' && !k.decoy && k.ir > 0.3) decoy = -0.5;
        if (t.type === 'sar' && o.kind === 'decoy_visual') decoy = 0.4;
        if (t.type === 'eo' && k.decoy && q > 0.75 && d < 30 && rnd() < 0.35) { decoy = 0.5; text = 'при увеличении видны складки — вероятно надувной макет'; }
        G.intel.addEvidence(o, t.type, text, { kindHint: this.hintFor(o, t.type), exact: true, decoy, w: t.type === 'sar' ? 0.5 : 0.65 });
        if (o.timeline) G.intel.logActivity(o, null, t.type);
      }
    }
    const img = { type: t.type, x: t.x, y: t.y, r: t.r, t: G.t, q, found: found.map((f) => ({ x: f.o.x, y: f.o.y, kind: f.o.kind, text: f.text, id: f.o.id })) };
    this.images.unshift(img);
    if (this.images.length > 12) this.images.pop();
    G.bus.emit('taskDone', { task: t, found, q, img });
  }

  // что подсказывает данный сенсор о типе объекта (с учётом ложных целей)
  hintFor(o, type) {
    if (o.kind === 'decoy_visual' && (type === 'eo' || type === 'lorop')) return rnd() < 0.5 ? 'sam_lr' : 'sam_mr';
    if (o.kind === 'secret_complex' && (type === 'eo' || type === 'lorop')) return rnd() < 0.5 ? 'factory' : 'secret_complex';
    if (o.kind === 'secret_complex' && type === 'sar') return rnd() < 0.5 ? 'mine' : 'secret_complex';
    if (o.kind === 'decoy_emitter' && type === 'sar') return 'decoy_emitter';
    return o.kind;
  }

  // Постоянное наблюдение за объектом лучшим доступным пассивным сенсором
  setWatch(contact) {
    this.watch = contact;
  }
  updateWatch(dt) {
    const G = this.G;
    const c = this.watch;
    if (!c) return;
    if (c.dropped) { this.watch = null; return; }
    c.watchTime = (c.watchTime || 0) + dt;
    if (this.tasks.length) return;
    this._watchCd = (this._watchCd || 0) - dt;
    if (this._watchCd > 0) return;
    this._watchCd = 14;
    const ac = G.ac;
    const d = dist(ac.x, ac.y, c.x, c.y);
    const q = G.weather.opticalQuality(ac.x, ac.y, ac.altFt, c.x, c.y);
    if (q > 0.45 && d < this.rangeOf('lorop') && G.sys.avail('lorop')) this.startTask('lorop', c.x, c.y, c, 'watch');
    else if (d < this.rangeOf('flir') && G.sys.avail('flir')) this.startTask('flir', c.x, c.y, c, 'watch');
  }

  activeTracks() { return this.tracks.filter((t) => t.active); }

  // Самый «интересный» сигнал — для докладов разведчика
  mostInteresting() {
    let best = null, bs = -1;
    for (const t of this.tracks) {
      if (!t.active) continue;
      const a = this.G.mission.aoi;
      const c = this.G.intel.get(t.obj);
      const inAoi = t.fix && dist(t.fix.x, t.fix.y, a.x, a.y) < a.r * 1.4;
      const s = (t.classified ? 0.3 : 1) + (inAoi ? 2 : 0) + (t.em.type === 'fc' ? 1.5 : 0) + (t.air ? 1 : 0) - (t.decoySusp > 0.5 || c?.best === 'decoy' ? 2 : 0);
      if (s > bs) { bs = s; best = t; }
    }
    return best;
  }

  trackByObj(o) {
    return this.tracks.find((t) => t.obj === o);
  }

  // Удобный пеленг на трек относительно курса
  relBrg(tr) { return angDiff(this.G.ac.hdg, tr.brg); }
}

export { DEG };
