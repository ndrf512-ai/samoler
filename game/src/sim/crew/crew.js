// Экипаж «Сирина»: один самолёт, три человека, единая система решений.
//
// Пилот, штурман-разведчик и боевой оператор работают с одной общей картиной
// обстановки (Picture). Каждый отвечает за свою зону, но никто не работает
// изолированно: разведчик даёт данные → оператор оценивает угрозу и готовит
// защиту → пилот выбирает манёвр → манёвр меняет картину для разведчика.
//
// Одну из ролей занимает игрок. Рутину его зоны по-прежнему ведёт автоматика,
// а всё, что требует решения, приходит к нему как предложение — от автоматики
// его поста или от товарищей по экипажу.
import { dist, rnd, pickOne, plural, fmtHdg } from '../../core/util.js';
import { HOME } from '../../world/world.js';
import { ROLES } from './members.js';
import { Picture } from './picture.js';
import { PilotAgent, ALTERNATES } from './pilot.js';
import { ReconAgent } from './recon.js';
import { CombatAgent } from './combat.js';
import { makeMonitors } from './monitors.js';
import { execIntent, resolveContact, DOMAIN } from './commands.js';
import { AREAS } from '../systems.js';

export { ALTERNATES, ROLES };

// старые сохранения: «operator» — это штурман-оператор тандемной кабины
export const normRole = (r) => (r === 'operator' ? 'recon' : ROLES[r] ? r : 'pilot');

export class Crew {
  constructor(G, playerRole) {
    this.G = G;
    this.playerRole = normRole(playerRole);
    this.pic = new Picture(G);
    this.control = {
      flight: this.playerRole === 'pilot' ? 'player' : 'ai',
      sensors: 'ai',
      defense: 'ai',
    };
    this.autonomy = 0.65;
    this.said = new Set();
    this.suspect = 0;
    this.stress = 0;
    this.level = 0;
    this.egressing = false;
    this.coopDF = false;
    this.lastContact = null;
    this.pending = null;
    this.chatT = 70;
    this.pilot = new PilotAgent(this, this.playerRole === 'pilot');
    this.recon = new ReconAgent(this, this.playerRole === 'recon');
    this.combat = new CombatAgent(this, this.playerRole === 'combat');
    this.members = [this.pilot, this.recon, this.combat];
    this.by = { pilot: this.pilot, recon: this.recon, combat: this.combat };
    this.monitors = makeMonitors(this);
    for (const m of this.members) m.wire();
    this.wireCommon();
  }

  // ---------- кто есть кто ----------
  get me() { return this.by[this.playerRole]; }
  get ai() { return this.members.filter((m) => !m.isPlayer); }
  // совместимость: «напарник» — первый член экипажа под управлением ИИ
  get name() { return this.ai[0].name; }
  get role() { return this.playerRole === 'pilot' ? 'operator' : 'pilot'; }
  get activity() { return this.ai[0].activity; }
  ownerKey(area) {
    for (const m of this.members) if (m.areas.has(area)) return m.key;
    return 'pilot';
  }
  owner(area) { return this.by[this.ownerKey(area)]; }
  isMine(area) { return !this.owner(area).isPlayer; }
  delegated(key) { return { pilot: this.control.flight, recon: this.control.sensors, combat: this.control.defense }[key] === 'ai'; }
  // кто скажет вместо роли, которую занимает игрок
  speaker(key = 'pilot') {
    const m = this.by[key] || this.pilot;
    if (!m.isPlayer) return m;
    return this.ai.find((x) => x.key === ({ pilot: 'combat', recon: 'pilot', combat: 'pilot' })[key]) || this.ai[0];
  }
  say(text, prio = 1, key = 'pilot') { this.speaker(key).say(text, prio); }
  // реплика «от имени» роли, даже если это роль игрока (подсказка поста)
  sayAs(key, text, prio = 1) { (this.by[key] || this.pilot).say(text, prio); }

  // наблюдение и предложение — от хозяина зоны
  observe(area, text, id, kind = 'watch') { this.owner(area).observe(area, text, id, kind); }
  propose(spec) { this.owner(spec.area || 'airframe').propose(spec); }
  setActivity(text, area = 'systems', look = 'panel', hands = null) { this.owner(area).setActivity(text, area, look, hands); }

  // Через сколько секунд человек отреагирует (сим-время)
  later(sec, fn) { this.G.timers.push({ t: this.G.t + sec * (0.8 + rnd() * 0.5), fn }); }

  // Запрос одного члена экипажа другому. Если адресат — игрок, это предложение
  // ему; если ИИ — он отвечает и выполняет с человеческой задержкой.
  // req: { id, say, player, ack, act, area, prio, timeout, def, check, decline }
  ask(from, toKey, req) {
    const G = this.G, to = this.by[toKey];
    if (G.proposals.some((p) => p.id === req.id)) return 'pending';
    this._askT ||= {};
    if (G.t - (this._askT[req.id] ?? -999) < (req.cool ?? 20)) return 'recent';
    this._askT[req.id] = G.t;
    if (to.isPlayer && !this.delegated(toKey)) {
      from.propose({
        id: req.id, area: req.area || 'flight', text: req.player || req.say,
        accept: () => { req.act?.(); },
        decline: () => { if (req.decline) req.decline(); else from.say(pickOne(['Понял.', 'Принято, без изменений.', 'Ладно.']), 0); },
        timeout: req.timeout || 20, def: req.def || 'accept',
      });
      return 'player';
    }
    if (req.say) from.say(req.say, req.prio ?? 1, to);
    this.later(req.delay ?? 2.2, () => {
      if (req.check && !req.check()) return;
      const r = req.act?.();
      const ack = typeof req.ack === 'function' ? req.ack(r) : req.ack;
      // роль игрока, доверенная автоматике: выполняет автоматика его поста
      if (ack) to.say(to.isPlayer ? `Автоматика по запросу (${from.name}): ${ack}` : ack, req.prio ?? 1, from);
    });
    return 'ai';
  }

  // ---------- общие подписки ----------
  wireCommon() {
    const G = this.G, bus = G.bus;
    bus.on('autoAction', (ev) => {
      const own = this.owner(ev.area);
      if (ev.level === 'warning') { ev.spoken = true; this.stress = Math.min(1, this.stress + 0.25); own.setActivity(`Аварийная процедура: ${AREAS[ev.area]?.name.toLowerCase() || ''}`, ev.area, 'panel'); own.say(ev.text, 3); return; }
      if (ev.level === 'caution') { ev.spoken = true; own.setActivity(`Устраняю: ${AREAS[ev.area]?.name.toLowerCase() || ''}`, ev.area, 'panel'); own.say(ev.text, 2); return; }
      if (!own.isPlayer && G.t - (own._autoT ?? -99) > 20) { ev.spoken = true; own._autoT = G.t; own.say(ev.text, 1); }
    });
    bus.on('sysDecision', (spec) => {
      const own = this.owner(spec.area);
      G.decide({ ...spec, from: own.name, fromRole: own.key, text: (own.isPlayer ? '' : 'Автоматика не справляется. ') + spec.text });
    });
    bus.on('decisionDone', ({ d, o }) => this.reactDecision(d, o));
    bus.on('waypoint', ({ wp }) => { if (wp.say) this.say(wp.say, 1, 'pilot'); });
    bus.on('enemyDetect', () => { this.suspect = Math.min(1, this.suspect + 0.04); });
  }

  reactDecision(d, o) {
    if (!o || d.auto) return;
    const risky = /риск|продолж|как есть|напрям|остав/i.test(o.label);
    const safe = /домой|посад|уход|отвер|огранич|выключ|обой|малый|пониж/i.test(o.label);
    const who = this.speaker(d.fromRole || 'pilot');
    this.later(1.2, () => {
      if (risky) who.say(pickOne(['Рискуем. Ладно, я слежу.', 'Принял. Но если пойдёт хуже — скажу сразу.', 'Хорошо. Держу руку на пульсе.']), 1);
      else if (safe) who.say(pickOne(['Правильно.', 'Разумно.', 'Согласен, делаю.']), 1);
    });
  }

  // ---------- главный цикл ----------
  update(dt, dtReal) {
    const G = this.G;
    if (dt > 0) {
      this.pic.update(dt);
      for (const m of this.monitors) m.update(dt);
      for (const m of this.members) m.update(dt);
      this.stress = Math.max(0, this.stress - dt * 0.004);
    }
    if (dtReal > 0 && this.isCalm()) {
      this.chatT -= dtReal;
      if (this.chatT <= 0) { this.chatT = 45 + rnd() * 70; this.chatter(); }
    }
  }

  isCalm() {
    const G = this.G;
    return this.pic.level < 2 && !G.combat.threatToUs().length && !G.decisions.length && !G.proposals.length && G.enemy.tier < 3
      && performance.now() - (G.lastMsgAt || 0) > 16000 && this.level < 2 && G.ac.phase === 'cruise';
  }

  // Экипаж разговаривает и тогда, когда игрок молчит: сверяет данные,
  // спрашивает друг друга, делится наблюдениями.
  chatter() {
    const G = this.G, ac = G.ac, P = this.pilot, R = this.recon, C = this.combat;
    const topics = [];
    const both = (a, b) => !a.isPlayer && !b.isPlayer;
    const S = G.sensors;
    if (both(P, R)) topics.push(() => {
      P.say(`${R.name}, что в эфире?`, 0, R);
      this.later(2.5, () => R.say(R.airBrief(), 0, P));
    });
    if (both(P, C)) topics.push(() => {
      P.say(pickOne([`${C.name}, как сзади?`, `${C.name}, что по угрозам?`]), 0, C);
      this.later(2.5, () => C.say(C.brief(), 0, P));
    });
    if (both(R, P) && ac.currentWp()) topics.push(() => {
      const w = ac.currentWp();
      R.say(`${P.name}, сколько до «${w.name.toLowerCase()}»?`, 0, P);
      this.later(2, () => P.say(`Минут ${Math.max(1, Math.round(ac.etaTo(w.x, w.y) / 60))}. Курс ${fmtHdg(ac.hdg)}, держу ровно.`, 0, R));
    });
    if (both(C, R)) {
      const tr = S.tracks.find((t) => t.active && !t.air && t.progress > 0.5);
      if (tr) topics.push(() => {
        C.say(`${R.name}, ${tr.id} — это кто?`, 0, R);
        this.later(2.5, () => R.say(`${tr.classText}. ${tr.fix ? `Место ±${tr.fix.errMaj.toFixed(1)} км.` : 'Места пока нет.'} ${G.intel.threatOf(G.intel.get(tr.obj) || {}) ? 'Опасный.' : ''}`.trim(), 0, C));
        this.later(5.5, () => { if (C.tuneFor(tr, true)) C.say(`Понял. Держу программу РЭП под ${tr.band}-диапазон.`, 0, R); });
      });
    }
    if (both(P, R) || both(P, C)) topics.push(() => {
      const f = P.fuelToHome();
      P.say(`Курс стабилен. ${f.ok ? 'Топливо по плану' : 'Топливо впритык'}, ${(G.sys.fuel.kg / 1000).toFixed(1)} тонны.`, 0);
      const o = !R.isPlayer ? R : C;
      this.later(2, () => o.say(pickOne(['Принято.', 'Понял.', 'Есть.']), 0, P));
    });
    // свои реплики каждого — о небе, о деле, о прошлом
    for (const m of this.ai) topics.push(() => m.ambient());
    const t = pickOne(topics);
    t?.();
  }

  // ---------- приказы игрока ----------
  // p.crewRole — к кому обратились (если обратились); иначе намерение
  // уходит тому, в чью зону оно попадает.
  // Приказ своей зоны игрок отдаёт автоматике своего поста — отвечает она.
  handle(p) {
    const G = this.G;
    const groups = new Map();
    const addressed = p.crewRole && this.by[p.crewRole] && !this.by[p.crewRole].isPlayer ? this.by[p.crewRole] : null;
    for (const it of p.intents) {
      const dom = DOMAIN[it.intent];
      const who = dom ? this.by[dom] : (addressed || this.ai[0]);
      if (!groups.has(who)) groups.set(who, []);
      groups.get(who).push(it);
    }
    if (!p.intents.length) {
      const who = addressed || this.ai[0];
      who.say(pickOne(['Не понял тебя. Скажи иначе — например: «курс 270», «запеленгуй источник», «готовь защиту», «уходим домой».', 'Повтори, не разобрал.']), 2);
      return;
    }
    let delay = 0;
    for (const [who, its] of groups) {
      const run = () => {
        const done = new Set(), replies = [];
        for (const it of its) {
          if (done.has(it.intent)) continue;
          done.add(it.intent);
          const r = execIntent(who, it, p);
          if (r) replies.push(r);
        }
        const txt = replies.join(' ');
        if (txt) who.say(txt, 2);
      };
      // обратились к одному, а это зона другого — тот передаёт
      if (addressed && addressed !== who && !who.isPlayer) { addressed.say(`Это к ${who.dat}.`, 1, who); delay += 1.5; }
      if (delay === 0) run(); else G.timers.push({ t: G.t + delay, fn: run });
      delay += 1.2;
    }
  }

  // ---------- совместимость с прежним API напарника ----------
  resolveContact(ref, fb = true) { return resolveContact(this.recon, ref, fb); }
  prepareEgress(execute) { return this.pilot.prepareEgress(execute); }
  emergencyLanding() { return this.pilot.emergencyLanding(); }
  missileDefense(m) { return this.combat.missileDefense(m); }
  refuelAvailable(f) { return this.pilot.refuelAvailable(f); }
  systemCheck() { return this.pilot.systemCheck(); }
  damageReport() { return this.pilot.damageReport(); }
  fuelToHome() { return this.pilot.fuelToHome(); }
  planEgress() { return this.pilot.planEgress(); }
  nearestAlternate() { return this.pilot.nearestAlternate(); }
  enemyEstimate() { return this.combat.enemyEstimate(); }
  missionReport() { return this.recon.missionReport(); }
  signalReport() { return this.recon.signalReport(); }
  get egressPoint() { return this.pilot.egressPoint; }
}

export { HOME, dist, plural };
