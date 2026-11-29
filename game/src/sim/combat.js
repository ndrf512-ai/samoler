// Бой — редкий, но напряжённый. Ракеты, ловушки, РЭП, манёвр, повреждения.
// Также — столкновения союзных истребителей с перехватчиками противника.
import { clamp, dist, bearing, angDiff, norm360, rnd, DEG, pickOne, uid, fromBearing } from '../core/util.js';
import { isEnemy } from '../world/world.js';

export class Combat {
  constructor(G) {
    this.G = G;
    this.missiles = [];
    this.flashes = []; // визуальные вспышки (для рендера)
    this.cmEvents = []; // отстрел ловушек (для рендера)
    this.lastMaws = -99;
    this.autoDefense = true;
    this.engagements = 0;
    this.hitsTaken = 0;
    this.kills = 0;
  }

  launch(src, kind, target = 'player') {
    const G = this.G;
    const th = src.def?.threat;
    const fromAir = kind === 'air' || kind === 'aam';
    const m = {
      id: uid('m'), src, kind, target,
      x: src.x, y: src.y, altFt: fromAir ? src.altFt : 500,
      speed: fromAir ? 1.0 : (th?.speed || 1.2), t: 0, maxT: fromAir ? 75 : 110,
      pk: fromAir ? (src.type === 'hunter' ? 0.55 : 0.45) : (th?.pk || 0.4),
      seeker: fromAir && rnd() < 0.4 ? 'ir' : 'radar', guided: true, hdg: 0,
      warned: false, trail: [], done: false, cm: 0, ecm: 0, maneuver: 0,
    };
    const tp = this.tpos(target);
    m.hdg = bearing(m.x, m.y, tp.x, tp.y);
    this.missiles.push(m);
    this.engagements++;
    if (target === 'player') G.bus.emit('missileLaunch', m);
    return m;
  }

  tpos(t) {
    const G = this.G;
    if (t === 'player') return { x: G.ac.x, y: G.ac.y, alt: G.ac.altFt, hdg: G.ac.hdg, v: G.ac.tas };
    return { x: t.x, y: t.y, alt: t.altFt, hdg: t.hdg, v: t.speed || 0.25 };
  }

  update(dt) {
    const G = this.G, ac = G.ac;
    for (const m of this.missiles) {
      if (m.done) continue;
      m.t += dt;
      const tg = this.tpos(m.target);
      if ((m.target !== 'player' && (m.target.dead || m.target.lost)) || m.t > m.maxT) { m.done = true; continue; }
      // потеря захвата: если ЗРК потерял нас, ракета идёт по инерции
      if (m.target === 'player' && m.kind === 'sam' && m.guided && !m.cued && m.src.emit && !m.src.emit.some((e) => e.lockOn) && m.t > 4) {
        m.guided = false;
      }
      const d = dist(m.x, m.y, tg.x, tg.y);
      const tti = d / Math.max(0.2, m.speed);
      const lead = fromBearing(tg.x, tg.y, tg.hdg, tg.v * tti * 0.85);
      if (m.guided) {
        const want = bearing(m.x, m.y, lead.x, lead.y);
        m.hdg = norm360(m.hdg + clamp(angDiff(m.hdg, want), -25 * dt, 25 * dt));
        m.altFt += clamp(tg.alt - m.altFt, -2500, 2500) * dt * 0.5 + (m.kind === 'sam' && m.t < 15 ? 1800 * dt : 0);
      }
      const sp = m.speed * (m.t > m.maxT * 0.6 ? 0.8 : 1);
      m.x += Math.sin(m.hdg * DEG) * sp * dt;
      m.y += Math.cos(m.hdg * DEG) * sp * dt;
      if (m.trail.length === 0 || m.t - m.trail[m.trail.length - 1].t > 0.5) { m.trail.push({ x: m.x, y: m.y, alt: m.altFt, t: m.t }); if (m.trail.length > 60) m.trail.shift(); }
      // по нам: предупреждение и реакция
      if (m.target === 'player') {
        if (!m.warned && d < (G.sys.ok('maws') ? 28 : 7)) {
          m.warned = true;
          this.lastMaws = G.t;
          G.bus.emit('maws', { m, brg: bearing(ac.x, ac.y, m.x, m.y), d });
          if (this.autoDefense) G.crew.missileDefense(m);
        }
        // РЭП действует настолько, насколько её программа соответствует станции наведения
        if (G.sys.defense.ecmOn && m.seeker === 'radar') m.ecm = Math.min(m.ecm || 1, G.sys.defense.ecmFactor(m.src));
        if (Math.abs(ac.bank) > 40 && d < 10) m.maneuver = Math.max(m.maneuver, G.sys.flightLimits().ctrl);
      }
      if (d < 0.6 || (d < 1.6 && tti < dt * 2)) this.resolve(m);
    }
    this.missiles = this.missiles.filter((m) => !m.done || m.fade > 0);
    for (const m of this.missiles) if (m.done) m.fade = (m.fade ?? 3) - dt;
    this.flashes = this.flashes.filter((f) => (f.t += dt) < 2.5);
    this.cmEvents = this.cmEvents.filter((f) => (f.t += dt) < 4);
    this.alliedCombat(dt);
  }

  dispense(type = 'both') {
    const G = this.G, cm = G.sys.cm;
    if (!G.sys.ok('cmds')) return false;
    let ok = false;
    if ((type === 'chaff' || type === 'both') && cm.chaff > 0) { cm.chaff -= 2; ok = true; }
    if ((type === 'flare' || type === 'both') && cm.flares > 0) { cm.flares -= 2; ok = true; }
    if (ok) {
      this.cmEvents.push({ t: 0, x: G.ac.x, y: G.ac.y, alt: G.ac.altFt });
      for (const m of this.missiles) if (m.target === 'player' && !m.done) m.cm = Math.min(2, m.cm + 1);
    }
    return ok;
  }

  resolve(m) {
    const G = this.G;
    m.done = true;
    if (m.target !== 'player') return this.resolveOther(m);
    let pk = m.pk;
    if (!m.guided) pk *= 0.12;
    if (m.cued) pk *= 0.35; // пуск по целеуказанию без собственного захвата
    pk *= Math.pow(m.seeker === 'radar' ? 0.55 : 0.5, m.cm);
    if (m.ecm) pk *= m.ecm;
    // буксируемая ловушка уводит радиолокационную ГСН на себя
    const towed = G.sys.defense.towedOn && m.seeker === 'radar' && m.guided;
    if (towed && rnd() < 0.55) { m.towed = true; G.sys.defense.loseTowed('приняла ракету на себя'); this.flashes.push({ x: m.x, y: m.y, alt: m.altFt, t: 0, big: false }); G.bus.emit('miss', { m }); return; }
    pk *= 1 - 0.5 * m.maneuver;
    const th = m.src.def?.threat;
    if (th && G.ac.altFt > th.maxAltFt * 0.9) pk *= 0.55;
    if (G.ac.mach > 1.6) pk *= 0.7;
    const hit = rnd() < pk;
    this.flashes.push({ x: m.x, y: m.y, alt: m.altFt, t: 0, big: hit });
    if (hit) {
      this.hitsTaken++;
      // осколочно-фугасная БЧ: тяжесть зависит от промаха и неконтактного подрыва
      const sev = clamp(0.25 + rnd() * 0.5 + (m.kind === 'sam' ? 0.08 : 0), 0, 0.95);
      const dir = G.airframe.bodyDir(m.trail.length > 2 ? m.trail[m.trail.length - 3].x : m.x, m.trail.length > 2 ? m.trail[m.trail.length - 3].y : m.y, m.altFt);
      const rec = G.airframe.hit(dir, sev, m.kind === 'sam' ? 'ЗУР' : 'ракета В-В');
      G.bus.emit('hit', { m, sev, zone: rec.main, rec });
    } else G.bus.emit('miss', { m });
  }

  resolveOther(m) {
    const G = this.G;
    const t = m.target;
    let pk = m.pk;
    if (t.evadeT > 0) pk *= 0.6;
    if (rnd() < pk) {
      this.flashes.push({ x: t.x, y: t.y, alt: t.altFt, t: 0, big: true });
      if (t.def && t.def.short && G.enemy.air.includes(t)) {
        t.dead = true; this.kills++;
        G.bus.emit('enemyDown', { a: t, by: m.src });
      } else {
        t.hp -= 0.5 + rnd() * 0.6;
        if (t.hp <= 0) { t.lost = true; G.bus.emit('allyDown', { f: t, by: m.src }); }
        else G.bus.emit('allyHit', { f: t });
      }
    } else G.bus.emit('otherMiss', { m });
  }

  // Союзные истребители против перехватчиков
  alliedCombat(dt) {
    const G = this.G;
    const fighters = G.allies.flights.filter((f) => f.role === 'fighter' && !f.lost && !f.gone);
    for (const f of fighters) {
      for (const a of G.enemy.air) {
        if (a.dead || (a.type !== 'fighter' && a.type !== 'hunter')) continue;
        const d = dist(f.x, f.y, a.x, a.y);
        if (d > 70) continue;
        const nose = Math.abs(angDiff(f.hdg, bearing(f.x, f.y, a.x, a.y))) < 45;
        // противник видит, что его отжимают
        if (d < 45 && nose && a.task.type !== 'evade' && a.task.type !== 'rtb') {
          const stubborn = a.type === 'hunter' ? 0.85 : G.enemy.tier >= 3 ? 0.5 : 0.2;
          if (rnd() < dt * 0.08 * (1 - stubborn)) {
            a.task = { type: 'evade', t: 60, next: { type: 'rtb', x: a.base?.x ?? 300, y: a.base?.y ?? 350 } };
            a.hdg = norm360(bearing(f.x, f.y, a.x, a.y));
            if (G.allies.picture.has(a)) G.allies.radio(f, `${G.allies.labelGroup(a.group || a.id)} отворачивает. Отжали.`);
            G.bus.emit('enemyRepelled', { a, by: f });
          } else if (G.enemy.tier >= 2 && a.missiles > 0 && a.shotCd <= 0 && d < 50 && rnd() < dt * 0.04) {
            // перехватчик огрызается по союзнику
            this.launch(a, 'aam', f); a.missiles--; a.shotCd = 30;
            f.evadeT = 12;
            G.allies.radio(f, 'По мне пуск! Ухожу в манёвр!');
          }
        }
        const canFire = f.roe === 'free' || (f.roe === 'defensive' && a.em.lockOn && dist(a.x, a.y, G.ac.x, G.ac.y) < a.def.missileRange);
        if (canFire && nose && d < 60 && f.missiles > 0 && f.shotCd <= 0 && (f.dir.type === 'intercept' || f.dir.type === 'screen' || f.roe === 'defensive')) {
          this.launch(f, 'aam', a);
          f.missiles--; f.shotCd = 18;
          G.allies.radio(f, pickOne(['Пуск!', 'Ракета пошла!', 'Работаю, пуск.']));
          a.task = { type: 'evade', t: 25, next: a.task };
        }
      }
    }
  }

  // Катапультирование / потеря самолёта
  eject(why) {
    const G = this.G;
    if (G.ac.phase === 'lost') return;
    G.ac.phase = 'lost';
    G.lossInfo = { why, ejected: true, over: isEnemy(G.ac.x, G.ac.y) ? 'enemy' : 'friend', x: G.ac.x, y: G.ac.y };
    G.bus.emit('lost', G.lossInfo);
  }
  catastrophic(why) {
    const G = this.G;
    if (G.ac.phase === 'lost') return;
    G.crewSay('Теряем самолёт! Покидаем! Покидаем!', 3, 'pilot');
    G.timers.push({ t: G.t + 2.5, fn: () => this.eject(why) });
  }

  threatToUs() {
    return this.missiles.filter((m) => m.target === 'player' && !m.done);
  }
}
