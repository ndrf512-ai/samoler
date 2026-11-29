// Процедурный звук кабины и голос напарника (Android TTS / Web Speech).
import { clamp } from '../core/util.js';

export class Audio {
  constructor() {
    this.ctx = null;
    this.on = true;
    this.vol = 0.7;
    this.voice = true;
    this.radioVoice = false;
    this.started = false;
  }

  start() {
    if (this.started) { this.ctx?.resume?.(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.started = true;
    const c = this.ctx;
    this.master = c.createGain();
    this.master.gain.value = this.vol;
    this.master.connect(c.destination);
    // шум
    const len = c.sampleRate * 2;
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    let b = 0;
    for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; b = (b + 0.02 * w) / 1.02; d[i] = b * 3.5; }
    this.brown = buf;
    const wbuf = c.createBuffer(1, len, c.sampleRate);
    const wd = wbuf.getChannelData(0);
    for (let i = 0; i < len; i++) wd[i] = Math.random() * 2 - 1;
    this.white = wbuf;
    // гул двигателей
    this.engGain = c.createGain(); this.engGain.gain.value = 0.0;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 220;
    this.engLp = lp;
    const n = c.createBufferSource(); n.buffer = this.brown; n.loop = true;
    n.connect(lp); lp.connect(this.engGain);
    this.oscs = [];
    for (const [f, g] of [[46, 0.05], [92.5, 0.025], [138, 0.012]]) {
      const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f;
      const og = c.createGain(); og.gain.value = g;
      const of = c.createBiquadFilter(); of.type = 'lowpass'; of.frequency.value = 300;
      o.connect(of); of.connect(og); og.connect(this.engGain);
      o.start();
      this.oscs.push(o);
    }
    this.engGain.connect(this.master);
    n.start();
    // поток воздуха и вентиляция кабины
    this.airGain = c.createGain(); this.airGain.gain.value = 0;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 0.6;
    this.airBp = bp;
    const an = c.createBufferSource(); an.buffer = this.white; an.loop = true;
    an.connect(bp); bp.connect(this.airGain); this.airGain.connect(this.master);
    an.start();
    // тон СПО (постоянный при захвате)
    this.lockOsc = c.createOscillator(); this.lockOsc.type = 'square'; this.lockOsc.frequency.value = 1150;
    this.lockGain = c.createGain(); this.lockGain.gain.value = 0;
    this.lockOsc.connect(this.lockGain); this.lockGain.connect(this.master); this.lockOsc.start();
    // ракетная атака — трель
    this.mslOsc = c.createOscillator(); this.mslOsc.type = 'square'; this.mslOsc.frequency.value = 1600;
    this.mslGain = c.createGain(); this.mslGain.gain.value = 0;
    this.mslOsc.connect(this.mslGain); this.mslGain.connect(this.master); this.mslOsc.start();
  }

  setVolume(v) { this.vol = v; if (this.master) this.master.gain.value = v; }

  update(G, dt) {
    if (!this.ctx || !this.on) return;
    const t = this.ctx.currentTime;
    const ac = G.ac;
    const run = G.sys.eng.filter((e) => e.run).length;
    const n1 = (G.sys.eng[0].n1 + G.sys.eng[1].n1) / 200;
    this.engGain.gain.setTargetAtTime(ac.phase === 'landed' ? 0.02 : 0.25 * (run / 2) * (0.6 + n1 * 0.5), t, 0.5);
    this.oscs.forEach((o, i) => o.frequency.setTargetAtTime((44 + n1 * 14) * (i + 1) * (ac.ap.dash ? 1.25 : 1), t, 0.6));
    this.engLp.frequency.setTargetAtTime(160 + n1 * 120 + (ac.ap.dash ? 300 : 0), t, 0.5);
    this.airGain.gain.setTargetAtTime(0.035 + ac.mach * 0.03 + ac.turb * 0.12, t, 0.4);
    // вибрация повреждённого двигателя — низкий неровный гул
    const vib = Math.max(0, ...G.sys.eng.map((e) => (e.run ? e.vib - 0.8 : 0)));
    this.oscs[0].detune?.setTargetAtTime(vib * 40 * Math.sin(t * 7), t, 0.05);
    if (vib > 0.2) this.engGain.gain.setTargetAtTime(0.25 * (run / 2) * (0.6 + n1 * 0.5) * (1 + vib * 0.25 * (0.5 + 0.5 * Math.sin(t * 11))), t, 0.08);
    this.airBp.frequency.setTargetAtTime(700 + ac.mach * 500, t, 0.5);
    const lock = G.sensors.rwr.some((r) => r.lock);
    const msl = G.combat.threatToUs().length > 0;
    this.lockGain.gain.setTargetAtTime(lock && !msl ? 0.035 : 0, t, 0.05);
    this.mslGain.gain.setTargetAtTime(msl ? 0.05 : 0, t, 0.03);
    if (msl) this.mslOsc.frequency.setValueAtTime(Math.floor(t * 8) % 2 ? 1500 : 1900, t);
    // гром от близких молний
    for (const l of G.weather.lightning) {
      if (l.t > 0.01 || l.heard) continue;
      l.heard = true;
      const d = Math.hypot(l.x - ac.x, l.y - ac.y);
      if (d < 80) setTimeout(() => this.thunder(clamp(1 - d / 80, 0.1, 1)), d * 300);
    }
  }

  tone(f, dur = 0.12, type = 'sine', vol = 0.08, delay = 0) {
    if (!this.ctx || !this.on) return;
    const c = this.ctx, t = c.currentTime + delay;
    const o = c.createOscillator(); o.type = type; o.frequency.value = f;
    const g = c.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.05);
  }
  noise(dur = 0.2, f = 2000, vol = 0.05, delay = 0) {
    if (!this.ctx || !this.on) return;
    const c = this.ctx, t = c.currentTime + delay;
    const s = c.createBufferSource(); s.buffer = this.white;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = 1.2;
    const g = c.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(bp); bp.connect(g); g.connect(this.master); s.start(t, Math.random()); s.stop(t + dur + 0.05);
  }
  thunder(k) {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime;
    const s = c.createBufferSource(); s.buffer = this.brown;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 120;
    const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.5 * k, t + 0.3); g.gain.exponentialRampToValueAtTime(0.0001, t + 3.5);
    s.connect(lp); lp.connect(g); g.connect(this.master); s.start(t); s.stop(t + 3.6);
  }

  // события
  radioIn() { this.noise(0.08, 2500, 0.06); this.tone(1800, 0.05, 'sine', 0.03, 0.02); }
  crew() { this.tone(660, 0.06, 'sine', 0.025); }
  ui() { this.tone(1200, 0.04, 'square', 0.02); }
  decision() { this.tone(880, 0.12, 'sine', 0.05); this.tone(1320, 0.18, 'sine', 0.05, 0.13); }
  caution() { this.tone(740, 0.25, 'triangle', 0.07); this.tone(740, 0.25, 'triangle', 0.07, 0.35); }
  search() { this.tone(1400, 0.04, 'square', 0.02); }
  hit() { this.noise(0.9, 300, 0.4); this.noise(0.5, 1200, 0.2, 0.05); }
  chime() { this.tone(988, 0.3, 'sine', 0.05); this.tone(784, 0.4, 'sine', 0.05, 0.25); }
}

// ---------- голос ----------
export class Voice {
  constructor() {
    this.android = typeof window !== 'undefined' && window.AndroidBridge && window.AndroidBridge.isAndroid && window.AndroidBridge.isAndroid();
    this.enabled = true;
    this.web = typeof window !== 'undefined' && 'speechSynthesis' in window;
    this.ruVoice = null;
    if (this.web && !this.android) {
      const pick = () => { const v = speechSynthesis.getVoices().filter((x) => /^ru/i.test(x.lang)); this.ruVoice = v[0] || null; };
      pick();
      speechSynthesis.onvoiceschanged = pick;
    }
  }
  ok() {
    if (!this.enabled) return false;
    if (this.android) { try { return window.AndroidBridge.ttsAvailable(); } catch (e) { return false; } }
    return this.web && !!this.ruVoice;
  }
  say(text, { pitch = 0.92, rate = 1.08, flush = false } = {}) {
    if (!this.ok()) return;
    const clean = text.replace(/[«»"]/g, '').replace(/Ц-0?(\d+)/g, 'цель $1').replace(/E-0?(\d+)/g, 'источник $1').replace(/±/g, 'плюс-минус ');
    if (this.android) { try { window.AndroidBridge.speak(clean, pitch, rate, flush); } catch (e) { /* ignore */ } return; }
    const u = new SpeechSynthesisUtterance(clean);
    u.lang = 'ru-RU'; u.voice = this.ruVoice; u.pitch = pitch; u.rate = rate;
    if (flush) speechSynthesis.cancel();
    speechSynthesis.speak(u);
  }
  stop() {
    if (this.android) { try { window.AndroidBridge.stopSpeaking(); } catch (e) { /* ignore */ } }
    else if (this.web) speechSynthesis.cancel();
  }
}
