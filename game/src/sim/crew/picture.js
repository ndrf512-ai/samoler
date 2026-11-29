// Общая картина обстановки — единая модель, которую видят все трое.
//
// Каждый член экипажа кладёт сюда то, что узнал («факты»), и подписан на то,
// что важно для его роли. Разведчик видит сигнал → боевой оператор оценивает
// угрозу → пилот меняет курс → разведчик видит, как изменился сигнал.
// Информация — ресурс: у каждого факта есть достоверность и точность.
import { clamp, dist, bearing, angDiff, DEG } from '../../core/util.js';

const DB = (x) => 10 * Math.log10(Math.max(1e-9, x));

export class Picture {
  constructor(G) {
    this.G = G;
    this.facts = [];
    this.subs = new Map();
    this.sig = new Map(); // трек РТР -> история уровня сигнала
    this.air = new Map(); // воздушная цель -> что о ней знаем
    this.level = 0; // 0 спокойно · 1 нас ищут · 2 ведут · 3 захват · 4 ракета
    this.own = { hdgRef: null, altRef: null, turning: false, turnFrom: 0, turnT: -99, steadyT: 0, climbing: false, altFrom: 0, turbOn: false, turbT: 0 };
    this._t = 0;
  }

  // ---------- шина фактов ----------
  post(kind, data = {}, from = null) {
    const f = { kind, data, from: from?.key || from, t: this.G.t };
    this.facts.push(f);
    if (this.facts.length > 120) this.facts.shift();
    for (const fn of this.subs.get(kind) || []) { try { fn(f); } catch (e) { console.error(e); } }
    for (const fn of this.subs.get('*') || []) { try { fn(f); } catch (e) { console.error(e); } }
    return f;
  }
  on(kind, fn) {
    if (!this.subs.has(kind)) this.subs.set(kind, []);
    this.subs.get(kind).push(fn);
  }
  recent(kind, sec, pred = null) {
    for (let i = this.facts.length - 1; i >= 0; i--) {
      const f = this.facts[i];
      if (this.G.t - f.t > sec) return null;
      if (f.kind === kind && (!pred || pred(f))) return f;
    }
    return null;
  }

  // ---------- сила сигнала (то, что слышит РТР) ----------
  // уровень в дБ относительно порога; зависит от мощности, дальности и своей РЭП
  signalDb(tr, calibrated = false) {
    const G = this.G;
    if (tr.active === false && G.t - tr.lastHeard > 12) return null;
    const d = Math.max(5, dist(G.ac.x, G.ac.y, tr.obj.x, tr.obj.y));
    const own = G.sys.ecmActive && G.sys.ok('ecm') ? 0.35 : 1;
    // антенны РТР стоят в носу и в передних кромках: вперёд усиление больше,
    // на траверзе и сзади сигнал слабее — курс меняет то, что мы слышим
    const rel = angDiff(G.ac.hdg, bearing(G.ac.x, G.ac.y, tr.obj.x, tr.obj.y));
    const ant = calibrated ? 0 : -Math.min(10, 9 * (1 - Math.cos(rel * DEG)));
    return DB(tr.em.pwr * own) - 20 * Math.log10(d / 400) + ant + (tr.em.lockOn ? 6 : 0);
  }
  signal(tr) {
    let s = this.sig.get(tr);
    if (!s) { s = { hist: [], trend: 0, db: null, label: '' }; this.sig.set(tr, s); }
    return s;
  }
  strengthText(db) {
    return db == null ? 'нет' : db < 4 ? 'слабый' : db < 10 ? 'устойчивый' : db < 16 ? 'сильный' : 'очень сильный';
  }

  // ---------- воздушная обстановка ----------
  observeAir() {
    const G = this.G, ac = G.ac;
    const seen = new Set();
    const touch = (a, brg, d, err, src) => {
      let r = this.air.get(a);
      if (!r) { r = { a, first: G.t, hist: [], src: new Set(), closure: 0, announced: 0 }; this.air.set(a, r); }
      r.brg = brg; r.d = d; r.err = err; r.src.add(src); r.last = G.t;
      r.side = angDiff(ac.hdg, brg);
      seen.add(a);
    };
    // союзники (ДРЛО, истребители) дают точное место
    for (const p of G.allies.picture.values()) {
      if (p.a.dead) continue;
      touch(p.a, bearing(ac.x, ac.y, p.x, p.y), dist(ac.x, ac.y, p.x, p.y), 2, 'ally');
    }
    // свой ИК-обзор: пеленг точный, дальность — оценка
    for (const i of G.sensors.irs) {
      if (seen.has(i.a)) continue;
      i.a._irsPh ??= Math.random() * 6.28;
      touch(i.a, i.brg, i.d * (1 + Math.sin(G.t * 0.015 + i.a._irsPh) * 0.15), i.d * 0.2, 'irs');
    }
    // СПО: только пеленг
    for (const r of G.sensors.rwr) {
      if (!r.air) continue;
      const tr = G.sensors.tracks.find((t) => t.air && t.active && Math.abs(angDiff(t.brg, r.brg)) < 6);
      const a = tr?.obj;
      if (a && !seen.has(a)) touch(a, r.brg, null, null, 'rwr');
    }
    for (const [a, r] of this.air) {
      if (a.dead || G.t - r.last > 90) { this.air.delete(a); continue; }
      if (!seen.has(a)) continue;
      if (r.d != null) {
        r.hist.push({ t: G.t, d: r.d });
        while (r.hist.length > 2 && G.t - r.hist[0].t > 40) r.hist.shift();
        if (r.hist.length >= 2) {
          const h0 = r.hist[0], h1 = r.hist[r.hist.length - 1];
          if (h1.t - h0.t > 6) r.closure = (h1.d - h0.d) / (h1.t - h0.t);
        }
      }
      r.hostile = a.type === 'fighter' || a.type === 'hunter';
    }
  }

  airThreats() {
    return [...this.air.values()].filter((r) => r.hostile && (r.d == null || r.d < 160)).sort((x, y) => (x.d ?? 999) - (y.d ?? 999));
  }

  // ---------- главный цикл ----------
  update(dt) {
    const G = this.G, ac = G.ac;
    this._t += dt;
    if (this._t < 1) return;
    const step = this._t; this._t = 0;
    // сигналы
    for (const tr of G.sensors.tracks) {
      if (tr.air) continue;
      const s = this.signal(tr);
      const db = this.signalDb(tr);
      s.db = db;
      s.cal = this.signalDb(tr, true); // без диаграммы своих антенн — для тренда
      if (db == null) continue;
      if (!s.hist.length || G.t - s.hist[s.hist.length - 1].t >= 4) {
        s.hist.push({ t: G.t, db: s.cal });
        while (s.hist.length > 2 && G.t - s.hist[0].t > 50) s.hist.shift();
        const h0 = s.hist[0], h1 = s.hist[s.hist.length - 1];
        s.trend = h1.t - h0.t > 15 ? (h1.db - h0.db) / (h1.t - h0.t) * 60 : 0; // дБ в минуту
      }
    }
    this.observeAir();
    // свой самолёт: манёвры, высота, болтанка (на взлёте не отслеживаем)
    const o = this.own;
    if (ac.phase !== 'cruise') { o.hdgRef = null; return; }
    if (o.hdgRef == null) { o.hdgRef = ac.hdg; o.altRef = ac.altFt; }
    const dh = Math.abs(angDiff(o.hdgRef, ac.hdg));
    if (!o.turning && dh > 12 && Math.abs(ac.bank) > 6) { o.turning = true; o.turnFrom = o.hdgRef; o.turnT = G.t; this.post('own.turn', { from: o.hdgRef }); }
    if (o.turning) {
      if (Math.abs(ac.bank) < 3) o.steadyT += step; else o.steadyT = 0;
      if (o.steadyT > 12) { o.turning = false; o.steadyT = 0; this.post('own.steady', { from: o.turnFrom, to: ac.hdg, dur: G.t - o.turnT }); o.hdgRef = ac.hdg; }
    } else if (Math.abs(ac.bank) < 3) o.hdgRef = o.hdgRef + angDiff(o.hdgRef, ac.hdg) * 0.05;
    const da = ac.altFt - o.altRef;
    if (!o.climbing && Math.abs(ac.vsFpm) > 700 && Math.abs(da) > 800) { o.climbing = true; o.altFrom = o.altRef; this.post('own.altStart', { from: o.altRef, to: ac.ap.alt, up: ac.vsFpm > 0 }); }
    if (o.climbing && Math.abs(ac.vsFpm) < 250) { o.climbing = false; this.post('own.alt', { from: o.altFrom, to: ac.altFt }); o.altRef = ac.altFt; }
    if (!o.climbing && Math.abs(ac.vsFpm) < 250) o.altRef += (ac.altFt - o.altRef) * 0.1;
    const turb = ac.turb > 0.28;
    if (turb !== o.turbOn) { o.turbT += step; if (o.turbT > 6) { o.turbOn = turb; o.turbT = 0; this.post(turb ? 'own.turbOn' : 'own.turbOff', { k: ac.turb }); } }
    else o.turbT = 0;
    // общий уровень опасности
    const locks = G.sensors.rwr.filter((r) => r.lock).length;
    const missiles = G.combat.threatToUs().filter((m) => m.warned).length;
    const tracked = G.sensors.rwr.some((r) => r.type === 'fc' || r.air);
    const searched = G.sensors.rwr.length > 0;
    const prev = this.level;
    this.level = missiles ? 4 : locks ? 3 : tracked ? 2 : searched ? 1 : 0;
    if (this.level !== prev) this.post('danger', { level: this.level, prev });
  }

  // Что каждый видит со своего места (для интерфейса и докладов)
  view(role) {
    const G = this.G;
    if (role === 'recon') {
      const tr = G.sensors.mostInteresting();
      return tr ? `${tr.id}: ${this.strengthText(this.signal(tr).db)} сигнал, ${tr.classText}` : 'Эфир фоновый';
    }
    if (role === 'combat') {
      const a = this.airThreats()[0];
      const lv = ['угроз нет', 'нас облучают обзорные РЛС', 'нас сопровождают', 'ЗАХВАТ', 'РАКЕТА'][this.level];
      return a ? `${lv}; воздух: ${a.d != null ? Math.round(a.d) + ' км' : 'пеленг ' + Math.round(a.brg) + '°'}${a.closure < -0.05 ? ', сближается' : ''}` : lv[0].toUpperCase() + lv.slice(1);
    }
    const ac = G.ac;
    return `Курс ${Math.round(ac.hdg)}°, ${Math.round(ac.altFt / 100) * 100} фт, M${ac.mach.toFixed(2)}${ac.turb > 0.28 ? ', болтанка' : ''}`;
  }
}

export { clamp };
