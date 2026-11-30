// Экраны вне полёта: заставка, новая карьера, штаб/брифинг, дебрифинг, меню.
import { STAGES, TYPE_NAMES, CORRIDORS, stageFor, operationOutcome } from '../sim/missions.js';
import { RANKS, UPGRADES, crewTrustText } from '../sim/career.js';
import { CREW_DEFS } from '../sim/allies.js';
import { TIME_WINDOWS } from '../world/weather.js';
import { enemyPosture, TIERS } from '../sim/enemy.js';
import { borderY, coastX, W, H, HOME, AIRBASES } from '../world/world.js';
import { KINDS } from '../sim/catalog.js';
import { dist, plural, clamp } from '../core/util.js';

const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const $ = (id) => document.getElementById(id);

export class Screens {
  constructor(app) { this.app = app; this.el = $('screen'); }
  show(html) { this.el.innerHTML = html; this.el.classList.remove('hidden'); this.el.scrollTop = 0; }
  hide() { this.el.classList.add('hidden'); this.el.innerHTML = ''; }
  on(sel, fn) { this.el.querySelectorAll(sel).forEach((b) => (b.onclick = (e) => { this.app.audio.start(); this.app.audio.ui(); fn(b, e); })); }

  // ---------- заставка ----------
  title() {
    const has = !!this.app.career;
    this.show(`<div class="title-wrap">
      <div class="logo-sub">Изделие 701 · совершенно секретно</div>
      <div class="logo">СИРИН</div>
      <div class="tagline">Вы — экипаж единственного в своём роде разведывательного самолёта. Противник знает, что появление «Сирина» означает важную операцию, — и охотится именно за вами. Союзники сделают всё, чтобы вы вернулись домой.</div>
      <div class="menu">
        ${has ? `<button class="chip primary" data-a="cont">Продолжить карьеру · ${esc(RANKS[this.app.career.rank])}, вылетов: ${this.app.career.missionsDone}</button>` : ''}
        <button class="chip${has ? '' : ' primary'}" data-a="new">Новая карьера</button>
        <button class="chip" data-a="set">Настройки</button>
        <button class="chip" data-a="about">Как играть</button>
      </div></div>`);
    this.on('[data-a="cont"]', () => this.hub());
    this.on('[data-a="new"]', () => this.newCareer());
    this.on('[data-a="set"]', () => this.settings(() => this.title()));
    this.on('[data-a="about"]', () => this.about());
  }

  about() {
    this.show(`<div class="scr"><div class="card brief">
      <h3>Как играть</h3>
      <p><b>Главное — разведка, а не бой.</b> Наблюдайте, анализируйте, принимайте решения, передавайте данные, избегайте обнаружения и возвращайтесь.</p>
      <p><b>Экипаж</b> делает рутину сам: следит за системами, выполняет аварийные процедуры, анализирует сигналы, предлагает решения. Говорите обычными словами: «Подготовь самолёт к уходу из района», «Запеленгуй источник», «Передай данные через Око», «Набери высоту до 66 тысяч», «Выпусти буксируемую ловушку».</p>
      <p><b>Союзные экипажи</b> понимают естественные приказы: «Сокол-2, что у вас по северному сектору?», «Не вступайте в бой, просто не дайте им приблизиться к нам», «Шёпот, глуши северо-восток». У каждого экипажа свой характер.</p>
      <p><b>Разведка:</b> пассивная РТР засекает излучатели и даёт пеленги. Чтобы найти место, нужна база пеленгования — летите поперёк пеленга. Анализатор определит тип и назначение. Камера и тепловизор подтвердят объект (макеты холодные!). РСА видит всё, но излучает — вас услышат.</p>
      <p><b>Противник учится.</b> Если вы летаете одним маршрутом и в одно время — вас будут ждать. Осведомлённость противника скрыта: о ней говорят перехват, облучения и поведение патрулей.</p>
      <p><b>Экипаж из трёх человек — один самолёт.</b> Пилот (Ветров) — впереди и выше, перед ним органы управления. Штурман-разведчик (Ильина) — за ним слева, у левого окна: РТР, анализатор, камеры, тепловизор, РСА, карта. Боевой оператор (Гордеев) — справа, у правого окна: СПО, MAWS, РЭП, ловушки, буксируемая ложная цель, ракеты самообороны, связь с прикрытием. Вы занимаете одно кресло, два других — люди с ИИ. Они слышат друг друга и работают с одной картиной: разведчик слышит сигнал → оператор оценивает угрозу и настраивает РЭП под её диапазон → пилот уводит самолёт → разведчик докладывает, как изменился сигнал. Ваши решения — часть этой цепочки.</p>
      <p><b>Всё связано.</b> Своя РЭП глушит собственную РТР — разведчик попросит её выключить. РЭП работает в разы лучше, если разведчик классифицировал станцию. Болтанка смазывает снимки — разведчик попросит сменить эшелон. Набор высоты расширяет радиогоризонт и выводит из зоны части ЗРК, снижение — наоборот. Рутину вашего поста делает автоматика, решения приходят к вам карточками. Обращайтесь по имени или должности: «Ильина, запеленгуй источник», «Гордеев, готовь защиту», «Командир, курс 270», «Экипаж, проверка систем».</p>
      <p><b>Системы — по трём уровням.</b> АВТО: автоматика справляется сама. РЕШЕНИЕ: автоматика сообщает проблему и предлагает варианты. ВРУЧНУЮ: только действительно важные действия. Самолёт составной: попадание повреждает конкретный отсек — двигатель теряет тягу, крыло тянет в крен, гидравлика ослабляет рули, электроника отключает системы. После тяжёлых повреждений можно долететь в аварийном режиме или сесть на запасной аэродром.</p>
      <p><b>Управление:</b> тяните по экрану, чтобы осмотреться — можно повернуться к товарищам по экипажу и посмотреть в боковое окно на крыло. Нажмите на дисплей, чтобы открыть рабочее место; кнопки автопилота на козырьке, лампы «ОПАСНО/ВНИМАНИЕ», пожарные рукоятки, переключатель излучения и кнопка передачи нажимаются прямо в кабине. «×1» — ускорение времени в спокойной обстановке. 🎙 — голосовой приказ.</p>
      <div class="btns"><button class="chip primary" data-a="back">Понятно</button></div></div></div>`);
    this.on('[data-a="back"]', () => this.title());
  }

  newCareer() {
    const card = (k, title, text, btn) => `<div class="card role-card" style="flex:1"><h3>${title}</h3><p class="dim" style="line-height:1.5">${text}</p><button class="chip primary" data-r="${k}">${btn}</button></div>`;
    this.show(`<div class="scr"><h3>Новая карьера — какое кресло ваше?</h3>
      <div class="cols">
        ${card('pilot', 'Пилот · переднее кресло', 'Курс, высота, скорость, манёвр, двигатели, режим полёта, маршрут, аварийная посадка. Перед вами — пилотажный дисплей, навигация, EICAS, панель автопилота на козырьке, РУДы и ручка. За спиной: Ильина ведёт разведку, Гордеев — защиту. Они подсказывают, куда отвернуть и на какой эшелон уйти, но решение — ваше.', 'Занять кресло пилота')}
        ${card('recon', 'Штурман-разведчик · слева', 'Радар, РТР и анализатор, оптика, ЛОРОП, тепловизор, карта, анализ обстановки. Большая тактическая карта, экраны РТР и снимков, пульт сенсоров. В левом окне — крыло и земля. Ветров ведёт самолёт по вашим пеленгам, Гордеев настраивает защиту по вашей классификации.', 'Занять кресло разведчика')}
        ${card('combat', 'Боевой оператор · справа', 'СПО, MAWS, РЭП и её программы, ловушки, буксируемая ложная цель, ракеты самообороны, воздушные цели, истребители сопровождения. В правом окне — крыло и небо. Ильина даёт вам параметры станций, Ветров уводит самолёт по вашим командам.', 'Занять кресло оператора')}
      </div>
      <p class="dim" style="font-size:13px">Рутину вашего поста ведёт автоматика — её можно доверить целиком («займись защитой сам») или забрать себе. Решения приходят к вам.</p>
      <div class="btns"><button class="chip" data-a="back">Назад</button></div></div>`);
    this.on('[data-r]', (b) => { this.app.newCareer(b.dataset.r); this.hub(); });
    this.on('[data-a="back"]', () => this.title());
  }

  // ---------- штаб ----------
  hub(tab = 'mission') {
    const app = this.app, c = app.career;
    if (!app.nextMission) app.nextMission = app.makeMission();
    const m = app.nextMission;
    const st = stageFor(c.missionsDone);
    const plan = app.plan || (app.plan = { window: 'dusk', corridor: 1, pkg: m.pkgAvail.slice() });
    plan.pkg = plan.pkg.filter((k) => m.pkgAvail.includes(k));
    const tabs = [['mission', 'Задание'], ['crews', 'Экипажи'], ['aircraft', 'Самолёт'], ['enemy', 'Противник']];
    const head = `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
      <div><span class="tag">${esc(RANKS[c.rank])}</span><span class="tag">вылетов ${c.missionsDone}</span><span class="tag">этап: ${esc(STAGES[st].name)}</span><span class="tag">очки ${c.points}</span>${c.airframes > 1 ? `<span class="tag" style="color:var(--a)">борт №${c.airframes}</span>` : ''}</div>
      <div class="btns" style="margin:0">${tabs.map(([id, n]) => `<button class="chip${id === tab ? ' on' : ''}" data-tab="${id}">${n}</button>`).join('')}<button class="chip" data-a="menu">☰</button></div></div>`;
    let body = '';
    if (tab === 'mission') body = this.missionTab(m, plan);
    if (tab === 'crews') body = this.crewsTab();
    if (tab === 'aircraft') body = this.aircraftTab();
    if (tab === 'enemy') body = this.enemyTab(m, plan);
    this.show(`<div class="scr">${head}${body}</div>`);
    this.on('[data-tab]', (b) => this.hub(b.dataset.tab));
    this.on('[data-a="menu"]', () => this.title());
    if (tab === 'mission') {
      this.on('[data-w]', (b) => { plan.window = b.dataset.w; this.hub('mission'); });
      this.on('[data-cor]', (b) => { plan.corridor = +b.dataset.cor; this.hub('mission'); });
      this.on('[data-pk]', (b) => { const k = b.dataset.pk; plan.pkg = plan.pkg.includes(k) ? plan.pkg.filter((x) => x !== k) : [...plan.pkg, k]; this.hub('mission'); });
      this.on('[data-a="fly"]', () => app.startMission());
      this.on('[data-a="reroll"]', () => { app.reroll = (app.reroll || 0) + 1; app.nextMission = app.makeMission(); this.hub('mission'); });
      this.drawMini(m, plan);
    }
    if (tab === 'aircraft') this.on('[data-seat]', (b) => { c.playerRole = b.dataset.seat; app.save(); app.cockpit?.setSeat(c.playerRole); this.hub('aircraft'); });
    if (tab === 'aircraft') this.on('[data-up]', (b) => { const u = UPGRADES.find((x) => x.id === b.dataset.up); if (c.upPoints >= u.cost && !c.up[u.id]) { c.upPoints -= u.cost; c.up[u.id] = true; app.save(); app.audio.chime(); } this.hub('aircraft'); });
  }

  missionTab(m, plan) {
    const c = this.app.career;
    const post = enemyPosture(c.enemy, m.no, m.stage, plan.window, plan.corridor);
    const pkgCost = plan.pkg.filter((k) => CREW_DEFS[k].role === 'fighter').length;
    const pk = m.pkgAvail.map((k) => { const d = CREW_DEFS[k]; const on = plan.pkg.includes(k); return `<button class="chip${on ? ' on' : ''}" data-pk="${k}" title="${esc(d.desc)}">${d.call} · ${{ fighter: 'истребитель', awacs: 'ДРЛО', ew: 'РЭБ', tanker: 'заправщик', stealth: 'секретный' }[d.role]}</button>`; }).join('');
    return `<div class="cols">
      <div class="card brief" style="flex:1.3">
        <div><span class="tag">ЗАДАНИЕ №${m.no}</span><span class="tag">«${esc(m.code)}»</span></div>
        <h3 style="margin-top:8px">${esc(m.title)}</h3>
        <p>${esc(m.brief)}</p>
        <p class="hint">${esc(m.hint)}</p>
        <h5>Цели</h5>${m.objectives.map((o) => `<div class="obj no"><span class="st">○</span><span>${esc(o.text)}${o.required ? '' : ' <span class="dim">(доп.)</span>'}</span></div>`).join('')}
        ${post.notes.length ? `<h5>Разведсводка</h5><p style="color:var(--a)">${esc(post.notes.join(' '))}</p>` : ''}
      </div>
      <div class="card" style="flex:1">
        <canvas class="mini-map" id="mini" width="560" height="420"></canvas>
        <h5>Время вылета</h5><div class="seg">${Object.entries(TIME_WINDOWS).map(([k, w]) => `<button class="chip${plan.window === k ? ' on' : ''}" data-w="${k}">${w.label}</button>`).join('')}</div>
        <div class="dim" style="font-size:12px">Ночью оптика слепнет, но тепловизор работает лучше и нас труднее увидеть. Днём камеры эффективнее, но виден инверсионный след.</div>
        <h5>Коридор захода</h5><div class="seg">${CORRIDORS.map((k) => `<button class="chip${plan.corridor === k.id ? ' on' : ''}" data-cor="${k.id}">${k.name}</button>`).join('')}</div>
        <h5>Сопровождение</h5><div class="seg">${pk}</div>
        <div class="dim" style="font-size:12px">${pkgCost ? 'Истребители прикрытия защитят, но их самих видно — противник поймёт, что что-то происходит.' : 'Без истребителей вас некому прикрыть.'}</div>
        <div class="btns" style="margin-top:12px"><button class="chip primary" data-a="fly" style="font-size:15px;padding:10px 18px">На взлёт</button><button class="chip" data-a="reroll">Другое задание</button></div>
      </div></div>`;
  }

  drawMini(m, plan) {
    const cv = $('mini'); if (!cv) return;
    const ctx = cv.getContext('2d');
    const w = cv.width, h = cv.height, k = w / W;
    const T = (x, y) => [x * k, h - y * (h / H)];
    ctx.fillStyle = '#071012'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#0c2430'; ctx.beginPath(); ctx.moveTo(0, 0);
    for (let y = H; y >= 0; y -= 6) { const [px, py] = T(coastX(y), y); ctx.lineTo(px, py); }
    ctx.lineTo(0, h); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(255,90,79,0.7)'; ctx.setLineDash([6, 4]); ctx.beginPath();
    for (let x = 0; x <= W; x += 6) { const [px, py] = T(x, borderY(x)); x ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }
    ctx.stroke(); ctx.setLineDash([]);
    ctx.font = '600 11px monospace'; ctx.fillStyle = '#ff8a80'; ctx.fillText('ТЕРРИТОРИЯ ПРОТИВНИКА', 10, 16);
    // известные объекты
    for (const v of Object.values(this.app.career.intelMap)) { const [px, py] = T(v.x, v.y); const th = KINDS[v.kind]?.threat; ctx.fillStyle = th ? 'rgba(255,90,79,0.8)' : 'rgba(255,179,71,0.7)'; ctx.fillRect(px - 2, py - 2, 4, 4); if (th) { ctx.strokeStyle = 'rgba(255,90,79,0.2)'; ctx.beginPath(); ctx.arc(px, py, Math.min(th.range, 36) * k, 0, Math.PI * 2); ctx.stroke(); } }
    // аэродромы
    for (const ab of AIRBASES) { const [px, py] = T(ab.x, ab.y); ctx.strokeStyle = '#ffb347'; ctx.strokeRect(px - 3, py - 3, 6, 6); }
    const [hx, hy] = T(HOME.x, HOME.y); ctx.fillStyle = '#5ce0a8'; ctx.beginPath(); ctx.arc(hx, hy, 5, 0, Math.PI * 2); ctx.fill(); ctx.fillText('ЗАРЯ', hx + 8, hy + 4);
    // коридоры
    CORRIDORS.forEach((c) => { const [px, py] = T(c.x, borderY(c.x)); ctx.fillStyle = plan.corridor === c.id ? '#5ce0a8' : 'rgba(92,224,168,0.35)'; ctx.beginPath(); ctx.moveTo(px - 8, py + 10); ctx.lineTo(px + 8, py + 10); ctx.lineTo(px, py - 6); ctx.closePath(); ctx.fill(); });
    // район
    const [ax, ay] = T(m.aoi.x, m.aoi.y);
    ctx.strokeStyle = '#e070ff'; ctx.lineWidth = 2; ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.arc(ax, ay, m.aoi.r * k, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = '#e070ff'; ctx.fillText('РАЙОН ЗАДАНИЯ', ax + m.aoi.r * k + 4, ay);
    const cx = CORRIDORS[plan.corridor].x;
    const [sx, sy] = T(cx, borderY(cx) - 48);
    ctx.strokeStyle = 'rgba(224,112,255,0.6)'; ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(sx, sy); ctx.lineTo(...T(cx, borderY(cx) + 6)); ctx.lineTo(ax, ay); ctx.stroke();
  }

  crewsTab() {
    const c = this.app.career;
    const rows = Object.entries(CREW_DEFS).map(([k, d]) => {
      const cr = c.crews[k];
      return `<div class="crewrow"><div><div class="nm">${d.call} <span class="dim">· ${esc(d.name)}${cr.replaced ? ` (новый экипаж, ${cr.replaced})` : ''}</span></div><div class="ds">${esc(d.desc)}</div></div><div style="text-align:right;font-size:12px"><div>${crewTrustText(cr.trust)}</div><div class="dim">вылетов вместе: ${cr.missions}</div></div></div>`;
    }).join('');
    return `<div class="card"><h3>Экипажи</h3><p class="dim" style="font-size:13px">Доверие растёт с каждым удачным вылетом и разумными приказами. Опытный экипаж с высоким доверием чаще действует самостоятельно.</p>${rows}</div>`;
  }

  aircraftTab() {
    const c = this.app.career;
    const rows = UPGRADES.map((u) => `<div class="up"><div><div style="color:var(--g)">${esc(u.name)}</div><div class="dim" style="font-size:12px">${esc(u.desc)}</div></div>${c.up[u.id] ? '<span class="tag">установлено</span>' : `<button class="chip${c.upPoints >= u.cost ? ' primary' : ''}" data-up="${u.id}" ${c.upPoints >= u.cost ? '' : 'disabled'}>${u.cost} оч.</button>`}</div>`).join('');
    const seat = { pilot: 'пилот', recon: 'штурман-разведчик', combat: 'боевой оператор' };
    const crewCard = `<div class="card"><h3>Экипаж</h3><p class="dim" style="font-size:13px;line-height:1.5">Пилот — майор Алексей Ветров. Штурман-разведчик — капитан Марина Ильина. Боевой оператор — капитан Игорь Гордеев. Ваше кресло: <b style="color:var(--g)">${seat[c.playerRole] || 'пилот'}</b>.</p><div class="btns">${Object.entries(seat).map(([k, n]) => `<button class="chip${c.playerRole === k ? ' on' : ''}" data-seat="${k}">${n[0].toUpperCase() + n.slice(1)}</button>`).join('')}</div></div>`;
    return crewCard + `<div class="card"><h3>«Сирин» · изделие 701</h3><p class="dim" style="font-size:13px">Очки модернизации: <b style="color:var(--g)">${c.upPoints}</b>. Новые возможности открываются по мере карьеры.</p>${rows}
      <h5>Бортовой комплекс</h5><p class="dim" style="font-size:12.5px;line-height:1.5">Двигатели и топливная система · электросистема с ВСУ и АКБ · два контура охлаждения · гидросистемы A/B и резервный насос · трёхканальная ЭДСУ · автопилот · инерциальная, спутниковая и астроинерциальная навигация · метеорадар · разведывательная РСА · пассивная РТР и анализатор сигналов · радиоперехват · ИК-обзор · оптика, длиннофокусная камера, тепловизор · СПО и предупреждение о ракетной атаке · РЭП с настраиваемыми программами, автомат ловушек, буксируемая ложная цель, две ракеты самообороны · система снижения заметности · защищённая и спутниковая связь · вычислительный комплекс с автоанализом разведданных · диагностика и контроль повреждений · аварийный режим.</p></div>`;
  }

  enemyTab(m, plan) {
    const mem = this.app.career.enemy;
    const hTot = Object.values(mem.hours).reduce((a, b) => a + b, 0);
    const eTot = mem.entry.reduce((a, b) => a + b, 0);
    const hoursTxt = hTot ? Object.entries(mem.hours).filter(([, v]) => v).map(([k, v]) => `${TIME_WINDOWS[k].label.toLowerCase()} — ${v}`).join(', ') : 'нет данных';
    const entryTxt = eTot ? CORRIDORS.map((c, i) => `${c.name.toLowerCase()} — ${mem.entry[i] || 0}`).join(', ') : 'нет данных';
    const esc2 = mem.escalation;
    const posture = esc2 < 2 ? 'Обычная боевая служба. О разведчике противник, вероятно, не знает.' : esc2 < 5 ? 'Противник заметил закономерность: появились дополнительные патрули.' : esc2 < 9 ? 'Усилена ПВО на вероятных маршрутах. Появляются ложные цели и засады.' : 'Противник ведёт целенаправленную охоту: специальные группы перехвата, РЭБ, засады на отходе.';
    return `<div class="card brief"><h3>Что противник знает о нас</h3>
      <p>${esc(posture)}</p>
      <div class="kv"><span class="k">Засечек всего</span><span>${mem.detections}</span>
      <span class="k">Время вылетов</span><span>${esc(hoursTxt)}</span>
      <span class="k">Коридоры</span><span>${esc(entryTxt)}</span>
      <span class="k">Наши сигнатуры</span><span>${mem.sigKnown < 0.2 ? 'практически неизвестны' : mem.sigKnown < 0.5 ? 'частично изучены' : 'хорошо изучены — РТР противника нас узнаёт'}</span>
      <span class="k">Новые перехватчики</span><span>${mem.hunterSeen ? 'замечен неизвестный тип — специально под нас' : 'не замечены'}</span>
      ${mem.wreck ? '<span class="k">Обломки</span><span style="color:var(--r)">противник изучил обломки нашего борта</span>' : ''}</div>
      <p class="hint">Меняйте время, коридоры и маршруты. Избегайте лишних излучений — каждый импульс РСА и каждая передача по спутнику учат противника.</p></div>`;
  }

  // ---------- дебрифинг ----------
  debrief(G, out) {
    const r = G.result, m = G.mission;
    const op = operationOutcome(G, r);
    const tierTxt = TIERS[G.enemy.mem.peakTier ?? 0];
    const lost = r.lostAllies.map((f) => f.call).join(', ');
    const lines = r.lines.map((l) => `<div class="obj ${l.done ? 'done' : l.fail ? 'fail' : 'no'}"><span class="st">${l.done ? '✔' : l.fail ? '✘' : '○'}</span><span>${esc(l.text)}</span></div>`).join('');
    this.show(`<div class="scr">
      <div class="cols">
        <div class="card" style="flex:1">
          <div><span class="tag">«${esc(m.code)}»</span><span class="tag">${esc(m.title)}</span></div>
          <div class="grade" style="color:${r.success ? 'var(--g)' : G.ac.phase === 'lost' ? 'var(--r)' : 'var(--a)'};margin:8px 0">${esc(r.grade)}</div>
          <div class="big">${r.score}<span class="dim" style="font-size:14px"> / 100</span></div>
          <h5>Цели</h5>${lines}
          ${op ? `<h5>Итог операции</h5><p style="line-height:1.5">${esc(op)}</p>` : ''}
          <h5>Разведданные</h5><div class="kv"><span class="k">Контактов</span><span>${G.intel.contacts.length} · подтверждено ${G.intel.contacts.filter((c) => c.confirmed).length}</span>
          <span class="k">Точность</span><span>${Math.round(r.acc * 100)}%</span><span class="k">Ложные цели</span><span>распознано ${r.decoyRight}${r.falseReal ? `, переданы как настоящие: ${r.falseReal}` : ''}</span>
          ${r.landedDelivered ? `<span class="k">Доставлено</span><span>${r.landedDelivered} записей — на борту после посадки</span>` : ''}</div>
        </div>
        <div class="card" style="flex:1">
          <canvas class="mini-map" id="truth" width="560" height="420"></canvas>
          <div class="dim" style="font-size:12px;margin:4px 0">Раскрытая обстановка: точки — что было на самом деле, круги — что увидели вы.</div>
          <h5>Противник</h5><div class="kv"><span class="k">Пик тревоги</span><span>${esc(tierTxt)}</span><span class="k">Засечек нас</span><span>${G.enemy.detLog.length}</span><span class="k">Пусков по нам</span><span>${G.combat.missiles.filter((x) => x.target === 'player').length || G.combat.engagements}</span><span class="k">Попаданий</span><span>${G.combat.hitsTaken}</span></div>
          <h5>Экипажи</h5><div style="font-size:13px;line-height:1.5">${lost ? `<span style="color:var(--r)">Потери: ${esc(lost)}.</span> ` : 'Все экипажи вернулись. '}${out.crewNotes.map(esc).join(' ')}</div>
          <h5>Карьера</h5><div style="font-size:13px;line-height:1.5">+${out.pts} оч. ${out.rankUp ? `<b style="color:var(--g)">Новое звание: ${esc(RANKS[this.app.career.rank])}!</b> ` : ''}${out.notes.map(esc).join(' ')}</div>
          <div class="btns" style="margin-top:12px"><button class="chip primary" data-a="hub">В штаб</button></div>
        </div></div></div>`);
    this.on('[data-a="hub"]', () => this.hub());
    this.drawTruth(G);
  }

  drawTruth(G) {
    const cv = $('truth'); if (!cv) return;
    const ctx = cv.getContext('2d');
    const a = G.mission.aoi;
    const R = Math.max(a.r * 2.2, 90);
    const w = cv.width, h = cv.height, k = h / (R * 2);
    const T = (x, y) => [w / 2 + (x - a.x) * k, h / 2 - (y - a.y) * k];
    ctx.fillStyle = '#071012'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(255,90,79,0.6)'; ctx.setLineDash([5, 4]); ctx.beginPath();
    for (let x = a.x - R * 2; x < a.x + R * 2; x += 3) { const [px, py] = T(x, borderY(x)); x === a.x - R * 2 ? ctx.moveTo(px, py) : ctx.lineTo(px, py); }
    ctx.stroke(); ctx.setLineDash([]);
    // путь
    ctx.strokeStyle = 'rgba(224,112,255,0.6)'; ctx.beginPath();
    G.ac.history.forEach((p, i) => { const [px, py] = T(p.x, p.y); i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }); ctx.stroke();
    // засечки противником
    for (const d of G.enemy.detLog) { const [px, py] = T(d.x, d.y); ctx.fillStyle = 'rgba(255,90,79,0.35)'; ctx.fillRect(px - 1.5, py - 1.5, 3, 3); }
    ctx.font = '600 11px monospace';
    for (const o of G.objects) {
      const [px, py] = T(o.x, o.y);
      if (px < 0 || py < 0 || px > w || py > h) continue;
      const kd = KINDS[o.kind];
      ctx.fillStyle = kd.decoy ? '#7d948f' : kd.threat ? '#ff5a4f' : '#ffb347';
      ctx.beginPath(); ctx.arc(px, py, 3.5, 0, Math.PI * 2); ctx.fill();
      if (o.missionTag) { ctx.fillStyle = '#e6efec'; ctx.fillText(kd.short, px + 5, py - 4); }
      const c = G.intel.get(o);
      if (c) { const [cx, cy] = T(c.x, c.y); ctx.strokeStyle = c.best === o.kind || (c.best === 'decoy' && kd.decoy) ? 'rgba(92,224,168,0.8)' : 'rgba(255,179,71,0.8)'; ctx.beginPath(); ctx.arc(cx, cy, Math.max(3, c.err * k), 0, Math.PI * 2); ctx.stroke(); ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(px, py); ctx.stroke(); }
    }
  }

  // ---------- меню и настройки ----------
  pause(onResume) {
    const app = this.app;
    this.show(`<div class="title-wrap"><div class="logo" style="font-size:30px">ПАУЗА</div><div class="menu">
      <button class="chip primary" data-a="res">Продолжить</button>
      <button class="chip" data-a="set">Настройки</button>
      <button class="chip warn" data-a="abort">Прервать задание — возвращаемся на базу</button>
      <button class="chip danger" data-a="quit">Выйти в штаб без результата</button></div></div>`);
    this.on('[data-a="res"]', () => { this.hide(); onResume(); });
    this.on('[data-a="set"]', () => this.settings(() => this.pause(onResume)));
    this.on('[data-a="abort"]', () => { this.hide(); onResume(); app.G.crew.prepareEgress(true); app.G.timeScale = 16; app.G.crewSay('Понял, задание сворачиваем. Идём домой.', 2, 'pilot'); });
    this.on('[data-a="quit"]', () => { app.abandon(); });
  }

  settings(back) {
    const s = this.app.settings;
    const seg = (key, opts) => `<div class="seg">${opts.map(([v, n]) => `<button class="chip${s[key] === v ? ' on' : ''}" data-k="${key}" data-v="${v}">${n}</button>`).join('')}</div>`;
    this.show(`<div class="scr"><div class="card"><h3>Настройки</h3>
      <h5>Голоса экипажа</h5>${seg('voice', [[true, 'Вкл'], [false, 'Выкл']])}
      <h5>Озвучивать радиообмен союзников</h5>${seg('radioVoice', [[true, 'Вкл'], [false, 'Выкл']])}
      <h5>Звук</h5>${seg('volume', [[0, 'Выкл'], [0.4, 'Тихо'], [0.7, 'Норма'], [1, 'Громко']])}
      <h5>Качество графики</h5>${seg('quality', [['low', 'Экономно'], ['mid', 'Средне'], ['high', 'Высоко']])}
      <h5>Графика${s.gfxLost ? ' <span class="dim" style="font-weight:400">— видеочип сбрасывал графику, включён безопасный режим</span>' : s.gfx === 'auto' && s.gfxAutoCompat ? ' <span class="dim" style="font-weight:400">— автоматически включена совместимость</span>' : ''}</h5>${seg('gfx', [['auto', 'Авто'], ['compat', 'Совместимость'], ['full', 'Полная']])}
      <p class="dim" style="font-size:12px;margin:2px 0 6px">Если картинка засвечена или белая — выберите «Совместимость»: без теней и отражений, простые материалы. Тени и отражения включаются только на качестве «Высоко».</p>
      <p class="dim mono" style="font-size:10px;margin:0 0 6px;opacity:.7">${this.app.diagText ? this.app.diagText() : ''}</p>
      <h5>Яркость картинки</h5>${seg('bright', [[0.85, 'Темнее'], [1, 'Обычная'], [1.2, 'Светлее'], [1.4, 'Ещё светлее']])}
      <h5>Кадров в секунду</h5>${seg('fps', [[30, '30 — легче телефону'], [60, '60 — плавнее']])}
      <h5>Яркость дисплеев</h5>${seg('mfd', [[0.6, 'Ночная'], [1, 'Обычная'], [1.3, 'Яркая']])}
      <h5>Подсветка кабины</h5>${seg('flood', [[0.15, 'Минимум'], [0.5, 'Мягкая'], [1, 'Яркая']])}
      <div class="btns" style="margin-top:12px"><button class="chip primary" data-a="back">Готово</button><button class="chip danger" data-a="wipe">Сбросить карьеру</button></div></div></div>`);
    this.el.querySelectorAll('[data-k]').forEach((b) => (b.onclick = () => {
      const v = b.dataset.v;
      s[b.dataset.k] = v === 'true' ? true : v === 'false' ? false : isNaN(+v) ? v : +v;
      if (b.dataset.k === 'gfx' && v === 'auto') { s.gfxAutoCompat = false; s.gfxLost = 0; } // перепроверить заново (полностью — после перезапуска игры)
      if (b.dataset.k === 'gfx') this.app.scheduleWhiteChecks();
      this.app.applySettings();
      this.settings(back);
    }));
    this.on('[data-a="back"]', () => back());
    this.on('[data-a="wipe"]', () => { if (confirm('Удалить карьеру без возможности восстановления?')) { this.app.wipe(); this.title(); } });
  }
}
