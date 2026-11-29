// База разведданных: контакты, слияние данных разных сенсоров, классификация,
// журнал активности, доклады командованию.
import { clamp, dist, fromBearing, rnd } from '../core/util.js';
import { KINDS } from './catalog.js';

const SENSOR_GROUP = { esm: 'РТР', elint: 'РТР', comint: 'РП', sar: 'РСА', eo: 'ОПТ', lorop: 'ОПТ', flir: 'ТПВ' };
export const SENSOR_NAMES = { esm: 'пеленгация', elint: 'анализ сигнала', comint: 'перехват', sar: 'РСА', eo: 'оптика', lorop: 'ЛОРОП', flir: 'тепловизор' };

let cNo = 1;

export class Intel {
  constructor(G, prior = null) {
    this.G = G;
    this.contacts = [];
    this.byObj = new Map();
    this.prior = prior || {}; // objId -> {kind, x, y} из прошлых вылетов
    this.reports = []; // история передач
    this.pendingTx = null;
    this.activityMissed = 0;
    this.activitySeen = 0;
    cNo = 1;
  }

  get(o) { return this.byObj.get(o); }

  ensure(o, x, y, err) {
    let c = this.byObj.get(o);
    if (!c) {
      c = {
        id: `Ц-${String(cNo++).padStart(2, '0')}`, obj: o, x, y, err,
        src: {}, ev: [], scores: {}, decoy: 0, best: null, conf: 0, confirmed: false,
        mark: null, reported: false, reportedAt: null, reportedConf: 0, first: this.G.t, last: this.G.t,
        activity: [], isNew: !this.prior[o.id], watchTime: 0, place: this.G.world.placeName(x, y),
      };
      this.contacts.push(c);
      this.byObj.set(o, c);
      this.G.bus.emit('contactNew', c);
    }
    return c;
  }

  fromEsm(tr) {
    if (tr.air) return;
    const f = tr.fix;
    const c = this.ensure(tr.obj, f.x, f.y, f.errMaj);
    c.track = tr;
    if (c.err > 0.12) { // если не было точной засечки по снимку
      c.x = f.x; c.y = f.y; c.err = f.errMaj;
    }
    if (!c.src.esm) {
      c.src.esm = true;
      this.addEv(c, 'esm', `источник ${tr.id} засечён пеленгацией, ${tr.classText}`);
    }
    c.last = this.G.t;
    this.classify(c);
  }

  addEvidence(o, sensor, text, opt = {}) {
    const G = this.G;
    let c = this.byObj.get(o);
    if (!c) {
      if (opt.exact) c = this.ensure(o, o.x + G.r.gauss() * 0.04, o.y + G.r.gauss() * 0.04, 0.08);
      else if (opt.approx) {
        const d = dist(opt.approx.own.x, opt.approx.own.y, o.x, o.y) * (1 + G.r.gauss() * 0.3);
        const p = fromBearing(opt.approx.own.x, opt.approx.own.y, opt.approx.brg, Math.max(10, d));
        const e = Math.max(8, d * 0.4, dist(p.x, p.y, o.x, o.y) * 1.25);
        c = this.ensure(o, p.x, p.y, e);
      } else return null;
    }
    if (opt.exact && c.err > 0.1) { c.x = o.x + G.r.gauss() * 0.04; c.y = o.y + G.r.gauss() * 0.04; c.err = 0.08; }
    c.src[sensor] = true;
    if (opt.kindHint) c.scores[opt.kindHint] = (c.scores[opt.kindHint] || 0) + (opt.w ?? 0.5);
    if (opt.decoy) c.decoy = clamp(c.decoy + opt.decoy, -1, 1.5);
    this.addEv(c, sensor, text);
    c.last = G.t;
    this.classify(c);
    return c;
  }

  addEv(c, sensor, text) {
    const last = c.ev[c.ev.length - 1];
    if (last && last.s === sensor && last.text === text) { last.n = (last.n || 1) + 1; last.t = this.G.t; return; }
    c.ev.push({ s: sensor, text, t: this.G.t, clock: this.G.weather.clock });
    if (c.ev.length > 30) c.ev.shift();
  }

  groups(c) {
    return new Set(Object.keys(c.src).map((s) => SENSOR_GROUP[s]));
  }

  classify(c) {
    const was = c.confirmed;
    const wasBest = c.best;
    let tot = 0, best = null, bv = 0;
    for (const [k, v] of Object.entries(c.scores)) {
      tot += v;
      if (v > bv) { bv = v; best = k; }
    }
    const ng = this.groups(c).size;
    if (c.decoy >= 0.6) {
      c.best = 'decoy';
      c.conf = clamp(0.5 + c.decoy * 0.35 + (ng - 1) * 0.08, 0, 0.98);
    } else if (best) {
      c.best = best;
      c.conf = clamp((bv / Math.max(tot, 0.01)) * (0.45 + 0.2 * ng) * clamp(0.6 + bv * 0.4, 0, 1) - Math.max(0, c.decoy) * 0.4, 0.05, 0.97);
    } else {
      c.best = null; c.conf = 0.1;
    }
    if (this.G.sys.ok('aia') && c.best && c.best !== 'decoy') c.conf = clamp(c.conf + 0.06, 0, 0.98);
    c.confirmed = ng >= 2 && c.conf >= 0.7;
    if (c.confirmed && !was) this.G.bus.emit('contactConfirmed', c);
    if (c.best !== wasBest && wasBest) this.G.bus.emit('contactReclass', c);
  }

  // Ярлык для отображения (только то, что известно экипажу)
  label(c) {
    if (c.mark === 'decoy' || (c.best === 'decoy' && c.conf > 0.6)) return 'ЛОЖНАЯ ЦЕЛЬ';
    if (!c.best) return c.track ? c.track.classText : 'неизвестный объект';
    const k = KINDS[c.best];
    if (!k) return 'неизвестный объект';
    return c.conf > 0.55 ? k.name : `вероятно: ${k.short}`;
  }
  short(c) {
    if (c.mark === 'decoy' || (c.best === 'decoy' && c.conf > 0.6)) return 'ЛОЖН';
    if (!c.best || c.conf < 0.3) return '???';
    return KINDS[c.best]?.short || '???';
  }
  threatOf(c) {
    if (!c.best || c.best === 'decoy' || c.mark === 'decoy') return null;
    return KINDS[c.best]?.threat || null;
  }

  mark(c, m) {
    c.mark = m;
    if (m === 'decoy') { c.decoy = Math.max(c.decoy, 0.7); }
    if (m === 'real') { c.decoy = Math.min(c.decoy, 0); }
    this.classify(c);
  }

  logActivity(o, text, sensor) {
    const c = this.byObj.get(o);
    if (!c) return;
    const G = this.G;
    const item = text || this.nextTimelineText(o);
    if (!item) return;
    if (c.activity.some((a) => a.text === item && G.t - a.t < 120)) return;
    c.activity.push({ t: G.t, clock: G.weather.clock, text: item, s: sensor });
    this.activitySeen++;
    G.bus.emit('activity', { c, text: item, sensor });
  }
  nextTimelineText(o) {
    if (!o.timeline) return null;
    const ev = o.timeline.filter((e) => e.done && !e.logged).pop();
    if (!ev) return null;
    ev.logged = true;
    return ev.text;
  }

  // Наблюдение за событиями на объектах (смены, взлёты, колонны)
  update(dt) {
    const G = this.G;
    for (const o of G.objects) {
      if (!o.timeline) continue;
      for (const ev of o.timeline) {
        if (ev.done || G.t < ev.t) continue;
        ev.done = true;
        if (ev.fx) ev.fx(G, o);
        const c = this.byObj.get(o);
        const seen = this.canObserve(o, ev.via);
        if (seen && c) {
          ev.logged = true;
          c.activity.push({ t: G.t, clock: G.weather.clock, text: ev.text, s: seen });
          this.activitySeen++;
          G.bus.emit('activity', { c, text: ev.text, sensor: seen });
        } else this.activityMissed++;
      }
    }
    // Передача доклада
    if (this.pendingTx) {
      const p = this.pendingTx;
      p.t -= dt;
      if (p.method === 'satcom' && !G.sys.ok('satcom')) { this.failTx('отказ спутниковой связи'); return; }
      if (p.t <= 0) this.completeTx();
    }
  }

  canObserve(o, via = []) {
    const G = this.G, ac = G.ac, s = G.sensors;
    const d = dist(ac.x, ac.y, o.x, o.y);
    const c = this.byObj.get(o);
    for (const v of via) {
      if ((v === 'eo' || v === 'flir') && c && s.watch === c) {
        if (v === 'eo' && G.weather.opticalQuality(ac.x, ac.y, ac.altFt, o.x, o.y) > 0.35 && d < s.rangeOf('lorop')) return 'lorop';
        if (v === 'flir' && d < s.rangeOf('flir')) return 'flir';
      }
      if (v === 'sar' && s.tasks.some((t) => t.type === 'sar' && dist(t.x, t.y, o.x, o.y) < t.r + 2)) return 'sar';
      if (v === 'comint' && G.sys.ok('comint') && d < 260 && rnd() < 0.6) return 'comint';
      if (v === 'esm' && c && c.track && c.track.active) return 'esm';
    }
    return null;
  }

  // ---------- доклады ----------
  unreported() {
    return this.contacts.filter((c) => !c.dropped && (!c.reported || c.conf - c.reportedConf > 0.15 || (c.activity.length > (c.reportedAct || 0))));
  }

  relayAvailable() {
    const aw = this.G.allies.flights.find((f) => f.role === 'awacs' && !f.lost);
    if (!aw || !this.G.sys.ok('comms')) return null;
    const d = dist(this.G.ac.x, this.G.ac.y, aw.x, aw.y);
    return d < 380 ? aw : null;
  }

  startReport(method = 'auto') {
    const G = this.G;
    if (this.pendingTx) return { ok: false, why: 'передача уже идёт' };
    const list = this.unreported();
    if (!list.length) return { ok: false, why: 'нет новых данных для передачи' };
    let m = method;
    const relay = this.relayAvailable();
    if (m === 'auto') m = relay ? 'relay' : 'satcom';
    if (m === 'relay' && !relay) return { ok: false, why: 'ДРЛО вне зоны прямой связи' };
    if (m === 'satcom' && !G.sys.ok('satcom')) return { ok: false, why: 'спутниковая связь недоступна' };
    if (m === 'satcom' && G.sys.emcon >= 2) return { ok: false, why: 'включено радиомолчание' };
    const dur = (m === 'satcom' ? 5 : 3) + list.length * (m === 'satcom' ? 0.9 : 0.5) * (G.career.up.satlpi ? 0.6 : 1);
    this.pendingTx = { method: m, t: dur, dur, list, relay };
    if (m === 'satcom') G.sys.satTx = dur;
    else G.comms.losTx = dur;
    G.bus.emit('txStart', this.pendingTx);
    return { ok: true, method: m, dur, n: list.length };
  }

  failTx(why) {
    const p = this.pendingTx;
    this.pendingTx = null;
    this.G.sys.satTx = 0;
    this.G.bus.emit('txFail', { why, p });
  }

  completeTx() {
    const G = this.G, p = this.pendingTx;
    this.pendingTx = null;
    for (const c of p.list) {
      c.reported = true; c.reportedAt = G.t; c.reportedConf = c.conf; c.reportedAct = c.activity.length;
    }
    this.reports.push({ t: G.t, n: p.list.length, method: p.method, ids: p.list.map((c) => c.id) });
    G.bus.emit('txDone', p);
  }

  // Снимок разведкарты для сохранения (для «поиска изменений»)
  snapshot() {
    const out = {};
    for (const c of this.contacts) {
      if (c.dropped || !c.obj.persistent) continue;
      if (c.conf < 0.4 && c.err > 3) continue;
      out[c.obj.id] = { kind: c.best || c.obj.kind, x: c.x, y: c.y };
    }
    return out;
  }
}
