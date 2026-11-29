// Штурман-разведчик: радар, сенсоры, оптика и ИК, РТР, карта, анализ обстановки.
// Её данные — основа решений: оператор настраивает защиту по её классификации,
// пилот выбирает курс по её пеленгам. А ей нужна от пилота геометрия
// (база пеленгования), ровный полёт для съёмки и тишина от собственной РЭП.
import { clamp, dist, bearing, angDiff, norm360, fromBearing, rnd, pickOne, plural, fmtHdg, clockPos, radioHorizon } from '../../core/util.js';
import { KINDS } from '../catalog.js';
import { TYPE_NAMES } from '../missions.js';
import { Member } from './members.js';

const sideWord = (rel) => (Math.abs(rel) < 35 ? 'впереди' : Math.abs(rel) > 145 ? 'сзади' : rel > 0 ? 'справа' : 'слева');
const TASK = { sar: 'Съёмка РСА', eo: 'Оптическая съёмка', lorop: 'Съёмка ЛОРОП', flir: 'Тепловизор' };
const TASKN = { sar: 'РСА', eo: 'Оптика', lorop: 'Длиннофокусная камера', flir: 'Тепловизор' };

export class ReconAgent extends Member {
  constructor(crew, isPlayer) {
    super(crew, 'recon', isPlayer);
    this.watchSig = new Map(); // трек -> { db0, t0, rise, class }
    this.sigSaid = 0;
    this.workT = 6;
    this._geoT = 40;
  }

  wire() {
    const G = this.G, bus = G.bus, pic = this.crew.pic, crew = this.crew;
    bus.on('esmNew', (tr) => {
      if (tr.air || G.t < 6) return;
      const a = G.mission.aoi;
      const toAoi = Math.abs(angDiff(tr.brg, bearing(G.ac.x, G.ac.y, a.x, a.y))) < 25;
      const interesting = (toAoi && tr.em.type !== 'comms') || (tr.em.type === 'fc' && tr.d < 110) || (tr.em.type === 'search' && tr.d < 260);
      if (!interesting || this.said.has('sig' + tr.id) || G.t - (this._sigT ?? -99) < 45 || this.sigSaid >= 7) return;
      this._sigT = G.t;
      this.sigSaid++;
      this.said.add('sig' + tr.id);
      const db = pic.signalDb(tr);
      this.watchSig.set(tr, { db0: pic.signalDb(tr, true), t0: G.t, rise: false });
      const rel = angDiff(G.ac.hdg, tr.brg);
      this.setActivity(`Анализ сигнала ${tr.id}`, 'sens', 'panel', 'keyboard');
      this.say(`Получаю ${pic.strengthText(db)} сигнал ${sideWord(rel)}. Пеленг ${fmtHdg(tr.brg)}, ${tr.band}-диапазон. Источник пока неизвестен.`, 2);
      pic.post('sig.new', { tr, db, rel }, this);
      if (this.auto && !G.sensors.focus) G.sensors.focus = tr;
    });
    bus.on('esmClass', (tr) => {
      if (tr.air || !this.said.has('sig' + tr.id)) return;
      const w = this.watchSig.get(tr);
      if (w?.rise) return; // уже сказала «похоже на военный радар» — подтвердит идентификация
      this.say(`${tr.id} классифицирован: ${tr.classText}.`, 1);
      pic.post('sig.class', { tr }, this);
    });
    bus.on('esmIdent', (tr) => {
      if (tr.air) return;
      if (this.said.has('sig' + tr.id)) this.say(`Анализ ${tr.id} завершён: ${tr.classText}. ${tr.fix ? `Место — ±${tr.fix.errMaj.toFixed(1)} км.` : 'Для координат нужна база пеленгования.'}`, 2);
      pic.post('sig.ident', { tr }, this);
    });
    bus.on('esmDecoy', (tr) => { this.say(`${tr.id}: слишком чистый сигнал. Ни дрейфа, ни прыжков частоты. Похоже на имитатор — ложная цель.`, 2); pic.post('sig.decoy', { tr }, this); });
    bus.on('contactConfirmed', (c) => {
      crew.lastContact = c;
      const a = G.mission.aoi;
      const th = G.intel.threatOf(c);
      if (th && c.best !== 'decoy') pic.post('threat.site', { c, th }, this);
      const near = dist(c.x, c.y, a.x, a.y) < a.r * 1.5 || (th && dist(c.x, c.y, G.ac.x, G.ac.y) < 80);
      if (!near) return;
      if (c.best === 'decoy') this.say(`${c.id} — ложная цель, подтверждено двумя средствами.`, 1);
      else this.say(`${c.id} подтверждён: ${KINDS[c.best]?.name.toLowerCase()}. Данные двух независимых средств совпадают.`, 1);
    });
    bus.on('taskStart', (t) => this.setActivity(`${TASK[t.type]}${t.target?.id ? ' — ' + t.target.id : ''}`, 'sens', 'panel', 'stick2'));
    bus.on('taskDone', ({ task, found, q }) => {
      if ((task.by === 'watch' || task.by === 'ai') && !found.length) return;
      const blur = task.blur > 0.25 ? ' Кадр смазан болтанкой.' : '';
      if (!found.length) this.say(`${TASKN[task.type]}: в кадре ничего значимого${q < 0.4 ? ', видимость плохая' : ''}.${blur}`, 1);
      else this.say(`${TASKN[task.type]}: ${found.length} ${plural(found.length, 'объект', 'объекта', 'объектов')} в кадре. ${found[0].text}${found.length > 1 ? ' и др.' : ''}.${blur}`, 1);
    });
    bus.on('taskFail', (t) => this.say(`Съёмка прервана: ${t.failed}.`, 1));
    bus.on('comint', (e) => {
      if (e.kind === 'hunt' && !this.said.has('hunt' + Math.floor(G.t / 120))) {
        this.said.add('hunt' + Math.floor(G.t / 120));
        crew.suspect = Math.min(1, crew.suspect + 0.4);
        this.say(`Перехват: «${e.text}» Это про нас.`, 2);
        pic.post('enemy.hunt', { e }, this);
      } else if (e.kind === 'survivors') this.say(`Есть выход на аварийной частоте! «${e.text}» Пеленг ${fmtHdg(e.brg)}.`, 3);
      else if (e.enc && !this.said.has('enc' + e.src.id)) { this.said.add('enc' + e.src.id); this.say(`Шифрованный трафик высшей категории, пеленг ${fmtHdg(e.brg)}. Так охраняют что-то важное.`, 2); }
    });
    bus.on('activity', ({ c, text }) => {
      const k = 'act' + c.id;
      if (G.t - (this._actT?.[k] ?? -999) < 480) return;
      (this._actT ||= {})[k] = G.t;
      this.say(`${c.id}: ${text}. Фиксирую.`, 1);
    });
    bus.on('txStart', (p) => { this.setActivity(p.method === 'satcom' ? 'Передача по спутнику' : 'Передача через «Око»', 'comm', 'panel', 'keyboard'); this.say(p.method === 'satcom' ? `Передаю пакет по спутнику: ${p.list.length} ${plural(p.list.length, 'контакт', 'контакта', 'контактов')}. Секунд ${Math.round(p.dur)} мы излучаем.` : `Сбрасываю данные через «Око» узким лучом. Секунд ${Math.round(p.dur)}.`, 1); });
    bus.on('txDone', () => G.comms.command(pickOne(['Данные приняты. Хорошая работа, Сирин.', 'Пакет получен, обрабатываем.', 'Принято. Продолжайте по плану.'])));
    bus.on('txFail', ({ why }) => this.say(`Передача сорвалась: ${why}.`, 2));

    // манёвр пилота меняет то, что я вижу
    pic.on('own.steady', (f) => this.crew.later(3, () => this.afterManeuver(f)));
    pic.on('own.alt', (f) => this.crew.later(2.5, () => this.afterAltitude(f)));
    pic.on('own.turbOn', () => this.crew.later(3, () => this.onTurbulence()));
  }

  update(dt) {
    const G = this.G;
    this._chk = (this._chk ?? 3) - dt;
    if (this._chk <= 0) {
      this._chk = 4;
      this.watchSignals();
      this.objectiveCheck();
      this.ecmInterference();
      this.sensorHealth();
    }
    if (this.auto) this.autoSensors(dt);
    this.reconGeometry(dt);
    this.work(dt);
  }

  // ---------- как меняются интересные сигналы ----------
  watchSignals() {
    const G = this.G, pic = this.crew.pic;
    for (const [tr, w] of this.watchSig) {
      if (!tr.active) { if (G.t - tr.lastHeard > 120) this.watchSig.delete(tr); continue; }
      const s = pic.signal(tr);
      if (s.cal == null || w.db0 == null) { w.db0 = s.cal; continue; }
      if (!w.rise && G.t - w.t0 > 25 && (s.cal - w.db0 > 3.5 || (s.trend > 2.2 && s.cal - w.db0 > 2))) {
        w.rise = true;
        const mil = tr.type ? `Похоже на ${tr.type === 'fc' ? 'РЛС наведения' : tr.type === 'search' ? 'военный радар обзора' : 'военную станцию'}.` : tr.em.scan > 0 && tr.band !== 'VHF' ? 'Похоже на военный радар.' : 'Похоже, станция военная.';
        this.say(`Сигнал ${tr.id} усиливается. ${mil}`, 2);
        pic.post('sig.rising', { tr, db: s.db, d0: w.db0 }, this);
      }
    }
  }

  afterManeuver(f) {
    const G = this.G, pic = this.crew.pic;
    // что было причиной манёвра — уход от сигнала или геометрия пеленгования
    const why = pic.recent('own.maneuver', 240);
    const evade = why && (why.data.reason === 'search' || why.data.reason === 'lock');
    const tr = why?.data.tr || [...this.watchSig.keys()].find((t) => t.active);
    if (!tr) return;
    const s = pic.signal(tr);
    const before = why?.data.db ?? this.watchSig.get(tr)?.db0;
    if (evade && before != null && s.db != null) {
      const d = s.db - before;
      this.say(d < -1 ? 'После изменения курса сигнал слабее.' : d > 1.5 ? 'Сигнал не ослаб — он нас держит. Похоже, станция следит не за сектором, а за нами.' : 'Сигнал примерно тот же.', 1);
      pic.post('sig.afterTurn', { tr, d }, this);
      return;
    }
    if (why?.data.reason === 'geometry' && tr.fix) {
      this.say(`Пеленги разошлись — засечка ${tr.id} сходится, ±${tr.fix.errMaj.toFixed(1)} км.`, 1);
    }
  }

  afterAltitude(f) {
    const G = this.G;
    const { from, to } = f.data;
    if (Math.abs(to - from) < 3000) return;
    const h0 = radioHorizon(from * 0.3048, 30), h1 = radioHorizon(to * 0.3048, 30);
    const up = to > from;
    const lines = up
      ? [`На ${Math.round(to / 1000)} тысячах горизонт РТР дальше — ${Math.round(h1)} км вместо ${Math.round(h0)}. Услышу глубже.`]
      : [`Ниже — горизонт сократился до ${Math.round(h1)} км, часть дальних станций пропадёт.`];
    if (!up && G.weather.opticalQuality(G.ac.x, G.ac.y, to, G.ac.x, G.ac.y + 20) > G.weather.opticalQuality(G.ac.x, G.ac.y, from, G.ac.x, G.ac.y + 20) + 0.15) lines.push('Зато под облачностью оптика видит лучше.');
    this.say(lines.join(' '), 0);
  }

  onTurbulence() {
    const G = this.G, ac = G.ac, S = G.sensors;
    const imaging = S.tasks.some((t) => t.type !== 'sar') || S.watch;
    if (!imaging || this.said.has('turbAsk' + Math.floor(G.t / 600))) { if (imaging) return; this.say('Болтанка мажет пеленги — разброс вырос, подожду с засечками.', 0); return; }
    this.said.add('turbAsk' + Math.floor(G.t / 600));
    const lay = G.weather.catAt?.(ac.x, ac.y, ac.altFt);
    const alt = lay ? (lay.alt + lay.thick / 2 + 3000 < ac.ceilingFt() - 1000 ? lay.alt + lay.thick / 2 + 3000 : lay.alt - lay.thick / 2 - 3000) : ac.altFt + 4000;
    this.crew.ask(this, 'pilot', {
      id: 'turbAlt', area: 'flight',
      say: `${this.crew.pilot.addr}, болтанка смазывает кадры. Можно сменить эшелон — ${alt > ac.altFt ? 'выше' : 'ниже'} тысяч на ${Math.round(Math.abs(alt - ac.altFt) / 1000)}?`,
      player: `Командир, болтанка смазывает снимки. Предлагаю сменить эшелон на ${Math.round(alt / 1000)} тысяч — там, по данным метео, спокойнее.`,
      act: () => this.crew.pilot.climbTo(alt, 'turb'),
      ack: (a) => `${a > ac.altFt ? 'Набираю' : 'Снижаюсь до'} ${Math.round(a / 1000)} тысяч.`,
    });
  }

  // Своя РЭП мешает РТР: разведчик просит оператора
  ecmInterference() {
    const G = this.G, sys = G.sys, S = G.sensors, crew = this.crew;
    if (!sys.defense.ecmOn) { this._ecmT = 0; return; }
    const busy = S.focus?.active && S.focus.progress < 0.99 || S.tracks.some((t) => t.active && !t.air && (!t.fix || t.fix.errMaj > 3));
    if (!busy) return;
    this._ecmT = (this._ecmT || 0) + 4;
    if (this._ecmT < 24 || G.t - (this._ecmAsk ?? -999) < 300) return;
    this._ecmAsk = G.t;
    const C = crew.combat;
    const locked = G.sensors.rwr.some((r) => r.lock) || G.combat.threatToUs().length;
    if (locked) { this.say(`${C.addr}, РЭП забивает мне РТР — пеленги поплыли. Понимаю, что нас держат. Скажи, когда можно будет выключить.`, 1); return; }
    crew.ask(this, 'combat', {
      id: 'ecmQuiet', area: 'def',
      say: `${C.addr}, твоя РЭП забивает мне РТР — пеленги поплыли. Можно выключить?`,
      player: 'Оператор, РЭП забивает мне РТР — пеленги поплыли, анализ стоит. Захвата нет. Выключить РЭП?',
      act: () => { sys.ecmActive = false; sys.setMode('ecm', 'stby'); },
      ack: 'Захвата нет — выключаю. Если снова возьмут — включу без предупреждения.',
    });
  }

  // Нестабильная РЛС: выключить или работать на пониженной мощности
  sensorHealth() {
    const G = this.G, sys = G.sys;
    for (const id of ['radar', 'irs', 'esm']) {
      const u = sys.by[id];
      const k = 'unst' + id + (u.faultN || 0);
      if (!(u.fault?.sev === 'degraded') || u.lowPower || this.said.has(k)) continue;
      this.said.add(k);
      const nm = { radar: 'РЛС', irs: 'ИК-обзор', esm: 'РТР' }[id];
      G.decide({
        id: 'unst' + id, title: `${nm} нестабильна`, fromRole: this.key,
        text: `${nm} работает с перебоями — ${u.fault.text}. Если гонять на полной мощности, может отказать совсем.`,
        options: [
          { label: 'Пониженная мощность', kw: /пониж|мощност|сниз/, act: () => { u.lowPower = true; this.say(`${nm} на пониженной мощности. Дальность меньше, зато стабильно${id === 'radar' ? ' — и излучение слабее, нас хуже слышно' : ''}.`, 1); } },
          { label: `Выключить ${nm}`, kw: /выключ|отключ/, act: () => { sys.setMode(id, id === 'radar' ? 'stby' : 'off'); this.say(`${nm} выключена. Обойдусь остальным.`, 1); } },
          { label: 'Оставить как есть', kw: /остав|как есть|полн/, act: () => this.say('Хорошо, на полной. Буду следить.', 1) },
        ],
        timeout: 30, def: 0,
      });
      return;
    }
  }

  // ---------- база пеленгования: геометрия от пилота ----------
  reconGeometry(dt) {
    const G = this.G, ac = G.ac, S = G.sensors;
    this._geoT -= dt;
    if (this._geoT > 0) return;
    this._geoT = 60;
    if (G.proposals.length || G.decisions.length || (ac.ap.mode !== 'NAV' && ac.ap.mode !== 'HDG')) return;
    if (G.t - (this._geoLast ?? -999) < 300 || this.crew.pic.level >= 3) return;
    // пилот уводит самолёт от угрозы — геометрию не просим, это важнее
    if (ac.ap.tempPrev || this.crew.pic.recent('own.maneuver', 240, (f) => ['search', 'lock', 'fighters', 'reroute', 'turb'].includes(f.data.reason))) return;
    const a = G.mission.aoi;
    const tr = S.tracks.filter((t) => t.active && !t.air && (!t.fix || t.fix.errMaj > 2) && t.d < 220 && Math.abs(angDiff(bearing(ac.x, ac.y, a.x, a.y), t.brg)) < 30)
      .sort((x, y) => (x.fix?.errMaj ?? 99) - (y.fix?.errMaj ?? 99))[0];
    if (!tr) return;
    const rel = angDiff(ac.hdg, tr.brg);
    if (Math.abs(rel) > 35 && Math.abs(rel) < 145) return;
    const turn = (Math.abs(rel) < 90 ? -Math.sign(rel || 1) : Math.sign(rel || 1)) * (Math.abs(rel) < 8 || Math.abs(rel) > 172 ? 20 : 12);
    this._geoLast = G.t;
    const newHdg = norm360(ac.hdg + turn);
    const deg = Math.abs(turn);
    if (this.isPlayer) { this.say(`РТР: ${tr.id} почти на курсе, пеленг не меняется — для засечки нужна база. Попроси пилота отвернуть на ${deg}° ${turn > 0 ? 'вправо' : 'влево'}.`, 1); return; }
    const P = this.crew.pilot;
    this.crew.ask(this, 'pilot', {
      id: `geo${tr.id}`, area: 'sens',
      say: `${P.addr}, ${tr.id} у нас почти на носу, пеленг стоит. Дай ${deg} ${turn > 0 ? 'вправо' : 'влево'} минуты на две — нужна база.`,
      player: `Командир, новый разведывательный сигнал — ${tr.id}, ${tr.band}-диапазон. Летим почти на него, пеленг не меняется. Предлагаю изменить курс на ${deg} ${deg < 5 ? 'градуса' : 'градусов'} ${turn > 0 ? 'вправо' : 'влево'}, чтобы засечь источник.`,
      act: () => { P.turn(newHdg, 150, 'geometry', () => this.say('База набрана, спасибо. Можно возвращаться.', 0)); S.focus = tr; },
      ack: `Даю ${deg} ${turn > 0 ? 'вправо' : 'влево'}. Курс ${fmtHdg(newHdg)}.`,
      timeout: 25, def: 'accept',
    });
  }

  // ---------- рутина разведки ----------
  autoSensors(dt) {
    const G = this.G, s = G.sensors, ac = G.ac;
    this._asT = (this._asT || 0) - dt;
    if (this._asT > 0) return;
    this._asT = 9;
    const it = s.mostInteresting();
    if (it && (!s.focus || s.focus.progress >= 0.99 || !s.focus.active)) s.focus = it;
    if (s.tasks.length || ac.turb > 0.45) return; // в сильной болтанке кадры не делаем
    const cands = G.intel.contacts.filter((c) => !c.confirmed && c.err < 2.5 && !c.dropped).sort((a, b) => dist(ac.x, ac.y, a.x, a.y) - dist(ac.x, ac.y, b.x, b.y));
    for (const c of cands) {
      const d = dist(ac.x, ac.y, c.x, c.y);
      const q = G.weather.opticalQuality(ac.x, ac.y, ac.altFt, c.x, c.y);
      const tried = c._tried || {};
      if (q > 0.5 && d < s.rangeOf('lorop') && !tried.lorop) { tried.lorop = 1; c._tried = tried; s.startTask('lorop', c.x, c.y, c, 'ai'); return; }
      if (d < s.rangeOf('flir') && !tried.flir) { tried.flir = 1; c._tried = tried; s.startTask('flir', c.x, c.y, c, 'ai'); return; }
    }
  }

  objectiveCheck() {
    const G = this.G, m = G.mission;
    for (const o of m.objectives) {
      if (o.announced || o.id === 'rtb') continue;
      const r = o.check(G);
      if (r.done) { o.announced = true; this.crew.speaker('recon').say(`Есть: ${o.text.toLowerCase()}${r.detail ? ` (${r.detail})` : ''}.`, 1); G.bus.emit('objective', o); }
      else if (r.fail && !o.failAnn) { o.failAnn = true; this.crew.speaker('recon').say(`Плохо: «${o.text}» — уже не выполнить.`, 2); }
    }
    const intelObjs = m.objectives.filter((o) => o.required && !['rtb', 'tx', 'e_tx', 'em_e_tx'].includes(o.id) && !o.id.endsWith('tx'));
    if (intelObjs.length && intelObjs.every((o) => o.announced) && !this.said.has('allIntel')) {
      this.said.add('allIntel');
      const relay = G.intel.relayAvailable();
      G.decide({
        id: 'txnow', title: 'Разведданные собраны', fromRole: 'recon',
        text: `Основные данные есть. Передать сейчас${relay ? ' — «Око» в зоне связи, это почти не демаскирует' : ' — только по спутнику, это короткое излучение'}? Или дождаться выхода из района.`,
        options: [
          { label: relay ? 'Передать через «Око»' : 'Передать по спутнику', kw: /перед|отправ|да/, act: () => { const r = G.intel.startReport('auto'); if (!r.ok) this.crew.speaker('recon').say(`Не выходит: ${r.why}.`); } },
          { label: 'Передать и уходить', kw: /уход|домой/, act: () => { G.intel.startReport('auto'); this.crew.prepareEgress(true); } },
          { label: 'Позже', kw: /позже|потом|нет|подожд/, act: () => this.crew.speaker('recon').say('Хорошо. Напомню на выходе.') },
        ],
        timeout: 40, def: relay ? 0 : 2,
      });
    }
  }

  work(dt) {
    const G = this.G;
    this.workT -= dt;
    if (this.workT > 0) return;
    this.workT = 15 + rnd() * 20;
    if (G.t - this.activity.t < 10 && this.activity.area !== 'idle') return;
    const opts = [];
    const f = G.sensors.focus;
    if (f && f.active) opts.push([`Анализ сигнала ${f.id} — ${Math.round(f.progress * 100)}%`, 'sens', 'panel', 'keyboard']);
    if (G.sensors.activeTracks().length) opts.push(['Сверяю пеленги', 'sens', 'panel', 'keyboard']);
    opts.push(['Слушаю эфир', 'comm', 'panel', 'console']);
    opts.push(['Смотрю на землю', 'sens', 'out-left', 'console']);
    if (G.intel.contacts.length) opts.push([`Разбираю снимки и объекты (${G.intel.contacts.length})`, 'sens', 'panel', 'stick2']);
    opts.push(['Карта и маршрут', 'nav', 'panel', 'console']);
    this.setActivity(...pickOne(opts));
  }

  // ---------- доклады ----------
  airBrief() {
    const G = this.G, S = G.sensors;
    const act = S.activeTracks().filter((t) => !t.air);
    const nw = act.filter((t) => G.t - t.first < 300).length;
    if (!act.length) return 'Тихо. Эфир фоновый, станций не слышу.';
    return `${act.length} ${plural(act.length, 'станция', 'станции', 'станций')} в эфире, ${nw ? `${nw} ${plural(nw, 'новая', 'новые', 'новых')}` : 'новых нет'}. ${G.sys.defense.ecmOn ? 'РЭП мешает, слышу хуже.' : ''}`.trim();
  }

  missionReport() {
    const G = this.G, m = G.mission;
    const left = m.objectives.filter((o) => !o.check(G).done).map((o) => o.text.toLowerCase());
    if (!left.length) return 'Задание выполнено. Осталось вернуться.';
    return `${TYPE_NAMES[m.type]}. Осталось: ${left.slice(0, 4).join('; ')}.`;
  }

  signalReport() {
    const G = this.G, s = G.sensors, pic = this.crew.pic;
    const tr = s.mostInteresting();
    const parts = [];
    if (tr) parts.push(`${tr.id}: пеленг ${fmtHdg(tr.brg)}, ${pic.strengthText(pic.signal(tr).db)}, ${tr.classText}${tr.fix ? `, место ±${tr.fix.errMaj.toFixed(1)} км` : ', места пока нет'}`);
    const act = s.activeTracks().length;
    if (act > 1) parts.push(`всего активных излучателей ${act}`);
    const air = pic.airThreats().length;
    if (air) parts.push(`воздушных целей рядом: ${air}`);
    if (!parts.length) return 'Пока ничего интересного. Эфир фоновый.';
    return parts.join('; ') + '.';
  }

  ambient() {
    const G = this.G, w = G.weather;
    const lines = ['Люблю эту тишину в эфире. Обманчивая она.', 'Каждая станция там внизу — чей-то пост, чья-то смена. Они не знают, что я их слушаю.'];
    if (w.night() > 0.6) lines.push('Звёзд сегодня — как над морем в детстве.', 'Ночью тепловизор видит всё. Им бы наши глаза.');
    if (w.storms.length) lines.push('Где-то сбоку сверкает. Гроза красивая, но для оптики — беда.');
    if (G.intel.contacts.length > 4) lines.push(`На карте уже ${G.intel.contacts.length} объектов. Хороший улов.`);
    if (G.enemy.tier >= 1 && this.crew.suspect > 0.3) lines.push('Слишком тихо в эфире после той суеты. Не нравится мне это.');
    if (G.career.missionsDone >= 4 && G.enemy.mem.escalation > 3) lines.push('Они учатся. В прошлый раз на этом участке было пусто.');
    const l = pickOne(lines);
    if (this.said.has('amb' + l) && rnd() < 0.8) return;
    this.said.add('amb' + l);
    this.say(l, 0);
  }
}

export { clamp, fromBearing, clockPos };
