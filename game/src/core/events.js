// Простая шина событий + хранилище сохранений.

export class Bus {
  constructor() { this.h = new Map(); }
  on(ev, fn) {
    if (!this.h.has(ev)) this.h.set(ev, new Set());
    this.h.get(ev).add(fn);
    return () => this.h.get(ev)?.delete(fn);
  }
  emit(ev, data) {
    const s = this.h.get(ev);
    if (s) for (const fn of [...s]) {
      try { fn(data); } catch (e) { console.error('bus', ev, e); }
    }
  }
  clear() { this.h.clear(); }
}

const KEY = 'sirin.save.v1';

export const Store = {
  load() {
    try {
      const s = localStorage.getItem(KEY);
      return s ? JSON.parse(s) : null;
    } catch (e) { return null; }
  },
  save(data) {
    try { localStorage.setItem(KEY, JSON.stringify(data)); return true; } catch (e) { return false; }
  },
  wipe() {
    try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ }
  },
  loadSettings() {
    try { return JSON.parse(localStorage.getItem('sirin.settings') || '{}'); } catch (e) { return {}; }
  },
  saveSettings(s) {
    try { localStorage.setItem('sirin.settings', JSON.stringify(s)); } catch (e) { /* ignore */ }
  },
};
