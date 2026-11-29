// Кабина «Сирина» на троих — одно пространство внутри корпуса.
//
// Пилот — впереди и выше, перед ним лобовое остекление, приборная доска,
// РУДы и ручка. За ним, на ступень ниже, — два поста: слева штурман-
// разведчик, справа боевой оператор; у каждого своё окно на крыло. Все
// видят друг друга, свет снаружи входит через окна и рисует на пультах
// пятна и тени экипажа. Снаружи — летающая платформа (Airframe3D).
// Единицы — метры; x вправо, y вверх, −z вперёд. Глаз пилота — (0,0,0).
import * as THREE from 'three';
import { PAGES, C, AP_BUTTONS, screenNoise } from './mfd.js';
import { clamp, lerp, DEG, vnoise } from '../core/util.js';
import { Airframe3D } from './airframe3d.js';
import { CrewMember } from './crew.js';
import { Builder, facet, V } from './facets.js';

export const SEATS = {
  pilot: { eye: V(0, 0, 0), hip: V(0, -0.78, 0.06), base: 0.25, floor: -1.05 },
  recon: { eye: V(-0.62, -0.25, 1.6), hip: V(-0.62, -1.03, 1.66), base: 0.3, floor: -1.35 },
  combat: { eye: V(0.62, -0.25, 1.6), hip: V(0.62, -1.03, 1.66), base: 0.3, floor: -1.35 },
};
const normSeat = (s) => (s === 'operator' ? 'recon' : SEATS[s] ? s : 'pilot');
const IN_PILOT = V(0, -0.3, -0.3), IN_REAR = V(0, -0.4, 2.0);

function canvasTex(w, h, draw, srgb = true) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  draw(cv.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(cv);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// панель с подсвеченными надписями: цветная карта + карта свечения
function legendPanel(seed, w, h, words, rows = 3) {
  let s = seed;
  const R = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  const draw = (emissive) => (ctx) => {
    ctx.fillStyle = emissive ? '#000' : '#363c41'; ctx.fillRect(0, 0, w, h);
    if (!emissive) { ctx.strokeStyle = '#22272b'; ctx.lineWidth = 3; ctx.strokeRect(2, 2, w - 4, h - 4); for (const [x, y] of [[8, 8], [w - 8, 8], [8, h - 8], [w - 8, h - 8]]) { ctx.fillStyle = '#5a6066'; ctx.beginPath(); ctx.arc(x, y, 3, 0, 7); ctx.fill(); } }
    const cols = Math.max(3, Math.floor(w / 90));
    ctx.font = '600 15px monospace'; ctx.textAlign = 'center';
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const x = (c + 0.5) * (w / cols), y = (r + 0.5) * (h / rows);
      const word = words[Math.floor(R() * words.length)];
      const kind = R();
      if (emissive) { ctx.fillStyle = 'rgba(255,236,200,0.95)'; ctx.fillText(word, x, y - 16); }
      else {
        ctx.fillStyle = '#d8dcd6'; ctx.fillText(word, x, y - 16);
        if (kind < 0.5) { ctx.fillStyle = '#1c2124'; ctx.fillRect(x - 8, y - 6, 16, 22); ctx.fillStyle = '#b8bec2'; ctx.fillRect(x - 3, y - 9, 6, 11); }
        else { ctx.fillStyle = '#1c2124'; ctx.beginPath(); ctx.arc(x, y + 4, 11, 0, 7); ctx.fill(); ctx.strokeStyle = '#9aa0a4'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, y + 4); ctx.lineTo(x + 7, y - 3); ctx.stroke(); }
      }
      if (emissive && R() < 0.25) { ctx.fillStyle = R() < 0.8 ? 'rgba(92,224,168,1)' : 'rgba(255,179,71,1)'; ctx.fillRect(x + 12, y - 2, 6, 6); }
    }
  };
  s = seed; const map = canvasTex(w, h, draw(false));
  s = seed; const em = canvasTex(w, h, draw(true));
  map.wrapS = map.wrapT = em.wrapS = em.wrapT = THREE.ClampToEdgeWrapping;
  return { map, em };
}

// окраска интерьера: панели, заклёпки, швы, потёртости
function wallTex() {
  return canvasTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#7d8580'; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 160; i++) { ctx.fillStyle = `rgba(${Math.random() < 0.5 ? '0,0,0' : '255,255,255'},${Math.random() * 0.05})`; ctx.fillRect(Math.random() * w, Math.random() * h, 10 + Math.random() * 40, 10 + Math.random() * 40); }
    ctx.strokeStyle = 'rgba(30,34,32,0.5)'; ctx.lineWidth = 2;
    ctx.strokeRect(4, 4, w - 8, h - 8);
    ctx.fillStyle = 'rgba(40,44,42,0.6)';
    for (let x = 12; x < w; x += 22) { ctx.beginPath(); ctx.arc(x, 10, 1.6, 0, 7); ctx.arc(x, h - 10, 1.6, 0, 7); ctx.fill(); }
  });
}
function floorTex() {
  return canvasTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#3a3e40'; ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 16) for (let x = 0; x < w; x += 16) {
      ctx.save(); ctx.translate(x + 8 + ((y / 16) % 2) * 4, y + 8); ctx.rotate(((x + y) / 16) % 2 ? 0.8 : -0.8);
      ctx.fillStyle = 'rgba(120,126,128,0.35)'; ctx.fillRect(-5, -1.5, 10, 3); ctx.restore();
    }
  });
}
function fabricTex() {
  return canvasTex(128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#2f3438'; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 128; i += 4) { ctx.fillStyle = 'rgba(255,255,255,0.03)'; ctx.fillRect(0, i, w, 2); ctx.fillStyle = 'rgba(0,0,0,0.08)'; ctx.fillRect(i, 0, 2, h); }
    ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 2; for (let y = 16; y < h; y += 32) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
  });
}
function rackTex() {
  const draw = (em) => (ctx, w, h) => {
    ctx.fillStyle = em ? '#000' : '#2b3034'; ctx.fillRect(0, 0, w, h);
    for (let r = 0; r < 6; r++) {
      const y = r * (h / 6);
      if (!em) { ctx.fillStyle = '#3c4247'; ctx.fillRect(6, y + 6, w - 12, h / 6 - 12); ctx.fillStyle = '#1a1d20'; for (let i = 0; i < 10; i++) ctx.fillRect(14 + i * 22, y + 14, 14, 4); }
      for (let i = 0; i < 6; i++) { ctx.fillStyle = em ? (Math.random() < 0.8 ? 'rgba(80,255,150,1)' : 'rgba(255,170,60,1)') : '#203024'; ctx.fillRect(w - 70 + i * 10, y + h / 6 - 22, 5, 5); }
    }
  };
  const map = canvasTex(256, 384, draw(false)), em = canvasTex(256, 384, draw(true));
  return { map, em };
}

export class Cockpit {
  constructor(renderer, seat = 'pilot', quality = 'mid') {
    this.renderer = renderer;
    this.quality = quality;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(70, 1, 0.02, 600);
    this.seatRole = normSeat(seat);
    this.eye = SEATS[this.seatRole].eye.clone();
    this.yaw = 0; this.pitch = -0.2; this.yawT = 0; this.pitchT = -0.2;
    this.off = new THREE.Vector3(); this.offV = new THREE.Vector3();
    this.view = 'in';
    this.orb = { yaw: 2.5, pitch: 0.28, dist: 46, yawT: 2.5, pitchT: 0.28 };
    this.screens = [];
    this.buttons = [];
    this.legendMats = [];
    this.tN = Math.random() * 100;
    this.interior = new THREE.Group();
    this.scene.add(this.interior);
    this.build();
    this.exterior = new Airframe3D(this.scene);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envScene = new THREE.Scene();
    this.envMat = new THREE.MeshBasicMaterial({ side: THREE.BackSide, vertexColors: true });
    const eg = new THREE.SphereGeometry(10, 24, 12);
    eg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(eg.attributes.position.count * 3), 3));
    this.envSphere = new THREE.Mesh(eg, this.envMat);
    this.envScene.add(this.envSphere);
    this.envT = 0;
    this.setQuality(quality);
    this.setSeat(this.seatRole);
  }

  setQuality(q) {
    this.quality = q;
    const r = this.renderer;
    r.shadowMap.enabled = q !== 'low';
    r.shadowMap.type = THREE.PCFShadowMap;
    r.shadowMap.autoUpdate = false;
    this.sun.castShadow = q !== 'low';
    const size = q === 'high' ? 2048 : 1024;
    if (this.sun.shadow.mapSize.x !== size) { this.sun.shadow.mapSize.set(size, size); this.sun.shadow.map?.dispose(); this.sun.shadow.map = null; }
  }

  mat(color, rough = 0.8, metal = 0.2, extra = {}) {
    return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra });
  }
  mesh(geo, mat, x, y, z, rx = 0, ry = 0, rz = 0, parent = this.interior, cast = true) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
    m.castShadow = cast; m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  // дисплей на наклонной панели; bus — шина питания (без неё экран гаснет)
  screen(page, x, y, w, h, panel, cw = 384, ch = null, opts = {}) {
    ch = ch || Math.round(cw * h / w);
    const cv = document.createElement('canvas');
    cv.width = cw; cv.height = ch;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
    mesh.position.copy(new THREE.Vector3(x, y, 0.032).applyEuler(panel.rot).add(panel.pos));
    mesh.rotation.copy(panel.rot);
    this.interior.add(mesh);
    this.B.add(new THREE.BoxGeometry(w + 0.028, h + 0.028, 0.016), this.bezelMat, new THREE.Matrix4().compose(new THREE.Vector3(x, y, 0.024).applyEuler(panel.rot).add(panel.pos), new THREE.Quaternion().setFromEuler(panel.rot), new THREE.Vector3(1, 1, 1)));
    const s = { page, cv, ctx: cv.getContext('2d'), tex, mesh, range: opts.range || 120, seat: panel.seat, every: opts.every || 8, bus: opts.bus || 'ESS', on: true };
    mesh.userData.screen = s;
    this.screens.push(s);
    return s;
  }
  legend(seed, w, h, words, rows, pos, rot, pxw = 256, pxh = 256) {
    const lp = legendPanel(seed, pxw, pxh, words, rows);
    const m = new THREE.MeshStandardMaterial({ map: lp.map, emissiveMap: lp.em, emissive: 0xffffff, emissiveIntensity: 0.3, roughness: 0.75, metalness: 0.2 });
    this.legendMats.push(m);
    const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m);
    p.position.copy(pos); p.rotation.copy(rot);
    p.receiveShadow = true;
    this.interior.add(p);
    return p;
  }
  button(geo, color, pos, action, rot = null) {
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.2, emissive: 0x000000 }));
    m.position.copy(pos); if (rot) m.rotation.copy(rot);
    m.userData.button = action;
    m.castShadow = true;
    this.interior.add(m);
    this.buttons.push(m);
    return m;
  }

  build() {
    const B = (this.B = new Builder());
    const wall = wallTex(); wall.repeat.set(1.2, 1.2);
    const shellM = this.mat(0x9aa39c, 0.85, 0.08, { map: wall });
    const shellDark = this.mat(0x5b625f, 0.9, 0.1, { map: wall });
    const floorM = this.mat(0x6a6f72, 0.7, 0.5, { map: floorTex() });
    const consoleM = this.mat(0x30363a, 0.78, 0.25);
    const panelM = this.mat(0x2c3236, 0.72, 0.3);
    const frameM = this.mat(0x3a4044, 0.42, 0.65);
    const glareM = this.mat(0x15181a, 0.97, 0.02);
    const cableM = this.mat(0x2a2620, 0.85, 0.05);
    const cableY = this.mat(0x8a7a40, 0.8, 0.05);
    const metalM = this.mat(0x8a9096, 0.35, 0.8);
    this.bezelMat = this.mat(0x1a1e21, 0.55, 0.4);
    this.frameM = frameM;
    // стекло: тонкое отражение неба и бликов, свет и вид наружу — сквозь вырез
    this.glassM = new THREE.MeshStandardMaterial({ color: 0x9fb8c0, roughness: 0.03, metalness: 0.9, transparent: true, opacity: 0.1, depthWrite: false, side: THREE.DoubleSide });
    const fwin = { frame: frameM, glass: this.glassM, frameW: 0.05, frameD: 0.06 };

    // ================= пост пилота (z −1.38…0.75) =================
    const zf = -1.38, zb = 0.75, GL = -0.16;
    facet(B, floorM, [V(-0.58, -1.05, zf), V(0.58, -1.05, zf), V(0.58, -1.05, zb), V(-0.58, -1.05, zb)], { inside: IN_PILOT, uvScale: 1.5 });
    for (const sx of [-1, 1]) {
      const X = (x) => sx * x;
      facet(B, shellDark, [V(X(0.58), -1.05, zf), V(X(0.68), -0.62, zf), V(X(0.68), -0.62, zb), V(X(0.58), -1.05, zb)], { inside: IN_PILOT });
      facet(B, shellDark, [V(X(0.68), -0.62, zf), V(X(0.68), GL, zf), V(X(0.68), GL, zb), V(X(0.68), -0.62, zb)], { inside: IN_PILOT });
      // наклонный борт с боковым окном
      facet(B, shellM, [V(X(0.68), GL, -1.15), V(X(0.68), GL, zb), V(X(0.5), 0.36, zb), V(X(0.5), 0.36, -0.62)], { inside: IN_PILOT, holes: [{ s0: 0.1, s1: 0.6, t0: 0.12, t1: 0.86, r: 0.06 }], ...fwin });
      facet(B, shellM, [V(X(0.32), 0.42, -0.72), V(X(0.5), 0.36, -0.62), V(X(0.5), 0.36, zb), V(X(0.32), 0.42, zb)], { inside: IN_PILOT });
      // боковые стёкла фонаря
      facet(B, frameM, [V(X(0.32), GL, zf), V(X(0.68), GL, -1.15), V(X(0.5), 0.36, -0.62), V(X(0.32), 0.42, -0.72)], { inside: IN_PILOT, holes: [{ s0: 0.09, s1: 0.9, t0: 0.08, t1: 0.9, r: 0.05 }], ...fwin });
    }
    facet(B, shellM, [V(-0.32, 0.42, -0.72), V(0.32, 0.42, -0.72), V(0.32, 0.42, zb), V(-0.32, 0.42, zb)], { inside: IN_PILOT });
    // лобовое стекло
    facet(B, frameM, [V(-0.32, GL, zf), V(0.32, GL, zf), V(0.32, 0.42, -0.72), V(-0.32, 0.42, -0.72)], { inside: IN_PILOT, holes: [{ s0: 0.05, s1: 0.95, t0: 0.06, t1: 0.94, r: 0.04 }], ...fwin });
    // передняя стенка под козырьком и сам козырёк
    facet(B, glareM, [V(-0.58, -1.05, zf), V(0.58, -1.05, zf), V(0.68, -0.62, zf), V(0.68, GL, zf), V(-0.68, GL, zf), V(-0.68, -0.62, zf)], { inside: IN_PILOT });
    facet(B, glareM, [V(-0.68, GL, zf), V(0.68, GL, zf), V(0.68, GL, -0.76), V(-0.68, GL, -0.76)], { inside: V(0, 0.2, -1) });
    B.box(1.36, 0.02, 0.04, frameM, 0, GL + 0.01, -0.76);

    // ---------- приборная доска пилота ----------
    const fRot = new THREE.Euler(-0.36, 0, 0);
    const fPos = V(0, -0.4, -0.8);
    this.fPanel = { rot: fRot, pos: fPos, seat: 'pilot' };
    B.box(0.96, 0.5, 0.06, panelM, fPos.x, fPos.y, fPos.z, fRot.x);
    B.box(0.96, 0.45, 0.4, consoleM, 0, -0.85, -1.0); // ниша под доской
    // планка автопилота
    const apM = new THREE.MeshBasicMaterial({ toneMapped: false });
    const apCv = document.createElement('canvas'); apCv.width = 480; apCv.height = 72;
    const apTex = new THREE.CanvasTexture(apCv); apTex.colorSpace = THREE.SRGBColorSpace;
    apM.map = apTex;
    const ap = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.063), apM);
    ap.position.set(0.12, GL - 0.03, -0.765);
    ap.rotation.x = -0.12;
    this.interior.add(ap);
    const apS = { page: 'APP', cv: apCv, ctx: apCv.getContext('2d'), tex: apTex, mesh: ap, seat: 'pilot', every: 4, ap: true, bus: 'ESS', on: true };
    ap.userData.screen = apS;
    this.screens.push(apS);
    this.master = [];
    for (const [x, col] of [[-0.36, 0xff3322], [-0.29, 0xffaa22]]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.03, 0.02), new THREE.MeshBasicMaterial({ color: 0x220a06, toneMapped: false }));
      m.position.set(x, GL - 0.025, -0.77);
      m.userData.button = { action: 'master' };
      this.interior.add(m);
      this.master.push(m);
      this.buttons.push(m);
    }
    this.screen('UFD', 0, 0.2, 0.3, 0.06, this.fPanel, 512, 102, { every: 3 });
    this.screen('PFD', -0.215, 0.015, 0.2, 0.2, this.fPanel, 384, null, { every: 2 });
    this.screen('TSD', 0.215, 0.015, 0.2, 0.2, this.fPanel, 384, null, { range: 80, bus: 'L' });
    this.screen('EICAS', 0, -0.165, 0.17, 0.12, this.fPanel, 384, 272, { every: 6 });
    this.screen('DMG', -0.34, -0.17, 0.12, 0.1, this.fPanel, 288, 240, { every: 10, bus: 'R' });
    this.screen('SYS', 0.34, -0.17, 0.12, 0.1, this.fPanel, 288, 240, { every: 10, bus: 'L' });
    // боковые пульты пилота: РУДы, пожарные рукоятки, панели
    for (const sx of [-1, 1]) B.box(0.18, 0.62, 0.95, consoleM, sx * 0.58, -0.74, -0.2);
    this.levers = [];
    for (let i = 0; i < 2; i++) {
      const g = new THREE.Group();
      g.position.set(-0.6 + i * 0.045, -0.42, -0.3);
      this.mesh(new THREE.BoxGeometry(0.016, 0.12, 0.016), frameM, 0, 0.06, 0, 0, 0, 0, g);
      this.mesh(new THREE.BoxGeometry(0.04, 0.035, 0.05), this.mat(0x4b5256, 0.5, 0.4), 0, 0.125, 0, 0, 0, 0, g);
      this.interior.add(g);
      this.levers.push(g);
    }
    this.fireHandles = [];
    for (let i = 0; i < 2; i++) {
      const m = this.button(new THREE.BoxGeometry(0.045, 0.014, 0.02), 0x8a1a12, V(-0.6 + i * 0.05, -0.418, -0.55), { action: 'fire', i }, new THREE.Euler(-0.4, 0, 0));
      this.fireHandles.push(m);
    }
    this.legend(3, 0.15, 0.5, ['ENG 1', 'ENG 2', 'START', 'FUEL', 'XFEED', 'APU', 'GEN', 'BATT', 'IGN'], 5, V(-0.58, -0.425, -0.05), new THREE.Euler(-Math.PI / 2, 0, 0), 256, 512);
    this.legend(9, 0.15, 0.62, ['UHF', 'VHF', 'ICS', 'SAT', 'IFF', 'NAV', 'LDG', 'EXT LT', 'ANTI-ICE'], 5, V(0.58, -0.425, -0.2), new THREE.Euler(-Math.PI / 2, 0, 0), 256, 512);
    // ручка и педали
    this.stick = new THREE.Group();
    this.stick.position.set(0, -0.66, -0.36);
    this.mesh(new THREE.CylinderGeometry(0.014, 0.018, 0.26, 10), frameM, 0, 0.13, 0, 0, 0, 0, this.stick);
    this.mesh(new THREE.BoxGeometry(0.05, 0.1, 0.055), this.mat(0x23272a, 0.7, 0.2), 0, 0.29, 0, 0.2, 0, 0, this.stick);
    this.mesh(new THREE.BoxGeometry(0.012, 0.012, 0.03), this.mat(0xa01010, 0.5, 0.2), 0, 0.345, -0.015, 0, 0, 0, this.stick);
    this.mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.04, 14), glareM, 0, 0.0, 0, 0, 0, 0, this.stick);
    this.interior.add(this.stick);
    for (const sx of [-1, 1]) B.box(0.1, 0.16, 0.04, metalM, sx * 0.15, -0.95, -1.05, -0.6);
    // потолочный пульт пилота
    this.legend(21, 0.5, 0.7, ['CB', 'LT', 'O2', 'PRESS', 'TEMP', 'WIPER', 'DEFOG', 'BUS'], 4, V(0, 0.41, 0.05), new THREE.Euler(Math.PI / 2, 0, 0), 256, 384);

    // ================= задний отсек (z 0.75…3.3) =================
    const zr0 = zb, zr1 = 3.3;
    const PR = [V(-1.0, -1.35, 0), V(1.0, -1.35, 0), V(1.42, -0.6, 0), V(1.02, 0.4, 0), V(0.45, 0.52, 0), V(-0.45, 0.52, 0), V(-1.02, 0.4, 0), V(-1.42, -0.6, 0)];
    const PP = [V(-0.58, -1.05, 0), V(0.58, -1.05, 0), V(0.68, -0.62, 0), V(0.68, GL, 0), V(0.5, 0.36, 0), V(0.32, 0.42, 0), V(-0.32, 0.42, 0), V(-0.5, 0.36, 0), V(-0.68, GL, 0), V(-0.68, -0.62, 0)];
    const atZ = (arr, z) => arr.map((p) => V(p.x, p.y, z));
    facet(B, floorM, [V(-1.0, -1.35, zr0), V(1.0, -1.35, zr0), V(1.0, -1.35, zr1), V(-1.0, -1.35, zr1)], { inside: IN_REAR, uvScale: 1.5 });
    this.rearWindows = [];
    for (const sx of [-1, 1]) {
      const X = (x) => sx * x;
      facet(B, shellDark, [V(X(1.0), -1.35, zr0), V(X(1.0), -1.35, zr1), V(X(1.42), -0.6, zr1), V(X(1.42), -0.6, zr0)], { inside: IN_REAR });
      const f = facet(B, shellM, [V(X(1.42), -0.6, zr0), V(X(1.42), -0.6, zr1), V(X(1.02), 0.4, zr1), V(X(1.02), 0.4, zr0)], {
        inside: IN_REAR, ...fwin,
        holes: [{ s0: 0.115, s1: 0.6, t0: 0.13, t1: 0.84, r: 0.08 }, { s0: 0.7, s1: 0.9, t0: 0.25, t1: 0.75, r: 0.06 }],
      });
      this.rearWindows.push(...f.holes);
      facet(B, shellM, [V(X(1.02), 0.4, zr0), V(X(1.02), 0.4, zr1), V(X(0.45), 0.52, zr1), V(X(0.45), 0.52, zr0)], { inside: IN_REAR });
    }
    facet(B, shellM, [V(-0.45, 0.52, zr0), V(0.45, 0.52, zr0), V(0.45, 0.52, zr1), V(-0.45, 0.52, zr1)], { inside: IN_REAR });
    // передняя переборка с проёмом к посту пилота (и ступенька)
    facet(B, shellDark, atZ(PR, zr0), { inside: IN_REAR, holes: [{ poly: atZ(PP, zr0) }] });
    // окантовка проёма
    for (let i = 0; i < PP.length; i++) {
      const a = PP[i], b = PP[(i + 1) % PP.length];
      const len = a.distanceTo(b);
      const m = new THREE.Matrix4().compose(V((a.x + b.x) / 2, (a.y + b.y) / 2, zr0 + 0.02), new THREE.Quaternion().setFromUnitVectors(V(1, 0, 0), b.clone().sub(a).normalize()), V(1, 1, 1));
      if (i !== 0) B.add(new THREE.BoxGeometry(len + 0.03, 0.035, 0.05), frameM, m);
    }
    // задняя переборка: люк в отсек оборудования, стойки, баллоны
    facet(B, shellDark, atZ(PR, zr1), { inside: IN_REAR });
    B.box(0.62, 1.32, 0.04, shellM, 0, -0.66, zr1 - 0.025);
    B.box(0.66, 0.04, 0.06, frameM, 0, 0.01, zr1 - 0.04); B.box(0.04, 1.36, 0.06, frameM, -0.33, -0.67, zr1 - 0.04); B.box(0.04, 1.36, 0.06, frameM, 0.33, -0.67, zr1 - 0.04);
    B.box(0.12, 0.03, 0.04, metalM, 0.22, -0.65, zr1 - 0.07);
    const rk = rackTex();
    const rackM = new THREE.MeshStandardMaterial({ map: rk.map, emissiveMap: rk.em, emissive: 0xffffff, emissiveIntensity: 0.5, roughness: 0.6, metalness: 0.4 });
    this.legendMats.push(rackM);
    for (const sx of [-1, 1]) {
      this.mesh(new THREE.BoxGeometry(0.48, 0.9, 0.3), rackM, sx * 0.66, -0.9, zr1 - 0.17);
      B.cyl(0.07, 0.07, 0.5, this.mat(0x3b6b3a, 0.5, 0.3), sx * 1.05, -1.05, zr1 - 0.2);
    }
    B.cyl(0.055, 0.055, 0.34, this.mat(0xb01a10, 0.45, 0.3), 0.45, 0.08, zr1 - 0.12);
    // ---------- посты разведчика (слева) и оператора (справа) ----------
    this.rPanels = {};
    for (const [key, sx] of [['recon', -1], ['combat', 1]]) {
      const X = (x) => sx * x;
      const rot = new THREE.Euler(-0.42, sx * -0.06, 0);
      const pos = V(X(0.62), -0.56, 0.95);
      const panel = { rot, pos, seat: key };
      this.rPanels[key] = panel;
      B.box(0.96, 0.54, 0.06, panelM, pos.x, pos.y, pos.z, rot.x, rot.y);
      B.box(1.0, 0.56, 0.16, consoleM, X(0.62), -1.07, 0.8);
      // стол с клавиатурой
      B.box(0.9, 0.04, 0.34, consoleM, X(0.62), -0.795, 1.22);
      B.box(0.9, 0.02, 0.03, frameM, X(0.62), -0.775, 1.39);
      this.legend(5 + sx, 0.26, 0.15, ['Q', 'W', 'E', 'R', 'T', 'Y', 'ENT', 'CLR', 'TX', 'ESM', 'SAR', 'MAP'], 4, V(X(0.66), -0.772, 1.22), new THREE.Euler(-Math.PI / 2 + 0.12, 0, 0), 384, 256);
      // боковой пульт под окном
      B.box(0.32, 0.36, 1.3, consoleM, X(1.12), -0.98, 1.85);
      this.legend(11 + sx, 0.26, 1.2, key === 'recon' ? ['SAR', 'EO', 'LOROP', 'FLIR', 'IRS', 'ESM', 'ELINT', 'COMINT', 'BAY'] : ['RWR', 'MAWS', 'ECM', 'CMDS', 'TOWED', 'AAM', 'ARM', 'IFF', 'JAM'], 6, V(X(1.1), -0.795, 1.85), new THREE.Euler(-Math.PI / 2, 0, sx * -0.35), 256, 768);
      if (key === 'recon') {
        this.screen('MSN', 0, 0.225, 0.5, 0.06, panel, 512, 62, { every: 6, bus: 'L' });
        this.screen('TSD', 0, 0.02, 0.36, 0.3, panel, 448, 374, { range: 160, every: 6, bus: 'R' });
        this.screen('ESM', -0.33, 0.02, 0.22, 0.22, panel, 384, null, { every: 6, bus: 'L' });
        this.screen('SENS', 0.33, 0.02, 0.22, 0.22, panel, 384, null, { every: 10, bus: 'R' });
      } else {
        this.screen('CREW', 0, 0.225, 0.5, 0.06, panel, 512, 62, { every: 12, bus: 'R' });
        this.screen('RWR', 0, 0.02, 0.32, 0.3, panel, 420, 394, { every: 3, bus: 'ESS' });
        this.screen('DEF', -0.33, 0.02, 0.22, 0.22, panel, 384, null, { every: 6, bus: 'L' });
        this.screen('TSD', 0.33, 0.02, 0.22, 0.22, panel, 384, null, { range: 60, every: 8, bus: 'R' });
      }
    }
    // пульт сенсоров разведчика и шар-манипулятор оператора
    this.sensorStick = new THREE.Group();
    this.sensorStick.position.set(-0.92, -0.765, 1.24);
    this.mesh(new THREE.BoxGeometry(0.06, 0.03, 0.09), consoleM, 0, 0, 0, 0, 0, 0, this.sensorStick);
    this.mesh(new THREE.CylinderGeometry(0.012, 0.016, 0.1, 8), this.mat(0x23272a, 0.7, 0.2), 0, 0.06, 0, 0, 0, 0, this.sensorStick);
    this.mesh(new THREE.BoxGeometry(0.035, 0.05, 0.04), this.mat(0x23272a, 0.7, 0.2), 0, 0.12, 0, 0, 0, 0, this.sensorStick);
    this.interior.add(this.sensorStick);
    this.mesh(new THREE.SphereGeometry(0.025, 14, 10), this.mat(0x111111, 0.2, 0.3), 0.32, -0.765, 1.24);
    // органы рабочих мест: излучение и передача (разведчик), ловушки, РЭП, буксируемая ЛЦ (оператор)
    this.emconKnob = this.button(new THREE.CylinderGeometry(0.025, 0.025, 0.02, 16), 0x2a2f33, V(-0.3, -0.765, 1.3), { action: 'emcon' });
    this.txBtn = this.button(new THREE.BoxGeometry(0.05, 0.016, 0.035), 0x3a3020, V(-0.22, -0.765, 1.3), { action: 'tx' });
    this.cmBtn = this.button(new THREE.CylinderGeometry(0.022, 0.022, 0.025, 16), 0x7a1a12, V(0.92, -0.76, 1.26), { action: 'cm' });
    this.ecmBtn = this.button(new THREE.BoxGeometry(0.05, 0.016, 0.035), 0x2a2f33, V(0.84, -0.765, 1.3), { action: 'ecm' });
    this.towBtn = this.button(new THREE.BoxGeometry(0.02, 0.04, 0.02), 0x4a5054, V(0.98, -0.745, 1.34), { action: 'towed' });
    // центральная тумба между креслами
    B.box(0.32, 0.6, 1.1, consoleM, 0, -1.05, 1.75);
    this.legend(31, 0.28, 1.0, ['UHF', 'SAT', 'ICS', 'VOL', 'SQL', 'CRYPT', 'IFF', 'DATA'], 5, V(0, -0.748, 1.75), new THREE.Euler(-Math.PI / 2, 0, 0), 256, 768);
    // ---------- потолок: плафоны, вентиляция, кабели, поручни ----------
    this.domes = [];
    for (const [x, z] of [[0, -0.25], [-0.62, 1.7], [0.62, 1.7], [0, 2.8]]) {
      const y = x === 0 && z < 0.7 ? 0.415 : 0.505;
      B.cyl(0.07, 0.08, 0.025, frameM, x, y, z);
      const d = new THREE.Mesh(new THREE.CircleGeometry(0.055, 18), new THREE.MeshBasicMaterial({ color: 0x302618, toneMapped: false }));
      d.position.set(x, y - 0.014, z); d.rotation.x = Math.PI / 2;
      this.interior.add(d); this.domes.push(d);
      for (const dx of [-0.16, 0.16]) { B.cyl(0.022, 0.028, 0.03, metalM, x + dx, y - 0.01, z + 0.12); B.cyl(0.01, 0.01, 0.012, glareM, x + dx, y - 0.03, z + 0.12); }
    }
    for (const sx of [-1, 1]) {
      B.tube([V(sx * 0.98, 0.38, zr0 + 0.05), V(sx * 0.99, 0.37, 1.6), V(sx * 0.98, 0.38, 2.6), V(sx * 0.96, 0.36, zr1 - 0.05)], 0.022, cableM);
      B.tube([V(sx * 0.95, 0.395, zr0 + 0.05), V(sx * 0.96, 0.39, 2.0), V(sx * 0.95, 0.4, zr1 - 0.05)], 0.012, cableY);
      B.tube([V(sx * 1.38, -0.66, zr0 + 0.05), V(sx * 1.39, -0.67, 2.0), V(sx * 1.38, -0.66, zr1 - 0.05)], 0.018, cableM);
      B.tube([V(sx * 0.46, 0.33, -0.6), V(sx * 0.47, 0.32, 0.0), V(sx * 0.46, 0.34, zb - 0.05)], 0.014, cableM);
      // поручень у окна
      B.tube([V(sx * 1.0, 0.33, 1.2), V(sx * 0.98, 0.3, 1.5), V(sx * 0.98, 0.3, 2.0), V(sx * 1.0, 0.33, 2.3)], 0.012, metalM, 12);
      // короба воздуховодов вдоль потолка
      B.box(0.12, 0.06, zr1 - zr0, shellDark, sx * 0.7, 0.47, (zr0 + zr1) / 2);
    }
    // ---------- материалы людей ----------
    const fab = fabricTex();
    const mats = {
      suit: this.mat(0x4a5440, 0.95, 0), dark: this.mat(0x1a1d1f, 0.9, 0.1), helmet: this.mat(0x5b6164, 0.42, 0.3),
      visor: new THREE.MeshStandardMaterial({ color: 0x0c0e10, roughness: 0.08, metalness: 0.95, emissive: new THREE.Color(0x0b2a22), emissiveIntensity: 0.4 }),
      glove: this.mat(0x2a2522, 0.9, 0.05), seat: this.mat(0x2b3034, 0.7, 0.35), cushion: this.mat(0x3a4048, 0.95, 0.02, { map: fab }), rail: this.mat(0x4a5054, 0.5, 0.6),
      yellow: this.mat(0xc8a020, 0.6, 0.2), strap: this.mat(0x5a5a3c, 0.9, 0.05), vest: this.mat(0x2f3529, 0.9, 0.05),
    };
    const col = { pilot: 0x2a7fc0, recon: 0x3aa050, combat: 0xd08020 };
    this.crew = {};
    for (const k of Object.keys(SEATS)) {
      this.crew[k] = new CrewMember({ hip: SEATS[k].hip, mats, color: col[k], female: k === 'recon', seatBase: SEATS[k].base, floor: SEATS[k].floor });
      this.interior.add(this.crew[k].g);
    }
    B.flush(this.interior, { cast: true, receive: true });

    // ================= свет =================
    this.amb = new THREE.AmbientLight(0xffffff, 0.2);
    this.hemi = new THREE.HemisphereLight(0x9fc0e8, 0x2a2420, 0.5);
    this.sun = new THREE.DirectionalLight(0xffe0b0, 0);
    this.sun.shadow.camera.left = -2.8; this.sun.shadow.camera.right = 2.8; this.sun.shadow.camera.top = 2.8; this.sun.shadow.camera.bottom = -2.8;
    this.sun.shadow.camera.near = 0.5; this.sun.shadow.camera.far = 14;
    this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.02;
    this.sun.target.position.set(0, -0.4, 1.0);
    this.moon = new THREE.DirectionalLight(0x8090c0, 0);
    this.scene.add(this.amb, this.hemi, this.sun, this.sun.target, this.moon, this.moon.target);
    this.flood = [];
    for (const p of [[0, 0.3, -0.35], [-0.62, 0.4, 1.45], [0.62, 0.4, 1.45]]) {
      const l = new THREE.PointLight(0xffc890, 0.4, 2.2, 1.6);
      l.position.set(...p);
      this.interior.add(l);
      this.flood.push(l);
    }
    this.panelGlow = new THREE.PointLight(0xa8d8e0, 0.15, 1.6, 2);
    this.panelGlow.position.set(0, -0.25, 0.3);
    this.interior.add(this.panelGlow);
    this.alarm = new THREE.PointLight(0xff2a1a, 0, 3, 2);
    this.alarm.position.set(0, 0.2, 0.7);
    this.interior.add(this.alarm);
    this.raycaster = new THREE.Raycaster();
    this.frameN = 0;
  }

  setSeat(seat) {
    this.seatRole = normSeat(seat);
    this.eye.copy(SEATS[this.seatRole].eye);
    for (const [k, c] of Object.entries(this.crew)) c.setSelf(k === this.seatRole);
    this.recenter();
  }

  setView(v) { this.view = v; this.interior.visible = true; }
  look(dx, dy) {
    if (this.view === 'out') { this.orb.yawT -= dx * 0.006; this.orb.pitchT = clamp(this.orb.pitchT + dy * 0.004, -0.9, 1.2); return; }
    this.yawT = clamp(this.yawT - dx * 0.005, -2.9, 2.9);
    this.pitchT = clamp(this.pitchT - dy * 0.005, -1.15, 1.0);
  }
  zoom(k) { this.orb.dist = clamp(this.orb.dist * k, 30, 140); }
  recenter() {
    if (this.view === 'out') { this.orb.yawT = 2.5; this.orb.pitchT = 0.28; return; }
    this.yawT = 0; this.pitchT = this.seatRole === 'pilot' ? -0.2 : -0.32;
  }
  lookAt(yaw, pitch) { this.yawT = yaw; this.pitchT = pitch; }

  pick(nx, ny) {
    if (this.view === 'out') return null;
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

  // Куда смотрит член экипажа: на свой пульт, в окно, на угрозу, на собеседника
  lookOf(G, m, side) {
    const a = m.activity;
    const t = performance.now() / 1000;
    let yaw = 0, pitch = 0.3;
    const talkTo = a.to && G.t - (a.talkT ?? -99) < 5 ? a.to : null;
    if (talkTo && this.crew[talkTo.key]) {
      const me = SEATS[m.key].eye, them = SEATS[talkTo.key].eye;
      yaw = Math.atan2(-(them.x - me.x), -(them.z - me.z));
      pitch = -Math.atan2(them.y - me.y, Math.hypot(them.x - me.x, them.z - me.z)) * 0.6;
      if (Math.abs(yaw) > 1.9) yaw = Math.sign(yaw) * 1.9; // через плечо — сколько позволяет шея и корпус
    } else if (a.look === 'out') { yaw = Math.sin(t * 0.15) * 0.25; pitch = -0.05; }
    else if (a.look === 'out-left') { yaw = 1.1; pitch = 0.05; }
    else if (a.look === 'out-right') { yaw = -1.1; pitch = 0.05; }
    else if (a.look === 'out-back') { yaw = side * -1.6; pitch = 0.1; }
    else if (a.look && a.look.startsWith('threat:')) {
      const brg = +a.look.slice(7);
      const rel = ((brg - G.ac.hdg + 540) % 360) - 180;
      yaw = clamp(-rel * DEG, -1.8, 1.8); pitch = -0.05;
    } else { yaw = Math.sin(t * 0.2 + side) * 0.12; pitch = 0.42; }
    return { yaw, pitch };
  }

  update(G, dt, env) {
    const ac = G.ac;
    const k = 1 - Math.pow(0.0015, dt);
    this.yaw = lerp(this.yaw, this.yawT, k);
    this.pitch = lerp(this.pitch, this.pitchT, k);
    this.tN += dt;
    const t = this.tN;
    const n = (f, s) => (vnoise(t * f, s) - 0.5) * 2;
    const turb = ac.turb;
    if (this.view === 'out') {
      const o = this.orb;
      o.yaw = lerp(o.yaw, o.yawT, k); o.pitch = lerp(o.pitch, o.pitchT, k);
      const tgt = V(0, -0.8, 9.5);
      this.camera.position.set(tgt.x + Math.sin(o.yaw) * Math.cos(o.pitch) * o.dist, tgt.y + Math.sin(o.pitch) * o.dist, tgt.z + Math.cos(o.yaw) * Math.cos(o.pitch) * o.dist);
      this.camera.lookAt(tgt);
    } else {
      // физичная камера: перегрузка, инерция, турбулентность, вибрация
      const engVib = Math.max(0, Math.max(...G.sys.eng.map((e) => (e.run ? e.vib : 0))) - 0.5);
      const kick = G.airframe.kick;
      const target = V(
        -ac.p * 0.0012 + n(1.1, 3) * turb * 0.01 + ac.betaRate * 0.004,
        -(ac.gloadF - 1) * 0.022 + n(0.9, 5) * turb * 0.012,
        n(0.7, 9) * turb * 0.004,
      );
      // оглядывание назад: голова уходит вбок, чтобы заглянуть за кресло
      const over = clamp((Math.abs(this.yaw) - 1.4) / 1.2, 0, 1);
      target.x += Math.sign(this.yaw) * over * 0.17;
      target.y += over * 0.05;
      target.z -= over * 0.06;
      const kSp = 30, dSp = 2 * Math.sqrt(kSp);
      this.offV.addScaledVector(target.clone().sub(this.off), kSp * dt).addScaledVector(this.offV, -dSp * dt);
      this.off.addScaledVector(this.offV, dt);
      const vib = V(Math.sin(t * 61) * engVib * 0.0012, Math.sin(t * 73) * engVib * 0.0012 + (ac.throttle > 1.02 ? Math.sin(t * 41) * 0.0007 : 0), 0);
      const kk = V(n(13, 11) * kick * 0.02, n(15, 12) * kick * 0.02, 0);
      this.camera.position.copy(this.eye).add(this.off).add(vib).add(kk);
      this.camera.quaternion.copy(this.headQuat());
      this.camera.rotateZ(n(0.6, 21) * turb * 0.004 - ac.p * 0.0004);
    }
    // ---------- свет: солнце через окна ----------
    const day = env.day, night = 1 - day;
    this.amb.intensity = 0.12 + day * 0.16;
    this.hemi.intensity = 0.22 + day * 0.55 + env.flash * 3;
    this.hemi.color.copy(env.skyColor);
    this.sun.intensity = env.sunInt * 2.6;
    this.sun.color.copy(env.sunColor);
    this.sun.position.copy(this.sun.target.position).addScaledVector(env.sunLocal, 6);
    this.moon.intensity = night * 0.35 * (env.moonUp ? 1 : 0.3);
    this.moon.position.set(0.3, 1, -0.4);
    const flood = G.settings?.flood ?? 0.5;
    const elec = G.sys.elec;
    const lightsPower = elec.bus.ESS.powered ? (elec.mode === 'EMERG' ? 0.35 : 1) : 0;
    for (const l of this.flood) l.intensity = (0.1 + night * 0.85) * flood * 1.7 * lightsPower;
    for (const d of this.domes) d.material.color.setRGB(0.19 + flood * 0.8 * night * lightsPower, 0.15 + flood * 0.62 * night * lightsPower, 0.09 + flood * 0.38 * night * lightsPower);
    for (const m of this.legendMats) m.emissiveIntensity = (0.1 + night * 0.7) * lightsPower;
    this.panelGlow.intensity = (0.05 + night * 0.16) * lightsPower;
    this.glassM.opacity = 0.05 + night * 0.08;
    this.envT -= dt;
    if (this.envT <= 0 || !this.scene.environment) { this.envT = 20; this.updateEnv(env); }
    // ---------- тревога ----------
    const caut = G.sys.cautions();
    const warn = caut.some((c) => c.lvl === 'W') || G.combat.threatToUs().length || G.sensors.rwr.some((r) => r.lock);
    const amber = caut.some((c) => c.lvl === 'C');
    const blink = Math.floor(performance.now() / 400) % 2 === 0;
    this.master[0].material.color.setHex(warn && blink && !G.ackWarn ? 0xff3322 : 0x220a06);
    this.master[1].material.color.setHex(amber && !G.ackCaut ? 0xffaa22 : 0x1a1005);
    this.alarm.intensity = warn && blink && !G.ackWarn ? 0.5 : 0;
    G.sys.eng.forEach((e, i) => this.fireHandles[i].material.emissive.setHex(e.fire ? (blink ? 0xff2010 : 0x601008) : 0x000000));
    this.emconKnob.rotation.y = G.sys.emcon * 0.9;
    this.emconKnob.material.emissive.setHex([0x103020, 0x302808, 0x081830][G.sys.emcon]);
    this.txBtn.material.emissive.setHex(G.intel.pendingTx ? (blink ? 0xffa020 : 0x402008) : G.intel.unreported().length ? 0x201808 : 0);
    const D = G.sys.defense;
    this.ecmBtn.material.emissive.setHex(D.ecmOn ? 0x503010 : 0);
    this.cmBtn.material.emissive.setHex(G.combat.threatToUs().length && blink ? 0x601008 : 0x100000);
    this.towBtn.rotation.x = D.towed.state === 'deployed' || D.towed.state === 'deploying' ? 0.6 : -0.3;
    // ---------- органы управления ----------
    const th = clamp(ac.throttle, 0.3, 1.3);
    this.levers.forEach((l, i) => { l.rotation.x = -0.55 + th * 0.55 + (G.sys.eng[i].limit < 1 ? -0.1 : 0); });
    this.stick.rotation.z = -ac.stick.x * 0.22;
    this.stick.rotation.x = ac.stick.y * 0.18;
    const sensBusy = G.sensors.tasks.length ? 1 : 0.2;
    this.sensorStick.rotation.z = Math.sin(t * 0.7) * 0.06 * sensBusy;
    this.sensorStick.rotation.x = Math.sin(t * 0.53) * 0.05 * sensBusy;
    // ---------- экипаж ----------
    const crew = G.crew;
    const stickTip = V(0, -0.66, -0.36).add(V(-ac.stick.x * 0.06, 0.29, ac.stick.y * 0.05));
    const thrTip = V(-0.58, -0.28 + Math.sin(-0.55 + th * 0.55) * 0.12, -0.3 - Math.sin(-0.55 + th * 0.55) * 0.1);
    this.crew.pilot.setHands(thrTip, stickTip);
    const R = crew.recon, Cb = crew.combat;
    const typing = (m) => (m.activity.hands === 'keyboard' ? Math.sin(t * 9 + (m.key === 'recon' ? 0 : 2)) * 0.015 : 0);
    // разведчик: левая — на пульте сенсоров, правая — на клавиатуре; оператор: левая — шар, правая — у ловушек
    this.crew.recon.setHands(V(-0.92, -0.645, 1.24), V(-0.58 + typing(R), -0.745 + Math.abs(typing(R)), 1.22));
    const cmReach = G.combat.threatToUs().length ? V(0.92, -0.72, 1.26) : V(0.7 + typing(Cb), -0.745 + Math.abs(typing(Cb)), 1.22);
    this.crew.combat.setHands(V(0.34, -0.745, 1.25), cmReach);
    for (const m of crew.members) {
      const c = this.crew[m.key];
      const talking = !m.isPlayer && G.t - (m.activity.talkT ?? -99) < 3;
      c.update(dt, m.isPlayer ? { yaw: 0, pitch: 0 } : this.lookOf(G, m, m.key === 'combat' ? 1 : -1), talking);
    }
    // ---------- снаружи ----------
    this.exterior.update(G, dt, env);
    // ---------- дисплеи: питание, помехи, очередь обновления ----------
    this.frameN++;
    const brightness = G.settings?.mfd ?? 1;
    const av = G.airframe.c.avionics?.integrity ?? 1;
    const bayHot = clamp(((G.sys.cooling.bay.avionics ?? 0.4) - 0.85) * 4, 0, 1);
    if (elec.mode !== this._elecMode) { this._elecMode = elec.mode; this._flickT = 1.6; }
    this._flickT = Math.max(0, (this._flickT || 0) - dt);
    const emi = D.ecmOn ? 0.12 : 0;
    for (let i = 0; i < this.screens.length; i++) {
      const s = this.screens[i];
      const powered = (elec.bus[s.bus]?.powered ?? true) && !(elec.mode === 'EMERG' && s.bus !== 'ESS');
      if (!powered) {
        if (s.on) { s.ctx.fillStyle = '#000'; s.ctx.fillRect(0, 0, s.cv.width, s.cv.height); s.tex.needsUpdate = true; s.on = false; }
        continue;
      }
      s.on = true;
      const near = s.seat === this.seatRole || this.view === 'out';
      const every = near ? s.every : s.every * 3;
      if ((this.frameN + i) % every !== 0 && !this._flickT) continue;
      if (this.view === 'out' && i % 2) continue;
      try { PAGES[s.page](s.ctx, G, s.cv.width, s.cv.height, s.range); } catch (e) { /* страница не готова */ }
      const noise = clamp((1 - av) * 1.3 - 0.15, 0, 1) + bayHot * 0.6 + emi * (s.page === 'ESM' ? 2.5 : 0.4) + (this._flickT > 0 ? 0.8 : 0);
      screenNoise(s.ctx, s.cv.width, s.cv.height, clamp(noise, 0, 1));
      s.tex.needsUpdate = true;
      s.mesh.material.color.setScalar(clamp(brightness * (0.85 + day * 0.35) * (1 - bayHot * 0.3), 0.3, 1.5));
    }
  }

  render() {
    // тени — через кадр на «среднем» качестве (флаг ставим прямо перед своим рендером)
    if (this.renderer.shadowMap.enabled) this.renderer.shadowMap.needsUpdate = this.quality === 'high' || this.frameN % 2 === 0 || this.frameN < 3;
    this.renderer.render(this.scene, this.camera);
  }
}

export { C };
