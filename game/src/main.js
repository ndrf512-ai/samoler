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
const VERSION = '1.3.5';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class App {
  constructor() {
    this.settings = Object.assign({ voice: true, radioVoice: false, volume: 0.7, quality: 'mid', mfd: 1, flood: 0.5, gfx: 'auto', gfxAutoCompat: false, gfxLost: 0, bright: 1, fps: window.AndroidBridge ? 30 : 60 }, Store.loadSettings());
    // графика уже падала на этом телефоне — сразу безопасный режим
    this.safe = this.settings.gfx !== 'full' && this.settings.gfxLost > 0;
    if (this.safe) { this.settings.gfxAutoCompat = true; if (this.settings.gfxLost > 1) this.settings.quality = 'low'; }
    this.audio = new Audio();
    this.voice = new Voice();
    this.mode = 'boot';
  }

  async boot() {
    $('ld-sub').textContent = 'запуск графики…';
    this.showDiag();
    await sleep(30);
    try { this.renderer = await this.makeRenderer(); } catch (e) { this.gfxFail(e); return; }
    const canvas = this.renderer.domElement;
    this.gpu = this.gpuName();
    if (this.settings.gpu !== this.gpu) { this.settings.gpu = this.gpu; Store.saveSettings(this.settings); }
    this.showDiag();
    // Видеочип телефона может сбросить графику (потеря WebGL-контекста): холст становится
    // белым, а интерфейс продолжает работать. Перезапускаем игру в безопасном режиме.
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.onGpuLost(); }, false);
    this.renderer.autoClear = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.world = new World();
    $('ld-sub').textContent = 'генерация местности…';
    await new Promise((r) => setTimeout(r, 30));
    this.w3d = new World3D(this.renderer, this.world);
    this.career = loadCareer();
    if (this.career) this.career.world = this.world;
    // безопасный режим: обшивка снаружи — в пониженном разрешении, грозы — меньше облаков
    this.w3d.lite = this.safe;
    this.cockpit = new Cockpit(this.renderer, this.career?.playerRole || 'pilot', this.safe ? 'low' : this.settings.quality);
    this.hud = new Hud(this);
    this.screens = new Screens(this);
    this.applySettings();
    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.bindInput();
    this.ambient();
    this.applySettings();
    // шейдеры компилируем заранее, пока виден экран загрузки: долгая компиляция десятков
    // программ в одном кадре — частая причина сброса графики на телефонах
    $('ld-sub').textContent = this.safe ? 'безопасный режим графики: подготовка…' : 'подготовка графики…';
    try {
      this.cockpit.update(this.ambientG, 0.016, this.envLight(this.ambientG, new THREE.Quaternion()));
      // включаем на время и скрытое (шасси, аэродромы, огни), чтобы при старте вылета
      // не компилировать шейдеры посреди кадра
      const hidden = [];
      const skip = (o) => o === this.w3d.deck && this.w3d.compat; // в совместимости облачный слой не рисуем вовсе
      for (const sc of [this.cockpit.scene, this.w3d.scene]) sc.traverse((o) => { if (!o.visible && !skip(o)) { hidden.push(o); o.visible = true; } });
      try {
        if (this.renderer.compileAsync) { await this.renderer.compileAsync(this.cockpit.scene, this.cockpit.camera); await this.renderer.compileAsync(this.w3d.scene, this.w3d.camera); }
        else { this.renderer.compile(this.cockpit.scene, this.cockpit.camera); this.renderer.compile(this.w3d.scene, this.w3d.camera); }
      } finally { for (const o of hidden) o.visible = false; }
    } catch (e) { /* не критично */ }
    if (this.gpuLost) return;
    this.scheduleWhiteChecks();
    $('loading').classList.add('hidden');
    this.screens.title();
    this.mode = 'title';
    this.last = performance.now();
    // 30 кадров в секунду на телефоне — вдвое меньше работы видеочипу: картинка и
    // интерфейс не мигают от перегрузки, телефон меньше греется
    this.lastDraw = 0;
    const loop = (t) => {
      requestAnimationFrame(loop);
      const fps = this.settings.fps || 60;
      if (fps < 60 && t - this.lastDraw < 1000 / fps - 4) return;
      this.lastDraw = t;
      this.frame(t);
    };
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
    this.pr = this.safe ? Math.min(dpr, 1) * 0.85 : s.quality === 'low' ? 0.85 : s.quality === 'mid' ? Math.min(dpr, 1.35) : Math.min(dpr, 2);
    if (this.renderer) { this.renderer.setPixelRatio(this.pr); this.resize(); }
    this.cockpit?.setQuality(s.quality);
    // режим совместимости графики: вручную или по самопроверке кадра
    const compat = s.gfx === 'compat' || (s.gfx === 'auto' && s.gfxAutoCompat);
    this.cockpit?.setCompat(compat);
    this.w3d?.setCompat(compat);
    // экспозиция: чуть светлее прежнего, плюс выбор игрока «Яркость картинки»
    if (this.renderer) this.renderer.toneMappingExposure = (compat ? 1.0 : 1.12) * (s.bright || 1);
    if (this.w3d) this.w3d.u.bright.value = s.bright || 1; // небо, земля и облака — свои шейдеры, без экспозиции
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
    G.weather.coverage = 0.3;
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
    cv.addEventListener('wheel', (e) => { if (this.cockpit.view === 'out') this.cockpit.zoom(e.deltaY > 0 ? 1.1 : 0.9); }, { passive: true });
    cv.addEventListener('pointerup', (e) => {
      if (!down) return;
      const was = down; down = null;
      if (moved > 10) return;
      const now = performance.now();
      if (now - lastTap < 320) { this.cockpit.recenter(); lastTap = 0; return; }
      lastTap = now;
      if (this.mode !== 'flight') return;
      const nx = (e.clientX / window.innerWidth) * 2 - 1, ny = -(e.clientY / window.innerHeight) * 2 + 1;
      const hit = this.cockpit.pick(nx, ny);
      if (!hit) return;
      if (hit.button) { this.cockpitAction(hit.button); return; }
      const s = hit.screen;
      const map = { PFD: ['flight'], APP: ['flight'], TSD: ['map'], ESM: ['intel', 'signals'], SENS: ['intel', 'images'], SYS: ['sys'], ENG: ['sys'], EICAS: ['sys'], DMG: ['sys'], UFD: ['sys'], MSN: ['intel', 'mission'], CREW: ['comms', 'crews'], RWR: ['def', 'threats'], DEF: ['def', 'suite'] }[s.page] || ['sys'];
      this.hud.openStation(map[0], map[1] ? { tab: map[1] } : undefined);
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
    this.scheduleWhiteChecks();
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
    G.bus.on('master', () => { G.ackWarn = false; G.ackCaut = false; this.audio.caution(); window.AndroidBridge?.vibrate?.(80); });
    G.bus.on('airframeHit', () => { this.audio.hit(); });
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
    // камера мира там же, где камера кабины (метры → километры): изнутри — у глаза, снаружи — на орбите вокруг самолёта
    const off = cp.camera.position.clone().applyQuaternion(qAc).multiplyScalar(0.001);
    cam.position.set(ac.x + off.x, Math.max(0.0015, ac.altFt * FT2KM + off.y), -ac.y + off.z);
    cam.quaternion.copy(qAc).multiply(cp.camera.quaternion);
    this.w3d.update(G, cam, dt);
    const r = this.renderer;
    r.clear();
    this.w3d.render(cam);
    r.clearDepth();
    cp.render();
    if (this.whiteCheckAt && performance.now() > this.whiteCheckAt) this.whiteCheck();
  }

  // Самопроверка: если кадр почти целиком белый — на этом телефоне сложное
  // освещение рисуется неправильно; включаем режим совместимости.
  // Потеря графики: запоминаем, сообщаем и перезапускаемся в безопасном режиме.
  // Карьера сохранена, начатый вылет придётся начать заново.
  onGpuLost() {
    if (this.gpuLost) return;
    this.gpuLost = true;
    const s = this.settings;
    s.gfxLost = (s.gfxLost || 0) + 1;
    s.gfxAutoCompat = true;
    s.lastLoss = this.lossInfo();
    Store.saveSettings(s);
    try { this.voice?.stop(); } catch (e) { /* ignore */ }
    if (this.G) this.G.paused = true;
    $('loading').classList.remove('hidden');
    this.showDiag();
    $('ld-sub').textContent = s.gfxLost > 1 ? 'Видеочип телефона снова сбросил графику. Перезапуск игры с минимальной нагрузкой…' : 'Видеочип телефона сбросил графику. Перезапуск игры в безопасном режиме…';
    // Перезагрузки страницы мало: после сброса система не даёт WebGL этому процессу.
    // Перезапускаем приложение целиком (новый процесс), в браузере — страницу.
    setTimeout(() => this.restartApp(), 1500);
  }

  restartApp() {
    const s = this.settings;
    s.restartAt = Date.now();
    Store.saveSettings(s);
    if (window.AndroidBridge?.restartApp) { try { window.AndroidBridge.restartApp(); return; } catch (e) { /* старая оболочка */ } }
    location.reload();
  }

  // Создание WebGL: несколько попыток со всё более простыми параметрами. Сразу после
  // сброса видеочипа система может несколько секунд отказывать — ждём и пробуем снова.
  async makeRenderer() {
    const s = this.settings;
    const tries = [
      { antialias: s.quality !== 'low' && !this.safe, powerPreference: this.safe ? 'default' : 'high-performance' },
      { antialias: false, powerPreference: 'default' },
      { antialias: false, powerPreference: 'low-power', stencil: false, failIfMajorPerformanceCaveat: false },
    ];
    let last = null;
    const until = performance.now() + 15000;
    for (let round = 1; ; round++) {
      for (const o of tries) {
        try {
          const r = new THREE.WebGLRenderer({ canvas: this.freshCanvas(), ...o });
          if (o !== tries[0]) { this.safe = true; s.gfxAutoCompat = true; }
          return r;
        } catch (e) { last = e; }
      }
      if (performance.now() > until) break;
      $('ld-sub').textContent = `Видеочип ещё не готов после сбоя — жду и пробую снова (${round})…`;
      await sleep(3000);
    }
    throw last || new Error('WebGL недоступен');
  }
  // неудачная попытка может «испортить» холст — для каждой берём новый
  freshCanvas() {
    const old = $('gl');
    if (!old.dataset.tried) { old.dataset.tried = '1'; return old; }
    const c = document.createElement('canvas');
    c.id = 'gl'; c.dataset.tried = '1';
    old.replaceWith(c);
    return c;
  }

  // WebGL так и не дали: объясняем, предлагаем перезапуск (один раз — сами)
  gfxFail(e) {
    console.error(e);
    const s = this.settings;
    s.gfxLost = Math.max(1, s.gfxLost || 0);
    s.gfxAutoCompat = true;
    Store.saveSettings(s);
    const android = !!window.AndroidBridge?.restartApp;
    const recently = Date.now() - (s.restartAt || 0) < 90000;
    $('loading').classList.remove('hidden');
    $('ld-act').classList.remove('hidden');
    $('ld-restart').onclick = () => this.restartApp();
    this.showDiag(e && e.message);
    if (android && !recently) {
      $('ld-sub').textContent = 'Система не дала игре видеочип после сбоя графики. Перезапускаю игру…';
      setTimeout(() => this.restartApp(), 1500);
      return;
    }
    $('ld-sub').innerHTML = 'Система временно не даёт игре видеочип — так бывает после сбоя графики.<br>'
      + (android ? 'Нажмите «Перезапустить игру». Если не поможет — закройте игру полностью (смахните её из списка недавних приложений) и откройте снова: прогресс сохранён.'
        : 'Перезагрузите страницу; если не поможет — перезапустите браузер.');
  }

  gpuName() {
    try {
      const gl = this.renderer.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      return String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)).slice(0, 60);
    } catch (e) { return '?'; }
  }
  // что происходило в момент сбоя — показываем мелко на экране загрузки (для скриншота разработчику)
  lossInfo() {
    const G = this.G, ac = G?.ac;
    return {
      v: VERSION, mode: this.mode, t: G ? Math.round(G.t) : null, alt: ac ? Math.round(ac.altFt) : null,
      ph: ac?.to?.stage || ac?.phase || null, view: this.cockpit?.view, q: this.settings.quality, safe: !!this.safe,
      compat: !!this.cockpit?.compat, pr: this.pr, white: this.lastWhite ?? null,
    };
  }
  showDiag(err) {
    const d = $('ld-diag');
    if (d) d.textContent = this.diagText(err);
  }
  diagText(err) {
    const s = this.settings, L = s.lastLoss;
    const parts = [`версия ${VERSION}`];
    if (this.gpu || s.gpu) parts.push('GPU: ' + (this.gpu || s.gpu));
    if (s.gfxLost) parts.push(`сбоев графики: ${s.gfxLost}`);
    if (L) parts.push(`последний: ${L.v} ${L.mode}${L.t != null ? ' t=' + L.t + 'с' : ''}${L.alt != null ? ' ' + L.alt + 'фт' : ''}${L.ph ? ' ' + L.ph : ''} ${L.view || ''} ${L.q}${L.safe ? ' безоп.' : ''}${L.compat ? ' совм.' : ''} px${L.pr}`);
    if (err) parts.push(String(err).slice(0, 80));
    return parts.join(' · ');
  }

  // проверяем несколько раз в первые полминуты: при запуске, в штабе, на полосе, в наборе
  scheduleWhiteChecks() {
    const now = performance.now();
    this.whiteChecks = [2500, 6000, 12000, 20000, 32000].map((d) => now + d);
    this.whiteCheckAt = this.whiteChecks.shift();
  }
  whiteCheck() {
    this.whiteCheckAt = this.whiteChecks?.length ? this.whiteChecks.shift() : null;
    const s = this.settings;
    if (s.gfx !== 'auto' || this.cockpit.view !== 'in') return;
    try {
      const gl = this.renderer.getContext();
      if (gl.isContextLost()) { this.onGpuLost(); return; }
      const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
      // одна строка — одно чтение (каждое чтение останавливает видеочип до конца кадра)
      const row = new Uint8Array(w * 4);
      let white = 0, n = 0;
      for (let j = 1; j < 8; j++) {
        gl.readPixels(0, Math.floor((j / 8) * h), w, 1, gl.RGBA, gl.UNSIGNED_BYTE, row);
        for (let i = 1; i < 10; i++) {
          const o = Math.floor((i / 10) * w) * 4;
          n++;
          if (Math.min(row[o], row[o + 1], row[o + 2]) > 228) white++;
        }
      }
      this.lastWhite = white / n;
      if (white / n > 0.6 && !s.gfxAutoCompat) {
        s.gfxAutoCompat = true;
        this.applySettings();
        this.G?.comms.system('Графика переключена в режим совместимости: картинка рисовалась засвеченной. Вернуть — «Настройки → Графика».');
      } else if (white / n > 0.6 && s.gfxAutoCompat && !this.whiteWarned) {
        this.whiteWarned = true;
        this.G?.comms.system('Картинка всё ещё засвечена даже в режиме совместимости. Пришлите, пожалуйста, скриншот разработчику.');
      }
    } catch (e) { /* нет доступа к пикселям — пропускаем */ }
  }

  // Нажатия на органы управления в кабине
  cockpitAction(b) {
    const G = this.G;
    if (!G) return;
    const ac = G.ac, ap = ac.ap, sys = G.sys;
    this.audio.ui();
    window.AndroidBridge?.vibrate?.(15);
    switch (b.action) {
      case 'ap': {
        const lim = sys.flightLimits();
        if (b.key !== 'A/T' && !lim.apOk) { G.comms.system('Автопилот недоступен: ' + (lim.law === 'DIRECT' ? 'аварийный закон управления' : 'отказ')); return; }
        if (G.crew.playerRole !== 'pilot') { G.comms.send(`${G.crew.pilot.name}, ${{ AP: 'иди по маршруту', 'A/T': 'крейсерская скорость', HDG: 'держи курс', NAV: 'иди по маршруту', ALT: 'держи эту высоту', ORB: 'встань в круг здесь' }[b.key]}`, 'copilot'); return; }
        if (b.key === 'AP') { if (ap.mode === 'MAN') { ap.mode = ac.currentWp() ? 'NAV' : 'HDG'; ap.hdg = Math.round(ac.hdg); ap.alt = Math.round(ac.altFt / 100) * 100; } else { ap.mode = 'MAN'; G.crew.control.flight = 'player'; } }
        if (b.key === 'A/T') ap.at = !ap.at;
        if (b.key === 'HDG') { ap.mode = 'HDG'; ap.hdg = Math.round(ac.hdg); }
        if (b.key === 'NAV') { if (ac.currentWp()) ap.mode = 'NAV'; else G.comms.system('Маршрута нет — задайте точку на карте.'); }
        if (b.key === 'ALT') { ap.alt = Math.round(ac.altFt / 100) * 100; ap.altLocked = true; if (ap.mode === 'MAN') { ap.mode = 'HDG'; ap.hdg = Math.round(ac.hdg); } }
        if (b.key === 'ORB') ac.orbitAt(ac.x, ac.y, 20, 1);
        if (b.key !== 'A/T' && b.key !== 'AP') G.crew.control.flight = 'player';
        break;
      }
      case 'master': G.ackWarn = true; G.ackCaut = true; this.hud.openStation('sys'); break;
      case 'fire': {
        const e = sys.eng[b.i];
        if (e.fire) { e.fireT = 99; if (!e.bottleUsed && sys.engines.bottles > 0) { e.bottleUsed = true; sys.engines.bottles--; e.extT = 3; G.comms.system(`Пожарная рукоятка ${b.i + 1}: двигатель отсечён, огнетушитель разряжен.`); } }
        else if (e.run) G.comms.system(`Двигатель ${b.i + 1} не горит. Чтобы выключить — скажите «выключи ${b.i + 1}-й двигатель».`);
        break;
      }
      case 'emcon': sys.emcon = (sys.emcon + 1) % 3; if (sys.emcon >= 2) { G.sensors.stopSar('радиомолчание'); sys.ecmActive = false; } G.comms.system(`Режим излучения: ${['свободный', 'ограниченный', 'радиомолчание'][sys.emcon]}.`); break;
      case 'tx': { const r = G.intel.startReport('auto'); if (!r.ok) G.comms.system(`Передача: ${r.why}.`); break; }
      case 'cm': if (!G.combat.dispense('both')) G.comms.system(sys.ok('cmds') ? 'Ловушки кончились.' : 'Автомат отстрела неисправен.'); break;
      case 'ecm': if (sys.ecmActive) { sys.ecmActive = false; sys.setMode('ecm', 'stby'); G.comms.system('РЭП: резерв.'); } else if (sys.avail('ecm') && sys.emcon < 2) { sys.ecmActive = true; sys.setMode('ecm', 'on'); G.comms.system(`РЭП включена: ${sys.defense.programText().toLowerCase()}.`); } else G.comms.system(sys.emcon >= 2 ? 'РЭП: радиомолчание.' : 'РЭП неисправна.'); break;
      case 'towed': { const d = sys.defense; const r = d.towed.state === 'deployed' || d.towed.state === 'deploying' ? d.retractTowed() : d.deployTowed(); G.comms.system(r.ok ? `Буксируемая ловушка: ${d.towed.state === 'stowed' ? 'убрана' : 'выпуск'}.` : `Буксируемая ловушка: ${r.why}.`); break; }
      default: break;
    }
  }

  envLight(G, qAc) {
    const sd = this.w3d.u.sunDir.value.clone();
    const local = sd.clone().applyQuaternion(qAc.clone().invert());
    const el = sd.y;
    const day = clamp(el * 4 + 0.35, 0, 1);
    const sunInt = clamp(el * 5 + 0.1, 0, 1) * (local.y > -0.15 ? 1 : 0.35);
    const sc = this.w3d.u.sunCol.value.clone();
    const sky = new THREE.Color().setRGB(0.3 + day * 0.4, 0.36 + day * 0.44, 0.52 + day * 0.4).lerp(new THREE.Color(1, 0.62, 0.38), (1 - clamp(Math.abs(el) / 0.25, 0, 1)) * 0.5);
    const moonUp = this.w3d.u.moonDir.value.y > 0.05;
    return { day, sunInt, moonUp, sunColor: new THREE.Color(1, clamp(sc.g / Math.max(0.01, sc.r), 0.4, 1), clamp(sc.b / Math.max(0.01, sc.r), 0.2, 1)), sunLocal: local, skyColor: sky, flash: this.w3d.flash || 0 };
  }
}

const app = new App();
window.__app = app;
app.boot().catch((e) => {
  console.error(e);
  if (/webgl|context/i.test(String(e && e.message))) { app.gfxFail(e); return; }
  const l = document.getElementById('ld-sub');
  if (l) l.textContent = 'Ошибка запуска: ' + (e && e.message ? e.message : e);
  app.showDiag?.(e && e.message);
});
