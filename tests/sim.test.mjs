// Безголовый прогон симуляции: все типы заданий, скриптовые приказы.
let simNow = 0;
globalThis.performance = { now: () => simNow };
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

const { World } = await import('../game/src/world/world.js');
const { newCareer, applyResult } = await import('../game/src/sim/career.js');
const { generateMission, TYPE_NAMES } = await import('../game/src/sim/missions.js');
const { createGame, STEP } = await import('../game/src/sim/game.js');

const types = process.argv[2] ? process.argv[2].split(',') : Object.keys(TYPE_NAMES);
const minutes = +(process.argv[3] || 50);
let failures = 0;

for (const type of types) {
  const career = newCareer('pilot');
  career.world = new World();
  career.missionsDone = type === 'secret' ? 16 : type === 'preop' ? 13 : 7;
  if (type === 'change') career.intelMap = { p3: { kind: 'ew_radar', x: 300, y: 230 } };
  const m = generateMission(career, { type });
  const G = createGame(career, m, { window: 'dusk', corridor: 1, pkg: m.pkgAvail });
  const msgs = [];
  G.bus.on('msg', (x) => msgs.push(x));
  const script = [
    [30, 'Держи курс, я занимаюсь разведкой.'],
    [200, 'Сокол-2, что у вас по северному сектору?'],
    [400, 'Источник?'],
    [600, 'запеленгуй источник'],
    [900, 'сделай снимок тепловизором'],
    [1000, 'Не вступайте в бой, просто не дайте им приблизиться к нам.'],
    [1300, 'просвети радаром район цели'],
    [1500, 'передай данные командованию'],
    [1700, 'нас засекли?'],
    [1900, 'сколько топлива?'],
    [2100, 'Подготовь самолёт к уходу из района.'],
    [2400, 'Уходим домой'],
  ];
  let si = 0;
  let err = null;
  const steps = (minutes * 60) / STEP;
  try {
    for (let i = 0; i < steps && !G.over; i++) {
      simNow += STEP * 1000;
      G.step(STEP);
      if (si < script.length && G.t >= script[si][0]) { G.comms.send(script[si][1]); si++; }
      // авто-решения: выбираем вариант по умолчанию через таймаут (это делает сама игра)
    }
  } catch (e) { err = e; }
  const res = G.over ? G.result : (await import('../game/src/sim/missions.js')).scoreMission(G);
  const summary = {
    type, t: Math.round(G.t), phase: G.ac.phase, pos: `${G.ac.x.toFixed(0)},${G.ac.y.toFixed(0)}`, alt: Math.round(G.ac.altFt),
    tracks: G.sensors.tracks.length, contacts: G.intel.contacts.length, confirmed: G.intel.contacts.filter((c) => c.confirmed).length,
    aware: Math.round(G.enemy.aware), tier: G.enemy.tier, det: G.enemy.detLog.length, air: G.enemy.air.length, missiles: G.combat.engagements,
    msgs: msgs.length, dmg: G.sys.damageLevel.toFixed(2), fuel: Math.round(G.sys.fuel.kg), score: res.score, grade: res.grade,
  };
  console.log(JSON.stringify(summary));
  for (const l of res.lines) console.log('   ', l.done ? '✔' : l.fail ? '✘' : '·', l.text);
  if (err) { failures++; console.error('ERROR in', type, err); }
  if (process.env.VERBOSE) for (const x of msgs) console.log(`  [${Math.round(x.t)}] ${x.from}${x.to ? '→' + x.to : ''}: ${x.text}`);
  if (!err) {
    try { const out = applyResult(career, G, res); if (process.env.VERBOSE) console.log('  career:', JSON.stringify(out)); } catch (e) { failures++; console.error('applyResult ERROR', e); }
  }
}
console.log(failures ? `${failures} FAILURES` : 'SIM OK');
process.exit(failures ? 1 : 0);
