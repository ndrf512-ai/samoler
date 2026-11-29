// Союзные экипажи. У каждого — свой ИИ, характер и доверие к игроку.
// Они сами выбирают позицию, докладывают, прикрывают и запрашивают решения.
import { clamp, dist, bearing, angDiff, norm360, fromBearing, rnd, pickOne, DEG, approach, sectorName, plural, uid } from '../core/util.js';
import { borderY, isEnemy, HOME } from '../world/world.js';

export const CREW_DEFS = {
  sokol1: { call: 'Сокол-1', role: 'fighter', name: 'майор Лебедев', style: 'veteran', pair: 'sokol', lead: true, exp: 0.9, init: 0.7, caution: 0.5, literal: 0.2, desc: 'опытный ведущий, понимает с полуслова, сам принимает решения' },
  sokol2: { call: 'Сокол-2', role: 'fighter', name: 'капитан Ершова', style: 'literal', pair: 'sokol', exp: 0.55, init: 0.2, caution: 0.85, literal: 0.95, desc: 'осторожная и дисциплинированная, выполняет приказы буквально' },
  grom1: { call: 'Гром-1', role: 'fighter', name: 'капитан Рябов', style: 'aggressive', pair: 'grom', lead: true, exp: 0.65, init: 0.95, caution: 0.15, literal: 0.3, desc: 'агрессивный и инициативный, иногда слишком рискует' },
  grom2: { call: 'Гром-2', role: 'fighter', name: 'старлей Тимофеев', style: 'aggressive', pair: 'grom', exp: 0.45, init: 0.8, caution: 0.25, literal: 0.4, desc: 'горячий ведомый, рвётся в бой за ведущим' },
  oko: { call: 'Око', role: 'awacs', name: 'экипаж ДРЛО', style: 'calm', exp: 0.85, init: 0.6, caution: 0.7, literal: 0.5, desc: 'самолёт ДРЛО: видит воздушную обстановку на сотни километров, ретранслирует связь' },
  shepot: { call: 'Шёпот', role: 'ew', name: 'экипаж РЭБ', style: 'tech', exp: 0.75, init: 0.5, caution: 0.75, literal: 0.6, desc: 'постановщик помех: глушит РЛС противника в выбранном секторе' },
  kolodets: { call: 'Колодец', role: 'tanker', name: 'экипаж заправщика', style: 'tanker', exp: 0.7, init: 0.4, caution: 0.9, literal: 0.6, desc: 'заправщик в своём воздушном пространстве' },
  ten2: { call: 'Тень-2', role: 'stealth', name: 'экипаж «Сирин-2»', style: 'ghost', exp: 0.9, init: 0.75, caution: 0.6, literal: 0.3, desc: 'второй секретный самолёт: совместная пеленгация, отвлечение противника' },
};

const T = {
  ack: {
    veteran: ['Понял тебя, Сирин.', 'Принял. Сделаем.', 'Понял, работаем.'],
    literal: ['Принято.', 'Принято, выполняю.', 'Есть.'],
    aggressive: ['Понял! Работаем!', 'Есть! Уже иду.', 'Принял, сделаем красиво.'],
    calm: ['Око принял.', 'Принято, Сирин.'],
    tech: ['Шёпот принял.', 'Принято, настраиваюсь.'],
    tanker: ['Колодец принял.', 'Принято, ждём.'],
    ghost: ['Тень-2, понял.', 'Принял, брат.'],
  },
  nothing: {
    veteran: ['В моём секторе чисто.', 'Пока тихо, смотрю.'],
    literal: ['Целей не наблюдаю.', 'В секторе ответственности целей нет.'],
    aggressive: ['Пусто. Скучно даже.', 'Никого. Попрятались.'],
    calm: ['Воздушных целей не наблюдаю.', 'Чисто.'],
    tech: ['Активных РЛС в секторе немного, ничего необычного.'],
    tanker: ['У нас всё спокойно.'],
    ghost: ['У меня тихо.'],
  },
  confused: {
    veteran: ['Не совсем понял, Сирин. Уточни, что нужно?'],
    literal: ['Не понял приказ. Повторите.', 'Приказ неясен. Прошу уточнить.'],
    aggressive: ['Чего? Повтори, не расслышал.'],
    calm: ['Око: повторите, не понял.'],
    tech: ['Шёпот: уточните задачу.'],
    tanker: ['Колодец: не понял, повторите.'],
    ghost: ['Повтори, Сирин.'],
  },
};
const say3 = (style, key) => pickOne(T[key][style] || T[key].literal);

let groupNo = 1;

export class Allies {
  constructor(G, crews, pkg) {
    this.G = G;
    this.crews = crews; // постоянные экипажи из карьеры
    this.flights = [];
    this.picture = new Map(); // известные союзникам воздушные цели противника
    this.groups = new Map(); // id группы противника -> метка
    this.lastGroup = null; // о ком говорили последним
    groupNo = 1;
    const ac = G.ac;
    for (const key of pkg) {
      const def = CREW_DEFS[key];
      if (!def) continue;
      const crew = crews[key];
      if (crew && crew.lost) continue;
      const f = this.makeFlight(key, def, crew);
      this.flights.push(f);
    }
    // пары
    for (const f of this.flights) {
      if (f.def.pair && !f.def.lead) f.wing = this.flights.find((g) => g.def.pair === f.def.pair && g.def.lead) || null;
    }
    this.place(ac);
  }

  makeFlight(key, def, crew) {
    return {
      key, def, call: def.call, role: def.role, style: def.style, crew,
      x: 0, y: 0, altFt: 30000, hdg: 0, speed: 0.24,
      fuel: def.role === 'fighter' ? 9000 : 30000, missiles: def.role === 'fighter' ? 6 : 0,
      hp: 1, lost: false, radarOn: def.role === 'fighter' || def.role === 'awacs', jamming: false, jamSector: null,
      dir: this.defaultDirective(def), roe: 'defensive', pending: null, lastReport: -999, lastSaid: -999,
      engaged: null, shotCd: 0, evadeT: 0, rtbReason: null, seen: new Set(),
    };
  }

  defaultDirective(def) {
    if (def.role === 'fighter') return { type: 'cover' };
    if (def.role === 'awacs') return { type: 'station', x: 300, y: 120, r: 30 };
    if (def.role === 'ew') return { type: 'station', x: 360, y: 135, r: 20 };
    if (def.role === 'tanker') return { type: 'station', x: 220, y: 90, r: 25 };
    if (def.role === 'stealth') return { type: 'baseline', dist: 70 };
    return { type: 'hold' };
  }

  place(ac) {
    for (const f of this.flights) {
      const d = f.def;
      if (d.role === 'fighter') {
        const side = d.lead ? -1 : 1;
        const p = fromBearing(ac.x, ac.y, ac.hdg + 180 + side * 25, d.pair === 'grom' ? 22 : 14);
        Object.assign(f, { x: p.x, y: p.y, altFt: 34000, hdg: ac.hdg });
      } else if (d.role === 'awacs') {
        f.dir.x = clamp(ac.x, 120, 520); f.dir.y = borderY(f.dir.x) - 85;
        Object.assign(f, { x: f.dir.x, y: f.dir.y, altFt: 33000, speed: 0.2 });
      } else if (d.role === 'ew') {
        f.dir.x = clamp(ac.x + 60, 120, 560); f.dir.y = borderY(f.dir.x) - 45;
        Object.assign(f, { x: f.dir.x, y: f.dir.y, altFt: 36000, speed: 0.22 });
      } else if (d.role === 'tanker') {
        f.dir.x = clamp(ac.x - 40, 120, 500); f.dir.y = borderY(f.dir.x) - 110;
        Object.assign(f, { x: f.dir.x, y: f.dir.y, altFt: 28000, speed: 0.2 });
      } else if (d.role === 'stealth') {
        const p = fromBearing(ac.x, ac.y, ac.hdg + 90, 60);
        Object.assign(f, { x: p.x, y: p.y, altFt: 60000, hdg: ac.hdg, speed: 0.25, radarOn: false });
      }
    }
  }

  get(callOrKey) { return this.flights.find((f) => f.key === callOrKey || f.call === callOrKey); }
  alive() { return this.flights.filter((f) => !f.lost); }

  // ---------- общая картина ----------
  labelGroup(gid) {
    if (!this.groups.has(gid)) this.groups.set(gid, { label: `группа ${groupNo++}`, first: this.G.t });
    return this.groups.get(gid).label;
  }
  // падежи: 'r' — родительный, 'd' — дательный, 'v' — винительный, 't' — творительный
  gcase(gid, c) {
    const l = this.labelGroup(gid);
    const end = { r: 'группы', d: 'группе', v: 'группу', t: 'группой' }[c];
    return end ? l.replace('группа', end) : l;
  }

  updatePicture(dt) {
    const G = this.G;
    for (const a of G.enemy.air) {
      if (a.dead) { this.picture.delete(a); continue; }
      let seenBy = null;
      for (const f of this.flights) {
        if (f.lost || !f.radarOn) continue;
        const d = dist(f.x, f.y, a.x, a.y);
        const R = f.role === 'awacs' ? 330 : f.role === 'fighter' ? 130 : 0;
        if (d < R && (f.role === 'awacs' || Math.abs(angDiff(f.hdg, bearing(f.x, f.y, a.x, a.y))) < 70)) { seenBy = f; break; }
      }
      // наши ИК-средства тоже дают картину
      if (!seenBy && G.sensors.irs.some((i) => i.a === a)) seenBy = 'irs';
      if (seenBy) {
        const isNew = !this.picture.has(a);
        const p = this.picture.get(a) || { a, first: G.t, ident: false };
        Object.assign(p, { x: a.x, y: a.y, alt: a.altFt, hdg: a.hdg, t: G.t, by: seenBy });
        if (!p.ident && G.t - p.first > 25) p.ident = true;
        this.picture.set(a, p);
        if (isNew && seenBy !== 'irs') this.onNewContact(a, seenBy);
      } else if (this.picture.has(a) && G.t - this.picture.get(a).t > 60) this.picture.delete(a);
    }
  }

  groupContacts(gid) { return [...this.picture.values()].filter((p) => p.a.group === gid || (!p.a.group && p.a.id === gid)); }

  onNewContact(a, by) {
    const G = this.G, ac = G.ac;
    const gid = a.group || a.id;
    if (by.seen.has(gid)) return;
    for (const f of this.flights) f.seen.add(gid);
    const members = G.enemy.air.filter((x) => !x.dead && (x.group || x.id) === gid);
    const label = this.labelGroup(gid);
    this.lastGroup = gid;
    const brg = Math.round(bearing(ac.x, ac.y, a.x, a.y));
    const d = Math.round(dist(ac.x, ac.y, a.x, a.y));
    const n = members.length;
    const tp = a.type === 'awacs' ? ', по характеру — ДРЛО' : a.type === 'hunter' ? ', тип не определён, очень быстрые' : '';
    const crs = Math.round(a.hdg);
    this.radio(by, `${n === 1 ? 'Одиночная воздушная цель' : `${n} ${plural(n, 'воздушная цель', 'воздушные цели', 'воздушных целей')}`}, азимут ${brg} от тебя, дальность ${d}, высота ${Math.round(a.altFt / 1000)}, курс ${crs}${tp}. Обозначаю — ${label}.`);
  }

  // ---------- главный цикл ----------
  update(dt) {
    const G = this.G;
    this.updatePicture(dt);
    for (const f of this.flights) {
      if (f.lost) continue;
      f.shotCd = Math.max(0, f.shotCd - dt);
      f.fuel -= dt * (f.ab ? 4 : 1);
      if (f.role === 'fighter' && f.fuel < 1500 && f.dir.type !== 'rtb') {
        f.dir = { type: 'rtb' };
        this.radio(f, 'Топливо на исходе. Ухожу на базу. Сирин, прости — дальше без меня.');
      }
      this.think(f, dt);
      this.move(f, dt);
      if (f.pending) {
        f.pending.t -= dt;
        if (f.pending.t <= 0) this.timeoutQuestion(f);
      }
    }
  }

  // Желаемая точка для экипажа
  think(f, dt) {
    const G = this.G, ac = G.ac;
    const d = f.dir;
    let tx = f.x, ty = f.y, talt = f.altFt;
    const threats = this.threatsTo(ac.x, ac.y, 110);
    // Авто-реакция на угрозу в зависимости от характера
    if (f.role === 'fighter' && !f.wing) this.fighterInitiative(f, threats);

    switch (d.type) {
      case 'cover': {
        // держим «ворота» отхода на границе, ближе к самолёту
        const gx = clamp(ac.x, 60, 600);
        const gy = borderY(gx) - 15;
        const deep = ac.y - borderY(ac.x);
        const p = deep > 40 ? { x: gx + (f.def.lead ? -12 : 12), y: gy } : fromBearing(ac.x, ac.y, ac.hdg + 180 + (f.def.lead ? -30 : 30), 16);
        tx = p.x; ty = p.y; talt = 36000;
        break;
      }
      case 'escort': {
        const p = fromBearing(ac.x, ac.y, ac.hdg + 180 + (f.def.lead || !f.wing ? -35 : 35), d.dist || 12);
        tx = p.x; ty = p.y; talt = Math.min(48000, ac.altFt - 4000);
        break;
      }
      case 'screen': {
        // встать между нами и сектором/группой
        let b = d.brg;
        const grp = d.group ? this.groupContacts(d.group) : [];
        if (grp.length) b = bearing(ac.x, ac.y, grp[0].x, grp[0].y);
        const sd = d.dist || 30;
        const p = fromBearing(ac.x, ac.y, (b ?? ac.hdg) + (f.def.lead || !f.wing ? -6 : 6), sd);
        tx = p.x; ty = p.y; talt = 42000;
        // не дать приблизиться: если группа ближе к нам, чем мы — идём навстречу
        if (grp.length && d.keepAway) {
          const gd = dist(ac.x, ac.y, grp[0].x, grp[0].y);
          if (gd < (d.min || 45)) { tx = grp[0].x; ty = grp[0].y; f.ab = true; } else f.ab = false;
        }
        break;
      }
      case 'watch': {
        const grp = this.groupContacts(d.group);
        if (!grp.length) { if (G.t - (d.lostT ||= G.t) > 60) { this.radio(f, 'Цели потеряны. Возвращаюсь к прикрытию.'); f.dir = { type: 'cover' }; } break; }
        d.lostT = 0;
        const g = grp[0];
        const p = fromBearing(g.x, g.y, bearing(g.x, g.y, f.x, f.y), d.dist || 35);
        tx = p.x; ty = p.y; talt = Math.max(30000, g.alt);
        // докладываем об изменениях курса
        if (d.lastHdg != null && Math.abs(angDiff(d.lastHdg, g.hdg)) > 35 && G.t - f.lastReport > 25) {
          f.lastReport = G.t;
          const toUs = Math.abs(angDiff(g.hdg, bearing(g.x, g.y, ac.x, ac.y))) < 40;
          this.radio(f, `${this.groups.get(d.group)?.label || 'Цели'} сменили курс на ${Math.round(g.hdg)}${toUs ? ' — в твою сторону' : ''}.`);
        }
        d.lastHdg = g.hdg;
        break;
      }
      case 'investigate': {
        tx = d.x; ty = d.y; talt = 38000;
        if (dist(f.x, f.y, d.x, d.y) < 12) {
          const found = [...this.picture.values()].filter((p) => dist(p.x, p.y, d.x, d.y) < 90);
          if (found.length) this.radio(f, `В районе осмотра: ${found.length} ${plural(found.length, 'цель', 'цели', 'целей')}. Ближайшая — азимут ${Math.round(bearing(f.x, f.y, found[0].x, found[0].y))}, высота ${Math.round(found[0].alt / 1000)}.`);
          else this.radio(f, say3(f.style, 'nothing') + ' Возвращаюсь.');
          f.dir = d.prev || { type: 'cover' };
        }
        break;
      }
      case 'intercept': {
        const grp = this.groupContacts(d.group);
        if (!grp.length) { this.radio(f, 'Цели ушли с радара. Возвращаюсь.'); f.dir = { type: 'cover' }; break; }
        tx = grp[0].x; ty = grp[0].y; talt = Math.max(30000, grp[0].alt); f.ab = true;
        break;
      }
      case 'hold': case 'station': {
        const cx = d.x ?? f.x, cy = d.y ?? f.y, r = d.r || 20;
        const ang = G.t * (f.speed / r) + (f.key.length);
        tx = cx + Math.cos(ang) * r; ty = cy + Math.sin(ang) * r;
        talt = f.role === 'awacs' ? 33000 : f.role === 'tanker' ? 28000 : f.altFt;
        if (f.role === 'ew' && f.jamSector == null && G.enemy.tier >= 2 && f.style === 'tech' && G.t - f.lastSaid > 60) {
          // РЭБ сама предлагает помощь
          this.ask(f, `Сирин, вижу рост активности РЛС противника. Начать постановку помех в направлении ${sectorName(bearing(f.x, f.y, ac.x, ac.y))}? Это выдаст наше присутствие.`,
            () => this.startJam(f, bearing(f.x, f.y, ac.x, ac.y)), () => this.radio(f, 'Понял, молчу.'), 45, false);
        }
        break;
      }
      case 'corridor': {
        if (f.role === 'ew') { const b = bearing(f.x, f.y, ac.x, ac.y); if (!f.jamming || Math.abs(angDiff(f.jamSector, b)) > 20) this.startJam(f, b, true); tx = f.dir.x ?? f.x; ty = (f.dir.y ?? f.y); }
        else if (f.role === 'fighter') { const p = fromBearing(ac.x, ac.y, ac.hdg + (f.def.lead ? 30 : -30), 18); tx = p.x; ty = p.y; talt = 40000; }
        break;
      }
      case 'rendezvous': {
        tx = (ac.x + HOME.x) / 2; ty = borderY(tx) - 60; talt = 28000;
        if (dist(ac.x, ac.y, f.x, f.y) < 6 && G.ac.altFt < 35000) this.G.copilot.refuelAvailable(f);
        break;
      }
      case 'baseline': {
        const p = fromBearing(ac.x, ac.y, ac.hdg + 90 * (d.side || 1), d.dist || 70);
        tx = p.x; ty = p.y; talt = 60000;
        break;
      }
      case 'decoy': {
        tx = d.x; ty = d.y; talt = 55000; f.radarOn = true;
        if (rnd() < dt * 0.05) G.enemy.report(f.x, f.y, 3, 2.5, 'Тень-2 (приманка)');
        break;
      }
      case 'rtb': default: {
        tx = HOME.x; ty = HOME.y; talt = 25000;
        if (dist(f.x, f.y, tx, ty) < 8) f.home = true;
        break;
      }
    }
    // уклонение от ракет
    if (f.evadeT > 0) {
      f.evadeT -= dt;
      const p = fromBearing(f.x, f.y, f.hdg + 100 * (f.def.lead ? 1 : -1), 10);
      tx = p.x; ty = p.y;
    }
    f.tx = tx; f.ty = ty; f.talt = talt;
  }

  move(f, dt) {
    const want = bearing(f.x, f.y, f.tx, f.ty);
    const dd = dist(f.x, f.y, f.tx, f.ty);
    const rate = f.role === 'fighter' ? 5 : 1.6;
    f.hdg = norm360(f.hdg + clamp(angDiff(f.hdg, want), -rate * dt, rate * dt));
    f.altFt = approach(f.altFt, f.talt, dt * 150);
    const base = f.role === 'fighter' ? 0.25 : f.role === 'stealth' ? 0.25 : 0.2;
    let sp = base * (f.ab ? 1.5 : 1);
    if (dd < 3 && f.role !== 'fighter') sp *= 0.9;
    if (dd < 2 && f.dir.type === 'escort') sp = this.G.ac.gs || sp;
    f.speed = sp;
    f.x += Math.sin(f.hdg * DEG) * sp * dt;
    f.y += Math.cos(f.hdg * DEG) * sp * dt;
    if (f.home) { f.lost = false; f.gone = true; }
  }

  threatsTo(x, y, r) {
    return [...this.picture.values()].filter((p) => (p.a.type === 'fighter' || p.a.type === 'hunter') && dist(p.x, p.y, x, y) < r);
  }

  // Инициатива ведущих пар в зависимости от характера
  fighterInitiative(f, threats) {
    const G = this.G, ac = G.ac;
    if (!threats.length || f.dir.type === 'intercept' || f.dir.type === 'rtb') return;
    const th = threats.sort((a, b) => dist(a.x, a.y, ac.x, ac.y) - dist(b.x, b.y, ac.x, ac.y))[0];
    const gid = th.a.group || th.a.id;
    const d = dist(th.x, th.y, ac.x, ac.y);
    const closing = Math.abs(angDiff(th.hdg, bearing(th.x, th.y, ac.x, ac.y))) < 50;
    const label = this.labelGroup(gid);
    this.lastGroup = gid;
    if (f.handled === gid) return;
    const pers = f.def;
    if (d < 85 && closing) {
      f.handled = gid;
      if (pers.style === 'veteran') {
        if (f.roe === 'free') { this.order(f, { type: 'intercept', group: gid }); this.radio(f, `${label[0].toUpperCase() + label.slice(1)} идёт на тебя. Перехватываю.`); }
        else {
          this.order(f, { type: 'screen', group: gid, dist: 28, keepAway: true, min: 50 });
          this.radio(f, `${label[0].toUpperCase() + label.slice(1)} сближается с тобой, ${Math.round(d)} километров. Встаю между вами, огонь без команды не открываю.`);
          this.ask(f, `Сирин, если не отвернут — разрешаешь работать по ${this.gcase(gid, 'd')}?`, () => { f.roe = 'free'; this.order(f, { type: 'intercept', group: gid }); this.radio(f, 'Принял, работаю.'); }, () => this.radio(f, 'Понял, только отжимаю.'), 35, false);
        }
      } else if (pers.style === 'aggressive') {
        if (f.roe === 'hold') {
          this.ask(f, `${label[0].toUpperCase() + label.slice(1)} на ${Math.round(d)} км и сближается! Разреши атаку, сейчас самый момент!`, () => { f.roe = 'free'; this.order(f, { type: 'intercept', group: gid }); this.radio(f, 'Наконец-то! Атакую!'); }, () => { this.order(f, { type: 'screen', group: gid, dist: 25, keepAway: true }); this.radio(f, 'Эх... понял, только отгоняю.'); }, 25, true);
        } else {
          this.order(f, { type: 'intercept', group: gid });
          this.radio(f, `Вижу ${this.gcase(gid, 'v')}! Иду на перехват!`);
        }
      } else {
        this.ask(f, `${label[0].toUpperCase() + label.slice(1)}: дальность до Сирина ${Math.round(d)} км, сближается. Прошу указаний: перехват или прикрытие?`, () => { this.order(f, { type: 'screen', group: gid, dist: 30, keepAway: true }); this.radio(f, 'Принято. Прикрываю.'); }, () => this.radio(f, 'Принято. Остаюсь на месте.'), 30, true);
      }
    }
  }

  // Применение директивы к экипажу (и к ведомому пары)
  order(f, dir, opts = {}) {
    if (dir.type === 'investigate') dir.prev = f.dir.type === 'investigate' ? f.dir.prev : f.dir;
    f.dir = dir;
    if (opts.roe) f.roe = opts.roe;
    if (dir.type !== 'intercept' && dir.type !== 'screen') f.ab = false;
    if (dir.type === 'intercept' && f.roe === 'hold') f.roe = 'free';
    // ведомый следует за ведущим, если ему не приказано отдельно
    for (const w of this.flights) if (w.wing === f && !opts.only) { w.dir = { ...dir }; if (opts.roe) w.roe = opts.roe; }
  }

  // ---------- вопросы игроку ----------
  ask(f, text, yes, no, timeout = 30, defYes = false) {
    if (f.pending) return;
    f.pending = { text, yes, no, t: timeout, defYes };
    f.lastSaid = this.G.t;
    this.radio(f, text, { question: true });
    this.G.bus.emit('allyAsk', f);
  }
  answer(f, yes) {
    const p = f.pending;
    if (!p) return false;
    f.pending = null;
    (yes ? p.yes : p.no)?.();
    this.G.bus.emit('allyAnswered', f);
    return true;
  }
  timeoutQuestion(f) {
    const p = f.pending;
    f.pending = null;
    if (f.style === 'veteran' || f.style === 'aggressive') {
      this.radio(f, f.style === 'veteran' ? 'Ответа нет — действую по обстановке.' : 'Молчишь — значит можно!');
      (p.defYes || f.style === 'aggressive' ? p.yes : p.no)?.();
      if (f.crew) f.crew.trust = clamp((f.crew.trust ?? 0.5) - 0.01, 0, 1);
    } else {
      this.radio(f, 'Ответа не получил. Остаюсь на прежней задаче.');
      p.no?.();
    }
  }

  // ---------- РЭБ ----------
  startJam(f, brg, silent = false) {
    if (f.role !== 'ew') return;
    f.jamming = true; f.jamSector = norm360(brg);
    if (!silent) this.radio(f, `Ставлю помехи в секторе ${Math.round(brg)} ± 25. РЛС противника в этом направлении ослепнут, но они поймут, что мы здесь.`);
    this.G.bus.emit('allyJam', f);
  }
  stopJam(f) { f.jamming = false; f.jamSector = null; }

  jamFactor(rx, ry) {
    let k = 1;
    for (const f of this.flights) {
      if (f.lost || !f.jamming || f.jamSector == null) continue;
      const b = bearing(f.x, f.y, rx, ry);
      if (Math.abs(angDiff(b, f.jamSector)) < 25 && dist(f.x, f.y, rx, ry) < 300) k *= 0.45;
    }
    return k;
  }

  // Союзники вытаскивают повреждённый самолёт
  requestEscortHome(reason) {
    const G = this.G;
    for (const f of this.alive()) {
      if (f.role === 'fighter') this.order(f, { type: 'escort', dist: 8 });
      if (f.role === 'ew') this.order(f, { type: 'corridor', x: f.x, y: f.y });
      if (f.role === 'awacs') this.radio(f, 'Око: веду тебя до дома. Буду докладывать о каждой цели на маршруте отхода.');
      if (f.role === 'tanker' && G.sys.fuel.kg < 9000) { f.dir = { type: 'rendezvous' }; this.radio(f, 'Колодец: выдвигаемся к границе навстречу. Заправим.'); }
    }
    const lead = this.alive().find((f) => f.role === 'fighter' && f.def.lead);
    if (lead) this.radio(lead, lead.style === 'veteran' ? `Сирин, понял — ${reason}. Идём к тебе, встречаем на отходе. Держись.` : 'Понял! Летим к тебе, никого не подпустим!');
  }

  // ---------- радио ----------
  radio(f, text, opt = {}) {
    f.lastSaid = this.G.t;
    this.G.comms.incoming(f.call, text, { ally: f, ...opt });
  }

  // Доклад по запросу «что у вас по сектору»
  sectorReport(f, brg) {
    const G = this.G, ac = G.ac;
    const items = [...this.picture.values()].filter((p) => {
      if (brg == null) return dist(p.x, p.y, ac.x, ac.y) < 200;
      return Math.abs(angDiff(brg, bearing(ac.x, ac.y, p.x, p.y))) < 35;
    });
    if (!items.length) return say3(f.style, 'nothing') + (brg != null ? ` Сектор ${sectorName(brg)}, до ${f.role === 'awacs' ? 300 : 120} км.` : '');
    const byG = new Map();
    for (const p of items) {
      const g = p.a.group || p.a.id;
      if (!byG.has(g)) byG.set(g, []);
      byG.get(g).push(p);
    }
    const parts = [];
    for (const [g, arr] of byG) {
      const p = arr[0];
      const lbl = this.labelGroup(g);
      this.lastGroup = g;
      const d = Math.round(dist(ac.x, ac.y, p.x, p.y));
      const toUs = Math.abs(angDiff(p.hdg, bearing(p.x, p.y, ac.x, ac.y))) < 40;
      const id = p.ident ? `, ${p.a.def.short}` : ', пока не идентифицированы';
      parts.push(`${lbl}: ${arr.length} ${plural(arr.length, 'цель', 'цели', 'целей')}${id}, ${d} км, высота ${Math.round(p.alt / 1000)}${toUs ? ', курс на тебя' : ''}`);
    }
    return (f.style === 'literal' ? 'Наблюдаем: ' : f.style === 'aggressive' ? 'Есть движение! ' : 'Вижу: ') + parts.join('; ') + '.';
  }

  statusReport(f) {
    const fuelPct = Math.round((f.fuel / (f.role === 'fighter' ? 9000 : 30000)) * 100);
    const where = Math.round(dist(f.x, f.y, this.G.ac.x, this.G.ac.y));
    const task = describeDirective(f.dir, f.roe);
    const mis = f.role === 'fighter' ? `, ракет ${f.missiles}` : '';
    return `${task}. В ${where} км от тебя, топливо ${fuelPct}%${mis}.`;
  }

  styleAck(f) { return say3(f.style, 'ack'); }
  styleConfused(f) { return say3(f.style, 'confused'); }
}

export function describeDirective(d, roe) {
  const r = roe === 'hold' ? ', огонь не открываю' : roe === 'free' ? ', огонь разрешён' : '';
  switch (d.type) {
    case 'cover': return `Прикрываю коридор отхода${r}`;
    case 'escort': return `Сопровождаю тебя на ${d.dist || 12} км${r}`;
    case 'screen': return `Прикрываю тебя со стороны угрозы${d.keepAway ? ', не подпускаю ближе ' + (d.min || 45) + ' км' : ''}${r}`;
    case 'watch': return `Слежу за целями на дистанции ${d.dist || 35} км${r}`;
    case 'investigate': return 'Иду на осмотр района';
    case 'intercept': return 'Выполняю перехват';
    case 'hold': case 'station': return 'Нахожусь в зоне дежурства';
    case 'corridor': return 'Обеспечиваю коридор отхода';
    case 'rendezvous': return 'Иду на встречу для дозаправки';
    case 'baseline': return 'Держусь на траверзе для совместной пеленгации';
    case 'decoy': return 'Отвлекаю противника на себя';
    case 'rtb': return 'Возвращаюсь на базу';
    default: return 'На задаче';
  }
}

export { uid };
