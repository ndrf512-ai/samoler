// Кабина «Сирина»: тёмная, с мягкой подсветкой, живыми дисплеями и напарником.
// Единицы — метры. Камера кабины — в голове игрока.
import * as THREE from 'three';
import { PAGES, C } from './mfd.js';
import { clamp, lerp, DEG } from '../core/util.js';

function labelTexture(w, h, draw) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  draw(ctx, w, h);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Панель с подсвеченными надписями и тумблерами
function switchPanel(seed, w = 512, h = 256, rows = 4) {
  let s = seed;
  const R = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  const words = ['GEN', 'BUS', 'HYD', 'FUEL', 'XFER', 'PUMP', 'ECS', 'COOL', 'ANTI-ICE', 'NAV', 'TACAN', 'IFF', 'SATCOM', 'UHF', 'VHF', 'DL', 'ESM', 'SAR', 'EO', 'FLIR', 'BAY', 'CMDS', 'ECM', 'LIGHTS', 'FLOOD', 'PANEL', 'EMER', 'APU', 'BATT', 'OXY'];
  return labelTexture(w, h, (ctx) => {
    ctx.fillStyle = '#15191c'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#22282c'; ctx.lineWidth = 2;
    for (let i = 0; i < 6; i++) ctx.strokeRect(4 + i * (w / 6), 4, w / 6 - 8, h - 8);
    ctx.font = '600 15px monospace'; ctx.textAlign = 'center';
    const cols = 8;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const x = (c + 0.5) * (w / cols), y = (r + 0.5) * (h / rows);
      ctx.fillStyle = 'rgba(230,240,235,0.65)';
      ctx.fillText(words[Math.floor(R() * words.length)], x, y - 18);
      ctx.fillStyle = '#2a3035'; ctx.fillRect(x - 6, y - 8, 12, 22);
      ctx.fillStyle = '#9aa4a8'; ctx.fillRect(x - 3, y - (R() < 0.5 ? 10 : -6), 6, 10);
      if (R() < 0.3) { ctx.fillStyle = R() < 0.8 ? 'rgba(92,224,168,0.9)' : 'rgba(255,179,71,0.9)'; ctx.fillRect(x + 10, y - 2, 6, 6); }
    }
  });
}

function keypadTexture() {
  return labelTexture(256, 384, (ctx, w, h) => {
    ctx.fillStyle = '#121518'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#03080a'; ctx.fillRect(16, 16, w - 32, 110);
    ctx.fillStyle = C.g; ctx.font = '600 16px monospace';
    ['CDU  NAV', 'WPT TGT  ', 'ROUTE ON', 'EMCON 1'].forEach((t, i) => ctx.fillText(t, 26, 42 + i * 24));
    const keys = '1234567890ABCDEFGHIJKLMN';
    ctx.font = '600 18px monospace'; ctx.textAlign = 'center';
    for (let i = 0; i < 20; i++) {
      const x = 32 + (i % 5) * 48, y = 160 + Math.floor(i / 5) * 52;
      ctx.fillStyle = '#23292d'; ctx.fillRect(x - 18, y - 18, 36, 36);
      ctx.fillStyle = 'rgba(220,240,230,0.75)'; ctx.fillText(keys[i], x, y + 6);
    }
  });
}

export class Cockpit {
  constructor(renderer, seat = 'pilot') {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(70, 1, 0.02, 30);
    this.seat = seat;
    this.eye = new THREE.Vector3(seat === 'pilot' ? -0.36 : 0.36, 0.02, 0.05);
    this.camera.position.copy(this.eye);
    this.yaw = 0; this.pitch = -0.17; this.yawT = 0; this.pitchT = -0.17;
    this.screens = [];
    this.build();
  }

  mat(color, rough = 0.85, metal = 0.2) {
    return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
  }

  box(w, h, d, mat, x, y, z, rx = 0, ry = 0, rz = 0) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    this.scene.add(m);
    return m;
  }

  build() {
    const S = this.scene;
    const dark = this.mat(0x1b1f22, 0.9, 0.15);
    const darker = this.mat(0x101315, 0.95, 0.1);
    const frameM = this.mat(0x23272a, 0.7, 0.35);
    // приборная доска (наклонена к экипажу)
    const panelTilt = -0.32;
    const panel = this.box(1.95, 0.5, 0.06, dark, 0, -0.36, -0.74, panelTilt);
    this.panel = panel;
    // козырёк
    this.box(1.98, 0.035, 0.26, darker, 0, -0.1, -0.84);
    this.box(1.98, 0.06, 0.03, darker, 0, -0.13, -0.71);
    // светодиодная полоса под козырьком
    const led = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.006, 0.006), new THREE.MeshBasicMaterial({ color: 0x406f63 }));
    led.position.set(0, -0.164, -0.72);
    S.add(led);
    this.led = led;
    // центральный пульт
    this.box(0.3, 0.12, 0.7, dark, 0, -0.6, -0.32);
    const kp = new THREE.Mesh(new THREE.PlaneGeometry(0.13, 0.19), new THREE.MeshBasicMaterial({ map: keypadTexture(), color: 0x6a7470 }));
    kp.rotation.x = -Math.PI / 2 + 0.25; kp.position.set(0.05, -0.538, -0.3);
    S.add(kp);
    this.keypad = kp;
    // РУДы
    for (let i = 0; i < 2; i++) {
      const lever = this.box(0.018, 0.09, 0.018, frameM, -0.08 + i * 0.04, -0.49, -0.48, -0.35);
      const knob = this.box(0.035, 0.03, 0.04, this.mat(0x3a3f42, 0.6, 0.4), -0.08 + i * 0.04, -0.445, -0.5, -0.35);
      (this.levers ||= []).push(lever, knob);
    }
    // боковые пульты
    for (const sx of [-1, 1]) {
      this.box(0.3, 0.1, 0.9, dark, sx * 0.8, -0.52, -0.2);
      const sp = new THREE.Mesh(new THREE.PlaneGeometry(0.27, 0.6), new THREE.MeshBasicMaterial({ map: switchPanel(sx > 0 ? 11 : 7), color: 0x5a6462 }));
      sp.rotation.x = -Math.PI / 2; sp.position.set(sx * 0.8, -0.468, -0.2);
      S.add(sp);
      (this.sidePanels ||= []).push(sp);
    }
    // верхний пульт
    this.box(1.2, 0.04, 0.8, darker, 0, 0.34, -0.2);
    const ov = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.55), new THREE.MeshBasicMaterial({ map: switchPanel(23, 512, 288, 5), color: 0x4a5452 }));
    ov.rotation.x = Math.PI / 2; ov.position.set(0, 0.318, -0.18);
    S.add(ov);
    this.overhead = ov;
    // рамы остекления
    const post = (x0, y0, z0, x1, y1, z1, t = 0.045) => {
      const a = new THREE.Vector3(x0, y0, z0), b = new THREE.Vector3(x1, y1, z1);
      const len = a.distanceTo(b);
      const m = new THREE.Mesh(new THREE.BoxGeometry(t, len, t), frameM);
      m.position.copy(a).add(b).multiplyScalar(0.5);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
      S.add(m);
      return m;
    };
    post(0, -0.09, -0.86, 0, 0.33, -0.58, 0.05); // центральная стойка
    post(-1.0, -0.12, -0.8, -0.62, 0.33, -0.56, 0.06);
    post(1.0, -0.12, -0.8, 0.62, 0.33, -0.56, 0.06);
    post(-1.0, -0.12, -0.8, -1.04, -0.12, 0.35, 0.05); // подоконники
    post(1.0, -0.12, -0.8, 1.04, -0.12, 0.35, 0.05);
    post(-1.04, -0.12, 0.3, -0.62, 0.33, 0.25, 0.08); // задние стойки
    post(1.04, -0.12, 0.3, 0.62, 0.33, 0.25, 0.08);
    post(-0.62, 0.33, -0.56, -0.62, 0.33, 0.25, 0.05);
    post(0.62, 0.33, -0.56, 0.62, 0.33, 0.25, 0.05);
    // стенки ниже подоконника
    for (const sx of [-1, 1]) this.box(0.04, 0.5, 1.2, darker, sx * 1.06, -0.38, -0.2);
    // отражения в стекле: мягкие пятна от дисплеев
    const reflTex = labelTexture(512, 256, (ctx, w, h) => {
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
      const blob = (x, y, r, col) => { const g = ctx.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, col); g.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, w, h); };
      for (const x of [0.16, 0.32, 0.5, 0.68, 0.84]) blob(x * w, h * 0.8, 46, 'rgba(70,180,140,0.55)');
      blob(w * 0.5, h * 0.92, 80, 'rgba(255,170,80,0.18)');
      ctx.strokeStyle = 'rgba(255,255,255,0.05)';
      for (let i = 0; i < 40; i++) { ctx.beginPath(); const x = Math.random() * w, y = Math.random() * h; ctx.moveTo(x, y); ctx.lineTo(x + Math.random() * 60 - 30, y + Math.random() * 6); ctx.stroke(); }
    });
    this.reflMats = [];
    for (const sx of [-1, 1]) {
      const m = new THREE.MeshBasicMaterial({ map: reflTex, transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
      const g = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.46), m);
      g.position.set(sx * 0.5, 0.11, -0.72);
      g.rotation.x = -0.75;
      S.add(g);
      this.reflMats.push(m);
    }
    // дисплеи
    const scr = (page, x, y, w, h, cw = 384, ch = 384) => {
      const cv = document.createElement('canvas');
      cv.width = cw; cv.height = ch;
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.minFilter = THREE.LinearFilter;
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
      // ставим на плоскость панели
      const p = new THREE.Vector3(x, y, 0.034).applyEuler(new THREE.Euler(panelTilt, 0, 0)).add(new THREE.Vector3(0, -0.36, -0.74));
      mesh.position.copy(p);
      mesh.rotation.x = panelTilt;
      S.add(mesh);
      const bez = new THREE.Mesh(new THREE.BoxGeometry(w + 0.03, h + 0.03, 0.012), this.mat(0x0b0d0e, 0.6, 0.3));
      bez.position.copy(p).add(new THREE.Vector3(0, 0, -0.008).applyEuler(new THREE.Euler(panelTilt, 0, 0)));
      bez.rotation.x = panelTilt;
      S.add(bez);
      const glow = new THREE.PointLight(0x7fc8b8, 0.03, 0.45, 2);
      glow.position.copy(p).add(new THREE.Vector3(0, 0, 0.12).applyEuler(new THREE.Euler(panelTilt, 0, 0)));
      S.add(glow);
      const s = { page, cv, ctx: cv.getContext('2d'), tex, mesh, glow, range: 120 };
      mesh.userData.screen = s;
      this.screens.push(s);
      return s;
    };
    const big = 0.205;
    scr('PFD', -0.62, 0.02, big, big);
    scr('TSD', -0.38, 0.02, big, big);
    scr('ENG', -0.12, -0.04, 0.17, 0.17, 320, 320);
    scr('SYS', 0.12, -0.04, 0.17, 0.17, 320, 320);
    scr('ESM', 0.38, 0.02, big, big);
    scr('SENS', 0.62, 0.02, big, big);
    scr('UFD', 0, 0.17, 0.34, 0.07, 512, 106);
    // табло предупреждений на козырьке
    this.master = [];
    for (const [x, col] of [[-0.5, 0xff3322], [-0.42, 0xffaa22], [0.42, 0xffaa22], [0.5, 0xff3322]]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.02, 0.02), new THREE.MeshBasicMaterial({ color: 0x220a06 }));
      m.position.set(x, -0.075, -0.75);
      m.userData.on = col;
      S.add(m);
      this.master.push(m);
    }
    // кресло и напарник
    const other = this.seat === 'pilot' ? 0.36 : -0.36;
    const seatM = this.mat(0x202427, 0.95, 0.05);
    this.box(0.5, 0.75, 0.12, seatM, other, -0.15, 0.42);
    this.box(0.26, 0.2, 0.1, seatM, other, 0.3, 0.42);
    const suit = this.mat(0x1b1f1a, 1.0, 0.0);
    const helmetM = this.mat(0x2c302f, 0.5, 0.25);
    const p = new THREE.Group();
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.3, 6, 12), suit);
    torso.position.set(0, -0.3, 0.2); torso.scale.set(1, 1, 0.62);
    p.add(torso);
    const shoulders = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.1, 0.2), suit);
    shoulders.position.set(0, -0.12, 0.17);
    p.add(shoulders);
    const vest = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.26, 0.06), this.mat(0x15181a, 0.9, 0.1));
    vest.position.set(0, -0.3, 0.07);
    p.add(vest);
    const hose = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.32, 8), this.mat(0x111314, 0.8, 0.1));
    hose.position.set(0.05, -0.2, -0.02); hose.rotation.set(0.5, 0, 0.3);
    p.add(hose);
    const head = new THREE.Group();
    head.position.set(0, 0.02, 0.1);
    const helm = new THREE.Mesh(new THREE.SphereGeometry(0.125, 20, 16), helmetM);
    helm.scale.set(0.94, 1.0, 1.04);
    head.add(helm);
    const visorM = new THREE.MeshStandardMaterial({ color: 0x0a0c0e, roughness: 0.12, metalness: 0.9, emissive: new THREE.Color(0x0b2a22), emissiveIntensity: 0.6 });
    const visor = new THREE.Mesh(new THREE.SphereGeometry(0.128, 20, 12, Math.PI * 1.1, Math.PI * 0.8, Math.PI * 0.32, Math.PI * 0.32), visorM);
    visor.scale.set(1.02, 1.07, 1.12);
    head.add(visor);
    const mask = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 0.09, 10), this.mat(0x2a2d2e, 0.6, 0.2));
    mask.rotation.x = Math.PI / 2; mask.position.set(0, -0.06, -0.1);
    head.add(mask);
    p.add(head);
    for (const sx of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.3, 4, 8), suit);
      arm.position.set(sx * 0.19, -0.36, -0.02); arm.rotation.set(1.25, 0, sx * -0.2);
      p.add(arm);
    }
    p.position.x = other;
    S.add(p);
    this.partner = { group: p, head, visorM };
    // свет
    this.amb = new THREE.AmbientLight(0xffffff, 0.04);
    S.add(this.amb);
    this.hemi = new THREE.HemisphereLight(0x8fb0d8, 0x1a1410, 0.2);
    S.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffe0b0, 0);
    this.sun.position.set(0, 1, -1);
    S.add(this.sun);
    S.add(this.sun.target);
    this.flood = [];
    for (const x of [-0.4, 0.4]) {
      const l = new THREE.PointLight(0xffb070, 0.25, 1.1, 2);
      l.position.set(x, 0.22, -0.5);
      S.add(l);
      this.flood.push(l);
    }
    this.panelGlow = new THREE.PointLight(0x9cc8d0, 0.12, 1.2, 2);
    this.panelGlow.position.set(0, -0.2, -0.45);
    S.add(this.panelGlow);
    this.alarm = new THREE.PointLight(0xff2a1a, 0, 1.5, 2);
    this.alarm.position.set(0, -0.05, -0.6);
    S.add(this.alarm);
    this.raycaster = new THREE.Raycaster();
    this.frameN = 0;
  }

  setSeat(seat) {
    this.seat = seat;
    this.eye.set(seat === 'pilot' ? -0.36 : 0.36, 0.02, 0.05);
    this.partner.group.position.x = seat === 'pilot' ? 0.36 : -0.36;
  }

  look(dx, dy) {
    this.yawT = clamp(this.yawT - dx * 0.005, -2.4, 2.4);
    this.pitchT = clamp(this.pitchT - dy * 0.005, -1.0, 0.9);
  }
  recenter() { this.yawT = 0; this.pitchT = -0.17; }
  lookAt(yaw, pitch) { this.yawT = yaw; this.pitchT = pitch; }

  // Попадание касания в дисплей
  pick(nx, ny) {
    this.raycaster.setFromCamera({ x: nx, y: ny }, this.camera);
    const hits = this.raycaster.intersectObjects(this.screens.map((s) => s.mesh));
    return hits.length ? hits[0].object.userData.screen : null;
  }

  // Ориентация головы (кватернион) в системе самолёта
  headQuat() {
    return new THREE.Quaternion().setFromEuler(new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ'));
  }

  update(G, dt, envLight) {
    const k = 1 - Math.pow(0.0015, dt);
    this.yaw = lerp(this.yaw, this.yawT, k);
    this.pitch = lerp(this.pitch, this.pitchT, k);
    // тряска
    const turb = G.ac.turb + (G.combat.threatToUs().length ? 0.05 : 0);
    const t = performance.now() / 1000;
    const shake = turb * 0.012;
    this.camera.position.set(this.eye.x + Math.sin(t * 13) * shake, this.eye.y + Math.sin(t * 17.3) * shake + Math.sin(t * 0.7) * 0.002, this.eye.z);
    this.camera.quaternion.copy(this.headQuat());
    this.camera.rotateZ(Math.sin(t * 9.1) * shake * 0.5);
    // освещение
    const day = envLight.day, night = 1 - day;
    this.amb.intensity = 0.03 + day * 0.12;
    this.hemi.intensity = 0.05 + day * 0.45 + envLight.flash * 2.5;
    this.hemi.color.copy(envLight.skyColor);
    this.sun.intensity = envLight.sunInt * 1.6;
    this.sun.color.copy(envLight.sunColor);
    this.sun.position.copy(envLight.sunLocal).multiplyScalar(3);
    const flood = G.settings?.flood ?? 0.5;
    for (const l of this.flood) l.intensity = (0.05 + night * 0.4) * flood * 1.8;
    this.panelGlow.intensity = 0.05 + night * 0.1;
    for (const m of this.reflMats) m.opacity = 0.02 + night * 0.16;
    // тревожные лампы
    const caut = G.sys.cautions();
    const warn = caut.some((c) => c.lvl === 'W') || G.combat.threatToUs().length || G.sensors.rwr.some((r) => r.lock);
    const amber = caut.some((c) => c.lvl === 'C');
    const blink = Math.floor(t * 2.5) % 2 === 0;
    this.master.forEach((m) => {
      const isRed = m.userData.on === 0xff3322;
      const on = (isRed && warn && blink) || (!isRed && amber);
      m.material.color.setHex(on ? m.userData.on : 0x1a0805);
    });
    this.alarm.intensity = warn && blink ? 0.35 : 0;
    // напарник: смотрит на свои дисплеи, иногда на игрока
    const ph = this.partner;
    const talking = performance.now() - (G.lastCrewAt || 0) < 2500;
    const dir = this.seat === 'pilot' ? 1 : -1;
    const targetYaw = talking ? 0.5 * dir : Math.sin(t * 0.13) * 0.25 - 0.1 * dir;
    ph.head.rotation.y = lerp(ph.head.rotation.y, targetYaw, k * 0.5);
    ph.head.rotation.x = lerp(ph.head.rotation.x, talking ? 0.05 : 0.25 + Math.sin(t * 0.21) * 0.08, k * 0.5);
    ph.visorM.emissiveIntensity = 0.3 + night * 0.6;
    // РУДы
    if (this.levers) { const th = clamp(G.ac.throttle, 0.3, 1.3); this.levers.forEach((l, i) => { l.rotation.x = -0.75 + th * 0.6; }); }
    // дисплеи — по очереди, чтобы не перегружать мобильный GPU
    this.frameN++;
    const brightness = G.settings?.mfd ?? 1;
    for (let i = 0; i < this.screens.length; i++) {
      const s = this.screens[i];
      const every = s.page === 'PFD' || s.page === 'UFD' ? 3 : 9;
      if ((this.frameN + i) % every !== 0) continue;
      try { PAGES[s.page](s.ctx, G, s.cv.width, s.cv.height, s.range); } catch (e) { /* страница не готова */ }
      s.tex.needsUpdate = true;
      s.mesh.material.color.setScalar(clamp(brightness * (0.75 + day * 0.4), 0.3, 1.4));
      s.glow.intensity = 0.02 + night * 0.04;
    }
  }

  render() { this.renderer.render(this.scene, this.camera); }
}
