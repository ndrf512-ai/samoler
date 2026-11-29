// Перевод разобранной фразы в задачу для союзного экипажа и ответ в его стиле.
import { bearing, dist, fromBearing, sectorName, pickOne, clamp } from '../core/util.js';

function groupFromRef(G, ref) {
  const A = G.allies;
  if (ref?.group != null) {
    for (const [gid, g] of A.groups) if (g.label === `группа ${ref.group}`) return gid;
  }
  if (ref?.pronoun && A.lastGroup) return A.lastGroup;
  return null;
}

function nearestThreatGroup(G) {
  const ac = G.ac;
  let best = null, bd = 1e9;
  for (const p of G.allies.picture.values()) {
    if (p.a.type !== 'fighter' && p.a.type !== 'hunter') continue;
    const d = dist(ac.x, ac.y, p.x, p.y);
    if (d < bd) { bd = d; best = p.a.group || p.a.id; }
  }
  return best;
}

const PRIO = ['affirm', 'negate', 'intercept', 'keep_away', 'watch', 'keep_dist', 'escort', 'farther', 'investigate', 'corridor', 'jam_stop', 'jam', 'refuel', 'decoy', 'baseline', 'hold', 'rtb', 'cover', 'radar_off', 'radar_on', 'query_status', 'query'];

export function dispatchAllies(G, p) {
  const A = G.allies;
  let targets;
  if (p.to[0] === 'all') targets = A.alive();
  else targets = p.to.map((k) => A.get(k)).filter((f) => f && !f.lost);
  if (!targets.length) {
    G.comms.system(`Нет связи с ${p.to.join(', ')}.`);
    return;
  }
  // пара: если адресованы оба — приказ ведущему, ведомый следует
  if (targets.length === 2 && targets[1].wing === targets[0]) targets = [targets[0]];
  const intents = p.intents.map((i) => i.intent);
  const has = (x) => intents.includes(x);
  const get = (x) => p.intents.find((i) => i.intent === x);
  const roe = has('roe_hold') ? 'hold' : has('roe_free') ? 'free' : null;
  let gid = groupFromRef(G, p.ref) || (p.intents.some((i) => i.ref?.pronoun) ? A.lastGroup : null);
  const main = PRIO.find((x) => has(x)) || (roe ? 'roe_only' : null);
  const sector = p.sector || p.intents.find((i) => i.sector)?.sector || null;
  const dkm = p.dist || p.intents.find((i) => i.dist)?.dist || null;

  for (const f of targets) {
    const st = f.style;
    const lbl = gid ? A.groups.get(gid)?.label : null;
    let reply = null;
    const say = (t) => { reply = t; };
    const isF = f.role === 'fighter';
    switch (main) {
      case 'affirm': case 'negate':
        if (!A.answer(f, main === 'affirm')) say(main === 'affirm' ? A.styleAck(f) : 'Понял.');
        break;
      case 'intercept': {
        if (!isF) { say(`${f.call}: я не истребитель, перехват не мой профиль.`); break; }
        const g = gid || nearestThreatGroup(G);
        if (!g) { say(st === 'veteran' ? 'Кого перехватывать? Целей рядом не вижу.' : 'Целей для перехвата нет. Уточните.'); break; }
        A.order(f, { type: 'intercept', group: g }, { roe: 'free' });
        A.lastGroup = g;
        say(st === 'aggressive' ? `Наконец-то! Иду на ${A.gcase(g, 'v')}!` : st === 'literal' ? `Принято. Перехват: ${A.groups.get(g)?.label}. Огонь разрешён.` : `Понял, работаю по ${A.gcase(g, 'd')}. Ты не высовывайся.`);
        break;
      }
      case 'keep_away': {
        if (!isF) { say('Я не смогу их остановить — это к истребителям.'); break; }
        const g = gid || nearestThreatGroup(G) || A.lastGroup;
        const min = dkm || (st === 'aggressive' ? 35 : 45);
        A.order(f, { type: 'screen', group: g, brg: sector?.brg, dist: st === 'aggressive' ? 22 : 28, keepAway: true, min }, { roe: roe || (f.roe === 'free' ? 'defensive' : f.roe) });
        if (g) A.lastGroup = g;
        const gl = g ? A.gcase(g, 'v') : 'цели';
        const glr = g ? A.gcase(g, 't') : 'целями';
        const r = f.roe === 'hold' ? ' Огонь не открываем.' : '';
        if (st === 'veteran') say(`Понял тебя. ${roe === 'hold' ? 'В бой не вступаем, ' : ''}держим ${gl} не ближе ${min} км от тебя. Полезут — отожмём.`);
        else if (st === 'literal') say(`Принято.${r} Дистанция между ${glr} и Сирином — не менее ${min} километров. Выполняю.`);
        else if (st === 'aggressive') say(roe === 'hold' ? 'Понял... без стрельбы. Но если сунутся — встречу носом.' : `Есть! Никто к тебе не подойдёт.`);
        else say(A.styleAck(f));
        break;
      }
      case 'watch': case 'keep_dist': {
        const g = gid || A.lastGroup || nearestThreatGroup(G);
        if (main === 'keep_dist' && !has('watch') && (get('keep_dist').fromUs || !g)) {
          A.order(f, { type: 'escort', dist: dkm || 30 }, { roe });
          say(st === 'literal' ? `Принято. Дистанция от Сирина ${dkm || 30} км.` : `Понял, держусь в ${dkm || 30} км.`);
          break;
        }
        if (!g) { say(st === 'literal' ? 'За кем следить? Целей не наблюдаю.' : 'За кем смотреть? Пока никого не вижу.'); break; }
        const dd = dkm || (st === 'aggressive' ? 28 : st === 'literal' ? 45 : 40);
        A.order(f, { type: 'watch', group: g, dist: dd }, { roe: roe || (isF ? 'defensive' : null) });
        A.lastGroup = g;
        const glt = A.groups.has(g) ? A.gcase(g, 't') : 'ними';
        if (st === 'veteran') say(`Понял, держим ${dd} км и смотрим за ${glt}. Сменят курс — доложу.`);
        else if (st === 'literal') say('Принято.');
        else if (st === 'aggressive') say(`Слежу. Близко не подойду... постараюсь.`);
        else say(`${A.styleAck(f)} Слежу за ${glt}.`);
        break;
      }
      case 'escort': {
        A.order(f, { type: 'escort', dist: dkm || (st === 'literal' ? 10 : 8) }, { roe });
        say(st === 'literal' ? `Принято. Сопровождаю на ${dkm || 10} км.` : st === 'aggressive' ? 'Иду к тебе, буду рядом!' : 'Подтягиваюсь. Буду рядом.');
        break;
      }
      case 'farther': {
        A.order(f, { type: f.dir.type === 'escort' ? 'escort' : 'cover', dist: dkm || 30 }, { roe });
        say(st === 'literal' ? 'Принято, увеличиваю дистанцию.' : 'Понял, отхожу. Не буду тебя светить.');
        break;
      }
      case 'investigate': {
        let b = sector?.brg;
        if (b == null && gid) { const gc = A.groupContacts(gid)[0]; if (gc) b = bearing(G.ac.x, G.ac.y, gc.x, gc.y); }
        if (b == null) {
          if (st === 'literal') { say('Уточните сектор осмотра.'); break; }
          b = G.ac.hdg;
        }
        const pt = fromBearing(G.ac.x, G.ac.y, b, dkm || 70);
        if (f.role === 'awacs') { say(A.sectorReport(f, b)); break; }
        A.order(f, { type: 'investigate', x: pt.x, y: pt.y }, { roe, only: true });
        say(st === 'literal' ? `Принято. Иду на осмотр, ${sectorName(b)} сектор, ${dkm || 70} км.` : st === 'aggressive' ? 'Уже лечу смотреть!' : `Понял, гляну ${sectorName(b)} сектор.`);
        break;
      }
      case 'corridor': G.allies.requestEscortHome('нужен коридор'); say(null); break;
      case 'jam_stop': if (f.role === 'ew') { A.stopJam(f); say('Помехи сняты. Молчу.'); } else say('Я не ставлю помех.'); break;
      case 'jam': {
        if (f.role !== 'ew') { say(`${f.call}: глушить нечем, я не РЭБ.`); break; }
        const b = sector?.brg ?? bearing(f.x, f.y, G.ac.x, G.ac.y);
        A.startJam(f, b);
        break;
      }
      case 'refuel': {
        if (f.role !== 'tanker') { say('Это к «Колодцу».'); break; }
        f.dir = { type: 'rendezvous' };
        say('Колодец понял. Выдвигаемся к границе навстречу, ждём на 28 тысячах.');
        break;
      }
      case 'decoy': {
        if (f.role !== 'stealth') { say('Отвлекать — это к «Тени».'); break; }
        const b = sector?.brg ?? (G.ac.hdg + 90);
        const pt = fromBearing(G.ac.x, G.ac.y, b, 90);
        f.dir = { type: 'decoy', x: pt.x, y: pt.y };
        say('Понял. Пошумлю у них в стороне, пусть смотрят на меня. Долго не смогу.');
        break;
      }
      case 'baseline': {
        if (f.role !== 'stealth') { say('Совместную пеленгацию может дать только «Тень-2».'); break; }
        f.dir = { type: 'baseline', dist: 70, side: sector && sector.rel ? (sector.brg - G.ac.hdg > 0 ? 1 : -1) : 1 };
        G.copilot.coopDF = true;
        say('Встаю на траверз в семидесяти. Даю свои пеленги — засечки будут мгновенные.');
        break;
      }
      case 'hold': {
        if (f.role === 'awacs' || f.role === 'tanker' || f.role === 'ew') { f.dir = { type: 'station', x: f.x, y: f.y, r: 25 }; }
        else A.order(f, { type: 'hold', x: f.x, y: f.y, r: 15 }, { roe });
        say(st === 'literal' ? 'Принято, занимаю зону ожидания.' : 'Жду здесь.');
        break;
      }
      case 'rtb': {
        A.order(f, { type: 'rtb' }, { only: true });
        say(st === 'aggressive' ? 'Уже? Ладно... ухожу.' : 'Понял, возвращаюсь.');
        break;
      }
      case 'cover': A.order(f, { type: 'cover' }, { roe }); say(A.styleAck(f) + ' Прикрываю коридор.'); break;
      case 'radar_off': f.radarOn = false; for (const w of A.flights) if (w.wing === f) w.radarOn = false; say(f.role === 'awacs' ? 'Без радара я слеп, Сирин. Выключаю — но картины не будет.' : 'РЛС выключил, работаю молча.'); break;
      case 'radar_on': f.radarOn = true; for (const w of A.flights) if (w.wing === f) w.radarOn = true; say('РЛС включена.'); break;
      case 'query_status': say(A.statusReport(f)); break;
      case 'query': say(A.sectorReport(f, sector?.brg)); break;
      case 'roe_only':
        f.roe = roe; for (const w of A.flights) if (w.wing === f) w.roe = roe;
        say(roe === 'hold' ? (st === 'aggressive' ? 'Понял. Не стреляю... пока.' : st === 'literal' ? 'Принято. Огонь не открывать.' : 'Понял, без стрельбы.') : (st === 'aggressive' ? 'Вот это разговор!' : 'Понял, огонь разрешён.'));
        break;
      default:
        // ветеран пытается угадать смысл
        if (st === 'veteran' && A.lastGroup && p.intents.some((i) => i.ref?.pronoun)) {
          A.order(f, { type: 'watch', group: A.lastGroup, dist: 40 });
          say('Понял так: смотреть за ними на сорока. Если не так — поправь.');
        } else say(A.styleConfused(f));
    }
    if (roe && main !== 'roe_only' && !['affirm', 'negate'].includes(main)) { f.roe = roe; for (const w of A.flights) if (w.wing === f) w.roe = roe; }
    if (reply) A.radio(f, reply);
    if (f.crew) f.crew.orders = (f.crew.orders || 0) + 1;
  }
}

export function dispatchCommand(G, p) {
  const intents = p.intents.map((i) => i.intent);
  if (intents.includes('report_tx')) { G.copilot.handle(p); return; }
  const m = G.mission;
  if (intents.includes('q_mission') || intents.includes('q_signal') || !intents.length) {
    G.comms.command(`Задача прежняя: ${m.title.toLowerCase()}, район — ${G.world.placeName(m.aoi.x, m.aoi.y)}. Ждём данные.`);
    return;
  }
  if (intents.includes('egress')) { G.comms.command('Решение на отход за командиром экипажа. Берегите машину.'); G.copilot.handle(p); return; }
  G.comms.command('Центр принял.');
}

export { clamp, pickOne };
