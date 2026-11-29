// «Вдумчивый» игрок: высота, тишина, пассивная пеленгация, съёмка, передача через ретранслятор.
let simNow = 0;
globalThis.performance = { now: () => simNow };
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { World } = await import('../game/src/world/world.js');
const { newCareer } = await import('../game/src/sim/career.js');
const { generateMission, scoreMission } = await import('../game/src/sim/missions.js');
const { createGame, STEP } = await import('../game/src/sim/game.js');
const { dist } = await import('../game/src/core/util.js');
const type = process.argv[2] || 'elint', done = +(process.argv[3] || 0), seedR = +(process.argv[4] || 0);
const career = newCareer('operator'); career.world = new World(); career.missionsDone = done;
const m = generateMission(career, { type, reroll: seedR });
const G = createGame(career, m, { window: 'night', corridor: 1, pkg: m.pkgAvail });
const log = [];
G.bus.on('msg', (x) => log.push(`[${Math.round(G.t)}] ${x.from}${x.to ? '→' + x.to : ''}: ${x.text}`));
const say = (t) => G.comms.send(t);
let phase = 0, tPhase = 0;
for (let i = 0; i < 90 * 60 / STEP && !G.over; i++) {
  simNow += STEP * 1000; G.step(STEP);
  if (phase === 0 && G.t > 10) { say('Набери высоту до 66 тысяч'); say('режим радиомолчания'); phase = 1; }
  const tgt = m.truth.target || m.truth.nw || m.truth.host || null;
  if (phase === 1 && G.ac.ap.mode === 'ORBIT') { say('запеленгуй источник'); phase = 2; tPhase = G.t; }
  if (phase === 2 && G.t - tPhase > 240) {
    const c = tgt && G.intel.get(tgt);
    if (c) { G.ui = { selected: c }; say('сделай снимок длиннофокусной камерой'); }
    phase = 3; tPhase = G.t;
  }
  if (phase === 3 && G.t - tPhase > 60) { const c = tgt && G.intel.get(tgt); if (c) { G.ui = { selected: c }; say('тепловизор на цель'); } phase = 4; tPhase = G.t; }
  if (phase === 4 && G.t - tPhase > 120) { say('передай данные через око'); phase = 5; tPhase = G.t; }
  if (phase === 5 && G.t - tPhase > 60) { say('Уходим домой'); phase = 6; }
}
const res = G.over ? G.result : scoreMission(G);
const tg = m.truth.target || m.truth.nw;
const c = tg && G.intel.get(tg);
console.log(JSON.stringify({ type, done, t: Math.round(G.t), phase: G.ac.phase, aware: Math.round(G.enemy.aware), peakTier: G.enemy.mem.peakTier, det: G.enemy.detLog.length, missiles: G.combat.engagements, hits: G.combat.hitsTaken, score: res.score, grade: res.grade, targetErr: c ? +c.err.toFixed(2) : null, targetTrue: c ? +dist(c.x, c.y, tg.x, tg.y).toFixed(2) : null, best: c?.best }));
for (const l of res.lines) console.log('   ', l.done ? '✔' : l.fail ? '✘' : '·', l.text);
if (process.env.VERBOSE) console.log(log.join('\n'));
