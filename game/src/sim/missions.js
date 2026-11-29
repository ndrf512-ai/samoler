// Динамические разведывательные задания.
import { clamp, dist, makeRng, bearing, fromBearing, fmtClock, plural, pickOne, rnd } from '../core/util.js';
import { isSea, isEnemy, borderY, height, HOME, W, H, AIRBASES } from '../world/world.js';
import { KINDS } from './catalog.js';
import { makeObject } from './enemy.js';

export const STAGES = [
  { name: 'Обычная разведка', from: 0, types: ['elint', 'ad', 'base'], depth: [30, 80], pkg: ['sokol1', 'sokol2', 'oko'] },
  { name: 'Разведка в глубине зоны противника', from: 3, types: ['elint', 'ad', 'base', 'change', 'fleet'], depth: [60, 130], pkg: ['sokol1', 'sokol2', 'oko', 'kolodets'] },
  { name: 'Операции с повышенным риском', from: 6, types: ['ad', 'change', 'fleet', 'emergency', 'sar'], depth: [80, 160], pkg: ['sokol1', 'sokol2', 'grom1', 'grom2', 'oko', 'shepot', 'kolodets'] },
  { name: 'Охота противника', from: 9, types: ['elint', 'ad', 'airspace', 'sar', 'emergency', 'base'], depth: [90, 180], pkg: ['sokol1', 'sokol2', 'grom1', 'grom2', 'oko', 'shepot', 'kolodets'] },
  { name: 'Специальные задания', from: 12, types: ['preop', 'change', 'fleet', 'airspace', 'emergency'], depth: [100, 200], pkg: ['sokol1', 'sokol2', 'grom1', 'grom2', 'oko', 'shepot', 'kolodets'] },
  { name: 'Секретные объекты', from: 15, types: ['secret', 'elint', 'preop', 'sar'], depth: [120, 230], pkg: ['sokol1', 'sokol2', 'grom1', 'grom2', 'oko', 'shepot', 'kolodets', 'ten2'] },
  { name: 'Стратегическая разведка', from: 18, types: ['secret', 'preop', 'change', 'fleet', 'airspace', 'elint', 'ad', 'base', 'sar', 'emergency'], depth: [140, 260], pkg: ['sokol1', 'sokol2', 'grom1', 'grom2', 'oko', 'shepot', 'kolodets', 'ten2'] },
];

export const TYPE_NAMES = {
  elint: 'Радиоэлектронная разведка', ad: 'Разведка ПВО', change: 'Поиск изменений', base: 'Наблюдение за военной базой',
  secret: 'Поиск секретного объекта', fleet: 'Наблюдение за флотом', sar: 'Поиск пропавшего самолёта',
  airspace: 'Контроль воздушного пространства', preop: 'Разведка перед операцией', emergency: 'Экстренная разведка',
};

export const CORRIDORS = [
  { id: 0, name: 'Западный', x: 160 },
  { id: 1, name: 'Центральный', x: 330 },
  { id: 2, name: 'Восточный', x: 510 },
];

export function stageFor(done) {
  let s = 0;
  for (let i = 0; i < STAGES.length; i++) if (done >= STAGES[i].from) s = i;
  return s;
}

function landPoint(r, cx, cy, rad, minDepth = 15) {
  for (let i = 0; i < 80; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * rad;
    const x = clamp(cx + Math.cos(a) * d, 30, W - 20), y = clamp(cy + Math.sin(a) * d, 30, H - 15);
    if (!isSea(x, y) && y > borderY(x) + minDepth && height(x, y) < 2600) return { x, y };
  }
  return { x: cx, y: Math.max(cy, borderY(cx) + minDepth) };
}
function seaPoint(r, cx, cy, rad) {
  for (let i = 0; i < 80; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * rad;
    const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d;
    if (isSea(x, y) && x > 5 && y > borderY(x) + 10 && y < H - 10) return { x, y };
  }
  return { x: 40, y: 330 };
}

// ---------------- генерация ----------------
export function generateMission(career, opts = {}) {
  const no = career.missionsDone + 1;
  const stage = stageFor(career.missionsDone);
  const st = STAGES[stage];
  const seed = (career.seed * 31 + no * 977 + (opts.reroll || 0) * 13) >>> 0;
  const r = makeRng(seed);
  let type = opts.type || (no === 1 ? 'elint' : no === 2 ? 'ad' : r.pick(st.types));
  if (type === 'change' && !Object.keys(career.intelMap || {}).length) type = 'ad';
  const depth = r.range(st.depth[0], st.depth[1]);
  const m = {
    no, seed, type, stage, stageName: st.name, title: TYPE_NAMES[type], objectives: [], objects: [], events: [],
    pkgAvail: st.pkg.filter((k) => !career.crews[k]?.lost), deliver: 'any', notes: [], truth: {}, timeLimit: null,
    code: `${pickOne(['ВЕРЕСК', 'ЯНТАРЬ', 'КРЕМЕНЬ', 'ПОЛЫНЬ', 'АЛМАЗ', 'ИНЕЙ', 'КЕДР', 'ГРАНИТ', 'МАЯК', 'СОЛОД', 'ЗЕНИТ', 'ТОПАЗ'])}-${no}`,
  };
  const cx = r.range(120, 560);
  const aoi = { x: cx, y: clamp(borderY(cx) + depth, 210, H - 30), r: 35 };
  m.aoi = aoi;
  const gen = GEN[type];
  gen(m, r, career, aoi);
  // экстренная перенацелка как динамическое событие
  if (type !== 'emergency' && stage >= 2 && r.chance(0.3)) m.events.push({ kind: 'retask', at: r.range(600, 1400) });
  if (no >= 5 && !career.enemy.hunterSeen) m.events.push({ kind: 'ghost', at: r.range(500, 1100) });
  m.objectives.push({ id: 'rtb', text: 'Вернуться на базу', check: (G) => ({ done: G.ac.phase === 'landed' }), required: true, w: 10 });
  return m;
}

const AD_KINDS = ['ew_radar', 'ew_radar2', 'sam_lr', 'sam_mr', 'sam_sr', 'cp', 'sigint', 'gps_jammer', 'decoy_emitter', 'decoy_visual'];

const GEN = {
  elint(m, r, career, aoi) {
    const p = landPoint(r, aoi.x, aoi.y, aoi.r * 0.7, 25);
    const kind = r.pick(['ew_radar2', 'sam_lr', 'secret_complex', 'ew_radar']);
    const o = makeObject(kind, p.x, p.y, { missionTag: 'target', name: 'Неизвестный источник' });
    // «новый» тип: немного другие параметры
    o.emit.forEach((e) => { e.f *= 1.07; e.prf = Math.round(e.prf * 1.13); e.duty = Math.max(0.55, e.duty); });
    m.objects.push(o);
    m.truth.target = o;
    if (m.stage >= 1) m.objects.push(makeObject('decoy_emitter', p.x + r.range(-25, 25), p.y + r.range(-20, 20), { missionTag: 'decoy' }));
    m.brief = `Станции радиоперехвата фиксируют в ${career.world.placeName(p.x, p.y)} новый, ранее не встречавшийся источник радиоизлучения. Командованию нужно понять, что это.\n\nОпределите тип сигнала, назначение, местоположение (точность не хуже 1,5 км) и характер активности. Передайте данные и вернитесь.`;
    m.hint = 'Пассивная РТР засечёт сигнал. Для точного места нужна база пеленгования — пройдите поперёк линии пеленга. Анализатор определит назначение. Оптика или тепловизор подтвердят объект.';
    const tr = (G) => G.sensors.trackByObj(o);
    const c = (G) => G.intel.get(o);
    m.objectives.push(
      { id: 'detect', text: 'Обнаружить источник сигнала', check: (G) => ({ done: !!tr(G) }), w: 10, required: true },
      { id: 'type', text: 'Определить тип сигнала', check: (G) => ({ done: (tr(G)?.progress || 0) >= 0.5, p: (tr(G)?.progress || 0) / 0.5 }), w: 10, required: true },
      { id: 'purpose', text: 'Определить назначение', check: (G) => ({ done: (tr(G)?.progress || 0) >= 0.8, p: (tr(G)?.progress || 0) / 0.8 }), w: 15, required: true },
      { id: 'loc', text: 'Определить местоположение (≤ 1,5 км)', check: (G) => { const e = c(G)?.err ?? 99; return { done: e <= 1.5, detail: e < 90 ? `±${e.toFixed(1)} км` : '' }; }, w: 20, required: true },
      { id: 'act', text: 'Оценить активность (наблюдать ≥ 3 мин)', check: (G) => { const t = tr(G); const span = t ? (t.lastHeard - t.first) : 0; return { done: span >= 180 || (t?.onTransitions || 0) >= 3, p: span / 180 }; }, w: 10 },
      { id: 'tx', text: 'Передать данные командованию', check: (G) => ({ done: !!c(G)?.reported && (tr(G)?.progress || 0) >= 0.5 }), w: 15, required: true },
    );
  },

  ad(m, r, career, aoi) {
    aoi.r = 55;
    const extra = [];
    const n = 2 + Math.min(4, m.stage);
    for (let i = 0; i < n; i++) {
      const p = landPoint(r, aoi.x, aoi.y, aoi.r * 0.9);
      extra.push(makeObject(r.pick(['sam_mr', 'sam_sr', 'ew_radar2', 'sam_lr', 'gps_jammer']), p.x, p.y, { missionTag: 'ad', camo: r.chance(0.3) }));
    }
    const pc = landPoint(r, aoi.x, aoi.y, aoi.r * 0.6);
    const cp = makeObject('cp', pc.x, pc.y, { missionTag: 'ad' });
    extra.push(cp);
    const pn = landPoint(r, aoi.x, aoi.y, aoi.r * 0.7);
    const nw = makeObject('sam_lr', pn.x, pn.y, { missionTag: 'new', name: '«Купол-М2»' });
    nw.emit[1].f = 10.2; nw.emit[0].f = 3.4;
    extra.push(nw);
    if (m.stage >= 1) { const pd = landPoint(r, aoi.x, aoi.y, aoi.r * 0.8); extra.push(makeObject('decoy_visual', pd.x, pd.y, { missionTag: 'decoy' })); }
    if (r.chance(0.5)) { const ps = landPoint(r, aoi.x, aoi.y, aoi.r * 0.8); const s = makeObject('sam_mr', ps.x, ps.y, { missionTag: 'ad' }); s.silent = true; s.ambush = true; extra.push(s); }
    m.objects.push(...extra);
    m.truth.cp = cp; m.truth.nw = nw;
    m.brief = `Перед возможными действиями нашей авиации нужна полная картина ПВО в ${career.world.placeName(aoi.x, aoi.y)}. По агентурным данным, туда переброшен новый зенитный комплекс.\n\nНайдите РЛС, позиции ЗРК и командный пункт, определите новый комплекс. Не все позиции излучают — часть может молчать. Возможны макеты.`;
    m.hint = 'Излучающие объекты найдёт РТР. Молчащие — только РСА и оптика. Командный пункт выдаёт себя связью — слушайте перехват. Макеты холодные в тепловизоре.';
    const adObjs = (G) => G.objects.filter((o) => ['sam_lr', 'sam_mr', 'sam_sr', 'ew_radar', 'ew_radar2', 'cp', 'gps_jammer', 'sigint'].includes(o.kind) && dist(o.x, o.y, aoi.x, aoi.y) < aoi.r);
    m.objectives.push(
      { id: 'find', text: 'Вскрыть объекты ПВО района (≥ 70%)', check: (G) => { const all = adObjs(G); const f = all.filter((o) => { const c = G.intel.get(o); return c && c.conf >= 0.45 && c.best !== 'decoy'; }).length; return { done: all.length && f / all.length >= 0.7, p: f / Math.max(1, all.length) / 0.7, detail: `${f}/${all.length}` }; }, w: 30, required: true },
      { id: 'cp', text: 'Обнаружить командный пункт', check: (G) => { const c = G.intel.get(cp); return { done: !!c && c.best === 'cp' && c.conf >= 0.5 }; }, w: 15 },
      { id: 'new', text: 'Найти и опознать новый ЗРК', check: (G) => { const c = G.intel.get(nw); return { done: !!c && c.best === 'sam_lr' && c.confirmed }; }, w: 20, required: true },
      { id: 'tx', text: 'Передать разведкарту района', check: (G) => ({ done: G.intel.reports.length > 0 && !!G.intel.get(nw)?.reported }), w: 10 },
    );
  },

  change(m, r, career, aoi) {
    // берём район, где мы уже были
    const known = Object.entries(career.intelMap);
    const [id0, k0] = r.pick(known);
    aoi.x = k0.x; aoi.y = k0.y; aoi.r = 45;
    const prior = known.filter(([, v]) => dist(v.x, v.y, aoi.x, aoi.y) < aoi.r);
    const reason = r.pick(['offensive', 'ad', 'fake']);
    const add = [];
    const nNew = 3 + r.int(1, 3);
    const pool = reason === 'offensive' ? ['artillery', 'depot', 'convoy', 'artillery', 'cp'] : reason === 'ad' ? ['sam_mr', 'sam_lr', 'ew_radar2', 'sam_sr', 'gps_jammer'] : ['decoy_visual', 'decoy_emitter', 'decoy_visual', 'sam_mr'];
    for (let i = 0; i < nNew; i++) {
      const p = landPoint(r, aoi.x, aoi.y, aoi.r * 0.85);
      const o = makeObject(r.pick(pool), p.x, p.y, { missionTag: 'new' });
      if (o.kind === 'convoy') { o.path = [landPoint(r, aoi.x, aoi.y, aoi.r)]; o.moving = false; o.speed = 0.008; }
      add.push(o);
    }
    m.objects.push(...add);
    m.truth.reason = reason;
    m.truth.newObjs = add;
    m.truth.priorCount = prior.length;
    m.removeIds = [];
    // часть старых мобильных объектов противник увёл
    m.brief = `Район ${career.world.placeName(aoi.x, aoi.y)}. В прошлый раз вы зафиксировали здесь ${prior.length} ${plural(prior.length, 'объект', 'объекта', 'объектов')}. Агентура сообщает о переменах.\n\nПролетите район, найдите новые объекты и определите, что затевает противник: подготовку наступления, усиление ПВО или демонстрацию с макетами.`;
    m.hint = 'На тактической карте серым показаны объекты из прошлого вылета. Новое ищите РСА и оптикой. Макеты не греются — проверяйте тепловизором.';
    m.conclusions = [
      { id: 'offensive', label: 'Подготовка наступления (артиллерия, склады, колонны)' },
      { id: 'ad', label: 'Усиление противовоздушной обороны' },
      { id: 'fake', label: 'Демонстрация: макеты и ложные излучатели' },
    ];
    m.objectives.push(
      { id: 'new', text: 'Обнаружить новые объекты (≥ 60%)', check: (G) => { const f = add.filter((o) => { const c = G.intel.get(o); return c && c.conf > 0.35; }).length; return { done: f / add.length >= 0.6, p: f / add.length / 0.6, detail: `${f}/${add.length}` }; }, w: 30, required: true },
      { id: 'why', text: 'Определить причину изменений (в докладе)', check: (G) => ({ done: G.conclusion === reason, fail: G.conclusion && G.conclusion !== reason }), w: 25, required: true },
      { id: 'tx', text: 'Передать доклад', check: (G) => ({ done: G.intel.reports.length > 0 && !!G.conclusion }), w: 10 },
    );
  },

  base(m, r, career, aoi) {
    const ab = r.pick(AIRBASES.filter((a) => !a.naval));
    aoi.x = ab.x; aoi.y = ab.y; aoi.r = 25;
    m.truth.ab = ab;
    const shift = r.pick([35, 45, 55]);
    const tl = [];
    const t0 = 900;
    for (let i = 0; i < 4; i++) tl.push({ t: t0 + i * shift * 60 * 0.5, text: `взлёт дежурной пары (интервал ≈ ${shift} мин)`, via: ['eo', 'flir', 'sar', 'esm'], tag: 'shift' });
    tl.push({ t: t0 + 400, text: 'посадка военно-транспортного самолёта', via: ['eo', 'flir', 'sar'] });
    tl.push({ t: t0 + 700, text: 'колонна топливозаправщиков к стоянкам', via: ['eo', 'flir', 'sar'] });
    tl.push({ t: t0 + 1200, text: 'запуск двигателей на 6 самолётах — подготовка к вылету', via: ['flir'] });
    tl.push({ t: t0 + 1500, text: 'на стоянке появилась новая группа самолётов', via: ['eo', 'sar'], fx: (G, o) => { const n = makeObject('aircraft_group', ab.x - 2, ab.y + 1.2, { missionTag: 'new' }); G.objects.push(n); } });
    const host = makeObject('airbase', ab.x + 0.3, ab.y + 0.2, { missionTag: 'target', name: ab.name, timeline: tl });
    m.objects.push(host);
    const p = landPoint(r, ab.x, ab.y, 15, 5);
    m.objects.push(makeObject('sam_mr', p.x, p.y, { missionTag: 'new' }));
    m.truth.host = host;
    m.truth.shiftMin = shift;
    m.brief = `${ab.name[0].toUpperCase() + ab.name.slice(1)}. Командование подозревает, что противник готовит авиацию к массированным действиям.\n\nНужно не просто сфотографировать базу, а понаблюдать: движение техники, взлёты и посадки, радиосвязь, график смены дежурных пар, появление новых объектов.`;
    m.hint = 'Встаньте в зону ожидания на удалении 60–90 км (приказ пилоту: «Ветров, барражируй у базы»). Поставьте базу на постоянное наблюдение. Перехват связи даст график. Используйте ускорение времени.';
    const c = (G) => G.intel.get(host);
    m.objectives.push(
      { id: 'watch', text: 'Наблюдать за базой ≥ 12 мин', check: (G) => ({ done: (c(G)?.watchTime || 0) >= 720, p: (c(G)?.watchTime || 0) / 720, detail: `${Math.floor((c(G)?.watchTime || 0) / 60)} мин` }), w: 20, required: true },
      { id: 'events', text: 'Зафиксировать ≥ 4 событий активности', check: (G) => { const n = c(G)?.activity.length || 0; return { done: n >= 4, p: n / 4, detail: `${n}` }; }, w: 20, required: true },
      { id: 'shift', text: 'Установить график смены дежурных пар', check: (G) => { const a = c(G)?.activity || []; const n = a.filter((x) => x.text.includes('дежурной пары') || x.text.includes('график смены')).length; return { done: n >= 2 || a.some((x) => x.text.includes('график смены')) }; }, w: 15 },
      { id: 'newobj', text: 'Обнаружить новые объекты на базе', check: (G) => ({ done: G.objects.some((o) => o.missionTag === 'new' && G.intel.get(o)?.conf > 0.4) }), w: 15 },
      { id: 'tx', text: 'Передать результаты наблюдения', check: (G) => ({ done: !!c(G)?.reported && (c(G)?.activity.length || 0) >= 2 }), w: 10 },
    );
  },

  secret(m, r, career, aoi) {
    aoi.r = 45;
    const kinds = ['secret_complex', 'factory', 'factory', 'mine', 'decoy_emitter', 'decoy_visual'];
    const objs = kinds.map((k) => { const p = landPoint(r, aoi.x, aoi.y, aoi.r * 0.9); return makeObject(k, p.x, p.y, { missionTag: k === 'secret_complex' ? 'target' : 'candidate', camo: k === 'secret_complex' }); });
    const sec = objs[0];
    const g = makeObject('sam_sr', sec.x + 2, sec.y - 1.5, { missionTag: 'guard' });
    m.objects.push(...objs, g);
    m.truth.target = sec;
    m.brief = `Разведка получила обрывочные сведения о строительстве в ${career.world.placeName(aoi.x, aoi.y)} секретного объекта. Где именно — неизвестно. В районе много промышленных площадок, противник маскирует объект и ставит ложные признаки.\n\nНайдите настоящий объект среди ложных, определите его координаты (≤ 0,5 км) и передайте.`;
    m.hint = 'Секретный объект трудно отличить на фото. Ищите сочетание: шифрованная связь, тепло из-под земли, охрана с собственной РЛС. Ложные излучатели выдают слишком стабильные параметры.';
    const c = (G) => G.intel.get(sec);
    m.objectives.push(
      { id: 'cand', text: 'Обследовать площадки-кандидаты (≥ 4)', check: (G) => { const n = objs.filter((o) => G.intel.get(o)).length; return { done: n >= 4, p: n / 4, detail: `${n}/${objs.length}` }; }, w: 15 },
      { id: 'ident', text: 'Опознать секретный объект', check: (G) => ({ done: !!c(G) && c(G).best === 'secret_complex' && c(G).conf >= 0.6 }), w: 30, required: true },
      { id: 'loc', text: 'Координаты объекта ≤ 0,5 км', check: (G) => ({ done: (c(G)?.err ?? 99) <= 0.5 }), w: 15, required: true },
      { id: 'tx', text: 'Передать данные по объекту', check: (G) => ({ done: !!c(G)?.reported && c(G).best === 'secret_complex' }), w: 15, required: true },
    );
  },

  fleet(m, r, career, aoi) {
    const p0 = seaPoint(r, 55, 330, 45);
    aoi.x = p0.x; aoi.y = p0.y; aoi.r = 40;
    const kinds = ['ship_cruiser', 'ship_destroyer', 'ship_destroyer', 'ship_frigate', 'ship_supply', 'ship_landing'];
    const crs = r.range(10, 60);
    const ships = kinds.map((k, i) => {
      const off = fromBearing(p0.x, p0.y, (i * 60 + 20) % 360, i ? r.range(2, 6) : 0);
      const o = makeObject(k, off.x, off.y, { missionTag: 'target' });
      const end = fromBearing(off.x, off.y, crs, 70);
      o.path = [end]; o.speed = 0.0072; o.ship = true;
      return o;
    });
    m.objects.push(...ships);
    m.truth.ships = ships; m.truth.course = crs;
    m.brief = `Корабельная группа противника вышла из ВМБ Мерос и движется в открытом море. Состав неизвестен.\n\nОтследите группу, определите состав (не менее 4 кораблей), курс и скорость. Учтите: у крейсера мощная ПВО — держите дистанцию.`;
    m.hint = 'Корабельные РЛС слышны издалека. РСА уверенно видит корабли в любую погоду. Оптикой — опознание по силуэту. Ближе 90 км к крейсеру — опасно.';
    m.objectives.push(
      { id: 'find', text: 'Обнаружить корабельную группу', check: (G) => ({ done: ships.some((s) => G.intel.get(s)) }), w: 15, required: true },
      { id: 'comp', text: 'Определить состав (≥ 4 корабля)', check: (G) => { const n = ships.filter((s) => { const c = G.intel.get(s); return c && c.best === s.kind && c.conf >= 0.55; }).length; return { done: n >= 4, p: n / 4, detail: `${n}/6` }; }, w: 30, required: true },
      { id: 'track', text: 'Сопровождать группу ≥ 5 мин', check: (G) => { const t = ships.map((s) => G.intel.get(s)).filter(Boolean); const span = t.length ? Math.max(...t.map((c) => c.last - c.first)) : 0; return { done: span >= 300, p: span / 300 }; }, w: 15 },
      { id: 'tx', text: 'Передать состав и курс группы', check: (G) => ({ done: ships.some((s) => G.intel.get(s)?.reported) }), w: 15, required: true },
    );
  },

  sar(m, r, career, aoi) {
    aoi.r = 30;
    const p = landPoint(r, aoi.x, aoi.y, 20, 20);
    const wreck = makeObject('wreck', p.x, p.y, { missionTag: 'target' });
    const sp = landPoint(r, p.x, p.y, 8, 15);
    const surv = makeObject('survivors', sp.x, sp.y, { missionTag: 'target' });
    surv.path = [landPoint(r, p.x, p.y, 14, 15)]; surv.speed = 0.0007;
    const near = r.pick(AIRBASES.filter((a) => !a.naval));
    const party = makeObject('search_party', near.x, near.y, { missionTag: 'threat' });
    party.path = [{ x: sp.x + 1, y: sp.y + 1 }]; party.speed = clamp(dist(near.x, near.y, sp.x, sp.y) / 2400, 0.012, 0.05); party.moving = false;
    party.onArrive = (o) => { o.arrived = true; };
    m.objects.push(wreck, surv, party);
    m.truth = { wreck, surv, party };
    const lkp = { x: p.x + r.range(-12, 12), y: p.y + r.range(-12, 12) };
    m.lkp = lkp;
    m.brief = `Связь с самолётом-разведчиком «Сапсан-3» потеряна над ${career.world.placeName(lkp.x, lkp.y)}. Последняя отметка «Ока» — с ошибкой до 15 км. Аварийный маяк срабатывает с перебоями. Противник наверняка тоже ищет экипаж.\n\nНайдите место падения и экипаж, передайте точные координаты для спасательной группы раньше, чем туда доберётся противник.`;
    m.hint = 'Маяк и редкие выходы экипажа в эфир ловит радиоперехват — пеленгуйте. Тепловизор видит людей и костёр ночью. Следите за поисковой группой противника.';
    m.timeLimit = 2400;
    const cS = (G) => G.intel.get(surv);
    m.objectives.push(
      { id: 'wreck', text: 'Найти место падения (≤ 2 км)', check: (G) => ({ done: (G.intel.get(wreck)?.err ?? 99) <= 2 }), w: 20, required: true },
      { id: 'crew', text: 'Найти экипаж (≤ 1 км)', check: (G) => { const c = cS(G); return { done: !!c && dist(c.x, c.y, surv.x, surv.y) <= 1.0 && c.err <= 1.5 }; }, w: 25, required: true },
      { id: 'tx', text: 'Передать координаты спасателям до прибытия противника', check: (G) => ({ done: !!cS(G)?.reported && dist(cS(G).x, cS(G).y, surv.x, surv.y) < 2.5 && !party.arrived, fail: party.arrived && !cS(G)?.reported }), w: 25, required: true },
    );
  },

  airspace(m, r, career, aoi) {
    aoi.r = 120;
    m.station = { x: aoi.x, y: Math.max(borderY(aoi.x) + 30, aoi.y - 60) };
    m.brief = `Командованию нужен непрерывный контроль воздушного пространства над ${career.world.placeName(aoi.x, aoi.y)}: кто, когда и откуда летает. Задача длительная — около двух часов в зоне.\n\nЗаймите зону барражирования, фиксируйте все воздушные цели, определяйте их типы, докладывайте каждый час.`;
    m.hint = 'Прикажите пилоту барражировать в зоне («Ветров, барражируй здесь»). Включите ускорение времени — оно само сбросится при важных событиях. «Око» помогает с картиной.';
    m.airTraffic = true;
    m.objectives.push(
      { id: 'station', text: 'Находиться в зоне ≥ 2 ч (ускорение разрешено)', check: (G) => ({ done: (G.stationTime || 0) >= 7200, p: (G.stationTime || 0) / 7200, detail: `${Math.floor((G.stationTime || 0) / 60)} мин` }), w: 25, required: true },
      { id: 'log', text: 'Зафиксировать ≥ 10 воздушных целей', check: (G) => ({ done: (G.airLog?.size || 0) >= 10, p: (G.airLog?.size || 0) / 10, detail: `${G.airLog?.size || 0}` }), w: 25, required: true },
      { id: 'rep', text: 'Докладывать каждый час (≥ 2 доклада)', check: (G) => ({ done: G.intel.reports.length >= 2 || (G.airReports || 0) >= 2, p: Math.max(G.intel.reports.length, G.airReports || 0) / 2 }), w: 15 },
    );
  },

  preop(m, r, career, aoi) {
    aoi.r = 70;
    const kinds = ['sam_lr', 'sam_mr', 'sam_mr', 'sam_sr', 'ew_radar2', 'cp', 'depot', 'artillery', 'artillery', 'convoy', 'gps_jammer', 'sigint', 'decoy_visual', 'decoy_emitter'];
    const objs = kinds.map((k) => { const p = landPoint(r, aoi.x, aoi.y, aoi.r * 0.9); const o = makeObject(k, p.x, p.y, { missionTag: 'op', camo: r.chance(0.25) }); if (k === 'sam_mr' && r.chance(0.4)) { o.silent = true; o.ambush = true; } return o; });
    m.objects.push(...objs);
    m.truth.objs = objs;
    const opName = pickOne(['«Рассвет»', '«Гроза»', '«Перевал»', '«Северный ветер»']);
    m.truth.opName = opName;
    m.timeLimit = 5400;
    m.brief = `Через полтора часа начинается операция ${opName}. Наши войска пойдут через ${career.world.placeName(aoi.x, aoi.y)}. От полноты вашей разведки зависит, сколько людей вернётся.\n\nСоберите максимально полную картину: ПВО, артиллерия, склады, командные пункты, колонны. Отметьте ложные цели. Передайте всё до начала операции.`;
    m.hint = 'Чем больше настоящих объектов вскрыто и чем точнее координаты — тем меньше потерь. Ложные цели, переданные как настоящие, отвлекут силы. Время ограничено.';
    const real = objs.filter((o) => !KINDS[o.kind].decoy);
    m.objectives.push(
      { id: 'cover', text: 'Вскрыть объекты района (чем больше — тем лучше)', check: (G) => { const n = real.filter((o) => { const c = G.intel.get(o); return c && c.conf >= 0.45 && c.best !== 'decoy'; }).length; return { done: n / real.length >= 0.6, p: n / real.length / 0.6, detail: `${n}/${real.length}` }; }, w: 35, required: true },
      { id: 'decoys', text: 'Выявить ложные цели', check: (G) => { const ds = objs.filter((o) => KINDS[o.kind].decoy); const n = ds.filter((o) => { const c = G.intel.get(o); return c && (c.best === 'decoy' || c.mark === 'decoy'); }).length; return { done: n === ds.length, p: n / ds.length, detail: `${n}/${ds.length}` }; }, w: 15 },
      { id: 'tx', text: 'Передать данные до начала операции', check: (G) => ({ done: G.intel.reports.length > 0 && G.t < 5400, fail: G.t >= 5400 && !G.intel.reports.length }), w: 20, required: true },
    );
  },

  emergency(m, r, career, aoi) {
    GEN_EMERG(m, r, career, aoi, false);
  },
};

// Экстренная разведка — может быть целым заданием или вставкой в полёте
export function GEN_EMERG(m, r, career, aoi, inflight) {
  aoi.r = 25;
  const p = landPoint(r, aoi.x, aoi.y, 15, 20);
  const objs = [
    makeObject('convoy', p.x, p.y, { missionTag: 'emerg' }),
    makeObject('artillery', p.x + r.range(-6, 6), p.y + r.range(-6, 6), { missionTag: 'emerg' }),
    makeObject('sam_mr', p.x + r.range(-9, 9), p.y + r.range(-9, 9), { missionTag: 'emerg' }),
  ];
  objs[0].path = [landPoint(r, p.x, p.y, 20, 10)]; objs[0].speed = 0.01; objs[0].moving = false;
  const id = inflight ? 'em_' : '';
  m.objects.push(...objs);
  m.emergency = { x: p.x, y: p.y, objs };
  const text = `В ${career.world.placeName(p.x, p.y)} обнаружена необычная активность. Срочно выясните, что происходит, и доложите.`;
  if (!inflight) {
    m.brief = `Экстренный вылет. ${text}\n\nПодробностей нет. Действуйте быстро: данные нужны в течение 40 минут.`;
    m.hint = 'Идите прямо в район. Колонны видны РСА в режиме селекции движущихся целей. Подтвердите тип техники оптикой или тепловизором.';
    m.timeLimit = 2400;
  }
  const n = (G) => objs.filter((o) => G.intel.get(o)?.conf >= 0.5).length;
  const obj = [
    { id: id + 'e_find', text: 'Экстренно: выяснить характер активности', check: (G) => ({ done: n(G) >= 2, p: n(G) / 2, detail: `${n(G)}/3` }), w: 20, required: !inflight, emerg: true },
    { id: id + 'e_tx', text: 'Экстренно: доложить в течение 40 мин', check: (G) => { const ok = objs.some((o) => G.intel.get(o)?.reported); const lim = (m.emergency.t0 || 0) + 2400; return { done: ok && n(G) >= 2, fail: !ok && G.t > lim }; }, w: 15, required: !inflight, emerg: true },
  ];
  m.objectives.push(...obj);
  return { text, objs, obj };
}

// ---------------- оценка ----------------
export function scoreMission(G) {
  const m = G.mission;
  const lines = [];
  let got = 0, tot = 0, reqFail = false;
  for (const o of m.objectives) {
    const r = o.check(G);
    const done = !!r.done;
    o.result = done ? 'done' : r.fail ? 'fail' : 'no';
    tot += o.w;
    if (done) got += o.w;
    else if (o.required) reqFail = true;
    lines.push({ text: o.text, done, fail: r.fail, w: o.w });
  }
  // точность разведданных
  let accSum = 0, accN = 0, falseReal = 0, decoyRight = 0;
  for (const c of G.intel.contacts) {
    const o = c.obj;
    const e = dist(c.x, c.y, o.x, o.y);
    accSum += clamp(1 - e / 5, 0, 1); accN++;
    const isDecoy = KINDS[o.kind].decoy;
    const saidDecoy = c.best === 'decoy' || c.mark === 'decoy';
    if (isDecoy && !saidDecoy && c.reported) falseReal++;
    if (isDecoy && saidDecoy) decoyRight++;
  }
  const acc = accN ? accSum / accN : 0;
  let score = (got / Math.max(1, tot)) * 70 + acc * 15;
  score -= falseReal * 4;
  score += decoyRight * 2;
  const stealth = 1 - G.enemy.mem.peakTier / 3;
  score += stealth * 10;
  score -= G.sys.damageLevel * 20;
  const lostAllies = G.allies.flights.filter((f) => f.lost);
  score -= lostAllies.length * 8;
  if (G.ac.phase === 'lost') score = Math.min(score, 15);
  score = clamp(Math.round(score), 0, 100);
  const success = !reqFail && G.ac.phase === 'landed';
  const grade = G.ac.phase === 'lost' ? 'САМОЛЁТ ПОТЕРЯН' : success ? (score >= 85 ? 'ОТЛИЧНО' : score >= 65 ? 'ХОРОШО' : 'УДОВЛЕТВОРИТЕЛЬНО') : 'ЗАДАЧА НЕ ВЫПОЛНЕНА';
  return { score, grade, success, lines, acc, falseReal, decoyRight, stealth, lostAllies, reqFail };
}

export function operationOutcome(G, res) {
  const m = G.mission;
  if (m.type !== 'preop') return null;
  const real = m.truth.objs.filter((o) => !KINDS[o.kind].decoy);
  const found = real.filter((o) => { const c = G.intel.get(o); return c && c.reported && c.conf >= 0.45 && c.best !== 'decoy'; }).length;
  const f = found / real.length;
  const falses = m.truth.objs.filter((o) => KINDS[o.kind].decoy && G.intel.get(o)?.reported && G.intel.get(o).best !== 'decoy').length;
  if (f > 0.8) return `Операция ${m.truth.opName} прошла успешно. Благодаря вашим данным наши части обошли позиции ПВО, артиллерия противника подавлена в первые минуты. Потери минимальны.${falses ? ` Правда, ${falses} ложн. цели отвлекли часть ударов.` : ''}`;
  if (f > 0.5) return `Операция ${m.truth.opName} выполнена, но дорогой ценой: часть невскрытых позиций открыла огонь в упор. Командование отмечает пробелы в разведке.`;
  return `Операция ${m.truth.opName} натолкнулась на неразведанную оборону и была остановлена. Без полной картины наступление захлебнулось.`;
}

export { fmtClock, rnd };
