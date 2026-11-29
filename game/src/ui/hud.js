// Полётный интерфейс поверх кабины.
import { fmtClock, fmtHdg, fmtInt, clamp, dist, pickOne, sectorName, bearing } from '../core/util.js';
import { isEnemy } from '../world/world.js';
import { SCALES } from '../sim/game.js';
import { MapStation, IntelStation, SysStation, CommsStation, FlightStation, DefenseStation } from './stations.js';
import { LEVELS } from '../sim/airframe.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

export class Hud {
  constructor(app) {
    this.app = app;
    this.el = $('hud');
    this.subs = $('subs');
    this.stationEl = $('station');
    this.station = null;
    this.decEls = new Map();
    this.sugT = 0;
    this.upT = 0;
    this.bind();
  }

  bind() {
    const app = this.app;
    $('tb-time').onclick = () => {
      const G = this.G; if (!G) return;
      const i = SCALES.indexOf(G.timeScale);
      const danger = G.combat.threatToUs().length || G.sensors.rwr.some((r) => r.lock) || G.decisions.length;
      let n = SCALES[(i + 1) % SCALES.length];
      if (danger) n = 1;
      G.timeScale = n;
      app.audio.ui();
    };
    document.querySelectorAll('.tbtn[data-station]').forEach((b) => (b.onclick = () => this.toggleStation(b.dataset.station)));
    $('tb-view').onclick = () => { const cp = app.cockpit; cp.setView(cp.view === 'out' ? 'in' : 'out'); $('tb-view').textContent = cp.view === 'out' ? 'В кабину' : 'Снаружи'; $('tb-view').classList.toggle('on', cp.view === 'out'); app.audio.ui(); };
    $('btn-menu').onclick = () => app.pauseMenu();
    $('st-close').onclick = () => this.closeStation();
    // чат
    const inp = $('chat-in');
    const send = () => {
      const t = inp.value.trim();
      if (!t || !this.G) return;
      this.sendTo(t);
      inp.value = '';
      app.audio.ui();
    };
    $('chat-send').onclick = send;
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { send(); inp.blur(); } e.stopPropagation(); });
    inp.addEventListener('focus', () => { $('chatbar').classList.add('top'); this.focused = true; this.sugT = 0; });
    inp.addEventListener('blur', () => setTimeout(() => { $('chatbar').classList.remove('top'); this.focused = false; this.sugT = 0; }, 250));
    $('chan').onchange = () => { if (this.G) { const v = $('chan').value; this.G.comms.channel = v === 'auto' || v.startsWith('crew:') ? 'copilot' : v; } };
    $('chat-mic').onclick = () => {
      if (window.AndroidBridge?.startVoiceInput) { window.AndroidBridge.startVoiceInput(); return; }
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) { this.G?.comms.system('Голосовой ввод недоступен'); return; }
      const r = new SR(); r.lang = 'ru-RU'; r.onresult = (e) => window.onVoiceResult(e.results[0][0].transcript, ''); r.start();
    };
    window.onVoiceResult = (text, err) => {
      if (err) { this.G?.comms.system(err); return; }
      if (text && this.G) { $('chat-in').value = ''; this.sendTo(text); }
    };
    // автопилот
    $('fc-toggle').onclick = () => this.openStation('flight');
    $('crew').onclick = () => this.openStation('comms', { tab: 'crews' });
    document.querySelectorAll('[data-ap]').forEach((b) => (b.onclick = () => {
      const ac = this.G.ac, m = b.dataset.ap;
      if (m === 'ORBIT') ac.orbitAt(ac.x, ac.y, 20, 1);
      else if (m === 'HDG') { ac.ap.mode = 'HDG'; ac.ap.hdg = Math.round(ac.hdg); }
      else if (m === 'NAV') ac.ap.mode = ac.currentWp() ? 'NAV' : 'HDG';
      else ac.ap.mode = 'MAN';
      this.G.crew.control.flight = 'player';
      app.audio.ui();
    }));
    document.querySelectorAll('[data-hdg]').forEach((b) => (b.onclick = () => { const ap = this.G.ac.ap; if (ap.mode !== 'HDG') { ap.mode = 'HDG'; ap.hdg = Math.round(this.G.ac.hdg); } ap.hdg = (ap.hdg + +b.dataset.hdg + 360) % 360; app.audio.ui(); }));
    document.querySelectorAll('[data-alt]').forEach((b) => (b.onclick = () => { const ac = this.G.ac; ac.ap.alt = clamp(ac.ap.alt + +b.dataset.alt, 3000, ac.ceilingFt()); ac.ap.altLocked = true; app.audio.ui(); }));
    document.querySelectorAll('[data-mach]').forEach((b) => (b.onclick = () => { const ap = this.G.ac.ap; ap.dash = false; ap.mach = clamp(ap.mach + +b.dataset.mach, 0.5, 0.92); app.audio.ui(); }));
    $('fc-dash').onclick = () => { const ap = this.G.ac.ap; ap.dash = !ap.dash; app.audio.ui(); };
    // ручка управления
    const stick = $('stick'), knob = $('stick-knob');
    let sid = null;
    const setStick = (e) => {
      const r = stick.getBoundingClientRect();
      const t = [...e.changedTouches || [e]].find((x) => (x.identifier ?? 0) === sid) || (e.changedTouches || [e])[0];
      const x = clamp((t.clientX - r.left - r.width / 2) / (r.width / 2), -1, 1), y = clamp((t.clientY - r.top - r.height / 2) / (r.height / 2), -1, 1);
      this.G.ac.manual.roll = x; this.G.ac.manual.pitch = -y;
      knob.style.left = `${45 + x * 45}px`; knob.style.top = `${45 + y * 45}px`;
    };
    stick.addEventListener('pointerdown', (e) => { sid = e.pointerId; stick.setPointerCapture(e.pointerId); setStick(e); e.stopPropagation(); });
    stick.addEventListener('pointermove', (e) => { if (sid === e.pointerId) setStick(e); });
    const rel = () => { sid = null; if (this.G) { this.G.ac.manual.roll = 0; this.G.ac.manual.pitch = 0; } knob.style.left = '45px'; knob.style.top = '45px'; };
    stick.addEventListener('pointerup', rel); stick.addEventListener('pointercancel', rel);
    $('thr').oninput = (e) => { if (this.G) this.G.ac.throttle = +e.target.value / 100; };
  }

  // канал «Ильина» и т.п. — это обращение к конкретному члену экипажа
  sendTo(text) {
    const v = $('chan').value;
    if (v.startsWith('crew:')) { const m = this.G.crew.by[v.slice(5)]; this.G.comms.send(`${m.name}, ${text}`, 'copilot'); return; }
    this.G.comms.send(text, v === 'auto' ? null : v);
  }

  start(G) {
    this.G = G;
    G.ui = { selected: null };
    this.subs.innerHTML = '';
    $('decisions').innerHTML = '';
    this.decEls.clear();
    this.el.classList.remove('hidden');
    $('tb-code').textContent = `«${G.mission.code}»`;
    const chan = $('chan');
    chan.innerHTML = '<option value="auto">Авто</option><option value="copilot">Экипаж</option>' + G.crew.ai.map((m) => `<option value="crew:${m.key}">${m.name}</option>`).join('') + G.allies.flights.map((f) => `<option value="${f.key}">${f.call}</option>`).join('') + '<option value="all">Всем</option><option value="command">Центр</option>';
    this.closeStation();
    $('fc-panel').classList.add('hidden');
    this.app.cockpit.setView('in'); $('tb-view').textContent = 'Снаружи'; $('tb-view').classList.remove('on');
    // порядок рабочих мест — по креслу: каждому первым его пост
    const role = G.crew.playerRole;
    this.role = role;
    const order = { pilot: ['flight', 'sys', 'map', 'def', 'intel', 'comms'], recon: ['intel', 'map', 'comms', 'def', 'sys', 'flight'], combat: ['def', 'map', 'comms', 'intel', 'sys', 'flight'] }[role];
    const box = $('tb-right');
    for (const k of order) box.insertBefore(box.querySelector(`[data-station="${k}"]`), $('btn-menu'));
    // органы управления самолётом — только в кресле пилота
    $('flightctl').classList.toggle('nopilot', role !== 'pilot');
    $('fc-toggle').textContent = role === 'pilot' ? 'Полёт' : `Самолёт ведёт ${G.crew.pilot.name}`;
    $('chat-in').placeholder = role === 'pilot' ? 'Экипажу: «Ильина, что в эфире?», «Гордеев, готовь защиту»…' : role === 'recon' ? 'Экипажу: «Ветров, курс 270», «Гордеев, что на СПО?»…' : 'Экипажу: «Ветров, уходи вправо», «Ильина, что за станция?»…';
    $('toasts').innerHTML = '';
    // всплывающие сообщения — только о том, что экипаж не произнёс вслух
    G.bus.on('autoAction', (ev) => { if (!ev.spoken) this.toast(ev); });
    G.bus.on('alert', (a) => { if (a.tier === 'semi' || a.tier === 'manual') this.toast({ text: a.text, level: a.level, tier: a.tier }); });
  }

  toast(ev) {
    const box = $('toasts');
    const d = document.createElement('div');
    d.className = `toast ${ev.level || ''}`;
    const tier = ev.tier === 'semi' ? 'РЕШЕНИЕ' : ev.tier === 'manual' ? 'ВРУЧНУЮ' : 'АВТО';
    d.innerHTML = `<span class="tier">${tier} ·</span>${esc(ev.text.length > 90 ? ev.text.slice(0, 88) + '…' : ev.text)}`;
    box.appendChild(d);
    while (box.children.length > 2) box.removeChild(box.firstChild);
    setTimeout(() => { d.style.opacity = '0'; }, 5000);
    setTimeout(() => d.remove(), 6200);
  }

  stop() { this.el.classList.add('hidden'); this.closeStation(); this.G = null; }

  // ---------- сообщения ----------
  onMsg(m) {
    const app = this.app, G = this.G;
    if (!G) return;
    const div = document.createElement('div');
    div.className = `sub ${m.kind}${m.role ? ' r-' + m.role : ''}${m.prio >= 3 ? ' prio3' : ''}`;
    const who = m.kind === 'player' ? `Вы → ${m.to}` : m.to ? `${m.from} → ${m.to}` : m.from;
    div.innerHTML = `<span class="who">${esc(who)}</span>${esc(m.text)}`;
    this.subs.appendChild(div);
    while (this.subs.children.length > 3) this.subs.removeChild(this.subs.firstChild);
    const life = clamp(4000 + m.text.length * 55, 5000, 14000);
    setTimeout(() => div.classList.add('fade'), life);
    setTimeout(() => div.remove(), life + 1300);
    // у каждого члена экипажа свой голос; автоматика поста — речевой информатор
    if (m.kind === 'crew') { app.audio.crew(); G.lastCrewAt = performance.now(); if (app.voice.enabled) app.voice.say(m.text, { flush: m.prio >= 3, pitch: m.voice?.pitch ?? 1, rate: m.voice?.rate ?? 1.05 }); }
    else if (m.kind === 'station' && m.prio >= 2) { app.audio.crew(); if (app.voice.enabled) app.voice.say(m.text, { flush: m.prio >= 3, pitch: 0.62, rate: 1.18 }); }
    else if (m.kind === 'radio' || m.kind === 'command') {
      app.audio.radioIn();
      if (app.settings.radioVoice && app.voice.enabled) app.voice.say(`${m.from}. ${m.text}`, { pitch: m.from.startsWith('Гром') ? 1.05 : m.from === 'Око' ? 0.85 : 1.12, rate: 1.15 });
    }
    if (this.station?.onMsg) this.station.onMsg(m);
    if (!this.station || this.station.name !== 'comms') { const b = $('unread'); b.textContent = G.comms.unread > 99 ? '99+' : String(G.comms.unread); b.classList.toggle('hidden', !G.comms.unread); }
    if (m.prio >= 3) window.AndroidBridge?.vibrate?.(120);
  }

  // ---------- станции ----------
  toggleStation(name) {
    if (this.station && this.station.name === name) { this.closeStation(); return; }
    this.openStation(name);
  }
  openStation(name, opt) {
    this.closeStation();
    const S = { map: MapStation, intel: IntelStation, sys: SysStation, comms: CommsStation, flight: FlightStation, def: DefenseStation }[name];
    this.station = new S(this.app, this.G, opt);
    this.station.name = name;
    this.stationEl.classList.remove('hidden');
    $('st-tabs').innerHTML = '';
    $('st-body').innerHTML = '';
    this.station.mount($('st-tabs'), $('st-body'));
    document.querySelectorAll('.tbtn[data-station]').forEach((b) => b.classList.toggle('on', b.dataset.station === name));
    if (name === 'comms') { this.G.comms.unread = 0; $('unread').classList.add('hidden'); }
    this.app.audio.ui();
  }
  closeStation() {
    if (this.station?.destroy) this.station.destroy();
    this.station = null;
    this.stationEl.classList.add('hidden');
    document.querySelectorAll('.tbtn[data-station]').forEach((b) => b.classList.remove('on'));
  }

  // ---------- решения ----------
  renderDecisions() {
    const G = this.G;
    const box = $('decisions');
    const live = new Set([...G.decisions, ...G.proposals]);
    for (const p of G.proposals.slice(-1)) {
      let el = this.decEls.get(p);
      if (!el) {
        el = document.createElement('div');
        el.className = 'dec prop';
        const mine = p.fromRole === G.crew.playerRole;
        el.innerHTML = `<h4>${esc(mine ? `Автоматика поста · ${G.crew.me.short.toLowerCase()}` : `${p.from || 'Экипаж'} предлагает`)}</h4><p>${esc(p.text)}</p><div class="opts"><button class="chip primary" data-y="1">Да</button><button class="chip" data-y="0">Нет</button></div><div class="timer"></div>`;
        el.querySelectorAll('button').forEach((b) => (b.onclick = () => { G.resolveProposal(p, b.dataset.y === '1'); this.app.audio.ui(); }));
        box.prepend(el);
        this.decEls.set(p, el);
        this.app.audio.decision();
      }
      el.querySelector('.timer').style.width = `${clamp(p.left / (p.timeout || 25), 0, 1) * 100}%`;
    }
    for (const [d, el] of this.decEls) if (!live.has(d)) { el.remove(); this.decEls.delete(d); }
    for (const d of G.decisions.slice(-2)) {
      let el = this.decEls.get(d);
      if (!el) {
        el = document.createElement('div');
        el.className = 'dec';
        el.innerHTML = `<h4>${esc(d.title)}</h4><p>${esc(d.text)}</p><div class="opts">${d.options.map((o, i) => `<button class="chip${i === (d.def ?? 0) ? ' primary' : ''}" data-i="${i}">${esc(o.label)}</button>`).join('')}</div><div class="timer"></div>`;
        el.querySelectorAll('button').forEach((b) => (b.onclick = () => { G.resolveDecision(d, +b.dataset.i); this.app.audio.ui(); }));
        box.appendChild(el);
        this.decEls.set(d, el);
        this.app.audio.decision();
        window.AndroidBridge?.vibrate?.(40);
      }
      el.querySelector('.timer').style.width = `${clamp(d.left / (d.timeout || 30), 0, 1) * 100}%`;
    }
  }

  // ---------- полоса экипажа: трое и что каждый сейчас делает ----------
  renderCrew() {
    const G = this.G, crew = G.crew;
    const L = G.airframe.level;
    const lvlCol = ['var(--g)', 'var(--a)', 'var(--a)', 'var(--r)', 'var(--r)'][L];
    const now = G.t;
    const rows = crew.members.map((m) => {
      const talk = !m.isPlayer && now - (m.activity.talkT ?? -99) < 4;
      const act = m.isPlayer ? `вы · ${crew.delegated(m.key) ? 'рутина на автоматике' : 'рутина вручную'}` : m.activity.text;
      return `<div class="cr-row r-${m.key}${m.isPlayer ? ' me' : ''}"><span class="cr-tag">${m.short}</span><span class="cr-nm">${m.isPlayer ? 'ВЫ' : m.name}${talk ? ' <i class="talk">●</i>' : ''}</span><span class="cr-act">${esc(act)}</span></div>`;
    }).join('');
    const html = `<div class="cr-head">ЭКИПАЖ<span class="lvl" style="color:${lvlCol}">${LEVELS[L]}</span></div>${rows}<div class="cr-duty">${esc(crew.pic.view(crew.playerRole))}</div>`;
    const el = $('crew');
    if (el.dataset.h !== html) { el.innerHTML = html; el.dataset.h = html; el.style.borderLeftColor = lvlCol; }
    const warn = G.sys.cautions().some((c) => c.lvl === 'W' || c.lvl === 'C');
    $('sysbadge').classList.toggle('hidden', !warn);
    $('defbadge').classList.toggle('hidden', crew.pic.level < 3);
  }

  // ---------- подсказки фраз ----------
  suggestions() {
    const G = this.G, ac = G.ac;
    const out = [];
    const pend = G.allies.flights.find((f) => f.pending && !f.lost);
    if (pend) out.push(`${pend.call}, разрешаю`, `${pend.call}, отставить`);
    if (G.airframe.level >= 2) out.push('Что с самолётом?', 'Садимся на ближайший аэродром');
    if (!G.sys.nominal()) out.push('Проверь состояние систем');
    const lock = G.sensors.rwr.some((r) => r.lock), msl = G.combat.threatToUs().length;
    const role = G.crew.playerRole;
    if (msl) out.push(role === 'pilot' ? 'Ловушки!' : 'Ветров, уклоняйся!', 'Ловушки!');
    if (lock) out.push(role === 'combat' ? 'Включи РЭП' : 'Гордеев, РЭП!', role === 'pilot' ? 'Гордеев, что за станция?' : 'Ветров, уходи из луча');
    if (G.crew.pic.level >= 2 && role !== 'combat') out.push('Гордеев, готовь защиту');
    if (role === 'combat' && G.sensors.tracks.some((t) => t.active && t.type === 'fc')) out.push('Настрой РЭП под эту станцию', 'Ильина, что за станция?');
    if (role === 'combat' && G.sys.defense.towed.state === 'stowed' && isEnemy(ac.x, ac.y)) out.push('Выпусти буксируемую ловушку');
    const threats = [...G.allies.picture.values()].filter((p) => (p.a.type === 'fighter' || p.a.type === 'hunter') && dist(p.x, p.y, ac.x, ac.y) < 150);
    const lead = G.allies.alive().find((f) => f.role === 'fighter' && f.def.lead);
    if (threats.length && lead) {
      out.push(`${lead.call}, не вступайте в бой, просто не дайте им приблизиться к нам`);
      out.push(`${lead.call}, держите дистанцию и следите за ними`);
    }
    if (lead && !threats.length) out.push(`${lead.call}, что у вас по ${sectorName(ac.hdg).replace(/ый$/, 'ому').replace(/ий$/, 'ему')} сектору?`);
    const tr = G.sensors.mostInteresting();
    if (tr && (!tr.fix || tr.fix.errMaj > 2)) out.push(role === 'recon' ? 'Ветров, нужна база — дай 20 вправо' : 'Ильина, что за сигнал?', 'Запеленгуй источник');
    if (role === 'pilot' && G.crew.control.flight !== 'ai') out.push('Держи курс по маршруту');
    if (role !== 'pilot') out.push('Ветров, набери 5 тысяч');
    if (G.intel.unreported().length > 2) out.push('Передай данные через «Око»');
    if (isEnemy(ac.x, ac.y)) out.push('Нас засекли?', 'Подготовь самолёт к уходу из района');
    else if (G.ac.wp === 0) out.push('Набери высоту до 60 тысяч');
    if (G.crew.egressing) out.push('Сколько топлива?');
    out.push('Экипаж, проверка систем');
    const uniq = [...new Set(out)].slice(0, 6);
    // подсказки — только когда игрок пишет или ждут его ответа
    this.el.classList.toggle('sugg', !!(this.focused || pend || msl));
    const box = $('suggest');
    const html = uniq.map((s) => `<button class="chip">${esc(s)}</button>`).join('');
    if (box.dataset.h !== html) {
      box.innerHTML = html;
      box.dataset.h = html;
      box.querySelectorAll('button').forEach((b) => (b.onclick = () => { this.G.comms.send(b.textContent, null); this.app.audio.ui(); }));
    }
  }

  update(dt) {
    const G = this.G;
    if (!G) return;
    const ac = G.ac;
    this.upT -= dt;
    if (this.upT <= 0) {
      this.upT = 0.25;
      $('tb-clock').textContent = fmtClock(G.weather.clock);
      $('tb-time').textContent = `×${G.timeScale}`;
      $('tb-time').classList.toggle('on', G.timeScale > 1);
      const mode = ac.phase === 'takeoff' ? (ac.to?.stage === 'hold' ? 'НА ПОЛОСЕ' : 'ВЗЛЁТ') : ac.ap.mode === 'MAN' ? 'РУЧН' : { NAV: 'МАРШРУТ', HDG: 'КУРС', ORBIT: 'ВИРАЖ', EVADE: 'МАНЁВР', TO: 'ВЗЛЁТ' }[ac.ap.mode];
      $('tb-flight').textContent = ac.phase === 'takeoff' ? `${mode} · ${fmtHdg(ac.hdg)}° · ${Math.round(ac.mach * 340 * 1.944)} уз · ${fmtInt(Math.max(0, Math.round(ac.altFt - 17)))} фт` : `${mode} · ${fmtHdg(ac.hdg)}° · ${fmtInt(Math.round(ac.altFt / 100) * 100)} фт · M${ac.mach.toFixed(2)}${isEnemy(ac.x, ac.y) ? ' · ТЕРРИТОРИЯ ПРОТИВНИКА' : ''}`;
      $('fc-hdg').textContent = `${fmtHdg(ac.ap.mode === 'HDG' ? ac.ap.hdg : ac.hdg)}°`;
      $('fc-alt').textContent = fmtInt(Math.round(ac.ap.alt / 100) * 100);
      $('fc-mach').textContent = ac.ap.dash ? 'DASH' : ac.ap.mach.toFixed(2);
      $('fc-dash').classList.toggle('on', !!ac.ap.dash);
      document.querySelectorAll('[data-ap]').forEach((b) => b.classList.toggle('on', b.dataset.ap === ac.ap.mode));
      const man = ac.ap.mode === 'MAN';
      $('stick').classList.toggle('hidden', !man || this.role !== 'pilot');
      $('fc-toggle').textContent = this.role !== 'pilot' ? `Самолёт ведёт ${G.crew.pilot.name}` : G.crew.control.flight === 'ai' ? 'Полёт · автопилот' : 'Полёт';
      $('throttle').classList.toggle('hidden', !man || this.role !== 'pilot');
      // тревоги
      const msl = G.combat.threatToUs().length, lock = G.sensors.rwr.some((r) => r.lock);
      const al = $('alert');
      const fire = G.sys.eng.some((e) => e.fire);
      const txt = msl ? 'ПУСК РАКЕТЫ' : lock ? 'ЗАХВАТ' : fire ? 'ПОЖАР ДВИГАТЕЛЯ' : '';
      al.textContent = txt;
      al.classList.toggle('hidden', !txt);
      $('vignette').classList.toggle('red', !!(msl || fire));
      this.renderDecisions();
      this.renderCrew();
      this.sugT -= 0.25;
      if (this.sugT <= 0) { this.sugT = 2; this.suggestions(); }
    }
    if (this.station?.update) this.station.update(dt);
  }
}
