// Рабочие места: карта, разведка, защита, системы, полёт, связь.
import { drawTSD, drawImage, drawDMG as PAGES_DMG, C } from '../render/mfd.js';
import { dist, bearing, fmtHdg, fmtClock, clamp, fmtInt, plural, angDiff, clockStr } from '../core/util.js';
import { KINDS } from '../sim/catalog.js';
import { SENSOR_NAMES } from '../sim/intel.js';
import { GROUP_NAMES } from '../sim/systems.js';
import { CREW_DEFS, describeDirective } from '../sim/allies.js';
import { crewTrustText } from '../sim/career.js';

const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const h = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstChild; };

class Base {
  constructor(app, G, opt) { this.app = app; this.G = G; this.opt = opt || {}; this.tab = this.opt.tab || null; this.t = 0; }
  tabs(el, list) {
    this.tabEl = el;
    el.innerHTML = list.map(([id, n]) => `<button class="chip${id === this.tab ? ' on' : ''}" data-t="${id}">${n}</button>`).join('');
    el.querySelectorAll('button').forEach((b) => (b.onclick = () => { this.tab = b.dataset.t; el.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); this.renderTab(); this.app.audio.ui(); }));
  }
  say(text) { this.G.comms.send(text, 'copilot'); }
  result(r, okText) {
    if (r && r.ok === false) this.G.comms.system(`Не выполнено: ${r.why}`);
    else if (okText) this.G.comms.system(okText);
  }
}

// ---------------- КАРТА ----------------
export class MapStation extends Base {
  mount(tabs, body) {
    const G = this.G;
    this.range = 160;
    this.cx = G.ac.x; this.cy = G.ac.y; this.follow = true;
    this.sel = null;
    tabs.innerHTML = '<span class="mono dim" style="padding:4px 6px">ТАКТИЧЕСКАЯ КАРТА</span>';
    body.innerHTML = `<div class="st-map"><canvas></canvas>
      <div class="map-tools"><button class="chip" data-z="-1">−</button><button class="chip" data-z="1">+</button><button class="chip" data-f="1">◎ На нас</button><button class="chip" data-route="1">Маршрут: к цели</button><button class="chip" data-home="1">Отход</button></div>
      <div class="map-act hidden"></div></div>`;
    this.cv = body.querySelector('canvas');
    this.act = body.querySelector('.map-act');
    body.querySelectorAll('[data-z]').forEach((b) => (b.onclick = () => { this.range = clamp(this.range * (b.dataset.z > 0 ? 0.6 : 1.6), 20, 700); }));
    body.querySelector('[data-f]').onclick = () => { this.follow = true; };
    body.querySelector('[data-route]').onclick = () => { this.say('Иди к цели, в район задания'); };
    body.querySelector('[data-home]').onclick = () => { this.say('Подготовь самолёт к уходу из района'); };
    this.bindGestures();
  }
  bindGestures() {
    const cv = this.cv;
    const pts = new Map();
    let moved = 0, start = null, pinch0 = null;
    cv.addEventListener('pointerdown', (e) => { cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); moved = 0; start = { x: e.clientX, y: e.clientY }; if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch0 = { d: Math.hypot(a.x - b.x, a.y - b.y), r: this.range }; } });
    cv.addEventListener('pointermove', (e) => {
      const p = pts.get(e.pointerId); if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      if (pts.size === 2 && pinch0) { const [a, b] = [...pts.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y); this.range = clamp(pinch0.r * pinch0.d / Math.max(20, d), 20, 700); moved = 99; return; }
      moved += Math.abs(dx) + Math.abs(dy);
      if (moved > 8) { this.follow = false; const k = this.range / (cv.clientHeight * 0.46); this.cx -= dx * k; this.cy += dy * k; }
    });
    const up = (e) => {
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch0 = null;
      if (moved < 8 && start) this.tap(start.x, start.y);
      start = null;
    };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', (e) => pts.delete(e.pointerId));
    cv.addEventListener('wheel', (e) => { this.range = clamp(this.range * (e.deltaY > 0 ? 1.15 : 0.87), 20, 700); e.preventDefault(); }, { passive: false });
  }
  toWorld(px, py) {
    const r = this.cv.getBoundingClientRect();
    const k = this.range / (r.height * 0.46);
    return { x: this.cx + (px - r.left - r.width / 2) * k, y: this.cy - (py - r.top - r.height / 2) * k };
  }
  tap(px, py) {
    const G = this.G;
    const p = this.toWorld(px, py);
    const tol = this.range * 0.06;
    let best = null, bd = tol;
    for (const c of G.intel.contacts) { const d = dist(c.x, c.y, p.x, p.y); if (d < bd) { bd = d; best = c; } }
    this.sel = best ? { c: best } : { p };
    G.ui.selected = best || null;
    this.renderAct();
    this.app.audio.ui();
  }
  renderAct() {
    const G = this.G, s = this.sel;
    if (!s) { this.act.classList.add('hidden'); return; }
    this.act.classList.remove('hidden');
    const ac = G.ac;
    if (s.c) {
      const c = s.c;
      const d = dist(ac.x, ac.y, c.x, c.y);
      this.act.innerHTML = `<div class="ttl">${esc(c.id)} · ${esc(G.intel.label(c))} · ±${c.err.toFixed(1)} км · ${Math.round(d)} км · ${Math.round(c.conf * 100)}%</div>
        <button class="chip" data-a="lorop">Камера</button><button class="chip" data-a="flir">Тепловизор</button><button class="chip warn" data-a="sar">РСА (излучение)</button>
        <button class="chip" data-a="watch">Наблюдать</button><button class="chip" data-a="tri">Засечка</button><button class="chip" data-a="decoy">Ложная</button><button class="chip" data-a="real">Настоящая</button><button class="chip" data-a="orbit">Вираж вокруг</button><button class="chip" data-a="go">Лететь сюда</button>`;
    } else {
      this.act.innerHTML = `<div class="ttl">Точка ${esc(G.world.placeName(s.p.x, s.p.y))} · ${Math.round(dist(ac.x, ac.y, s.p.x, s.p.y))} км · пеленг ${fmtHdg(bearing(ac.x, ac.y, s.p.x, s.p.y))}</div>
        <button class="chip" data-a="go">Лететь сюда</button><button class="chip" data-a="orbit">Вираж здесь</button><button class="chip" data-a="lorop">Камера сюда</button><button class="chip warn" data-a="sar">РСА сюда</button><button class="chip" data-a="inv">Сокол — осмотреть</button><button class="chip" data-a="clr">Сброс маршрута</button>`;
    }
    this.act.querySelectorAll('button').forEach((b) => (b.onclick = () => this.action(b.dataset.a)));
  }
  action(a) {
    const G = this.G, s = this.sel, ac = G.ac;
    const tgt = s.c || s.p;
    const S = G.sensors;
    const name = s.c ? s.c.id : 'точку';
    switch (a) {
      case 'lorop': {
        const d = dist(ac.x, ac.y, tgt.x, tgt.y);
        const type = d < S.rangeOf('eo') ? 'eo' : 'lorop';
        const q = G.weather.opticalQuality(ac.x, ac.y, ac.altFt, tgt.x, tgt.y);
        if (q < 0.3) G.comms.system('Оптика: видимость плохая (ночь или облака) — лучше тепловизор.');
        this.result(S.startTask(type, tgt.x, tgt.y, s.c || null, 'player'), `Камера на ${name}.`);
        break;
      }
      case 'flir': this.result(S.startTask('flir', tgt.x, tgt.y, s.c || null, 'player'), `Тепловизор на ${name}.`); break;
      case 'sar':
        if (G.sys.emcon >= 2) { G.comms.system('Радиомолчание: РСА запрещена. Снимите ограничение в «Системах».'); break; }
        this.result(S.startTask('sar', tgt.x, tgt.y, s.c || null, 'player'), `РСА по ${name}. Мы излучаем.`); break;
      case 'watch': if (s.c) { S.setWatch(s.c); G.comms.system(`${s.c.id} на постоянном наблюдении.`); } break;
      case 'tri': this.say(`Запеленгуй ${s.c.id}`); break;
      case 'decoy': G.intel.mark(s.c, 'decoy'); G.comms.system(`${s.c.id} помечен как ложная цель.`); this.renderAct(); break;
      case 'real': G.intel.mark(s.c, 'real'); G.comms.system(`${s.c.id} помечен как настоящий объект.`); this.renderAct(); break;
      case 'orbit': ac.orbitAt(tgt.x, tgt.y, s.c ? clamp(dist(ac.x, ac.y, tgt.x, tgt.y), 25, 80) : 20, 1); G.comms.system('Встаём в вираж.'); break;
      case 'go': ac.directTo(tgt.x, tgt.y, s.c ? s.c.id : 'ТОЧКА'); G.comms.system(`Курс на ${name}.`); break;
      case 'clr': ac.setRoute([]); ac.orbitAt(ac.x, ac.y, 20, 1); break;
      case 'inv': {
        const lead = G.allies.alive().find((f) => f.role === 'fighter');
        if (lead) G.comms.send(`${lead.call}, осмотри район азимут ${Math.round(bearing(ac.x, ac.y, tgt.x, tgt.y))} ${Math.round(dist(ac.x, ac.y, tgt.x, tgt.y))} км`, lead.key);
        break;
      }
      default: break;
    }
    this.app.audio.ui();
  }
  update() {
    const G = this.G;
    const cv = this.cv;
    const r = cv.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (cv.width !== Math.round(r.width * dpr)) { cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr); }
    const ctx = cv.getContext('2d');
    if (this.follow) { this.cx = G.ac.x; this.cy = G.ac.y; }
    drawTSD(ctx, G, cv.width, cv.height, this.range, { north: true, full: true, view: { x: this.cx, y: this.cy }, fs: 12 * dpr });
    ctx.fillStyle = C.g2; ctx.font = `600 ${12 * dpr}px monospace`; ctx.textAlign = 'right'; ctx.fillText(`${Math.round(this.range)} км`, cv.width - 10 * dpr, cv.height - 12 * dpr);
    const k = (cv.height * 0.46) / this.range;
    if (this.sel?.p) { const sx = cv.width / 2 + (this.sel.p.x - this.cx) * k, sy = cv.height / 2 - (this.sel.p.y - this.cy) * k; ctx.strokeStyle = C.w; ctx.beginPath(); ctx.arc(sx, sy, 10, 0, Math.PI * 2); ctx.moveTo(sx - 16, sy); ctx.lineTo(sx + 16, sy); ctx.moveTo(sx, sy - 16); ctx.lineTo(sx, sy + 16); ctx.stroke(); }
    this.t -= 0.016;
    if (this.t <= 0 && this.sel?.c) { this.t = 1; this.renderAct(); }
  }
}

// ---------------- РАЗВЕДКА ----------------
export class IntelStation extends Base {
  mount(tabs, body) {
    this.body = body;
    this.tab = this.tab || 'mission';
    this.tabs(tabs, [['mission', 'Задание'], ['objects', 'Объекты'], ['signals', 'Сигналы'], ['images', 'Снимки'], ['comint', 'Перехват']]);
    this.renderTab();
  }
  renderTab() {
    this.selC = this.selC || null;
    this.body.innerHTML = '';
    this.lastHtml = {};
    this[`tab_${this.tab}`]();
  }
  update(dt) {
    this.t -= dt;
    if (this.t > 0) return;
    this.t = 0.6;
    this[`up_${this.tab}`]?.();
  }
  set(el, html) { if (this.lastHtml[el.dataset.k || 'x'] === html) return; this.lastHtml[el.dataset.k || 'x'] = html; el.innerHTML = html; }

  // --- задание ---
  tab_mission() {
    this.body.innerHTML = '<div class="st-col detail" data-k="m"></div>';
    this.up_mission();
  }
  up_mission() {
    const G = this.G, m = G.mission;
    const el = this.body.firstChild;
    const objs = m.objectives.map((o) => { const r = o.check(G); return `<div class="obj ${r.done ? 'done' : r.fail ? 'fail' : 'no'}"><span class="st">${r.done ? '✔' : r.fail ? '✘' : '○'}</span><span>${esc(o.text)}${r.detail ? ` <span class="dim">(${esc(r.detail)})</span>` : ''}</span></div>`; }).join('');
    const un = G.intel.unreported().length;
    const relay = G.intel.relayAvailable();
    const tx = G.intel.pendingTx;
    let concl = '';
    if (m.conclusions) concl = `<h5>Вывод для доклада</h5><div class="btns">${m.conclusions.map((c) => `<button class="chip${G.conclusion === c.id ? ' on' : ''}" data-c="${c.id}">${esc(c.label)}</button>`).join('')}</div>`;
    const html = `<h3>${esc(m.title)} — «${esc(m.code)}»</h3>
      <div class="dim" style="font-size:12.5px">${esc(m.stageName)} · район: ${esc(G.world.placeName(m.aoi.x, m.aoi.y))}${m.timeLimit ? ` · срок: ${Math.max(0, Math.round((m.timeLimit - G.t) / 60))} мин` : ''}</div>
      <h5>Цели</h5>${objs}${concl}
      <h5>Доклад командованию</h5>
      <div style="font-size:13px">Непереданных записей: <b>${un}</b>${tx ? ` · идёт передача (${tx.method === 'satcom' ? 'спутник' : 'через «Око»'}) ${Math.round(tx.t)} с` : ''}</div>
      <div class="btns"><button class="chip${relay ? ' primary' : ''}" data-tx="relay" ${relay ? '' : 'disabled'}>Через «Око» (узкий луч)</button><button class="chip warn" data-tx="satcom">По спутнику (всплеск излучения)</button></div>
      <div class="dim" style="font-size:12px">${relay ? '«Око» в зоне прямой связи — передача почти не демаскирует.' : 'ДРЛО вне прямой видимости — только спутник или доставка на базу при посадке.'}</div>
      <h5>Подсказка</h5><div class="brief"><p class="hint">${esc(m.hint || '')}</p></div>`;
    if (this.lastHtml.m === html) return;
    this.lastHtml.m = html;
    el.innerHTML = html;
    el.querySelectorAll('[data-tx]').forEach((b) => (b.onclick = () => { const r = G.intel.startReport(b.dataset.tx); this.result(r); this.app.audio.ui(); }));
    el.querySelectorAll('[data-c]').forEach((b) => (b.onclick = () => { G.conclusion = b.dataset.c; this.lastHtml.m = null; this.up_mission(); this.app.audio.ui(); }));
  }

  // --- объекты ---
  tab_objects() {
    this.body.innerHTML = '<div class="st-col list" data-k="l"></div><div class="st-col detail" data-k="d"></div>';
    this.up_objects();
  }
  sortedContacts() {
    const G = this.G, a = G.mission.aoi;
    return G.intel.contacts.filter((c) => !c.dropped).sort((x, y) => {
      const sx = (dist(x.x, x.y, a.x, a.y) < a.r * 1.5 ? -1000 : 0) + (G.intel.threatOf(x) ? -300 : 0) - x.last * 0.01;
      const sy = (dist(y.x, y.y, a.x, a.y) < a.r * 1.5 ? -1000 : 0) + (G.intel.threatOf(y) ? -300 : 0) - y.last * 0.01;
      return sx - sy;
    });
  }
  up_objects() {
    const G = this.G;
    const [L, D] = this.body.children;
    const list = this.sortedContacts();
    if (!this.selC && list.length) this.selC = list[0];
    const lh = list.map((c) => {
      const th = G.intel.threatOf(c), dec = c.best === 'decoy' || c.mark === 'decoy';
      return `<div class="row${c === this.selC ? ' sel' : ''}${dec ? ' decoy' : th ? ' threat' : c.confirmed ? ' conf' : ''}" data-id="${c.id}"><div class="t1"><span>${c.id} ${esc(G.intel.short(c))}</span><span>±${c.err < 10 ? c.err.toFixed(1) : Math.round(c.err)} км</span></div><div class="t2">${esc(G.intel.label(c))} · ${Object.keys(c.src).map((s) => SENSOR_NAMES[s]).join(', ')}${c.reported ? ' · ✓ передан' : ''}${c.isNew && G.mission.type === 'change' ? ' · НОВЫЙ' : ''}</div><div class="bar"><i style="width:${Math.round(c.conf * 100)}%"></i></div></div>`;
    }).join('') || '<div class="dim" style="padding:8px">Пока ничего. Пассивная РТР и радиоперехват работают — данные появятся.</div>';
    if (this.lastHtml.l !== lh) {
      this.lastHtml.l = lh; L.innerHTML = lh;
      L.querySelectorAll('.row').forEach((r) => (r.onclick = () => { this.selC = G.intel.contacts.find((c) => c.id === r.dataset.id); G.ui.selected = this.selC; this.lastHtml.l = null; this.lastHtml.d = null; this.up_objects(); this.app.audio.ui(); }));
    }
    const c = this.selC;
    if (!c) { D.innerHTML = ''; return; }
    const ac = G.ac;
    const d = dist(ac.x, ac.y, c.x, c.y);
    const cands = Object.entries(c.scores).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${KINDS[k]?.short || k} ${Math.round((v / Object.values(c.scores).reduce((s, x) => s + x, 0)) * 100)}%`).join(' · ');
    const ev = c.ev.slice().reverse().map((e) => `<div class="ev"><b>${fmtClock(e.clock)} ${SENSOR_NAMES[e.s]}</b>${esc(e.text)}${e.n > 1 ? ` <span class="dim">×${e.n}</span>` : ''}</div>`).join('');
    const act = c.activity.slice().reverse().map((a) => `<div class="ev"><b>${fmtClock(a.clock)}</b>${esc(a.text)}</div>`).join('');
    const S = G.sensors;
    const dh = `<h3>${c.id} — ${esc(G.intel.label(c))}</h3>
      <div class="kv"><span class="k">Уверенность</span><span>${Math.round(c.conf * 100)}% ${c.confirmed ? '· подтверждён' : ''}${c.mark ? ` · отмечен: ${c.mark === 'decoy' ? 'ложная' : 'настоящий'}` : ''}</span>
      <span class="k">Кандидаты</span><span>${esc(cands || '—')}</span>
      <span class="k">Координаты</span><span>${esc(c.place)} · ±${c.err.toFixed(2)} км</span>
      <span class="k">От нас</span><span>${Math.round(d)} км, пеленг ${fmtHdg(bearing(ac.x, ac.y, c.x, c.y))}</span>
      <span class="k">Источники</span><span>${Object.keys(c.src).map((s) => SENSOR_NAMES[s]).join(', ')}</span>
      <span class="k">Дальности</span><span class="dim">ЛОРОП ${Math.round(S.rangeOf('lorop'))} · ТПВ ${Math.round(S.rangeOf('flir'))} · РСА ${S.rangeOf('sar')} км</span></div>
      <div class="btns"><button class="chip" data-a="lorop">Камера</button><button class="chip" data-a="flir">Тепловизор</button><button class="chip warn" data-a="sar">РСА</button><button class="chip" data-a="watch">${S.watch === c ? 'Наблюдение ✓' : 'Наблюдать'}</button><button class="chip" data-a="tri">Засечка</button><button class="chip" data-a="decoy">Ложная</button><button class="chip" data-a="real">Настоящая</button></div>
      ${act ? `<h5>Активность</h5>${act}` : ''}<h5>Данные</h5>${ev}`;
    if (this.lastHtml.d !== dh) {
      this.lastHtml.d = dh; D.innerHTML = dh;
      D.querySelectorAll('[data-a]').forEach((b) => (b.onclick = () => {
        const a = b.dataset.a;
        if (a === 'lorop') { const t = d < S.rangeOf('eo') ? 'eo' : 'lorop'; this.result(S.startTask(t, c.x, c.y, c, 'player'), `Камера на ${c.id}.`); }
        if (a === 'flir') this.result(S.startTask('flir', c.x, c.y, c, 'player'), `Тепловизор на ${c.id}.`);
        if (a === 'sar') { if (G.sys.emcon >= 2) G.comms.system('Радиомолчание: РСА запрещена.'); else this.result(S.startTask('sar', c.x, c.y, c, 'player'), `РСА по ${c.id}.`); }
        if (a === 'watch') { S.setWatch(S.watch === c ? null : c); }
        if (a === 'tri') this.say(`Запеленгуй ${c.id}`);
        if (a === 'decoy') G.intel.mark(c, 'decoy');
        if (a === 'real') G.intel.mark(c, 'real');
        this.lastHtml.d = null; this.up_objects(); this.app.audio.ui();
      }));
    }
  }

  // --- сигналы ---
  tab_signals() {
    this.body.innerHTML = '<div class="st-col list" data-k="sl"></div><div class="st-col detail" data-k="sd"></div>';
    this.up_signals();
  }
  up_signals() {
    const G = this.G, S = G.sensors;
    const [L, D] = this.body.children;
    const list = S.tracks.slice().sort((a, b) => (b.active - a.active) || (b.lastHeard - a.lastHeard));
    if (!this.selT && list.length) this.selT = list[0];
    const lh = list.slice(0, 60).map((t) => `<div class="row${t === this.selT ? ' sel' : ''}${t.air ? ' threat' : t.decoySusp > 0.5 ? ' decoy' : ''}" data-id="${t.id}"><div class="t1"><span>${t.id} ${t.band}${t === S.focus ? ' ◉' : ''}</span><span>${t.active ? fmtHdg(t.brg) + '°' : 'молчит'}</span></div><div class="t2">${esc(t.classText)}</div><div class="bar"><i style="width:${Math.round(t.progress * 100)}%"></i></div></div>`).join('') || '<div class="dim" style="padding:8px">Сигналов нет.</div>';
    if (this.lastHtml.sl !== lh) {
      this.lastHtml.sl = lh; L.innerHTML = lh;
      L.querySelectorAll('.row').forEach((r) => (r.onclick = () => { this.selT = S.tracks.find((t) => t.id === r.dataset.id); this.lastHtml.sl = null; this.lastHtml.sd = null; this.up_signals(); }));
    }
    const t = this.selT;
    if (!t) return;
    const c = G.intel.get(t.obj);
    const dh = `<h3>${t.id} — ${esc(t.classText)}</h3>
      <div class="kv"><span class="k">Диапазон</span><span>${t.band}${t.progress >= 0.25 ? `, ${t.f.toFixed(2)} ГГц` : ''}</span>
      <span class="k">ЧПИ</span><span>${t.prf ? t.prf + ' Гц' : t.progress >= 0.25 ? 'непрерывный/связь' : '—'}</span>
      <span class="k">Обзор</span><span>${t.scanM ? t.scanM.toFixed(1) + ' с' : '—'}</span>
      <span class="k">Тип</span><span>${t.type ? esc(t.classText) : 'не определён'}</span>
      <span class="k">Анализ</span><span>${Math.round(t.progress * 100)}%${S.focus === t ? ' · в фокусе' : ''}</span>
      <span class="k">Пеленг</span><span>${fmtHdg(t.brg)}° · линий: ${t.lines.length}</span>
      <span class="k">Засечка</span><span>${t.fix ? `±${t.fix.errMaj.toFixed(1)} км (разнос ${t.fix.spread.toFixed(0)}°)` : t.air ? 'воздушная цель' : 'нужна база пеленгования'}</span>
      <span class="k">Активность</span><span>${t.onTransitions} вкл/выкл · слышим ${Math.round(t.lastHeard - t.first)} с</span>
      <span class="k">Контакт</span><span>${c ? c.id : '—'}</span></div>
      <div class="btns"><button class="chip primary" data-a="focus">Анализатор на сигнал</button><button class="chip" data-a="tri">Построить базу пеленгования</button></div>
      <div class="dim" style="font-size:12px">Точность засечки растёт, когда линии пеленга расходятся: летите поперёк направления на источник, а не на него.</div>`;
    if (this.lastHtml.sd !== dh) {
      this.lastHtml.sd = dh; D.innerHTML = dh;
      D.querySelector('[data-a="focus"]').onclick = () => { S.focus = t; this.lastHtml.sd = null; this.up_signals(); this.app.audio.ui(); };
      D.querySelector('[data-a="tri"]').onclick = () => { S.focus = t; this.say(`Запеленгуй источник ${t.id}`); };
    }
  }

  // --- снимки ---
  tab_images() {
    const G = this.G;
    this.body.innerHTML = '<div class="st-col list" data-k="il"></div><div class="st-col detail imgbox"><canvas width="512" height="512"></canvas><div class="dim" style="font-size:12px;margin-top:6px">Рамки — объекты, выделенные автоанализом. Холодные объекты в тепловизоре — признак макета.</div></div>';
    this.selI = G.sensors.images[0] || null;
    this.up_images(true);
  }
  up_images(force) {
    const G = this.G;
    const [L, D] = this.body.children;
    const list = G.sensors.images;
    const lh = list.map((im, i) => `<div class="row${im === this.selI ? ' sel' : ''}" data-i="${i}"><div class="t1"><span>${{ sar: 'РСА', eo: 'ОПТИКА', lorop: 'ЛОРОП', flir: 'ТПВ' }[im.type]}</span><span>${Math.round((G.t - im.t) / 60)} мин назад</span></div><div class="t2">${im.found.length} ${plural(im.found.length, 'объект', 'объекта', 'объектов')} · качество ${Math.round(im.q * 100)}%</div></div>`).join('') || '<div class="dim" style="padding:8px">Снимков пока нет.</div>';
    if (this.lastHtml.il !== lh) {
      this.lastHtml.il = lh; L.innerHTML = lh;
      L.querySelectorAll('.row').forEach((r) => (r.onclick = () => { this.selI = list[+r.dataset.i]; this.lastHtml.il = null; this.up_images(true); }));
    }
    if (this.selI && (force || this.drawn !== this.selI)) { drawImage(D.querySelector('canvas').getContext('2d'), this.selI, 512, 512, G); this.drawn = this.selI; }
  }

  // --- перехват ---
  tab_comint() {
    this.body.innerHTML = '<div class="st-col detail" data-k="ci"></div>';
    this.up_comint();
  }
  up_comint() {
    const G = this.G;
    const el = this.body.firstChild;
    const html = G.sensors.comintLog.slice().reverse().map((e) => `<div class="ev"><b>${fmtClock(e.clock)} ${fmtHdg(e.brg)}°</b>${esc(e.text)}</div>`).join('') || '<div class="dim">Эфир пока пуст.</div>';
    if (this.lastHtml.ci !== html) { this.lastHtml.ci = html; el.innerHTML = '<h3>Радиоперехват</h3>' + html; }
  }
}

// ---------------- СИСТЕМЫ ----------------
// Принцип: автоматика делает рутину (АВТО), при проблеме сообщает и предлагает
// решение (ПОЛУАВТО — карточки), вручную — только действительно важные действия.
const SUBS = [
  { id: 'engines', name: 'Двигатели', purpose: 'Тяга, генераторы, гидронасосы. FADEC держит температуру и вибрацию в пределах.' },
  { id: 'fuel', name: 'Топливо', purpose: '5 баков, подача, кольцевание, центровка. Топливо — ещё и теплоноситель.' },
  { id: 'electrical', name: 'Электрика', purpose: 'Шины Л/П и жизненно важная ESS. Генераторы, резервный генератор, ВСУ, аккумулятор.' },
  { id: 'hydraulics', name: 'Гидравлика', purpose: 'Контуры A и B, резервный электронасос. От давления зависят рули.' },
  { id: 'cooling', name: 'Охлаждение', purpose: 'Два контура, теплоотвод в топливо и поток. Без него перегреваются сенсоры.' },
  { id: 'flight', name: 'Управление', purpose: 'ЭДСУ (3 канала), демпферы, автопилот и автомат тяги.' },
  { id: 'nav', name: 'Навигация', purpose: 'Инерциальная, спутниковая и астрокоррекция. Точность засечек зависит от неё.' },
  { id: 'sens', name: 'Разведкомплекс', purpose: 'РТР, анализатор, перехват, РСА, оптика, тепловизор.' },
  { id: 'def', name: 'Защита', purpose: 'СПО, предупреждение о ракетах, РЭП, ловушки, малозаметность.' },
  { id: 'comm', name: 'Связь', purpose: 'Защищённая связь и спутниковый канал.' },
  { id: 'comp', name: 'Вычислители', purpose: 'Бортовой комплекс, автоанализ разведданных, диагностика.' },
];
const STATE_RU = { ok: ['НОРМА', 'var(--g)'], caution: ['ВНИМАНИЕ', 'var(--a)'], warning: ['ОПАСНОСТЬ', 'var(--r)'] };

export class SysStation extends Base {
  mount(tabs, body) {
    this.body = body;
    this.lastHtml = '';
    this.open = this.opt.open || null;
    tabs.innerHTML = '<span class="mono dim" style="padding:4px 6px">СИСТЕМЫ И ЖИВУЧЕСТЬ</span>';
    body.innerHTML = '<div class="st-col list" style="width:36%"><canvas class="dmgcv" width="360" height="300"></canvas><div class="dmgtxt"></div></div><div class="st-col detail"></div>';
    this.cv = body.querySelector('.dmgcv');
    this.update(1);
  }
  summary(id) {
    const G = this.G, sys = G.sys;
    const on = (u) => sys.ok(u);
    switch (id) {
      case 'engines': return sys.eng.map((e, i) => `${i + 1}: ${e.fire ? 'ПОЖАР' : e.state === 'START' ? 'запуск' : e.run ? `N1 ${Math.round(e.n1)} EGT ${Math.round(e.egt)}${e.limit < 1 || e.autoLimit < 0.99 ? ' огр.' : ''}` : 'выкл'}`).join(' · ') + ` · огнетушители ${sys.engines.bottles}`;
      case 'fuel': return `${fmtInt(Math.round(sys.fuel.kg))} кг · ${(sys.fuel.flow * 3.6).toFixed(1)} т/ч${sys.fuel.crossfeed ? ' · кольцевание' : ''}${sys.fuel.totalLeak() > 0.02 ? ` · УТЕЧКА ${Math.round(sys.fuel.totalLeak() * 3600)} кг/ч` : ''}`;
      case 'electrical': return `${({ NORM: 'норма', SINGLE: 'один генератор', APU: 'только ВСУ', BACKUP: 'резервный генератор', EMERG: 'АККУМУЛЯТОР' })[sys.elec.mode]} · ${Math.round(sys.power.demand)}/${Math.round(sys.power.supply)} кВт · ВСУ ${sys.apuRun ? 'работает' : sys.apuStart > 0 ? 'запуск' : 'выкл'} · АКБ ${Math.round(sys.batt * 100)}%${sys.shedCount() ? ` · сброшено ${sys.shedCount()}` : ''}`;
      case 'hydraulics': { const h = sys.hyd.c; return `A ${Math.round(h.A.press)} psi (${Math.round(h.A.qty)} л) · B ${Math.round(h.B.press)} psi (${Math.round(h.B.qty)} л)${sys.hyd.edp.on ? ' · резервный насос' : ''} · рули ${Math.round(sys.hyd.authority() * 100)}%`; }
      case 'cooling': { const c = sys.cooling; const w = Math.max(...Object.values(c.bay)); return `${Math.round(c.load)}/${Math.round(c.cap)} кВт · макс. ${Math.round(w * 100)}°усл${c.cross ? ' · контуры соединены' : ''}${c.limitLoad ? ' · нагрузка ограничена' : ''}`; }
      case 'flight': { const l = sys.flightLimits(); return `закон ${({ NORMAL: 'нормальный', ALTERNATE: 'резервный', DIRECT: 'АВАРИЙНЫЙ' })[l.law]} · каналов ЭДСУ ${sys.fcsCh} · демпферы ${l.sas ? 'вкл' : 'ВЫКЛ'} · АП ${l.apOk ? 'готов' : 'недоступен'} · крен до ${Math.round(l.maxBank)}°, ${l.maxG.toFixed(1)}g`; }
      case 'nav': return `точность ${Math.round(sys.navQ * 100)}%${sys.gpsJam > 0.5 ? ' · GPS подавлен' : ''} · INS ${on('ins') ? 'ок' : 'отказ'} · астро ${on('astro') ? 'ок' : 'нет'}`;
      default: {
        const us = sys.list.filter((u) => u.group === id);
        return us.map((u) => `${u.short}${!sys.avail(u.id) ? '✕' : !u.powered ? '⌁' : u.mode === 'on' ? '' : '·р'}`).join(' ');
      }
    }
  }
  actions(id) {
    const G = this.G, sys = G.sys;
    const b = (a, label, arg = '', cls = '') => `<button class="chip ${cls}" data-act="${a}" data-arg="${arg}">${label}</button>`;
    switch (id) {
      case 'engines': return sys.eng.map((e, i) => (e.run ? b('eng.idle', `${i + 1}: малый газ`, i) + b('eng.normal', `${i + 1}: полная тяга`, i) + b('eng.shutdown', `${i + 1}: выключить`, i, 'danger') : b('eng.relight', `${i + 1}: запуск`, i, 'warn'))).join('');
      case 'fuel': return b('fuel.crossfeed', sys.fuel.crossfeed ? 'Закрыть кольцевание' : 'Открыть кольцевание');
      case 'electrical': return b('elec.apu', sys.apuRun ? 'Остановить ВСУ' : 'Запустить ВСУ') + b('elec.backup', 'Выпустить резервный генератор');
      case 'hydraulics': return b('hyd.edp', sys.hyd.edp.on ? 'Выключить резервный насос' : 'Включить резервный насос') + b('hyd.isolate', 'Изолировать A', 'A') + b('hyd.isolate', 'Изолировать B', 'B');
      case 'cooling': return b('cool.limit', sys.cooling.limitLoad ? 'Снять ограничение нагрузки' : 'Ограничить нагрузку') + b('cool.cross', sys.cooling.cross ? 'Разделить контуры' : 'Соединить контуры');
      case 'flight': return b('fcs.sas', sys.sasOn ? 'Выключить демпферы' : 'Включить демпферы');
      default: return sys.list.filter((u) => u.group === id && ['radar', 'wxr', 'ecm', 'eo', 'lorop', 'flir', 'irs', 'comint', 'elint', 'satcom', 'esm'].includes(u.id)).map((u) => b('unit', `${u.short} ${u.mode === 'on' ? '→ резерв' : '→ вкл'}`, u.id)).join('');
    }
  }
  update(dt) {
    this.t -= dt; if (this.t > 0) return; this.t = 0.5;
    const G = this.G, sys = G.sys, af = G.airframe;
    // схема повреждений
    const cv = this.cv;
    PAGES_DMG(cv.getContext('2d'), G, cv.width, cv.height);
    const dmg = af.summary();
    const L = af.level;
    const dt2 = `<div style="font-size:12.5px;line-height:1.45;margin-top:6px">${dmg.length ? dmg.map((c) => `<div><span style="color:${c.integrity > 0.55 ? 'var(--a)' : 'var(--r)'}">${esc(c.name)}</span> — ${Math.round(c.integrity * 100)}%${c.fire ? ' <b style="color:var(--r)">ПОЖАР</b>' : ''}</div>`).join('') : '<div class="dim">Планер цел. Повреждений нет.</div>'}</div>
      <div class="dim" style="font-size:11.5px;margin-top:8px">АВТО — автоматика справляется сама. Если не справляется — хозяин зоны (пилот, разведчик или оператор) предложит решение карточкой. Вручную — только важные действия ниже.</div>`;
    const dEl = this.body.querySelector('.dmgtxt');
    if (dEl.dataset.h !== dt2) { dEl.innerHTML = dt2; dEl.dataset.h = dt2; }
    // подсистемы
    const el = this.body.children[1];
    const autoSub = { engines: sys.engines, fuel: sys.fuel, electrical: sys.elec, hydraulics: sys.hyd, cooling: sys.cooling };
    const head = `<div class="btns" style="margin-top:0">${['Свободный', 'Ограниченный', 'Радиомолчание'].map((n, i) => `<button class="chip${sys.emcon === i ? ' on' : ''}" data-e="${i}">${n}</button>`).join('')}<button class="chip${sys.ecmActive ? ' on' : ''}" data-ecm="1">РЭП ${sys.ecmActive ? 'вкл' : 'выкл'}</button><button class="chip" data-cm="1">Ловушки (${sys.cm.chaff + sys.cm.flares})</button><button class="chip${G.combat.autoDefense ? ' on' : ''}" data-ad="1">Автооборона</button></div>`;
    const cards = SUBS.map((sb) => {
      const st = STATE_RU[sys.areaState(sb.id)];
      const sub = autoSub[sb.id];
      const own = G.crew.owner(sb.id);
      const owner = own.isPlayer ? 'вы' : own.name;
      const isOpen = this.open === sb.id;
      const alerts = [...sys.alerts.values()].filter((a) => a.area === sb.id);
      return `<div class="syscard${isOpen ? ' open' : ''}" data-sub="${sb.id}">
        <div class="sc-h"><b>${sb.name}</b><span class="badge2" style="color:${st[1]};border-color:${st[1]}">${st[0]}</span>${sub ? `<span class="badge2 ${sub.auto ? 'auto' : 'man'}" data-auto="${sb.id}">${sub.auto ? 'АВТО' : 'РУЧН'}</span>` : '<span class="badge2 auto">АВТО</span>'}<span class="dim" style="margin-left:auto;font-size:11px">следит: ${owner}</span></div>
        <div class="sc-s mono">${esc(this.summary(sb.id))}</div>
        ${alerts.length ? `<div class="sc-a">${alerts.map((a) => `<span style="color:${a.level === 'warning' ? 'var(--r)' : a.level === 'caution' ? 'var(--a)' : 'var(--c)'}">${esc(a.text)}${a.tier === 'semi' ? ' · решение за вами' : a.tier === 'manual' ? ' · нужно действие' : ' · авто'}</span>`).join('')}</div>` : ''}
        ${isOpen ? `<div class="sc-p dim">${esc(sb.purpose)}</div><div class="btns">${this.actions(sb.id)}</div>` : ''}
      </div>`;
    }).join('');
    const html = head + cards;
    // структура (кнопки, режимы, предупреждения) — без быстро меняющихся цифр
    const struct = html.replace(/<div class="sc-s mono">[\s\S]*?<\/div>/g, '');
    if (struct === this.lastStruct && this.lastHtml) {
      for (const sb of SUBS) { const n = el.querySelector(`.syscard[data-sub="${sb.id}"] .sc-s`); if (n) n.textContent = this.summary(sb.id); }
      return;
    }
    this.lastStruct = struct;
    this.lastHtml = html;
    el.innerHTML = html;
    const re = () => { this.t = 0; this.lastHtml = ''; this.lastStruct = ''; this.update(0); this.app.audio.ui(); };
    el.querySelectorAll('[data-e]').forEach((b) => (b.onclick = () => { sys.emcon = +b.dataset.e; if (sys.emcon >= 2) { G.sensors.stopSar('радиомолчание'); sys.ecmActive = false; } re(); }));
    el.querySelector('[data-ecm]').onclick = () => { sys.ecmActive = !sys.ecmActive && sys.avail('ecm'); sys.setMode('ecm', sys.ecmActive ? 'on' : 'stby'); re(); };
    el.querySelector('[data-cm]').onclick = () => { G.combat.dispense('both'); re(); };
    el.querySelector('[data-ad]').onclick = () => { G.combat.autoDefense = !G.combat.autoDefense; re(); };
    el.querySelectorAll('.syscard').forEach((c) => (c.onclick = (e) => { if (e.target.closest('button') || e.target.dataset.auto) return; this.open = this.open === c.dataset.sub ? null : c.dataset.sub; re(); }));
    el.querySelectorAll('[data-auto]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); const r = sys.action('auto', b.dataset.auto); G.comms.system(r.msg); re(); }));
    el.querySelectorAll('[data-act]').forEach((b) => (b.onclick = (e) => {
      e.stopPropagation();
      const a = b.dataset.act, arg = b.dataset.arg;
      if (a === 'unit') { const u = sys.by[arg]; if (u.id === 'radar' && sys.emcon >= 2) G.comms.system('Радиомолчание: РСА запрещена.'); else sys.setMode(u.id, u.mode === 'on' ? 'stby' : 'on'); re(); return; }
      const r = sys.action(a, arg === '' ? undefined : isNaN(+arg) ? arg : +arg);
      G.comms.system(r.ok ? r.msg : `Не выполнено: ${r.msg}`);
      re();
    }));
  }
}

// ---------------- ПОЛЁТ ----------------
export class FlightStation extends Base {
  mount(tabs, body) {
    this.body = body;
    this.lastHtml = '';
    tabs.innerHTML = '<span class="mono dim" style="padding:4px 6px">ПОЛЁТ И АВТОПИЛОТ</span>';
    body.innerHTML = '<div class="st-col detail"></div>';
    this.update(1);
  }
  update(dt) {
    this.t -= dt; if (this.t > 0) return; this.t = 0.3;
    const G = this.G, ac = G.ac, ap = ac.ap, sys = G.sys, cp = G.crew;
    const lim = sys.flightLimits();
    const el = this.body.firstChild;
    if (cp.playerRole !== 'pilot') return this.requestMode(el, lim);
    const m = (k, n) => `<button class="chip${ap.mode === k ? ' on' : ''}" data-m="${k}" ${k !== 'MAN' && !lim.apOk ? 'disabled' : ''}>${n}</button>`;
    const html = `<h3>${cp.control.flight === 'ai' ? 'Автопилот ведёт по маршруту' : 'Пилотируете вы'} · ${({ NORMAL: 'нормальный закон', ALTERNATE: 'резервный закон', DIRECT: 'АВАРИЙНЫЙ режим управления' })[lim.law]}</h3>
      <div class="btns">${m('NAV', 'Маршрут')}${m('HDG', 'Курс')}${m('ORBIT', 'Вираж')}${m('MAN', 'Ручное')}<button class="chip${ap.at ? ' on' : ''}" data-at="1" ${lim.atOk ? '' : 'disabled'}>Автомат тяги</button><button class="chip${ap.dash ? ' on warn' : ''}" data-dash="1">Форсаж</button></div>
      <div class="kv"><span class="k">Курс</span><span><button class="chip" data-h="-10">−10</button> <b class="mono">${fmtHdg(ap.mode === 'HDG' ? ap.hdg : ac.hdg)}°</b> <button class="chip" data-h="10">+10</button></span>
      <span class="k">Высота</span><span><button class="chip" data-a="-2000">−2000</button> <b class="mono">${fmtInt(Math.round(ap.alt / 100) * 100)}</b> <button class="chip" data-a="2000">+2000</button> <span class="dim">потолок ${fmtInt(Math.round(ac.ceilingFt() / 100) * 100)}</span></span>
      <span class="k">Скорость</span><span><button class="chip" data-s="-0.02">−</button> <b class="mono">M${(ap.dash ? ac.maxMach() : ap.mach).toFixed(2)}</b> <button class="chip" data-s="0.02">+</button> <span class="dim">сейчас M${ac.mach.toFixed(2)}</span></span>
      <span class="k">Управляемость</span><span>рули ${Math.round(lim.ctrl * 100)}% · крен до ${Math.round(lim.maxBank)}° · ${lim.maxG.toFixed(1)}g${Math.abs(lim.rollBias) > 1 ? ` · тянет ${lim.rollBias > 0 ? 'вправо' : 'влево'}` : ''}${lim.sas ? '' : ' · демпферы выкл'}</span></div>
      <h5>Рутина полёта</h5><div class="btns"><button class="chip${cp.control.flight === 'ai' ? ' on' : ''}" data-cf="ai">Автоматика: обходы и манёвры по запросам экипажа</button><button class="chip${cp.control.flight === 'player' ? ' on' : ''}" data-cf="player">Всё решаю сам</button></div>
      <h5>Аварийные действия</h5><div class="btns"><button class="chip warn" data-emg="home">Уходим домой</button><button class="chip danger" data-emg="land">Аварийная посадка на ближайшем аэродроме</button></div>
      <div class="dim" style="font-size:12px">На козырьке передней кабины — та же панель автопилота: кнопки AP, A/T, HDG, NAV, ALT, ORB можно нажимать прямо в кабине.</div>`;
    if (html === this.lastHtml) return;
    this.lastHtml = html;
    el.innerHTML = html;
    const re = () => { this.t = 0; this.lastHtml = ''; this.update(0); this.app.audio.ui(); };
    el.querySelectorAll('[data-m]').forEach((b) => (b.onclick = () => { const k = b.dataset.m; if (k === 'ORBIT') ac.orbitAt(ac.x, ac.y, 20, 1); else if (k === 'HDG') { ap.mode = 'HDG'; ap.hdg = Math.round(ac.hdg); } else if (k === 'NAV') ap.mode = ac.currentWp() ? 'NAV' : 'HDG'; else { ap.mode = 'MAN'; } cp.control.flight = 'player'; re(); }));
    el.querySelector('[data-at]').onclick = () => { ap.at = !ap.at; re(); };
    el.querySelector('[data-dash]').onclick = () => { ap.dash = !ap.dash; re(); };
    el.querySelectorAll('[data-h]').forEach((b) => (b.onclick = () => { if (ap.mode !== 'HDG') { ap.mode = 'HDG'; ap.hdg = Math.round(ac.hdg); } ap.hdg = (ap.hdg + +b.dataset.h + 360) % 360; re(); }));
    el.querySelectorAll('[data-a]').forEach((b) => (b.onclick = () => { ap.alt = clamp(ap.alt + +b.dataset.a, 3000, ac.ceilingFt()); ap.altLocked = true; re(); }));
    el.querySelectorAll('[data-s]').forEach((b) => (b.onclick = () => { ap.dash = false; ap.mach = clamp(ap.mach + +b.dataset.s, 0.5, 0.92); re(); }));
    el.querySelectorAll('[data-cf]').forEach((b) => (b.onclick = () => { cp.control.flight = b.dataset.cf; if (b.dataset.cf === 'ai' && ap.mode === 'MAN' && lim.apOk) ap.mode = ac.currentWp() ? 'NAV' : 'HDG'; G.comms.system(b.dataset.cf === 'ai' ? 'Автоматика полёта: обходы и запросы экипажа выполняются без подтверждения.' : 'Все манёвры — по вашему решению.'); re(); }));
    el.querySelectorAll('[data-emg]').forEach((b) => (b.onclick = () => { if (b.dataset.emg === 'land') cp.emergencyLanding(); else cp.prepareEgress(true); re(); }));
  }
}

// Для разведчика и оператора «Полёт» — это просьбы к пилоту, а не рули:
// органы управления только в передней кабине.
FlightStation.prototype.requestMode = function (el, lim) {
  const G = this.G, ac = G.ac, ap = ac.ap, P = G.crew.pilot;
  const mode = ap.mode === 'MAN' ? 'ручное' : { NAV: 'по маршруту', HDG: 'по курсу', ORBIT: 'вираж', EVADE: 'противоракетный манёвр' }[ap.mode];
  const w = ac.currentWp();
  const html = `<h3>Самолёт ведёт ${esc(P.name)} · ${mode}</h3>
    <div class="kv"><span class="k">Курс</span><span class="mono">${fmtHdg(ac.hdg)}°${ap.mode === 'HDG' ? ` → ${fmtHdg(ap.hdg)}°` : ''}</span>
    <span class="k">Высота</span><span class="mono">${fmtInt(Math.round(ac.altFt / 100) * 100)} фт${Math.abs(ap.alt - ac.altFt) > 400 ? ` → ${fmtInt(Math.round(ap.alt / 100) * 100)}` : ''} · потолок ${fmtInt(Math.round(ac.ceilingFt() / 100) * 100)}</span>
    <span class="k">Скорость</span><span class="mono">M${ac.mach.toFixed(2)}</span>
    <span class="k">Следующая точка</span><span>${w ? `${esc(w.name)} · ${Math.round(dist(ac.x, ac.y, w.x, w.y))} км · ${Math.max(1, Math.round(ac.etaTo(w.x, w.y) / 60))} мин` : '—'}</span>
    <span class="k">Пилот сейчас</span><span>${esc(P.activity.text)}</span>
    <span class="k">Управляемость</span><span>рули ${Math.round(lim.ctrl * 100)}% · крен до ${Math.round(lim.maxBank)}°${ac.turb > 0.28 ? ' · болтанка' : ''}</span></div>
    <h5>Попросить пилота</h5><div class="btns">
      <button class="chip" data-q="Ветров, 20 влево">20° влево</button><button class="chip" data-q="Ветров, 20 вправо">20° вправо</button>
      <button class="chip" data-q="Ветров, набери ещё 5 тысяч">Выше на 5 тыс.</button><button class="chip" data-q="Ветров, снизься на 5 тысяч">Ниже на 5 тыс.</button>
      <button class="chip" data-q="Ветров, встань в круг здесь">Вираж здесь</button><button class="chip" data-q="Ветров, иди к цели">К району задания</button></div>
    <h5>Решения экипажа</h5><div class="btns"><button class="chip warn" data-q="Экипаж, уходим домой">Уходим домой</button><button class="chip danger" data-q="Командир, садимся на ближайший аэродром">Аварийная посадка</button></div>
    <div class="dim" style="font-size:12px">Пилот выполняет просьбы с человеческой задержкой и докладывает. Можно и словами: «Ветров, курс 270», «Командир, нужна база — дай 20 вправо».</div>`;
  if (html === this.lastHtml) return;
  this.lastHtml = html;
  el.innerHTML = html;
  el.querySelectorAll('[data-q]').forEach((b) => (b.onclick = () => { this.say(b.dataset.q); this.app.audio.ui(); }));
};

// ---------------- ЗАЩИТА ----------------
// Пост боевого оператора: угрозы и оборонительный комплекс. Точность
// картины зависит от разведки: тип и диапазон станций — от разведчика.
export class DefenseStation extends Base {
  mount(tabs, body) {
    this.body = body;
    this.tab = this.tab || 'threats';
    this.tabs(tabs, [['threats', 'Угрозы'], ['suite', 'Комплекс'], ['escort', 'Прикрытие']]);
    this.renderTab();
  }
  renderTab() { this.lastHtml = ''; this.body.innerHTML = '<div class="st-col detail"></div>'; this.t = 0; this.update(0); }
  update(dt) {
    this.t -= dt; if (this.t > 0) return; this.t = 0.5;
    const el = this.body.firstChild;
    const html = this.tab === 'threats' ? this.threats() : this.tab === 'suite' ? this.suite() : this.escort();
    if (html === this.lastHtml) return;
    this.lastHtml = html;
    el.innerHTML = html;
    const G = this.G, sys = G.sys, d = sys.defense, re = () => { this.lastHtml = ''; this.t = 0; this.update(0); this.app.audio.ui(); };
    el.querySelectorAll('[data-d]').forEach((b) => (b.onclick = () => {
      const k = b.dataset.d, arg = b.dataset.arg;
      if (k === 'ecm') { if (sys.ecmActive) { sys.ecmActive = false; sys.setMode('ecm', 'stby'); } else if (sys.avail('ecm')) { sys.ecmActive = true; sys.setMode('ecm', 'on'); } }
      if (k === 'tune') { const tr = G.sensors.tracks.find((t) => t.id === arg); if (tr) d.tune(tr, G.crew.playerRole); }
      if (k === 'auto') d.program = { kind: 'auto', band: null, src: null, by: null };
      if (k === 'cm') G.combat.dispense(arg);
      if (k === 'cmmode') d.cmMode = d.cmMode === 'auto' ? 'manual' : 'auto';
      if (k === 'towed') this.result(d.towed.state === 'deployed' || d.towed.state === 'deploying' ? d.retractTowed() : d.deployTowed());
      if (k === 'aam') { const a = G.crew.pic.airThreats().find((r) => r.a.id === arg)?.a; this.result(d.fire(a)); }
      if (k === 'ask') this.say(arg);
      if (k === 'deleg') G.crew.control.defense = G.crew.control.defense === 'ai' ? 'player' : 'ai';
      re();
    }));
  }
  threats() {
    const G = this.G, ac = G.ac, pic = G.crew.pic, S = G.sensors;
    const lv = ['Спокойно — угроз нет', 'Нас облучают обзорные станции', 'Нас сопровождают', 'ЗАХВАТ', 'РАКЕТА В ВОЗДУХЕ'][pic.level];
    const rwr = S.rwr.slice().sort((a, b) => (b.lock - a.lock) || ((b.type === 'fc') - (a.type === 'fc')));
    const rRows = rwr.slice(0, 8).map((r) => {
      const tr = G.crew.combat.trackFor(r);
      const what = tr && tr.progress >= 0.5 ? esc(tr.classText) : tr && tr.progress >= 0.25 ? `${tr.band}-диапазон, тип уточняется` : 'тип неизвестен — нужна разведка';
      const range = tr?.fix && tr.fix.ok ? `≈${Math.round(dist(ac.x, ac.y, tr.fix.x, tr.fix.y))} км ±${tr.fix.errMaj.toFixed(0)}` : 'дальность неизвестна';
      return `<div class="thr${r.lock ? ' lock' : ''}"><b>${r.lock ? 'ЗАХВАТ' : r.type === 'fc' ? 'НАВЕДЕНИЕ' : r.air ? 'БОРТ. РЛС' : 'ОБЗОР'}</b> ${clockStr(angDiff(ac.hdg, r.brg))} · ${what} · <span class="dim">${range}</span>${tr ? ` <button class="chip" data-d="tune" data-arg="${tr.id}" ${tr.progress < 0.25 ? 'disabled' : ''}>РЭП под ${tr.progress >= 0.25 ? tr.band : '?'}</button>` : ''}</div>`;
    }).join('') || '<div class="dim">СПО молчит.</div>';
    const aRows = pic.airThreats().slice(0, 6).map((r) => {
      const src = r.src.has('ally') ? 'по данным «Ока» и прикрытия' : r.src.has('irs') ? 'по ИК-каналу, дальность — оценка' : 'только пеленг по СПО';
      const can = G.sys.defense.canFire(r.a);
      return `<div class="thr"><b>${esc(r.a.def?.short || 'ВОЗД.')}</b> ${clockStr(r.side ?? 0)} · ${r.d != null ? `${Math.round(r.d)} км` : '—'}${r.closure < -0.05 ? ' · <span style="color:var(--r)">сближается</span>' : r.closure > 0.05 ? ' · удаляется' : ''} · <span class="dim">${src}</span>${can.ok ? ` <button class="chip danger" data-d="aam" data-arg="${r.a.id}">Ракета самообороны</button>` : ''}</div>`;
    }).join('') || '<div class="dim">Воздушных целей рядом нет.</div>';
    const mis = G.combat.threatToUs().filter((m) => m.warned).map((m) => `<div class="thr lock"><b>РАКЕТА</b> ${clockStr(angDiff(ac.hdg, bearing(ac.x, ac.y, m.x, m.y)))} · ${Math.round(dist(ac.x, ac.y, m.x, m.y))} км · ГСН ${m.seeker === 'radar' ? 'радиолокационная' : 'тепловая'}</div>`).join('');
    return `<h3 style="color:${pic.level >= 3 ? 'var(--r)' : pic.level ? 'var(--a)' : 'var(--g)'}">${lv}</h3>${mis}
      <h5>СПО — кто нас облучает</h5>${rRows}
      <h5>Воздушная обстановка</h5>${aRows}
      <div class="dim" style="font-size:12px;margin-top:8px">СПО даёт направление и факт облучения. Тип, диапазон и место станции — от разведчика: чем лучше её данные, тем точнее настроена РЭП.</div>`;
  }
  suite() {
    const G = this.G, sys = G.sys, d = sys.defense;
    const tw = { stowed: 'на месте', deploying: `выходит, трос ${Math.round(d.towed.cable * 100)}%`, deployed: 'выпущена', lost: d.towed.spares ? 'потеряна, есть запасная' : 'потеряна' }[d.towed.state];
    const cand = G.sensors.tracks.filter((t) => t.active && !t.air && t.progress >= 0.25 && (t.type === 'fc' || t.type == null)).slice(0, 4);
    return `<h3>Оборонительный комплекс · готовность ${Math.round(d.readiness * 100)}%</h3>
      <div class="kv"><span class="k">РЭП</span><span>${sys.avail('ecm') ? (d.ecmOn ? '<b style="color:var(--a)">ИЗЛУЧАЕТ</b>' : 'резерв') : '<b style="color:var(--r)">неисправна</b>'}${sys.by.ecm.lowPower ? ' · пониженная мощность' : ''} <button class="chip${d.ecmOn ? ' warn on' : ''}" data-d="ecm">${d.ecmOn ? 'Выключить' : 'Включить'}</button></span>
      <span class="k">Программа</span><span>${esc(d.programText())} ${d.program.band ? '<button class="chip" data-d="auto">Широкополосная</button>' : ''}${cand.map((t) => `<button class="chip" data-d="tune" data-arg="${t.id}">${t.id} · ${t.band}</button>`).join('')}</span>
      <span class="k">Ловушки</span><span>диполи ${sys.cm.chaff} · тепловые ${sys.cm.flares} · ${d.cmMode === 'auto' ? 'автомат по MAWS' : 'вручную'} <button class="chip" data-d="cm" data-arg="both">Отстрел</button><button class="chip" data-d="cmmode">${d.cmMode === 'auto' ? 'Вручную' : 'В автомат'}</button></span>
      <span class="k">Буксируемая ЛЦ</span><span>${tw} <button class="chip" data-d="towed" ${d.towed.state === 'lost' && !d.towed.spares ? 'disabled' : ''}>${d.towed.state === 'deployed' || d.towed.state === 'deploying' ? 'Убрать' : 'Выпустить'}</button></span>
      <span class="k">Ракеты самообороны</span><span>${d.aam} из 2 · только по атакующей цели ближе 28 км</span>
      <span class="k">Рутина защиты</span><span>${G.crew.control.defense === 'ai' ? 'автоматика' : 'вручную'} <button class="chip" data-d="deleg">${G.crew.control.defense === 'ai' ? 'Забрать себе' : 'Доверить автоматике'}</button></span></div>
      <div class="dim" style="font-size:12px;margin-top:8px">Своя РЭП демаскирует и глушит собственную РТР: разведчик слышит хуже. Программа под конкретный диапазон эффективнее и меньше мешает. Буксируемая ловушка уводит ракеты с радиолокационной ГСН, но рвётся на резких манёврах и сверхзвуке.</div>`;
  }
  escort() {
    const G = this.G, ac = G.ac;
    const f = G.allies.alive().filter((x) => x.role === 'fighter');
    const rows = f.map((x) => `<div class="crewrow"><div><div class="nm">${esc(x.call)}</div><div class="ds">${esc(describeDirective(x.dir, x.roe))} · ${Math.round(dist(x.x, x.y, ac.x, ac.y))} км · ракет ${x.missiles}</div></div><button class="chip" data-d="ask" data-arg="${esc(x.call)}, отожмите их от нас, в бой не вступать">Отжать</button><button class="chip" data-d="ask" data-arg="${esc(x.call)}, держитесь ближе к нам">Ближе</button></div>`).join('');
    return `<h3>Истребители сопровождения</h3>${rows || '<div class="dim">В этом вылете прикрытия нет.</div>'}<div class="dim" style="font-size:12px;margin-top:8px">Оператор сам просит прикрытие отжать сближающуюся группу. Приказы можно отдавать и словами.</div>`;
  }
}

// ---------------- СВЯЗЬ ----------------
export class CommsStation extends Base {
  mount(tabs, body) {
    this.body = body;
    this.tab = this.tab || 'log';
    this.tabs(tabs, [['log', 'Журнал'], ['crews', 'Экипажи']]);
    this.renderTab();
  }
  renderTab() {
    this.lastHtml = '';
    if (this.tab === 'log') { this.body.innerHTML = '<div class="st-col detail" style="display:flex;flex-direction:column-reverse"></div>'; this.up(); }
    else { this.body.innerHTML = '<div class="st-col detail"></div>'; this.upCrews(); }
  }
  onMsg() { if (this.tab === 'log') this.up(); }
  up() {
    const G = this.G;
    const el = this.body.firstChild;
    el.innerHTML = '<div>' + G.comms.log.slice(-120).map((m) => `<div class="msg ${m.kind}"><span class="tm">${fmtClock(m.clock)}</span><span class="who">${esc(m.kind === 'player' ? 'Вы → ' + m.to : m.from)}:</span>${esc(m.text)}</div>`).join('') + '</div>';
  }
  update(dt) { this.t -= dt; if (this.t > 0) return; this.t = 1; if (this.tab === 'crews') this.upCrews(); }
  upCrews() {
    const G = this.G;
    const el = this.body.firstChild;
    const rows = G.allies.flights.map((f) => {
      const cr = G.career.crews[f.key];
      const st = f.lost ? 'потерян' : f.gone ? 'на базе' : describeDirective(f.dir, f.roe);
      return `<div class="crewrow"><div><div class="nm">${f.call} <span class="dim">· ${esc(f.def.name)}</span></div><div class="ds">${esc(CREW_DEFS[f.key].desc)}</div><div class="ds">Сейчас: ${esc(st)} · ${Math.round(dist(f.x, f.y, G.ac.x, G.ac.y))} км · доверие: ${crewTrustText(cr?.trust ?? 0.5)}</div></div><button class="chip" data-k="${f.key}">Канал</button></div>`;
    }).join('');
    const own = G.crew.members.map((m) => `<div class="crewrow r-${m.key}"><div><div class="nm">${esc(m.isPlayer ? `Вы · ${m.title}` : `${m.full} · ${m.title}`)}</div><div class="ds">${esc(m.isPlayer ? 'Ваш пост' : `Сейчас: ${m.activity.text}`)} · видит: ${esc(G.crew.pic.view(m.key))}</div></div>${m.isPlayer ? '' : `<button class="chip" data-c="${m.key}">Обратиться</button>`}</div>`).join('');
    const html = `<h3>Наш экипаж</h3>${own}<h3>Экипажи сопровождения</h3>${rows}<div class="dim" style="font-size:12px;margin-top:8px">Пишите естественно: «Сокол-2, что у вас по северному сектору?», «Не вступайте в бой, просто не дайте им приблизиться к нам», «Шёпот, глуши северо-восток», «Колодец, нужна заправка».</div>`;
    if (html === this.lastHtml) return;
    this.lastHtml = html;
    el.innerHTML = html;
    el.querySelectorAll('[data-k]').forEach((b) => (b.onclick = () => { const s = document.getElementById('chan'); s.value = b.dataset.k; G.comms.channel = b.dataset.k; document.getElementById('chat-in').focus(); }));
    el.querySelectorAll('[data-c]').forEach((b) => (b.onclick = () => { const s = document.getElementById('chan'); s.value = `crew:${b.dataset.c}`; G.comms.channel = 'copilot'; document.getElementById('chat-in').focus(); }));
  }
}
