// Все безголовые тесты: разбор приказов, симуляция всех типов заданий, «вдумчивый» игрок.
import { spawnSync } from 'node:child_process';
const run = (args) => {
  const r = spawnSync(process.execPath, args, { stdio: 'inherit' });
  if (r.status !== 0) { console.error(`FAILED: node ${args.join(' ')}`); process.exit(r.status || 1); }
};
run(['tests/nlu.test.mjs']);
run(['tests/crew.test.mjs']);
run(['tests/sim.test.mjs', '', '35']);
for (const t of ['elint', 'ad', 'fleet']) run(['tests/careful.test.mjs', t, '0']);
// живучесть: серия попаданий не должна мгновенно уничтожать самолёт
for (const seat of ['operator', 'pilot', 'combat']) run(['tests/damage.test.mjs', seat]);
console.log('\nALL TESTS PASSED');
