import { parse, normalize } from '../game/src/nlu/parser.js';
const cases = [
  ['Сокол-2, что у вас по северному сектору?', 'sokol2', ['query'], 0],
  ['Держите дистанцию и следите за ними.', null, ['keep_dist', 'watch']],
  ['Не вступайте в бой, просто не дайте им приблизиться к нам.', null, ['roe_hold', 'keep_away']],
  ['Сокол-1, мне нужна информация по северному сектору.', 'sokol1', ['query'], 0],
  ['Держи курс, я занимаюсь разведкой.', 'copilot', ['fly_delegate', 'player_sensors']],
  ['Подготовь самолёт к уходу из района.', 'copilot', ['egress_prep']],
  ['Источник?', 'copilot', ['q_signal']],
  ['сокол два держитесь рядом', 'sokol2', ['escort']],
  ['Гром, атакуйте их', 'grom1', ['intercept']],
  ['Шёпот, глуши северо-восток', 'shepot', ['jam'], 45],
  ['Набери высоту до шестидесяти пяти тысяч', 'copilot', ['alt']],
  ['снижайся до 25 тысяч футов', 'copilot', ['alt']],
  ['курс 270', 'copilot', ['hdg']],
  ['Уходим домой', 'copilot', ['egress']],
  ['запеленгуй источник', 'copilot', ['triangulate']],
  ['передай данные командованию через око', 'copilot', ['report_tx']],
  ['сделай снимок тепловизором', 'copilot', ['flir']],
  ['Око, что видишь?', 'oko', ['query']],
  ['да, разрешаю', 'sokol1', ['affirm']],
  ['Держите дистанцию 40 км', 'sokol1', ['keep_dist']],
  ['Сокол-1, держитесь от нас подальше', 'sokol1', ['farther']],
  ['включи РЭП', 'copilot', ['ecm_on']],
  ['просвети радаром район цели', 'copilot', ['sar']],
  ['понаблюдай за базой', 'copilot', ['watch_obj']],
  ['я управляю', 'copilot', ['player_fly']],
  ['Око, через тебя передадим данные', 'oko', []],
  ['нас засекли?', 'copilot', ['q_enemy']],
  ['Сколько топлива?', 'copilot', ['q_fuel']],
  ['всем бортам не открывать огонь', 'all', ['roe_hold']],
  ['Сокол-1, проверь что справа', 'sokol1', ['investigate']],
  ['барражируй у базы', 'copilot', ['orbit']],
  ['цель 3 это макет', 'copilot', ['mark_decoy']],
  ['режим радиомолчания', 'copilot', ['emcon2']],
  ['Держи полёт стабильным, я занимаюсь разведкой.', 'copilot', ['fly_delegate', 'player_sensors']],
  ['Я беру управление, проверь состояние систем.', 'copilot', ['player_fly', 'sys_check']],
  ['выключи второй двигатель', 'copilot', ['eng_shutdown']],
  ['запусти ВСУ', 'copilot', ['apu']],
  ['ограничь нагрузку на охлаждение', 'copilot', ['cool_limit']],
  ['садимся на ближайший аэродром', 'copilot', ['emerg_land']],
  ['что с самолётом?', 'copilot', ['dmg_report']],
  // три члена экипажа: обращение по имени и должности
  ['Ильина, запеленгуй источник', 'copilot', ['triangulate'], undefined, 'recon'],
  ['Штурман, что за сигнал?', 'copilot', ['analyze'], undefined, 'recon'],
  ['Гордеев, готовь защиту', 'copilot', ['def_ready'], undefined, 'combat'],
  ['Оператор, выпусти буксируемую ловушку', 'copilot', ['towed_on'], undefined, 'combat'],
  ['Ветров, курс 270', 'copilot', ['hdg'], undefined, 'pilot'],
  ['Командир, меняй курс вправо на 20', 'copilot', ['hdg'], undefined, 'pilot'],
  ['Экипаж, проверка систем', 'copilot', ['sys_check'], undefined, null],
  ['отстрели ловушки', 'copilot', ['cm_drop']],
  ['настрой РЭП под эту станцию', 'copilot', ['ecm_tune']],
  ['пуск ракеты самообороны', 'copilot', ['aam_fire']],
  ['какие угрозы?', 'copilot', ['q_threats']],
  ['убери буксируемую ловушку', 'copilot', ['towed_off']],
  ['РЛС на пониженную мощность', 'copilot', ['radar_power']],
  ['Сокол-1, отожми их от нас', 'sokol1', ['keep_away']],
];
let fail = 0;
for (const [txt, to, intents, brg, role] of cases) {
  const p = parse(txt, { hdg: 0, defaultTo: 'copilot', lastAlly: 'sokol1', pendingAlly: 'sokol1', pendingPref: 'ally' });
  const got = p.intents.map((i) => i.intent);
  const okTo = !to || p.to[0] === to;
  const okI = intents.every((x) => got.includes(x));
  const okB = brg === undefined || (p.sector && p.sector.brg === brg);
  const okR = role === undefined || p.crewRole === role;
  const ok = okTo && okI && okB && okR;
  if (!ok) fail++;
  console.log(ok ? 'OK  ' : 'FAIL', JSON.stringify(txt), '->', p.to.join(','), got.join(','), p.sector ? `brg=${p.sector.brg}` : '', p.intents.find(i=>i.alt)?.alt || '', p.crewRole ? `@${p.crewRole}` : '');
}
console.log(normalize('Набери высоту до шестидесяти пяти тысяч'), '|', normalize('тридцать одна тысяча'));
console.log(fail ? `${fail} FAILED` : 'ALL OK');
process.exit(fail ? 1 : 0);
