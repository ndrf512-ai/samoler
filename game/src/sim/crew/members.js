// Члены экипажа: пилот, штурман-разведчик, боевой оператор.
// Каждый — человек со своим местом в кабине, своей зоной ответственности,
// голосом и текущей работой. Один из них — игрок.

export const ROLES = {
  pilot: {
    key: 'pilot', name: 'Ветров', dat: 'Ветрову', call: 'Командир', full: 'майор Алексей Ветров', title: 'пилот', short: 'ПИЛОТ', fem: false,
    areas: ['flight', 'engines', 'fuel', 'electrical', 'hydraulics', 'airframe'],
    voice: { pitch: 0.9, rate: 1.04 },
    desc: 'Курс, высота, скорость, манёвр, двигатели, полётный режим, навигация по маршруту. Сидит впереди, перед ним — органы управления самолётом.',
  },
  recon: {
    key: 'recon', name: 'Ильина', dat: 'Ильиной', call: 'Штурман', full: 'капитан Марина Ильина', title: 'штурман-разведчик', short: 'РАЗВЕДКА', fem: true,
    areas: ['sens', 'nav', 'comm', 'comp', 'cooling'],
    voice: { pitch: 1.2, rate: 1.06 },
    desc: 'Радар, разведывательные сенсоры, оптика и ИК, радиоэлектронная разведка, карта, обнаружение и анализ обстановки. Место слева за пилотом, у левого окна.',
  },
  combat: {
    key: 'combat', name: 'Гордеев', dat: 'Гордееву', call: 'Оператор', full: 'капитан Игорь Гордеев', title: 'боевой оператор', short: 'ЗАЩИТА', fem: false,
    areas: ['def', 'weapons', 'allies'],
    voice: { pitch: 0.78, rate: 1.0 },
    desc: 'Предупреждение об угрозах, оборонительные системы, РЭБ, ловушки, ракеты самообороны, воздушные цели, взаимодействие с истребителями сопровождения. Место справа за пилотом, у правого окна.',
  },
};

export class Member {
  constructor(crew, key, isPlayer) {
    const r = ROLES[key];
    Object.assign(this, { key, name: r.name, dat: r.dat, call: r.call, full: r.full, title: r.title, short: r.short, fem: r.fem, voice: r.voice, desc: r.desc });
    this.crew = crew;
    this.G = crew.G;
    this.areas = new Set(r.areas);
    this.isPlayer = isPlayer;
    this.activity = { text: isPlayer ? 'Вы' : 'Предполётная проверка', area: 'systems', look: 'panel', hands: 'console', t: 0, to: null };
    this.lastSaid = -99;
  }

  get control() { return this.crew.control; }
  get said() { return this.crew.said; }
  // как к нему обращаются в экипаже: игрока зовут по должности
  get addr() { return this.isPlayer ? this.call : this.name; }
  // род глагола: «засёк/засекла»
  g(m, f) { return this.fem ? f : m; }
  // своя рутина: ИИ (или автоматика поста игрока, если он её доверил)
  get auto() { return !this.isPlayer || this.crew.delegated(this.key); }

  // Реплика по внутренней связи. Если это роль игрока — подсказка автоматики его станции.
  say(text, prio = 1, to = null) {
    if (!text) return;
    const G = this.G;
    this.lastSaid = G.t;
    if (this.isPlayer) {
      if (prio >= 1) G.comms.station(this, text, prio);
      return;
    }
    if (to) this.activity.to = to;
    this.activity.talkT = G.t;
    G.comms.crew(text, prio, this);
  }

  observe(area, text, id, kind = 'watch') {
    this.setActivity(kind === 'resolved' ? 'Наблюдение за обстановкой' : `Слежу: ${text.split(/[.—,]/)[0].toLowerCase().slice(0, 40)}`, area, 'panel');
    this.say(text, 1);
    this.G.bus.emit('crewObserve', { area, text, id, kind, who: this.key });
  }

  // Действие своей зоны: ИИ выполняет и докладывает; у игрока — предложение
  // от автоматики его поста (рутину он может доверить ей целиком).
  act(spec) {
    if (this.isPlayer && !this.crew.delegated(this.key) && !spec.reflex) {
      this.propose({ id: spec.id, area: spec.area, text: spec.player || spec.text, accept: spec.fn, decline: spec.decline, timeout: spec.timeout || 15, def: spec.def || 'accept' });
      return false;
    }
    spec.fn?.();
    if (spec.text) this.say(spec.text, spec.prio ?? 1);
    return true;
  }

  setActivity(text, area = 'systems', look = 'panel', hands = null) {
    if (this.isPlayer) return;
    this.activity = { text, area, look, hands: hands || 'console', t: this.G.t, to: this.activity.to, talkT: this.activity.talkT };
  }

  // Рекомендация от этого члена экипажа игроку (если решение за ролью игрока)
  propose(spec) { this.G.propose({ ...spec, from: this.name, fromRole: this.key }); }
}
