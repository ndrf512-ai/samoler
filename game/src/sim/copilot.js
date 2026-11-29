// Напарник — полноценный второй член экипажа с собственной зоной ответственности.
//
// Он не ждёт команд: сам следит за самолётом (мониторы трендов), сам выполняет
// свою часть работы (пилотирование или разведка — в зависимости от кресла),
// сообщает о проблемах заранее, предлагает решения (игрок соглашается или нет),
// берёт на себя процедуры в аварийных ситуациях и разговаривает в спокойном полёте.
import { clamp, dist, bearing, angDiff, norm360, fromBearing, rnd, pickOne, sectorName, plural, fmtHdg, fmtDur, clockPos, fmtInt } from '../core/util.js';
import { borderY, isEnemy, HOME } from '../world/world.js';
import { KINDS } from './catalog.js';
import { TYPE_NAMES } from './missions.js';
import { AREAS } from './systems.js';
import { LEVELS } from './airframe.js';
import { makeMonitors, reconGeometry } from './crew/monitors.js';
import { execIntent, resolveContact } from './crew/commands.js';

export const ALTERNATES = [
  { name: 'Заря-Северный', x: 100, y: 62 },
  { name: 'Берёзов-2', x: 252, y: 72 },
  { name: 'Каменск', x: 418, y: 58 },
  { name: 'Светлогорск', x: 556, y: 88 },
];

const DUTIES = {
  pilot: ['flight', 'engines', 'fuel', 'electrical', 'hydraulics', 'def', 'airframe'],
  operator: ['sens', 'nav', 'comm', 'comp', 'cooling', 'allies'],
};

export class Copilot {
  constructor(G, playerRole) {
    this.G = G;
    this.name = 'Ветров';
    this.playerRole = playerRole;
    this.role = playerRole === 'pilot' ? 'operator' : 'pilot';
    this.seat = this.role === 'pilot' ? 'front' : 'rear';
    this.title = this.role === 'pilot' ? 'командир экипажа' : 'штурман-оператор';
    this.duties = new Set(DUTIES[this.role]);
    this.control = this.role === 'operator' ? { flight: 'player', sensors: 'ai' } : { flight: 'ai', sensors: 'player' };
    this.autonomy = 0.65;
    this.activity = { text: 'Предполётная проверка', area: 'systems', look: 'panel', hands: 'console', t: 0 };
    this.stress = 0;
    this.said = new Set();
    this.lastContact = null;
    this.pending = null;
    this.suspect = 0;
    this.lastRwr = new Set();
    this.sigSaid = 0;
    this.lastReroute = -999;
    this.egressing = false;
    this.ambT = 40;
    this.chkT = 2;
    this.workT = 5;
    this.statusT = 900;
    this.autoSaidT = -99;
    this.level = 0;
    this.monitors = makeMonitors(this);
    this.wire();
  }

  // ---------- речь и деятельность ----------
  say(text, prio = 1) { this.G.crewSay(text, prio); }
  isMine(area) { return this.duties.has(area); }
  setActivity(text, area = 'systems', look = 'panel', hands = null) {
    this.activity = { text, area, look, hands: hands || (look === 'out' ? 'stick' : 'console'), t: this.G.t };
  }
  observe(area, text, id, kind = 'watch') {
    this.setActivity(kind === 'resolved' ? 'Наблюдение за обстановкой' : `Слежу: ${AREAS[area]?.name.toLowerCase() || area}`, area, 'panel');
    this.say(text, 1);
    this.G.bus.emit('crewObserve', { area, text, id, kind });
  }
  propose(spec) { this.G.propose({ ...spec, from: this.name }); }

  // ---------- подписки ----------
  wire() {
    const G = this.G, bus = G.bus;
    // автоматика сделала что-то — напарник рассказывает о важном и о своей зоне
    bus.on('autoAction', (ev) => {
      const lvl = ev.level;
      const mine = this.isMine(ev.area);
      if (lvl === 'warning') { ev.spoken = true; this.stress = Math.min(1, this.stress + 0.25); this.setActivity(`Аварийная процедура: ${AREAS[ev.area]?.name.toLowerCase() || ''}`, ev.area, 'panel'); this.say(ev.text, 3); return; }
      if (lvl === 'caution') { ev.spoken = true; this.setActivity(`Устраняю: ${AREAS[ev.area]?.name.toLowerCase() || ''}`, ev.area, 'panel'); this.say(ev.text, 2); return; }
      if (mine && G.t - this.autoSaidT > 20) { ev.spoken = true; this.autoSaidT = G.t; this.say(ev.text, 1); }
    });
    bus.on('sysDecision', (spec) => this.decideFromSystems(spec));
    bus.on('decisionDone', ({ d, o }) => this.reactDecision(d, o));
    bus.on('proposalDone', ({ p, accepted, auto }) => { if (auto) return; if (!accepted && rnd() < 0.5) G.timers.push({ t: G.t + 1.5, fn: () => {} }); });
    bus.on('apDisconnect', ({ why }) => this.say(`Автопилот отключился — ${why}. ${this.role === 'pilot' ? 'Держу вручную.' : 'Самолёт в ручном, держи!'}`, 3));
    bus.on('airframeHit', ({ main, affected }) => {
      this.stress = 1;
      this.setActivity('Оценка повреждений', 'airframe', 'panel');
      G.timers.push({ t: G.t + 4, fn: () => this.say(`Попадание в ${main.name.toLowerCase()}${affected.length > 1 ? `, задеты ещё ${affected.length - 1} ${plural(affected.length - 1, 'отсек', 'отсека', 'отсеков')}` : ''}. Разбираюсь.`, 2) });
    });
    bus.on('componentHeavy', (c) => G.timers.push({ t: G.t + 6, fn: () => this.say(`${c.name}: серьёзные разрушения. ${this.componentEffect(c)}`, 2) }));
    bus.on('fireOut', (c) => {});
    bus.on('fireCritical', (c) => this.say(`Пожар в баке не унимается! ${c.name}! Нужно решать немедленно!`, 3));
    bus.on('overG', () => this.say('Не тяни так! Повреждённое крыло не выдержит перегрузку!', 3));
    bus.on('esmNew', (tr) => {
      if (tr.air || G.t < 6) return;
      const a = G.mission.aoi;
      const toAoi = Math.abs(angDiff(tr.brg, bearing(G.ac.x, G.ac.y, a.x, a.y))) < 25;
      const interesting = (toAoi && tr.em.type !== 'comms') || (tr.em.type === 'fc' && tr.d < 110);
      if (interesting && !this.said.has('sig' + tr.id) && G.t - (this._sigT ?? -99) > 50 && this.sigSaid++ < 6) {
        this._sigT = G.t;
        this.said.add('sig' + tr.id);
        this.setActivity(`Анализ сигнала ${tr.id}`, 'sens', 'panel', 'keyboard');
        this.say(`Получаю интересный сигнал. Пеленг ${fmtHdg(tr.brg)}, ${tr.band}-диапазон. Источник пока неизвестен.`, 2);
        if (this.control.sensors === 'ai' && !G.sensors.focus) G.sensors.focus = tr;
      }
    });
    bus.on('esmClass', (tr) => { if (!tr.air && this.said.has('sig' + tr.id)) this.say(`Сигнал ${tr.id} классифицирован как военный: ${tr.classText}.`, 1); });
    bus.on('esmIdent', (tr) => { if (!tr.air && this.said.has('sig' + tr.id)) this.say(`Анализ ${tr.id} завершён: ${tr.classText}. ${tr.fix ? `Место — ±${tr.fix.errMaj.toFixed(1)} км.` : 'Для координат нужна база пеленгования.'}`, 2); });
    bus.on('esmDecoy', (tr) => this.say(`${tr.id}: слишком чистый сигнал. Ни дрейфа, ни прыжков частоты. Похоже на имитатор — ложная цель.`, 2));
    bus.on('contactConfirmed', (c) => {
      this.lastContact = c;
      const a = G.mission.aoi;
      const near = dist(c.x, c.y, a.x, a.y) < a.r * 1.5 || (G.intel.threatOf(c) && dist(c.x, c.y, G.ac.x, G.ac.y) < 80);
      if (!near) return;
      if (c.best === 'decoy') this.say(`${c.id} — ложная цель, подтверждено двумя средствами.`, 1);
      else this.say(`${c.id} подтверждён: ${KINDS[c.best]?.name.toLowerCase()}. Данные двух независимых средств совпадают.`, 1);
    });
    bus.on('taskStart', (t) => this.setActivity(`${{ sar: 'Съёмка РСА', eo: 'Оптическая съёмка', lorop: 'Съёмка ЛОРОП', flir: 'Тепловизор' }[t.type]}${t.target?.id ? ' — ' + t.target.id : ''}`, 'sens', 'panel', 'stick2'));
    bus.on('taskDone', ({ task, found, q }) => {
      const nm = { sar: 'РСА', eo: 'Оптика', lorop: 'Длиннофокусная камера', flir: 'Тепловизор' }[task.type];
      if ((task.by === 'watch' || task.by === 'ai') && !found.length) return;
      if (!found.length) this.say(`${nm}: в кадре ничего значимого${q < 0.4 ? ', видимость плохая' : ''}.`, 1);
      else this.say(`${nm}: ${found.length} ${plural(found.length, 'объект', 'объекта', 'объектов')} в кадре. ${found[0].text}${found.length > 1 ? ' и др.' : ''}.`, 1);
    });
    bus.on('taskFail', (t) => this.say(`Съёмка прервана: ${t.failed}.`, 1));
    bus.on('comint', (e) => {
      if (e.kind === 'hunt' && !this.said.has('hunt' + Math.floor(G.t / 120))) {
        this.said.add('hunt' + Math.floor(G.t / 120));
        this.suspect = Math.min(1, this.suspect + 0.4);
        this.say(`Перехват: «${e.text}» Это про нас.`, 2);
      } else if (e.kind === 'survivors') this.say(`Есть выход на аварийной частоте! «${e.text}» Пеленг ${fmtHdg(e.brg)}.`, 3);
      else if (e.kind === 'schedule' && !this.said.has('sched' + e.src.id)) { this.said.add('sched' + e.src.id); this.say(`Перехватил график дежурства: ${e.text}`, 1); }
      else if (e.enc && !this.said.has('enc' + e.src.id)) { this.said.add('enc' + e.src.id); this.say(`Шифрованный трафик высшей категории, пеленг ${fmtHdg(e.brg)}. Так охраняют что-то важное.`, 2); }
    });
    bus.on('activity', ({ c, text }) => this.say(`${c.id}: ${text}. Фиксирую.`, 1));
    bus.on('txStart', (p) => { this.setActivity(p.method === 'satcom' ? 'Передача по спутнику' : 'Передача через «Око»', 'comm', 'panel', 'keyboard'); this.say(p.method === 'satcom' ? `Передаю пакет по спутнику: ${p.list.length} ${plural(p.list.length, 'контакт', 'контакта', 'контактов')}. Секунд ${Math.round(p.dur)} мы излучаем.` : `Сбрасываю данные через «Око» узким лучом. Секунд ${Math.round(p.dur)}.`, 1); });
    bus.on('txDone', () => G.comms.command(pickOne(['Данные приняты. Хорошая работа, Сирин.', 'Пакет получен, обрабатываем.', 'Принято. Продолжайте по плану.'])));
    bus.on('txFail', ({ why }) => this.say(`Передача сорвалась: ${why}.`, 2));
    bus.on('maws', ({ brg, d }) => { this.stress = 1; this.setActivity('Ракетная атака', 'def', `threat:${brg}`, 'stick'); this.say(`Пуск ракеты! На ${clockPos(angDiff(G.ac.hdg, brg))} часов, ${Math.round(d)} километров!`, 3); });
    bus.on('miss', () => this.say(pickOne(['Ушла! Ракета прошла мимо.', 'Мимо! Сработали ловушки.', 'Промах. Живём.']), 2));
    bus.on('enemyTier', ({ tier }) => {
      if (tier === 1) G.timers.push({ t: G.t + 20, fn: () => this.say('Эфир стал гуще. Кто-то включил лишние станции.', 1) });
      if (tier === 2) G.timers.push({ t: G.t + 15, fn: () => this.say('Похоже, нас ищут целенаправленно. Режимы РЛС поменялись, патрули перестроились.', 2) });
      if (tier === 3) G.timers.push({ t: G.t + 10, fn: () => this.say('Весь район проснулся. Это охота. На нас.', 2) });
    });
    bus.on('enemyHunters', () => G.timers.push({ t: G.t + 60, fn: () => { const ok = G.allies.alive().find((f) => f.role === 'awacs'); if (ok) G.allies.radio(ok, 'Сирин, взлёт пары с аэродрома, очень быстрые, РЛС не включают. Таких раньше не видели.'); } }));
    bus.on('ambushSprung', () => this.say('Внимание! Новый излучатель совсем рядом — РЛС наведения включилась в упор! Это засада!', 3));
    bus.on('waypoint', ({ wp }) => { if (wp.say) this.say(wp.say, 1); });
    bus.on('allyDown', ({ f }) => G.timers.push({ t: G.t + 2, fn: () => this.say(`${f.call} сбит... ${f.def.name ? f.def.name[0].toUpperCase() + f.def.name.slice(1) : 'Экипаж'} — надеюсь, успели катапультироваться.`, 3) }));
    bus.on('allyHit', ({ f }) => this.say(`${f.call} получил повреждения.`, 2));
    bus.on('enemyDetect', () => { this.suspect = Math.min(1, this.suspect + 0.04); });
    bus.on('routeEnd', () => { if (!this.egressing) this.say('Маршрут закончился, встаю в вираж здесь. Куда дальше?', 1); });
  }

  // ---------- главный цикл ----------
  update(dt, dtReal) {
    const G = this.G;
    if (dt > 0) {
      for (const m of this.monitors) m.update(dt);
      this.chkT -= dt;
      if (this.chkT <= 0) { this.chkT = 2.5; this.analyze(); }
      if (this.control.sensors === 'ai') this.autoSensors(dt);
      if (this.isMine('sens') || this.control.sensors === 'ai') reconGeometry(this, dt);
      this.survivability();
      this.phases(dt);
      this.work(dt);
      this.handFly(dt);
      this.engineRelight(dt);
      this.stress = Math.max(0, this.stress - dt * 0.004);
      if (this.refuelT > 0) {
        this.refuelT -= dt;
        G.sys.fuel.kg = Math.min(G.sys.fuel.cap, G.sys.fuel.kg + dt * 60);
        if (this.refuelT <= 0) this.say('Дозаправка закончена. Баки полные, спасибо «Колодцу».', 1);
      }
    }
    if (dtReal > 0 && this.isCalm()) { this.ambT -= dtReal; if (this.ambT <= 0) { this.ambT = 60 + rnd() * 80; this.ambient(); } }
  }

  isCalm() {
    const G = this.G;
    return !G.sensors.rwr.some((r) => r.lock) && !G.combat.threatToUs().length && !G.decisions.length && !G.proposals.length && G.enemy.tier < 3 && performance.now() - (G.lastMsgAt || 0) > 20000 && this.level < 2;
  }

  // Текущая работа напарника — видна в интерфейсе и в анимации кабины
  work(dt) {
    const G = this.G, ac = G.ac;
    this.workT -= dt;
    if (this.workT > 0) return;
    this.workT = 18 + rnd() * 25;
    if (G.t - this.activity.t < 12 && this.activity.area !== 'idle') return;
    const opts = [];
    if (this.role === 'operator' || this.control.sensors === 'ai') {
      const f = G.sensors.focus;
      if (f && f.active) opts.push([`Анализ сигнала ${f.id} — ${Math.round(f.progress * 100)}%`, 'sens', 'panel', 'keyboard']);
      if (G.sensors.activeTracks().length) opts.push(['Сверяю пеленги', 'sens', 'panel', 'keyboard']);
      opts.push(['Слушаю эфир', 'comm', 'panel', 'console']);
      if (G.intel.contacts.length) opts.push([`Разбираю снимки и объекты (${G.intel.contacts.length})`, 'sens', 'panel', 'stick2']);
      if (G.allies.alive().length) opts.push(['Связь с группой прикрытия', 'allies', 'panel', 'console']);
    }
    if (this.role === 'pilot' || this.control.flight === 'ai') {
      opts.push(['Пилотирование', 'flight', 'out', 'stick']);
      opts.push(['Смотрю за воздухом', 'flight', 'out-left', 'stick']);
      opts.push(['Смотрю за воздухом', 'flight', 'out-right', 'stick']);
      opts.push(['Контроль двигателей и топлива', 'engines', 'panel', 'throttle']);
    }
    opts.push(['Контроль систем', 'systems', 'panel', 'console']);
    const o = pickOne(opts);
    this.setActivity(o[0], o[1], o[2], o[3]);
  }

  // ---------- ручное пилотирование напарником (когда автопилот недоступен) ----------
  handFly(dt) {
    const G = this.G, ac = G.ac;
    if (ac.ap.mode !== 'MAN' || ac.phase === 'landed' || ac.phase === 'lost') return;
    if (this.control.flight !== 'ai') {
      // игрок пилотирует; если он бросил ручку надолго — предлагаем помощь
      const idle = Math.abs(ac.manual.roll) < 0.02 && Math.abs(ac.manual.pitch) < 0.02;
      this._idleT = idle ? (this._idleT || 0) + dt : 0;
      if (this._idleT > 45 && !G.sys.flightLimits().apOk && !this.said.has('offerFly' + Math.floor(G.t / 600))) {
        this.said.add('offerFly' + Math.floor(G.t / 600));
        this.propose({ id: 'takeFly', area: 'flight', text: 'Автопилот недоступен, а самолёт летит сам по себе. Давай я поведу из своей кабины, а ты займись остальным?', accept: () => { this.control.flight = 'ai'; this.say('Взял управление. Веду плавно.'); }, decline: () => this.say('Понял, самолёт твой.'), timeout: 20, def: 'accept' });
      }
      return;
    }
    // цель: точка маршрута, заданный курс или вираж — как автопилот, но «руками»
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
    ac.manual.pitch = clamp((altTgt - ac.altFt) / 6000 - ac.vsFpm / 9000, -0.6, 0.6);
    if (!lim.atOk) ac.manualThrottle = clamp(0.85 + (0.78 - ac.mach) * 2, 0.4, 1);
    this.setActivity('Ручное пилотирование', 'flight', 'out', 'stick');
  }

  // предложение перезапустить исправный двигатель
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
      this.propose({ id: 'relight' + e.i, area: 'engines', text: `Двигатель ${e.i + 1} выключен, но по диагностике цел. Высота позволяет — попробуем запустить?`, accept: () => { const r = G.sys.action('eng.relight', e.i); this.say(r.ok ? 'Запуск… следим за температурой.' : `Не выходит: ${r.msg}.`); }, decline: () => this.say('Понял, летим на одном.'), timeout: 25, def: G.sys.eng.every((x) => !x.run) ? 'accept' : 'decline' });
    }
  }

  // ---------- живучесть ----------
  survivability() {
    const G = this.G;
    const L = G.airframe.level;
    if (L === this.level) return;
    const prev = this.level;
    this.level = L;
    G.bus.emit('survLevel', { level: L, prev });
    if (L <= prev) {
      if (L === 0) this.say('Все параметры в норме. Хорошо.', 1);
      return;
    }
    if (L === 1) this.say('Есть повреждения, но некритично — основные системы работают.', 2);
    if (L === 2) {
      this.setActivity('Перераспределение ресурсов', 'airframe', 'panel');
      const off = [];
      for (const id of ['lorop', 'eo', 'wxr']) { const u = G.sys.by[id]; if (u.mode === 'on' && !G.sensors.tasks.length) { u.mode = 'stby'; off.push(u.short); } }
      if (G.sys.cooling.load > G.sys.cooling.cap * 0.8) G.sys.cooling.limitLoad = true;
      this.say(`Серьёзные повреждения. Отключаю второстепенное${off.length ? ` (${off.join(', ')})` : ''}, перераспределяю питание и охлаждение. Летим.`, 2);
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
      id: 'critical', title: emerg ? 'Аварийный режим' : 'Критическое состояние',
      text: `Повреждения: ${dmg || 'несколько систем'}. ${f.ok ? 'Топлива до базы хватает.' : 'Топлива до базы впритык.'} Ближайший аэродром — ${alt.name}, ${Math.round(dist(ac.x, ac.y, alt.x, alt.y))} км. Что делаем?`,
      options: [
        { label: `Аварийная посадка: ${alt.name}`, kw: /посад|аэродр|ближ/, act: () => this.emergencyLanding() },
        { label: 'Уходим домой', kw: /домой|баз|уход/, act: () => { this.prepareEgress(true); G.allies.requestEscortHome('самолёт повреждён'); } },
        { label: 'Меняем маршрут — подальше от ПВО', kw: /маршрут|обход|сменим/, act: () => { const cp = this.planEgress(); ac.directTo(cp.x, cp.y + 40, 'ОБХОД'); this.say('Ухожу от известных позиций ПВО. Задание пока не бросаем.'); } },
        { label: 'Продолжаем задание', kw: /продолж|остаемся|задани/, act: () => this.say('Понял. Продолжаем, но я держу аварийный план наготове. Скажешь «садимся» — сразу развернусь.') },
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
    if (isEnemy(ac.x, ac.y)) {
      const cp = this.planEgress();
      route.push({ x: cp.x, y: cp.y, name: 'ГРАНИЦА' });
    }
    route.push({ x: alt.x, y: alt.y, name: alt.name.toUpperCase(), home: true, airfield: alt });
    ac.setRoute(route);
    if (ac.ap.mode !== 'MAN') ac.ap.mode = 'NAV';
    G.emergencyField = alt;
    G.sensors.stopSar(); G.sensors.tasks = [];
    G.sys.emcon = Math.max(G.sys.emcon, 1);
    this.setActivity(`Аварийный заход: ${alt.name}`, 'flight', 'out', 'stick');
    this.say(`Идём на аварийную посадку: ${alt.name}, ${Math.round(dist(ac.x, ac.y, alt.x, alt.y))} км. Запрашиваю аэродром, предупреждаю группу.`, 2);
    G.comms.enqueue({ from: `${alt.name}-Старт`, kind: 'radio', text: 'Сирин, понял вас. Полоса свободна, аварийные службы на старте.' }, 5);
    G.allies.requestEscortHome('аварийная посадка');
  }

  // ---------- системные решения: автоматика исчерпала возможности ----------
  decideFromSystems(spec) {
    const G = this.G;
    const mine = this.isMine(spec.area);
    const lead = mine ? 'Автоматика не справляется. ' : '';
    G.decide({ ...spec, text: lead + spec.text });
  }

  reactDecision(d, o) {
    if (!o || d.auto) return;
    const risky = /риск|продолж|как есть|напрям/i.test(o.label);
    const safe = /домой|посад|уход|отвер|огранич|выключ|обой|малый/i.test(o.label);
    const G = this.G;
    G.timers.push({ t: G.t + 1.2, fn: () => {
      if (risky) this.say(pickOne(['Рискуем. Ладно, я слежу.', 'Принял. Но если пойдёт хуже — скажу сразу.', 'Хорошо. Держу руку на пульсе.']), 1);
      else if (safe) this.say(pickOne(['Правильно.', 'Разумно.', 'Согласен, делаю.']), 1);
    } });
  }

  // ---------- проверка систем по запросу ----------
  systemCheck() {
    const G = this.G, sys = G.sys, ac = G.ac;
    this.setActivity('Проверка систем', 'systems', 'panel', 'console');
    this.say('Проверяю.', 2);
    const step = (t, fn) => G.timers.push({ t: G.t + t, fn });
    step(2.5, () => {
      const e = sys.eng;
      const parts = e.map((x, i) => (!x.run ? `${i + 1}-й выключен` : x.vib > 1.2 || x.egt > 840 || x.health < 0.8 ? `${i + 1}-й — EGT ${Math.round(x.egt)}, вибрация ${x.vib.toFixed(1)}` : null)).filter(Boolean);
      this.say(parts.length ? `Двигатели: ${parts.join('; ')}.` : `Двигатели в норме, температуры ровные — ${Math.round(e[0].egt)} и ${Math.round(e[1].egt)}.`, 1);
    });
    step(5, () => {
      const h = sys.hyd.c;
      const hyd = h.A.press > 2600 && h.B.press > 2600 && !h.A.leak && !h.B.leak ? 'гидравлика без отклонений' : `гидравлика: A ${Math.round(h.A.press)}, B ${Math.round(h.B.press)}${h.A.leak || h.B.leak ? ', есть утечка' : ''}`;
      const el = sys.elec.mode === 'NORM' ? 'электрика в норме' : `электрика: ${{ SINGLE: 'один генератор', APU: 'только ВСУ', BACKUP: 'резервный генератор', EMERG: 'аккумулятор' }[sys.elec.mode]}`;
      const res = ac.altFt < 52000 && sys.elec.src.apu.health > 0.3 ? 'резервное питание доступно' : sys.elec.src.backup.health > 0.3 ? 'ВСУ на этой высоте не запустится, но резервный генератор готов' : 'резервов питания нет';
      this.say(`${hyd[0].toUpperCase() + hyd.slice(1)}, ${el}, ${res}.`, 1);
    });
    step(7.5, () => {
      const f = this.fuelToHome();
      const cool = sys.cooling.auto ? (Math.max(...Object.values(sys.cooling.bay)) < 0.75 ? 'охлаждение в автомате, температуры в норме' : 'охлаждение работает с нагрузкой') : 'охлаждение в ручном режиме';
      const sens = sys.list.filter((u) => u.group === 'sens' && (u.health < 0.55 || !u.powered)).map((u) => u.short);
      this.say(`Топливо ${(sys.fuel.kg / 1000).toFixed(1)} тонны, ${f.ok ? `до дома с запасом ${Math.round((f.have - f.need) / 100) * 100} кг` : 'до дома впритык'}. ${cool[0].toUpperCase() + cool.slice(1)}. ${sens.length ? `Разведкомплекс: проблемы — ${sens.join(', ')}.` : 'Разведкомплекс: все сенсоры работают.'}`, 1);
    });
    step(10, () => {
      const L = G.airframe.level;
      this.say(L === 0 ? 'Итого: самолёт полностью исправен.' : `Итого: ${LEVELS[L].toLowerCase()}. ${G.airframe.summary().slice(0, 2).map((c) => `${c.name} — ${Math.round(c.integrity * 100)}%`).join(', ')}.`, 1);
      this.setActivity('Наблюдение за обстановкой', 'idle', 'out');
    });
  }

  damageReport() {
    const G = this.G;
    const s = G.airframe.summary();
    if (!s.length) return 'Повреждений нет. Планер цел.';
    return `${LEVELS[G.airframe.level]}. ${s.map((c) => `${c.name} — ${Math.round(c.integrity * 100)}%${c.fire ? ', ПОЖАР' : ''}`).join('; ')}. ${G.sys.cautions().slice(0, 3).map((c) => c.text).join(', ')}.`;
  }

  // ---------- этапы полёта ----------
  phases(dt) {
    const G = this.G, ac = G.ac;
    const toBorder = ac.y - borderY(ac.x);
    if (!this.said.has('preEntry') && toBorder > -18 && toBorder < 0 && !this.egressing) {
      this.said.add('preEntry');
      const sys = G.sys;
      this.setActivity('Проверка перед входом', 'systems', 'panel', 'console');
      this.say(`Через пару минут линия. Проверка перед входом: излучение — ${['свободное, советую ограничить', 'ограниченное', 'молчание'][sys.emcon]}, люки закрыты, ловушки — ${sys.cm.chaff + sys.cm.flares}, РЭП в резерве. Готовы.`, 1);
    }
    if (this.egressing && !this.said.has('home') && G.wasEnemy && !isEnemy(ac.x, ac.y)) {
      this.said.add('home');
      G.timers.push({ t: G.t + 6, fn: () => this.say(`Мы дома. Можно выдохнуть. ${G.intel.unreported().length ? 'Остальные данные доставим на борту.' : 'Все данные переданы.'}`, 1) });
    }
    this.statusT -= dt;
    if (this.statusT <= 0) {
      this.statusT = 1200 + rnd() * 600;
      if (this.isCalm()) {
        const f = this.fuelToHome();
        const lvl = G.airframe.level;
        this.say(`${Math.round(G.t / 60)} минут в полёте. Топливо ${f.ok ? 'по плану' : 'на пределе'}, ${lvl ? 'повреждения под контролем' : 'системы в норме'}, ${G.enemy.tier === 0 && this.suspect < 0.3 ? 'противник спокоен' : 'противник насторожен'}.`, 1);
      }
    }
  }

  analyze() {
    const G = this.G, ac = G.ac, sys = G.sys;
    // СПО: захваты
    const locks = G.sensors.rwr.filter((r) => r.lock);
    const keyNow = new Set(locks.map((r) => `${r.sym}${Math.round(r.brg / 20)}`));
    for (const r of locks) {
      const k = `${r.sym}${Math.round(r.brg / 20)}`;
      if (!this.lastRwr.has(k)) {
        this.suspect = 1;
        this.say(`Нас захватили! ${r.air ? 'Бортовая РЛС' : 'Наведение ' + r.sym}, на ${clockPos(angDiff(ac.hdg, r.brg))} часов!`, 3);
        G.bus.emit('lockWarn', r);
        if (this.autonomy > 0.5 && sys.emcon < 2 && sys.avail('ecm') && !sys.ecmActive) G.timers.push({ t: G.t + 5, fn: () => { if (G.sensors.rwr.some((x) => x.lock) && !sys.ecmActive) { sys.ecmActive = true; sys.setMode('ecm', 'on'); this.say('Захват держится. Включаю РЭП.', 2); } } });
        if (!r.air && (this.control.flight === 'ai' || this.autonomy > 0.8)) {
          const away = norm360(r.brg + 180);
          this.say(`Отворачиваю от него — курс ${fmtHdg(away)}.`, 2);
          ac.tempHeading(away, 90, () => this.say('Захвата нет. Возвращаюсь к прежней задаче.', 1));
        }
      }
    }
    this.lastRwr = keyNow;
    if (!locks.length && sys.ecmActive && !G.combat.threatToUs().length && G.t - (this._ecmT ||= G.t) > 20) { sys.ecmActive = false; sys.setMode('ecm', 'stby'); this._ecmT = 0; this.say('Угрозы нет, РЭП выключаю — не будем светиться.', 1); }
    if (locks.length) this._ecmT = G.t;

    // истребители рядом
    for (const p of G.allies.picture.values()) {
      if (p.a.type !== 'fighter' && p.a.type !== 'hunter') continue;
      const d = dist(ac.x, ac.y, p.x, p.y);
      const k = 'close' + (p.a.group || p.a.id);
      if (d < 70 && !this.said.has(k)) {
        this.said.add(k);
        const toUs = Math.abs(angDiff(p.hdg, bearing(p.x, p.y, ac.x, ac.y))) < 35;
        this.say(toUs ? `Истребители в ${Math.round(d)} км, идут на нас. Похоже, нас сопровождают.` : `Истребители в ${Math.round(d)} км, пока мимо. Держу на контроле.`, toUs ? 2 : 1);
        if (toUs && !this.said.has('fdec' + k)) { this.said.add('fdec' + k); this.fighterDecision(p); }
      }
    }
    // призрак-перехватчик (первое появление «Охотника»)
    // топливо
    this.fuelCheck(false);
    // инверсия
    if (G.weather.contrail(ac.altFt) && G.weather.daylight() > 0.5 && isEnemy(ac.x, ac.y) && !this.said.has('contrail' + Math.floor(ac.altFt / 4000))) {
      this.said.add('contrail' + Math.floor(ac.altFt / 4000));
      const up = G.weather.contrailHi + 2500, dn = G.weather.contrailLo - 2500;
      G.decide({
        id: 'contrail', title: 'Инверсионный след',
        text: `Мы рисуем инверсионный след — днём его видно за десятки километров. Слой ${Math.round(G.weather.contrailLo / 1000)}–${Math.round(G.weather.contrailHi / 1000)} тыс. фт.`,
        options: [
          { label: `Набрать ${Math.round(up / 1000)} тыс.`, kw: /наб|выше|вверх/, act: () => { ac.ap.alt = Math.min(up, ac.ceilingFt()); ac.ap.altLocked = true; this.say('Набираю. След исчезнет.'); } },
          { label: `Снизиться до ${Math.round(dn / 1000)} тыс.`, kw: /сниз|ниже|вниз/, act: () => { ac.ap.alt = dn; ac.ap.altLocked = true; this.say('Снижаюсь под слой.'); } },
          { label: 'Оставить как есть', kw: /остав|ничего|так/, act: () => this.say('Как скажешь. Но нас видно.') },
        ],
        timeout: 30, def: 0,
      });
    }
    // гроза по курсу
    const ahead = ac.ahead(35);
    const st = G.weather.nearestStorm(ahead.x, ahead.y);
    if (st.storm && st.d < 5 && ac.altKm < st.storm.top + 1 && !this.said.has('storm' + G.weather.storms.indexOf(st.storm))) {
      this.said.add('storm' + G.weather.storms.indexOf(st.storm));
      if (this.control.flight === 'ai') {
        const side = angDiff(ac.hdg, bearing(ac.x, ac.y, st.storm.x, st.storm.y)) > 0 ? -1 : 1;
        const p = fromBearing(st.storm.x, st.storm.y, ac.hdg + 90 * side, st.storm.r + 12);
        ac.directTo(p.x, p.y, 'ОБХОД');
        this.say(`Впереди грозовой очаг. Обхожу ${side < 0 ? 'слева' : 'справа'}. Кстати, противнику в грозе нас видеть сложнее.`, 1);
      } else this.say('Впереди гроза, верх облачности выше нас. Советую обойти — или пройти краем, там нас хуже видно, но потрясёт.', 1);
    }
    // угрозы на маршруте
    this.routeThreatCheck();
    // прогресс задания
    this.objectiveCheck();
  }

  fighterDecision(p) {
    const G = this.G, ac = G.ac;
    const away = norm360(bearing(p.x, p.y, ac.x, ac.y));
    G.decide({
      id: 'fighters', title: 'Истребители противника',
      text: `Группа истребителей идёт к нам, ${Math.round(dist(ac.x, ac.y, p.x, p.y))} км. Мы для них почти невидимы, но на ИК-визире могут зацепить.`,
      options: [
        { label: 'Отвернуть и снизить заметность', kw: /отвер|уход|скрыт/, act: () => { ac.ap.dash = false; ac.ap.mach = 0.78; G.sys.emcon = 2; ac.tempHeading(away, 120, () => { G.sys.emcon = 1; this.say('Отворот закончен, возвращаюсь к задаче.'); }); this.say(`Отворачиваю на ${fmtHdg(away)}, малый газ, полное молчание.`); } },
        { label: 'Продолжать, прикрытие разберётся', kw: /продолж|прикрыт|сокол/, act: () => { this.say('Продолжаем. Сокол, на тебя вся надежда.'); const lead = G.allies.alive().find((f) => f.role === 'fighter'); if (lead) G.allies.order(lead, { type: 'screen', group: p.a.group || p.a.id, dist: 28, keepAway: true, min: 45 }); } },
        { label: 'Набор высоты и разгон', kw: /набор|разгон|форсаж|выше/, act: () => { ac.ap.alt = ac.ceilingFt(); ac.ap.altLocked = true; ac.ap.dash = true; this.say('Форсаж, набор. Выше них не залезут — но и тепла от нас станет больше.'); G.timers.push({ t: G.t + 90, fn: () => { ac.ap.dash = false; } }); } },
      ],
      timeout: 20, def: this.control.flight === 'ai' ? 0 : 1,
    });
  }

  routeThreatCheck() {
    const G = this.G, ac = G.ac;
    const w = ac.currentWp();
    if (!w || G.t - this.lastReroute < 60 || this.egressing && ac.wp > 0) return;
    let worst = null;
    for (const c of G.intel.contacts) {
      const th = G.intel.threatOf(c);
      if (!th || c.conf < 0.5 || c.err > 10 || c.dropped) continue;
      if (ac.altFt > th.maxAltFt || this.said.has('rthr' + c.id)) continue;
      const danger = Math.min(th.range, 36);
      // ближайшая точка отрезка до угрозы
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
    const name = `${c.id} (${G.intel.short(c)})`;
    if (this.control.flight === 'ai' || this.autonomy > 0.85) {
      ac.directTo(p.x, p.y, 'ОБХОД');
      this.say(`Маршрут проходит в ${Math.round(d)} км от ${name}. Перестроил, обходим.`, 1);
    } else {
      G.decide({
        id: 'reroute' + c.id, title: 'Угроза на маршруте',
        text: `Следующий участок проходит в ${Math.round(d)} км от ${c.id} — ${G.intel.label(c).toLowerCase()}. Обходим?`,
        options: [
          { label: 'Обойти', kw: /обой|обход|да/, act: () => { ac.directTo(p.x, p.y, 'ОБХОД'); this.say('Обходим.'); } },
          { label: 'Идти напрямую', kw: /напрям|прямо|нет/, act: () => this.say('Идём напрямую. Держу РЭП наготове.') },
        ],
        timeout: 25, def: 0,
      });
    }
  }

  objectiveCheck() {
    const G = this.G, m = G.mission;
    for (const o of m.objectives) {
      if (o.announced || o.id === 'rtb') continue;
      const r = o.check(G);
      if (r.done) {
        o.announced = true;
        this.say(`Есть: ${o.text.toLowerCase()}${r.detail ? ` (${r.detail})` : ''}.`, 1);
        G.bus.emit('objective', o);
      } else if (r.fail && !o.failAnn) {
        o.failAnn = true;
        this.say(`Плохо: «${o.text}» — уже не выполнить.`, 2);
      }
    }
    const intelObjs = m.objectives.filter((o) => o.required && !['rtb', 'tx', 'e_tx', 'em_e_tx'].includes(o.id) && !o.id.endsWith('tx'));
    if (intelObjs.length && intelObjs.every((o) => o.announced) && !this.said.has('allIntel')) {
      this.said.add('allIntel');
      const relay = G.intel.relayAvailable();
      G.decide({
        id: 'txnow', title: 'Разведданные собраны',
        text: `Основные данные есть. Передать сейчас${relay ? ' — «Око» в зоне связи, это почти не демаскирует' : ' — только по спутнику, это короткое излучение'}? Или дождаться выхода из района.`,
        options: [
          { label: relay ? 'Передать через «Око»' : 'Передать по спутнику', kw: /перед|отправ|да/, act: () => { const r = G.intel.startReport('auto'); if (!r.ok) this.say(`Не выходит: ${r.why}.`); } },
          { label: 'Передать и уходить', kw: /уход|домой/, act: () => { G.intel.startReport('auto'); this.prepareEgress(true); } },
          { label: 'Позже', kw: /позже|потом|нет|подожд/, act: () => this.say('Хорошо. Напомню на выходе.') },
        ],
        timeout: 40, def: relay ? 0 : 2,
      });
    }
  }

  // Автоматическая работа сенсоров, если разведка на напарнике

  autoSensors(dt) {
    const G = this.G, s = G.sensors, ac = G.ac;
    this._asT = (this._asT || 0) - dt;
    if (this._asT > 0) return;
    this._asT = 9;
    // фокус анализатора на самом интересном
    const it = s.mostInteresting();
    if (it && (!s.focus || s.focus.progress >= 0.99 || !s.focus.active)) s.focus = it;
    if (s.tasks.length) return;
    // пассивная съёмка неподтверждённых контактов в зоне досягаемости
    const cands = G.intel.contacts.filter((c) => !c.confirmed && c.err < 2.5 && !c.dropped).sort((a, b) => dist(ac.x, ac.y, a.x, a.y) - dist(ac.x, ac.y, b.x, b.y));
    for (const c of cands) {
      const d = dist(ac.x, ac.y, c.x, c.y);
      const q = G.weather.opticalQuality(ac.x, ac.y, ac.altFt, c.x, c.y);
      const tried = c._tried || {};
      if (q > 0.5 && d < s.rangeOf('lorop') && !tried.lorop) { tried.lorop = 1; c._tried = tried; s.startTask('lorop', c.x, c.y, c, 'ai'); return; }
      if (d < s.rangeOf('flir') && !tried.flir) { tried.flir = 1; c._tried = tried; s.startTask('flir', c.x, c.y, c, 'ai'); return; }
    }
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
      if (this.suspect > 0.5 && Math.abs(x - entryX) < 50) cost += 90; // там, где нас видели, могут ждать
      if (cost < bc) { bc = cost; best = cp; }
    }
    return best;
  }

  prepareEgress(execute) {
    if (execute && !isEnemy(this.G.ac.x, this.G.ac.y)) {
      // уже над своей территорией — прямо на базу
      const G = this.G, ac = G.ac;
      this.egressing = true;
      ac.setRoute([{ x: HOME.x, y: HOME.y, name: 'БАЗА', home: true }]);
      if (ac.ap.mode !== 'MAN' && G.sys.flightLimits().apOk) ac.ap.mode = 'NAV';
      G.sensors.stopSar(); G.sensors.tasks = [];
      this.say(`Мы над своими — идём прямо на базу, ${Math.round(dist(ac.x, ac.y, HOME.x, HOME.y))} км.`, 1);
      return;
    }
    const G = this.G, ac = G.ac, sys = G.sys;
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
      if (ac.ap.mode === 'MAN' && this.control.flight === 'ai') this.say('Автопилота нет — веду вручную по маршруту отхода.', 1);
      if (G.sys.flightLimits().apOk && ac.ap.mode !== 'MAN') ac.ap.mode = 'NAV';
      ac.ap.altLocked = false;
      ac.ap.alt = Math.max(ac.altFt, Math.min(ac.ceilingFt() - 1500, 60000));
      const eta = dist(ac.x, ac.y, cp.x, cp.y) / Math.max(0.1, ac.gs || ac.tas);
      this.say(`Уходим. Маршрут отхода через ${G.world.placeName(cp.x, cp.y + 20)}, до границы ${fmtDur(eta)}. Излучение — минимум. ${fuelNeed.ok ? 'Топлива хватает.' : 'Топлива впритык!'}`, 2);
      if (G.mission.objectives.some((o) => o.id.endsWith('tx') && !o.check(G).done) && G.intel.unreported().length) G.timers.push({ t: G.t + 8, fn: () => this.say('Напоминаю: часть данных не передана. Скажи «передай данные», когда будет безопаснее, или доставим на базе.', 1) });
    } else {
      this.say(`Самолёт к отходу готов: съёмка свёрнута, люки закрыты, излучение минимальное. Маршрут через ${G.world.placeName(cp.x, cp.y + 20)}, Сокол прикрывает ворота. Уходим по команде.`, 1);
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
        id: 'bingo', title: 'Минимальный остаток топлива',
        text: `Топлива только на возврат${ratio < 1 ? ' — и то не хватает' : ''}. ${tanker ? '«Колодец» может выйти навстречу к границе.' : 'Заправщика в этот раз нет.'}`,
        options: [
          { label: 'Немедленно домой', kw: /домой|уход|сейчас/, act: () => this.prepareEgress(true) },
          ...(tanker ? [{ label: 'Домой + встреча с заправщиком', kw: /заправ|колод/, act: () => { this.prepareEgress(true); tanker.dir = { type: 'rendezvous' }; G.allies.radio(tanker, 'Колодец понял, выдвигаемся навстречу. Ждём у границы.'); } }] : []),
          { label: 'Ещё немного поработать', kw: /еще|работ|продолж/, act: () => this.say('Рискованно. Даю пять минут, потом настаиваю.') },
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
      id: 'refuel', title: 'Дозаправка', text: `«${f.call}» рядом и готов отдать топливо. Подходим к конусу? Это займёт пару минут.`,
      options: [
        { label: 'Заправляемся', kw: /да|заправ/, act: () => { this.refuelT = (G.sys.fuel.cap - G.sys.fuel.kg) / 60; G.ac.ap.mach = 0.7; this.say('Подхожу к конусу... Есть контакт. Топливо пошло.'); G.allies.radio(f, 'Контакт есть, качаем.'); } },
        { label: 'Не нужно', kw: /нет|не нуж/, act: () => this.say('Обойдёмся.') },
      ],
      timeout: 30, def: 0,
    });
  }

  // ---------- оборона от ракет (экстренная автономия) ----------

  missileDefense(m) {
    const G = this.G, ac = G.ac, sys = G.sys;
    G.combat.dispense('both');
    if (sys.avail('ecm') && sys.emcon < 2) { sys.ecmActive = true; sys.setMode('ecm', 'on'); }
    const brg = bearing(ac.x, ac.y, m.x, m.y);
    const rel = angDiff(ac.hdg, brg);
    const dir = rel > 0 ? -1 : 1; // разворот на 90° к ракете — «на траверз»
    const manual = ac.ap.mode === 'MAN' && this.control.flight === 'player';
    if (manual) {
      this.say(`Ловушки пошли! Крен ${dir < 0 ? 'влево' : 'вправо'}, резко!`, 3);
      G.timers.push({ t: G.t + 2.5, fn: () => { if (Math.abs(ac.bank) < 30 && !m.done) { this.say('Беру управление!', 3); ac.evade(dir, 18, ac.altFt > 50000 ? 3000 : -6000); } } });
    } else {
      ac.evade(dir, 18, ac.altFt > 50000 ? 3000 : -6000);
      this.say(`Ловушки, РЭП! Ухожу ${dir < 0 ? 'влево' : 'вправо'} на ракету!`, 3);
    }
    G.timers.push({ t: G.t + 5, fn: () => { if (!m.done) G.combat.dispense('both'); } });
  }

  // ---------- окружающая беседа ----------

  ambient() {
    const G = this.G, ac = G.ac, w = G.weather;
    const lines = [];
    const sun = w.sun().el * 57.3;
    const deep = ac.y - borderY(ac.x);
    if (sun > -4 && sun < 8 && w.clock > 12) lines.push('Красиво сегодня. Жаль, нельзя никому рассказать, где мы это видели.', 'Закат на этой высоте длится вдвое дольше, чем у них внизу.');
    if (sun > -6 && sun < 10 && w.clock < 12) lines.push('Рассвет. У нас он наступает раньше, чем у тех, кто внизу.', 'Солнце из-за горизонта — и все стёкла в кабине горят. Люблю этот момент.');
    if (sun < -10) lines.push('Звёзд сегодня — как над морем в детстве.', 'Внизу огни. Там люди спят и не знают, что мы над ними.', 'Ночью на этой высоте кажется, что мы одни во всём мире. Хорошо бы так и было.');
    if (deep > 60) lines.push(`Мы в ${Math.round(deep)} км за линией. Если что — до своих минут ${Math.round(deep / Math.max(0.1, ac.gs) / 60)}.`, 'Помнишь инструктаж? «Сирин» дороже всей эскадрильи вместе взятой. Так что — аккуратно.');
    if (G.sys.nominal()) lines.push('Все системы в норме. Тихо.', 'Машина идёт как по рельсам. Даже скучно — и слава богу.');
    if (w.storms.length) lines.push('Где-то слева сверкает. Гроза красивая, но лучше смотреть издалека.');
    const lead = G.allies.alive().find((f) => f.key === 'sokol1');
    if (lead) lines.push('Лебедев сегодня молчаливый. Значит, сосредоточен — это хорошо.');
    if (G.allies.alive().some((f) => f.key === 'grom1')) lines.push('Гром опять рвётся в бой. Ты его придерживай, а то наломает дров.');
    const hist = G.career.history || [];
    if (hist.length > 2) {
      const h = pickOne(hist.slice(-6));
      lines.push(`Помнишь «${h.code}»? ${h.success ? 'Тогда всё прошло чисто.' : 'Тогда нам досталось.'} Сегодня бы так же${h.success ? '' : ' не надо'}.`);
    }
    if (G.enemy.tier >= 1 && this.suspect > 0.3) lines.push('Слишком тихо в эфире после той суеты. Не нравится мне это.', 'Они меняют расписание. Похоже, нас ждут.');
    if (G.career.missionsDone >= 4 && G.enemy.mem.escalation > 3) lines.push('Противник учится. В прошлые разы на этом участке было пусто.');
    if (!lines.length) lines.push('Тихо.');
    const l = pickOne(lines);
    if (this.said.has('amb' + l) && rnd() < 0.8) return;
    this.said.add('amb' + l);
    this.say(l, 0);
  }

  // ---------- выполнение приказов игрока ----------

  // ---------- приказы игрока ----------
  handle(p) {
    const done = new Set();
    const replies = [];
    for (const it of p.intents) {
      if (done.has(it.intent)) continue;
      done.add(it.intent);
      const r = execIntent(this, it, p);
      if (r) replies.push(r);
    }
    if (!p.intents.length) replies.push(pickOne(['Не понял тебя. Скажи иначе — например: «курс 270», «запеленгуй источник», «проверь состояние систем», «уходим домой».', 'Повтори, не разобрал. Что делаем?']));
    if (replies.length) this.say(replies.join(' '), 2);
  }
  resolveContact(ref, fb = true) { return resolveContact(this, ref, fb); }

  enemyEstimate() {
    const G = this.G;
    const locks = G.sensors.rwr.filter((r) => r.lock).length;
    const hunt = G.sensors.comintLog.filter((e) => e.kind === 'hunt' && G.t - e.t < 900).length;
    const near = [...G.allies.picture.values()].filter((p) => (p.a.type === 'fighter' || p.a.type === 'hunter') && dist(p.x, p.y, G.ac.x, G.ac.y) < 120).length;
    const sc = locks * 3 + hunt * 2 + near + this.suspect * 3;
    if (sc < 1) return 'Признаков, что нас видят, нет. Эфир обычный, патрули по расписанию.';
    if (sc < 3) return 'Возможно, что-то заподозрили — активность выросла. Но прицельно нас пока не ищут.';
    if (sc < 6) return `Ищут. ${hunt ? 'В перехвате говорят о неопознанной цели.' : ''} ${near ? `Рядом ${near} ${plural(near, 'истребитель', 'истребителя', 'истребителей')}.` : ''} Предлагаю тише и не задерживаться.`;
    return 'Нас ведут, командир. Захваты, истребители, разговоры в эфире. Пора думать об отходе.';
  }

  missionReport() {
    const G = this.G, m = G.mission;
    const left = m.objectives.filter((o) => !o.check(G).done).map((o) => o.text.toLowerCase());
    if (!left.length) return 'Задание выполнено. Осталось вернуться.';
    return `${TYPE_NAMES[m.type]}. Осталось: ${left.slice(0, 4).join('; ')}.`;
  }

  signalReport() {
    const G = this.G, s = G.sensors;
    const tr = s.mostInteresting();
    const parts = [];
    if (tr) parts.push(`${tr.id}: пеленг ${fmtHdg(tr.brg)}, ${tr.classText}${tr.fix ? `, место ±${tr.fix.errMaj.toFixed(1)} км` : ', места пока нет'}`);
    const act = s.activeTracks().length;
    if (act > 1) parts.push(`всего активных излучателей ${act}`);
    const locks = s.rwr.filter((r) => r.lock).length;
    if (locks) parts.push(`захватов: ${locks}`);
    const air = [...G.allies.picture.values()].filter((p) => dist(p.x, p.y, G.ac.x, G.ac.y) < 150).length;
    if (air) parts.push(`воздушных целей рядом: ${air}`);
    if (!parts.length) return 'Пока ничего интересного. Эфир фоновый.';
    return parts.join('; ') + '.';
  }
}
