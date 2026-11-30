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

// Трое друг за другом, каждое следующее кресло выше — видно вперёд через голову соседа
export const SEATS = {
  pilot: { eye: V(0, 0, 0), hip: V(0, -0.78, 0.06), base: 0.25, floor: -1.05 },
  recon: { eye: V(0, 0.22, 1.3), hip: V(0, -0.56, 1.36), base: 0.25, floor: -0.83 },
  combat: { eye: V(0, 0.44, 2.6), hip: V(0, -0.34, 2.66), base: 0.25, floor: -0.61 },
};
const normSeat = (s) => (s === 'operator' ? 'recon' : SEATS[s] ? s : 'pilot');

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
    this.exterior = new Airframe3D(this.scene, { hi: quality === 'high' });
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envScene = new THREE.Scene();
    this.envMat = new THREE.MeshBasicMaterial({ side: THREE.BackSide, vertexColors: true });
    const eg = new THREE.SphereGeometry(10, 24, 12);
    eg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(eg.attributes.position.count * 3), 3));
    this.envSphere = new THREE.Mesh(eg, this.envMat);
    this.envScene.add(this.envSphere);
    this.envT = 0;
    // Отражения окружения (PMREM) рисуются в текстуры с плавающей точкой. На части
    // телефонов это не поддерживается — тогда результат мусорный и картинку засвечивает.
    // Включаем только там, где рендер в float точно работает.
    const ext = renderer.extensions;
    this._envSupported = !!(ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float'));
    this.envOk = this._envSupported;
    this.setQuality(quality);
    this.setSeat(this.seatRole);
  }

  // Режим совместимости: без теней и отражений окружения, простые матовые материалы.
  // Для телефонов, где сложное освещение рисуется неправильно (картинка заливается белым).
  setCompat(on) {
    on = !!on;
    if (this.compat === on) return;
    this.compat = on;
    this.scene.traverse((o) => {
      if (!o.isMesh) return;
      if (on && o.material?.isMeshStandardMaterial) {
        const m = o.material;
        o.userData.stdMat = m;
        o.material = new THREE.MeshLambertMaterial({ color: m.color, map: m.map, emissive: m.emissive, emissiveMap: m.emissiveMap, emissiveIntensity: m.emissiveIntensity, transparent: m.transparent, opacity: m.opacity, side: m.side, depthWrite: m.depthWrite });
        o.material.userData.src = m;
      } else if (!on && o.userData.stdMat) { o.material = o.userData.stdMat; delete o.userData.stdMat; }
    });
    this.setQuality(this.quality);
  }

  setQuality(q) {
    this.quality = q;
    if (q === 'low' && this.scene.environment) { this.scene.environment = null; }
    // тени и отражения окружения — самое тяжёлое для видеочипа телефона: только на «Высоко»
    this.envOk = q === 'high' && this._envSupported !== false && !this.compat;
    if (!this.envOk && this.scene.environment) this.scene.environment = null;
    const r = this.renderer;
    const shadows = q === 'high' && !this.compat;
    r.shadowMap.enabled = shadows;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.shadowMap.autoUpdate = false;
    this.sun.castShadow = shadows;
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
    // экран — на 4 мм перед лицевой гранью рамки (раньше лежал точно в её плоскости, и на
    // телефоне рамка и изображение мигали, перекрывая друг друга)
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 }));
    mesh.position.copy(new THREE.Vector3(x, y, 0.036).applyEuler(panel.rot).add(panel.pos));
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
    const m = new THREE.MeshStandardMaterial({ map: lp.map, emissiveMap: lp.em, emissive: 0xffffff, emissiveIntensity: 0.3, roughness: 0.75, metalness: 0.2, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 });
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
    // кабина тёмная: серо-зелёная окраска, чёрные пульты — свет из окон даёт контраст
    const shellM = this.mat(0x8a928d, 0.88, 0.05, { map: wall });
    const shellDark = this.mat(0x5a605d, 0.92, 0.05, { map: wall });
    const floorM = this.mat(0x5a5f62, 0.75, 0.4, { map: floorTex() });
    const consoleM = this.mat(0x23282b, 0.8, 0.2);
    const panelM = this.mat(0x1f2427, 0.75, 0.25);
    const frameM = this.mat(0x2b3033, 0.5, 0.55);
    const glareM = this.mat(0x111315, 0.97, 0.02);
    const cableM = this.mat(0x221f1b, 0.85, 0.05);
    const cableY = this.mat(0x6a5c30, 0.8, 0.05);
    const metalM = this.mat(0x70767c, 0.4, 0.75);
    this.bezelMat = this.mat(0x151719, 0.6, 0.35);
    this.frameM = frameM;
    this.glassM = new THREE.MeshStandardMaterial({ color: 0x9fb8c0, roughness: 0.05, metalness: 0.8, transparent: true, opacity: 0.14, depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 0.5 });
    const fwin = { frame: frameM, glass: this.glassM, frameW: 0.05, frameD: 0.06 };

    // ================= кабина: три кресла друг за другом, каждое следующее выше =================
    const GL = -0.16, W0 = 0.55, W1 = 0.66, WC = 0.46;
    const SEG = [
      { key: 'pilot', z0: -1.38, z1: 0.62, f: -1.05, s: GL, c: 0.46 },
      { key: 'recon', z0: 0.62, z1: 1.92, f: -0.83, s: 0.02, c: 0.7 },
      { key: 'combat', z0: 1.92, z1: 3.6, f: -0.61, s: 0.24, c: 0.92 },
    ];
    this.SEG = SEG;
    const inside = (g) => V(0, (g.f + g.c) / 2, (g.z0 + g.z1) / 2);
    for (const g of SEG) {
      const IN = inside(g), front = g.key === 'pilot';
      facet(B, floorM, [V(-W0, g.f, g.z0), V(W0, g.f, g.z0), V(W0, g.f, g.z1), V(-W0, g.f, g.z1)], { inside: IN, uvScale: 1.5 });
      for (const sx of [-1, 1]) {
        const X = (x) => sx * x;
        facet(B, shellDark, [V(X(W0), g.f, g.z0), V(X(W1), g.f + 0.4, g.z0), V(X(W1), g.f + 0.4, g.z1), V(X(W0), g.f, g.z1)], { inside: IN });
        facet(B, shellDark, [V(X(W1), g.f + 0.4, g.z0), V(X(W1), g.s, g.z0), V(X(W1), g.s, g.z1), V(X(W1), g.f + 0.4, g.z1)], { inside: IN });
        // наклонный борт с окном: у каждого — свои окна с обеих сторон
        const zb0 = front ? -1.15 : g.z0, zt0 = front ? -0.62 : g.z0;
        // у пилота — широкое остекление; у разведчика и оператора — окно поменьше напротив
        // головы (раньше оно занимало почти весь борт и выглядело дырой в стене)
        const ez = SEATS[g.key].eye.z, es = (ez - g.z0) / (g.z1 - g.z0);
        const hole = front ? { s0: 0.12, s1: 0.78, t0: 0.08, t1: 0.86, r: 0.06 }
          : { s0: clamp(es - 0.2, 0.08, 0.6), s1: clamp(es + 0.21, 0.4, 0.9), t0: 0.14, t1: 0.68, r: 0.09 };
        facet(B, shellM, [V(X(W1), g.s, zb0), V(X(W1), g.s, g.z1), V(X(WC), g.c, g.z1), V(X(WC), g.c, zt0)], { inside: IN, holes: [hole], ...fwin });
      }
      if (front) {
        facet(B, shellM, [V(-0.32, g.c, -0.72), V(0.32, g.c, -0.72), V(0.32, g.c, g.z1), V(-0.32, g.c, g.z1)], { inside: IN });
        for (const sx of [-1, 1]) {
          const X = (x) => sx * x;
          facet(B, shellM, [V(X(0.32), g.c, -0.72), V(X(WC), g.c, -0.62), V(X(WC), g.c, g.z1), V(X(0.32), g.c, g.z1)], { inside: IN });
          facet(B, frameM, [V(X(0.32), GL, g.z0), V(X(W1), GL, -1.15), V(X(WC), g.c, -0.62), V(X(0.32), g.c, -0.72)], { inside: IN, holes: [{ s0: 0.09, s1: 0.9, t0: 0.08, t1: 0.9, r: 0.05 }], ...fwin });
        }
        facet(B, frameM, [V(-0.32, GL, g.z0), V(0.32, GL, g.z0), V(0.32, g.c, -0.72), V(-0.32, g.c, -0.72)], { inside: IN, holes: [{ s0: 0.05, s1: 0.95, t0: 0.06, t1: 0.94, r: 0.04 }], ...fwin });
        facet(B, glareM, [V(-W0, g.f, g.z0), V(W0, g.f, g.z0), V(W1, g.f + 0.4, g.z0), V(W1, GL, g.z0), V(-W1, GL, g.z0), V(-W1, g.f + 0.4, g.z0)], { inside: IN });
        facet(B, glareM, [V(-W1, GL, g.z0), V(W1, GL, g.z0), V(W1, GL, -0.76), V(-W1, GL, -0.76)], { inside: V(0, 0.2, -1) });
        B.box(W1 * 2, 0.02, 0.04, frameM, 0, GL + 0.01, -0.76);
      } else {
        facet(B, shellM, [V(-WC, g.c, g.z0), V(WC, g.c, g.z0), V(WC, g.c, g.z1), V(-WC, g.c, g.z1)], { inside: IN });
      }
    }
    // ступени между постами: подступёнок снизу (виден сзади) и уступ потолка (виден спереди)
    for (let i = 0; i < 2; i++) {
      const a = SEG[i], b = SEG[i + 1], z = a.z1;
      facet(B, shellDark, [V(-W0, a.f, z), V(W0, a.f, z), V(W1, a.f + 0.4, z), V(W1, b.f + 0.4, z), V(W0, b.f, z), V(-W0, b.f, z), V(-W1, b.f + 0.4, z), V(-W1, a.f + 0.4, z)], { inside: V(0, b.f + 0.3, z + 0.5) });
      facet(B, shellM, [V(W1, a.s, z), V(WC, a.c, z), V(-WC, a.c, z), V(-W1, a.s, z), V(-W1, b.s, z), V(-WC, b.c, z), V(WC, b.c, z), V(W1, b.s, z)], { inside: V(0, a.c - 0.3, z - 0.5) });
      B.box(W0 * 2, 0.03, 0.05, frameM, 0, b.f + 0.015, z + 0.02);
    }
    // задняя переборка: люк в отсек оборудования, стойки, баллоны
    const L = SEG[2], zb = L.z1;
    facet(B, shellDark, [V(-W0, L.f, zb), V(W0, L.f, zb), V(W1, L.f + 0.4, zb), V(W1, L.s, zb), V(WC, L.c, zb), V(-WC, L.c, zb), V(-W1, L.s, zb), V(-W1, L.f + 0.4, zb)], { inside: V(0, 0, 2.6) });
    B.box(0.5, 1.2, 0.04, shellM, 0, L.f + 0.62, zb - 0.025);
    B.box(0.54, 0.04, 0.06, frameM, 0, L.f + 1.23, zb - 0.04); B.box(0.04, 1.24, 0.06, frameM, -0.27, L.f + 0.62, zb - 0.04); B.box(0.04, 1.24, 0.06, frameM, 0.27, L.f + 0.62, zb - 0.04);
    B.box(0.1, 0.03, 0.04, metalM, 0.18, L.f + 0.62, zb - 0.07);
    const rk = rackTex();
    const rackM = new THREE.MeshStandardMaterial({ map: rk.map, emissiveMap: rk.em, emissive: 0xffffff, emissiveIntensity: 0.5, roughness: 0.6, metalness: 0.4 });
    this.legendMats.push(rackM);
    for (const sx of [-1, 1]) {
      this.mesh(new THREE.BoxGeometry(0.2, 0.7, 0.26), rackM, sx * 0.43, L.f + 0.75, zb - 0.15);
      B.cyl(0.06, 0.06, 0.42, this.mat(0x2f5530, 0.5, 0.3), sx * 0.47, L.f + 0.22, zb - 0.16);
    }
    B.cyl(0.05, 0.05, 0.3, this.mat(0x901810, 0.45, 0.3), 0.38, L.s + 0.25, zb - 0.1);

    // ================= приборные доски: у каждого своя, задние — ниже линии взгляда =================
    this.panels = {
      pilot: { rot: new THREE.Euler(-0.36, 0, 0), pos: V(0, -0.4, -0.8), seat: 'pilot' },
      recon: { rot: new THREE.Euler(-0.42, 0, 0), pos: V(0, -0.2, 0.73), seat: 'recon' },
      combat: { rot: new THREE.Euler(-0.42, 0, 0), pos: V(0, 0.02, 2.03), seat: 'combat' },
    };
    const P = this.panels;
    this.fPanel = P.pilot;
    B.box(0.96, 0.5, 0.06, panelM, P.pilot.pos.x, P.pilot.pos.y, P.pilot.pos.z, P.pilot.rot.x);
    B.box(0.96, 0.45, 0.4, consoleM, 0, -0.85, -1.0);
    for (const k of ['recon', 'combat']) {
      const p = P[k], g = SEG.find((x) => x.key === k);
      B.box(0.9, 0.46, 0.06, panelM, p.pos.x, p.pos.y, p.pos.z, p.rot.x);
      B.box(0.14, p.pos.y - 0.2 - g.f, 0.12, consoleM, 0, (g.f + p.pos.y - 0.2) / 2, p.pos.z + 0.1); // стойка между ногами
      B.box(0.9, 0.05, 0.12, consoleM, 0, p.pos.y + 0.24, p.pos.z - 0.12); // козырёк от бликов
    }
    // планка автопилота над доской пилота
    const apM = new THREE.MeshBasicMaterial({ toneMapped: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 });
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
    for (const [x] of [[-0.36], [-0.29]]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.03, 0.02), new THREE.MeshBasicMaterial({ color: 0x220a06, toneMapped: false }));
      m.position.set(x, GL - 0.025, -0.77);
      m.userData.button = { action: 'master' };
      this.interior.add(m);
      this.master.push(m);
      this.buttons.push(m);
    }
    this.screen('UFD', 0, 0.2, 0.3, 0.06, P.pilot, 512, 102, { every: 3 });
    this.screen('PFD', -0.215, 0.015, 0.2, 0.2, P.pilot, 384, null, { every: 2 });
    this.screen('TSD', 0.215, 0.015, 0.2, 0.2, P.pilot, 384, null, { range: 80, bus: 'L' });
    this.screen('EICAS', 0, -0.165, 0.17, 0.12, P.pilot, 384, 272, { every: 6 });
    this.screen('DMG', -0.34, -0.17, 0.12, 0.1, P.pilot, 288, 240, { every: 10, bus: 'R' });
    this.screen('SYS', 0.34, -0.17, 0.12, 0.1, P.pilot, 288, 240, { every: 10, bus: 'L' });
    this.screen('MSN', 0, 0.185, 0.5, 0.055, P.recon, 512, 56, { every: 6, bus: 'L' });
    this.screen('TSD', 0, -0.03, 0.32, 0.3, P.recon, 448, 420, { range: 160, every: 6, bus: 'R' });
    this.screen('ESM', -0.31, -0.03, 0.22, 0.22, P.recon, 384, null, { every: 6, bus: 'L' });
    this.screen('SENS', 0.31, -0.03, 0.22, 0.22, P.recon, 384, null, { every: 10, bus: 'R' });
    this.screen('CREW', 0, 0.185, 0.5, 0.055, P.combat, 512, 56, { every: 12, bus: 'R' });
    this.screen('RWR', 0, -0.03, 0.3, 0.3, P.combat, 420, 420, { every: 3, bus: 'ESS' });
    this.screen('DEF', -0.31, -0.03, 0.22, 0.22, P.combat, 384, null, { every: 6, bus: 'L' });
    this.screen('TSD', 0.31, -0.03, 0.22, 0.22, P.combat, 384, null, { range: 60, every: 8, bus: 'R' });

    // ================= боковые пульты каждого поста =================
    const side = (g, zA, zB) => { for (const sx of [-1, 1]) B.box(0.18, 0.55, zB - zA, consoleM, sx * 0.57, g.f + 0.275, (zA + zB) / 2); return g.f + 0.55; };
    const topP = side(SEG[0], -0.72, 0.28), topR = side(SEG[1], 0.9, 1.82), topC = side(SEG[2], 2.2, 3.12);
    // пилот: РУДы и пожарные рукоятки слева, связь справа
    this.levers = [];
    for (let i = 0; i < 2; i++) {
      const g = new THREE.Group();
      g.position.set(-0.58 + i * 0.045, topP, -0.3);
      this.mesh(new THREE.BoxGeometry(0.016, 0.12, 0.016), frameM, 0, 0.06, 0, 0, 0, 0, g);
      this.mesh(new THREE.BoxGeometry(0.04, 0.035, 0.05), this.mat(0x3d4346, 0.5, 0.4), 0, 0.125, 0, 0, 0, 0, g);
      this.interior.add(g);
      this.levers.push(g);
    }
    this.fireHandles = [];
    for (let i = 0; i < 2; i++) this.fireHandles.push(this.button(new THREE.BoxGeometry(0.045, 0.014, 0.02), 0x8a1a12, V(-0.58 + i * 0.05, topP + 0.007, -0.6), { action: 'fire', i }, new THREE.Euler(-0.4, 0, 0)));
    const flat = new THREE.Euler(-Math.PI / 2, 0, 0);
    this.legend(3, 0.15, 0.36, ['ENG 1', 'ENG 2', 'START', 'FUEL', 'XFEED', 'APU', 'GEN', 'BATT', 'IGN'], 4, V(-0.57, topP + 0.003, 0.05), flat, 256, 512);
    this.legend(9, 0.15, 0.9, ['UHF', 'VHF', 'ICS', 'SAT', 'IFF', 'NAV', 'LDG', 'EXT LT', 'ANTI-ICE'], 6, V(0.57, topP + 0.003, -0.22), flat, 256, 768);
    // разведчик: пульт сенсоров слева, клавиатура и излучение справа
    this.legend(10, 0.15, 0.5, ['SAR', 'EO', 'LOROP', 'FLIR', 'IRS', 'ESM', 'ELINT', 'COMINT', 'BAY'], 5, V(-0.57, topR + 0.003, 1.5), flat, 256, 640);
    this.legend(4, 0.15, 0.3, ['Q', 'W', 'E', 'R', 'T', 'Y', 'ENT', 'CLR', 'TX', 'ESM', 'SAR', 'MAP'], 4, V(0.57, topR + 0.003, 1.15), flat, 256, 384);
    this.sensorStick = new THREE.Group();
    this.sensorStick.position.set(-0.55, topR, 1.1);
    this.mesh(new THREE.BoxGeometry(0.06, 0.03, 0.09), consoleM, 0, 0.015, 0, 0, 0, 0, this.sensorStick);
    this.mesh(new THREE.CylinderGeometry(0.012, 0.016, 0.1, 8), this.mat(0x1d2124, 0.7, 0.2), 0, 0.075, 0, 0, 0, 0, this.sensorStick);
    this.mesh(new THREE.BoxGeometry(0.035, 0.05, 0.04), this.mat(0x1d2124, 0.7, 0.2), 0, 0.135, 0, 0, 0, 0, this.sensorStick);
    this.interior.add(this.sensorStick);
    this.emconKnob = this.button(new THREE.CylinderGeometry(0.025, 0.025, 0.02, 16), 0x23282b, V(0.56, topR + 0.012, 1.45), { action: 'emcon' });
    this.txBtn = this.button(new THREE.BoxGeometry(0.05, 0.016, 0.035), 0x3a3020, V(0.56, topR + 0.01, 1.58), { action: 'tx' });
    // оператор: шар-манипулятор слева, ловушки, РЭП и буксируемая ЛЦ справа
    this.legend(6, 0.15, 0.3, ['Q', 'W', 'E', 'R', 'T', 'Y', 'ENT', 'CLR', 'TX', 'RWR', 'ECM', 'MAP'], 4, V(-0.57, topC + 0.003, 2.62), flat, 256, 384);
    this.legend(12, 0.15, 0.5, ['RWR', 'MAWS', 'ECM', 'CMDS', 'TOWED', 'AAM', 'ARM', 'IFF', 'JAM'], 5, V(0.57, topC + 0.003, 2.85), flat, 256, 640);
    this.mesh(new THREE.SphereGeometry(0.025, 14, 10), this.mat(0x0d0d0d, 0.2, 0.3), -0.55, topC + 0.015, 2.38);
    this.cmBtn = this.button(new THREE.CylinderGeometry(0.022, 0.022, 0.025, 16), 0x7a1a12, V(0.55, topC + 0.012, 2.34), { action: 'cm' });
    this.ecmBtn = this.button(new THREE.BoxGeometry(0.05, 0.016, 0.035), 0x23282b, V(0.56, topC + 0.01, 2.46), { action: 'ecm' });
    this.towBtn = this.button(new THREE.BoxGeometry(0.02, 0.04, 0.02), 0x3d4346, V(0.6, topC + 0.02, 2.56), { action: 'towed' });
    this.deskTops = { recon: topR, combat: topC, pilot: topP };
    // ручка и педали пилота
    this.stick = new THREE.Group();
    this.stick.position.set(0, -0.66, -0.36);
    this.mesh(new THREE.CylinderGeometry(0.014, 0.018, 0.26, 10), frameM, 0, 0.13, 0, 0, 0, 0, this.stick);
    this.mesh(new THREE.BoxGeometry(0.05, 0.1, 0.055), this.mat(0x1d2124, 0.7, 0.2), 0, 0.29, 0, 0.2, 0, 0, this.stick);
    this.mesh(new THREE.BoxGeometry(0.012, 0.012, 0.03), this.mat(0xa01010, 0.5, 0.2), 0, 0.345, -0.015, 0, 0, 0, this.stick);
    this.mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.04, 14), glareM, 0, 0.0, 0, 0, 0, 0, this.stick);
    this.interior.add(this.stick);
    for (const sx of [-1, 1]) B.box(0.1, 0.16, 0.04, metalM, sx * 0.15, -0.95, -1.05, -0.6);
    // потолок: пульт над пилотом, плафоны, вентиляция, кабели, поручни
    this.legend(21, 0.5, 0.6, ['CB', 'LT', 'O2', 'PRESS', 'TEMP', 'WIPER', 'DEFOG', 'BUS'], 4, V(0, SEG[0].c - 0.005, 0.0), new THREE.Euler(Math.PI / 2, 0, 0), 256, 320);
    this.domes = [];
    for (const g of SEG) {
      const z = g.key === 'pilot' ? 0.45 : (g.z0 + g.z1) / 2 + 0.1, y = g.c - 0.004;
      B.cyl(0.07, 0.08, 0.025, frameM, 0, y, z);
      const d = new THREE.Mesh(new THREE.CircleGeometry(0.055, 18), new THREE.MeshBasicMaterial({ color: 0x302618, toneMapped: false }));
      d.position.set(0, y - 0.014, z); d.rotation.x = Math.PI / 2;
      this.interior.add(d); this.domes.push(d);
      for (const dx of [-0.2, 0.2]) { B.cyl(0.022, 0.028, 0.03, metalM, dx, y - 0.01, z - 0.15); B.cyl(0.01, 0.01, 0.012, glareM, dx, y - 0.03, z - 0.15); }
      for (const sx of [-1, 1]) {
        B.tube([V(sx * 0.42, g.c - 0.05, g.z0 + 0.05), V(sx * 0.43, g.c - 0.06, (g.z0 + g.z1) / 2), V(sx * 0.42, g.c - 0.05, g.z1 - 0.05)], 0.018, cableM);
        B.tube([V(sx * 0.39, g.c - 0.03, g.z0 + 0.05), V(sx * 0.4, g.c - 0.035, (g.z0 + g.z1) / 2), V(sx * 0.39, g.c - 0.03, g.z1 - 0.05)], 0.01, cableY);
        B.tube([V(sx * 0.645, g.f + 0.42, g.z0 + 0.05), V(sx * 0.65, g.f + 0.41, (g.z0 + g.z1) / 2), V(sx * 0.645, g.f + 0.42, g.z1 - 0.05)], 0.015, cableM);
        if (g.key !== 'pilot') B.tube([V(sx * 0.5, g.c - 0.12, g.z0 + 0.2), V(sx * 0.49, g.c - 0.15, g.z0 + 0.45), V(sx * 0.49, g.c - 0.15, g.z1 - 0.45), V(sx * 0.5, g.c - 0.12, g.z1 - 0.2)], 0.011, metalM, 12);
      }
    }
    // ---------- материалы людей ----------
    const fab = fabricTex();
    const mats = {
      suit: this.mat(0x434c3a, 0.95, 0), dark: this.mat(0x16191b, 0.9, 0.1), helmet: this.mat(0x4c5154, 0.45, 0.3),
      visor: new THREE.MeshStandardMaterial({ color: 0x0a0c0e, roughness: 0.1, metalness: 0.9, emissive: new THREE.Color(0x0b2a22), emissiveIntensity: 0.4 }),
      glove: this.mat(0x241f1c, 0.9, 0.05), seat: this.mat(0x24292d, 0.72, 0.3), cushion: this.mat(0x2f343a, 0.95, 0.02, { map: fab }), rail: this.mat(0x3d4346, 0.5, 0.55),
      yellow: this.mat(0xb08c18, 0.6, 0.2), strap: this.mat(0x4d4d33, 0.9, 0.05), vest: this.mat(0x293024, 0.9, 0.05),
    };
    const col = { pilot: 0x2a7fc0, recon: 0x3aa050, combat: 0xd08020 };
    this.crew = {};
    for (const k of Object.keys(SEATS)) {
      this.crew[k] = new CrewMember({ hip: SEATS[k].hip, mats, color: col[k], female: k === 'recon', seatBase: SEATS[k].base, floor: SEATS[k].floor });
      this.interior.add(this.crew[k].g);
    }
    B.flush(this.interior, { cast: true, receive: true });

    // ================= свет =================
    this.amb = new THREE.AmbientLight(0xffffff, 0.15);
    this.hemi = new THREE.HemisphereLight(0x9fc0e8, 0x2a2420, 0.35);
    this.sun = new THREE.DirectionalLight(0xffe0b0, 0);
    this.sun.shadow.camera.left = -2.8; this.sun.shadow.camera.right = 2.8; this.sun.shadow.camera.top = 2.8; this.sun.shadow.camera.bottom = -2.8;
    this.sun.shadow.camera.near = 0.5; this.sun.shadow.camera.far = 14;
    this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.02;
    this.sun.target.position.set(0, -0.2, 1.1);
    // Луна светит тем же источником, что и солнце (их не бывает видно ярко одновременно):
    // каждый источник света — это расчёт на каждом пикселе кабины, а видеочипу телефона
    // это тяжело. В кабине одна лампа — над креслом игрока; тревога и подсветка пультов
    // окрашивают рассеянный свет, а не добавляют ламп.
    this.scene.add(this.amb, this.hemi, this.sun, this.sun.target);
    this.floodLamp = new THREE.PointLight(0xffc890, 0.4, 3.6, 1.3);
    this.floodCol = new THREE.Color(0xffc890);
    this.interior.add(this.floodLamp);
    this.alarmCol = new THREE.Color(0xff2a1a);
    this.raycaster = new THREE.Raycaster();
    this.frameN = 0;
  }

  setSeat(seat) {
    this.seatRole = normSeat(seat);
    this.eye.copy(SEATS[this.seatRole].eye);
    const sg = this.SEG.find((x) => x.key === this.seatRole), e = SEATS[this.seatRole].eye;
    if (this.floodLamp) this.floodLamp.position.set(0, sg.c - 0.1, e.z - 0.15); // чуть впереди головы: освещает пульт и борта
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
    this.yawT = 0; this.pitchT = -0.2;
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
      if (ac.altFt < 400) o.pitch = Math.max(o.pitch, 0.06); // на земле — не под полосу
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
    // внутри кабины рассеянного света мало: светлые места — только от окон
    const bright = G.settings?.bright ?? 1;
    this.amb.intensity = (0.12 + day * 0.13 + (this.compat ? 0.35 : 0)) * bright;
    this.hemi.intensity = (0.16 + day * 0.34) * (this.envOk ? 1 : 1.25) + env.flash * 2;
    this.hemi.color.copy(env.skyColor);
    // днём — солнце, ночью тот же источник — луна
    const moonI = night * 0.35 * (env.moonUp ? 1 : 0.3);
    const sunI = env.sunInt * 1.9;
    if (sunI >= moonI) {
      this.sun.intensity = sunI;
      this.sun.color.copy(env.sunColor);
      this.sun.position.copy(this.sun.target.position).addScaledVector(env.sunLocal, 6);
    } else {
      this.sun.intensity = moonI;
      this.sun.color.setHex(0x8090c0);
      this.sun.position.copy(this.sun.target.position).add(V(0.3, 1, -0.4).multiplyScalar(6));
    }
    const flood = G.settings?.flood ?? 0.5;
    const elec = G.sys.elec;
    const lightsPower = elec.bus.ESS.powered ? (elec.mode === 'EMERG' ? 0.35 : 1) : 0;
    this.floodLamp.intensity = (0.1 + night * 0.85) * flood * 2.4 * lightsPower;
    for (const d of this.domes) d.material.color.setRGB(0.19 + flood * 0.8 * night * lightsPower, 0.15 + flood * 0.62 * night * lightsPower, 0.09 + flood * 0.38 * night * lightsPower);
    for (const m of this.legendMats) m.emissiveIntensity = (0.1 + night * 0.7) * lightsPower;
    // подсветка пультов — голубоватая добавка к рассеянному свету
    // а заливающий свет соседних плафонов — тёплая добавка к нему же
    this.amb.intensity += (0.04 + night * 0.12) * lightsPower + night * flood * 0.3 * lightsPower;
    this.amb.color.setRGB(1, 1, 1).lerp(new THREE.Color(0xa8d8e0), night * 0.3 * lightsPower).lerp(this.floodCol, night * flood * 0.5 * lightsPower);
    this.glassM.opacity = 0.13 + night * 0.07; // стекло видно: блик и лёгкий тон
    this.envT -= dt;
    if (this.envOk && (this.envT <= 0 || !this.scene.environment)) { this.envT = 20; this.updateEnv(env); }
    // ---------- тревога ----------
    const caut = G.sys.cautions();
    const warn = caut.some((c) => c.lvl === 'W') || G.combat.threatToUs().length || G.sensors.rwr.some((r) => r.lock);
    const amber = caut.some((c) => c.lvl === 'C');
    const blink = Math.floor(performance.now() / 400) % 2 === 0;
    this.master[0].material.color.setHex(warn && blink && !G.ackWarn ? 0xff3322 : 0x220a06);
    this.master[1].material.color.setHex(amber && !G.ackCaut ? 0xffaa22 : 0x1a1005);
    // мигающая тревога заливает кабину красным
    if (warn && blink && !G.ackWarn) { this.amb.color.lerp(this.alarmCol, 0.75); this.amb.intensity += 0.22; }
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
    const thrTip = V(-0.58, this.deskTops.pilot + 0.14 + Math.sin(-0.55 + th * 0.55) * 0.12, -0.3 - Math.sin(-0.55 + th * 0.55) * 0.1);
    this.crew.pilot.setHands(thrTip, stickTip);
    const R = crew.recon, Cb = crew.combat;
    const typing = (m) => (m.activity.hands === 'keyboard' ? Math.sin(t * 9 + (m.key === 'recon' ? 0 : 2)) * 0.015 : 0);
    // разведчик: левая — на пульте сенсоров, правая — на клавиатуре; оператор: левая — шар, правая — у ловушек
    const tR = this.deskTops.recon, tC = this.deskTops.combat;
    this.crew.recon.setHands(V(-0.55, tR + 0.13, 1.1), V(0.55 + typing(R), tR + 0.04 + Math.abs(typing(R)), 1.15));
    const cmReach = G.combat.threatToUs().length ? V(0.55, tC + 0.05, 2.34) : V(0.55, tC + 0.05, 2.5);
    this.crew.combat.setHands(V(-0.55 + typing(Cb), tC + 0.05 + Math.abs(typing(Cb)), 2.4), cmReach);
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

  // в режиме совместимости переносим изменения цвета/свечения с исходных материалов
  syncCompat() {
    if (!this.compat) return;
    this.scene.traverse((o) => {
      const m = o.material, src = m?.userData?.src;
      if (!src) return;
      m.color.copy(src.color); if (m.emissive && src.emissive) m.emissive.copy(src.emissive);
      m.emissiveIntensity = src.emissiveIntensity; m.opacity = src.opacity;
    });
  }

  render() {
    // Ближняя плоскость 2 см при дальней 600 м оставляла телефону (16–24 бита глубины)
    // миллиметры точности на дальних пультах — надписи и экраны мигали. Изнутри хватает
    // 5 см … 200 м, снаружи — 0,5 … 900 м.
    const near = this.view === 'out' ? 0.5 : 0.05, far = this.view === 'out' ? 900 : 200;
    if (this.camera.near !== near || this.camera.far !== far) { this.camera.near = near; this.camera.far = far; this.camera.updateProjectionMatrix(); }
    if (this.compat && this.frameN % 10 === 0) this.syncCompat();
    // тени — через кадр на «среднем» качестве (флаг ставим прямо перед своим рендером)
    if (this.renderer.shadowMap.enabled) this.renderer.shadowMap.needsUpdate = this.quality === 'high' || this.frameN % 2 === 0 || this.frameN < 3;
    this.renderer.render(this.scene, this.camera);
  }
}

export { C };
