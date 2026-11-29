// Тандемная кабина «Сирина».
// Передняя кабина — пилот: всё для полёта под рукой. Задняя — оператор:
// разведкомплекс, карта, связь, управление союзниками. Общий фонарь,
// за остеклением — крылья, двигатели и кили самолёта.
// Единицы — метры; x вправо, y вверх, −z вперёд. Глаз пилота — (0,0,0).
import * as THREE from 'three';
import { PAGES, C, AP_BUTTONS } from './mfd.js';
import { clamp, lerp, DEG, vnoise } from '../core/util.js';
import { Exterior } from './exterior.js';
import { CrewMember } from './crew.js';

export const EYE = { front: new THREE.Vector3(0, 0, 0), rear: new THREE.Vector3(0, 0.24, 1.25) };
const HIP = { front: new THREE.Vector3(0, -0.78, 0.06), rear: new THREE.Vector3(0, -0.54, 1.31) };

function canvasTex(w, h, draw) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  draw(cv.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// панель с подсвеченными надписями: цветная карта + карта свечения
function legendPanel(seed, w, h, words, rows = 3) {
  let s = seed;
  const R = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  const draw = (emissive) => (ctx) => {
    ctx.fillStyle = emissive ? '#000' : '#3a4045'; ctx.fillRect(0, 0, w, h);
    if (!emissive) { ctx.strokeStyle = '#2a2f33'; ctx.lineWidth = 3; ctx.strokeRect(2, 2, w - 4, h - 4); }
    const cols = Math.max(3, Math.floor(w / 90));
    ctx.font = '600 15px monospace'; ctx.textAlign = 'center';
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const x = (c + 0.5) * (w / cols), y = (r + 0.5) * (h / rows);
      const word = words[Math.floor(R() * words.length)];
      if (emissive) { ctx.fillStyle = 'rgba(255,236,200,0.95)'; ctx.fillText(word, x, y - 16); }
      else { ctx.fillStyle = '#d8dcd6'; ctx.fillText(word, x, y - 16); ctx.fillStyle = '#20252a'; ctx.fillRect(x - 7, y - 6, 14, 22); ctx.fillStyle = '#b8bec2'; ctx.fillRect(x - 3, y - 8, 6, 10); }
      if (emissive && R() < 0.25) { ctx.fillStyle = R() < 0.8 ? 'rgba(92,224,168,1)' : 'rgba(255,179,71,1)'; ctx.fillRect(x + 11, y - 2, 6, 6); }
    }
  };
  s = seed; const map = canvasTex(w, h, draw(false));
  s = seed; const em = canvasTex(w, h, draw(true));
  return { map, em };
}

export class Cockpit {
  constructor(renderer, seat = 'pilot') {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(70, 1, 0.02, 120);
    this.seatRole = seat;
    this.eyeKey = seat === 'pilot' ? 'front' : 'rear';
    this.eye = EYE[this.eyeKey].clone();
    this.yaw = 0; this.pitch = -0.2; this.yawT = 0; this.pitchT = -0.2;
    this.off = new THREE.Vector3(); this.offV = new THREE.Vector3();
    this.screens = [];
    this.buttons = [];
    this.legendMats = [];
    this.tN = Math.random() * 100;
    this.build();
    this.exterior = new Exterior(this.scene);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envScene = new THREE.Scene();
    this.envMat = new THREE.MeshBasicMaterial({ side: THREE.BackSide, vertexColors: true });
    const eg = new THREE.SphereGeometry(10, 24, 12);
    eg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(eg.attributes.position.count * 3), 3));
    this.envSphere = new THREE.Mesh(eg, this.envMat);
    this.envScene.add(this.envSphere);
    this.envT = 0;
  }

  mat(color, rough = 0.8, metal = 0.2, extra = {}) {
    return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra });
  }
  box(w, h, d, mat, x, y, z, rx = 0, ry = 0, rz = 0, parent = this.scene) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
    parent.add(m);
    return m;
  }

  // дисплей на наклонной панели
  screen(page, x, y, w, h, panel, cw = 384, ch = null, opts = {}) {
    ch = ch || Math.round(cw * h / w);
    const cv = document.createElement('canvas');
    cv.width = cw; cv.height = ch;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
    const p = new THREE.Vector3(x, y, 0.032).applyEuler(panel.rot).add(panel.pos);
    mesh.position.copy(p);
    mesh.rotation.copy(panel.rot);
    if (panel.flip) mesh.rotateY(Math.PI);
    this.scene.add(mesh);
    const bez = new THREE.Mesh(new THREE.BoxGeometry(w + 0.024, h + 0.024, 0.014), this.bezelMat);
    bez.position.copy(new THREE.Vector3(x, y, 0.024).applyEuler(panel.rot).add(panel.pos));
    bez.rotation.copy(panel.rot);
    this.scene.add(bez);
    const s = { page, cv, ctx: cv.getContext('2d'), tex, mesh, range: opts.range || 120, cockpit: panel.cockpit, every: opts.every || 8, action: opts.action };
    mesh.userData.screen = s;
    this.screens.push(s);
    return s;
  }

  build() {
    const S = this.scene;
    this.bezelMat = this.mat(0x1c2023, 0.55, 0.4);
    const panelM = this.mat(0x3b4247, 0.75, 0.25);
    const consoleM = this.mat(0x343a3f, 0.8, 0.2);
    const frameM = this.mat(0x2e3337, 0.5, 0.55);
    const glareM = this.mat(0x15181a, 0.97, 0.02);
    const tubM = this.mat(0x2a2f33, 0.85, 0.1);
    this.frameM = frameM;

    // ---------- ванна кабины (борта и пол) ----------
    for (const sx of [-1, 1]) {
      this.box(0.04, 0.55, 2.9, tubM, sx * 0.56, -0.58, 0.55);
      // боковые пульты
      this.box(0.16, 0.06, 0.62, consoleM, sx * 0.47, -0.42, -0.25); // передняя кабина
      this.box(0.16, 0.06, 0.58, consoleM, sx * 0.47, -0.2, 1.0); // задняя кабина
    }
    this.box(1.1, 0.04, 3.0, tubM, 0, -1.02, 0.55);

    // ---------- передняя приборная доска ----------
    const fRot = new THREE.Euler(-0.32, 0, 0);
    const fPos = new THREE.Vector3(0, -0.36, -0.74);
    this.fPanel = { rot: fRot, pos: fPos, cockpit: 'front' };
    const fp = this.box(0.92, 0.46, 0.05, panelM, fPos.x, fPos.y, fPos.z, fRot.x);
    this.box(0.92, 0.03, 0.2, glareM, 0, -0.118, -0.8);
    // лицевая планка панели автопилота
    const apM = new THREE.MeshBasicMaterial({ toneMapped: false });
    const apCv = document.createElement('canvas'); apCv.width = 480; apCv.height = 72;
    const apTex = new THREE.CanvasTexture(apCv); apTex.colorSpace = THREE.SRGBColorSpace;
    apM.map = apTex;
    const ap = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.063), apM);
    ap.position.set(0.12, -0.142, -0.684);
    ap.rotation.x = -0.15;
    S.add(ap);
    const apS = { page: 'APP', cv: apCv, ctx: apCv.getContext('2d'), tex: apTex, mesh: ap, cockpit: 'front', every: 4, ap: true };
    ap.userData.screen = apS;
    this.screens.push(apS);
    // лампы ОПАСНО/ВНИМАНИЕ (нажатие — открыть системы)
    this.master = [];
    for (const [x, col, act] of [[-0.36, 0xff3322, 'warn'], [-0.29, 0xffaa22, 'caut']]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.03, 0.02), new THREE.MeshBasicMaterial({ color: 0x220a06, toneMapped: false }));
      m.position.set(x, -0.135, -0.69);
      m.userData.on = col;
      m.userData.button = { action: 'master' };
      S.add(m);
      this.master.push(m);
      this.buttons.push(m);
    }
    this.screen('UFD', 0, 0.2, 0.3, 0.06, this.fPanel, 512, 102, { every: 3 });
    this.screen('PFD', -0.215, 0.015, 0.2, 0.2, this.fPanel, 384, null, { every: 2 });
    this.screen('TSD', 0.215, 0.015, 0.2, 0.2, this.fPanel, 384, null, { range: 80 });
    this.screen('EICAS', 0, -0.165, 0.17, 0.12, this.fPanel, 384, 272, { every: 6 });
    this.screen('DMG', -0.33, -0.17, 0.12, 0.1, this.fPanel, 288, 240, { every: 10 });
    this.screen('SYS', 0.33, -0.17, 0.12, 0.1, this.fPanel, 288, 240, { every: 10 });
    // левый пульт: РУДы и пожарные рукоятки
    this.levers = [];
    for (let i = 0; i < 2; i++) {
      const g = new THREE.Group();
      g.position.set(-0.47 + i * 0.045, -0.39, -0.3);
      const rod = this.box(0.016, 0.12, 0.016, frameM, 0, 0.06, 0, 0, 0, 0, g);
      const knob = this.box(0.04, 0.035, 0.05, this.mat(0x4b5256, 0.5, 0.4), 0, 0.125, 0, 0, 0, 0, g);
      S.add(g);
      this.levers.push(g);
    }
    this.fireHandles = [];
    for (let i = 0; i < 2; i++) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.014, 0.02), new THREE.MeshStandardMaterial({ color: 0x8a1a12, emissive: 0x000000, roughness: 0.5, toneMapped: true }));
      m.position.set(-0.47 + i * 0.05, -0.385, -0.5);
      m.rotation.x = -0.4;
      m.userData.button = { action: 'fire', i };
      S.add(m);
      this.fireHandles.push(m);
      this.buttons.push(m);
    }
    const lp = legendPanel(3, 256, 512, ['ENG 1', 'ENG 2', 'START', 'FUEL', 'XFEED', 'APU', 'GEN', 'BATT', 'IGN'], 5);
    const lpm = new THREE.MeshStandardMaterial({ map: lp.map, emissiveMap: lp.em, emissive: 0xffffff, emissiveIntensity: 0.3, roughness: 0.8 });
    this.legendMats.push(lpm);
    const lpp = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.42), lpm);
    lpp.rotation.x = -Math.PI / 2; lpp.position.set(-0.47, -0.385, -0.12);
    S.add(lpp);
    const rp = legendPanel(9, 256, 512, ['UHF', 'VHF', 'ICS', 'SAT', 'IFF', 'NAV', 'LDG', 'EXT LT', 'ANTI-ICE'], 5);
    const rpm = new THREE.MeshStandardMaterial({ map: rp.map, emissiveMap: rp.em, emissive: 0xffffff, emissiveIntensity: 0.3, roughness: 0.8 });
    this.legendMats.push(rpm);
    const rpp = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.56), rpm);
    rpp.rotation.x = -Math.PI / 2; rpp.position.set(0.47, -0.385, -0.25);
    S.add(rpp);
    // ручка управления
    this.stick = new THREE.Group();
    this.stick.position.set(0, -0.66, -0.36);
    this.box(0.03, 0.26, 0.03, frameM, 0, 0.13, 0, 0, 0, 0, this.stick);
    this.box(0.05, 0.1, 0.055, this.mat(0x23272a, 0.7, 0.2), 0, 0.29, 0, 0.2, 0, 0, this.stick);
    this.box(0.012, 0.012, 0.03, this.mat(0xa01010, 0.5, 0.2), 0, 0.345, -0.015, 0, 0, 0, this.stick);
    S.add(this.stick);

    // ---------- задняя кабина: приборная доска на перегородке ----------
    const rRot = new THREE.Euler(-0.28, 0, 0);
    const rPos = new THREE.Vector3(0, -0.3, 0.6);
    this.rPanel = { rot: rRot, pos: rPos, cockpit: 'rear' };
    this.box(0.98, 0.56, 0.06, panelM, rPos.x, rPos.y, rPos.z, rRot.x);
    this.box(1.0, 0.03, 0.18, glareM, 0, -0.0, 0.53, 0.0);
    this.screen('MSN', 0, 0.235, 0.3, 0.05, this.rPanel, 512, 86, { every: 6 });
    this.screen('TSD', 0, 0.06, 0.32, 0.26, this.rPanel, 448, 364, { range: 160, every: 6 });
    this.screen('ESM', -0.33, 0.06, 0.2, 0.2, this.rPanel, 384, null, { every: 6 });
    this.screen('SENS', 0.33, 0.06, 0.2, 0.2, this.rPanel, 384, null, { every: 10 });
    this.screen('CREW', 0, -0.17, 0.3, 0.13, this.rPanel, 448, 194, { every: 12 });
    this.screen('EICAS', -0.33, -0.17, 0.17, 0.12, this.rPanel, 384, 272, { every: 12 });
    this.screen('DMG', 0.33, -0.17, 0.14, 0.12, this.rPanel, 288, 246, { every: 12 });
    // задняя сторона перегородки, видимая из передней кабины при оглядывании — та же доска
    // пульт сенсоров (левая рука) и клавиатура (правая)
    this.sensorStick = new THREE.Group();
    this.sensorStick.position.set(-0.45, -0.17, 1.02);
    this.box(0.04, 0.03, 0.08, consoleM, 0, 0, 0, 0, 0, 0, this.sensorStick);
    this.box(0.025, 0.08, 0.025, this.mat(0x23272a, 0.7, 0.2), 0, 0.05, 0, 0, 0, 0, this.sensorStick);
    S.add(this.sensorStick);
    const kb = legendPanel(5, 384, 256, ['Q', 'W', 'E', 'R', 'T', 'Y', 'ENT', 'CLR', 'TX', 'ESM', 'SAR', 'MAP'], 4);
    const kbm = new THREE.MeshStandardMaterial({ map: kb.map, emissiveMap: kb.em, emissive: 0xffffff, emissiveIntensity: 0.3, roughness: 0.8 });
    this.legendMats.push(kbm);
    const kbp = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.14), kbm);
    kbp.rotation.x = -Math.PI / 2 + 0.25; kbp.position.set(0.44, -0.163, 0.95);
    S.add(kbp);
    // переключатель режима излучения (нажатие — следующий режим) и кнопка передачи данных
    this.emconKnob = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.02, 16), new THREE.MeshStandardMaterial({ color: 0x2a2f33, roughness: 0.5, emissive: 0x000000 }));
    this.emconKnob.position.set(0.44, -0.16, 1.15);
    this.emconKnob.userData.button = { action: 'emcon' };
    S.add(this.emconKnob); this.buttons.push(this.emconKnob);
    this.txBtn = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.016, 0.035), new THREE.MeshStandardMaterial({ color: 0x3a3020, roughness: 0.5, emissive: 0x000000 }));
    this.txBtn.position.set(0.52, -0.16, 1.15);
    this.txBtn.userData.button = { action: 'tx' };
    S.add(this.txBtn); this.buttons.push(this.txBtn);

    // ---------- фонарь: дуги, рельсы, переплёт ----------
    const arch = (z, top, w = 0.58, t = 0.045, mat = frameM) => {
      const pts = [];
      for (let i = 0; i <= 12; i++) {
        const a = -Math.PI / 2 + (i / 12) * Math.PI;
        pts.push(new THREE.Vector3(Math.sin(a) * w, -0.3 + Math.cos(a) * (top + 0.3), z));
      }
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        const len = a.distanceTo(b);
        const m = new THREE.Mesh(new THREE.BoxGeometry(t, len + 0.01, t), mat);
        m.position.copy(a).add(b).multiplyScalar(0.5);
        m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
        S.add(m);
      }
    };
    arch(-0.98, 0.33, 0.56, 0.032);
    arch(0.55, 0.5, 0.6, 0.03);
    arch(2.3, 0.58, 0.6, 0.05);
    // стойки лобового стекла
    for (const sx of [-1, 1]) {
      const a = new THREE.Vector3(sx * 0.5, -0.28, -1.25), b = new THREE.Vector3(sx * 0.44, 0.0, -0.98);
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.05, a.distanceTo(b), 0.05), frameM);
      m.position.copy(a).add(b).multiplyScalar(0.5);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
      S.add(m);
      this.box(0.05, 0.04, 3.6, frameM, sx * 0.59, -0.3, 0.55);
    }
    this.box(0.05, 0.05, 0.3, frameM, 0, 0.03, -1.1, -0.9); // центральная планка лобового
    // остекление: лёгкие блики и отражение дисплеев
    const reflTex = canvasTex(512, 256, (ctx, w, h) => {
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
      const blob = (x, y, r, col) => { const g = ctx.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, col); g.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, w, h); };
      for (const x of [0.3, 0.5, 0.7]) blob(x * w, h * 0.85, 50, 'rgba(70,180,140,0.55)');
      blob(w * 0.5, h * 0.95, 90, 'rgba(255,170,80,0.2)');
      ctx.strokeStyle = 'rgba(255,255,255,0.05)';
      for (let i = 0; i < 40; i++) { ctx.beginPath(); const x = Math.random() * w, y = Math.random() * h; ctx.moveTo(x, y); ctx.lineTo(x + Math.random() * 60 - 30, y + Math.random() * 6); ctx.stroke(); }
    });
    this.reflMats = [];
    const glass = (w, h, pos, rx, ry = 0) => {
      const m = new THREE.MeshBasicMaterial({ map: reflTex, transparent: true, opacity: 0.1, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
      const g = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m);
      g.position.copy(pos); g.rotation.set(rx, ry, 0);
      S.add(g);
      this.reflMats.push(m);
    };
    glass(0.95, 0.42, new THREE.Vector3(0, 0.06, -1.08), -0.95);
    glass(0.95, 0.4, new THREE.Vector3(0, 0.36, 0.3), -1.3);

    // ---------- экипаж ----------
    const mats = {
      suit: this.mat(0x3d4636, 0.95, 0), dark: this.mat(0x1a1d1f, 0.9, 0.1), helmet: this.mat(0x5b6164, 0.45, 0.3),
      visor: new THREE.MeshStandardMaterial({ color: 0x0c0e10, roughness: 0.08, metalness: 0.95, emissive: new THREE.Color(0x0b2a22), emissiveIntensity: 0.4 }),
      glove: this.mat(0x2a2522, 0.9, 0.05), seat: this.mat(0x2b3034, 0.9, 0.15), rail: this.mat(0x4a5054, 0.6, 0.5),
      yellow: this.mat(0xc8a020, 0.6, 0.2), strap: this.mat(0x5a5040, 0.9, 0.05), stripe: this.mat(0xb03020, 0.6, 0.1),
    };
    this.crew = {
      front: new CrewMember({ hip: HIP.front, mats, self: this.eyeKey === 'front' }),
      rear: new CrewMember({ hip: HIP.rear, mats, self: this.eyeKey === 'rear' }),
    };
    S.add(this.crew.front.g, this.crew.rear.g);

    // ---------- свет ----------
    this.amb = new THREE.AmbientLight(0xffffff, 0.25);
    this.hemi = new THREE.HemisphereLight(0x9fc0e8, 0x2a2420, 0.6);
    this.sun = new THREE.DirectionalLight(0xffe0b0, 0);
    this.moon = new THREE.DirectionalLight(0x8090c0, 0);
    S.add(this.amb, this.hemi, this.sun, this.sun.target, this.moon, this.moon.target);
    this.flood = [];
    for (const p of [[-0.25, 0.12, -0.5], [0.25, 0.12, -0.5], [0, 0.38, 0.95]]) {
      const l = new THREE.PointLight(0xffc890, 0.4, 1.4, 1.6);
      l.position.set(...p);
      S.add(l);
      this.flood.push(l);
    }
    this.panelGlow = [new THREE.PointLight(0xa8d8e0, 0.15, 1.0, 2)];
    this.panelGlow[0].position.set(0, -0.2, -0.5);
    S.add(...this.panelGlow);
    this.alarm = new THREE.PointLight(0xff2a1a, 0, 1.6, 2);
    this.alarm.position.set(0, -0.05, -0.55);
    S.add(this.alarm);
    this.raycaster = new THREE.Raycaster();
    this.frameN = 0;
  }

  setSeat(seat) {
    this.seatRole = seat;
    this.eyeKey = seat === 'pilot' ? 'front' : 'rear';
    this.eye.copy(EYE[this.eyeKey]);
    for (const k of ['front', 'rear']) {
      const c = this.crew[k];
      const self = k === this.eyeKey;
      c.self = self;
      c.head.visible = !self; c.torso.visible = !self; c.shoulders.visible = !self; c.vest.visible = !self;
      c.headrest.visible = !self;
      c.seatBack.visible = !self;
      for (const r of c.rails) r.visible = !self;
    }
    this.recenter();
  }

  look(dx, dy) {
    this.yawT = clamp(this.yawT - dx * 0.005, -2.9, 2.9);
    this.pitchT = clamp(this.pitchT - dy * 0.005, -1.15, 1.0);
  }
  recenter() { this.yawT = 0; this.pitchT = this.eyeKey === 'rear' ? -0.26 : -0.2; }
  lookAt(yaw, pitch) { this.yawT = yaw; this.pitchT = pitch; }

  pick(nx, ny) {
    this.raycaster.setFromCamera({ x: nx, y: ny }, this.camera);
    const objs = [...this.screens.map((s) => s.mesh), ...this.buttons];
    const hits = this.raycaster.intersectObjects(objs);
    if (!hits.length) return null;
    const h = hits[0];
    if (h.object.userData.button) return { button: h.object.userData.button };
    const s = h.object.userData.screen;
    if (s.ap && h.uv) return { button: { action: 'ap', key: AP_BUTTONS[Math.min(AP_BUTTONS.length - 1, Math.floor(h.uv.x * AP_BUTTONS.length))] } };
    return { screen: s };
  }

  headQuat() { return new THREE.Quaternion().setFromEuler(new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ')); }

  // Окружение для отражений: градиент неба, земля, солнце
  updateEnv(env) {
    const pos = this.envSphere.geometry.attributes.position, col = this.envSphere.geometry.attributes.color;
    const sky = env.skyColor, sunC = env.sunColor, sl = env.sunLocal;
    const ground = new THREE.Color(0.12, 0.12, 0.11).multiplyScalar(0.4 + env.day * 0.8);
    const v = new THREE.Vector3(), c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).normalize();
      if (v.y > 0) c.copy(sky).multiplyScalar(0.55 + v.y * 0.6 + env.day * 0.3);
      else c.copy(ground);
      const sd = Math.max(0, v.dot(sl));
      c.r += sunC.r * Math.pow(sd, 8) * env.sunInt * 2; c.g += sunC.g * Math.pow(sd, 8) * env.sunInt * 2; c.b += sunC.b * Math.pow(sd, 8) * env.sunInt * 2;
      col.setXYZ(i, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
    if (this.envRT) this.envRT.dispose();
    this.envRT = this.pmrem.fromScene(this.envScene, 0.04);
    this.scene.environment = this.envRT.texture;
  }

  update(G, dt, env) {
    const ac = G.ac;
    const k = 1 - Math.pow(0.0015, dt);
    this.yaw = lerp(this.yaw, this.yawT, k);
    this.pitch = lerp(this.pitch, this.pitchT, k);
    // ---------- физичная камера: перегрузка, инерция, турбулентность, вибрация ----------
    this.tN += dt;
    const t = this.tN;
    const n = (f, s) => (vnoise(t * f, s) - 0.5) * 2;
    const turb = ac.turb;
    const engVib = Math.max(0, Math.max(...G.sys.eng.map((e) => (e.run ? e.vib : 0))) - 0.5);
    const kick = G.airframe.kick;
    const target = new THREE.Vector3(
      -ac.p * 0.0012 + n(1.1, 3) * turb * 0.01 + ac.betaRate * 0.004,
      -(ac.gloadF - 1) * 0.022 + n(0.9, 5) * turb * 0.012,
      n(0.7, 9) * turb * 0.004,
    );
    // оглядывание назад: голова сдвигается вбок, чтобы заглянуть за кресло
    const over = clamp((Math.abs(this.yaw) - 1.4) / 1.2, 0, 1);
    target.x += Math.sign(this.yaw) * over * 0.17;
    target.y += over * 0.05;
    target.z -= over * 0.06;
    // критически демпфированная пружина — без рывков
    const kSp = 30, dSp = 2 * Math.sqrt(kSp);
    this.offV.addScaledVector(target.clone().sub(this.off), kSp * dt).addScaledVector(this.offV, -dSp * dt);
    this.off.addScaledVector(this.offV, dt);
    const vib = new THREE.Vector3(Math.sin(t * 61) * engVib * 0.0012, Math.sin(t * 73) * engVib * 0.0012 + (ac.throttle > 1.02 ? Math.sin(t * 41) * 0.0007 : 0), 0);
    const kk = new THREE.Vector3(n(13, 11) * kick * 0.02, n(15, 12) * kick * 0.02, 0);
    this.camera.position.copy(this.eye).add(this.off).add(vib).add(kk);
    this.camera.quaternion.copy(this.headQuat());
    this.camera.rotateZ(n(0.6, 21) * turb * 0.004 - ac.p * 0.0004);
    // ---------- освещение ----------
    const day = env.day, night = 1 - day;
    this.amb.intensity = 0.16 + day * 0.22;
    this.hemi.intensity = 0.35 + day * 0.9 + env.flash * 3;
    this.hemi.color.copy(env.skyColor);
    this.sun.intensity = env.sunInt * 1.8;
    this.sun.color.copy(env.sunColor);
    this.sun.position.copy(env.sunLocal).multiplyScalar(5);
    this.moon.intensity = night * 0.35 * (env.moonUp ? 1 : 0.3);
    this.moon.position.set(0.3, 1, -0.4);
    const flood = G.settings?.flood ?? 0.5;
    for (const l of this.flood) l.intensity = (0.12 + night * 0.75) * flood * 1.6;
    for (const m of this.legendMats) m.emissiveIntensity = 0.12 + night * 0.7;
    for (const p of this.panelGlow) p.intensity = 0.06 + night * 0.14;
    for (const m of this.reflMats) m.opacity = 0.02 + night * 0.12;
    this.envT -= dt;
    if (this.envT <= 0 || !this.scene.environment) { this.envT = 20; this.updateEnv(env); }
    // ---------- тревога ----------
    const caut = G.sys.cautions();
    const warn = caut.some((c) => c.lvl === 'W') || G.combat.threatToUs().length || G.sensors.rwr.some((r) => r.lock);
    const amber = caut.some((c) => c.lvl === 'C');
    const blink = Math.floor(performance.now() / 400) % 2 === 0;
    this.master[0].material.color.setHex(warn && blink && !G.ackWarn ? 0xff3322 : 0x220a06);
    this.master[1].material.color.setHex(amber && !G.ackCaut ? 0xffaa22 : 0x1a1005);
    this.alarm.intensity = warn && blink && !G.ackWarn ? 0.45 : 0;
    G.sys.eng.forEach((e, i) => this.fireHandles[i].material.emissive.setHex(e.fire ? (blink ? 0xff2010 : 0x601008) : 0x000000));
    this.emconKnob.rotation.y = G.sys.emcon * 0.9;
    this.emconKnob.material.emissive.setHex([0x103020, 0x302808, 0x081830][G.sys.emcon]);
    this.txBtn.material.emissive.setHex(G.intel.pendingTx ? (blink ? 0xffa020 : 0x402008) : G.intel.unreported().length ? 0x201808 : 0);
    // ---------- органы управления ----------
    const th = clamp(ac.throttle, 0.3, 1.3);
    this.levers.forEach((l, i) => { l.rotation.x = -0.55 + th * 0.55 + (G.sys.eng[i].limit < 1 ? -0.1 : 0); });
    this.stick.rotation.z = -ac.stick.x * 0.22;
    this.stick.rotation.x = ac.stick.y * 0.18;
    this.sensorStick.rotation.z = Math.sin(t * 0.7) * 0.06 * (G.sensors.tasks.length ? 1 : 0.2);
    // ---------- экипаж ----------
    const cp = G.copilot;
    const pilotIsAI = cp.role === 'pilot';
    const stickTip = new THREE.Vector3(0, -0.66, -0.36).add(new THREE.Vector3(-ac.stick.x * 0.06, 0.29, ac.stick.y * 0.05));
    const thrTip = new THREE.Vector3(-0.45, -0.25 + Math.sin(-0.55 + th * 0.55) * 0.12, -0.3 - Math.sin(-0.55 + th * 0.55) * 0.1);
    this.crew.front.setHands(thrTip, stickTip);
    const kbHand = new THREE.Vector3(0.42 + Math.sin(t * 3.1) * 0.02 * (cp.activity.hands === 'keyboard' ? 1 : 0), -0.12, 0.95);
    const sensHand = new THREE.Vector3(-0.45, -0.09, 1.02);
    this.crew.rear.setHands(sensHand, kbHand);
    const look = this.partnerLook(G, cp);
    this.crew.front.update(dt, pilotIsAI ? look : { yaw: 0, pitch: 0 });
    this.crew.rear.update(dt, !pilotIsAI ? look : { yaw: 0, pitch: 0 });
    // ---------- внешний вид самолёта ----------
    this.exterior.update(G, dt, env);
    // ---------- дисплеи — по очереди, чтобы не перегружать мобильный GPU ----------
    this.frameN++;
    const brightness = G.settings?.mfd ?? 1;
    for (let i = 0; i < this.screens.length; i++) {
      const s = this.screens[i];
      const near = s.cockpit === this.eyeKey;
      const every = near ? s.every : s.every * 3;
      if ((this.frameN + i) % every !== 0) continue;
      try { PAGES[s.page](s.ctx, G, s.cv.width, s.cv.height, s.range); } catch (e) { /* страница не готова */ }
      s.tex.needsUpdate = true;
      s.mesh.material.color.setScalar(clamp(brightness * (0.85 + day * 0.35), 0.4, 1.5));
    }
  }

  // Куда смотрит напарник — определяется его текущей работой
  partnerLook(G, cp) {
    const a = cp.activity;
    const t = performance.now() / 1000;
    const talking = performance.now() - (G.lastCrewAt || 0) < 2500;
    let yaw = 0, pitch = 0.32;
    if (a.look === 'out') { yaw = Math.sin(t * 0.15) * 0.25; pitch = -0.05; }
    else if (a.look === 'out-left') { yaw = 0.9; pitch = -0.05; }
    else if (a.look === 'out-right') { yaw = -0.9; pitch = -0.05; }
    else if (a.look && a.look.startsWith('threat:')) {
      const brg = +a.look.slice(7);
      let rel = ((brg - G.ac.hdg + 540) % 360) - 180;
      yaw = clamp(-rel * DEG, -1.6, 1.6); pitch = -0.05;
    } else { yaw = Math.sin(t * 0.2) * 0.15; pitch = 0.38; }
    if (talking) { yaw += cp.role === 'pilot' ? 0.35 : 0; pitch -= 0.08; }
    return { yaw, pitch };
  }

  render() { this.renderer.render(this.scene, this.camera); }
}
