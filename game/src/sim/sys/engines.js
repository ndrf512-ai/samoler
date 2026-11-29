// Двигатели с цифровой системой управления (FADEC).
// Автоматика держит температуру и вибрацию в пределах, ограничивает тягу,
// тушит пожар. Решения о выключении/перезапуске — за экипажем.
import { clamp, approach, rnd } from '../../core/util.js';

export class Engines {
  constructor(sys) {
    this.sys = sys;
    this.auto = true;
    this.bottles = 2; // общие огнетушители
    this.e = [0, 1].map((i) => ({
      i, state: 'RUN', n1: 88, n2: 94, egt: 610, oilP: 52, oilT: 85, vib: 0.4, ff: 0, thrust: 1,
      health: 1, wear: 0, limit: 1, autoLimit: 1, fireT: 0, relightT: 0, drift: 0, driftTgt: 0, driftT: 60 + Math.random() * 300,
      get run() { return this.state === 'RUN' || this.state === 'LIMITED'; },
      get fire() { return this.state === 'FIRE'; },
    }));
  }

  damage(i, s) {
    const e = this.e[i];
    e.health = clamp(e.health - s * (0.45 + rnd() * 0.6), 0, 1);
    e.vib += s * 3;
    if (e.run && rnd() < s * 0.6) this.ignite(i);
    else if (e.health < 0.12 && e.run) this.flameout(i, 'разрушение двигателя');
  }

  ignite(i) {
    const e = this.e[i];
    if (e.state === 'FIRE') return;
    e.state = 'FIRE'; e.fireT = 0;
    this.sys.raise(`eng${i}fire`, 'warning', `ПОЖАР ДВИГАТЕЛЯ ${i + 1}`, 'auto', { area: 'engines' });
    this.sys.auto(`Пожар двигателя ${i + 1}! Перекрываю топливо, стоп-кран.`, { level: 'warning', area: 'engines' });
  }

  flameout(i, why) {
    const e = this.e[i];
    if (e.state === 'OFF') return;
    e.state = 'OFF';
    this.sys.raise(`eng${i}out`, 'warning', `ДВИГАТЕЛЬ ${i + 1} ОТКАЗ`, 'semi', { area: 'engines' });
    this.sys.auto(`Двигатель ${i + 1} остановился${why ? ` — ${why}` : ''}. Перевожу генератор и гидравлику на оставшийся.`, { level: 'warning', area: 'engines' });
  }

  shutdown(i, by = 'crew') {
    const e = this.e[i];
    if (e.state === 'OFF') return false;
    e.state = 'OFF';
    this.sys.clear(`eng${i}vib`); this.sys.clear(`eng${i}egt`);
    this.sys.raise(`eng${i}out`, 'caution', `ДВИГАТЕЛЬ ${i + 1} ВЫКЛЮЧЕН`, 'manual', { area: 'engines' });
    return true;
  }

  relight(i) {
    const e = this.e[i];
    const ac = this.sys.G.ac;
    if (e.state !== 'OFF') return { ok: false, why: 'двигатель не выключен' };
    if (e.health < 0.25) return { ok: false, why: 'двигатель разрушен' };
    if (ac.altFt > 42000) return { ok: false, why: 'выше 42 000 футов запуск невозможен' };
    e.state = 'START'; e.relightT = 25;
    return { ok: true };
  }

  setLimit(i, l) { this.e[i].limit = clamp(l, 0.3, 1); }

  thrustAvail() {
    return this.e.map((e) => (e.run ? clamp(e.health * 1.12, 0, 1) * Math.min(e.limit, e.autoLimit) : 0));
  }

  update(dt) {
    const sys = this.sys, G = sys.G, ac = G.ac;
    const fuelOk = sys.fuel.feedOk();
    for (const e of this.e) {
      const i = e.i;
      if (!fuelOk[i] && e.run) this.flameout(i, 'нет подачи топлива');
      if (e.state === 'START') {
        e.relightT -= dt;
        e.n2 = approach(e.n2, 60, dt * 3);
        if (e.relightT <= 0) {
          if (rnd() < 0.25 + e.health * 0.7 && fuelOk[i]) { e.state = 'RUN'; sys.clear(`eng${i}out`); sys.auto(`Двигатель ${i + 1} запущен, выходит на режим.`, { level: 'info', area: 'engines' }); }
          else { e.state = 'OFF'; sys.auto(`Запуск двигателя ${i + 1} не удался.`, { level: 'caution', area: 'engines' }); }
        }
      }
      if (e.state === 'FIRE') {
        e.fireT += dt;
        e.health = Math.max(0, e.health - dt * 0.015);
        e.n1 = approach(e.n1, 0, dt * 10);
        e.egt = approach(e.egt, 950, dt * 40);
        if (e.fireT > 3 && this.bottles > 0 && !e.bottleUsed) {
          e.bottleUsed = true; this.bottles--;
          sys.auto(`Разряжаю огнетушитель в двигатель ${i + 1}.`, { level: 'warning', area: 'engines' });
          e.extT = 6;
        }
        if (e.extT != null) {
          e.extT -= dt;
          if (e.extT <= 0) {
            e.extT = null;
            if (rnd() < 0.72) { e.state = 'OFF'; sys.clear(`eng${i}fire`); sys.raise(`eng${i}out`, 'warning', `ДВИГАТЕЛЬ ${i + 1} ВЫКЛ`, 'semi', { area: 'engines' }); sys.auto(`Пожар двигателя ${i + 1} потушен. Двигатель выключен, летим на одном.`, { level: 'caution', area: 'engines' }); }
            else if (this.bottles > 0) { this.bottles--; e.extT = 6; sys.auto('Пламя не сбито. Вторая очередь огнетушителя.', { level: 'warning', area: 'engines' }); }
            else sys.escalate({ id: 'engfire', title: 'Пожар не потушен', area: 'engines', text: `Двигатель ${i + 1} горит, огнетушители пусты. Огонь может перейти на баки.`, options: [
              { label: 'Снижение и разгон — сорвать пламя', kw: /сниж|разгон|сорв/, act: () => { ac.ap.alt = Math.max(20000, ac.altFt - 15000); ac.ap.altLocked = true; G.timers.push({ t: G.t + 25, fn: () => { if (e.state === 'FIRE') { if (rnd() < 0.75) { e.state = 'OFF'; sys.clear(`eng${i}fire`); sys.auto('Пламя сорвало потоком! Пожар прекратился.', { level: 'caution', area: 'engines' }); } else G.combat.catastrophic('пожар двигателя'); } } }); } },
              { label: 'Покинуть самолёт', kw: /покин|катап/, act: () => G.combat.eject('пожар двигателя') },
            ], timeout: 25, def: 0 });
          }
        }
        continue;
      }
      if (!e.run) {
        e.n1 = approach(e.n1, ac.mach > 0.5 ? 12 : 4, dt * 8); // авторотация
        e.n2 = approach(e.n2, 14, dt * 8);
        e.egt = approach(e.egt, 150, dt * 25);
        e.ff = 0; e.vib = approach(e.vib, 0.1, dt);
        e.oilP = approach(e.oilP, 4, dt * 5);
        continue;
      }
      // рабочий режим
      const thr = clamp(ac.throttle, 0.3, 1.3);
      const lim = Math.min(e.limit, e.autoLimit);
      const dmg = 1 - e.health;
      // небольшие естественные отклонения температуры (повод для наблюдения)
      e.driftT -= dt;
      if (e.driftT <= 0) { e.driftT = 240 + rnd() * 500; e.driftTgt = rnd() < 0.3 ? (rnd() < 0.85 ? 22 + rnd() * 12 : 50 + rnd() * 15) : 0; }
      e.drift = approach(e.drift, e.driftTgt, dt * 0.12); // медленный дрейф — минуты, а не секунды
      const n1T = (58 + 34 * Math.min(1, thr) + (thr > 1.02 ? 6 : 0)) * (0.85 + 0.15 * lim);
      e.n1 = approach(e.n1, n1T, dt * 6);
      e.n2 = approach(e.n2, 60 + e.n1 * 0.4, dt * 6);
      const egtT = 400 + 2.6 * e.n1 + dmg * 220 + e.wear * 40 + e.drift + (thr > 1.02 ? 90 : 0);
      e.egt = approach(e.egt, egtT, dt * 20);
      e.vib = approach(e.vib, 0.35 + dmg * 3.2 + (thr > 1.02 ? 0.4 : 0) + (rnd() - 0.5) * 0.1, dt * 0.8);
      e.oilP = approach(e.oilP, clamp(52 - dmg * 35, 5, 60), dt * 3);
      e.oilT = approach(e.oilT, 80 + e.n1 * 0.2 + dmg * 50, dt * 2);
      const base = 0.62 * (0.5 + 0.7 * Math.min(1, thr)) * (1.35 - 0.45 * clamp(ac.altFt / 50000, 0, 1));
      e.ff = (thr > 1.02 ? base * 5.5 : base) * (1 + dmg * 0.25) * (0.7 + 0.3 * lim);
      e.wear = Math.min(1, e.wear + (e.egt > 880 ? dt * 0.002 : 0));
      // FADEC: защита от перегрева
      if (this.auto) {
        if (e.egt > 870 && e.autoLimit > 0.55) {
          e.autoLimit = approach(e.autoLimit, 0.55, dt * 0.05);
          if (!sys.alerts.has(`eng${i}egt`)) { sys.raise(`eng${i}egt`, 'caution', `ДВ ${i + 1} EGT — ОГР. ТЯГИ`, 'auto', { area: 'engines' }); sys.auto(`Двигатель ${i + 1}: температура газов за пределом. Автоматика ограничивает тягу.`, { level: 'caution', area: 'engines' }); }
        } else if (e.egt < 820 && e.autoLimit < 1) {
          e.autoLimit = approach(e.autoLimit, 1, dt * 0.02);
          if (e.autoLimit >= 0.999 && sys.alerts.has(`eng${i}egt`)) { sys.clear(`eng${i}egt`); sys.auto(`Двигатель ${i + 1}: температура в норме, ограничение снято.`, { level: 'info', area: 'engines' }); }
        }
      }
      if (e.vib > 2.4 && !sys.alerts.has(`eng${i}vib`)) {
        sys.raise(`eng${i}vib`, 'warning', `ДВ ${i + 1} ВИБРАЦИЯ`, 'semi', { area: 'engines' });
        sys.escalate({ id: `vib${i}`, title: `Вибрация двигателя ${i + 1}`, area: 'engines', text: `Вибрация двигателя ${i + 1} выше допустимой. Может разрушиться или загореться.`, options: [
          { label: 'Малый газ — оставить генератор и гидравлику', kw: /мал|остав|газ/, act: () => { this.setLimit(i, 0.45); sys.auto(`Двигатель ${i + 1} на малом газе.`, { level: 'info', area: 'engines' }); } },
          { label: 'Выключить двигатель', kw: /выкл|останов|глуш/, act: () => { this.shutdown(i); sys.auto(`Двигатель ${i + 1} выключен. Перераспределяю нагрузку.`, { level: 'caution', area: 'engines' }); } },
          { label: 'Продолжать (риск)', kw: /продолж|риск|так/, act: () => {} },
        ], timeout: 30, def: 0 });
      }
      if (e.vib > 3.6 && rnd() < dt * 0.02) this.ignite(i);
      if (e.oilP < 12 && e.run && rnd() < dt * 0.01) this.flameout(i, 'падение давления масла');
    }
  }
}
