// Противник. Он НЕ знает, где мы. Он строит гипотезу о нашем положении
// из обнаружений своими РЛС, постами РТР, истребителями и визуально,
// поднимает осведомлённость и меняет поведение. Между вылетами он учится.
import { clamp, dist, bearing, rnd, makeRng, radioHorizon, angDiff, norm360, fromBearing, sectorIdx, sectorName, DEG, approach, pickOne, uid } from '../core/util.js';
import { height, isEnemy, isSea, borderY, lineOfSight, W, H, AIRBASES } from '../world/world.js';
import { KINDS, AIR_TYPES } from './catalog.js';

export const TIERS = ['НИЗКИЙ', 'СРЕДНИЙ', 'ВЫСОКИЙ', 'КРИТИЧЕСКИЙ'];
const OUR_RCS = 0.004; // м²

export function newMemory() {
  return {
    missions: 0, detections: 0, entry: Array(8).fill(0), egress: Array(8).fill(0),
    hours: { dawn: 0, day: 0, dusk: 0, night: 0 }, heat: {}, sigKnown: 0, escalation: 0,
    sarSeen: 0, satSeen: 0, wreck: false, lastAware: 0, peakTier: 0, hunterSeen: false,
  };
}

// ---------- Порядок боя (OOB): постоянные объекты кампании ----------
export function makeObject(kind, x, y, extra = {}) {
  const def = KINDS[kind];
  return {
    id: extra.id || uid('o'), kind, x, y, def, name: extra.name || def.short,
    emit: def.emitters.map((e) => ({ ...e, on: e.duty > 0.5, lockOn: false, phase: rnd() * 100, owner: null })),
    activity: extra.activity ?? 0.6, silent: false, persistent: extra.persistent ?? false,
    missionTag: extra.missionTag || null, camo: extra.camo || false, timeline: extra.timeline || null,
    missiles: def.threat?.missiles || 0, created: extra.created ?? 0, moving: false, ...extra.props,
  };
}

export function initialOOB(seed) {
  const r = makeRng(seed);
  const o = [];
  const P = (kind, x, y, props = {}) => o.push({ id: `p${o.length + 1}`, kind, x, y, created: 0, ...props });
  // Пояс РЛС ДО вдоль границы
  for (let x = 70; x < W; x += 105 + r.range(-10, 15)) {
    const y = borderY(x) + r.range(35, 60);
    if (isSea(x, y)) continue;
    P(r.chance(0.7) ? 'ew_radar' : 'ew_radar2', x, y);
  }
  // ЗРК БД вокруг крупных объектов
  for (const [x, y] of [[300, 330], [480, 300], [330, 400], [175, 345], [560, 395]]) P('sam_lr', x + r.range(-12, 12), y + r.range(-12, 12));
  // ЗРК СД
  for (let i = 0; i < 7; i++) {
    let x, y;
    do { x = r.range(120, 620); y = r.range(borderY(x) + 25, 450); } while (isSea(x, y));
    P('sam_mr', x, y);
  }
  for (let i = 0; i < 5; i++) {
    let x, y;
    do { x = r.range(120, 620); y = r.range(borderY(x) + 15, 450); } while (isSea(x, y));
    P('sam_sr', x, y);
  }
  P('cp', 310, 360); P('cp', 470, 270); P('cp', 205, 300);
  P('sigint', 240, 250); P('sigint', 420, 260);
  for (const ab of AIRBASES) {
    if (ab.naval) continue;
    P('airbase', ab.x, ab.y, { abId: ab.id, name: ab.name });
    P('aircraft_group', ab.x + 1.5, ab.y - 1, { abId: ab.id });
  }
  for (let i = 0; i < 4; i++) {
    let x, y;
    do { x = r.range(130, 620); y = r.range(borderY(x) + 20, 460); } while (isSea(x, y));
    P(r.chance(0.5) ? 'factory' : 'depot', x, y);
  }
  P('mine', 455, 380); P('mine', 520, 430);
  return o;
}

// ---------- Противник в вылете ----------
export class Enemy {
  constructor(G, memory, posture) {
    this.G = G;
    this.mem = memory;
    this.posture = posture;
    this.air = [];
    this.aware = posture.startAware;
    this.baseline = posture.baseline;
    this.tier = this.tierOf(this.aware);
    this.belief = null; // {x,y,err,t,vx,vy,src}
    this.detLog = []; // все обнаружения (для дебрифинга и обучения)
    this.lastDet = -999;
    this.cmdT = 5;
    this.jamming = 0; // подавление связи
    this.huntersUp = false;
    this.awacsUp = false;
    this.callNo = 20;
    this.traps = [];
    this.missileQueue = [];
    this.shiftSchedule = posture.shift;
  }

  tierOf(a) { return a < 25 ? 0 : a < 50 ? 1 : a < 75 ? 2 : 3; }

  raise(v, why) {
    const before = this.tier;
    this.aware = clamp(this.aware + v, 0, 100);
    this.tier = this.tierOf(this.aware);
    if (this.tier > before) {
      this.G.bus.emit('enemyTier', { tier: this.tier, why });
      this.onTierUp(this.tier);
    }
    this.mem.peakTier = Math.max(this.mem.peakTier, this.tier);
  }

  gpsJamAt(x, y) {
    let j = 0;
    for (const o of this.G.objects) {
      if (o.kind !== 'gps_jammer' || o.dead || !o.emit[0].on) continue;
      j = Math.max(j, clamp(1.4 - dist(x, y, o.x, o.y) / 140, 0, 1));
    }
    return j;
  }

  // ---------- главный цикл ----------
  update(dt) {
    const G = this.G;
    this.updateEmitters(dt);
    this.detectPlayer(dt);
    this.updateAir(dt);
    this.samCheck(dt);
    this.updateBelief(dt);
    this.cmdT -= dt;
    if (this.cmdT <= 0) { this.cmdT = 18 + rnd() * 14; this.command(); }
    // реакция на союзную активность
    for (const f of G.allies.flights) {
      if (f.lost) continue;
      if (f.y > borderY(f.x) - 40 && (f.role === 'fighter')) this.raise(0.0012 * dt * (f.radarOn ? 2 : 1) * (1 - this.aware / 100), 'союзные истребители у границы');
      if (f.jamming) this.raise(0.012 * dt, 'работа союзной РЭБ');
    }
    // спад, если давно не видели
    if (G.t - this.lastDet > 150 && this.aware > this.baseline) this.aware = Math.max(this.baseline, this.aware - dt * 0.025);
    this.tier = this.tierOf(this.aware);
    this.jamming = approach(this.jamming, this.tier >= 3 && this.posture.commsJam ? 0.6 : 0, dt * 0.02);
  }

  updateEmitters(dt) {
    const G = this.G;
    for (const o of G.objects) {
      if (o.dead) continue;
      // движение (мобильные комплексы, колонны, корабли)
      if (o.path) this.moveObject(o, dt);
      for (const em of o.emit) {
        if (o.silent || o.moving) { em.on = false; em.lockOn = false; continue; }
        em.phase -= dt;
        if (em.phase > 0) continue;
        let duty = em.duty;
        if (em.type === 'search' && this.tier >= 1) duty = Math.min(0.98, duty + 0.15 * this.tier);
        if (em.type === 'fc') duty = em.lockOn ? 1 : Math.min(0.5, duty + 0.08 * this.tier);
        if (o.kind === 'gps_jammer') duty = this.tier >= 2 || this.posture.jammers > 1 ? 1 : 0.2;
        const on = rnd() < duty;
        em.on = em.lockOn ? true : on;
        em.phase = em.type === 'comms' ? 10 + rnd() * 40 : 40 + rnd() * 120;
      }
    }
  }

  moveObject(o, dt) {
    const p = o.path[0];
    if (!p) { o.path = null; o.moving = false; return; }
    const d = dist(o.x, o.y, p.x, p.y);
    const v = (o.speed || 0.012) * dt;
    if (d < v) {
      o.x = p.x; o.y = p.y; o.path.shift();
      if (!o.path.length) { o.path = null; o.moving = false; if (o.onArrive) o.onArrive(o); }
    } else {
      o.x += ((p.x - o.x) / d) * v; o.y += ((p.y - o.y) / d) * v;
      o.heading = bearing(o.x, o.y, p.x, p.y);
    }
  }

  // ---------- обнаружение нас ----------
  ourRcs(fromX, fromY) {
    const G = this.G, ac = G.ac;
    const rel = Math.abs(angDiff(ac.hdg, bearing(ac.x, ac.y, fromX, fromY)));
    const aspect = rel < 30 ? 0.55 : rel > 150 ? 0.9 : rel > 60 && rel < 120 ? 2.4 : 1.4;
    return OUR_RCS * aspect * G.sys.rcsFactor();
  }

  detRange(em, fromX, fromY, alt = 0) {
    const G = this.G;
    const rcs = this.ourRcs(fromX, fromY);
    let R = em.det * Math.pow(rcs, 0.25) * (em.vhf ? 1.6 : 1);
    R *= 1 + this.mem.sigKnown * 0.25 + this.tier * 0.05;
    R *= 1 - 0.35 * G.weather.stormAt(G.ac.x, G.ac.y);
    R *= G.allies.jamFactor(fromX, fromY);
    if (G.sys.ecmActive && G.sys.ok('ecm')) R *= em.band === 'X' || em.band === 'Ku' ? 0.55 : 0.8;
    return R;
  }

  detectPlayer(dt) {
    const G = this.G, ac = G.ac;
    if (ac.phase !== 'cruise') return;
    // наземные РЛС
    for (const o of G.objects) {
      if (o.dead) continue;
      for (const em of o.emit) {
        if (!em.on || !em.det) continue;
        const d = dist(o.x, o.y, ac.x, ac.y);
        if (d > em.det * 1.2) { if (em.lockOn) em.lockOn = false; continue; }
        if (d > radioHorizon(height(o.x, o.y) + 20, ac.altM)) continue;
        if (ac.altFt < 18000 && !lineOfSight(o.x, o.y, height(o.x, o.y) + 20, ac.x, ac.y, ac.altM, 8)) continue;
        const per = Math.max(1, em.scan || 1);
        if (rnd() > dt / per) continue;
        const R = this.detRange(em, o.x, o.y);
        // метровые станции видят «Сирин», но неуверенно и грубо
        const p = clamp(1.05 - d / R, 0, 0.85) * (em.vhf ? 0.45 : em.type === 'fc' ? 1 : 0.7);
        if (rnd() < p) {
          const errBy = { VHF: 4.5, UHF: 3, L: 2, S: 1.0, C: 0.6, X: 0.25, Ku: 0.2 };
          this.report(ac.x, ac.y, errBy[em.band] || 1.5, em.type === 'fc' ? 6 : em.vhf ? 1.6 : 3.2, `${o.def.short} ${em.band}`, o);
          if (em.type === 'fc' || (o.def.threat && em.type === 'search' && d < R * 0.8)) o.lastTrack = G.t;
        }
      }
    }
    // посты РТР засекают наши излучения
    const emis = G.sys.emissions();
    if (emis.length) {
      for (const o of G.objects) {
        if (o.dead || o.kind !== 'sigint') continue;
        const d = dist(o.x, o.y, ac.x, ac.y);
        for (const e of emis) {
          const R = 380 * e.pwr * (1 + this.mem.sigKnown * 0.5);
          if (d < R && rnd() < dt * 0.1 * e.pwr) {
            this.report(ac.x + G.r.gauss() * d * 0.06, ac.y + G.r.gauss() * d * 0.06, Math.max(6, d * 0.08), e.src === 'radar' ? 6 : e.src === 'satcom' ? 5 : 3, `ПРТР: ${e.src}`, o);
            if (e.src === 'radar') this.mem.sarSeen++;
            if (e.src === 'satcom') this.mem.satSeen++;
          }
        }
      }
      // мощные излучения слышит вся сеть (корабли, РЛС, КП)
      for (const e of emis) {
        if (e.pwr > 0.35 && rnd() < dt * 0.02 * e.pwr) this.raise(1.5, `перехват излучения (${e.src})`);
      }
    }
    // визуально: инверсионный след днём
    if (G.weather.contrail(ac.altFt) && G.weather.daylight() > 0.5 && isEnemy(ac.x, ac.y)) {
      if (rnd() < dt * 0.015) this.report(ac.x, ac.y, 7, 2.5, 'визуально: инверсионный след');
    }
  }

  report(x, y, err, aw, src, by = null) {
    const G = this.G;
    const ex = x + G.r.gauss() * err, ey = y + G.r.gauss() * err;
    const b = this.belief;
    if (b && G.t - b.t < 90) {
      const dtB = Math.max(1, G.t - b.t);
      const vx = (ex - b.x) / dtB, vy = (ey - b.y) / dtB;
      const sp = Math.hypot(vx, vy);
      if (sp < 0.5 && dtB > 8) { b.vx = b.vx * 0.5 + vx * 0.5; b.vy = b.vy * 0.5 + vy * 0.5; }
      const w = (b.err * b.err) / (b.err * b.err + err * err);
      b.x = b.x + (ex - b.x) * w; b.y = b.y + (ey - b.y) * w;
      b.err = Math.max(0.2, Math.sqrt((b.err * b.err * err * err) / (b.err * b.err + err * err)));
      b.t = G.t; b.src = src; b.n++;
    } else {
      this.belief = { x: ex, y: ey, err, t: G.t, vx: 0, vy: 0, src, n: 1 };
    }
    // новизна: повторные засечки уже известной цели тревожат меньше;
    // отметка у границы над своей территорией — обычное дело
    let k = 1;
    if (b && G.t - b.t < 40) k *= 0.15;
    if (!isEnemy(x, y)) k *= 0.35;
    k *= 1 - this.aware / 130;
    this.lastDet = G.t;
    this.detLog.push({ t: G.t, x, y, err, src });
    this.raise(aw * k, src);
    G.bus.emit('enemyDetect', { src, err, by });
  }

  updateBelief(dt) {
    const b = this.belief;
    if (!b) return;
    const age = this.G.t - b.t;
    b.px = b.x + b.vx * age; b.py = b.y + b.vy * age;
    b.perr = b.err + age * 0.12;
    if (age > 400) this.belief = null;
  }

  // ---------- командование ----------
  command() {
    const G = this.G, ac = G.ac;
    const t = this.tier;
    const b = this.belief;
    const fighters = this.air.filter((a) => (a.type === 'fighter' || a.type === 'hunter') && !a.dead);
    const wantPatrols = this.posture.patrols + t;
    if (fighters.filter((f) => f.task.type === 'patrol').length < wantPatrols && rnd() < 0.6) this.launchPatrol();
    // вектор на гипотезу
    if (b && G.t - b.t < 180 && t >= 1) {
      const idle = fighters.filter((f) => f.task.type === 'patrol' || f.task.type === 'cap');
      const need = t >= 2 ? 2 : 1;
      const assigned = fighters.filter((f) => f.task.type === 'search' || f.task.type === 'intercept');
      for (let i = assigned.length; i < need * 2 && idle.length; i++) {
        const f = idle.shift();
        f.task = { type: 'search', x: b.px ?? b.x, y: b.py ?? b.y, r: Math.max(10, b.perr ?? b.err), t0: G.t };
      }
      if (assigned.length + idle.length < 2 && t >= 2 && rnd() < 0.7) this.scramble(b.px ?? b.x, b.py ?? b.y);
      for (const f of assigned) if (f.task.type === 'search') { f.task.x = b.px ?? b.x; f.task.y = b.py ?? b.y; f.task.r = Math.max(8, b.perr ?? b.err); }
    }
    // ДРЛО противника
    if (t >= 2 && !this.awacsUp && this.posture.awacs) this.launchAwacs();
    // Охотники
    if (t >= 3 && !this.huntersUp && this.posture.hunters) this.launchHunters();
    // РЭБ: включаем глушилки
    if (t >= 2) for (const o of G.objects) if (o.kind === 'gps_jammer') o.emit[0].on = true;
    // Ловушки: перемещение мобильного ЗРК на предполагаемый маршрут отхода
    if (t >= 2 && b && this.posture.ambush && !this.ambushMoved) this.setAmbush(b);
  }

  predictedEgress() {
    const G = this.G, b = this.belief;
    const eg = this.mem.egress;
    const sec = eg.indexOf(Math.max(...eg));
    const home = G.world.home;
    // если опыта нет — прямо к ближайшей точке границы на юг
    const px = b ? (b.px ?? b.x) : G.ac.x, py = b ? (b.py ?? b.y) : G.ac.y;
    let tx = px * 0.6 + home.x * 0.4;
    // обучение: противник знает, через какой коридор разведчик обычно уходит
    if (Math.max(...eg) >= 2) tx = [160, 330, 510][sec] ?? tx;
    return { x: clamp(tx, 60, W - 40), y: borderY(tx) + 45 };
  }

  setAmbush(b) {
    const G = this.G;
    const cands = G.objects.filter((o) => (o.kind === 'sam_mr' || o.kind === 'sam_lr') && !o.dead && !o.moving && dist(o.x, o.y, b.x, b.y) < 220);
    if (!cands.length) return;
    const s = cands.sort((a, c) => dist(a.x, a.y, b.x, b.y) - dist(c.x, c.y, b.x, b.y))[0];
    if (s.kind === 'sam_lr' && rnd() < 0.5) return;
    const p = this.predictedEgress();
    this.ambushMoved = true;
    s.path = [{ x: p.x + G.r.gauss() * 12, y: p.y + G.r.gauss() * 8 }];
    s.moving = true; s.speed = 0.02;
    s.onArrive = (o) => { o.silent = true; o.ambush = true; this.traps.push(o); };
    s.relocated = true;
    G.bus.emit('enemyAmbush', { s, p });
  }

  onTierUp(t) {
    const G = this.G;
    if (t >= 1) for (const o of G.objects) if (o.kind === 'decoy_emitter') o.emit[0].on = true;
    if (t >= 2) {
      for (const o of G.objects) if (o.ambush) o.silent = true;
    }
  }

  // ---------- воздух ----------
  spawnAir(type, x, y, altFt, task, extra = {}) {
    const def = AIR_TYPES[type];
    const a = {
      id: uid('a'), type, def, x, y, altFt, hdg: bearing(x, y, task.x ?? x, task.y ?? y), speed: def.speed,
      em: { ...def.emitter, on: type !== 'fighter' || rnd() < 0.7, lockOn: false }, task, base: extra.base || null,
      fuel: extra.fuel ?? 3600, missiles: type === 'hunter' ? 4 : type === 'fighter' ? 4 : 0,
      call: extra.call || `${pickOne(['Беркут', 'Гарпия', 'Сыч', 'Коршун'])}-${this.callNo++}`,
      track: null, ab: false, dead: false, group: extra.group || null, shotCd: 0, seenUs: 0, engagedBy: null,
    };
    this.air.push(a);
    this.G.bus.emit('enemyAir', a);
    return a;
  }

  nearestBase(x, y) {
    let best = null, bd = 1e9;
    for (const ab of AIRBASES) {
      if (ab.naval) continue;
      const d = dist(x, y, ab.x, ab.y);
      if (d < bd) { bd = d; best = ab; }
    }
    return best;
  }

  launchPatrol() {
    const G = this.G;
    const ab = pickOne(AIRBASES.filter((a) => !a.naval));
    // патрулируем там, где обычно появлялся разведчик (обучение)
    const hot = this.hotSpot();
    const x = hot ? hot.x : clamp(ab.x + rnd() * 120 - 60, 60, W - 40);
    const y = hot ? hot.y : borderY(x) + 50 + rnd() * 60;
    const g = uid('g');
    for (let i = 0; i < 2; i++) {
      this.spawnAir('fighter', ab.x + i, ab.y, 26000 + i * 2000, { type: 'patrol', x, y, r: 30 }, { base: ab, group: g, fuel: 2400 });
    }
  }

  scramble(x, y) {
    const ab = this.nearestBase(x, y);
    const g = uid('g');
    for (let i = 0; i < 2; i++) {
      const a = this.spawnAir('fighter', ab.x + i * 0.5, ab.y, 8000, { type: 'search', x, y, r: 20, t0: this.G.t }, { base: ab, group: g, fuel: 2200 });
      a.ab = true;
    }
    this.G.bus.emit('enemyScramble', { ab, x, y });
  }

  launchAwacs() {
    this.awacsUp = true;
    const ab = AIRBASES.find((a) => a.id === 'ab_irmen');
    const p = { x: 330, y: 380 };
    this.spawnAir('awacs', ab.x, ab.y, 33000, { type: 'orbit', x: p.x, y: p.y, r: 30 }, { base: ab, fuel: 20000, call: 'Купол-1' });
  }

  launchHunters() {
    this.huntersUp = true;
    this.mem.hunterSeen = true;
    const b = this.belief;
    const ab = this.nearestBase(b ? b.x : this.G.ac.x, b ? b.y : this.G.ac.y);
    const g = uid('g');
    for (let i = 0; i < 2; i++) {
      const a = this.spawnAir('hunter', ab.x + i * 0.5, ab.y, 12000, { type: 'search', x: b ? b.x : 300, y: b ? b.y : 300, r: 25, t0: this.G.t }, { base: ab, group: g, fuel: 3000, call: `Охотник-${i + 1}` });
      a.em.on = false; // охотники идут молча, на ИК-визирах
    }
    this.G.bus.emit('enemyHunters', {});
  }

  hotSpot() {
    const h = this.mem.heat;
    let best = null, bv = 1;
    for (const [k, v] of Object.entries(h)) if (v > bv) { bv = v; best = k; }
    if (!best || rnd() < 0.35) return null;
    const [gx, gy] = best.split(',').map(Number);
    return { x: gx * 40 + 20, y: gy * 40 + 20 };
  }

  updateAir(dt) {
    const G = this.G, ac = G.ac;
    for (const a of this.air) {
      if (a.dead) continue;
      a.fuel -= dt * (a.ab ? 3 : 1);
      a.shotCd = Math.max(0, a.shotCd - dt);
      const tk = a.task;
      let tx = tk.x, ty = tk.y, talt = a.altFt;
      if (a.fuel < 600 && tk.type !== 'rtb') a.task = { type: 'rtb', x: a.base?.x ?? 300, y: a.base?.y ?? 350 };
      // поиск: «змейка» вокруг гипотезы
      if (tk.type === 'search') {
        const ang = (G.t - tk.t0) * 0.02 + (a.group === this.air[0]?.group ? 0 : Math.PI);
        tx = tk.x + Math.cos(ang) * tk.r; ty = tk.y + Math.sin(ang) * tk.r;
        talt = 52000;
        if (G.t - tk.t0 > 500) a.task = { type: 'patrol', x: tk.x, y: tk.y, r: 25 };
      } else if (tk.type === 'patrol' || tk.type === 'orbit' || tk.type === 'cap') {
        const ang = G.t * 0.012 + a.x * 0.01;
        tx = tk.x + Math.cos(ang) * tk.r; ty = tk.y + Math.sin(ang) * tk.r;
        talt = a.type === 'awacs' ? 33000 : 30000;
      } else if (tk.type === 'intercept') {
        if (a.track && G.t - a.track.t < 25) { tx = a.track.x; ty = a.track.y; } else { a.task = { type: 'search', x: tk.x, y: tk.y, r: 15, t0: G.t }; }
        talt = Math.min(ac.altFt + 2000, a.def.zoomFt);
      } else if (tk.type === 'shadow') {
        const p = fromBearing(ac.x, ac.y, bearing(ac.x, ac.y, a.x, a.y), tk.dist || 35);
        tx = p.x; ty = p.y; talt = Math.min(ac.altFt, a.def.ceilingFt);
        if (G.t - (tk.t0 || 0) > 300) a.task = { type: 'rtb', x: a.base?.x ?? 300, y: a.base?.y ?? 350 };
      } else if (tk.type === 'evade') {
        tk.t -= dt;
        if (tk.t <= 0) a.task = tk.next || { type: 'rtb', x: a.base?.x ?? 300, y: a.base?.y ?? 350 };
      } else if (tk.type === 'rtb' || tk.type === 'ferry') {
        talt = 20000;
        if (dist(a.x, a.y, tx, ty) < 5) { a.dead = true; a.landed = true; continue; }
      } else if (tk.type === 'hover') {
        tx = a.x; ty = a.y;
      }
      // кинематика
      const want = bearing(a.x, a.y, tx, ty);
      const turn = clamp(angDiff(a.hdg, want), -4 * dt, 4 * dt);
      a.hdg = norm360(a.hdg + turn);
      a.altFt = approach(a.altFt, Math.min(talt, a.def.ceilingFt), dt * (a.ab ? 250 : 120));
      const sp = a.speed * (a.ab ? 1.5 : 1) * (tk.type === 'hover' ? 0 : 1);
      a.x += Math.sin(a.hdg * DEG) * sp * dt;
      a.y += Math.cos(a.hdg * DEG) * sp * dt;
      if (a.ab && tk.type !== 'intercept' && a.altFt > 20000) a.ab = false;
      // сенсоры истребителя
      if (a.type === 'fighter' || a.type === 'hunter' || a.type === 'awacs' || a.type === 'recon') this.airSense(a, dt);
    }
    this.air = this.air.filter((a) => !a.dead || a.wreckT > 0);
  }

  airSense(a, dt) {
    const G = this.G, ac = G.ac;
    const d = dist(a.x, a.y, ac.x, ac.y);
    if (d > 300) return;
    const brgTo = bearing(a.x, a.y, ac.x, ac.y);
    const off = Math.abs(angDiff(a.hdg, brgTo));
    let got = null;
    // РЛС
    if (a.em.on && a.em.det && off < 65) {
      const R = this.detRange(a.em, a.x, a.y);
      if (rnd() < dt / 2 && rnd() < clamp(1.15 - d / R, 0, 0.9)) got = { err: a.type === 'awacs' ? 1.2 : 0.3, src: `РЛС ${a.call}` };
    }
    // ИК-визир: дальность зависит от ракурса (сопла сзади горячие)
    if (!got && a.def.irst && off < 70) {
      const rear = Math.abs(angDiff(ac.hdg, bearing(ac.x, ac.y, a.x, a.y))) > 120;
      const aspect = rear ? 1.25 : Math.abs(angDiff(ac.hdg, bearing(ac.x, ac.y, a.x, a.y))) < 50 ? 0.55 : 0.85;
      const R = a.def.irst * 0.7 * aspect * Math.sqrt(G.sys.irFactor()) * (1 - 0.6 * G.weather.stormAt(ac.x, ac.y)) * (1 - 0.3 * G.weather.cloudAt(ac.x, ac.y) * (ac.altKm < G.weather.deckAlt + 1 ? 1 : 0));
      if (rnd() < dt / 3 && rnd() < clamp(1.05 - d / R, 0, 0.85)) got = { err: 1.5, src: `ИК ${a.call}`, ir: true };
    }
    // визуально по инверсии
    if (!got && G.weather.contrail(ac.altFt) && G.weather.daylight() > 0.4 && d < 60 && rnd() < dt * 0.03) got = { err: 2.5, src: `визуально ${a.call}`, ir: true };
    if (got && a.ghost) {
      if (G.t - (a.lastRep || -99) < 40) got = null;
      else { a.lastRep = G.t; this.report(ac.x, ac.y, 5, 0.6, got.src, a); a.track = { x: ac.x, y: ac.y, t: G.t, q: 5 }; got = null; }
    }
    if (got) {
      a.track = { x: ac.x, y: ac.y, t: G.t, q: got.err, radar: !got.ir };
      a.seenUs += dt * 4;
      this.report(ac.x, ac.y, got.err, a.type === 'awacs' ? 2.5 : 4, got.src, a);
      if ((a.type === 'fighter' || a.type === 'hunter') && a.task.type !== 'rtb' && a.task.type !== 'evade') {
        if (this.tier >= 1 || a.type === 'hunter') a.task = { type: 'intercept', x: ac.x, y: ac.y };
        else if (a.task.type !== 'shadow') a.task = { type: 'shadow', dist: 30, t0: G.t };
      }
    }
    // пуск: нужна устойчивая радиолокационная засечка (или ИК в упор с задней полусферы)
    if (a.missiles > 0 && a.shotCd <= 0 && a.track && G.t - a.track.t < 6 && (this.tier >= 2 || a.type === 'hunter') && a.seenUs > 10 && !a.ghost) {
      const rear = Math.abs(angDiff(ac.hdg, bearing(ac.x, ac.y, a.x, a.y))) > 110;
      const alt = ac.altFt > a.def.zoomFt ? 0 : ac.altFt > a.def.ceilingFt + 4000 ? 0.6 : 1;
      const canRadar = a.track.radar && d < a.def.missileRange * 0.75 * alt;
      const canIr = !a.track.radar && d < 14 * alt && rear;
      if (canRadar || canIr) {
        a.em.lockOn = a.em.on && canRadar;
        if (rnd() < dt * 0.08) { G.combat.launch(a, 'air'); a.missiles--; a.shotCd = 45; }
      }
    }
    if (!got) a.seenUs = Math.max(0, a.seenUs - dt);
    if (a.em.lockOn && (!a.track || G.t - a.track.t > 12)) a.em.lockOn = false;
  }

  // ЗРК: решение на пуск
  samCheck(dt) {
    const G = this.G, ac = G.ac;
    for (const o of G.objects) {
      const th = o.def.threat;
      if (!th || o.dead || o.moving || o.missiles <= 0) continue;
      const d = dist(o.x, o.y, ac.x, ac.y);
      if (d > th.range) { o.emit.forEach((e) => (e.lockOn = false)); continue; }
      if (ac.altFt > th.maxAltFt || ac.altFt < th.minAltFt) continue;
      // засада включается при близком подходе
      if (o.silent && o.ambush && d < th.range * 0.35 && this.tier >= 1) {
        o.silent = false; o.ambushSprung = true;
        G.bus.emit('ambushSprung', o);
      }
      if (o.silent) continue;
      const fc = o.emit.find((e) => e.type === 'fc') || o.emit[0];
      // настоящий захват — только если РЛС наведения физически видит малозаметную цель
      const R = fc ? this.detRange(fc, o.x, o.y) : 0;
      const fresh = o.lastTrack && G.t - o.lastTrack < 10;
      const realLock = fresh && fc && d < R * 1.1;
      const b = this.belief;
      const cue = !realLock && b && G.t - b.t < 15 && b.err < 3 && dist(b.x, b.y, ac.x, ac.y) < 6 && this.tier >= 2 && d < th.range * 0.6;
      if (realLock || cue) {
        if (fc) { fc.on = true; fc.lockOn = !!realLock; }
        o.lockT = (o.lockT || 0) + dt;
        const shootP = realLock ? (this.tier >= 2 ? 0.5 : this.tier >= 1 ? 0.12 : 0.03) : 0.1;
        if (o.lockT > 6 && (o.shotCd || 0) <= 0 && rnd() < shootP * dt * 0.5) {
          const m = G.combat.launch(o, 'sam');
          m.cued = !realLock;
          o.missiles--; o.shotCd = realLock ? 25 : 60; this.raise(6, 'пуск ЗУР');
        }
      } else {
        o.lockT = Math.max(0, (o.lockT || 0) - dt);
        if (fc && fc.lockOn && o.lockT <= 0) fc.lockOn = false;
      }
      o.shotCd = Math.max(0, (o.shotCd || 0) - dt);
    }
  }

  // ---------- радиоперехват: что говорит противник ----------
  comintMessage(o, em, d) {
    const G = this.G, t = this.tier;
    const sec = sectorName(bearing(o.x, o.y, G.ac.x, G.ac.y));
    const k = o.kind;
    const R = (arr) => pickOne(arr);
    if (k === 'cp') {
      if (t === 0) return { text: R(['«Позиция два», доложите готовность. — Готовность номер три.', 'Контроль связи. Сеть в норме.', 'Плановая проверка каналов, отвечайте по порядку.']), kind: 'routine' };
      if (t === 1) return { text: `Всем постам: в ${sec}ом секторе возможна неопознанная цель на большой высоте. Усилить наблюдение.`, kind: 'alert' };
      if (t === 2) return { text: R([`Цель малозаметная, работать по данным метровых станций. Пары — в ${sec}ый сектор.`, 'Готовность номер один. Подсвет включать только по команде.', `«Позиции семь» — режим тишины. Ждать цель на отходе.`]), kind: 'hunt', hint: 'cp' };
      return { text: R(['«Охотникам» — на взлёт. Цель — разведчик, приоритет высший.', 'Выдавить его к седьмой позиции. Подсвет — по готовности.', 'Всем: цель не упустить. Любой ценой.']), kind: 'hunt', hint: 'cp' };
    }
    if (k === 'airbase') {
      const s = this.shiftSchedule;
      if (rnd() < 0.4) return { text: `Дежурное звено: смена в ${s}. Пары на старт по графику.`, kind: 'schedule', activity: `перехвачен график смены дежурных пар: ${s}` };
      return { text: R(['Борт два-один, взлёт разрешаю, курс триста.', 'Заправщик на стоянку пять.', 'Транспорт с грузом — посадка через двадцать минут.', 'Дежурной паре — повышенная готовность.']), kind: 'ops', activity: rnd() < 0.5 ? 'интенсивный радиообмен руководителя полётов' : null };
    }
    if (k === 'secret_complex') {
      if (rnd() < 0.25) return { text: '[фрагмент дешифрован] …изделие… готовность к испытанию… вентиляция блока Б…', kind: 'secret', enc: true, hint: 'secret_complex' };
      return { text: `[шифр] передача ${Math.floor(rnd() * 400 + 100)} групп, стойкий шифр высшей категории`, kind: 'secret', enc: true, hint: 'secret_complex' };
    }
    if (k === 'depot') return { text: R(['Колонна на погрузку к третьему хранилищу.', 'Охрана периметра, доклад каждые полчаса.']), kind: 'ops', activity: 'погрузка у хранилищ' };
    if (k === 'mine' || k === 'factory') return { text: R(['Смена на третьем участке, подъём клети.', 'Диспетчер: вагоны под погрузку.']), kind: 'civil', hint: k };
    if (k === 'convoy') return { text: R(['Колонна, держать интервал сто. Скорость сорок.', 'Головной — прошли мост, всё чисто.']), kind: 'ops', activity: 'колонна в движении' };
    if (k === 'artillery') return { text: 'Батарея, к стрельбе не готовиться — ждать приказа.', kind: 'ops' };
    if (k === 'wreck') return { text: '[аварийный маяк 406 МГц — короткий импульс]', kind: 'beacon', hint: 'wreck' };
    if (k === 'survivors') return { text: R(['«…Сапсан-три… нахожусь у реки, второй ранен… приём…»', '«…Сапсан-три, кто-нибудь… видим огни на дороге, уходим в лес…»']), kind: 'survivors', hint: 'survivors' };
    if (k === 'search_party') return { text: R(['Группа два, идём к месту падения. Расчётное время — сорок минут.', 'Вертолёт, осмотреть лес вдоль реки. Ищем экипаж.']), kind: 'hunt', hint: 'search_party', activity: 'противник ищет экипаж' };
    if (k.startsWith('ship_')) return { text: R(['Отряд: курс сорок, ход четырнадцать.', 'Головному — перестроение в ордер ПВО.', 'Снабженцу — занять место в центре ордера.']), kind: 'naval', hint: k, activity: 'манёвр отряда кораблей' };
    if (k === 'sigint') return { text: t >= 1 ? 'Пост: фиксируем короткие излучения, пеленг уточняется.' : 'Пост РТР: обстановка без изменений.', kind: 'sigint', hint: 'sigint' };
    return null;
  }

  // ---------- обучение после вылета ----------
  learn(ac, result) {
    const m = this.mem;
    m.missions++;
    m.detections += this.detLog.length;
    for (const d of this.detLog) {
      const k = `${Math.floor(d.x / 40)},${Math.floor(d.y / 40)}`;
      m.heat[k] = (m.heat[k] || 0) + 1;
    }
    // откуда заходил и куда уходил разведчик (только если его видели)
    if (this.detLog.length) {
      m.entry[result.entrySector] = (m.entry[result.entrySector] || 0) + 1;
      m.egress[result.egressSector] = (m.egress[result.egressSector] || 0) + 1;
      m.hours[result.window] = (m.hours[result.window] || 0) + 1;
    }
    m.sigKnown = clamp(m.sigKnown + (m.sarSeen > 0 ? 0.06 : 0) + (m.satSeen > 0 ? 0.04 : 0) + this.detLog.length * 0.004, 0, 1);
    m.escalation = clamp(m.escalation + 0.5 + this.mem.peakTier * 0.35 + (result.success ? 0.3 : 0), 0, 30);
    m.lastAware = this.aware;
    for (const k of Object.keys(m.heat)) m.heat[k] *= 0.85; // старое забывается
  }
}

// Расчёт «позы» противника на вылет — где проявляется обучение
export function enemyPosture(mem, missionNo, stage, window, entrySector) {
  const esc = mem.escalation;
  const p = {
    patrols: missionNo < 3 ? 0 : 1 + (esc > 6 ? 1 : 0),
    awacs: missionNo >= 6 || esc > 4,
    hunters: missionNo >= 12 || esc > 10,
    hunterProto: missionNo >= 5 && !mem.hunterSeen,
    ambush: missionNo >= 8 || esc > 5,
    decoys: Math.min(4, Math.floor(esc / 3) + (missionNo >= 4 ? 1 : 0)),
    jammers: missionNo >= 7 ? 1 + (esc > 9 ? 1 : 0) : 0,
    extraSam: missionNo >= 10 ? 2 + Math.floor(esc / 8) : esc > 6 ? 1 : 0,
    sigint: missionNo >= 9 ? 1 : 0,
    commsJam: missionNo >= 14,
    shift: pickOne(['06:00', '08:00', '14:00', '20:00', '22:00']),
    notes: [],
  };
  let start = Math.min(30, 2 + missionNo * 1.2 + esc * 1.4);
  // предсказуемость наказывается
  const hTot = Object.values(mem.hours).reduce((a, b) => a + b, 0);
  if (hTot >= 2 && mem.hours[window] / hTot > 0.5) { start += 12; p.notes.push('Вы часто летаете в одно и то же время суток — противник ждёт.'); }
  const eTot = mem.entry.reduce((a, b) => a + b, 0);
  if (eTot >= 2 && mem.entry[entrySector] / eTot > 0.5) { start += 10; p.patrols += 1; p.notes.push('Направление захода повторяется — там усилено дежурство.'); }
  if (missionNo >= 15) { start = Math.max(start, 30); p.notes.push('Противник ведёт целенаправленную охоту за разведчиком.'); }
  p.startAware = clamp(start, 0, 55);
  p.baseline = clamp(start * 0.6, 0, 40);
  return p;
}

export { sectorIdx };
