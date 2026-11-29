// Связь: внутренняя (экипаж), радио с союзниками, «Центр», перехват.
// Сообщения ИИ приходят с естественной задержкой; при помехах — искажаются.
import { rnd, clamp } from '../core/util.js';
import { parse } from '../nlu/parser.js';

export class Comms {
  constructor(G) {
    this.G = G;
    this.log = [];
    this.queue = [];
    this.losTx = 0;
    this.lastAlly = null;
    this.channel = 'copilot';
    this.recent = new Map();
    this.unread = 0;
  }

  push(msg) {
    const G = this.G;
    msg.t = G.t; msg.clock = G.weather.clock;
    this.log.push(msg);
    if (this.log.length > 300) this.log.shift();
    G.bus.emit('msg', msg);
    if (msg.kind !== 'player') this.unread++;
  }

  enqueue(msg, delay) {
    // порядок реплик одного отправителя сохраняется
    this.lastAt = this.lastAt || {};
    const now = performance.now();
    let at = now + delay * 1000;
    const prev = this.lastAt[msg.from] || 0;
    if (at < prev + 700) at = prev + 700 + rnd() * 400;
    // напарник не тараторит: неважные реплики — с паузой, фоновые — отбрасываются при болтовне
    if (msg.kind === 'crew' && (msg.prio ?? 1) <= 1) {
      const lastCrew = this.lastAt.__crew || 0;
      if ((msg.prio ?? 1) === 0 && now - lastCrew < 20000) return;
      if (at < lastCrew + 2500) at = lastCrew + 2500;
    }
    this.lastAt[msg.from] = at;
    if (msg.kind === 'crew') this.lastAt.__crew = at;
    this.queue.push({ msg, at });
  }

  // реплика напарника (внутренняя связь)
  crew(text, prio = 1, src = 'crew') {
    const k = text.slice(0, 60);
    const now = performance.now();
    if (this.recent.has(k) && now - this.recent.get(k) < 12000) return;
    this.recent.set(k, now);
    const from = this.G.copilot ? this.G.copilot.name : 'Напарник';
    this.enqueue({ from, kind: 'crew', text, prio, src }, prio >= 3 ? 0.05 : 0.35 + rnd() * 0.6);
  }

  incoming(call, text, opt = {}) {
    const G = this.G;
    let t = text;
    const jam = G.enemy ? G.enemy.jamming : 0;
    let delay = 0.8 + rnd() * 1.6 + jam * 3;
    if (jam > 0.2 && rnd() < jam) t = garble(t, jam);
    if (opt.ally) this.lastAlly = opt.ally.key;
    this.enqueue({ from: call, kind: 'radio', text: t, ally: opt.ally?.key, question: opt.question }, delay);
  }

  command(text, delay = 2) {
    this.enqueue({ from: 'Центр', kind: 'command', text }, delay + rnd());
  }

  system(text) { this.push({ from: 'БОРТ', kind: 'sys', text }); }
  intercept(text) { this.push({ from: 'ПЕРЕХВАТ', kind: 'intercept', text }); }

  update(dt) {
    const now = performance.now();
    if (this.losTx > 0) this.losTx = Math.max(0, this.losTx - dt);
    if (!this.queue.length) return;
    this.queue.sort((a, b) => a.at - b.at);
    while (this.queue.length && this.queue[0].at <= now) {
      const { msg } = this.queue.shift();
      this.push(msg);
    }
  }

  // Игрок пишет сообщение
  send(text, forcedTo = null) {
    const G = this.G;
    text = String(text || '').trim();
    if (!text) return;
    const pend = G.allies.flights.filter((f) => f.pending && !f.lost).sort((a, b) => b.lastSaid - a.lastSaid)[0];
    const ctx = {
      hdg: G.ac.hdg,
      defaultTo: forcedTo || this.channel,
      lastAlly: this.lastAlly,
      pendingAlly: pend?.key,
      pendingCopilot: G.decisions.length || G.proposals.length ? 'copilot' : null,
      pendingPref: pend && (!(G.decisions.length || G.proposals.length) || pend.lastSaid > Math.max(G.decisions[G.decisions.length - 1]?.t0 ?? -1, G.proposals[G.proposals.length - 1]?.t0 ?? -1)) ? 'ally' : 'copilot',
    };
    const p = parse(text, ctx);
    const toLabel = p.to[0] === 'copilot' ? (G.copilot?.name || 'экипаж') : p.to[0] === 'all' ? 'всем' : p.to[0] === 'command' ? 'Центр' : (G.allies.get(p.to[0])?.call || p.to[0]);
    this.push({ from: 'Вы', to: toLabel, kind: 'player', text });
    G.bus.emit('playerSaid', p);
    G.dispatch(p);
  }
}

function garble(t, j) {
  const w = t.split(' ');
  return w.map((x) => (rnd() < j * 0.35 ? (rnd() < 0.5 ? '…' : '[помехи]') : x)).join(' ').replace(/(\[помехи\] ?){2,}/g, '[помехи] ');
}

export { clamp };
