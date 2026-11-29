// Исполнение приказов игрока членами экипажа.
// a — член экипажа, в чью зону попал приказ (если это роль самого игрока —
// приказ выполняет автоматика его поста). Ответ возвращается строкой.
import { clamp, dist, bearing, angDiff, norm360, fromBearing, rnd, pickOne, fmtHdg, plural, clockPos } from '../../core/util.js';
import { isEnemy } from '../../world/world.js';

// Чья это зона: намерение → роль
export const DOMAIN = {
  emerg_land: 'pilot', sys_check: 'pilot', q_systems: 'pilot', dmg_report: 'pilot', eng_shutdown: 'pilot', eng_relight: 'pilot',
  eng_idle: 'pilot', eng_normal: 'pilot', apu: 'pilot', edp: 'pilot', crossfeed: 'pilot', sas_toggle: 'pilot', at_toggle: 'pilot',
  egress_prep: 'pilot', egress: 'pilot', player_fly: 'pilot', fly_delegate: 'pilot', orbit: 'pilot', goto_target: 'pilot',
  alt: 'pilot', hdg: 'pilot', speed: 'pilot', q_fuel: 'pilot', autonomy: 'pilot', route_nav: 'pilot', alt_hold: 'pilot',
  player_sensors: 'recon', sensors_delegate: 'recon', report_tx: 'recon', sar: 'recon', flir: 'recon', photo: 'recon', watch_obj: 'recon',
  triangulate: 'recon', analyze: 'recon', mark_decoy: 'recon', mark_real: 'recon', q_mission: 'recon', q_signal: 'recon',
  emcon2: 'recon', emcon0: 'recon', emcon1: 'recon', cool_limit: 'recon', radar_power: 'recon',
  evade: 'combat', ecm_on: 'combat', ecm_off: 'combat', q_enemy: 'combat', q_threats: 'combat', cm_drop: 'combat', towed_on: 'combat',
  towed_off: 'combat', def_ready: 'combat', aam_fire: 'combat', cm_auto: 'combat', ecm_tune: 'combat', def_delegate: 'combat', player_defense: 'combat',
};

export function resolveContact(a, ref, fallbackAoi = true) {
  const G = a.G, ac = G.ac, crew = a.crew;
  const C = G.intel.contacts;
  if (ref?.contact) return C.find((c) => c.id === ref.contact) || null;
  if (ref?.track) { const tr = G.sensors.tracks.find((t) => t.id === ref.track); return tr ? (G.intel.get(tr.obj) || { x: tr.fix?.x, y: tr.fix?.y, track: tr, id: tr.id, fake: true }) : null; }
  if (G.ui?.selected) return G.ui.selected;
  if ((ref?.pronoun || ref?.selected) && crew.lastContact) return crew.lastContact;
  const unc = C.filter((c) => !c.confirmed && !c.dropped).sort((x, y) => dist(ac.x, ac.y, x.x, x.y) - dist(ac.x, ac.y, y.x, y.y))[0];
  if (unc) return unc;
  if (crew.lastContact) return crew.lastContact;
  if (fallbackAoi) { const m = G.mission.aoi; return { x: m.x, y: m.y, id: 'район задания', fake: true }; }
  return null;
}

// ближайшая атакующая воздушная цель (по общей картине)
function airTarget(G, crew) {
  return crew.pic.airThreats().find((r) => r.d != null)?.a || null;
}

export function execIntent(a, it, p) {
  const G = a.G, ac = G.ac, sys = G.sys, s = G.sensors, crew = a.crew;
  const ap = ac.ap;
  const P = crew.pilot;
  const pilotFlies = P.auto; // пилот (или автоматика) выполняет манёвры сам
  switch (it.intent) {
    case 'affirm': case 'negate': {
      if (crew.pending) { const pd = crew.pending; crew.pending = null; (it.intent === 'affirm' ? pd.yes : pd.no)?.(); return null; }
      const pr = G.proposals[G.proposals.length - 1];
      const d = G.decisions[G.decisions.length - 1];
      if (pr && (!d || pr.t0 >= d.t0)) { G.resolveProposal(pr, it.intent === 'affirm'); return null; }
      if (d) { G.resolveDecision(d, it.intent === 'affirm' ? d.def ?? 0 : (d.options.length > 1 ? d.options.length - 1 : 0)); return null; }
      return it.intent === 'affirm' ? 'Принял.' : 'Понял, отставить.';
    }
    case 'egress_prep': crew.prepareEgress(false); return null;
    case 'egress': crew.prepareEgress(true); return null;
    case 'player_fly':
      if (!P.isPlayer) return 'Органы управления только у меня, в передней кабине. Говори курс и высоту — сделаю.';
      crew.control.flight = 'player'; ap.mode = 'MAN';
      return 'Ручное управление. Автоматика удержания отключена.';
    case 'fly_delegate':
      crew.control.flight = 'ai';
      if (ap.mode === 'MAN') { ap.mode = ac.currentWp() ? 'NAV' : 'HDG'; ap.hdg = ac.hdg; }
      ap.alt = ac.altFt; ap.at = true;
      if (!P.isPlayer) return `Самолёт и так на мне. Держу курс ${fmtHdg(ac.hdg)}${ap.mode === 'NAV' ? ', по маршруту' : ''}, ровно.`;
      return `Автопилот ведёт: курс ${fmtHdg(ac.hdg)}${ap.mode === 'NAV' ? ', по маршруту' : ''}, ${Math.round(ac.altFt / 1000)} тысяч, автомат тяги включён.`;
    case 'player_sensors':
      crew.control.sensors = 'player';
      return crew.recon.isPlayer ? 'Автоматика разведки: только по вашим командам.' : 'Понял — сенсоры по твоим командам, сама ничего не включаю.';
    case 'sensors_delegate':
      crew.control.sensors = 'ai';
      return crew.recon.isPlayer ? 'Автоматика разведки: анализ, пеленгация и пассивная съёмка — сама.' : 'Беру разведку целиком: анализ, пеленгация, пассивная съёмка. Об излучающих режимах спрошу.';
    case 'player_defense':
      crew.control.defense = 'player';
      return 'Защита по вашим командам: ловушки — по MAWS, остальное спрашиваю.';
    case 'def_delegate':
      crew.control.defense = 'ai';
      return 'Защита в автомате: РЭП, ловушки и буксируемая — по обстановке.';
    case 'autonomy':
      crew.autonomy = 0.95; for (const k of ['flight', 'sensors', 'defense']) if (!crew.by[{ flight: 'pilot', sensors: 'recon', defense: 'combat' }[k]].isPlayer) crew.control[k] = 'ai';
      if (ap.mode === 'MAN' && sys.flightLimits().apOk) ap.mode = 'NAV';
      return 'Понял. Действуем по обстановке, о важном — сразу доложим.';

    // ---------- защита ----------
    case 'evade': {
      G.combat.dispense('both');
      const th = G.combat.threatToUs()[0];
      const dir = th ? (angDiff(ac.hdg, bearing(ac.x, ac.y, th.x, th.y)) > 0 ? -1 : 1) : (rnd() < 0.5 ? -1 : 1);
      if (pilotFlies || P.isPlayer) ac.evade(dir, 15, -3000);
      if (!P.isPlayer && a !== P) crew.later(1, () => P.say(`Ухожу ${dir < 0 ? 'влево' : 'вправо'}!`, 3));
      return `Ловушки пошли!${a === P ? ` Ухожу ${dir < 0 ? 'влево' : 'вправо'}.` : ''}`;
    }
    case 'cm_drop': {
      const type = /дипол|отраж/.test(it.text) ? 'chaff' : /тепл|ик|факел/.test(it.text) ? 'flare' : 'both';
      if (!G.combat.dispense(type)) return sys.ok('cmds') ? 'Ловушек не осталось.' : 'Автомат отстрела неисправен.';
      return `Отстрел: ${type === 'chaff' ? 'диполи' : type === 'flare' ? 'тепловые' : 'диполи и тепловые'}. Осталось ${sys.cm.chaff}/${sys.cm.flares}.`;
    }
    case 'cm_auto': {
      const d = sys.defense;
      d.cmMode = /ручн|вручн|сам/.test(it.text) ? 'manual' : 'auto';
      return d.cmMode === 'auto' ? 'Ловушки в автомате — отстрел по сигналу MAWS.' : 'Ловушки вручную — только по команде.';
    }
    case 'towed_on': case 'towed_off': {
      const d = sys.defense;
      const off = it.intent === 'towed_off' || /убер|убра|втян|смотай/.test(it.text);
      const r = off ? d.retractTowed() : d.deployTowed();
      if (!r.ok) return `Буксируемая ловушка: ${r.why}.`;
      return off ? 'Убираю буксируемую ловушку.' : 'Выпускаю буксируемую ловушку. Секунд пятнадцать на трос. Скорость чуть упадёт.';
    }
    case 'def_ready': {
      const d = sys.defense;
      d.readyTgt = 1;
      if (d.towed.state === 'stowed' && isEnemy(ac.x, ac.y)) d.deployTowed();
      const tr = s.tracks.filter((t) => t.active && !t.air && t.type === 'fc').sort((x, y) => y.progress - x.progress)[0];
      const tuned = tr && crew.combat.tuneFor(tr, true);
      return `Защита в готовности: ловушки ${sys.cm.chaff}/${sys.cm.flares}, РЭП ${sys.avail('ecm') ? `готова${tuned || d.program.band ? `, программа под ${d.program.band}-диапазон` : ', широкополосная — классификации нет'}` : 'неисправна'}, буксируемая ${d.towed.state === 'deployed' ? 'выпущена' : d.towed.state === 'deploying' ? 'выходит' : d.towed.state === 'lost' ? 'потеряна' : 'на месте'}, ракет самообороны ${d.aam}.`;
    }
    case 'ecm_tune': {
      const ref = it.ref || p.ref;
      let tr = ref?.track ? s.tracks.find((t) => t.id === ref.track) : null;
      if (!tr) tr = s.tracks.filter((t) => t.active && !t.air && (t.type === 'fc' || t.progress >= 0.25)).sort((x, y) => (y.type === 'fc') - (x.type === 'fc') || y.progress - x.progress)[0];
      if (!tr) return 'Настраивать не под что — разведка ещё не дала параметров ни одной станции наведения.';
      if (tr.progress < 0.25) { s.focus = tr; return `${tr.id} ещё не разобран — диапазон неизвестен. Разведка, дай приоритет анализатору.`; }
      sys.defense.tune(tr, a.key);
      return `Программа РЭП под ${tr.id}: ${sys.defense.programText()}.`;
    }
    case 'aam_fire': {
      const tgt = airTarget(G, crew);
      const r = sys.defense.fire(tgt);
      if (!r.ok) return `Пуск невозможен: ${r.why}.`;
      return null;
    }
    case 'ecm_on':
      if (!sys.avail('ecm')) return 'РЭП неисправна.';
      sys.ecmActive = true; sys.setMode('ecm', 'on');
      return `РЭП включена — ${sys.defense.programText().toLowerCase()}. Учти: это излучение, и РТР будет слышать хуже.`;
    case 'ecm_off': sys.ecmActive = false; sys.setMode('ecm', 'stby'); return 'РЭП выключена.';
    case 'q_threats': case 'q_enemy': return it.intent === 'q_enemy' ? crew.combat.enemyEstimate() : crew.combat.brief();

    // ---------- излучение и передача ----------
    case 'emcon2': sys.emcon = 2; s.stopSar(); sys.ecmActive = false; return 'Полное радиомолчание. Только пассивные средства. Передавать данные не сможем, пока не снимем.';
    case 'emcon0': sys.emcon = 0; return 'Ограничения на излучение сняты. Но помни — каждый импульс РСА кто-то слушает.';
    case 'emcon1': sys.emcon = 1; return 'Ограниченный режим: излучаем только по необходимости.';
    case 'report_tx': {
      const m = /(^|\s)(око|ока|оку)(\s|$)|ретранслят|дрло|луч/.test(it.text) ? 'relay' : /спутник|satcom|сатком/.test(it.text) ? 'satcom' : 'auto';
      if (sys.emcon >= 2 && m !== 'relay') {
        crew.pending = { yes: () => { sys.emcon = 1; const r = execIntent(a, it, p); if (r) a.say(r); }, no: () => a.say('Ждём.') };
        return 'Мы в радиомолчании. Снять на время передачи?';
      }
      const r = G.intel.startReport(m);
      if (!r.ok) return `Передать не могу: ${r.why}.`;
      return r.method === 'satcom' && G.enemy.tier >= 2 ? 'Передаю. Риск есть — посты РТР могут засечь всплеск.' : null;
    }
    case 'radar_power': {
      const u = sys.by.radar;
      u.lowPower = !/полн/.test(it.text);
      return u.lowPower ? 'РЛС на пониженной мощности: дальность меньше, излучение слабее.' : 'РЛС на полной мощности.';
    }

    // ---------- сенсоры ----------
    case 'sar': {
      const c = resolveContact(a, it.ref || p.ref);
      if (sys.emcon >= 2) {
        crew.pending = { yes: () => { sys.emcon = 1; const r = s.startTask('sar', c.x, c.y, c, 'player'); a.say(r.ok ? 'РСА работает. Секунд тридцать — и картинка.' : `Не выходит: ${r.why}.`); }, no: () => a.say('Остаёмся в тишине.') };
        return 'РСА — это излучение, а мы в радиомолчании. Включаю?';
      }
      const r = s.startTask('sar', c.x, c.y, c.fake ? null : c, 'player');
      if (!r.ok) return `РСА: ${r.why}.`;
      return `РСА по ${c.id}. Излучаем около ${Math.round(r.task.dur)} секунд.`;
    }
    case 'flir': case 'photo': {
      const c = resolveContact(a, it.ref || p.ref);
      let type = it.intent === 'flir' ? 'flir' : null;
      if (!type) {
        const d = dist(ac.x, ac.y, c.x, c.y);
        type = d < s.rangeOf('eo') ? 'eo' : 'lorop';
        const q = G.weather.opticalQuality(ac.x, ac.y, ac.altFt, c.x, c.y);
        if (q < 0.3) { const r = s.startTask('flir', c.x, c.y, c.fake ? null : c, 'player'); return `Оптика бесполезна — ${G.weather.night() > 0.6 ? 'темно' : 'облака под нами'}. ${r.ok ? 'Снимаю тепловизором.' : `Тепловизор тоже не может: ${r.why}.`}`; }
      }
      const r = s.startTask(type, c.x, c.y, c.fake ? null : c, 'player');
      if (!r.ok) return `${type === 'flir' ? 'Тепловизор' : 'Камера'}: ${r.why}.`;
      const shake = ac.turb > 0.3 ? ' Болтает — кадр может смазаться.' : '';
      return `${{ eo: 'Оптика', lorop: 'Длиннофокусная камера', flir: 'Тепловизор' }[type]} на ${c.id}.${type !== 'flir' ? ' Открываю люк — на время съёмки заметность выше.' : ''}${shake}`;
    }
    case 'watch_obj': {
      const c = resolveContact(a, it.ref || p.ref, false) || (G.mission.truth?.host ? G.intel.get(G.mission.truth.host) : null);
      if (!c || c.fake) return 'Нечего пока ставить на наблюдение — объект ещё не обнаружен. Подойдём ближе, засечём — поставлю.';
      s.setWatch(c);
      const d = dist(ac.x, ac.y, c.x, c.y);
      if (d > s.rangeOf('lorop') * 0.9) {
        const r = Math.round(Math.min(70, s.rangeOf('lorop') * 0.8));
        crew.ask(a, 'pilot', { id: 'watchOrbit', area: 'flight', say: `${P.addr}, встань в круг вокруг ${c.id}, радиус ${r}.`, player: `Командир, ${c.id} на постоянном наблюдении, но далеко для камер. Встать в круг вокруг него, радиус ${r} км?`, act: () => ac.orbitAt(c.x, c.y, r, 1), ack: `Встаю в круг вокруг ${c.id}, ${r} км.` });
        return `${c.id} на постоянном наблюдении.`;
      }
      return `${c.id} на постоянном наблюдении: камеры и тепловизор будут работать по нему сами.`;
    }
    case 'triangulate': case 'analyze': {
      const ref = it.ref || p.ref;
      let tr = ref?.track ? s.tracks.find((t) => t.id === ref.track) : null;
      if (!tr && ref?.contact) tr = G.intel.contacts.find((c) => c.id === ref.contact)?.track;
      if (!tr) tr = s.focus && s.focus.active ? s.focus : s.mostInteresting();
      if (!tr) return 'Сейчас нечего пеленговать — активных интересных сигналов нет.';
      s.focus = tr;
      if (it.intent === 'analyze') return `Анализатор на ${tr.id}. Сейчас: ${tr.classText}, готовность ${Math.round(tr.progress * 100)}%.`;
      if (tr.air) return `${tr.id} — воздушная цель, пеленг ${fmtHdg(tr.brg)}. Движется, засечку не построить. Дальность даст ИК-канал.`;
      const fx = tr.fix;
      if (fx && fx.ok && fx.errMaj < 1.5) return `${tr.id} уже засечён: ±${fx.errMaj.toFixed(1)} км. Можно подтверждать съёмкой.`;
      const perp = norm360(tr.brg + (angDiff(ac.hdg, tr.brg) > 0 ? -90 : 90));
      const pt = fromBearing(ac.x, ac.y, perp, 35);
      crew.ask(a, 'pilot', {
        id: 'baseline', area: 'sens',
        say: `${P.addr}, нужна база по ${tr.id}: курс ${fmtHdg(perp)}, километров тридцать пять.`,
        player: `Командир, для засечки ${tr.id} нужна база пеленгования: пройти курсом ${fmtHdg(perp)} километров 35, поперёк пеленга. Выполнить?`,
        act: () => { ac.directTo(pt.x, pt.y, 'БАЗА ПЕЛ.'); crew.pic.post('own.maneuver', { reason: 'geometry', tr }, P); },
        ack: `Понял, курс ${fmtHdg(perp)}, иду на базу.`,
      });
      return `${tr.id}: пеленг ${fmtHdg(tr.brg)}${fx ? `, сейчас ±${fx.errMaj.toFixed(1)} км` : ''}. Для засечки нужна база — прошу пилота.`;
    }
    case 'mark_decoy': case 'mark_real': {
      const c = resolveContact(a, it.ref || p.ref, false);
      if (!c || c.fake) return 'Какой объект отметить? Назови номер, например «Ц-03».';
      G.intel.mark(c, it.intent === 'mark_decoy' ? 'decoy' : 'real');
      crew.lastContact = c;
      const sure = c.decoy > 0.5 || c.src.flir;
      return it.intent === 'mark_decoy' ? `${c.id} помечаю как ложную цель.${sure ? '' : ' Хотя доказательств немного — тепловизор бы подтвердил.'}` : `${c.id} — настоящий объект, понял.`;
    }

    // ---------- полёт ----------
    case 'orbit': {
      const c = resolveContact(a, it.ref || p.ref, false);
      const tgt = c && !c.fake ? c : (G.mission.truth?.host && /баз|аэродр/.test(it.text) ? G.mission.truth.host : null);
      const st = G.mission.station;
      if (tgt) { ac.orbitAt(tgt.x, tgt.y, it.dist || 65, 1); return `Встаю в круг вокруг ${tgt.id || 'объекта'}, радиус ${it.dist || 65} км.`; }
      if (st) { ac.orbitAt(st.x, st.y, 30, 1); return 'Иду в зону барражирования, круг радиусом 30 км.'; }
      ac.orbitAt(ac.x, ac.y, it.dist || 20, 1);
      return `Барражирую здесь, круг ${it.dist || 20} км.`;
    }
    case 'route_nav': {
      const w = ac.currentWp();
      if (!w) return 'Маршрут закончен — точек впереди нет. Куда идём?';
      ap.mode = 'NAV';
      return `Иду по маршруту: «${w.name.toLowerCase()}», ${Math.round(dist(ac.x, ac.y, w.x, w.y))} км, курс ${fmtHdg(bearing(ac.x, ac.y, w.x, w.y))}.`;
    }
    case 'alt_hold': {
      ap.alt = Math.round(ac.altFt / 100) * 100; ap.altLocked = true;
      if (ap.mode === 'MAN' && sys.flightLimits().apOk) { ap.mode = 'HDG'; ap.hdg = ac.hdg; }
      return `Держу ${Math.round(ap.alt / 100) * 100} футов.`;
    }
    case 'goto_target': {
      const t = G.mission.emergency && /экстр|актив/.test(it.text) ? G.mission.emergency : G.mission.aoi;
      ac.directTo(t.x, t.y, 'ЦЕЛЬ');
      return `Беру курс на район задания: ${fmtHdg(bearing(ac.x, ac.y, t.x, t.y))}, ${Math.round(dist(ac.x, ac.y, t.x, t.y))} км.`;
    }
    case 'alt': {
      let alt = it.alt;
      // «набери 5 тысяч», «снизься на 4 тысячи» — относительно текущей высоты
      if (alt && alt <= 15000 && /(набер|набир|подним|выше|сниз|ниже|опуст|ещ)/.test(it.text)) alt = ac.altFt + (/(сниз|ниже|опуст)/.test(it.text) ? -alt : alt);
      if (!alt) {
        if (/потол|максим/.test(it.text)) alt = ac.ceilingFt();
        else if (/(сниз|ниже|опуст|вниз)/.test(it.text)) alt = ac.altFt - 5000;
        else alt = ac.altFt + 5000;
      }
      const ceil = ac.ceilingFt();
      const got = P.climbTo(clamp(alt, 3000, ceil), 'order');
      const warn = alt > ceil ? ` Выше ${Math.round(ceil / 1000)} тысяч сейчас не залезем.` : '';
      const tip = got < 25000 && isEnemy(ac.x, ac.y) ? ' Внизу мы в зоне всех их ЗРК — осторожно.' : '';
      return `${got > ac.altFt ? 'Набираю' : 'Снижаюсь до'} ${Math.round(got / 100) * 100} футов.${warn}${tip}`;
    }
    case 'hdg': {
      let h = null;
      const n = it.num;
      if (/разворот|разверн/.test(it.text) && n == null) h = ac.hdg + 180;
      else if (/(влево|налево|левее)/.test(it.text)) h = ac.hdg - (n ?? 30);
      else if (/(вправо|направо|правее)/.test(it.text)) h = ac.hdg + (n ?? 30);
      else if (n != null) h = n;
      else if (it.sector) h = it.sector.brg;
      if (h == null) return 'Какой курс?';
      ap.mode = 'HDG'; ap.hdg = norm360(h);
      crew.pic.post('own.maneuver', { reason: 'order', to: ap.hdg }, P);
      return `Меняю курс. ${fmtHdg(ap.hdg)}.`;
    }
    case 'speed': {
      if (/форсаж|полный газ|максим|газу|разгон/.test(it.text)) { ap.dash = true; return 'Форсаж! ИК-заметность вырастет в разы, и топливо уйдёт рекой.'; }
      ap.dash = false;
      if (/(сбав|медлен|сбрось)/.test(it.text)) { ap.mach = 0.7; return 'Сбавляю до 0,70 Маха.'; }
      const m = it.text.match(/(\d+)[.,](\d+)/);
      if (m) { ap.mach = clamp(parseFloat(`${m[1]}.${m[2]}`), 0.5, 0.92); return `Скорость ${ap.mach.toFixed(2)} Маха.`; }
      ap.mach = 0.8;
      return 'Крейсерская, 0,80 Маха.';
    }
    case 'q_systems': case 'sys_check': crew.systemCheck(); return null;
    case 'dmg_report': return crew.damageReport();
    case 'eng_shutdown': case 'eng_relight': case 'eng_idle': case 'eng_normal': {
      const i = /(^|\s)(2|втор|прав)/.test(it.text) ? 1 : /(^|\s)(1|перв|лев)/.test(it.text) ? 0 : null;
      if (i == null) return 'Какой двигатель — первый или второй?';
      const act = { eng_shutdown: 'eng.shutdown', eng_relight: 'eng.relight', eng_idle: 'eng.idle', eng_normal: 'eng.normal' }[it.intent];
      const r = sys.action(act, i);
      return r.ok ? r.msg : `Не получится: ${r.msg}.`;
    }
    case 'apu': { const r = sys.action('elec.apu'); return r.ok ? r.msg : `ВСУ: ${r.msg}.`; }
    case 'edp': return sys.action('hyd.edp').msg;
    case 'cool_limit': return sys.action('cool.limit').msg;
    case 'crossfeed': return sys.action('fuel.crossfeed').msg;
    case 'sas_toggle': return sys.action('fcs.sas').msg;
    case 'emerg_land': crew.emergencyLanding(); return null;
    case 'at_toggle': ap.at = !/(выкл|отключ|сним)/.test(it.text); return ap.at ? 'Автомат тяги включён.' : 'Автомат тяги выключен, тяга на РУДах.';
    case 'q_fuel': {
      const f = crew.fuelToHome();
      return `Остаток ${Math.round(f.have / 100) * 100} кг, расход ${(G.sys.fuel.flow * 3.6).toFixed(1)} т/ч. До дома ${Math.round(f.d)} км, нужно около ${Math.round(f.need / 100) * 100} кг. ${f.ok ? `Запас ${Math.round((f.have - f.need) / 100) * 100} кг.` : 'Не хватает!'}`;
    }
    case 'q_mission': return crew.missionReport();
    case 'q_signal': return crew.signalReport();
    case 'smalltalk': return pickOne(['Всегда пожалуйста.', 'Работаем.', G.weather.night() > 0.6 ? 'Ночь хорошая. Тихая. Пока.' : 'Небо сегодня что надо.', 'Нормально. Кофе бы.']);
    default: return null;
  }
}

export { plural, clockPos };
