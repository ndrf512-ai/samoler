// Мониторы трендов: напарник сам замечает отклонения задолго до аварии.
// Состояния: норма → наблюдение («пока в пределах, слежу») → норма («проблема ушла»)
//                                 ↘ ухудшение → действие/предложение
import { clamp, dist, angDiff, bearing, fmtHdg, norm360, rnd, pickOne } from '../../core/util.js';

class TrendMonitor {
  // spec: { id, area, value(G) -> число|null, watch, act, back, hold, say: {watch(v), back(v), act(v)} , onAct(v) }
  constructor(agent, spec) {
    this.a = agent; this.s = spec;
    this.state = 'ok'; this.t = 0; this.okT = 0; this.cool = 0;
  }
  update(dt) {
    const G = this.a.G, s = this.s;
    this.cool = Math.max(0, this.cool - dt);
    const v = s.value(G);
    if (v == null) { if (this.state !== 'ok') this.state = 'ok'; return; }
    if (this.state === 'ok') {
      if (v > s.watch && this.cool <= 0) {
        this.state = 'watch'; this.t = 0; this.okT = 0; this.peak = v;
        this.a.observe(s.area, s.say.watch(v, G), s.id);
      }
    } else if (this.state === 'watch') {
      this.t += dt;
      this.peak = Math.max(this.peak, v);
      if (v < s.back) {
        this.okT += dt;
        if (this.okT > (s.hold ?? 30)) { this.state = 'ok'; this.cool = 240; this.a.observe(s.area, s.say.back(v, G), s.id, 'resolved'); }
      } else this.okT = 0;
      if (v > s.act) { this.state = 'acted'; this.t = 0; s.onAct?.(v, G, this.a); }
    } else if (this.state === 'acted') {
      this.t += dt;
      if (v < s.back) { this.okT += dt; if (this.okT > (s.hold ?? 30)) { this.state = 'ok'; this.cool = 300; if (s.say.fixed) this.a.observe(s.area, s.say.fixed(v, G), s.id, 'resolved'); } }
      else this.okT = 0;
    }
  }
}

const N = (i) => (i === 0 ? 'первого' : 'второго');

export function makeMonitors(agent) {
  const M = [];
  // Температура газов: расхождение между двигателями
  for (const i of [0, 1]) {
    M.push(new TrendMonitor(agent, {
      id: `egt${i}`, area: 'engines',
      value: (G) => { const e = G.sys.eng; if (!e[0].run || !e[1].run) return null; return e[i].egt - e[1 - i].egt; },
      watch: 18, back: 9, act: 48, hold: 40,
      say: {
        watch: (v) => `У нас небольшое отклонение температуры ${N(i)} двигателя — плюс ${Math.round(v)} градусов к соседнему. Пока в пределах нормы, но я наблюдаю.`,
        back: () => `Температура ${N(i)} двигателя стабилизировалась. Проблема ушла.`,
        fixed: () => `Температура ${N(i)} двигателя в норме. Возвращаю полную тягу.`,
      },
      onAct: (v, G, a) => a.propose({
        id: `egtlim${i}`, area: 'engines',
        text: `Температура ${N(i)} двигателя продолжает расти, уже плюс ${Math.round(v)}. Предлагаю снизить ему тягу на пятнадцать процентов — остальное доберёт первый.`.replace('доберёт первый', i === 0 ? 'доберёт второй' : 'доберёт первый'),
        accept: () => { G.sys.engines.setLimit(i, 0.85); a.say(`Сделал. Двигатель ${i + 1} на восьмидесяти пяти.`); G.timers.push({ t: G.t + 240, fn: () => { if (G.sys.eng[i].egt - G.sys.eng[1 - i].egt < 15) { G.sys.engines.setLimit(i, 1); a.say(`Двигатель ${i + 1} остыл, вернул полную тягу.`, 0); } } }); },
        decline: () => a.say('Понял, оставляю. Если пойдёт к пределу — автоматика сама ограничит.'),
        timeout: 30, def: 'decline',
      }),
    }));
    M.push(new TrendMonitor(agent, {
      id: `oil${i}`, area: 'engines',
      value: (G) => (G.sys.eng[i].run ? 48 - G.sys.eng[i].oilP : null),
      watch: 9, back: 5, act: 26,
      say: {
        watch: (v, G) => `Давление масла ${N(i)} двигателя немного просело — ${Math.round(G.sys.eng[i].oilP)}. Не критично, слежу.`,
        back: () => `Давление масла ${N(i)} в норме.`,
      },
      onAct: (v, G, a) => a.propose({ id: `oilidle${i}`, area: 'engines', text: `Давление масла ${N(i)} двигателя падает. Предлагаю перевести его на малый газ, пока не заклинило.`, accept: () => { G.sys.engines.setLimit(i, 0.45); a.say('Малый газ.'); }, decline: () => a.say('Хорошо, держим. Но он может встать.'), timeout: 25, def: 'accept' }),
    }));
    M.push(new TrendMonitor(agent, {
      id: `vib${i}`, area: 'engines',
      value: (G) => (G.sys.eng[i].run ? G.sys.eng[i].vib : null),
      watch: 1.1, back: 0.8, act: 99,
      say: { watch: (v) => `Чувствуешь? Вибрация ${N(i)} двигателя чуть выше обычного. Пока терпимо.`, back: () => `Вибрация ${N(i)} двигателя ушла.` },
    }));
  }
  // Дисбаланс топлива
  M.push(new TrendMonitor(agent, {
    id: 'fuelimb', area: 'fuel',
    value: (G) => Math.abs(G.sys.fuel.imbalance()),
    watch: 700, back: 300, act: 99999,
    say: { watch: (v, G) => `Топливо уходит неравномерно — ${G.sys.fuel.imbalance() > 0 ? 'левое' : 'правое'} крыло тяжелее на ${Math.round(v / 100) * 100} кг. Автоматика выравнивает, я присматриваю.`, back: () => 'Топливо выровнялось.' },
  }));
  // Медленная утечка гидрожидкости
  for (const h of ['A', 'B']) {
    M.push(new TrendMonitor(agent, {
      id: `hydq${h}`, area: 'hydraulics',
      value: (G) => { const c = G.sys.hyd.c[h]; return c.leak > 0.001 ? (1 - c.qty / c.cap) * 100 : null; },
      watch: 8, back: 2, act: 45,
      say: { watch: () => `Контур ${h} понемногу теряет жидкость. Пока давление держится, слежу за уровнем.`, back: () => `Уровень в контуре ${h} стабилен.` },
      onAct: (v, G, a) => a.propose({ id: `hydiso${h}`, area: 'hydraulics', text: `Контур ${h} потерял уже почти половину жидкости. Предлагаю отсечь весь повреждённый участок — потеряем часть приводов, но сохраним остальное.`, accept: () => { G.sys.hyd.isolate(h); G.sys.hyd.c[h].leak *= 0.1; }, decline: () => a.say('Ладно. Когда жидкость кончится — контур отключится сам.'), timeout: 30, def: 'accept' }),
    }));
  }
  // Запас по электропитанию
  M.push(new TrendMonitor(agent, {
    id: 'elecmargin', area: 'electrical',
    value: (G) => (G.sys.elec.mode === 'EMERG' ? null : G.sys.power.demand / Math.max(1, G.sys.power.supply) * 100),
    watch: 82, back: 70, act: 999,
    say: { watch: (v) => `Электросеть загружена на ${Math.round(v)} процентов. Запас небольшой — если что-то включим, автоматика начнёт сбрасывать нагрузку.`, back: () => 'Нагрузка на сеть снизилась, запас есть.' },
  }));
  // Температуры отсеков
  M.push(new TrendMonitor(agent, {
    id: 'bays', area: 'cooling',
    value: (G) => Math.max(...Object.values(G.sys.cooling.bay)) * 100,
    watch: 70, back: 58, act: 999, hold: 40,
    say: {
      watch: (v, G) => { const b = Object.entries(G.sys.cooling.bay).sort((x, y) => y[1] - x[1])[0][0]; return `${{ nose: 'Носовой отсек', avionics: 'Отсек авионики', sensor: 'Отсек оптики', aft: 'Хвостовой отсек' }[b]} греется. Охлаждение в автомате, справляется — наблюдаю.`; },
      back: () => 'Температуры в отсеках вернулись в норму.',
    },
  }));
  // Точность навигации
  M.push(new TrendMonitor(agent, {
    id: 'nav', area: 'nav',
    value: (G) => (1 - G.sys.navQ) * 100,
    watch: 18, back: 8, act: 999,
    say: { watch: (v) => `Точность навигации упала до ${Math.round(100 - v)} процентов — засечки будут грубее. Дождёмся коррекции.`, back: () => 'Навигация снова точная.' },
  }));
  // Раскачка по рысканию (демпферы)
  M.push(new TrendMonitor(agent, {
    id: 'dutch', area: 'flight',
    value: (G) => Math.abs(G.ac.betaRate) * 10,
    watch: 6, back: 2.5, act: 999,
    say: { watch: (v, G) => (G.sys.sasOk() ? 'Хвост немного гуляет — демпферы парируют.' : 'Раскачка по рысканию, демпферы не работают. Держу ногами, будет немного болтать.'), back: () => 'Раскачка успокоилась.' },
  }));
  return M;
}

// Разведывательная геометрия: предложить поправку курса для лучшей засечки
export function reconGeometry(agent, dt) {
  const G = agent.G, ac = G.ac, S = G.sensors;
  agent._geoT = (agent._geoT ?? 40) - dt;
  if (agent._geoT > 0) return;
  agent._geoT = 60;
  if (G.proposals.length || G.decisions.length || ac.ap.mode !== 'NAV' && ac.ap.mode !== 'HDG') return;
  if (G.t - (agent._geoLast ?? -999) < 300) return;
  const a = G.mission.aoi;
  const tr = S.tracks.filter((t) => t.active && !t.air && (!t.fix || t.fix.errMaj > 2) && t.d < 220 && Math.abs(angDiff(bearing(ac.x, ac.y, a.x, a.y), t.brg)) < 30)
    .sort((x, y) => (x.fix?.errMaj ?? 99) - (y.fix?.errMaj ?? 99))[0];
  if (!tr) return;
  const rel = angDiff(ac.hdg, tr.brg);
  // летим почти на источник или от него — пеленг почти не меняется
  if (Math.abs(rel) > 35 && Math.abs(rel) < 145) return;
  const turn = (Math.abs(rel) < 90 ? -Math.sign(rel || 1) : Math.sign(rel || 1)) * (Math.abs(rel) < 8 || Math.abs(rel) > 172 ? 20 : 12);
  agent._geoLast = G.t;
  const newHdg = norm360(ac.hdg + turn);
  const deg = Math.abs(turn);
  agent.propose({
    id: `geo${tr.id}`, area: 'sens',
    text: `Я получил новый разведывательный сигнал — ${tr.id}, ${tr.band}-диапазон. Летим почти на него, пеленг не меняется. Предлагаю изменить курс на ${deg} ${deg < 5 ? 'градуса' : 'градусов'} ${turn > 0 ? 'вправо' : 'влево'}, чтобы сохранить оптимальную позицию для засечки.`,
    accept: () => { ac.tempHeading(newHdg, 150, () => agent.say('База пеленгования набрана, возвращаюсь к прежнему режиму.', 0)); S.focus = tr; agent.say(`Курс ${fmtHdg(newHdg)}. Анализатор на ${tr.id}.`, 1); },
    decline: () => agent.say('Как скажешь. Засечка будет дольше.', 0),
    timeout: 25, def: agent.control.flight === 'ai' ? 'accept' : 'decline',
  });
}

export { TrendMonitor, clamp, dist, rnd, pickOne };
