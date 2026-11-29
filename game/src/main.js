// Точка входа «СИРИН».
import * as THREE from 'three';
import { World, HOME } from './world/world.js';
import { World3D } from './render/world3d.js';
import { Cockpit } from './render/cockpit.js';
import { Audio, Voice } from './audio/audio.js';
import { Hud } from './ui/hud.js';
import { Screens } from './ui/screens.js';
import { Store } from './core/events.js';
import { newCareer, loadCareer, saveCareer, applyResult } from './sim/career.js';
import { generateMission } from './sim/missions.js';
import { createGame } from './sim/game.js';
import { DEG, clamp, FT2KM } from './core/util.js';

const $ = (id) => document.getElementById(id);

class App {
  constructor() {
    this.settings = Object.assign({ voice: true, radioVoice: false, volume: 0.7, quality: 'mid', mfd: 1, flood: 0.5 }, Store.loadSettings());
    this.audio = new Audio();
    this.voice = new Voice();
    this.mode = 'boot';
  }

  async boot() {
    $('ld-sub').textContent = 'запуск графики…';
    await new Promise((r) => setTimeout(r, 30));
    const canvas = $('gl');
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: this.settings.quality !== 'low', powerPreference: 'high-performance' });
    this.renderer.autoClear = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.world = new World();
    $('ld-sub').textContent = 'генерация местности…';
    await new Promise((r) => setTimeout(r, 30));
    this.w3d = new World3D(this.renderer, this.world);
    this.career = loadCareer();
    if (this.career) this.career.world = this.world;
    this.cockpit = new Cockpit(this.renderer, this.career?.playerRole || 'pilot');
    this.hud = new Hud(this);
    this.screens = new Screens(this);
    this.applySettings();
    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.bindInput();
    this.ambient();
    $('loading').classList.add('hidden');
    this.screens.title();
    this.mode = 'title';
    this.last = performance.now();
    const loop = (t) => { this.frame(t); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
    // Android
    window.onAndroidBack = () => this.back();
    window.onAndroidPause = () => { if (this.mode === 'flight' && this.G && !this.G.paused) this.pauseMenu(); this.audio.ctx?.suspend?.(); };
    window.onAndroidResume = () => { this.audio.ctx?.resume?.(); };
    window.onTtsReady = () => {};
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.mode === 'flight' && this.G && !this.G.paused) this.pauseMenu(); });
  }

  applySettings() {
    const s = this.settings;
    Store.saveSettings(s);
    this.voice.enabled = !!s.voice;
    this.audio.setVolume(s.volume);
    const dpr = window.devicePixelRatio || 1;
    this.pr = s.quality === 'low' ? 0.85 : s.quality === 'mid' ? Math.min(dpr, 1.35) : Math.min(dpr, 2);
    if (this.renderer) { this.renderer.setPixelRatio(this.pr); this.resize(); }
  }

  resize() {
    if (!this.renderer) return;
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    const fov = w / h > 1.6 ? 64 : 72;
    for (const cam of [this.w3d.camera, this.cockpit.camera]) { cam.aspect = w / h; cam.fov = fov; cam.updateProjectionMatrix(); }
  }

  // ---------- фоновый полёт (заставка/штаб) ----------
  ambient() {
    const c = this.career || newCareer('pilot');
    c.world = this.world;
    const m = generateMission(c, { type: 'elint' });
    const G = createGame(c, m, { window: 'dusk', corridor: 0, pkg: ['sokol1', 'sokol2'] });
    G.weather.clock = 18.7;
    G.weather.coverage = 0.55;
    G.ac.x = 210; G.ac.y = 70; G.ac.altFt = 31000; G.ac.hdg = 280;
    G.ac.orbitAt(230, 75, 45, -1);
    G.settings = this.settings;
    this.ambientG = G;
    this.w3d.setAircraft(G);
    this.cockpit.setSeat(c.playerRole || 'pilot');
    this.cockpit.lookAt(-0.35, 0.02);
  }
  stepAmbient(dt) {
    const G = this.ambientG;
    G.t += dt;
    G.weather.update(dt);
    G.weather.clock = 18.7 + Math.sin(G.t * 0.002) * 0.15; // закат держится
    G.ac.update(dt);
    G.sys.update(dt);
    G.allies.update(dt);
  }

  // ---------- ввод ----------
  bindInput() {
    const cv = $('gl');
    let down = null, moved = 0, lastTap = 0;
    cv.addEventListener('pointerdown', (e) => { this.audio.start(); down = { x: e.clientX, y: e.clientY, id: e.pointerId }; moved = 0; cv.setPointerCapture(e.pointerId); });
    cv.addEventListener('pointermove', (e) => {
      if (!down || down.id !== e.pointerId) return;
      const dx = e.clientX - down.x, dy = e.clientY - down.y;
      down.x = e.clientX; down.y = e.clientY;
      moved += Math.abs(dx) + Math.abs(dy);
      this.cockpit.look(dx * (900 / window.innerWidth), dy * (900 / window.innerWidth));
    });
    cv.addEventListener('pointerup', (e) => {
      if (!down) return;
      const was = down; down = null;
      if (moved > 10) return;
      const now = performance.now();
      if (now - lastTap < 320) { this.cockpit.recenter(); lastTap = 0; return; }
      lastTap = now;
      if (this.mode !== 'flight') return;
      const nx = (e.clientX / window.innerWidth) * 2 - 1, ny = -(e.clientY / window.innerHeight) * 2 + 1;
      const s = this.cockpit.pick(nx, ny);
      if (!s) return;
      const map = { PFD: ['fc'], TSD: ['map'], ESM: ['intel', 'signals'], SENS: ['intel', 'images'], SYS: ['sys'], ENG: ['sys'], UFD: ['sys'] }[s.page];
      if (map[0] === 'fc') document.getElementById('fc-panel').classList.toggle('hidden');
      else this.hud.openStation(map[0], map[1] ? { tab: map[1] } : undefined);
      if (s.page === 'TSD') s.range = s.range >= 240 ? 60 : s.range * 2;
    });
    window.addEventListener('keydown', (e) => {
      if (this.mode !== 'flight' || document.activeElement?.tagName === 'INPUT') return;
      if (e.key === 'Escape') this.back();
      if (e.key === 'Enter') { $('chat-in').focus(); e.preventDefault(); }
    });
  }

  back() {
    if (this.mode === 'flight') {
      if (this.hud.station) { this.hud.closeStation(); return true; }
      if (this.G?.paused) { this.screens.hide(); this.G.paused = false; return true; }
      this.pauseMenu();
      return true;
    }
    if (this.mode === 'hub') { this.screens.title(); this.mode = 'title'; return true; }
    return false;
  }

  pauseMenu() {
    if (!this.G) return;
    this.G.paused = true;
    this.voice.stop();
    this.screens.pause(() => { this.G.paused = false; this.last = performance.now(); });
  }

  // ---------- карьера и вылеты ----------
  newCareer(role) {
    this.career = newCareer(role);
    this.career.world = this.world;
    this.nextMission = null; this.plan = null; this.reroll = 0;
    this.cockpit.setSeat(role);
    this.save();
  }
  save() { if (this.career) saveCareer(this.career); }
  wipe() { Store.wipe(); this.career = null; this.nextMission = null; this.plan = null; }
  makeMission() { return generateMission(this.career, { reroll: this.reroll || 0 }); }

  startMission() {
    const c = this.career;
    const m = this.nextMission || this.makeMission();
    const plan = { ...this.plan, pkg: this.plan.pkg.slice() };
    const G = createGame(c, m, plan, {
      onMsg: (msg) => this.hud.onMsg(msg),
      onFinish: (g) => setTimeout(() => this.endMission(g), 600),
    });
    G.settings = this.settings;
    this.G = G;
    this.w3d.setAircraft(G);
    this.cockpit.setSeat(c.playerRole);
    this.cockpit.recenter();
    this.screens.hide();
    this.hud.start(G);
    this.mode = 'flight';
    this.audio.start();
    this.audio.chime();
    G.bus.on('missileLaunch', () => {});
    G.bus.on('maws', () => this.audio.caution());
    G.bus.on('lockWarn', () => this.audio.caution());
    G.bus.on('hit', () => { this.audio.hit(); window.AndroidBridge?.vibrate?.(350); this.hitFlash = 1; });
    G.bus.on('decision', () => this.audio.decision());
    G.bus.on('esmNew', () => this.audio.search());
  }

  endMission(G) {
    if (this.mode !== 'flight' || this.G !== G) return;
    this.voice.stop();
    const out = applyResult(this.career, G, G.result);
    this.save();
    this.hud.stop();
    this.mode = 'debrief';
    this.nextMission = null; this.reroll = 0;
    this.ambient();
    this.screens.debrief(G, out);
    this.G = null;
    this.mode = 'hub';
  }

  abandon() {
    this.voice.stop();
    this.hud.stop();
    this.G = null;
    this.ambient();
    this.mode = 'hub';
    this.screens.hub();
  }

  // ---------- кадр ----------
  frame(t) {
    const dt = clamp((t - this.last) / 1000, 0, 0.1);
    this.last = t;
    let G = this.G;
    if (this.mode === 'flight' && G) {
      G.frame(dt);
      this.hud.update(dt);
      this.audio.update(G, dt);
    } else {
      G = this.ambientG;
      this.stepAmbient(dt);
      if (this.audio.started) this.audio.update(G, dt);
    }
    this.render(G, dt);
  }

  render(G, dt) {
    const ac = G.ac;
    const cp = this.cockpit;
    const qAc = new THREE.Quaternion().setFromEuler(new THREE.Euler(ac.pitch * DEG, -ac.hdg * DEG, -ac.bank * DEG, 'YXZ'));
    const env = this.envLight(G, qAc);
    cp.update(G, dt, env);
    const cam = this.w3d.camera;
    cam.position.set(ac.x, Math.max(0.05, ac.altFt * FT2KM), -ac.y);
    cam.quaternion.copy(qAc).multiply(cp.camera.quaternion);
    this.w3d.update(G, cam, dt);
    const r = this.renderer;
    r.clear();
    this.w3d.render(cam);
    r.clearDepth();
    cp.render();
  }

  envLight(G, qAc) {
    const sd = this.w3d.u.sunDir.value.clone();
    const local = sd.clone().applyQuaternion(qAc.clone().invert());
    const el = sd.y;
    const day = clamp(el * 4 + 0.35, 0, 1);
    const sunInt = clamp(el * 5 + 0.1, 0, 1) * (local.z < 0.3 ? 1 : 0.4);
    const sc = this.w3d.u.sunCol.value.clone();
    const sky = new THREE.Color().setRGB(0.25 + day * 0.4, 0.3 + day * 0.45, 0.45 + day * 0.4).lerp(new THREE.Color(1, 0.6, 0.35), (1 - clamp(Math.abs(el) / 0.25, 0, 1)) * 0.5);
    return { day, sunInt, sunColor: new THREE.Color(1, clamp(sc.g / Math.max(0.01, sc.r), 0.4, 1), clamp(sc.b / Math.max(0.01, sc.r), 0.2, 1)), sunLocal: local, skyColor: sky, flash: this.w3d.flash || 0 };
  }
}

const app = new App();
window.__app = app;
app.boot().catch((e) => {
  console.error(e);
  const l = document.getElementById('ld-sub');
  if (l) l.textContent = 'Ошибка запуска: ' + (e && e.message ? e.message : e);
});
