// Пилот: курс, высота, скорость, манёвр, двигатели, режим полёта, маршрут.
// Сам самолёт — его зона: топливо, электрика, гидравлика, живучесть планера.
// Он же даёт экипажу информацию: «меняю курс», «набираю», «входим в болтанку» —
// для разведчика это новая геометрия и новые помехи, для оператора — новый ракурс угроз.
import { clamp, dist, bearing, angDiff, norm360, fromBearing, rnd, pickOne, plural, fmtHdg, fmtDur } from '../../core/util.js';
import { borderY, isEnemy, HOME, FIELDS } from '../../world/world.js';
import { LEVELS } from '../airframe.js';
import { Member } from './members.js';

export const ALTERNATES = FIELDS;

export class PilotAgent extends Member {
  constructor(crew, isPlayer) {
    super(crew, 'pilot', isPlayer);
    this.level = 0;
    this.statusT = 900;
    this.workT = 8;
    this.lastReroute = -999;
    this.refuelT = 0;
    this.egressPoint = null;
  }

  get egressing() { return this.crew.egressing; }
  set egressing(v) { this.crew.egressing = v; }

  wire() {
    const G = this.G, bus = G.bus, pic = this.crew.pic;
    bus.on('apDisconnect', ({ why }) => this.say(`Автопилот отключился — ${why}. ${this.auto ? 'Держу вручную.' : 'Самолёт в ручном — держи!'}`, 3));
    bus.on('airframeHit', ({ main, affected }) => {
      this.crew.stress = 1;
      this.setActivity('Оценка повреждений', 'airframe', 'panel');
      this.crew.later(4, () => this.say(`Попадание в ${main.name.toLowerCase()}${affected.length > 1 ? `, задеты ещё ${affected.length - 1} ${plural(affected.length - 1, 'отсек', 'отсека', 'отсеков')}` : ''}. Разбираюсь.`, 2));
    });
    bus.on('componentHeavy', (c) => this.crew.later(6, () => this.say(`${c.name}: серьёзные разрушения. ${this.componentEffect(c)}`, 2)));
    bus.on('fireCritical', (c) => this.say(`Пожар в баке не унимается! ${c.name}! Нужно решать немедленно!`, 3));
    bus.on('overG', () => this.crew.speaker('combat').say(`${this.isPlayer ? 'Командир' : this.name}, не тяни так! Повреждённое крыло не выдержит перегрузку!`, 3));
    bus.on('routeEnd', () => { if (!this.egressing) this.say('Маршрут закончился, встаю в вираж здесь. Куда дальше?', 1); });
    // манёвры — информация для экипажа
    pic.on('own.altStart', (f) => {
      if (this.isPlayer || this._quietAlt > G.t) return;
      const to = Math.round(f.data.to / 1000);
      this.say(f.data.up ? `Набираю ${to} ${plural(to, 'тысячу', 'тысячи', 'тысяч')}.` : `Снижаюсь до ${to} ${plural(to, 'тысячи', 'тысяч', 'тысяч')}.`, 1);
    });
    pic.on('own.turbOn', (f) => {
      if (G.weather.storms.some((s) => dist(G.ac.x, G.ac.y, s.x, s.y) < s.r * 1.3)) this.say('Болтает — край грозы. Держитесь.', 1);
      else this.say(pickOne(['Входим в болтанку. Ясное небо, а трясёт — турбулентность на эшелоне.', 'Болтанка. Держу ровно, но потряхивать будет.']), 1);
    });
    pic.on('own.turbOff', () => this.say('Вышли из болтанки.', 0));
    // оператор: нас пытаются обнаружить — пилот уводит самолёт из сектора станции
    pic.on('threat.search', (f) => this.crew.later(2.2, () => this.avoidEmitter(f.data.tr, f.data.db)));
    pic.on('threat.air', (f) => { if (!this.isPlayer && (f.data.closing || f.data.r.d < 90)) this.crew.later(1.8, () => this.say(pickOne(['Понял.', 'Вижу. Понял.', 'Понял, держу.']), 1, this.crew.combat)); });
    pic.on('own.steady', (f) => {
      const why = pic.recent('own.maneuver', 260);
      if (this.isPlayer || !why || why.data.announced || G.t - (this._stableT ?? -999) < 90) return;
      why.data.announced = true; this._stableT = G.t;
      this.crew.later(1.5, () => this.say(`Курс ${fmtHdg(G.ac.hdg)}, стабилен.`, 1));
    });
  }

  avoidEmitter(tr, db) {
    const G = this.G, ac = G.ac;
    if (!tr || ac.phase !== 'cruise' || ac.ap.mode === 'EVADE') return;
    if (!isEnemy(ac.x, ac.y) && ac.y - borderY(ac.x) < -35) return; // далеко за своей линией — не дёргаемся
    const rel = angDiff(ac.hdg, tr.brg);
    if (Math.abs(rel) > 115) return; // станция за хвостом — и так удаляемся
    const turn = rel > 0 ? -40 : 40;
    const tgt = norm360(ac.hdg + turn);
    const extra = { tr, db };
    if (this.auto) { this.say('Меняю курс.', 1); this.turn(tgt, 150, 'search', null, extra); return; }
    this.crew.speaker('combat').propose({ id: 'avoid' + tr.id, area: 'flight', text: `Командир, РЛС ${tr.id} пытается нас обнаружить. Предлагаю отвернуть на 40 ${turn < 0 ? 'влево' : 'вправо'} — выйдем из её сектора.`, accept: () => this.turn(tgt, 150, 'search', null, extra), decline: () => {}, timeout: 15, def: 'accept' });
  }

  update(dt) {
    const G = this.G;
    this.survivability();
    this.phases(dt);
    this.work(dt);
    this.handFly(dt);
    this.engineRelight(dt);
    this._chk = (this._chk ?? 2) - dt;
    if (this._chk <= 0) {
      this._chk = 2.5;
      this.fuelCheck(false);
      this.contrailCheck();
      this.stormCheck();
    }
    if (this.refuelT > 0) {
      this.refuelT -= dt;
      G.sys.fuel.kg = Math.min(G.sys.fuel.cap, G.sys.fuel.kg + dt * 60);
      if (this.refuelT <= 0) this.say('Дозаправка закончена. Баки полные, спасибо «Колодцу».', 1);
    }
  }

  // ---------- манёвры по запросу экипажа ----------
  // Отворот на время: возвращает новый курс. Факт уходит в общую картину.
  turn(newHdg, sec, reason, onBack, extra = {}) {
    const G = this.G, ac = G.ac;
    // идёт противоракетный манёвр — новый курс только после него
    if (ac.ap.mode === 'EVADE' && ac.ap.evade) { G.timers.push({ t: G.t + ac.ap.evade.t + 1, fn: () => this.turn(newHdg, sec, reason, onBack, extra) }); return norm360(newHdg); }
    const from = ac.hdg;
    ac.tempHeading(norm360(newHdg), sec, onBack);
    this.crew.pic.post('own.maneuver', { reason, from, to: norm360(newHdg), sec, ...extra }, this);
    return norm360(newHdg);
  }
  climbTo(alt, reason) {
    const ac = this.G.ac;
    const a = clamp(alt, 12000, ac.ceilingFt() - 500);
    ac.ap.alt = Math.round(a / 500) * 500; ac.ap.altLocked = true;
    if (ac.ap.mode === 'MAN' && this.G.sys.flightLimits().apOk) { ac.ap.mode = 'HDG'; ac.ap.hdg = ac.hdg; }
    this._quietAlt = this.G.t + 20; // о наборе уже сказал сам
    this.crew.pic.post('own.maneuver', { reason, alt: ac.ap.alt }, this);
    return ac.ap.alt;
  }

  // ---------- текущая работа ----------
  work(dt) {
    const G = this.G;
    this.workT -= dt;
    if (this.workT > 0) return;
    this.workT = 16 + rnd() * 22;
    if (G.t - this.activity.t < 10 && this.activity.area !== 'idle') return;
    const o = pickOne([
      ['Пилотирование', 'flight', 'out', 'stick'],
      ['Смотрю за воздухом', 'flight', 'out-left', 'stick'],
      ['Смотрю за воздухом', 'flight', 'out-right', 'stick'],
      ['Контроль двигателей и топлива', 'engines', 'panel', 'throttle'],
      ['Сверяю маршрут', 'flight', 'panel', 'stick'],
      ['Контроль систем', 'systems', 'panel', 'console'],
    ]);
    this.setActivity(...o);
  }

  // ---------- ручное пилотирование (автопилот недоступен) ----------
  handFly(dt) {
    const G = this.G, ac = G.ac;
    if (ac.ap.mode !== 'MAN' || ac.phase === 'landed' || ac.phase === 'lost') return;
    if (!this.auto) {
      const idle = Math.abs(ac.manual.roll) < 0.02 && Math.abs(ac.manual.pitch) < 0.02;
      this._idleT = idle ? (this._idleT || 0) + dt : 0;
      if (this._idleT > 45 && !G.sys.flightLimits().apOk && !this.said.has('offerFly' + Math.floor(G.t / 600))) {
        this.said.add('offerFly' + Math.floor(G.t / 600));
        this.crew.speaker('combat').propose({ id: 'takeFly', area: 'flight', text: 'Командир, автопилот недоступен, а самолёт летит сам по себе. Включить автоматическое удержание — ЭДСУ поведёт по маршруту малыми кренами?', accept: () => { this.control.flight = 'ai'; this.say('Автоматическое удержание включено. Ведёт плавно.'); }, decline: () => {}, timeout: 20, def: 'accept' });
      }
      return;
    }
    let desHdg = ac.ap.hdg ?? ac.hdg;
    const w = ac.currentWp();
    const ov = ac.ap.hdgOverride;
    if (ov && G.t < ov.until) desHdg = ov.hdg;
    else if (w) {
      desHdg = bearing(ac.x, ac.y, w.x, w.y);
      if (dist(ac.x, ac.y, w.x, w.y) < 4) { G.bus.emit('waypoint', { wp: w, idx: ac.wp }); ac.wp++; }
    } else if (ac.ap.orbit) {
      const o = ac.ap.orbit;
      desHdg = norm360(bearing(o.x, o.y, ac.x, ac.y) + 90 * o.dir + clamp((dist(ac.x, ac.y, o.x, o.y) - o.r) / o.r, -1, 1) * 45 * o.dir);
    }
    const lim = G.sys.flightLimits();
    const bankWant = clamp(angDiff(ac.hdg, desHdg) * 1.2, -Math.min(20, lim.maxBank), Math.min(20, lim.maxBank));
    ac.manual.roll = clamp((bankWant - ac.bank) / Math.max(10, lim.maxBank) * 1.4 + bankWant / Math.max(10, lim.maxBank) * 0.6, -1, 1);
    const altTgt = Math.min(ac.ap.alt, ac.ceilingFt() - 1000);
    // без защиты ЭДСУ пилот бережёт повреждённое крыло: ручку по тангажу двигает плавно
    let pWant = clamp((altTgt - ac.altFt) / 6000 - ac.vsFpm / 9000, -0.6, 0.6);
    // крен вышел за безопасный — сначала разгрузить крыло, высота потом
    if (1 / Math.cos(Math.min(85, Math.abs(ac.bank)) * Math.PI / 180) > lim.maxG * 0.92) pWant = Math.min(pWant, -0.2);
    else if (Math.abs(ac.bank) > Math.min(20, lim.maxBank) + 12) pWant = Math.max(pWant, 0.15); // держать вираж, не терять высоту
    const pRate = lim.law === 'DIRECT' ? 0.06 : 0.25;
    ac.manual.pitch += clamp(pWant - ac.manual.pitch, -pRate * dt, pRate * dt);
    if (!lim.atOk) ac.manualThrottle = clamp(0.85 + (0.78 - ac.mach) * 2, 0.4, 1);
    if (!this.isPlayer) this.setActivity('Ручное пилотирование', 'flight', 'out', 'stick');
  }

  engineRelight(dt) {
    const G = this.G, ac = G.ac;
    this._rlT = (this._rlT || 0) - dt;
    if (this._rlT > 0) return;
    this._rlT = 20;
    for (const e of G.sys.eng) {
      if (e.state !== 'OFF' || e.health < 0.3 || G.proposals.some((p) => p.id === 'relight' + e.i)) continue;
      if (this.said.has('relight' + e.i + Math.floor(G.t / 400))) continue;
      this.said.add('relight' + e.i + Math.floor(G.t / 400));
      if (ac.altFt > 42000) { this.say(`Двигатель ${e.i + 1} исправен, но запустить его можно только ниже сорока двух тысяч.`, 1); continue; }
      this.propose({ id: 'relight' + e.i, area: 'engines', text: `Двигатель ${e.i + 1} выключен, но по диагностике цел. Высота позволяет — пробуем запустить?`, accept: () => { const r = G.sys.action('eng.relight', e.i); this.say(r.ok ? 'Запуск… следим за температурой.' : `Не выходит: ${r.msg}.`); }, decline: () => this.say('Понял, летим на одном.'), timeout: 25, def: G.sys.eng.every((x) => !x.run) ? 'accept' : 'decline' });
    }
  }

  // ---------- живучесть ----------
  survivability() {
    const G = this.G, crew = this.crew;
    const L = G.airframe.level;
    if (L === this.level) return;
    const prev = this.level;
    this.level = L; crew.level = L;
    G.bus.emit('survLevel', { level: L, prev });
    if (L <= prev) { if (L === 0) this.say('Все параметры в норме. Хорошо.', 1); return; }
    if (L === 1) this.say('Есть повреждения, но некритично — основные системы работают.', 2);
    if (L === 2) {
      this.setActivity('Перераспределение ресурсов', 'airframe', 'panel');
      const off = [];
      for (const id of ['lorop', 'eo', 'wxr']) { const u = G.sys.by[id]; if (u.mode === 'on' && !G.sensors.tasks.length) { u.mode = 'stby'; off.push(u.short); } }
      if (G.sys.cooling.load > G.sys.cooling.cap * 0.8) G.sys.cooling.limitLoad = true;
      this.say(`Серьёзные повреждения. Отключаем второстепенное${off.length ? ` (${off.join(', ')})` : ''}, перераспределяем питание и охлаждение. Летим.`, 2);
      const r = crew.recon;
      if (!r.isPlayer) crew.later(4, () => r.say(off.length ? `Поняла, работаю тем, что осталось: РТР и тепловизор.` : 'Поняла. Разведкомплекс пока цел.', 1, this));
    }
    if (L === 3) this.criticalDecision();
    if (L === 4) {
      this.setActivity('Аварийный режим', 'airframe', 'out', 'stick');
      this.say('Аварийный режим. Самолёт летит, но всё на пределе — делаем всё плавно, малые крены, без резких движений.', 3);
      G.sys.gentle = true;
      if (!this.said.has('emerg4')) { this.said.add('emerg4'); G.timers.push({ t: G.t + 8, fn: () => { if (!this.egressing) this.criticalDecision(true); } }); }
    }
  }

  criticalDecision(emerg = false) {
    const G = this.G, ac = G.ac;
    const alt = this.nearestAlternate();
    const f = this.fuelToHome();
    const dmg = G.airframe.summary().slice(0, 3).map((c) => `${c.short} ${Math.round(c.integrity * 100)}%`).join(', ');
    G.decide({
      id: 'critical', title: emerg ? 'Аварийный режим' : 'Критическое состояние', fromRole: 'pilot',
      text: `Повреждения: ${dmg || 'несколько систем'}. ${f.ok ? 'Топлива до базы хватает.' : 'Топлива до базы впритык.'} Ближайший аэродром — ${alt.name}, ${Math.round(dist(ac.x, ac.y, alt.x, alt.y))} км. Что делаем?`,
      options: [
        { label: `Аварийная посадка: ${alt.name}`, kw: /посад|аэродр|ближ/, act: () => this.emergencyLanding() },
        { label: 'Уходим домой', kw: /домой|баз|уход/, act: () => { this.prepareEgress(true); G.allies.requestEscortHome('самолёт повреждён'); } },
        { label: 'Меняем маршрут — подальше от ПВО', kw: /маршрут|обход|сменим/, act: () => { const cp = this.planEgress(); ac.directTo(cp.x, cp.y + 40, 'ОБХОД'); this.say('Ухожу от известных позиций ПВО. Задание пока не бросаем.'); } },
        { label: 'Продолжаем задание', kw: /продолж|остаемся|задани/, act: () => this.say('Понял. Продолжаем, но аварийный план наготове. Скажешь «садимся» — сразу разворачиваюсь.') },
      ],
      timeout: 40, def: G.airframe.level >= 4 ? 0 : 1,
    });
  }

  componentEffect(c) {
    return {
      engL: 'Тяга первого двигателя упала.', engR: 'Тяга второго двигателя упала.',
      wingL: 'Тянет влево, ЭДСУ парирует. Перегрузку не больше двух.', wingR: 'Тянет вправо, ЭДСУ парирует. Перегрузку не больше двух.',
      tail: 'Хуже устойчивость по рысканию — будет раскачка.', nose: 'Носовые сенсоры пострадали — РСА и ИК-обзор под вопросом.',
      sensorBay: 'Камеры и тепловизор могут не работать.', avionics: 'Разведкомплекс и связь могут отказывать.',
      fuseCtr: 'Центральный бак и гидролинии — слежу за утечками.', fuseAft: 'Охлаждение и РЭП пострадали.', cockpit: 'Кабина цела, но ЭДСУ задета.',
    }[c.id] || '';
  }

  nearestAlternate() {
    const ac = this.G.ac;
    return ALTERNATES.slice().sort((a, b) => dist(ac.x, ac.y, a.x, a.y) - dist(ac.x, ac.y, b.x, b.y))[0];
  }

  emergencyLanding() {
    const G = this.G, ac = G.ac;
    const alt = this.nearestAlternate();
    this.egressing = true;
    const route = [];
    if (isEnemy(ac.x, ac.y)) { const cp = this.planEgress(); route.push({ x: cp.x, y: cp.y, name: 'ГРАНИЦА' }); }
    route.push({ x: alt.x, y: alt.y, name: alt.name.toUpperCase(), home: true, airfield: alt });
    ac.setRoute(route);
    if (ac.ap.mode !== 'MAN') ac.ap.mode = 'NAV';
    G.emergencyField = alt;
    G.sensors.stopSar(); G.sensors.tasks = [];
    G.sys.emcon = Math.max(G.sys.emcon, 1);
    this.setActivity(`Аварийный заход: ${alt.name}`, 'flight', 'out', 'stick');
    this.say(`Идём на аварийную посадку: ${alt.name}, ${Math.round(dist(ac.x, ac.y, alt.x, alt.y))} км. Запрашиваю аэродром.`, 2);
    const c = this.crew.combat;
    if (!c.isPlayer) this.crew.later(3, () => c.say('Предупреждаю группу. Сокол, ведите нас.', 1, this));
    G.comms.enqueue({ from: `${alt.name}-Старт`, kind: 'radio', text: 'Сирин, понял вас. Полоса свободна, аварийные службы на старте.' }, 5);
    G.allies.requestEscortHome('аварийная посадка');
  }

  // ---------- проверка систем: каждый докладывает свою часть ----------
  systemCheck() {
    const G = this.G, sys = G.sys, ac = G.ac, crew = this.crew;
    const R = crew.recon, C = crew.combat;
    const P = this.isPlayer ? crew.speaker('pilot') : this;
    P.setActivity('Проверка систем', 'systems', 'panel', 'console');
    P.say(this.isPlayer ? 'Проверяю за тебя, командир.' : 'Проверка систем. Докладывайте по своим.', 2);
    const step = (t, fn) => G.timers.push({ t: G.t + t, fn });
    step(2.5, () => {
      const e = sys.eng;
      const parts = e.map((x, i) => (!x.run ? `${i + 1}-й выключен` : x.vib > 1.2 || x.egt > 840 || x.health < 0.8 ? `${i + 1}-й — EGT ${Math.round(x.egt)}, вибрация ${x.vib.toFixed(1)}` : null)).filter(Boolean);
      P.say(parts.length ? `Двигатели: ${parts.join('; ')}.` : `Двигатели в норме, температуры ровные — ${Math.round(e[0].egt)} и ${Math.round(e[1].egt)}.`, 1);
    });
    step(5, () => {
      const h = sys.hyd.c;
      const hyd = h.A.press > 2600 && h.B.press > 2600 && !h.A.leak && !h.B.leak ? 'гидравлика без отклонений' : `гидравлика: A ${Math.round(h.A.press)}, B ${Math.round(h.B.press)}${h.A.leak || h.B.leak ? ', есть утечка' : ''}`;
      const el = sys.elec.mode === 'NORM' ? 'электрика в норме' : `электрика: ${{ SINGLE: 'один генератор', APU: 'только ВСУ', BACKUP: 'резервный генератор', EMERG: 'аккумулятор' }[sys.elec.mode]}`;
      const f = this.fuelToHome();
      P.say(`${hyd[0].toUpperCase() + hyd.slice(1)}, ${el}. Топливо ${(sys.fuel.kg / 1000).toFixed(1)} тонны, ${f.ok ? `до дома с запасом ${Math.round((f.have - f.need) / 100) * 100} кг` : 'до дома впритык'}.`, 1);
    });
    step(8, () => {
      const who = R;
      const cool = sys.cooling.auto ? (Math.max(...Object.values(sys.cooling.bay)) < 0.75 ? 'охлаждение в норме' : 'охлаждение работает с нагрузкой') : 'охлаждение в ручном';
      const sens = sys.list.filter((u) => u.group === 'sens' && (u.health < 0.55 || !u.powered)).map((u) => u.short);
      who.say(`Разведка: ${sens.length ? `проблемы — ${sens.join(', ')}` : 'все сенсоры работают'}, ${cool}, навигация ${Math.round(sys.navQ * 100)}%.`, 1);
    });
    step(11, () => {
      const who = C;
      const d = sys.defense;
      who.say(`Защита: СПО и MAWS ${sys.ok('rwr') && sys.ok('maws') ? 'в норме' : 'с отказами'}, РЭП ${sys.avail('ecm') ? 'готова' : 'неисправна'}, ловушек ${sys.cm.chaff}/${sys.cm.flares}, буксируемая ${d.towed.state === 'lost' ? (d.towed.spares ? 'запасная' : 'потеряна') : d.towed.state === 'deployed' ? 'выпущена' : 'на месте'}, ракет самообороны ${d.aam}.`, 1);
    });
    step(14, () => {
      const L = G.airframe.level;
      P.say(L === 0 ? 'Итого: самолёт полностью исправен.' : `Итого: ${LEVELS[L].toLowerCase()}. ${G.airframe.summary().slice(0, 2).map((c) => `${c.name} — ${Math.round(c.integrity * 100)}%`).join(', ')}.`, 1);
      P.setActivity('Наблюдение за обстановкой', 'idle', 'out');
    });
  }

  damageReport() {
    const G = this.G;
    const s = G.airframe.summary();
    if (!s.length) return 'Повреждений нет. Планер цел.';
    return `${LEVELS[G.airframe.level]}. ${s.map((c) => `${c.name} — ${Math.round(c.integrity * 100)}%${c.fire ? ', ПОЖАР' : ''}`).join('; ')}. ${G.sys.cautions().slice(0, 3).map((c) => c.text).join(', ')}.`;
  }

  // ---------- этапы полёта: общий чек-лист ----------
  phases(dt) {
    const G = this.G, ac = G.ac, crew = this.crew;
    const toBorder = ac.y - borderY(ac.x);
    if (!this.said.has('preEntry') && toBorder > -18 && toBorder < 0 && !this.egressing) {
      this.said.add('preEntry');
      const sys = G.sys;
      const P = crew.speaker('pilot');
      P.say('Через пару минут линия. Проверка перед входом.', 1);
      // каждый пост докладывает сам; у игрока — самоконтроль его аппаратуры
      crew.later(3, () => crew.sayAs('recon', `Разведка готова. Излучение — ${['свободное, советую ограничить', 'ограниченное', 'молчание'][sys.emcon]}, люки закрыты.`, 1));
      crew.later(6.5, () => { sys.defense.readyTgt = 1; crew.sayAs('combat', `Защита готова. Ловушек ${sys.cm.chaff + sys.cm.flares}, РЭП в резерве, буксируемая ловушка на месте, ракеты самообороны — ${sys.defense.aam}.`, 1); });
      if (!this.isPlayer) crew.later(9.5, () => this.say('Принято. Входим.', 1));
    }
    if (this.egressing && !this.said.has('home') && G.wasEnemy && !isEnemy(ac.x, ac.y)) {
      this.said.add('home');
      G.sys.defense.readyTgt = 0.6;
      crew.later(6, () => crew.speaker('pilot').say(`Мы дома. Можно выдохнуть. ${G.intel.unreported().length ? 'Остальные данные доставим на борту.' : 'Все данные переданы.'}`, 1));
      if (!crew.combat.isPlayer) crew.later(10, () => crew.combat.say('Защиту перевожу в дежурный режим.', 0, this));
    }
    this.statusT -= dt;
    if (this.statusT <= 0) {
      this.statusT = 1200 + rnd() * 600;
      if (crew.isCalm()) {
        const f = this.fuelToHome();
        const lvl = G.airframe.level;
        crew.speaker('pilot').say(`${Math.round(G.t / 60)} минут в полёте. Топливо ${f.ok ? 'по плану' : 'на пределе'}, ${lvl ? 'повреждения под контролем' : 'системы в норме'}, ${G.enemy.tier === 0 && crew.suspect < 0.3 ? 'противник спокоен' : 'противник насторожен'}.`, 1);
      }
    }
  }

  contrailCheck() {
    const G = this.G, ac = G.ac;
    if (!(G.weather.contrail(ac.altFt) && G.weather.daylight() > 0.5 && isEnemy(ac.x, ac.y))) return;
    // уже уходим из слоя — не спрашиваем снова
    if (ac.ap.altLocked && !G.weather.contrail(ac.ap.alt) && Math.abs(ac.vsFpm) > 300) return;
    if (G.decisions.some((d) => d.id === 'contrail')) return;
    const k = 'contrail' + Math.floor(ac.altFt / 4000);
    if (this.said.has(k)) return;
    this.said.add(k);
    const up = G.weather.contrailHi + 2500, dn = G.weather.contrailLo - 2500;
    const C = this.crew.speaker('combat');
    G.decide({
      id: 'contrail', title: 'Инверсионный след', fromRole: C.key,
      text: `Мы рисуем инверсионный след — днём его видно за десятки километров. Слой ${Math.round(G.weather.contrailLo / 1000)}–${Math.round(G.weather.contrailHi / 1000)} тыс. фт.`,
      options: [
        { label: `Набрать ${Math.round(up / 1000)} тыс.`, kw: /наб|выше|вверх/, act: () => { this.climbTo(Math.min(up, G.ac.ceilingFt()), 'contrail'); this.say('Набираю. След исчезнет.'); } },
        { label: `Снизиться до ${Math.round(dn / 1000)} тыс.`, kw: /сниз|ниже|вниз/, act: () => { this.climbTo(dn, 'contrail'); this.say('Снижаюсь под слой.'); } },
        { label: 'Оставить как есть', kw: /остав|ничего|так/, act: () => C.say('Как скажешь. Но нас видно.') },
      ],
      timeout: 30, def: 0,
    });
  }

  stormCheck() {
    const G = this.G, ac = G.ac;
    const ahead = ac.ahead(35);
    const st = G.weather.nearestStorm(ahead.x, ahead.y);
    if (!(st.storm && st.d < 5 && ac.altKm < st.storm.top + 1)) return;
    const k = 'storm' + G.weather.storms.indexOf(st.storm);
    if (this.said.has(k)) return;
    this.said.add(k);
    const side = angDiff(ac.hdg, bearing(ac.x, ac.y, st.storm.x, st.storm.y)) > 0 ? -1 : 1;
    const p = fromBearing(st.storm.x, st.storm.y, ac.hdg + 90 * side, st.storm.r + 12);
    if (this.auto) {
      ac.directTo(p.x, p.y, 'ОБХОД');
      this.say(`Впереди грозовой очаг. Обхожу ${side < 0 ? 'слева' : 'справа'}.`, 1);
      const R = this.crew.recon;
      if (!R.isPlayer) this.crew.later(3, () => R.say('Хорошо. В грозе болтанка смазала бы мне все снимки. Хотя противнику в ней нас видеть тоже сложнее.', 0, this));
    } else this.crew.speaker('recon').say('Командир, впереди гроза, верх облачности выше нас. Советую обойти — или пройти краем: там нас хуже видно, но снимки смажет болтанка.', 1);
  }

  // ---------- отход ----------
  planEgress() {
    const G = this.G, ac = G.ac;
    let best = null, bc = 1e9;
    const threats = G.intel.contacts.filter((c) => G.intel.threatOf(c) && c.conf >= 0.35);
    const entryX = G.mission.corridorX;
    for (let x = 40; x <= 620; x += 20) {
      const cp = { x, y: borderY(x) - 12 };
      let cost = dist(ac.x, ac.y, cp.x, cp.y) + dist(cp.x, cp.y, HOME.x, HOME.y) * 0.35;
      for (let i = 1; i <= 12; i++) {
        const px = ac.x + (cp.x - ac.x) * (i / 12), py = ac.y + (cp.y - ac.y) * (i / 12);
        for (const c of threats) {
          const th = G.intel.threatOf(c);
          if (ac.altFt > th.maxAltFt) continue;
          const d = dist(px, py, c.x, c.y);
          if (d < 45) cost += (45 - d) * 4;
        }
      }
      if (this.crew.suspect > 0.5 && Math.abs(x - entryX) < 50) cost += 90;
      if (cost < bc) { bc = cost; best = cp; }
    }
    return best;
  }

  prepareEgress(execute) {
    const G = this.G, ac = G.ac, sys = G.sys, crew = this.crew;
    const P = crew.speaker('pilot');
    if (execute && !isEnemy(ac.x, ac.y)) {
      this.egressing = true;
      ac.setRoute([{ x: HOME.x, y: HOME.y, name: 'БАЗА', home: true }]);
      if (ac.ap.mode !== 'MAN' && sys.flightLimits().apOk) ac.ap.mode = 'NAV';
      G.sensors.stopSar(); G.sensors.tasks = [];
      P.say(`Мы над своими — идём прямо на базу, ${Math.round(dist(ac.x, ac.y, HOME.x, HOME.y))} км.`, 1);
      return;
    }
    G.sensors.stopSar();
    G.sensors.tasks = [];
    G.sensors.watch = null;
    sys.emcon = Math.max(sys.emcon, 1);
    const cp = this.planEgress();
    this.egressPoint = cp;
    const lead = G.allies.alive().find((f) => f.role === 'fighter' && f.def.lead);
    if (lead) G.allies.order(lead, { type: 'cover' });
    const fuelNeed = this.fuelToHome();
    if (execute) {
      this.egressing = true;
      ac.setRoute([{ x: cp.x, y: cp.y + 25, name: 'ОТХОД' }, { x: cp.x, y: cp.y, name: 'ГРАНИЦА' }, { x: HOME.x, y: HOME.y, name: 'БАЗА', home: true }]);
      if (ac.ap.mode === 'MAN' && this.auto) P.say('Автопилота нет — веду вручную по маршруту отхода.', 1);
      if (sys.flightLimits().apOk && ac.ap.mode !== 'MAN') ac.ap.mode = 'NAV';
      ac.ap.altLocked = false;
      ac.ap.alt = Math.max(ac.altFt, Math.min(ac.ceilingFt() - 1500, 60000));
      this._quietAlt = G.t + 30;
      const eta = dist(ac.x, ac.y, cp.x, cp.y) / Math.max(0.1, ac.gs || ac.tas);
      P.say(`Уходим. Маршрут отхода через ${G.world.placeName(cp.x, cp.y + 20)}, до границы ${fmtDur(eta)}. Излучение — минимум. ${fuelNeed.ok ? 'Топлива хватает.' : 'Топлива впритык!'}`, 2);
      const R = crew.recon, C = crew.combat;
      if (!R.isPlayer) crew.later(4, () => R.say('Сворачиваю съёмку, люки закрыты.', 1, this));
      if (!C.isPlayer) crew.later(7, () => { sys.defense.readyTgt = 1; C.say(`Защита в готовности. ${lead ? 'Сокол прикрывает ворота.' : 'Прикрытия нет — смотрю в оба.'}`, 1, this); });
      if (G.mission.objectives.some((o) => o.id.endsWith('tx') && !o.check(G).done) && G.intel.unreported().length) crew.later(12, () => crew.speaker('recon').say('Напоминаю: часть данных не передана. Скажи «передай данные», когда будет безопаснее, или доставим на базе.', 1));
    } else {
      P.say(`Самолёт к отходу готов: съёмка свёрнута, люки закрыты, излучение минимальное. Маршрут через ${G.world.placeName(cp.x, cp.y + 20)}. Уходим по команде.`, 1);
    }
    G.bus.emit('egress', { cp, execute });
  }

  fuelToHome() {
    const G = this.G, ac = G.ac, sys = G.sys;
    const cp = this.egressPoint || { x: ac.x, y: borderY(ac.x) - 10 };
    const d = dist(ac.x, ac.y, cp.x, cp.y) + dist(cp.x, cp.y, HOME.x, HOME.y);
    const t = d / Math.max(0.15, ac.tas);
    const need = t * Math.max(0.9, sys.fuel.flow + sys.fuel.leak) * 1.1 + 1800;
    return { need, have: sys.fuel.kg, ok: sys.fuel.kg > need, d, t };
  }

  fuelCheck(force) {
    const G = this.G;
    const f = this.fuelToHome();
    const ratio = f.have / f.need;
    if (ratio < 1.35 && !this.said.has('joker')) {
      this.said.add('joker');
      this.say(`Топливо: остаток ${Math.round(f.have / 100) * 100} кг, на возврат нужно около ${Math.round(f.need / 100) * 100}. Это рубеж — скоро пора домой.`, 2);
    }
    if ((ratio < 1.05 && !this.said.has('bingo')) || (force && ratio < 1.2)) {
      this.said.add('bingo');
      const tanker = G.allies.alive().find((x) => x.role === 'tanker');
      G.decide({
        id: 'bingo', title: 'Минимальный остаток топлива', fromRole: 'pilot',
        text: `Топлива только на возврат${ratio < 1 ? ' — и то не хватает' : ''}. ${tanker ? '«Колодец» может выйти навстречу к границе.' : 'Заправщика в этот раз нет.'}`,
        options: [
          { label: 'Немедленно домой', kw: /домой|уход|сейчас/, act: () => this.prepareEgress(true) },
          ...(tanker ? [{ label: 'Домой + встреча с заправщиком', kw: /заправ|колод/, act: () => { this.prepareEgress(true); tanker.dir = { type: 'rendezvous' }; G.allies.radio(tanker, 'Колодец понял, выдвигаемся навстречу. Ждём у границы.'); } }] : []),
          { label: 'Ещё немного поработать', kw: /еще|работ|продолж/, act: () => this.crew.speaker('pilot').say('Рискованно. Даю пять минут, потом настаиваю.') },
        ],
        timeout: 40, def: 0,
      });
    }
  }

  refuelAvailable(f) {
    const G = this.G;
    if (this.refuelT > 0 || this._refOff) return;
    this._refOff = true;
    G.decide({
      id: 'refuel', title: 'Дозаправка', fromRole: 'pilot', text: `«${f.call}» рядом и готов отдать топливо. Подходим к конусу? Это займёт пару минут.`,
      options: [
        { label: 'Заправляемся', kw: /да|заправ/, act: () => { this.refuelT = (G.sys.fuel.cap - G.sys.fuel.kg) / 60; G.ac.ap.mach = 0.7; this.crew.speaker('pilot').say('Подхожу к конусу... Есть контакт. Топливо пошло.'); G.allies.radio(f, 'Контакт есть, качаем.'); } },
        { label: 'Не нужно', kw: /нет|не нуж/, act: () => this.crew.speaker('pilot').say('Обойдёмся.') },
      ],
      timeout: 30, def: 0,
    });
  }

  // ---------- реплики о небе и о деле ----------
  ambient() {
    const G = this.G, ac = G.ac, w = G.weather;
    const lines = [];
    const sun = w.sun().el * 57.3;
    const deep = ac.y - borderY(ac.x);
    if (sun > -4 && sun < 8 && w.clock > 12) lines.push('Красиво сегодня. Жаль, нельзя никому рассказать, где мы это видели.', 'Закат на этой высоте длится вдвое дольше, чем у них внизу.', 'Смотрите на крыло — горит, как медное.');
    if (sun > -6 && sun < 10 && w.clock < 12) lines.push('Рассвет. У нас он наступает раньше, чем у тех, кто внизу.');
    if (sun < -10) lines.push('Внизу огни. Там люди спят и не знают, что мы над ними.', 'Ночью на этой высоте кажется, что мы одни во всём мире. Хорошо бы так и было.');
    if (deep > 60) lines.push(`Мы в ${Math.round(deep)} км за линией. Если что — до своих минут ${Math.round(deep / Math.max(0.1, ac.gs) / 60)}.`, 'Помните инструктаж? «Сирин» дороже всей эскадрильи вместе взятой. Так что — аккуратно.');
    if (G.sys.nominal()) lines.push('Машина идёт как по рельсам. Даже скучно — и слава богу.');
    const hist = G.career.history || [];
    if (hist.length > 2) { const h = pickOne(hist.slice(-6)); lines.push(`Помните «${h.code}»? ${h.success ? 'Тогда всё прошло чисто.' : 'Тогда нам досталось.'}`); }
    if (G.allies.alive().some((f) => f.key === 'grom1')) lines.push('Гром опять рвётся в бой. Придерживайте его, а то наломает дров.');
    if (!lines.length) return;
    const l = pickOne(lines);
    if (this.said.has('amb' + l) && rnd() < 0.8) return;
    this.said.add('amb' + l);
    this.say(l, 0);
  }
}

export { fmtHdg };
