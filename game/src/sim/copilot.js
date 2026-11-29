// Напарник с мощным ИИ: рутина, процедуры, анализ угроз, предложения,
// разговор, экстренные действия. Понимает контекст приказов.
import { clamp, dist, bearing, angDiff, norm360, fromBearing, rnd, pickOne, sectorName, plural, fmtHdg, fmtDur, clockPos } from '../core/util.js';
import { borderY, isEnemy, HOME } from '../world/world.js';
import { KINDS } from './catalog.js';
import { TYPE_NAMES } from './missions.js';

export class Copilot {
  constructor(G, playerRole) {
    this.G = G;
    this.name = 'Ветров';
    this.playerRole = playerRole;
    this.role = playerRole === 'pilot' ? 'operator' : 'pilot';
    this.control = playerRole === 'pilot' ? { flight: 'player', sensors: 'ai' } : { flight: 'ai', sensors: 'player' };
    this.autonomy = 0.6;
    this.ambT = 25; // реальные секунды до реплики
    this.chkT = 2;
    this.said = new Set();
    this.lastContact = null;
    this.pending = null; // вопрос напарника: {text, yes, no}
    this.suspect = 0; // подозрение, что нас обнаружили
    this.lastRwr = new Set();
    this.lastCalm = 0;
    this.sigSaid = 0;
    this.lastReroute = -999;
    this.egressing = false;
    this.wired = false;
    this.wire();
  }

  say(text, prio = 1) { this.G.crewSay(text, prio); }

  // ---------- подписки на события ----------
  wire() {
    const G = this.G, bus = G.bus;
    bus.on('esmNew', (tr) => {
      if (tr.air) return;
      if (G.t < 6) return;
      const a = G.mission.aoi;
      const toAoi = Math.abs(angDiff(tr.brg, bearing(G.ac.x, G.ac.y, a.x, a.y))) < 25;
      const interesting = (toAoi && tr.em.type !== 'comms') || (tr.em.type === 'fc' && tr.d < 110);
      if (interesting && !this.said.has('sig' + tr.id) && this.sigSaid++ < 6) {
        this.said.add('sig' + tr.id);
        this.say(`Получаю интересный сигнал. Пеленг ${fmtHdg(tr.brg)}, ${tr.band}-диапазон. Источник пока неизвестен.`, 2);
        if (this.control.sensors === 'ai' && !G.sensors.focus) G.sensors.focus = tr;
      }
    });
    bus.on('esmClass', (tr) => {
      if (tr.air || !this.said.has('sig' + tr.id)) return;
      this.say(`Сигнал ${tr.id} классифицирован как военный: ${tr.classText}.`, 1);
    });
    bus.on('esmIdent', (tr) => {
      if (tr.air) return;
      if (this.said.has('sig' + tr.id)) this.say(`Анализ ${tr.id} завершён: ${tr.classText}. ${tr.fix ? `Место — ±${tr.fix.errMaj.toFixed(1)} км.` : 'Для координат нужна база пеленгования.'}`, 2);
    });
    bus.on('esmDecoy', (tr) => this.say(`${tr.id}: слишком чистый сигнал. Ни дрейфа, ни прыжков частоты. Похоже на имитатор — ложная цель.`, 2));
    bus.on('contactConfirmed', (c) => {
      this.lastContact = c;
      const a = G.mission.aoi;
      const near = dist(c.x, c.y, a.x, a.y) < a.r * 1.5 || (G.intel.threatOf(c) && dist(c.x, c.y, G.ac.x, G.ac.y) < 80);
      if (!near) return;
      if (c.best === 'decoy') this.say(`${c.id} — ложная цель, подтверждено двумя средствами.`, 1);
      else this.say(`${c.id} подтверждён: ${KINDS[c.best]?.name.toLowerCase()}. Данные двух независимых средств совпадают.`, 1);
    });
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
        this.say(`Перехват: «${e.text}» Это про нас, командир.`, 2);
      } else if (e.kind === 'survivors') this.say(`Есть выход на аварийной частоте! «${e.text}» Пеленг ${fmtHdg(e.brg)}.`, 3);
      else if (e.kind === 'schedule') this.say(`Перехватил график дежурства: ${e.text}`, 1);
      else if (e.enc && !this.said.has('enc' + e.src.id)) { this.said.add('enc' + e.src.id); this.say(`Шифрованный трафик высшей категории, пеленг ${fmtHdg(e.brg)}. Так охраняют что-то важное.`, 2); }
    });
    bus.on('activity', ({ c, text }) => this.say(`${c.id}: ${text}. Фиксирую.`, 1));
    bus.on('txStart', (p) => this.say(p.method === 'satcom' ? `Передаю пакет по спутнику: ${p.list.length} ${plural(p.list.length, 'контакт', 'контакта', 'контактов')}. Секунд ${Math.round(p.dur)} мы излучаем.` : `Сбрасываю данные через «Око» узким лучом. Секунд ${Math.round(p.dur)}.`, 1));
    bus.on('txDone', (p) => G.comms.command(pickOne(['Данные приняты. Хорошая работа, Сирин.', 'Пакет получен, обрабатываем.', 'Принято. Продолжайте по плану.'])));
    bus.on('txFail', ({ why }) => this.say(`Передача сорвалась: ${why}.`, 2));
    bus.on('maws', ({ brg, d }) => {
      const rel = clockPos(angDiff(G.ac.hdg, brg));
      this.say(`Пуск ракеты! На ${rel} часов, ${Math.round(d)} километров!`, 3);
    });
    bus.on('hit', ({ zone }) => this.say(pickOne(['Попадание!', 'Нас зацепило!', 'Попадание! Держимся!']), 3));
    bus.on('miss', () => this.say(pickOne(['Ушла! Ракета прошла мимо.', 'Мимо! Сработали ловушки.', 'Промах. Живём.']), 2));
    bus.on('enemyTier', ({ tier }) => {
      if (tier === 1) G.timers.push({ t: G.t + 20, fn: () => this.say('Эфир стал гуще. Кто-то включил лишние станции.', 1) });
      if (tier === 2) G.timers.push({ t: G.t + 15, fn: () => this.say('Похоже, нас ищут целенаправленно. Режимы РЛС поменялись, патрули перестроились.', 2) });
      if (tier === 3) G.timers.push({ t: G.t + 10, fn: () => this.say('Весь район проснулся. Это охота, командир. На нас.', 2) });
    });
    bus.on('enemyHunters', () => G.timers.push({ t: G.t + 60, fn: () => { const ok = G.allies.alive().find((f) => f.role === 'awacs'); if (ok) G.allies.radio(ok, 'Сирин, взлёт пары с аэродрома, очень быстрые, РЛС не включают. Таких раньше не видели.'); } }));
    bus.on('ambushSprung', (o) => this.say('Внимание! Новый излучатель совсем рядом — РЛС наведения включилась в упор! Это засада!', 3));
    bus.on('waypoint', ({ wp }) => { if (wp.say) this.say(wp.say, 1); });
    bus.on('allyDown', ({ f }) => G.timers.push({ t: G.t + 2, fn: () => this.say(`${f.call} сбит... Чёрт. ${f.def.name ? f.def.name[0].toUpperCase() + f.def.name.slice(1) : 'Экипаж'} — надеюсь, успели катапультироваться.`, 3) }));
    bus.on('enemyDetect', ({ src }) => { this.suspect = Math.min(1, this.suspect + 0.04); });
    bus.on('damage', ({ hit }) => { if (G.sys.damageLevel > 0.12 && !this.said.has('dmgHome')) { this.said.add('dmgHome'); G.timers.push({ t: G.t + 12, fn: () => this.damageAdvice() }); } });
  }

  damageAdvice() {
    const G = this.G;
    const dl = Math.round(G.sys.damageLevel * 100);
    G.decide({
      id: 'damaged', title: 'Самолёт повреждён',
      text: `Повреждения около ${dl}%. Автоматика держит, но запас прочности уже не тот. Продолжаем задание или уходим?`,
      options: [
        { label: 'Продолжаем разведку', kw: /продолж|остаемся|работаем/, act: () => this.say('Понял. Продолжаем, но аккуратно. Скажи — и уходим.') },
        { label: 'Уходим домой', kw: /уход|домой|отход/, act: () => this.prepareEgress(true) },
        { label: 'Уходим под прикрытием', kw: /прикрыт|сопровожд/, act: () => { this.prepareEgress(true); G.allies.requestEscortHome('самолёт повреждён'); } },
      ],
      timeout: 45, def: 0,
    });
  }

  // ---------- периодический анализ обстановки ----------
  update(dt, dtReal) {
    const G = this.G, ac = G.ac;
    this.chkT -= dt;
    if (this.chkT <= 0) { this.chkT = 2.5; this.analyze(); }
    // окружающая беседа (в реальном времени)
    const calm = this.isCalm();
    if (calm) { this.ambT -= dtReal; if (this.ambT <= 0) { this.ambT = 55 + rnd() * 70; this.ambient(); } }
    // поиск баз пеленгации и автоматика сенсоров
    if (this.control.sensors === 'ai') this.autoSensors(dt);
    if (this.refuelT > 0) {
      this.refuelT -= dt;
      G.sys.fuel.kg = Math.min(G.sys.fuel.cap, G.sys.fuel.kg + dt * 60);
      if (this.refuelT <= 0) this.say('Дозаправка закончена. Баки полные, спасибо Колодцу.', 1);
    }
  }

  isCalm() {
    const G = this.G;
    return !G.sensors.rwr.some((r) => r.lock) && !G.combat.threatToUs().length && !G.decisions.length && G.enemy.tier < 3 && performance.now() - (G.lastMsgAt || 0) > 20000;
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
      ac.setRoute([{ x: cp.x, y: cp.y + 25, name: 'ОТХОД' }, { x: cp.x, y: cp.y, name: 'ГРАНИЦА', say: 'Пересекли линию. Мы над своими.' }, { x: HOME.x, y: HOME.y, name: 'БАЗА', home: true }]);
      ac.ap.mode = 'NAV'; ac.ap.altLocked = false;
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
  handle(p) {
    const G = this.G;
    const done = new Set();
    const replies = [];
    for (const it of p.intents) {
      if (done.has(it.intent)) continue;
      done.add(it.intent);
      const r = this.exec(it, p);
      if (r) replies.push(r);
    }
    if (!p.intents.length) replies.push(pickOne(['Не понял тебя. Скажи иначе — например: «курс 270», «запеленгуй источник», «передай данные», «уходим домой».', 'Повтори, командир, не разобрал. Что делаем?']));
    if (replies.length) this.say(replies.join(' '), 2);
  }

  resolveContact(ref, fallbackAoi = true) {
    const G = this.G, ac = G.ac;
    const C = G.intel.contacts;
    if (ref?.contact) return C.find((c) => c.id === ref.contact) || null;
    if (ref?.track) { const tr = G.sensors.tracks.find((t) => t.id === ref.track); return tr ? (G.intel.get(tr.obj) || { x: tr.fix?.x, y: tr.fix?.y, track: tr, id: tr.id, fake: true }) : null; }
    if (ref?.selected && G.ui?.selected) return G.ui.selected;
    if (G.ui?.selected) return G.ui.selected;
    if ((ref?.pronoun || ref?.selected) && this.lastContact) return this.lastContact;
    const unc = C.filter((c) => !c.confirmed && !c.dropped).sort((a, b) => dist(ac.x, ac.y, a.x, a.y) - dist(ac.x, ac.y, b.x, b.y))[0];
    if (unc) return unc;
    if (this.lastContact) return this.lastContact;
    if (fallbackAoi) { const a = G.mission.aoi; return { x: a.x, y: a.y, id: 'район задания', fake: true }; }
    return null;
  }

  exec(it, p) {
    const G = this.G, ac = G.ac, sys = G.sys, s = G.sensors;
    const ap = ac.ap;
    switch (it.intent) {
      case 'affirm': case 'negate': {
        if (this.pending) { const pd = this.pending; this.pending = null; (it.intent === 'affirm' ? pd.yes : pd.no)?.(); return null; }
        const d = G.decisions[G.decisions.length - 1];
        if (d) { G.resolveDecision(d, it.intent === 'affirm' ? d.def ?? 0 : (d.options.length > 1 ? d.options.length - 1 : 0)); return null; }
        return it.intent === 'affirm' ? 'Принял.' : 'Понял, отставить.';
      }
      case 'egress_prep': this.prepareEgress(false); return null;
      case 'egress': this.prepareEgress(true); return null;
      case 'player_fly':
        this.control.flight = 'player'; ap.mode = 'MAN';
        return 'Управление у тебя. Автопилот отключён.';
      case 'fly_delegate':
        this.control.flight = 'ai';
        if (ap.mode === 'MAN') { ap.mode = ac.currentWp() ? 'NAV' : 'HDG'; ap.hdg = ac.hdg; }
        ap.alt = ac.altFt;
        return `Понял, держу курс ${fmtHdg(ac.hdg)}${ap.mode === 'NAV' ? ' по маршруту' : ''}.${p.intents.some((i) => i.intent === 'player_sensors') ? ' Разведка на тебе, если что — подскажу.' : ' Самолёт на мне.'}`;
      case 'player_sensors':
        this.control.sensors = 'player';
        return p.intents.some((i) => i.intent === 'fly_delegate') ? null : 'Сенсоры у тебя. Буду следить за угрозами и системами.';
      case 'sensors_delegate':
        this.control.sensors = 'ai';
        return 'Беру разведку на себя: анализ, пеленгация, пассивная съёмка. Об излучающих режимах буду спрашивать.';
      case 'autonomy':
        this.autonomy = 0.95; this.control.flight = 'ai'; this.control.sensors = 'ai';
        if (ap.mode === 'MAN') ap.mode = 'NAV';
        return 'Понял. Действую по обстановке, о важном — сразу доложу.';
      case 'evade': {
        G.combat.dispense('both');
        const th = G.combat.threatToUs()[0];
        const dir = th ? (angDiff(ac.hdg, bearing(ac.x, ac.y, th.x, th.y)) > 0 ? -1 : 1) : (rnd() < 0.5 ? -1 : 1);
        ac.evade(dir, 15, -3000);
        return `Манёвр! Ловушки пошли, ухожу ${dir < 0 ? 'влево' : 'вправо'}.`;
      }
      case 'ecm_on':
        if (!sys.avail('ecm')) return 'РЭП неисправна.';
        sys.ecmActive = true; sys.setMode('ecm', 'on');
        return 'РЭП включена. Учти — это излучение, нас услышат.';
      case 'ecm_off': sys.ecmActive = false; sys.setMode('ecm', 'stby'); return 'РЭП выключена.';
      case 'emcon2': sys.emcon = 2; s.stopSar(); sys.ecmActive = false; return 'Полное радиомолчание. Только пассивные средства. Передавать данные не сможем, пока не снимешь.';
      case 'emcon0': sys.emcon = 0; return 'Ограничения на излучение сняты. Но помни — каждый импульс РСА кто-то слушает.';
      case 'emcon1': sys.emcon = 1; return 'Ограниченный режим: излучаем только по необходимости.';
      case 'report_tx': {
        const m = /(^|\s)(око|ока|оку)(\s|$)|ретранслят|дрло|луч/.test(it.text) ? 'relay' : /спутник|satcom|сатком/.test(it.text) ? 'satcom' : 'auto';
        if (sys.emcon >= 2 && m !== 'relay') {
          this.pending = { yes: () => { sys.emcon = 1; this.exec(it, p); }, no: () => this.say('Ждём.') };
          return 'Мы в радиомолчании. Снять на время передачи?';
        }
        const r = G.intel.startReport(m);
        if (!r.ok) return `Передать не могу: ${r.why}.`;
        return r.method === 'satcom' && G.enemy.tier >= 2 ? 'Передаю. Риск есть — посты РТР могут засечь всплеск.' : null;
      }
      case 'sar': {
        const c = this.resolveContact(it.ref || p.ref);
        if (sys.emcon >= 2) {
          this.pending = { yes: () => { sys.emcon = 1; const r = s.startTask('sar', c.x, c.y, c, 'player'); this.say(r.ok ? 'РСА работает. Секунд тридцать — и картинка.' : `Не выходит: ${r.why}.`); }, no: () => this.say('Остаёмся в тишине.') };
          return 'РСА — это излучение, а мы в радиомолчании. Включаю?';
        }
        const r = s.startTask('sar', c.x, c.y, c.fake ? null : c, 'player');
        if (!r.ok) return `РСА: ${r.why}.`;
        return `РСА по ${c.id}. Излучаем около ${Math.round(r.task.dur)} секунд.`;
      }
      case 'flir': case 'photo': {
        const c = this.resolveContact(it.ref || p.ref);
        let type = it.intent === 'flir' ? 'flir' : null;
        if (!type) {
          const d = dist(ac.x, ac.y, c.x, c.y);
          type = d < s.rangeOf('eo') ? 'eo' : 'lorop';
          const q = G.weather.opticalQuality(ac.x, ac.y, ac.altFt, c.x, c.y);
          if (q < 0.3) { const r = s.startTask('flir', c.x, c.y, c.fake ? null : c, 'player'); return `Оптика бесполезна — ${G.weather.night() > 0.6 ? 'темно' : 'облака под нами'}. ${r.ok ? 'Снимаю тепловизором.' : `Тепловизор тоже не может: ${r.why}.`}`; }
        }
        const r = s.startTask(type, c.x, c.y, c.fake ? null : c, 'player');
        if (!r.ok) return `${type === 'flir' ? 'Тепловизор' : 'Камера'}: ${r.why}.`;
        return `${{ eo: 'Оптика', lorop: 'Длиннофокусная камера', flir: 'Тепловизор' }[type]} на ${c.id}.${type !== 'flir' ? ' Открываю люк — на время съёмки заметность выше.' : ''}`;
      }
      case 'watch_obj': {
        const c = this.resolveContact(it.ref || p.ref, false) || (G.mission.truth?.host ? G.intel.get(G.mission.truth.host) : null);
        if (!c || c.fake) return 'Нечего пока ставить на наблюдение — объект ещё не обнаружен. Подойдём ближе, засечём — поставлю.';
        s.setWatch(c);
        const d = dist(ac.x, ac.y, c.x, c.y);
        if (d > s.rangeOf('lorop') * 0.9 && (this.control.flight === 'ai' || this.autonomy > 0.7)) { ac.orbitAt(c.x, c.y, Math.min(70, s.rangeOf('lorop') * 0.8), 1); return `Ставлю ${c.id} на постоянное наблюдение и встаю в круг на ${Math.round(Math.min(70, s.rangeOf('lorop') * 0.8))} км.`; }
        return `${c.id} на постоянном наблюдении: камеры и тепловизор будут работать по нему сами.`;
      }
      case 'triangulate': case 'analyze': {
        const ref = it.ref || p.ref;
        let tr = ref?.track ? s.tracks.find((t) => t.id === ref.track) : null;
        if (!tr && ref?.contact) tr = G.intel.contacts.find((c) => c.id === ref.contact)?.track;
        if (!tr) tr = s.focus && s.focus.active ? s.focus : s.mostInteresting();
        if (!tr) return 'Сейчас нечего пеленговать — активных интересных сигналов нет.';
        s.focus = tr;
        if (it.intent === 'analyze') return `Анализатор на ${tr.id}. Сейчас: ${tr.classText}, готовность ${Math.round(tr.progress * 100)}%.`;
        if (tr.air) return `${tr.id} — воздушная цель, пеленг ${fmtHdg(tr.brg)}. Движется, засечку не построить. Дальность даст ИК-канал.`;
        const fx = tr.fix;
        if (fx && fx.ok && fx.errMaj < 1.5) return `${tr.id} уже засечён: ±${fx.errMaj.toFixed(1)} км. Можно подтверждать съёмкой.`;
        const perp = norm360(tr.brg + (angDiff(ac.hdg, tr.brg) > 0 ? -90 : 90));
        const pt = fromBearing(ac.x, ac.y, perp, 35);
        if (this.control.flight === 'ai' || this.autonomy > 0.7) {
          ac.directTo(pt.x, pt.y, 'БАЗА ПЕЛ.');
          return `Для засечки нужна база. Ухожу на ${fmtHdg(perp)} на 35 км поперёк пеленга — линии разойдутся.${fx ? ` Сейчас ±${fx.errMaj.toFixed(1)} км.` : ''}`;
        }
        return `Нужна база пеленгования: пройди курсом ${fmtHdg(perp)} километров 30–40, поперёк линии пеленга. Или скажи «держи курс» — сделаю сам.`;
      }
      case 'mark_decoy': case 'mark_real': {
        const c = this.resolveContact(it.ref || p.ref, false);
        if (!c || c.fake) return 'Какой объект отметить? Назови номер, например «Ц-03».';
        G.intel.mark(c, it.intent === 'mark_decoy' ? 'decoy' : 'real');
        this.lastContact = c;
        const sure = c.decoy > 0.5 || c.src.flir;
        return it.intent === 'mark_decoy' ? `${c.id} помечаю как ложную цель.${sure ? '' : ' Хотя доказательств немного — тепловизор бы подтвердил.'}` : `${c.id} — настоящий объект, понял.`;
      }
      case 'orbit': {
        const c = this.resolveContact(it.ref || p.ref, false);
        const tgt = c && !c.fake ? c : (G.mission.truth?.host && /баз|аэродр/.test(it.text) ? G.mission.truth.host : null);
        const st = G.mission.station;
        if (tgt) { ac.orbitAt(tgt.x, tgt.y, it.dist || 65, 1); return `Встаю в круг вокруг ${tgt.id || 'объекта'}, радиус ${it.dist || 65} км.`; }
        if (st) { ac.orbitAt(st.x, st.y, 30, 1); return 'Иду в зону барражирования, круг радиусом 30 км.'; }
        ac.orbitAt(ac.x, ac.y, it.dist || 20, 1);
        return `Барражирую здесь, круг ${it.dist || 20} км.`;
      }
      case 'goto_target': {
        const a = G.mission.emergency && /экстр|актив/.test(it.text) ? G.mission.emergency : G.mission.aoi;
        ac.directTo(a.x, a.y, 'ЦЕЛЬ');
        return `Беру курс на район задания: ${fmtHdg(bearing(ac.x, ac.y, a.x, a.y))}, ${Math.round(dist(ac.x, ac.y, a.x, a.y))} км.`;
      }
      case 'alt': {
        let alt = it.alt;
        if (!alt) {
          if (/потол|максим/.test(it.text)) alt = ac.ceilingFt();
          else if (/(сниз|ниже|опуст|вниз)/.test(it.text)) alt = ac.altFt - 5000;
          else alt = ac.altFt + 5000;
        }
        const ceil = ac.ceilingFt();
        ap.alt = clamp(alt, 3000, ceil); ap.altLocked = true;
        if (ap.mode === 'MAN') ap.mode = 'HDG', ap.hdg = ac.hdg;
        const warn = alt > ceil ? ` Выше ${Math.round(ceil / 1000)} тысяч сейчас не залезем.` : '';
        const tip = ap.alt < 25000 && isEnemy(ac.x, ac.y) ? ' Внизу мы в зоне всех их ЗРК — осторожно.' : '';
        return `Занимаю ${Math.round(ap.alt / 100) * 100} футов.${warn}${tip}`;
      }
      case 'hdg': {
        let h = null;
        const n = it.num;
        if (/разворот|разверн/.test(it.text) && n == null) h = ac.hdg + 180;
        else if (/(влево|налево|левее)/.test(it.text)) h = ac.hdg - (n ?? 30);
        else if (/(вправо|направо|правее)/.test(it.text)) h = ac.hdg + (n ?? 30);
        else if (n != null) h = n;
        else if (it.sector) h = it.sector.brg;
        if (h == null) return 'Какой курс?';
        ap.mode = 'HDG'; ap.hdg = norm360(h);
        return `Курс ${fmtHdg(ap.hdg)}.`;
      }
      case 'speed': {
        if (/форсаж|полный газ|максим|газу|разгон/.test(it.text)) { ap.dash = true; return 'Форсаж! Учти — ИК-заметность вырастет в разы, и топливо уйдёт рекой.'; }
        ap.dash = false;
        if (/(сбав|медлен|сбрось)/.test(it.text)) { ap.mach = 0.7; return 'Сбавляю до 0,70 Маха.'; }
        const m = it.text.match(/(\d+)[.,](\d+)/);
        if (m) { ap.mach = clamp(parseFloat(`${m[1]}.${m[2]}`), 0.5, 0.92); return `Скорость ${ap.mach.toFixed(2)} Маха.`; }
        ap.mach = 0.8;
        return 'Крейсерская, 0,80 Маха.';
      }
      case 'q_systems': return this.systemsReport();
      case 'q_fuel': {
        const f = this.fuelToHome();
        return `Остаток ${Math.round(f.have / 100) * 100} кг, расход ${(G.sys.fuel.flow * 3.6).toFixed(1)} т/ч. До дома ${Math.round(f.d)} км, нужно около ${Math.round(f.need / 100) * 100} кг. ${f.ok ? `Запас ${Math.round((f.have - f.need) / 100) * 100} кг.` : 'Не хватает!'}`;
      }
      case 'q_enemy': return this.enemyEstimate();
      case 'q_mission': return this.missionReport();
      case 'q_signal': return this.signalReport();
      case 'smalltalk': return pickOne(['Всегда пожалуйста.', 'Работаем.', G.weather.night() > 0.6 ? 'Ночь хорошая. Тихая. Пока.' : 'Небо сегодня что надо.', 'Нормально. Кофе бы.']);
      default: return null;
    }
  }

  systemsReport() {
    const G = this.G, sys = G.sys;
    if (sys.nominal()) return `Все системы в норме. Питание ${Math.round(sys.power.demand)}/${Math.round(sys.power.supply)} кВт, охлаждение ${Math.round((sys.cool.load / Math.max(1, sys.cool.cap)) * 100)}%. Режим излучения — ${['свободный', 'ограниченный', 'молчание'][sys.emcon]}.`;
    const c = sys.cautions().slice(0, 5).map((x) => x.text).join(', ');
    return `Есть замечания: ${c}. Повреждения ${Math.round(sys.damageLevel * 100)}%. ${sys.flightLimits().maxBank < 60 ? `Крен ограничен ${sys.flightLimits().maxBank}°.` : ''}`;
  }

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
