// Исполнение приказов игрока напарником: полёт, сенсоры, связь, системы.
import { clamp, dist, bearing, angDiff, norm360, fromBearing, rnd, pickOne, fmtHdg, plural } from '../../core/util.js';
import { isEnemy } from '../../world/world.js';

export function resolveContact(a, ref, fallbackAoi = true) {
  const G = a.G, ac = G.ac;
  const C = G.intel.contacts;
  if (ref?.contact) return C.find((c) => c.id === ref.contact) || null;
  if (ref?.track) { const tr = G.sensors.tracks.find((t) => t.id === ref.track); return tr ? (G.intel.get(tr.obj) || { x: tr.fix?.x, y: tr.fix?.y, track: tr, id: tr.id, fake: true }) : null; }
  if (ref?.selected && G.ui?.selected) return G.ui.selected;
  if (G.ui?.selected) return G.ui.selected;
  if ((ref?.pronoun || ref?.selected) && a.lastContact) return a.lastContact;
  const unc = C.filter((c) => !c.confirmed && !c.dropped).sort((a, b) => dist(ac.x, ac.y, a.x, a.y) - dist(ac.x, ac.y, b.x, b.y))[0];
  if (unc) return unc;
  if (a.lastContact) return a.lastContact;
  if (fallbackAoi) { const a = G.mission.aoi; return { x: a.x, y: a.y, id: 'район задания', fake: true }; }
  return null;
}


export function execIntent(a, it, p) {
  const G = a.G, ac = G.ac, sys = G.sys, s = G.sensors;
  const ap = ac.ap;
  switch (it.intent) {
    case 'affirm': case 'negate': {
      if (a.pending) { const pd = a.pending; a.pending = null; (it.intent === 'affirm' ? pd.yes : pd.no)?.(); return null; }
      const pr = G.proposals[G.proposals.length - 1];
      const d = G.decisions[G.decisions.length - 1];
      if (pr && (!d || pr.t0 >= d.t0)) { G.resolveProposal(pr, it.intent === 'affirm'); return null; }
      if (d) { G.resolveDecision(d, it.intent === 'affirm' ? d.def ?? 0 : (d.options.length > 1 ? d.options.length - 1 : 0)); return null; }
      return it.intent === 'affirm' ? 'Принял.' : 'Понял, отставить.';
    }
    case 'egress_prep': a.prepareEgress(false); return null;
    case 'egress': a.prepareEgress(true); return null;
    case 'player_fly':
      a.control.flight = 'player'; ap.mode = 'MAN';
      a.setActivity('Контроль систем', 'systems', 'panel');
      return p.intents.some((i) => i.intent === 'sys_check' || i.intent === 'q_systems') ? 'Управление у тебя.' : 'Управление у тебя. Автопилот отключён, я слежу за системами.';
    case 'fly_delegate':
      a.control.flight = 'ai';
      if (ap.mode === 'MAN') { ap.mode = ac.currentWp() ? 'NAV' : 'HDG'; ap.hdg = ac.hdg; }
      ap.alt = ac.altFt; ap.at = true;
      a.setActivity('Пилотирование', 'flight', 'out');
      return p.intents.some((i) => i.intent === 'player_sensors') ? `Принято. Держу ${fmtHdg(ac.hdg)}, ${Math.round(ac.altFt / 1000)} тысяч, самолёт на мне. Разведка твоя.` : `Принято. Самолёт на мне, курс ${fmtHdg(ac.hdg)}${ap.mode === 'NAV' ? ', по маршруту' : ''}.`;
    case 'player_sensors':
      a.control.sensors = 'player';
      return p.intents.some((i) => i.intent === 'fly_delegate') ? null : 'Сенсоры у тебя. Буду следить за угрозами и системами.';
    case 'sensors_delegate':
      a.control.sensors = 'ai';
      return 'Беру разведку на себя: анализ, пеленгация, пассивная съёмка. Об излучающих режимах буду спрашивать.';
    case 'autonomy':
      a.autonomy = 0.95; a.control.flight = 'ai'; a.control.sensors = 'ai';
      if (ap.mode === 'MAN') ap.mode = 'NAV';
      return 'Понял. Действую по обстановке, о важном — сразу доложу.';
    case 'evade': {
      G.combat.dispense('both');
      const th = G.combat.threatToUs()[0];
      const dir = th ? (angDiff(ac.hdg, bearing(ac.x, ac.y, th.x, th.y)) > 0 ? -1 : 1) : (rnd() < 0.5 ? -1 : 1);
      ac.evade(dir, 15, -3000);
      return `Манёвр! Ловушки пошли, ухожу ${dir < 0 ? 'влево' : 'вправо'}.`;
    }
    case 'ecm_on':
      if (!sys.avail('ecm')) return 'РЭП неисправна.';
      sys.ecmActive = true; sys.setMode('ecm', 'on');
      return 'РЭП включена. Учти — это излучение, нас услышат.';
    case 'ecm_off': sys.ecmActive = false; sys.setMode('ecm', 'stby'); return 'РЭП выключена.';
    case 'emcon2': sys.emcon = 2; s.stopSar(); sys.ecmActive = false; return 'Полное радиомолчание. Только пассивные средства. Передавать данные не сможем, пока не снимешь.';
    case 'emcon0': sys.emcon = 0; return 'Ограничения на излучение сняты. Но помни — каждый импульс РСА кто-то слушает.';
    case 'emcon1': sys.emcon = 1; return 'Ограниченный режим: излучаем только по необходимости.';
    case 'report_tx': {
      const m = /(^|\s)(око|ока|оку)(\s|$)|ретранслят|дрло|луч/.test(it.text) ? 'relay' : /спутник|satcom|сатком/.test(it.text) ? 'satcom' : 'auto';
      if (sys.emcon >= 2 && m !== 'relay') {
        a.pending = { yes: () => { sys.emcon = 1; a.exec(it, p); }, no: () => a.say('Ждём.') };
        return 'Мы в радиомолчании. Снять на время передачи?';
      }
      const r = G.intel.startReport(m);
      if (!r.ok) return `Передать не могу: ${r.why}.`;
      return r.method === 'satcom' && G.enemy.tier >= 2 ? 'Передаю. Риск есть — посты РТР могут засечь всплеск.' : null;
    }
    case 'sar': {
      const c = resolveContact(a, it.ref || p.ref);
      if (sys.emcon >= 2) {
        a.pending = { yes: () => { sys.emcon = 1; const r = s.startTask('sar', c.x, c.y, c, 'player'); a.say(r.ok ? 'РСА работает. Секунд тридцать — и картинка.' : `Не выходит: ${r.why}.`); }, no: () => a.say('Остаёмся в тишине.') };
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
      return `${{ eo: 'Оптика', lorop: 'Длиннофокусная камера', flir: 'Тепловизор' }[type]} на ${c.id}.${type !== 'flir' ? ' Открываю люк — на время съёмки заметность выше.' : ''}`;
    }
    case 'watch_obj': {
      const c = resolveContact(a, it.ref || p.ref, false) || (G.mission.truth?.host ? G.intel.get(G.mission.truth.host) : null);
      if (!c || c.fake) return 'Нечего пока ставить на наблюдение — объект ещё не обнаружен. Подойдём ближе, засечём — поставлю.';
      s.setWatch(c);
      const d = dist(ac.x, ac.y, c.x, c.y);
      if (d > s.rangeOf('lorop') * 0.9 && (a.control.flight === 'ai' || a.autonomy > 0.7)) { ac.orbitAt(c.x, c.y, Math.min(70, s.rangeOf('lorop') * 0.8), 1); return `Ставлю ${c.id} на постоянное наблюдение и встаю в круг на ${Math.round(Math.min(70, s.rangeOf('lorop') * 0.8))} км.`; }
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
      if (a.control.flight === 'ai' || a.autonomy > 0.7) {
        ac.directTo(pt.x, pt.y, 'БАЗА ПЕЛ.');
        return `Для засечки нужна база. Ухожу на ${fmtHdg(perp)} на 35 км поперёк пеленга — линии разойдутся.${fx ? ` Сейчас ±${fx.errMaj.toFixed(1)} км.` : ''}`;
      }
      return `Нужна база пеленгования: пройди курсом ${fmtHdg(perp)} километров 30–40, поперёк линии пеленга. Или скажи «держи курс» — сделаю сам.`;
    }
    case 'mark_decoy': case 'mark_real': {
      const c = resolveContact(a, it.ref || p.ref, false);
      if (!c || c.fake) return 'Какой объект отметить? Назови номер, например «Ц-03».';
      G.intel.mark(c, it.intent === 'mark_decoy' ? 'decoy' : 'real');
      a.lastContact = c;
      const sure = c.decoy > 0.5 || c.src.flir;
      return it.intent === 'mark_decoy' ? `${c.id} помечаю как ложную цель.${sure ? '' : ' Хотя доказательств немного — тепловизор бы подтвердил.'}` : `${c.id} — настоящий объект, понял.`;
    }
    case 'orbit': {
      const c = resolveContact(a, it.ref || p.ref, false);
      const tgt = c && !c.fake ? c : (G.mission.truth?.host && /баз|аэродр/.test(it.text) ? G.mission.truth.host : null);
      const st = G.mission.station;
      if (tgt) { ac.orbitAt(tgt.x, tgt.y, it.dist || 65, 1); return `Встаю в круг вокруг ${tgt.id || 'объекта'}, радиус ${it.dist || 65} км.`; }
      if (st) { ac.orbitAt(st.x, st.y, 30, 1); return 'Иду в зону барражирования, круг радиусом 30 км.'; }
      ac.orbitAt(ac.x, ac.y, it.dist || 20, 1);
      return `Барражирую здесь, круг ${it.dist || 20} км.`;
    }
    case 'goto_target': {
      const a = G.mission.emergency && /экстр|актив/.test(it.text) ? G.mission.emergency : G.mission.aoi;
      ac.directTo(a.x, a.y, 'ЦЕЛЬ');
      return `Беру курс на район задания: ${fmtHdg(bearing(ac.x, ac.y, a.x, a.y))}, ${Math.round(dist(ac.x, ac.y, a.x, a.y))} км.`;
    }
    case 'alt': {
      let alt = it.alt;
      if (!alt) {
        if (/потол|максим/.test(it.text)) alt = ac.ceilingFt();
        else if (/(сниз|ниже|опуст|вниз)/.test(it.text)) alt = ac.altFt - 5000;
        else alt = ac.altFt + 5000;
      }
      const ceil = ac.ceilingFt();
      ap.alt = clamp(alt, 3000, ceil); ap.altLocked = true;
      if (ap.mode === 'MAN') ap.mode = 'HDG', ap.hdg = ac.hdg;
      const warn = alt > ceil ? ` Выше ${Math.round(ceil / 1000)} тысяч сейчас не залезем.` : '';
      const tip = ap.alt < 25000 && isEnemy(ac.x, ac.y) ? ' Внизу мы в зоне всех их ЗРК — осторожно.' : '';
      return `Занимаю ${Math.round(ap.alt / 100) * 100} футов.${warn}${tip}`;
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
      return `Курс ${fmtHdg(ap.hdg)}.`;
    }
    case 'speed': {
      if (/форсаж|полный газ|максим|газу|разгон/.test(it.text)) { ap.dash = true; return 'Форсаж! Учти — ИК-заметность вырастет в разы, и топливо уйдёт рекой.'; }
      ap.dash = false;
      if (/(сбав|медлен|сбрось)/.test(it.text)) { ap.mach = 0.7; return 'Сбавляю до 0,70 Маха.'; }
      const m = it.text.match(/(\d+)[.,](\d+)/);
      if (m) { ap.mach = clamp(parseFloat(`${m[1]}.${m[2]}`), 0.5, 0.92); return `Скорость ${ap.mach.toFixed(2)} Маха.`; }
      ap.mach = 0.8;
      return 'Крейсерская, 0,80 Маха.';
    }
    case 'q_systems': case 'sys_check': a.systemCheck(); return null;
    case 'dmg_report': return a.damageReport();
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
    case 'emerg_land': a.emergencyLanding(); return null;
    case 'at_toggle': ap.at = !/(выкл|отключ|сним)/.test(it.text); return ap.at ? 'Автомат тяги включён.' : 'Автомат тяги выключен, тяга твоя.';
    case 'q_fuel': {
      const f = a.fuelToHome();
      return `Остаток ${Math.round(f.have / 100) * 100} кг, расход ${(G.sys.fuel.flow * 3.6).toFixed(1)} т/ч. До дома ${Math.round(f.d)} км, нужно около ${Math.round(f.need / 100) * 100} кг. ${f.ok ? `Запас ${Math.round((f.have - f.need) / 100) * 100} кг.` : 'Не хватает!'}`;
    }
    case 'q_enemy': return a.enemyEstimate();
    case 'q_mission': return a.missionReport();
    case 'q_signal': return a.signalReport();
    case 'smalltalk': return pickOne(['Всегда пожалуйста.', 'Работаем.', G.weather.night() > 0.6 ? 'Ночь хорошая. Тихая. Пока.' : 'Небо сегодня что надо.', 'Нормально. Кофе бы.']);
    default: return null;
  }
}

