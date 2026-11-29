// Оркестратор вылета: собирает все системы в одну симуляцию.
import { Bus } from '../core/events.js';
import { clamp, dist, bearing, rnd, makeRng, fromBearing, pickOne, angDiff } from '../core/util.js';
import { World, borderY, isEnemy, HOME, FIELDS } from '../world/world.js';
import { Weather, TIME_WINDOWS } from '../world/weather.js';
import { Aircraft } from './aircraft.js';
import { Systems } from './systems.js';
import { Airframe } from './airframe.js';
import { Sensors } from './sensors.js';
import { Intel } from './intel.js';
import { Enemy, enemyPosture, makeObject } from './enemy.js';
import { Allies } from './allies.js';
import { Combat } from './combat.js';
import { Comms } from './comms.js';
import { Crew } from './crew/crew.js';
import { CORRIDORS, GEN_EMERG, scoreMission } from './missions.js';
import { dispatchAllies, dispatchCommand } from './orders.js';
import { KINDS } from './catalog.js';

export const STEP = 0.25;
export const SCALES = [1, 2, 4, 8, 16, 32];

export function createGame(career, mission, plan, hooks = {}) {
  const world = career.world || new World();
  const G = {
    t: 0, career, mission, plan, world, bus: new Bus(), r: rnd, timers: [], decisions: [], proposals: [],
    timeScale: 1, acc: 0, paused: false, over: false, stationTime: 0, airLog: new Set(), airReports: 0,
    hooks, lastMsgAt: 0, conclusion: null, ui: null,
  };
  mission.window = plan.window;
  mission.corridorIdx = plan.corridor;
  mission.corridorX = CORRIDORS[plan.corridor].x;

  G.weather = new Weather(mission.seed + 3, { hour: TIME_WINDOWS[plan.window].hour, storms: mission.stage >= 1 ? undefined : 1 });
  // старт: на полосе своего аэродрома, ближайшего к коридору входа
  const gx = mission.corridorX;
  const field = FIELDS.slice().sort((a, b) => Math.abs(a.x - gx) - Math.abs(b.x - gx))[0];
  G.departure = field;
  const start = fromBearing(field.x, field.y, field.rwy + 180, 1.6); // начало полосы
  G.ac = new Aircraft(G, { x: start.x, y: start.y, altFt: 31000, hdg: field.rwy });
  G.sys = new Systems(G, career.up);
  G.airframe = new Airframe(G);
  G.sensors = new Sensors(G);
  G.intel = new Intel(G, career.intelMap);
  G.combat = new Combat(G);
  G.comms = new Comms(G);
  // реплика экипажа «от роли»: если роль у игрока — скажет кто-то из ИИ
  G.crewSay = (text, prio = 1, role = 'pilot') => (G.crew ? G.crew.say(text, prio, role) : G.comms.crew(text, prio));

  // объекты мира: постоянный порядок боя + объекты задания
  G.objects = career.oob.map((p) => makeObject(p.kind, p.x, p.y, { id: p.id, persistent: true, props: { moved: p.moved } }));
  for (const o of mission.objects) G.objects.push(o);
  const posture = enemyPosture(career.enemy, mission.no, mission.stage, plan.window, plan.corridor);
  G.posture = posture;
  G.enemy = new Enemy(G, career.enemy, posture);
  // засады и ложные цели по «позе» противника
  const r = makeRng(mission.seed + 77);
  for (let i = 0; i < posture.decoys; i++) {
    const a = mission.aoi;
    const x = a.x + r.range(-50, 50), y = Math.max(borderY(a.x) + 20, a.y + r.range(-40, 40));
    G.objects.push(makeObject(r.chance(0.6) ? 'decoy_emitter' : 'decoy_visual', x, y, { props: { postureDecoy: true } }));
  }
  for (let i = 0; i < posture.jammers; i++) G.objects.push(makeObject('gps_jammer', mission.aoi.x + r.range(-60, 60), mission.aoi.y + r.range(-30, 30)));
  for (let i = 0; i < posture.extraSam; i++) {
    const ex = mission.corridorX + r.range(-60, 60);
    G.objects.push(makeObject('sam_mr', ex, borderY(ex) + r.range(30, 70), { props: { reinforce: true } }));
  }
  if (posture.sigint) G.objects.push(makeObject('sigint', mission.aoi.x + r.range(-40, 40), borderY(mission.aoi.x) + 40));
  // «постоянные» засады у привычных маршрутов
  if (posture.ambush) {
    const eg = career.enemy.entry;
    const often = eg.indexOf(Math.max(...eg));
    if (Math.max(...eg) >= 2) {
      const ax = CORRIDORS[often].x + r.range(-15, 15);
      const amb = makeObject('sam_mr', ax, borderY(ax) + r.range(25, 45), { props: { ambush: true, silent: true } });
      amb.silent = true; amb.ambush = true;
      G.objects.push(amb);
    }
  }

  G.allies = new Allies(G, career.crews, plan.pkg);
  G.crew = new Crew(G, career.playerRole);
  G.copilot = G.crew; // совместимость со старым API «напарника»
  G.mission = mission;

  // маршрут: выход из зоны аэродрома → набор → вход → цель
  const entry = { x: gx, y: borderY(gx) + 6, name: 'ВХОД', say: 'Пересекаем линию. Мы на их территории. Дальше — тихо.' };
  const tgt = targetPoint(mission);
  const climbOut = fromBearing(field.x, field.y, field.rwy, 14);
  G.ac.setRoute([{ x: climbOut.x, y: climbOut.y, name: 'ВЫХОД' }, entry, { x: tgt.x, y: tgt.y, name: 'ЦЕЛЬ', target: true, say: 'Подходим к району задания.' }]);
  if (hooks.noTakeoff) {
    // в воздухе у рубежа (для безголовых тестов отдельных механик)
    const s2 = { x: gx + rnd() * 10 - 5, y: borderY(gx) - 48 };
    Object.assign(G.ac, { x: s2.x, y: s2.y, altFt: 31000, hdg: bearing(s2.x, s2.y, mission.aoi.x, mission.aoi.y) });
    G.ac.route.shift();
  } else G.ac.startTakeoff(field.rwy);
  G.ac.ap.alt = 31000;

  // события задания
  for (const e of mission.events) G.timers.push({ t: e.at, fn: () => missionEvent(G, e) });

  wireGame(G);
  // вступительные реплики
  if (G.ac.phase === 'takeoff') takeoffSequence(G); else introLines(G);
  G.timers.push({ t: 6, fn: () => { const lead = G.allies.alive().find((f) => f.role === 'fighter' && f.def.lead); if (lead) G.allies.radio(lead, lead.style === 'veteran' ? 'Сирин, Сокол на месте. Прикрываем ворота, без нужды не светимся.' : 'Гром на связи! Если что — зовите.'); } });
  G.timers.push({ t: 12, fn: () => { const aw = G.allies.alive().find((f) => f.role === 'awacs'); if (aw) G.allies.radio(aw, 'Око на станции. Воздушная обстановка спокойная, веду.'); } });
  if (posture.notes.length) G.timers.push({ t: 20, fn: () => G.comms.command(`Разведсводка: ${posture.notes.join(' ')}`) });

  G.dispatch = (p) => dispatch(G, p);
  G.decide = (d) => decide(G, d);
  G.propose = (p) => propose(G, p);
  G.resolveProposal = (p, yes, auto) => resolveProposal(G, p, yes, auto);
  G.resolveDecision = (d, i) => resolveDecision(G, d, i);
  G.step = (dt) => step(G, dt);
  G.frame = (dtReal) => frame(G, dtReal);
  G.finish = () => finish(G);
  return G;
}

function targetPoint(m) {
  const a = m.aoi;
  if (m.type === 'base') return fromBearing(a.x, a.y, bearing(a.x, a.y, m.corridorX, borderY(m.corridorX)), 75);
  if (m.type === 'fleet') return fromBearing(a.x, a.y, 120, 85);
  if (m.type === 'airspace') return m.station;
  if (m.type === 'secret' || m.type === 'preop' || m.type === 'ad') return fromBearing(a.x, a.y, bearing(a.x, a.y, m.corridorX, borderY(m.corridorX)), a.r * 0.6);
  return { x: a.x, y: a.y - 10 };
}

// Перед взлётом: каждый докладывает готовность своего поста, «Старт» разрешает
// взлёт, разбег начинает пилот (если пилот — вы, решение за вами).
function takeoffSequence(G) {
  const m = G.mission, crew = G.crew, f = G.departure;
  const P = crew.pilot;
  const at = (t, fn) => G.timers.push({ t, fn });
  const rwyNo = String(Math.round(f.rwy / 10) % 36 || 36).padStart(2, '0');
  const w = G.weather;
  at(0.5, () => P.say(`${P.isPlayer ? 'Экипаж, командир на связи' : 'Экипаж, проверка перед взлётом'}. Задание «${m.code}» — ${m.title.toLowerCase()}. Закрылки взлётные, триммер во взлётном, двигатели в норме.`, 2));
  at(4, () => crew.sayAs('recon', 'Разведка готова: комплекс в дежурном режиме, навигация выставлена, маршрут введён.', 2));
  at(7.5, () => crew.sayAs('combat', `Защита готова: СПО включена, ловушки ${G.sys.cm.chaff} и ${G.sys.cm.flares} на предохранителе, РЭП в резерве.`, 2));
  at(10.5, () => G.comms.enqueue({ from: `${f.name}-Старт`, kind: 'radio', text: `Сирин, ${f.name}-Старт. Полоса ${rwyNo}, ветер ${Math.round(w.windDir / 10) * 10}, ${Math.max(2, Math.round(w.windKts / 25))} метра. Взлёт разрешаю.` }, 0.5));
  at(13, () => {
    if (P.isPlayer && crew.control.flight !== 'ai') {
      G.decide({ id: 'takeoff', title: 'Взлёт', fromRole: 'pilot', text: 'Взлёт разрешён. Двигатели прогреты, экипаж готов. РУДы — на взлётный?', options: [{ label: 'Взлетаем', kw: /взлет|взлета|поехал|вперед|да|разбег/, act: () => G.ac.releaseBrakes() }], timeout: 40, def: 0 });
    } else { P.say('Взлетаем. РУДы — взлётный.', 2); G.timers.push({ t: G.t + 2, fn: () => G.ac.releaseBrakes() }); }
  });
  // доклады на разбеге и после отрыва
  G.bus.on('toCall', ({ e }) => {
    const ac = G.ac;
    if (e === 'roll') crew.sayAs('combat', 'Двигатели вышли на взлётный, параметры в норме.', 2);
    if (e === '100') crew.sayAs('recon', 'Сто узлов.', 2);
    if (e === 'vr') crew.sayAs('recon', 'Рубеж. Подъём.', 2);
    if (e === 'liftoff') { if (P.isPlayer) crew.speaker('pilot').say('Отрыв! Шасси убираю.', 2); else P.say('Отрыв. Шасси убрать.', 2); }
    if (e === 'gearup') crew.sayAs('combat', 'Шасси убрано, створки закрыты.', 1);
    if (e === 'done') {
      P._quietAlt = G.t + 120;
      const toLine = Math.round(dist(ac.x, ac.y, m.corridorX, borderY(m.corridorX)));
      P.say(P.isPlayer ? `Автопилот: набор до 31 000, маршрут на вход. До линии около ${toLine} км.` : `Набор до тридцати одной тысячи, курс на вход. До линии около ${toLine} км.`, 1);
      const me = crew.me;
      G.timers.push({ t: G.t + 5, fn: () => crew.speaker('pilot').say(`${me.call}, ${me.key === 'pilot' ? 'самолёт ваш. Мы — по своим постам.' : me.key === 'recon' ? 'разведка на тебе. Мы ведём машину и прикрываем.' : 'защита на тебе. Я веду, Ильина слушает эфир.'}`, 1) });
    }
  });
}

// Экипаж докладывает о готовности — каждый за себя (старт в воздухе)
function introLines(G) {
  const m = G.mission, w = G.weather, crew = G.crew;
  const time = w.night() > 0.6 ? 'Ночь' : w.sun().el * 57.3 < 8 ? (w.clock > 12 ? 'Закат' : 'Рассвет') : 'День';
  const P = crew.pilot, R = crew.recon, C = crew.combat;
  const toLine = Math.round(dist(G.ac.x, G.ac.y, m.corridorX, borderY(m.corridorX)));
  const lines = [
    [P, `${P.isPlayer ? 'Экипаж, командир на связи' : 'Экипаж, проверка связи. Пилот'}. ${time}, эшелон тридцать один, двигатели в норме. Задание «${m.code}» — ${m.title.toLowerCase()}. До линии около ${toLine} км.`],
    [R, `Разведка на связи. РТР и анализатор работают, камеры и тепловизор в готовности, навигация точная.`],
    [C, `Защита на связи. СПО и MAWS работают, ловушки ${G.sys.cm.chaff} и ${G.sys.cm.flares}, РЭП в резерве.`],
  ];
  let t = 0.5;
  for (const [who, text] of lines) {
    if (who.isPlayer) continue;
    G.timers.push({ t, fn: () => who.say(text, 2) });
    t += 3;
  }
  const me = crew.me;
  G.timers.push({ t: t + 1, fn: () => crew.speaker('pilot').say(`${me.call}, ${me.key === 'pilot' ? 'самолёт ваш. Мы — по своим постам.' : me.key === 'recon' ? 'разведка на тебе. Мы ведём машину и прикрываем.' : 'защита на тебе. Я веду, Ильина слушает эфир.'}`, 1) });
}

function wireGame(G) {
  const bus = G.bus;
  const drop = (lvl = 1) => { if (G.timeScale > lvl) { G.timeScale = lvl; G.bus.emit('timeScale', lvl); } };
  bus.on('msg', (m) => {
    G.lastMsgAt = performance.now();
    if ((m.prio >= 3 && m.kind === 'crew') || m.question || m.kind === 'command') drop(1);
    G.hooks.onMsg?.(m);
  });
  bus.on('missileLaunch', () => drop(1));
  bus.on('apDisconnect', () => drop(1));
  bus.on('survLevel', ({ level, prev }) => { if (level > prev && level >= 2) drop(1); });
  bus.on('maws', () => drop(1));
  bus.on('lockWarn', () => drop(1));
  bus.on('allyAsk', () => drop(1));
  bus.on('enemyScramble', () => drop(2));
  bus.on('hit', () => drop(1));
  bus.on('waypoint', ({ wp }) => {
    if (wp.target) {
      const m = G.mission, a = m.type === 'airspace' ? m.station : m.aoi;
      const r = m.type === 'base' ? 75 : m.type === 'fleet' ? 85 : m.type === 'airspace' ? 30 : a.r + 20;
      G.ac.orbitAt(a.x, a.y, r, 1);
      G.crewSay(`Мы в районе задания. Встаю в круг радиусом ${Math.round(r)} км. Работаем.`, 1, 'pilot');
    }
    if (wp.home) startApproach(G, wp.airfield || null);
  });
  bus.on('lost', () => { G.timers.push({ t: G.t + 4, fn: () => G.finish() }); });
  bus.on('activity', () => {});
  bus.on('enemyAir', (a) => {
    if (G.mission.type === 'airspace') a.logged = false;
  });
}

function startApproach(G, field = null) {
  const ac = G.ac;
  if (ac.phase !== 'cruise') return;
  const f = field || G.emergencyField || HOME;
  ac.phase = 'approach';
  ac.gearDown = true;
  ac.ap.mode = ac.ap.mode === 'MAN' ? 'MAN' : 'HDG'; ac.ap.hdg = bearing(ac.x, ac.y, f.x, f.y);
  ac.ap.alt = 3000; ac.ap.mach = 0.45; ac.ap.altLocked = true; ac.ap.dash = false; ac.ap.at = true;
  const emerg = f !== HOME || G.airframe.level >= 3;
  const hydOk = G.sys.hyd.authority() > 0.4;
  G.crewSay(emerg ? `Аварийный заход на ${f.name}. Шасси ${hydOk ? 'выпущено' : 'выпускаю аварийно, от аккумулятора'}. Держу плавно.` : 'Заходим на посадку. «Заря», Сирин на прямой. Шасси выпущено, механизация в посадочном.', 1);
  G.comms.enqueue({ from: `${f === HOME ? 'Заря' : f.name}-Старт`, kind: 'radio', text: emerg ? 'Сирин, полоса ваша. Пожарные и санитарные машины на старте.' : 'Сирин, посадку разрешаю. С возвращением.' }, 3);
  G.timers.push({ t: G.t + 45, fn: () => {
    ac.phase = 'landed'; ac.altFt = 0; G.landedAt = f;
    const hard = emerg && (G.sys.flightLaw === 'DIRECT' || !hydOk);
    G.crewSay(hard ? 'Касание... жёстко, но сели! Живые. Машина цела.' : f === HOME ? 'Касание. Дома.' : `Касание. Сели на ${f.name}. Машина спасена.`, 1);
    G.timers.push({ t: G.t + 2, fn: () => G.finish() });
  } });
}

function missionEvent(G, e) {
  const m = G.mission;
  if (e.kind === 'retask' && !G.over && isEnemy(G.ac.x, G.ac.y)) {
    const r = makeRng(m.seed + 999);
    const p = { x: clamp(G.ac.x + r.range(-90, 90), 80, 600), y: clamp(borderY(G.ac.x) + r.range(60, 140), 200, 450), r: 25 };
    const em = GEN_EMERG(m, r, G.career, p, true);
    m.emergency.t0 = G.t;
    for (const o of em.objs) G.objects.push(o);
    G.comms.command(`Срочно! ${em.text} Данные нужны в течение 40 минут.`);
    G.decide({
      id: 'retask', title: 'Экстренная перенацелка',
      text: `Центр: ${em.text} Это ${Math.round(dist(G.ac.x, G.ac.y, m.emergency.x, m.emergency.y))} км от нас. Идём сейчас или закончим текущую задачу?`,
      options: [
        { label: 'Идём немедленно', kw: /идем|сейчас|немедл|да/, act: () => { G.ac.directTo(m.emergency.x, m.emergency.y, 'ЭКСТР.'); G.crewSay('Разворачиваемся на новый район. Вот тебе и спокойный вечер.', 1, 'pilot'); } },
        { label: 'Сначала закончим текущее', kw: /законч|снача|потом/, act: () => G.crewSay('Понял. Но время идёт — сорок минут.', 1, 'pilot') },
      ],
      timeout: 40, def: 0,
    });
  }
  if (e.kind === 'ghost' && !G.over) {
    const ac = G.ac;
    const p = fromBearing(ac.x, ac.y, ac.hdg + 120, 80);
    const a = G.enemy.spawnAir('hunter', p.x, p.y, 58000, { type: 'shadow', dist: 45, t0: G.t }, { call: 'НЕИЗВЕСТНЫЙ', fuel: 1500, group: 'ghost' });
    a.em.on = false; a.missiles = 0; a.ghost = true;
    G.career.enemy.hunterSeen = true;
    const aw = G.allies.alive().find((f) => f.role === 'awacs');
    G.timers.push({ t: G.t + 30, fn: () => { if (aw) G.allies.radio(aw, 'Сирин, у тебя на хвосте отметка. Тип неизвестен, скорость очень высокая, РЛС не излучает. Держится на сорока пяти — как будто изучает тебя.'); else G.crewSay('ИК-канал: на шести часах кто-то есть. Держится на дистанции. Не нравится мне это.', 2, 'combat'); } });
    G.timers.push({ t: G.t + 75, fn: () => G.crewSay('Это не обычный перехватчик. Похоже, у них появилось что-то новое — специально под нас.', 2, 'combat') });
  }
}

// ---------- решения ----------
function decide(G, d) {
  if (G.decisions.some((x) => x.id === d.id)) return;
  d.t0 = G.t;
  d.left = d.timeout ?? 30;
  G.decisions.push(d);
  G.bus.emit('decision', d);
  G.crew.sayAs(d.fromRole || 'pilot', `${d.title}. ${d.text}`, 2);
  if (G.timeScale > 1) { G.timeScale = 1; G.bus.emit('timeScale', 1); }
}
// ---------- предложения экипажа (согласиться / отказаться) ----------
function propose(G, p) {
  if (G.proposals.some((x) => x.id === p.id) || G.decisions.some((x) => x.id === p.id)) return;
  p.t0 = G.t;
  p.left = p.timeout ?? 25;
  G.proposals.push(p);
  G.bus.emit('proposal', p);
  G.crew.sayAs(p.fromRole || 'pilot', p.text, 2);
}
function resolveProposal(G, p, yes, auto = false) {
  const i = G.proposals.indexOf(p);
  if (i < 0) return;
  G.proposals.splice(i, 1);
  if (auto) G.crew.sayAs(p.fromRole || 'pilot', yes ? 'Ответа нет — делаю, как предложил.' : 'Ответа нет — оставляю как есть.', 1);
  try { (yes ? p.accept : p.decline)?.(); } catch (e) { console.error(e); }
  G.bus.emit('proposalDone', { p, accepted: yes, auto });
}

function resolveDecision(G, d, idx, auto = false) {
  const i = G.decisions.indexOf(d);
  if (i < 0) return;
  G.decisions.splice(i, 1);
  const o = d.options[idx] || d.options[d.def || 0];
  if (auto) G.crew.say(`Решения нет — выбираю: «${o.label}».`, 2, d.fromRole || 'pilot');
  try { o.act?.(); } catch (e) { console.error(e); }
  d.onDone?.();
  d.auto = auto;
  G.bus.emit('decisionDone', { d, o });
}

// ---------- маршрутизация приказов ----------
function dispatch(G, p) {
  const to = p.to[0];
  // ответ на решение текстом: ищем совпадение с вариантами
  if ((to === 'copilot') && G.decisions.length) {
    const d = G.decisions[G.decisions.length - 1];
    const idx = d.options.findIndex((o) => o.kw && o.kw.test(p.norm));
    if (idx >= 0) { G.resolveDecision(d, idx); return; }
  }
  if (to === 'copilot') G.crew.handle(p);
  else if (to === 'command') dispatchCommand(G, p);
  else dispatchAllies(G, p);
}

// ---------- шаг симуляции ----------
function step(G, dt) {
  if (G.over) return;
  G.t += dt;
  G.weather.update(dt);
  G.ac.update(dt);
  G.sys.update(dt);
  G.sensors.update(dt);
  G.intel.update(dt);
  G.enemy.update(dt);
  G.allies.update(dt);
  G.combat.update(dt);
  G.comms.update(dt);
  G.crew.update(dt, 0);
  // таймеры
  if (G.timers.length) {
    const due = G.timers.filter((x) => x.t <= G.t);
    if (due.length) {
      G.timers = G.timers.filter((x) => x.t > G.t);
      for (const x of due) { try { x.fn(); } catch (e) { console.error(e); } }
    }
  }
  G.airframe.update(dt);
  for (const p of [...G.proposals]) { p.left -= dt; if (p.left <= 0) resolveProposal(G, p, p.def === 'accept', true); }
  // решения с таймаутом
  for (const d of [...G.decisions]) {
    d.left -= dt;
    if (d.left <= 0) resolveDecision(G, d, d.def ?? 0, true);
  }
  const ac = G.ac, m = G.mission;
  // зона барражирования
  if (m.station && dist(ac.x, ac.y, m.station.x, m.station.y) < 60) G.stationTime += dt;
  if (m.airTraffic) airTraffic(G, dt);
  // поисковая группа противника стартует, когда маяк заработал
  if (m.type === 'sar' && m.truth.party && !m.truth.party.moving && !m.truth.party.arrived && G.t > 300) m.truth.party.moving = true;
  // пересечение границы обратно
  if (G.egressX == null && G.wasEnemy && !isEnemy(ac.x, ac.y)) G.egressX = ac.x;
  if (isEnemy(ac.x, ac.y)) { G.wasEnemy = true; G.egressX = null; }
  // автозаход на посадку
  if (ac.phase === 'cruise' && (G.wasEnemy || G.crew.egressing) && !isEnemy(ac.x, ac.y) && dist(ac.x, ac.y, HOME.x, HOME.y) < 14 && G.t > 120) startApproach(G, HOME);
  // кончилось топливо
  if (G.sys.fuel.kg <= 0 && ac.phase === 'cruise' && !G._fuelOut) {
    G._fuelOut = true;
    G.crewSay('Топливо кончилось. Оба двигателя встали. Планируем... не дотянем.', 3);
    G.timers.push({ t: G.t + 30, fn: () => G.combat.eject('выработка топлива') });
  }
  // повреждённый самолёт теряет высоту над своими — заходим на ближайшую полосу, пока есть запас
  const crippled = G.airframe.level >= 3 || G.sys.flightLaw === 'DIRECT' || G.sys.thrustAvail().reduce((x, y) => x + y, 0) < 0.6;
  if (ac.phase === 'cruise' && ac.altFt < 4000 && ac.vsFpm < -200 && crippled && !isEnemy(ac.x, ac.y)) {
    const f = FIELDS.slice().sort((a, b) => dist(ac.x, ac.y, a.x, a.y) - dist(ac.x, ac.y, b.x, b.y))[0];
    if (dist(ac.x, ac.y, f.x, f.y) < 45) { G.emergencyField = f; G.crewSay(`Высоты не хватит дотянуть дальше. Садимся на ${f.name}, ${Math.round(dist(ac.x, ac.y, f.x, f.y))} км.`, 3, 'pilot'); startApproach(G, f); }
  }
  if (ac.altFt < 300 && ac.phase === 'cruise') G.combat.eject('столкновение с землёй');
}

function airTraffic(G, dt) {
  const m = G.mission;
  G._trafT = (G._trafT ?? 60) - dt;
  if (G._trafT <= 0) {
    G._trafT = 300 + rnd() * 500;
    const types = ['transport', 'transport', 'recon', 'fighter', 'helicopter'];
    const tp = pickOne(types);
    const s = m.station;
    const a1 = pickOne([{ x: 232, y: 428 }, { x: 488, y: 312 }, { x: 292, y: 312 }, { x: 575, y: 405 }]);
    const a2 = { x: s.x + rnd() * 160 - 80, y: s.y + 60 + rnd() * 60 };
    const g = 'traf' + Math.floor(G.t);
    const n = tp === 'fighter' ? 2 : 1;
    for (let i = 0; i < n; i++) G.enemy.spawnAir(tp, a1.x + i, a1.y, tp === 'helicopter' ? 6000 : 26000, { type: 'ferry', x: a2.x, y: a2.y }, { group: g, fuel: 6000 });
  }
  // учёт: цель засчитывается, если её видели наши или союзные средства
  for (const a of G.enemy.air) {
    if (G.airLog.has(a.id) || a.dead) continue;
    const seen = G.allies.picture.has(a) || G.sensors.irs.some((i) => i.a === a) || G.sensors.tracks.some((t) => t.obj === a && t.active);
    if (seen && dist(a.x, a.y, m.station.x, m.station.y) < 200) { G.airLog.add(a.id); G.bus.emit('airLogged', a); }
  }
  // ежечасный доклад «Оку»
  const hr = Math.floor(G.stationTime / 3600);
  if (hr > (G._hrRep || 0)) {
    G._hrRep = hr;
    G.decide({
      id: 'hourly', title: 'Ежечасный доклад', text: `Час в зоне. Зафиксировано целей: ${G.airLog.size}. Передать сводку?`,
      options: [
        { label: 'Передать через «Око»', kw: /перед|да|око/, act: () => { const r = G.intel.startReport('relay'); if (!r.ok) { G.comms.losTx = 3; } G.airReports++; G.crewSay('Сводка ушла.', 1, 'recon'); } },
        { label: 'Пропустить', kw: /нет|пропус/, act: () => G.crewSay('Пропускаем.', 1, 'recon') },
      ], timeout: 30, def: 0, fromRole: 'recon',
    });
  }
}

// ---------- кадр ----------
function frame(G, dtReal) {
  if (G.paused || G.over) return;
  dtReal = Math.min(dtReal, 0.1);
  G.comms.update(0);
  G.crew.update(0, dtReal);
  // ограничение ускорения при угрозах
  const danger = G.combat.threatToUs().length || G.sensors.rwr.some((r) => r.lock) || G.decisions.length || G.proposals.length;
  if (danger && G.timeScale > 1) { G.timeScale = 1; G.bus.emit('timeScale', 1); }
  G.acc += dtReal * G.timeScale;
  let n = 0;
  while (G.acc >= STEP && n < 160) { G.step(STEP); G.acc -= STEP; n++; }
}

function finish(G) {
  if (G.over) return;
  G.over = true;
  G.result = scoreMission(G);
  // при посадке все собранные данные доставлены (но не засчитываются как своевременная передача)
  if (G.ac.phase === 'landed') {
    let n = 0;
    for (const c of G.intel.contacts) if (!c.reported) { c.reported = true; c.landed = true; n++; }
    G.result.landedDelivered = n;
  }
  G.hooks.onFinish?.(G);
}

export { KINDS, angDiff };
