// Экипаж из трёх: цепочка взаимодействия и работа без участия игрока.
//   node tests/crew.test.mjs          — проверки
//   VERBOSE=1 node tests/crew.test.mjs — с репликами
let simNow = 0;
// воспроизводимость: детерминированный генератор вместо Math.random
let seed = +(process.env.SEED || 12345);
Math.random = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
globalThis.performance = { now: () => simNow };
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

const { World, borderY } = await import('../game/src/world/world.js');
const { newCareer } = await import('../game/src/sim/career.js');
const { generateMission } = await import('../game/src/sim/missions.js');
const { createGame, STEP } = await import('../game/src/sim/game.js');
const { makeObject } = await import('../game/src/sim/enemy.js');
const { fromBearing, bearing } = await import('../game/src/core/util.js');

let fails = 0;
const ok = (c, msg) => { console.log(c ? '  ✔' : '  ✘', msg); if (!c) fails++; };

function run(G, sec, onStep) {
  const n = sec / STEP;
  for (let i = 0; i < n && !G.over; i++) { simNow += STEP * 1000; G.step(STEP); onStep?.(G); }
  simNow += 60000; G.comms.update(0); // дослать очередь реплик
}

// ---------- 1. Цепочка: сигнал → угроза → манёвр → новый доклад ----------
for (const role of ['recon', 'combat']) {
  const career = newCareer(role); career.world = new World(); career.missionsDone = 3;
  const m = generateMission(career, { type: 'elint' });
  const G = createGame(career, m, { window: 'night', corridor: 1, pkg: [] }, { noTakeoff: true });
  const msgs = []; G.bus.on('msg', (x) => msgs.push(x));
  // чистая сцена: одна РЛС обзора впереди, далеко за линией
  G.objects = [];
  G.enemy.air = [];
  G.weather.storms = []; G.weather.cat = [];
  const ac = G.ac;
  const p = fromBearing(ac.x, ac.y, ac.hdg + 8, 330);
  const radar = makeObject('ew_radar2', p.x, Math.max(p.y, borderY(p.x) + 40));
  radar.emit[0].on = false;
  G.objects.push(radar);
  G.enemy.detectPlayer = () => {}; // чтобы противник не вмешался в сцену
  G.enemy.update = () => {};
  run(G, 20);
  radar.emit[0].on = true;
  let spawned = false;
  run(G, 900, (G) => {
    // после манёвра справа появляется пара истребителей
    if (!spawned && G.crew.pic.recent('own.maneuver', 400, (f) => f.data.reason === 'search') && G.crew.pic.recent('own.steady', 30)) {
      spawned = true;
      const q = fromBearing(ac.x, ac.y, ac.hdg + 70, 62);
      for (let i = 0; i < 2; i++) { const a = G.enemy.spawnAir('fighter', q.x + i, q.y, 30000, { type: 'ferry', x: ac.x, y: ac.y }, { group: 'tst', fuel: 3000 }); a.em.on = false; }
    }
    for (const a of G.enemy.air) if (a.task?.type === 'ferry') { a.task.x = ac.x; a.task.y = ac.y; }
  });
  const crewMsgs = msgs.filter((x) => x.kind === 'crew' || x.kind === 'station');
  if (process.env.VERBOSE) for (const x of crewMsgs) console.log(`    [${Math.round(x.t)}] ${x.from}${x.to ? '→' + x.to : ''}: ${x.text}`);
  const idx = (re, from = 0) => { const i = crewMsgs.slice(from).findIndex((x) => re.test(x.text)); return i < 0 ? -1 : i + from; };
  console.log(`Цепочка, игрок — ${role}:`);
  const a = idx(/Получаю .*сигнал впереди|Получаю .*сигнал справа|Получаю .*сигнал слева/);
  const b = idx(/ничего опасного/, a);
  const c = idx(/усиливается/, b);
  const d = idx(/Подтверждаю/, c);
  const e = idx(/Меняю курс|отвернуть на 40/, d);
  const f = idx(/После изменения курса сигнал слабее|Сигнал примерно тот же|Сигнал не ослаб/, e);
  const g = idx(/Вражеский контакт справа/, f);
  const h = idx(/Понял/, g);
  ok(a >= 0, 'разведчик: слабый сигнал');
  ok(b > a, 'оператор: пока ничего опасного');
  ok(c > b, 'разведчик: сигнал усиливается');
  ok(d > c, 'оператор: подтверждаю, нас пытаются обнаружить');
  ok(e > d, 'пилот: меняю курс');
  ok(f > e && /слабее/.test(crewMsgs[f]?.text || ''), 'разведчик: после изменения курса сигнал слабее');
  ok(g > f, 'оператор: вражеский контакт справа');
  ok(h > g, 'пилот: понял');
  const speakers = new Set(crewMsgs.filter((x) => x.kind === 'crew').map((x) => x.from));
  ok(!speakers.has(G.crew.me.name), `от имени игрока (${G.crew.me.name}) ИИ не говорит`);
}

// ---------- 2. Экипаж работает, пока игрок молчит ----------
for (const role of ['pilot', 'recon', 'combat']) {
  const career = newCareer(role); career.world = new World(); career.missionsDone = 7;
  const m = generateMission(career, { type: 'ad' });
  const G = createGame(career, m, { window: 'dusk', corridor: 1, pkg: m.pkgAvail });
  const msgs = []; G.bus.on('msg', (x) => msgs.push(x));
  let err = null;
  try { run(G, 1800); } catch (e2) { err = e2; console.error(e2); }
  const crew = msgs.filter((x) => x.kind === 'crew');
  const by = {};
  for (const x of crew) by[x.from] = (by[x.from] || 0) + 1;
  const addressed = crew.filter((x) => x.to).length;
  console.log(`Без игрока, игрок — ${role}: ${JSON.stringify(by)}, обращений друг к другу ${addressed}, подсказок поста ${msgs.filter((x) => x.kind === 'station').length}`);
  ok(!err, 'без ошибок');
  const ai = G.crew.ai.map((x) => x.name);
  ok(ai.every((n) => (by[n] || 0) >= 5), `оба ИИ-члена экипажа работают и докладывают (${ai.join(', ')})`);
  ok(addressed >= 3, 'члены экипажа обращаются друг к другу');
  ok(!by[G.crew.me.name], 'никто не говорит за игрока');
  if (process.env.VERBOSE) for (const x of msgs.filter((x) => x.kind === 'crew' || x.kind === 'station').slice(0, 80)) console.log(`    [${Math.round(x.t)}] ${x.from}${x.to ? '→' + x.to : ''}: ${x.text}`);
}

console.log(fails ? `CREW: ${fails} FAIL` : 'CREW OK');
if (fails) process.exit(1);
