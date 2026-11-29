// Рабочие места: карта, разведка, системы, связь.
import { drawTSD, drawImage, C } from '../render/mfd.js';
import { dist, bearing, fmtHdg, fmtClock, clamp, fmtInt, plural } from '../core/util.js';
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
export class SysStation extends Base {
  mount(tabs, body) {
    this.body = body;
    this.lastHtml = '';
    tabs.innerHTML = '<span class="mono dim" style="padding:4px 6px">БОРТОВЫЕ СИСТЕМЫ</span>';
    body.innerHTML = '<div class="st-col detail"></div>';
    this.update(1);
  }
  update(dt) {
    this.t -= dt; if (this.t > 0) return; this.t = 0.5;
    const G = this.G, sys = G.sys, cp = G.copilot;
    const el = this.body.firstChild;
    const groups = {};
    for (const s of sys.list) (groups[s.group] ||= []).push(s);
    const cells = Object.entries(groups).map(([g, arr]) => arr.map((s) => {
      const bad = s.health <= 0.15 || s.fault?.sev === 'fail', warn = !bad && (s.health < 0.55 || s.fault || s.temp > 1);
      const toggle = ['radar', 'wxr', 'ecm', 'eo', 'lorop', 'flir', 'irs', 'comint', 'elint', 'satcom', 'apu'].includes(s.id);
      return `<div class="syscell${bad ? ' bad' : warn ? ' warn' : s.shed ? ' shed' : ''}" ${toggle ? `data-s="${s.id}"` : ''}><div class="n"><span>${esc(s.name)}</span><span class="s">${s.short}</span></div><div class="s" style="color:${bad ? C.r : warn ? C.a : s.mode === 'on' ? C.g : C.g2}">${bad ? 'ОТКАЗ' : s.shed ? 'СБРОС НАГРУЗКИ' : s.mode === 'on' ? 'РАБОТА' : s.mode === 'stby' ? 'РЕЗЕРВ' : 'ВЫКЛ'} · ${Math.round(s.health * 100)}%${s.group === 'sens' || s.group === 'comp' ? ` · t ${Math.round(s.temp * 100)}` : ''}${toggle ? ' · ⇄' : ''}</div></div>`;
    }).join('')).join('');
    const lim = sys.flightLimits();
    const html = `<h3>${sys.nominal() ? 'SYSTEMS NOMINAL — все системы в норме' : 'Есть замечания'}</h3>
      <div class="kv"><span class="k">Питание</span><span>${Math.round(sys.power.demand)} / ${Math.round(sys.power.supply)} кВт · ген ${Math.round(sys.power.g1)}/${Math.round(sys.power.g2)} · ВСУ ${sys.apuRun ? 'работает' : sys.apuStart > 0 ? 'запуск' : 'выкл'} · АКБ ${Math.round(sys.batt * 100)}%</span>
      <span class="k">Охлаждение</span><span>${Math.round(sys.cool.load)} / ${Math.round(sys.cool.cap)} кВт</span>
      <span class="k">Гидравлика</span><span>A ${Math.round(sys.hyd.A)} · B ${Math.round(sys.hyd.B)} · E ${Math.round(sys.hyd.E)} psi · ЭДСУ каналов ${sys.fcsCh} · крен до ${lim.maxBank}°</span>
      <span class="k">Топливо</span><span>${fmtInt(Math.round(sys.fuel.kg))} кг · ${(sys.fuel.flow * 3.6).toFixed(1)} т/ч${sys.fuel.leak > 0.05 ? ` · утечка ${Math.round(sys.fuel.leak * 3600)} кг/ч` : ''}</span>
      <span class="k">Навигация</span><span>точность ${Math.round(sys.navQ * 100)}%${sys.gpsJam > 0.5 ? ' · GPS подавлен' : ''}</span>
      <span class="k">Ловушки</span><span>диполи ${sys.cm.chaff} · ИК ${sys.cm.flares}</span>
      <span class="k">Заметность</span><span>ЭПР ×${sys.rcsFactor().toFixed(2)} · ИК ×${sys.irFactor().toFixed(2)}${sys.emissions().length ? ' · излучаем: ' + sys.emissions().map((e) => e.src).join(', ') : ' · не излучаем'}</span></div>
      <h5>Режим излучения</h5><div class="btns">${['Свободный', 'Ограниченный', 'Радиомолчание'].map((n, i) => `<button class="chip${sys.emcon === i ? ' on' : ''}" data-e="${i}">${n}</button>`).join('')}<button class="chip${sys.ecmActive ? ' on' : ''}" data-ecm="1">РЭП ${sys.ecmActive ? 'вкл' : 'выкл'}</button><button class="chip" data-cm="1">Отстрел ловушек</button></div>
      <h5>Распределение обязанностей</h5><div class="btns">
        <button class="chip${cp.control.flight === 'ai' ? ' on' : ''}" data-cf="ai">Пилотирует напарник</button><button class="chip${cp.control.flight === 'player' ? ' on' : ''}" data-cf="player">Пилотирую я</button>
        <button class="chip${cp.control.sensors === 'ai' ? ' on' : ''}" data-cs="ai">Разведка — напарник</button><button class="chip${cp.control.sensors === 'player' ? ' on' : ''}" data-cs="player">Разведка — я</button>
        <button class="chip${G.combat.autoDefense ? ' on' : ''}" data-ad="1">Автооборона ${G.combat.autoDefense ? 'вкл' : 'выкл'}</button></div>
      <h5>Системы (нажмите ⇄ для вкл/резерв)</h5><div class="sysgrid">${cells}</div>`;
    if (html === this.lastHtml) return;
    this.lastHtml = html;
    el.innerHTML = html;
    el.querySelectorAll('[data-e]').forEach((b) => (b.onclick = () => { sys.emcon = +b.dataset.e; if (sys.emcon >= 2) { G.sensors.stopSar('радиомолчание'); sys.ecmActive = false; } this.t = 0; this.update(0); }));
    el.querySelector('[data-ecm]').onclick = () => { sys.ecmActive = !sys.ecmActive && sys.avail('ecm'); sys.setMode('ecm', sys.ecmActive ? 'on' : 'stby'); this.t = 0; this.update(0); };
    el.querySelector('[data-cm]').onclick = () => { G.combat.dispense('both'); this.t = 0; this.update(0); };
    el.querySelectorAll('[data-cf]').forEach((b) => (b.onclick = () => { cp.control.flight = b.dataset.cf; if (b.dataset.cf === 'ai' && G.ac.ap.mode === 'MAN') G.ac.ap.mode = G.ac.currentWp() ? 'NAV' : 'HDG'; this.t = 0; this.update(0); }));
    el.querySelectorAll('[data-cs]').forEach((b) => (b.onclick = () => { cp.control.sensors = b.dataset.cs; this.t = 0; this.update(0); }));
    el.querySelector('[data-ad]').onclick = () => { G.combat.autoDefense = !G.combat.autoDefense; this.t = 0; this.update(0); };
    el.querySelectorAll('[data-s]').forEach((b) => (b.onclick = () => {
      const s = sys.by[b.dataset.s];
      if (s.id === 'apu') { if (!sys.apuRun && sys.apuStart <= 0) { sys.apuStart = 25; G.comms.system('Запуск ВСУ…'); } else { sys.apuRun = false; s.mode = 'stby'; } }
      else if (s.id === 'radar') { if (sys.emcon >= 2) G.comms.system('Радиомолчание: РСА запрещена.'); else sys.setMode('radar', s.mode === 'on' ? 'stby' : 'on'); }
      else sys.setMode(s.id, s.mode === 'on' ? 'stby' : 'on');
      this.t = 0; this.update(0); this.app.audio.ui();
    }));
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
    const html = `<h3>Экипажи сопровождения</h3>${rows}<div class="dim" style="font-size:12px;margin-top:8px">Пишите естественно: «Сокол-2, что у вас по северному сектору?», «Не вступайте в бой, просто не дайте им приблизиться к нам», «Шёпот, глуши северо-восток», «Колодец, нужна заправка».</div>`;
    if (html === this.lastHtml) return;
    this.lastHtml = html;
    el.innerHTML = html;
    el.querySelectorAll('[data-k]').forEach((b) => (b.onclick = () => { const s = document.getElementById('chan'); s.value = b.dataset.k; G.comms.channel = b.dataset.k; document.getElementById('chat-in').focus(); }));
  }
}
