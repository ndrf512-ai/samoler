// Карьера экипажа: звания, этапы, улучшения самолёта, доверие союзников,
// память противника и постоянный порядок боя, развивающийся между вылетами.
import { Store } from '../core/events.js';
import { clamp, makeRng, dist, pickOne } from '../core/util.js';
import { borderY, isSea, height, W } from '../world/world.js';
import { newMemory, initialOOB } from './enemy.js';
import { CREW_DEFS } from './allies.js';
import { stageFor, STAGES } from './missions.js';
import { KINDS } from './catalog.js';

export const RANKS = ['капитан', 'майор', 'подполковник', 'полковник', 'генерал-майор'];

export const UPGRADES = [
  { id: 'esm', name: 'Высокочувствительная РТР', desc: '+30% дальность приёма, точнее пеленг', cost: 3 },
  { id: 'aia', name: 'Нейросетевой анализ сигналов', desc: 'Классификация излучателей на 30% быстрее', cost: 3 },
  { id: 'lpi', name: 'РСА с малой вероятностью перехвата', desc: 'Излучение РСА слышно вдвое хуже', cost: 4 },
  { id: 'satlpi', name: 'Скрытный спутниковый канал', desc: 'Короткие пакеты, низкая заметность передачи', cost: 3 },
  { id: 'cooling', name: 'Усиленное охлаждение', desc: '+30% мощности системы охлаждения', cost: 2 },
  { id: 'coating', name: 'Радиопоглощающее покрытие II', desc: 'ЭПР ниже на 30%', cost: 5 },
  { id: 'irs', name: 'Экранирование сопел', desc: 'Тепловая заметность ниже', cost: 4 },
  { id: 'fuel', name: 'Конформные баки', desc: '+15% топлива', cost: 2 },
];

export function newCareer(role, crewName = 'Сирин') {
  const seed = (Date.now() % 100000) + 17;
  const crews = {};
  for (const k of Object.keys(CREW_DEFS)) crews[k] = { trust: 0.5, missions: 0, lost: false, replaced: 0, kills: 0, orders: 0 };
  return {
    v: 1, seed, playerRole: role, crewName, rank: 0, missionsDone: 0, points: 0, upPoints: 0, airframes: 1,
    up: {}, crews, enemy: newMemory(), oob: initialOOB(seed), intelMap: {}, history: [], created: Date.now(),
  };
}

export function loadCareer() {
  const s = Store.load();
  if (!s || s.v !== 1) return null;
  if (s.playerRole === 'operator') s.playerRole = 'recon'; // тандемная кабина 1.1 → экипаж из трёх
  return s;
}

export function saveCareer(c) {
  const { world, ...rest } = c;
  Store.save(rest);
}

export function crewTrustText(t) {
  return t > 0.8 ? 'полное доверие' : t > 0.62 ? 'доверяют' : t > 0.42 ? 'работают ровно' : t > 0.25 ? 'настороженно' : 'не доверяют';
}

// Применение итогов вылета
export function applyResult(c, G, res) {
  const m = G.mission;
  const out = { notes: [], unlocked: [], rankUp: false, stageUp: false, crewNotes: [] };
  const prevStage = stageFor(c.missionsDone);
  if (G.ac.phase !== 'lost') c.missionsDone++;
  const pts = res.success ? Math.round(res.score / 25) + 1 : res.score > 40 ? 1 : 0;
  c.points += pts;
  c.upPoints += pts;
  if (G.ac.phase === 'lost') {
    c.airframes++;
    c.points = Math.max(0, c.points - 6);
    c.upPoints = Math.max(0, c.upPoints - 3);
    out.notes.push('Потерян уникальный самолёт. Программа отброшена на месяцы. Новый борт собран из резервного задела, но часть улучшений утрачена.');
    const ups = Object.keys(c.up);
    if (ups.length) { delete c.up[pickOne(ups)]; }
    if (G.lossInfo?.over === 'enemy') {
      c.enemy.wreck = true;
      c.enemy.sigKnown = clamp(c.enemy.sigKnown + 0.25, 0, 1);
      out.notes.push('Обломки упали на территории противника. Он изучит технологии — наши сигнатуры для него больше не секрет.');
    }
  }
  const newRank = clamp(Math.floor(c.points / 12), 0, RANKS.length - 1);
  if (newRank > c.rank) { c.rank = newRank; out.rankUp = true; }
  const st = stageFor(c.missionsDone);
  if (st > prevStage) { out.stageUp = true; out.notes.push(`Новый этап карьеры: «${STAGES[st].name}». Задания станут сложнее, появятся новые экипажи сопровождения.`); }

  // экипажи
  for (const f of G.allies.flights) {
    const cr = c.crews[f.key];
    if (!cr) continue;
    cr.missions++;
    if (f.lost) {
      out.crewNotes.push(`${f.call} (${f.def.name}) не вернулся. На его место назначен новый экипаж.`);
      cr.lost = false; cr.replaced++; cr.trust = 0.4; cr.missions = 0;
    } else {
      const dT = (res.success ? 0.05 : -0.02) + (G.ac.phase === 'lost' ? -0.1 : 0) + clamp((cr.orders || 0) * 0.004, 0, 0.03);
      cr.trust = clamp(cr.trust + dT, 0, 1);
    }
    cr.orders = 0;
  }

  // противник учится
  const entry = m.corridorIdx;
  const ex = G.egressX ?? G.ac.x;
  const egress = ex < 245 ? 0 : ex < 420 ? 1 : 2;
  G.enemy.learn(G.ac, { entrySector: entry, egressSector: egress, window: m.window, success: res.success });
  evolveOOB(c, G);

  // разведкарта (для поиска изменений)
  Object.assign(c.intelMap, G.intel.snapshot());

  c.history.push({ no: m.no, code: m.code, type: m.type, success: res.success, score: res.score, grade: res.grade, tier: G.enemy.mem.peakTier, date: Date.now() });
  if (c.history.length > 60) c.history.shift();
  c.enemy.peakTier = 0;
  c.enemy.sarSeen = 0; c.enemy.satSeen = 0;
  out.pts = pts;
  return out;
}

// Противник перестраивает оборону с учётом того, что узнал
export function evolveOOB(c, G) {
  const r = makeRng(c.seed + c.missionsDone * 101);
  const mem = c.enemy;
  const oob = c.oob;
  // самые «горячие» клетки — там нас видели
  const hot = Object.entries(mem.heat).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k.split(',').map(Number)).map(([gx, gy]) => ({ x: gx * 40 + 20, y: gy * 40 + 20 }));
  const place = (cx, cy, rad) => {
    for (let i = 0; i < 40; i++) {
      const x = cx + r.range(-rad, rad), y = cy + r.range(-rad, rad);
      if (x > 30 && x < W - 20 && y > borderY(x) + 15 && !isSea(x, y) && height(x, y) < 2400) return { x, y };
    }
    return null;
  };
  const add = (kind, p) => { if (p) oob.push({ id: `p${oob.length + 1}_${c.missionsDone}`, kind, x: p.x, y: p.y, created: c.missionsDone }); };
  // мобильные ЗРК переезжают туда, где летал разведчик
  for (const o of oob) {
    if (!KINDS[o.kind]?.mobile || !hot.length) continue;
    if (r.chance(0.15 + mem.escalation * 0.02)) {
      const h = r.pick(hot);
      const p = place(h.x, h.y, 35);
      if (p) { o.x = p.x; o.y = p.y; o.moved = c.missionsDone; }
    }
  }
  // новые объекты по мере эскалации
  const esc = mem.escalation;
  if (c.missionsDone >= 4 && r.chance(0.5)) add('decoy_emitter', place(r.range(100, 600), r.range(220, 420), 40));
  if (c.missionsDone >= 6 && hot.length) add('sam_mr', place(hot[0].x, hot[0].y, 30));
  if (c.missionsDone >= 7 && !oob.some((o) => o.kind === 'gps_jammer')) add('gps_jammer', place(330, 260, 60));
  if (c.missionsDone >= 9 && r.chance(0.6)) add('sigint', place(r.range(150, 550), r.range(220, 300), 30));
  if (c.missionsDone >= 10 && r.chance(0.5)) add('sam_lr', place(hot[0]?.x ?? 330, hot[0]?.y ?? 280, 40));
  if (esc > 8 && r.chance(0.4)) add('decoy_visual', place(r.range(100, 600), r.range(220, 420), 40));
  // реальные объекты ПВО из задания остаются в мире
  for (const o of G.objects) {
    if (o.persistent || o.dead) continue;
    if (['sam_lr', 'sam_mr', 'ew_radar2', 'cp', 'gps_jammer', 'sigint'].includes(o.kind) && (o.missionTag === 'ad' || o.missionTag === 'new')) {
      oob.push({ id: `m${c.missionsDone}_${o.id}`, kind: o.kind, x: o.x, y: o.y, created: c.missionsDone });
    }
  }
  if (oob.length > 120) oob.splice(0, oob.length - 120);
}

export { dist };
