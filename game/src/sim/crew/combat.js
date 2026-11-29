// Боевой оператор: угрозы, оборонительные системы, РЭБ, ловушки, ракеты
// самообороны, воздушные цели, взаимодействие с истребителями сопровождения.
// Он не видит станцию так, как её видит разведчик: СПО даёт направление и
// факт облучения, а тип, диапазон и место — только от разведки. Чем лучше
// данные разведчика, тем точнее настроена защита.
import { clamp, dist, bearing, angDiff, norm360, fromBearing, rnd, pickOne, plural, fmtHdg, clockPos, clockStr } from '../../core/util.js';
import { isEnemy } from '../../world/world.js';
import { Member } from './members.js';

const sideWord = (rel) => (Math.abs(rel) < 30 ? 'впереди' : Math.abs(rel) > 150 ? 'сзади' : rel > 0 ? 'справа' : 'слева');

export class CombatAgent extends Member {
  constructor(crew, isPlayer) {
    super(crew, 'combat', isPlayer);
    this.lastRwr = new Set();
    this.workT = 7;
    this.lastReroute = -999;
  }

  // трек РТР, соответствующий отметке СПО (по направлению и диапазону)
  trackFor(r) {
    return this.G.sensors.tracks.find((t) => t.active && t.air === r.air && Math.abs(angDiff(t.brg, r.brg)) < 7 && (!r.band || t.band === r.band)) || null;
  }
  rwrFor(tr) { return this.G.sensors.rwr.find((r) => !r.air && Math.abs(angDiff(r.brg, tr.brg)) < 7 && r.band === tr.band) || null; }

  // настроить РЭП под станцию, если разведка дала её параметры
  tuneFor(tr, quiet = false) {
    const d = this.G.sys.defense;
    if (!tr || tr.progress < 0.25) return false;
    if (d.program.band === tr.band && d.program.track === tr.id) return false;
    d.tune(tr, this.key);
    if (!quiet) this.crew.pic.post('ecm.tuned', { tr }, this);
    return true;
  }

  wire() {
    const G = this.G, bus = G.bus, pic = this.crew.pic, crew = this.crew;
    // разведчик сообщила о сигнале — оцениваю, опасен ли он
    pic.on('sig.new', (f) => crew.later(2.4, () => {
      const tr = f.data.tr;
      const r = this.rwrFor(tr);
      if (G.sensors.rwr.some((x) => x.lock)) return;
      if (r && (r.type === 'fc')) this.say('СПО его тоже видит — это наведение. Держу на контроле.', 1, crew.recon);
      else if (r) this.say('СПО фиксирует облучение с того направления. Пока только обзор.', 1, crew.recon);
      else this.say(pickOne(['Пока ничего опасного.', 'На СПО пусто. Пока ничего опасного.']), 1, crew.recon);
    }));
    // сигнал усиливается — подтверждаю по своим средствам
    pic.on('sig.rising', (f) => crew.later(2.6, () => {
      const tr = f.data.tr;
      const r = this.rwrFor(tr);
      if (r) {
        this.say(pickOne(['Подтверждаю. Похоже, нас пытаются обнаружить.', 'Подтверждаю — СПО его видит. Нас ищут.']), 2, crew.recon);
        pic.post('threat.search', { tr, r, db: f.data.db }, this);
      } else { this.say('На СПО его нет — до нас он пока не достаёт. Слежу.', 1, crew.recon); (this.waitRwr ||= new Map()).set(tr, f.data.db); }
    }));
    // разведчик дала классификацию — перестраиваю защиту
    pic.on('sig.class', (f) => {
      const tr = f.data.tr;
      if (!this.auto) return;
      const locked = G.sensors.rwr.some((r) => r.lock && Math.abs(angDiff(r.brg, tr.brg)) < 8);
      if ((locked || tr.type === 'fc') && this.tuneFor(tr)) crew.later(2, () => this.say(`Принял ${tr.band}-диапазон. Программа РЭП под него готова.`, 1, crew.recon));
    });
    // подтверждённая позиция ЗРК — где он нас достаёт
    pic.on('threat.site', (f) => crew.later(3, () => {
      const { c, th } = f.data;
      const ac = G.ac;
      const d = dist(ac.x, ac.y, c.x, c.y);
      if (d > th.range * 3 || this.said.has('site' + c.id)) return;
      this.said.add('site' + c.id);
      const reach = ac.altFt <= th.maxAltFt;
      this.say(`${c.id} — ${G.intel.short(c)}. ${reach ? `На нашей высоте достаёт, радиус около ${Math.round(th.range)} км. Держимся дальше.` : `Потолок у него ниже нашего — пока мы выше ${Math.round(th.maxAltFt / 1000)} тысяч, он не опасен.`}`, 1, crew.recon);
    }));
    pic.on('own.alt', (f) => crew.later(5, () => this.afterAltitude(f)));
    bus.on('maws', ({ brg, d }) => {
      crew.stress = 1;
      this.setActivity('Ракетная атака', 'def', `threat:${brg}`, 'console');
      const c = clockStr(angDiff(G.ac.hdg, brg));
      this.say(`Пуск ракеты! ${c[0].toUpperCase() + c.slice(1)}, ${Math.round(d)} километров!`, 3);
    });
    bus.on('miss', ({ m }) => this.say(m.towed ? 'Ракета ушла в буксируемую ловушку! Ловушку потеряли, но мы целы.' : pickOne(['Ушла! Ракета прошла мимо.', 'Мимо! Ловушки сработали.', 'Промах. Живём.']), 2));
    bus.on('towedDeployed', () => this.say('Буксируемая ловушка выпущена, трос на всю длину.', 1));
    bus.on('towedLost', ({ why }) => this.say(`Буксируемая ловушка потеряна — ${why}.${G.sys.defense.towed.spares ? ' Есть запасная.' : ''}`, 1));
    bus.on('aamLaunch', ({ a }) => this.say(`Пуск! Ракета самообороны пошла по ${a.def?.short || 'цели'}. Осталось ${G.sys.defense.aam}.`, 3));
    bus.on('enemyDown', ({ a, by }) => { if (by?.own) this.say('Цель поражена. Нас теперь точно видели — уходим.', 2); });
    bus.on('enemyTier', ({ tier }) => {
      if (tier === 1) crew.later(20, () => this.say('Эфир стал гуще. Кто-то включил лишние станции.', 1));
      if (tier === 2) crew.later(15, () => { this.say('Похоже, нас ищут целенаправленно. Режимы РЛС поменялись, патрули перестроились.', 2); G.sys.defense.readyTgt = 1; });
      if (tier === 3) crew.later(10, () => this.say('Весь район проснулся. Это охота. На нас.', 2));
    });
    bus.on('enemyHunters', () => crew.later(60, () => { const ok = G.allies.alive().find((f) => f.role === 'awacs'); if (ok) G.allies.radio(ok, 'Сирин, взлёт пары с аэродрома, очень быстрые, РЛС не включают. Таких раньше не видели.'); }));
    bus.on('ambushSprung', () => this.say('Внимание! Новый излучатель совсем рядом — РЛС наведения включилась в упор! Это засада!', 3));
    bus.on('allyDown', ({ f }) => crew.later(2, () => this.say(`${f.call} сбит... ${f.def.name ? f.def.name[0].toUpperCase() + f.def.name.slice(1) : 'Экипаж'} — надеюсь, успели катапультироваться.`, 3)));
    bus.on('allyHit', ({ f }) => this.say(`${f.call} получил повреждения.`, 2));
  }

  update(dt) {
    const G = this.G;
    G.sys.defense.update(dt);
    this._chk = (this._chk ?? 1) - dt;
    if (this._chk <= 0) {
      this._chk = 1.5;
      this.rwrWatch();
      this.airWatch();
      this.routeThreatCheck();
      this.towedLogic();
      this.ecmHealth();
    }
    this.work(dt);
  }

  // ---------- СПО: захваты ----------
  rwrWatch() {
    const G = this.G, ac = G.ac, sys = G.sys, crew = this.crew, P = crew.pilot, R = crew.recon;
    // сигнал, о котором говорила разведчик, появился и на СПО — нас начали облучать
    if (this.waitRwr) for (const [tr, db] of this.waitRwr) {
      if (!tr.active && G.t - tr.lastHeard > 300) { this.waitRwr.delete(tr); continue; }
      if (!this.rwrFor(tr)) continue;
      this.waitRwr.delete(tr);
      this.say('Подтверждаю — теперь и СПО его видит. Похоже, нас пытаются обнаружить.', 2, R);
      crew.pic.post('threat.search', { tr, db: crew.pic.signalDb(tr) }, this);
    }
    const locks = G.sensors.rwr.filter((r) => r.lock);
    const keyNow = new Set(locks.map((r) => `${r.sym}${Math.round(r.brg / 20)}`));
    for (const r of locks) {
      const k = `${r.sym}${Math.round(r.brg / 20)}`;
      if (this.lastRwr.has(k)) continue;
      crew.suspect = 1;
      const tr = this.trackFor(r);
      const known = tr && tr.progress >= 0.5;
      const what = r.air ? 'бортовая РЛС' : known ? `наведение, ${tr.classText.split(',')[0].toLowerCase()}` : 'наведение';
      this.say(`Нас захватили! ${what[0].toUpperCase() + what.slice(1)}, ${clockStr(angDiff(ac.hdg, r.brg))}!`, 3);
      G.bus.emit('lockWarn', r);
      crew.pic.post('threat.lock', { r, tr }, this);
      // защита: РЭП — настроенная по данным разведки, если они есть
      G.timers.push({ t: G.t + 4, fn: () => {
        if (!G.sensors.rwr.some((x) => x.lock) || sys.defense.ecmOn || sys.emcon >= 2 || !sys.avail('ecm')) return;
        const tuned = this.tuneFor(tr);
        this.act({
          id: 'ecmLock', area: 'def', reflex: false, timeout: 6, def: 'accept',
          player: `Захват держится. Включить РЭП${tr && tr.progress >= 0.25 ? ` — программа под ${tr.band}-диапазон` : ' — широкополосно'}?`,
          fn: () => { sys.ecmActive = true; sys.setMode('ecm', 'on'); },
          text: tuned || sys.defense.program.band === tr?.band ? `Захват держится. РЭП включена — программа под его ${tr.band}-диапазон.` : 'Захват держится. РЭП включаю широкополосно — точнее не настроить.',
          prio: 2,
        });
        if (!(tr && tr.progress >= 0.25) && !r.air) {
          // нужна классификация — спрашиваю разведчика
          crew.later(2.5, () => {
            if (R.isPlayer) { this.say(`${R.addr}, что за станция ${clockStr(angDiff(ac.hdg, r.brg))}? Дай диапазон — настрою РЭП.`, 2, R); if (tr) G.sensors.focus = tr; return; }
            this.say(`${R.addr}, что за станция ${clockStr(angDiff(ac.hdg, r.brg))}?`, 2, R);
            crew.later(2.5, () => {
              if (tr && tr.progress >= 0.25) { R.say(`${tr.band}-диапазон, ${tr.classText}.`, 2, this); crew.later(2, () => { if (this.tuneFor(tr)) this.say(`Перестроил программу под ${tr.band}.`, 2, R); }); }
              else { R.say('Не успела классифицировать. Ставлю анализатор на него в приоритет — минута-две.', 2, this); if (tr) G.sensors.focus = tr; }
            });
          });
        }
      } });
      // пилоту: уйти из луча
      if (!r.air) {
        const away = norm360(r.brg + 180);
        const rel = angDiff(ac.hdg, r.brg);
        const beam = norm360(r.brg + (rel > 0 ? -90 : 90));
        const tgt = Math.abs(angDiff(ac.hdg, away)) < Math.abs(angDiff(ac.hdg, beam)) ? away : beam;
        crew.ask(this, 'pilot', {
          id: 'lockTurn', area: 'flight', prio: 2, delay: 1.4,
          say: `${P.addr}, уходи из луча — курс ${fmtHdg(tgt)}!`,
          player: `Командир, нас держит РЛС наведения ${clockStr(rel)}. Отвернуть на курс ${fmtHdg(tgt)} — выйти из луча?`,
          act: () => P.turn(tgt, 90, 'lock', () => { if (!G.sensors.rwr.some((x) => x.lock)) this.say('Захвата нет. Можно возвращаться к задаче.', 1, P); }),
          ack: `Отворачиваю. Курс ${fmtHdg(tgt)}.`,
          timeout: 10, def: 'accept',
        });
      }
    }
    this.lastRwr = keyNow;
    // РЭП выключить, когда угрозы нет — она нас демаскирует и глушит свою РТР
    if (!locks.length && sys.ecmActive && !G.combat.threatToUs().length && G.t - (this._ecmT ||= G.t) > 20) {
      this._ecmT = 0;
      this.act({ id: 'ecmOff', area: 'def', timeout: 12, def: 'accept', player: 'Захвата нет уже двадцать секунд. Выключить РЭП — она нас демаскирует и мешает РТР?', fn: () => { sys.ecmActive = false; sys.setMode('ecm', 'stby'); }, text: 'Угрозы нет, РЭП выключаю — не будем светиться.', prio: 1 });
    }
    if (locks.length) this._ecmT = G.t;
  }

  // ---------- воздушные цели ----------
  airWatch() {
    const G = this.G, ac = G.ac, crew = this.crew, pic = crew.pic;
    this.grp ||= new Map();
    for (const r of pic.airThreats()) {
      const k = r.a.group || r.a.id;
      const g = this.grp.get(k) || { n: 0 };
      this.grp.set(k, g);
      r.announced = g.n; // состояние доклада — на группу, а не на каждый борт
      const rel = r.side ?? angDiff(ac.hdg, r.brg);
      const known = r.d != null;
      // о сближении можно сказать, только понаблюдав несколько секунд
      if (!g.n && known && r.hist.length && G.t - r.hist[0].t < 8 && r.d > 25) continue;
      if (!g.n && (known ? r.d < 130 : true)) {
        g.n = r.announced = 1;
        const closing = r.closure < -0.06;
        const range = !known ? 'Дальность не знаю — только пеленг по СПО.' : r.src.has('ally') ? `Дистанция ${Math.round(r.d)} км.` : `Дистанция — около ${Math.round(r.d / 10) * 10} км, по ИК-каналу, точность так себе.`;
        this.say(`Вражеский контакт ${sideWord(rel)}. ${closing ? 'Дистанция сокращается.' : range}`, 2);
        pic.post('threat.air', { r, closing }, this);
        continue;
      }
      if (g.n === 1 && known && r.closure < -0.08 && r.d < 100 && G.t - r.first > 10) {
        g.n = r.announced = 2;
        this.say(`Контакт ${sideWord(rel)} — дистанция сокращается, ${Math.round(r.d)} км.`, 2);
        pic.post('threat.air', { r, closing: true }, this);
        this.escort(r);
      }
      if (g.n >= 1 && g.n < 3 && known && r.d < 70 && r.closure < -0.03) {
        g.n = r.announced = 3;
        if (!this.said.has('fdec' + k)) { this.said.add('fdec' + k); this.fighterDecision(r); }
      }
    }
  }

  // попросить истребители сопровождения отжать группу
  escort(r) {
    const G = this.G;
    const lead = G.allies.alive().find((f) => f.role === 'fighter' && f.def.lead) || G.allies.alive().find((f) => f.role === 'fighter');
    if (!lead || !this.auto || this.said.has('esc' + (r.a.group || r.a.id))) return;
    this.said.add('esc' + (r.a.group || r.a.id));
    const clk = clockStr(angDiff(G.ac.hdg, r.brg));
    this.say(`${lead.call}, Сирин. Группа ${clk}, ${Math.round(r.d)} км, сближается. Отожмите, в бой без нужды не вступать.`, 2);
    G.allies.order(lead, { type: 'screen', group: r.a.group || r.a.id, dist: 28, keepAway: true, min: 45 });
    G.timers.push({ t: G.t + 4, fn: () => G.allies.radio(lead, lead.style === 'veteran' ? 'Понял, Сирин. Встаю между вами.' : 'Принято! Отжимаем.') });
  }

  fighterDecision(r) {
    const G = this.G, ac = G.ac, crew = this.crew, P = crew.pilot;
    const away = norm360(bearing(r.a.x, r.a.y, ac.x, ac.y));
    const fire = G.sys.defense.canFire(r.a);
    G.decide({
      id: 'fighters', title: 'Истребители противника', fromRole: this.key,
      text: `Группа истребителей идёт к нам, ${Math.round(r.d)} км. Мы для них почти невидимы, но на ИК-визире могут зацепить. ${G.allies.alive().some((f) => f.role === 'fighter') ? 'Сокол рядом.' : 'Прикрытия нет.'}`,
      options: [
        { label: 'Отвернуть и снизить заметность', kw: /отвер|уход|скрыт/, act: () => { ac.ap.dash = false; ac.ap.mach = 0.78; G.sys.emcon = 2; P.turn(away, 120, 'fighters', () => { G.sys.emcon = 1; crew.speaker('pilot').say('Отворот закончен, возвращаюсь к задаче.'); }); crew.speaker('pilot').say(`Отворачиваю на ${fmtHdg(away)}, малый газ, полное молчание.`); } },
        { label: 'Продолжать, прикрытие разберётся', kw: /продолж|прикрыт|сокол/, act: () => { this.escort({ ...r, a: r.a }); crew.speaker('combat').say('Продолжаем. Сокол, на тебя вся надежда.'); } },
        { label: 'Набор высоты и разгон', kw: /набор|разгон|форсаж|выше/, act: () => { P.climbTo(ac.ceilingFt(), 'fighters'); ac.ap.dash = true; crew.speaker('pilot').say('Форсаж, набор. Выше них не залезут — но и тепла от нас станет больше.'); G.timers.push({ t: G.t + 90, fn: () => { ac.ap.dash = false; } }); } },
        ...(fire.ok ? [{ label: 'Ракета самообороны по ведущему', kw: /ракет|пуск|сбей|самооборон/, act: () => { const x = G.sys.defense.fire(r.a); if (!x.ok) crew.speaker('combat').say(`Пуск невозможен: ${x.why}.`); } }] : []),
      ],
      timeout: 20, def: crew.control.flight === 'ai' ? 0 : 1,
    });
  }

  // ---------- угрозы на маршруте: данные разведки + высота пилота ----------
  routeThreatCheck() {
    const G = this.G, ac = G.ac, crew = this.crew, P = crew.pilot;
    const w = ac.currentWp();
    if (!w || G.t - this.lastReroute < 60 || (crew.egressing && ac.wp > 0)) return;
    let worst = null;
    for (const c of G.intel.contacts) {
      const th = G.intel.threatOf(c);
      if (!th || c.conf < 0.5 || c.err > 10 || c.dropped) continue;
      if (ac.altFt > th.maxAltFt || this.said.has('rthr' + c.id)) continue;
      const danger = Math.min(th.range, 36);
      const dx = w.x - ac.x, dy = w.y - ac.y, L2 = dx * dx + dy * dy || 1;
      const t = clamp(((c.x - ac.x) * dx + (c.y - ac.y) * dy) / L2, 0, 1);
      const px = ac.x + dx * t, py = ac.y + dy * t;
      const d = dist(px, py, c.x, c.y);
      if (d >= danger || dist(ac.x, ac.y, px, py) > 140) continue;
      if (!worst || d < worst.d) worst = { c, d, danger, px, py };
    }
    if (!worst) return;
    const { c, d, danger, px, py } = worst;
    this.said.add('rthr' + c.id);
    this.lastReroute = G.t;
    const segH = bearing(ac.x, ac.y, w.x, w.y);
    const side = angDiff(segH, bearing(ac.x, ac.y, c.x, c.y)) > 0 ? -1 : 1;
    const away = d > 2 ? bearing(c.x, c.y, px, py) : norm360(segH + 90 * side);
    const p = fromBearing(c.x, c.y, away, danger + 12);
    crew.ask(this, 'pilot', {
      id: 'reroute' + c.id, area: 'flight',
      say: `${P.addr}, следующий участок проходит в ${Math.round(d)} км от ${c.id} — это ${G.intel.short(c)}. Обойди его.`,
      player: `Командир, следующий участок проходит в ${Math.round(d)} км от ${c.id} — ${G.intel.label(c).toLowerCase()}. На нашей высоте он достаёт. Перестроить маршрут в обход?`,
      act: () => { ac.directTo(p.x, p.y, 'ОБХОД'); crew.pic.post('own.maneuver', { reason: 'reroute', c }, P); },
      ack: 'Перестроил, обходим.',
      decline: () => this.say('Понял, идём напрямую. Держу РЭП наготове.', 1),
      timeout: 25, def: 'accept',
    });
  }

  afterAltitude(f) {
    const G = this.G;
    const { from, to } = f.data;
    if (Math.abs(to - from) < 4000) return;
    const known = G.intel.contacts.filter((c) => G.intel.threatOf(c) && c.conf > 0.4 && !c.dropped && c.best !== 'decoy');
    if (!known.length) return;
    const reach = known.filter((c) => G.intel.threatOf(c).maxAltFt >= to).length;
    const before = known.filter((c) => G.intel.threatOf(c).maxAltFt >= from).length;
    if (reach === before) return;
    this.say(reach < before ? `На этой высоте нас достают только ${reach} из ${known.length} известных ЗРК. Лучше.` : `Внимание: ниже нас достают уже ${reach} ${plural(reach, 'комплекс', 'комплекса', 'комплексов')} из известных.`, 1, this.crew.pilot);
  }

  // ---------- буксируемая ловушка ----------
  towedLogic() {
    const G = this.G, d = G.sys.defense, crew = this.crew;
    const hot = isEnemy(G.ac.x, G.ac.y) && (G.enemy.tier >= 2 || crew.pic.level >= 2);
    if (hot && d.towed.state === 'stowed' && !this.said.has('towedOut' + Math.floor(G.t / 900))) {
      this.said.add('towedOut' + Math.floor(G.t / 900));
      this.act({ id: 'towedOut', area: 'def', timeout: 15, def: 'accept', player: 'Обстановка накаляется. Выпустить буксируемую ловушку? Небольшая потеря скорости, но ракета с радиолокационной ГСН скорее уйдёт в неё.', fn: () => d.deployTowed(), text: 'Нас ищут всерьёз. Выпускаю буксируемую ловушку.', prio: 1 });
    }
    if (!isEnemy(G.ac.x, G.ac.y) && crew.egressing && d.towed.state === 'deployed') { d.retractTowed(); this.say('Ловушку убрал.', 0); }
  }

  ecmHealth() {
    const G = this.G, u = G.sys.by.ecm;
    const k = 'unstecm' + (u.faultN || 0);
    if (!(u.fault?.sev === 'degraded') || u.lowPower || this.said.has(k)) return;
    this.said.add(k);
    G.decide({
      id: 'unstecm', title: 'РЭП нестабильна', fromRole: this.key,
      text: `Станция РЭП работает с перебоями — ${u.fault.text}. На полной мощности может выгореть.`,
      options: [
        { label: 'Пониженная мощность', kw: /пониж|мощност/, act: () => { u.lowPower = true; this.say('РЭП на пониженной мощности. Прикроет хуже, но не сгорит.', 1); } },
        { label: 'Выключить РЭП', kw: /выключ/, act: () => { G.sys.ecmActive = false; G.sys.setMode('ecm', 'off'); this.say('РЭП выключена. Остаются ловушки и манёвр.', 1); } },
        { label: 'Оставить как есть', kw: /остав|как есть/, act: () => this.say('Оставляю. Риск понимаю.', 1) },
      ],
      timeout: 30, def: 0,
    });
  }

  // ---------- оборона от ракет ----------
  missileDefense(m) {
    const G = this.G, ac = G.ac, sys = G.sys, d = sys.defense, crew = this.crew, P = crew.pilot;
    if (d.cmMode !== 'manual' || this.auto) G.combat.dispense('both');
    if (sys.avail('ecm') && sys.emcon < 2) {
      const tr = G.sensors.tracks.find((t) => t.obj === m.src && t.active);
      this.tuneFor(tr, true);
      sys.ecmActive = true; sys.setMode('ecm', 'on');
    }
    if (d.towed.state === 'stowed' || (d.towed.state === 'lost' && d.towed.spares)) d.deployTowed();
    const brg = bearing(ac.x, ac.y, m.x, m.y);
    const rel = angDiff(ac.hdg, brg);
    // уже в манёвре от другой ракеты — направление не меняем, только ловушки
    if (ac.ap.mode === 'EVADE' && ac.ap.evade?.t > 4) { this.say('Ещё пуск! Ловушки!', 3); G.timers.push({ t: G.t + 4, fn: () => { if (!m.done) G.combat.dispense('both'); } }); return; }
    const dir = rel > 0 ? -1 : 1;
    this.say(`Ловушки, РЭП! ${P.addr}, ${dir < 0 ? 'влево' : 'вправо'}, на ракету!`, 3);
    if (P.auto) {
      ac.evade(dir, 18, ac.altFt > 50000 ? 3000 : -6000);
      crew.later(0.8, () => P.say(`Ухожу ${dir < 0 ? 'влево' : 'вправо'}!`, 3));
    } else {
      G.timers.push({ t: G.t + 2.5, fn: () => { if (Math.abs(ac.bank) < 30 && !m.done) { this.say('Автоматика уклонения!', 3); ac.evade(dir, 18, ac.altFt > 50000 ? 3000 : -6000); } } });
    }
    G.timers.push({ t: G.t + 5, fn: () => { if (!m.done) G.combat.dispense('both'); } });
  }

  work(dt) {
    const G = this.G;
    this.workT -= dt;
    if (this.workT > 0) return;
    this.workT = 15 + rnd() * 22;
    if (G.t - this.activity.t < 10 && this.activity.area !== 'idle') return;
    const opts = [['Слежу за СПО', 'def', 'panel', 'console'], ['Смотрю за воздухом', 'def', 'out-right', 'console'], ['Смотрю назад', 'def', 'out-back', 'console'], ['Проверяю оборонительный комплекс', 'def', 'panel', 'keyboard']];
    if (G.allies.alive().length) opts.push(['Связь с прикрытием', 'allies', 'panel', 'console']);
    this.setActivity(...pickOne(opts));
  }

  brief() {
    const G = this.G, pic = this.crew.pic, d = G.sys.defense;
    const air = pic.airThreats()[0];
    const parts = [];
    parts.push(pic.level === 0 ? 'Чисто, СПО молчит' : pic.level === 1 ? 'Облучают обзорные станции, но не сопровождают' : 'Нас сопровождают');
    if (air) parts.push(`воздушная цель ${sideWord(air.side)}${air.d != null ? `, ${Math.round(air.d)} км` : ''}`);
    parts.push(`ловушки ${G.sys.cm.chaff}/${G.sys.cm.flares}${d.towedOn ? ', буксируемая выпущена' : ''}`);
    return parts.join(', ') + '.';
  }

  enemyEstimate() {
    const G = this.G, crew = this.crew;
    const locks = G.sensors.rwr.filter((r) => r.lock).length;
    const hunt = G.sensors.comintLog.filter((e) => e.kind === 'hunt' && G.t - e.t < 900).length;
    const near = crew.pic.airThreats().filter((r) => r.d != null && r.d < 120).length;
    const sc = locks * 3 + hunt * 2 + near + crew.suspect * 3 + crew.pic.level;
    if (sc < 1) return 'Признаков, что нас видят, нет. Эфир обычный, патрули по расписанию.';
    if (sc < 3) return 'Возможно, что-то заподозрили — активность выросла. Но прицельно нас пока не ищут.';
    if (sc < 6) return `Ищут. ${hunt ? 'В перехвате говорят о неопознанной цели.' : ''} ${near ? `Рядом ${near} ${plural(near, 'истребитель', 'истребителя', 'истребителей')}.` : ''} Предлагаю тише и не задерживаться.`.replace(/\s+/g, ' ');
    return 'Нас ведут. Захваты, истребители, разговоры в эфире. Пора думать об отходе.';
  }

  ambient() {
    const G = this.G;
    const lines = ['СПО молчит. Лучший звук на свете.', 'Ловушки на месте, РЭП в резерве. Пусть так и останется.'];
    if (G.allies.alive().some((f) => f.key === 'sokol1')) lines.push('Лебедев сегодня молчаливый. Значит, сосредоточен — это хорошо.');
    if (G.allies.alive().some((f) => f.key === 'grom1')) lines.push('Громы рвутся в бой. Если что — придержу их.');
    if (G.weather.night() > 0.6) lines.push('Ночью их ИК-визиры видят дальше, чем днём. Не расслабляемся.');
    if (G.enemy.tier >= 1) lines.push('Эфир неспокойный. Я бы держал ловушки под рукой.');
    const l = pickOne(lines);
    if (this.said.has('amb' + l) && rnd() < 0.8) return;
    this.said.add('amb' + l);
    this.say(l, 0);
  }
}

export { rnd };
