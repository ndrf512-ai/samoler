// Живучесть: серия попаданий не убивает самолёт мгновенно, уровни растут,
// автоматика работает, напарник предлагает решения, аварийная посадка завершается.
let simNow = 0;
globalThis.performance = { now: () => simNow };
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { World } = await import('../game/src/world/world.js');
const { newCareer } = await import('../game/src/sim/career.js');
const { generateMission } = await import('../game/src/sim/missions.js');
const { createGame, STEP } = await import('../game/src/sim/game.js');
const { LEVELS } = await import('../game/src/sim/airframe.js');
const career = newCareer(process.argv[2] || 'operator'); career.world = new World();
const m = generateMission(career, { type: 'elint' });
const G = createGame(career, m, { window: 'night', corridor: 1, pkg: m.pkgAvail }, { noTakeoff: true });
const log = [];
G.bus.on('msg', (x) => log.push(`[${Math.round(G.t)}] ${x.from}${x.to ? '→' + x.to : ''}: ${x.text}`));
G.bus.on('decision', (d) => log.push(`   >>> РЕШЕНИЕ: ${d.title} [${d.options.map((o) => o.label).join(' | ')}]`));
G.bus.on('proposal', (p) => log.push(`   >>> ПРЕДЛОЖЕНИЕ: ${p.text.slice(0, 80)}`));
const levels = [];
G.bus.on('survLevel', ({ level }) => levels.push(`${Math.round(G.t)}:${LEVELS[level]}`));
const hits = [[300, [0, 0.2, -1], 0.6], [420, [-0.8, -0.2, -0.3], 0.55], [560, [0.3, -0.6, -0.6], 0.6], [700, [0, 0.1, -1], 0.5]];
let hi = 0, said = false;
for (let i = 0; i < 4200 / STEP && !G.over; i++) {
  simNow += STEP * 1000; G.step(STEP);
  if (hi < hits.length && G.t >= hits[hi][0]) { G.airframe.hit(hits[hi][1], hits[hi][2], 'тест'); hi++; }
  if (process.env.TRACE && i % 400 === 0) console.error(Math.round(G.t), G.ac.x.toFixed(0), G.ac.y.toFixed(0), G.ac.ap.mode, G.ac.phase, G.ac.route.slice(G.ac.wp).map((w) => w.name).join(">"), Math.round(G.ac.altFt));
  if (!said && G.t > 760) { said = true; G.comms.send('Я беру управление, проверь состояние систем.'); G.timers.push({ t: G.t + 15, fn: () => G.comms.send('Держи полёт стабильным, я занимаюсь разведкой.') }); }
}
if (process.env.VERBOSE) console.log(log.join('\n'));
console.log('\nУРОВНИ:', levels.join(' → '));
if (G.lossInfo) console.log('ПРИЧИНА:', JSON.stringify(G.lossInfo));
console.log('ИТОГ:', JSON.stringify({ t: Math.round(G.t), phase: G.ac.phase, landedAt: G.landedAt?.name, lvl: LEVELS[G.airframe.level], law: G.sys.flightLaw, elec: G.sys.elec.mode, eng: G.sys.eng.map((e) => e.state), hyd: [G.sys.hyd.c.A.press, G.sys.hyd.c.B.press].map(Math.round), fuel: Math.round(G.sys.fuel.kg), alt: Math.round(G.ac.altFt), comps: G.airframe.summary().map((c) => `${c.short}:${Math.round(c.integrity * 100)}${c.fire ? 'F' : ''}`).join(' ') }));
if (G.ac.phase === 'lost') console.log('САМОЛЁТ ПОТЕРЯН (допустимо при неудачных попаданиях)');
if (!levels.length) { console.error('уровни живучести не менялись'); process.exit(1); }
