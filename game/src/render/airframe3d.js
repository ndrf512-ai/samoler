// «Сирин» снаружи: большая летающая платформа (размах ~52 м).
//
// Геометрия строится из одного описания поверхности — план крыла, профиль,
// горб кабины, наплывы двигателей — поэтому кабина, окна, крыло и сопла
// согласованы между собой. Единицы — метры, система кабины: x вправо,
// y вверх, −z вперёд; глаз пилота в (0,0,0).
//
// Крыло изгибается под перегрузкой (вершинный шейдер), элевоны и
// расщепляющиеся рули на концах отклоняются, шасси выпускается, огни мигают,
// повреждения дают дым, пламя, пар из баков и подпалины.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clamp, lerp } from '../core/util.js';
import { borderY } from '../world/world.js';

// ---------- описание формы ----------
export const SPAN = 26; // полуразмах
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const zLE = (x) => -5.2 + Math.abs(x) * 1.1;
export function zTE(x) {
  const a = Math.abs(x);
  if (a < 5.5) return 19.5 - (3.7 * a) / 5.5;
  if (a < 11) return 15.8 + (4.7 * (a - 5.5)) / 5.5;
  return 20.5 + (5.5 * (a - 11)) / 15;
}
const thick = (x) => 0.22 + 1.85 * Math.pow(1 - Math.min(1, Math.abs(x) / SPAN), 1.8);
// кабина — горб над крылом: глаза экипажа выше верхней поверхности крыла
const camber = (x) => -1.75 + Math.abs(x) * 0.045;
// половина толщины профиля в долях хорды (симметричный профиль, макс. 0.5 при c≈0.3)
const naca = (c) => 5 * (0.2969 * Math.sqrt(Math.max(0, c)) - 0.126 * c - 0.3516 * c * c + 0.2843 * c * c * c - 0.1036 * c * c * c * c);
// горб кабины и гаргрот
// горб кабины: три кресла друг за другом — узкий, длинный, поднимается к задним постам
const humpX = (x) => 1 - sstep(0.95, 1.55, Math.abs(x));
// передняя грань горба — это лобовое стекло: крутой подъём над носом
const humpZ = (z) => sstep(-1.5, -0.62, z) * (1 - sstep(5.0, 15.5, z));
const roofY = (x, z) => 0.58 - 0.12 * x * x + 0.5 * sstep(-0.2, 2.6, z) - 0.06 * Math.max(0, z - 4.5);
// наплывы двигателей
const ENG_X = 3.2;
const engHump = (x, z) => 0.42 * Math.exp(-(((Math.abs(x) - ENG_X) / 0.95) ** 2)) * sstep(4.4, 7.2, z) * (1 - sstep(13.5, 18.6, z));

export function surfY(x, z, upper = true) {
  const le = zLE(x), te = zTE(x);
  const c = clamp((z - le) / (te - le), 0, 1);
  const t = thick(x), yc = camber(x);
  if (!upper) return yc - t * naca(c) * 0.78 - 0.25 * humpX(x) * humpZ(z);
  const wing = yc + t * naca(c);
  const hz = humpZ(z), hx = humpX(x);
  return wing + Math.max(0, roofY(x, z) - wing) * hx * hz + engHump(x, z);
}

// ---------- текстуры ----------
// hi — полное разрешение (2048×1024) и рельеф панелей; иначе 1024×512 без карты рельефа:
// вчетверо меньше видеопамяти и заметно меньше работы на каждом пикселе.
function skinTextures(hi = true) {
  const W = 2048, H = 1024, k = hi ? 1 : 0.5; // рисуем в координатах 2048×1024
  const cv = document.createElement('canvas'); cv.width = W * k; cv.height = H * k;
  const bump = document.createElement('canvas'); bump.width = hi ? W : 4; bump.height = hi ? H : 4;
  const c = cv.getContext('2d'), b = bump.getContext('2d');
  c.scale(k, k);
  // координаты плана: u = (x + 26)/52, v = (z + 6)/33
  const P = (x, z) => [((x + 26) / 52) * W, ((z + 6) / 33) * H];
  // радиопоглощающее покрытие — тёмно-серое, матовое
  c.fillStyle = '#3b4046'; c.fillRect(0, 0, W, H);
  b.fillStyle = '#808080'; b.fillRect(0, 0, W, H);
  // неоднородность покрытия, следы обслуживания
  for (let i = 0; i < 900; i++) {
    const x = Math.random() * W, y = Math.random() * H, r = 20 + Math.random() * 120;
    c.fillStyle = `rgba(${Math.random() < 0.5 ? '0,0,0' : '255,255,255'},${Math.random() * 0.035})`;
    c.beginPath(); c.ellipse(x, y, r, r * (0.3 + Math.random() * 0.7), Math.random() * 3, 0, Math.PI * 2); c.fill();
  }
  const line = (pts, w = 2, a = 0.55, ctx2 = true) => {
    a = Math.min(1, a * 1.6); w *= 1.4;
    c.strokeStyle = `rgba(24,27,31,${a})`; c.lineWidth = w;
    b.strokeStyle = 'rgba(40,40,40,1)'; b.lineWidth = w + 1;
    for (const ctx of ctx2 ? [c, b] : [c]) { ctx.beginPath(); pts.forEach(([x, z], i) => { const [u, v] = P(x, z); if (i) ctx.lineTo(u, v); else ctx.moveTo(u, v); }); ctx.stroke(); }
  };
  // панели обшивки вдоль размаха и хорды
  for (let x = -24; x <= 24; x += 2.6) {
    const pts = []; for (let z = zLE(x) + 0.6; z < zTE(x) - 0.4; z += 1) pts.push([x + Math.sin(z) * 0.05, z]);
    if (pts.length > 1) line(pts, 1.6, 0.4);
  }
  for (let k = 0.12; k < 0.95; k += 0.11) {
    const pts = []; for (let x = -25.5; x <= 25.5; x += 0.5) pts.push([x, lerp(zLE(x), zTE(x), k)]);
    line(pts, 1.4, 0.32);
  }
  // зубчатые кромки радиопрозрачных панелей
  for (const sx of [-1, 1]) {
    const pts = []; for (let i = 0; i <= 40; i++) { const x = sx * (2.5 + i * 0.55); pts.push([x, zLE(x) + 1.2 + (i % 2) * 0.55]); }
    line(pts, 2.4, 0.6);
    const tp = []; for (let i = 0; i <= 18; i++) { const x = sx * (6 + i * 1.0); tp.push([x, zTE(x) - 2.2 - (i % 2) * 0.6]); }
    line(tp, 2.2, 0.55);
  }
  // люк экипажа, приёмник дозаправки, лючки обслуживания
  const rect = (x, z, w, h, a = 0.7, fill = null) => {
    const [u, v] = P(x - w / 2, z - h / 2), [u2, v2] = P(x + w / 2, z + h / 2);
    if (fill) { c.fillStyle = fill; c.fillRect(u, v, u2 - u, v2 - v); }
    c.strokeStyle = `rgba(20,22,25,${a})`; c.lineWidth = 2.4; c.strokeRect(u, v, u2 - u, v2 - v);
    b.strokeStyle = '#333'; b.lineWidth = 3; b.strokeRect(u, v, u2 - u, v2 - v);
  };
  rect(0, 3.6, 1.2, 1.4, 0.8);
  rect(0, 5.6, 0.7, 1.6, 0.8, 'rgba(255,255,255,0.05)');
  for (let i = -1; i <= 1; i += 2) { const [u, v] = P(i * 0.25, 4.9); const [u2, v2] = P(i * 0.25, 7.4); c.strokeStyle = 'rgba(230,230,220,0.35)'; c.lineWidth = 2; c.beginPath(); c.moveTo(u, v); c.lineTo(u2, v2); c.stroke(); }
  for (const [x, z] of [[1.8, 8], [-1.8, 8], [4.6, 10.5], [-4.6, 10.5], [0, 11], [7, 9.5], [-7, 9.5], [10, 15], [-10, 15], [15, 16.5], [-15, 16.5]]) rect(x, z, 0.8 + Math.random() * 0.5, 0.6 + Math.random() * 0.4, 0.5);
  // линии «не наступать», маркировка
  c.fillStyle = 'rgba(210,210,200,0.32)'; c.font = '600 16px monospace';
  for (const sx of [-1, 1]) { const [u, v] = P(sx * 6.5, 6.5); c.fillText('NO STEP', u - 30, v); }
  // выхлопная палуба за соплами: тёмная плитка и цвета побежалости
  for (const sx of [-1, 1]) {
    const [u, v] = P(sx * ENG_X - 1.6, 16.6), [u2, v2] = P(sx * ENG_X + 1.6, 21.5);
    const g = c.createLinearGradient(0, v, 0, v2);
    g.addColorStop(0, 'rgba(25,22,22,0.95)'); g.addColorStop(0.4, 'rgba(60,45,40,0.85)'); g.addColorStop(1, 'rgba(70,60,55,0.3)');
    c.fillStyle = g; c.fillRect(u, v, u2 - u, v2 - v);
    for (let i = 0; i < 9; i++) { c.strokeStyle = 'rgba(0,0,0,0.5)'; c.beginPath(); c.moveTo(u, v + i * (v2 - v) / 9); c.lineTo(u2, v + i * (v2 - v) / 9); c.stroke(); }
  }
  const map = new THREE.CanvasTexture(cv); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  const bm = hi ? new THREE.CanvasTexture(bump) : null;
  return { map, bump: bm };
}

function glowTex() {
  const s = 64, cv = document.createElement('canvas'); cv.width = cv.height = s;
  const ctx = cv.getContext('2d'), g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.3, 'rgba(255,255,255,0.4)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, s, s);
  return new THREE.CanvasTexture(cv);
}
function smokeTex() {
  const s = 64, cv = document.createElement('canvas'); cv.width = cv.height = s;
  const ctx = cv.getContext('2d');
  for (let i = 0; i < 14; i++) {
    const x = s / 2 + (Math.random() - 0.5) * 22, y = s / 2 + (Math.random() - 0.5) * 22, r = 10 + Math.random() * 14;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(255,255,255,0.35)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, s, s);
  }
  return new THREE.CanvasTexture(cv);
}

// Поверхность по сетке (s — поперёк, c — вдоль хорды)
function gridGeo(nx, nz, fn) {
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) {
    const p = fn(i / nx, j / nz);
    pos.push(p.x, p.y, p.z);
    uv.push((p.x + 26) / 52, (p.z + 6) / 33);
  }
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    const a = i * (nz + 1) + j, b = a + nz + 1;
    idx.push(a, a + 1, b, b, a + 1, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}
const cosSp = (t) => (1 - Math.cos(Math.PI * t)) / 2;
const spanX = (u) => Math.sign(u) * SPAN * Math.pow(Math.abs(u), 1.55);

// Элевоны и рули: участки задней кромки на шарнире
const SURFACES = [
  { id: 'elevIn', x0: 6.2, x1: 10.6, hinge: 0.82 },
  { id: 'elevMid', x0: 11.4, x1: 17.5, hinge: 0.8 },
  { id: 'elevOut', x0: 18.2, x1: 22.4, hinge: 0.78 },
  { id: 'split', x0: 22.9, x1: 25.3, hinge: 0.74, split: true },
];
const inSurface = (x) => SURFACES.find((s) => Math.abs(x) >= s.x0 && Math.abs(x) <= s.x1);

export class Airframe3D {
  constructor(scene, opts = {}) {
    this.scene = scene;
    this.g = new THREE.Group();
    scene.add(this.g);
    const tx = skinTextures(opts.hi !== false);
    this.flexU = { uFlex: { value: 0 }, uFlut: { value: 0 }, uTime: { value: 0 } };
    this.skin = new THREE.MeshStandardMaterial({ color: 0x8a9097, map: tx.map, ...(tx.bump ? { bumpMap: tx.bump, bumpScale: 1.2 } : {}), roughness: 0.72, metalness: 0.12, envMapIntensity: 0.35 });
    this.skin.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.flexU);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uFlex; uniform float uFlut; uniform float uTime;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          float sx = clamp(abs(position.x) / 26.0, 0.0, 1.0);
          float fl = max(0.0, sx - 0.08);
          transformed.y += uFlex * fl * fl + uFlut * sin(uTime * 6.3 + sx * 2.4) * pow(sx, 2.5);`);
    };
    this.dark = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.75, metalness: 0.3 });
    this.hot = new THREE.MeshStandardMaterial({ color: 0x2a2320, roughness: 0.6, metalness: 0.6, emissive: 0x000000 });
    this.lip = new THREE.MeshStandardMaterial({ color: 0x6d737a, roughness: 0.45, metalness: 0.45 });
    this.glass = new THREE.MeshStandardMaterial({ color: 0x1a2a30, roughness: 0.04, metalness: 0.95, emissive: 0x05110f, emissiveIntensity: 0.6 });
    this.gearM = new THREE.MeshStandardMaterial({ color: 0xb8bcbf, roughness: 0.4, metalness: 0.7 });
    this.tire = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.95 });
    this.dot = glowTex();
    this.smokeT = smokeTex();
    this.lists = new Map();
    this.build();
    this.fx = this.buildFx();
  }

  // накопление статической геометрии по материалам → одна сетка на материал
  add(geo, mat, m) {
    let g = geo.index ? geo.toNonIndexed() : geo;
    if (m) g.applyMatrix4(m);
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!this.lists.has(mat)) this.lists.set(mat, []);
    this.lists.get(mat).push(g);
  }
  flush(parent = this.g) {
    for (const [mat, gs] of this.lists) {
      const mesh = new THREE.Mesh(mergeGeometries(gs, false), mat);
      mesh.matrixAutoUpdate = false;
      parent.add(mesh);
    }
    this.lists.clear();
  }

  build() {
    const NX = 84, NZ = 60;
    // законцовки задней кромки срезаны по линии шарниров рулей
    const teEff = (x) => { const s = inSurface(x); const le = zLE(x), te = zTE(x); return s ? le + (te - le) * s.hinge : te; };
    const upper = gridGeo(NX, NZ, (u, v) => {
      const x = spanX(u * 2 - 1), le = zLE(x), te = teEff(x);
      const z = lerp(le, te, cosSp(v));
      return new THREE.Vector3(x, surfY(x, z, true), z);
    });
    const lower = gridGeo(NX, NZ, (u, v) => {
      const x = spanX(1 - u * 2), le = zLE(x), te = teEff(x);
      const z = lerp(le, te, cosSp(v));
      return new THREE.Vector3(x, surfY(x, z, false), z);
    });
    upper.computeVertexNormals(); lower.computeVertexNormals();
    this.add(upper, this.skin); this.add(lower, this.skin);
    // законцовки крыла и задняя стенка у шарниров
    for (const sx of [-1, 1]) {
      const cap = [];
      const x = sx * SPAN;
      for (let j = 0; j < 16; j++) {
        const c0 = j / 16, c1 = (j + 1) / 16;
        const z0 = lerp(zLE(x), teEff(x), c0), z1 = lerp(zLE(x), teEff(x), c1);
        const a = [x, surfY(x, z0), z0], b = [x, surfY(x, z1), z1], c = [x, surfY(x, z1, false), z1], d = [x, surfY(x, z0, false), z0];
        if (sx > 0) cap.push(...a, ...d, ...b, ...b, ...d, ...c); else cap.push(...a, ...b, ...d, ...b, ...c, ...d);
      }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(cap, 3)); g.computeVertexNormals();
      this.add(g, this.skin);
    }
    // ---------- воздухозаборники над крылом за кабиной ----------
    for (const sx of [-1, 1]) {
      const cx = sx * ENG_X, z0 = 6.3;
      const y0 = surfY(cx, z0);
      // губа заборника — дуга
      const lipG = new THREE.TorusGeometry(0.72, 0.065, 8, 26, Math.PI);
      const m = new THREE.Matrix4().compose(new THREE.Vector3(cx, y0 - 0.32, z0), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 0)), new THREE.Vector3(1, 0.62, 1));
      this.add(lipG, this.lip, m);
      // тёмный канал
      const mouth = new THREE.CircleGeometry(0.7, 24, 0, Math.PI);
      this.add(mouth, this.dark, new THREE.Matrix4().compose(new THREE.Vector3(cx, y0 - 0.32, z0 + 0.04), new THREE.Quaternion(), new THREE.Vector3(1, 0.6, 1)));
      // разделитель пограничного слоя
      this.add(new THREE.BoxGeometry(0.05, 0.2, 1.2), this.lip, new THREE.Matrix4().makeTranslation(cx - sx * 0.76, y0 - 0.2, z0 + 0.4));
      // плоские сопла на задней кромке
      const zt = zTE(cx) - 0.25;
      const yt = surfY(cx, zt - 0.5);
      this.add(new THREE.BoxGeometry(2.3, 0.34, 0.9), this.hot, new THREE.Matrix4().makeTranslation(cx, yt - 0.08, zt));
      this.add(new THREE.BoxGeometry(2.1, 0.18, 0.05), this.dark, new THREE.Matrix4().makeTranslation(cx, yt - 0.08, zt + 0.46));
      // створки и вспомогательные двери подпитки
      this.add(new THREE.BoxGeometry(0.5, 0.03, 0.7), this.lip, new THREE.Matrix4().makeTranslation(cx + sx * 0.95, surfY(cx + sx * 0.95, 7.5) + 0.02, 7.5));
    }
    this.nozzleZ = zTE(ENG_X) + 0.2;
    // ---------- антенны, датчики, обтекатели ----------
    const blade = (x, z, h, sweep = 0.5, under = false) => {
      const s = new THREE.Shape(); s.moveTo(0, 0); s.lineTo(0.35, 0); s.lineTo(0.35 + sweep * h, h); s.lineTo(sweep * h + 0.05, h); s.lineTo(0, 0);
      const g = new THREE.ExtrudeGeometry(s, { depth: 0.03, bevelEnabled: false });
      const y = surfY(x, z, !under);
      const m = new THREE.Matrix4().compose(new THREE.Vector3(x - 0.015, y - (under ? 0 : 0.02), z), new THREE.Quaternion().setFromEuler(new THREE.Euler(under ? Math.PI : 0, Math.PI / 2, 0)), new THREE.Vector3(1, 1, 1));
      this.add(g, this.lip, m);
    };
    blade(0, 7.8, 0.32); blade(0, 9.6, 0.24); blade(0.6, 12.2, 0.2); blade(0, 6.5, 0.22, 0.4, true); blade(-0.6, 10, 0.3, 0.5, true);
    // обтекатель спутниковой антенны
    const dome = new THREE.SphereGeometry(0.75, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2);
    this.add(dome, this.skin, new THREE.Matrix4().compose(new THREE.Vector3(0, surfY(0, 10.2) - 0.08, 10.2), new THREE.Quaternion(), new THREE.Vector3(1, 0.28, 1.7)));
    // приёмники воздушного давления у носа
    for (const sx of [-1, 1]) {
      const pz = -3.6, px = sx * 0.9;
      const g = new THREE.CylinderGeometry(0.012, 0.025, 0.42, 8);
      this.add(g, this.lip, new THREE.Matrix4().compose(new THREE.Vector3(px, surfY(px, pz) + 0.05, pz - 0.15), new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2 + 0.1, 0, 0)), new THREE.Vector3(1, 1, 1)));
    }
    // окна сенсоров под носом и бортовые панели РЛС (снизу)
    const lowDecal = (x0, x1, z0, z1, mat) => {
      const g = gridGeo(6, 6, (u, v) => { const x = lerp(x0, x1, u), z = lerp(z0, z1, v); return new THREE.Vector3(x, surfY(x, z, false) - 0.012, z); });
      const idx = g.index.array; for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
      g.computeVertexNormals(); this.add(g, mat);
    };
    lowDecal(-0.45, 0.45, -1.6, -0.6, this.glass); // окно оптико-электронной системы
    lowDecal(-0.25, 0.25, 0.6, 1.2, this.glass); // тепловизор
    for (const sx of [-1, 1]) lowDecal(sx * 2.2, sx * 6.5, zLE(sx * 2.2) + 0.4, zLE(sx * 6.5) + 1.6, this.dark); // РСА бокового обзора
    // ---------- окна кабины снаружи: тёмное стекло на обшивке ----------
    const topDecal = (x0, x1, z0, z1, dy = 0.012) => {
      const g = gridGeo(8, 8, (u, v) => { const x = lerp(x0, x1, u), z = lerp(z0, z1, v); return new THREE.Vector3(x, surfY(x, z) + dy, z); });
      g.computeVertexNormals(); this.add(g, this.glass);
    };
    topDecal(-0.6, 0.6, -1.52, -0.62); // лобовое
    for (const sx of [-1, 1]) {
      const a = sx < 0 ? -1.4 : 0.98, b = sx < 0 ? -0.98 : 1.4;
      topDecal(a, b, -0.95, 0.25); // окна пилота
      topDecal(a, b, 0.78, 1.8); // окна разведчика
      topDecal(a, b, 2.1, 3.3); // окна оператора
    }
    this.flush();
    // ---------- рули на шарнирах ----------
    this.surfs = [];
    for (const sx of [-1, 1]) for (const s of SURFACES) {
      const parts = s.split ? ['up', 'dn'] : ['both'];
      for (const part of parts) {
        const x0 = sx * s.x0, x1 = sx * s.x1;
        const hz = (x) => lerp(zLE(x), zTE(x), s.hinge);
        const h0 = new THREE.Vector3(x0, (surfY(x0, hz(x0)) + surfY(x0, hz(x0), false)) / 2, hz(x0));
        const h1 = new THREE.Vector3(x1, (surfY(x1, hz(x1)) + surfY(x1, hz(x1), false)) / 2, hz(x1));
        const mk = (up) => gridGeo(6, 5, (u, v) => {
          const x = lerp(x0, x1, sx > 0 ? (up ? u : 1 - u) : (up ? 1 - u : u)), z = lerp(lerp(zLE(x), zTE(x), s.hinge), zTE(x), v);
          const yu = surfY(x, z, true), yl = surfY(x, z, false), ym = (yu + yl) / 2;
          const y = part === 'both' ? (up ? yu : yl) : part === 'up' ? (up ? yu : ym + 0.004) : (up ? ym - 0.004 : yl);
          return new THREE.Vector3(x, y, z);
        });
        const gu = mk(true), gl = mk(false);
        const g = mergeGeometries([gu.toNonIndexed(), gl.toNonIndexed()]);
        g.translate(-h0.x, -h0.y, -h0.z);
        g.computeVertexNormals();
        const pivot = new THREE.Group();
        pivot.position.copy(h0);
        const mesh = new THREE.Mesh(g, this.skin);
        pivot.add(mesh);
        this.g.add(pivot);
        this.surfs.push({ ...s, sx, part, pivot, axis: h1.clone().sub(h0).normalize(), y0: h0.y, xm: (x0 + x1) / 2 });
      }
    }
    // ---------- шасси ----------
    this.gear = [];
    const leg = (x, z, wheels) => {
      const g = new THREE.Group();
      const yb = surfY(x, z, false);
      g.position.set(x, yb, z);
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 2.1, 10), this.gearM);
      strut.position.y = -1.05; g.add(strut);
      for (let i = 0; i < wheels; i++) {
        const w = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 0.32, 18), this.tire);
        w.rotation.z = Math.PI / 2; w.position.set((i - (wheels - 1) / 2) * 0.42, -2.05, 0); g.add(w);
      }
      const door = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.04, 2.0), this.skin);
      door.position.set(0, -0.02, 0); g.add(door);
      g.userData.door = door;
      this.g.add(g);
      this.gear.push(g);
      return g;
    };
    leg(0, -0.4, 2); leg(-4.4, 8.8, 4); leg(4.4, 8.8, 4);
    this.gearExt = 0;
    // ---------- огни ----------
    const light = (color, pos, size) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.dot, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      s.position.copy(pos); s.scale.setScalar(size);
      this.g.add(s);
      return s;
    };
    const tipZ = zLE(SPAN) + 0.6;
    this.navL = light(0xff3030, new THREE.Vector3(-SPAN - 0.05, camber(SPAN), tipZ), 0.6);
    this.navR = light(0x30ff60, new THREE.Vector3(SPAN + 0.05, camber(SPAN), tipZ), 0.6);
    this.strobes = [light(0xffffff, new THREE.Vector3(-SPAN, camber(SPAN), zTE(SPAN) - 0.3), 1.0), light(0xffffff, new THREE.Vector3(SPAN, camber(SPAN), zTE(SPAN) - 0.3), 1.0)];
    this.beacon = light(0xff2a20, new THREE.Vector3(0, surfY(0, 8.6) + 0.12, 8.6), 0.7);
    this.exhaust = [-1, 1].map((sx) => light(0xffa060, new THREE.Vector3(sx * ENG_X, surfY(sx * ENG_X, this.nozzleZ - 1) - 0.08, this.nozzleZ + 0.3), 0.1));
  }

  buildFx() {
    const mk = (color, add) => new THREE.SpriteMaterial({ map: add ? this.dot : this.smokeT, color, transparent: true, depthWrite: false, opacity: 0, blending: add ? THREE.AdditiveBlending : THREE.NormalBlending });
    const S = (x, z, up = true, dy = 0.05) => new THREE.Vector3(x, surfY(x, z, up) + dy, z);
    const pos = {
      engL: S(-ENG_X, this.nozzleZ, true, -0.1), engR: S(ENG_X, this.nozzleZ, true, -0.1),
      wingL: S(-12, 12), wingR: S(12, 12), fuseAft: S(0, 16), fuseCtr: S(0, 9), tail: S(0, 18.8),
      nose: S(0, -3.4), avionics: S(0, 5), sensorBay: S(0, 0.6, false, -0.1), cockpit: S(0.9, 0.5),
    };
    const fx = {};
    for (const [id, p] of Object.entries(pos)) {
      const puffs = [];
      for (let i = 0; i < 9; i++) { const s = new THREE.Sprite(mk(0x2a2a2a, false)); s.position.copy(p); this.g.add(s); puffs.push(s); }
      const flame = new THREE.Sprite(mk(0xff7a2a, true));
      flame.position.copy(p).add(new THREE.Vector3(0, 0.15, 0.6));
      this.g.add(flame);
      fx[id] = { p, puffs, flame, scorch: [] };
    }
    // отсвет пожара — через свечение материалов, без отдельной лампы (лампа стоила бы
    // расчёта на каждом пикселе всей сцены)
    this.fireLamp = { intensity: 0, position: new THREE.Vector3() };
    this.contrails = [-1, 1].map((sx) => {
      const arr = [];
      for (let i = 0; i < 12; i++) { const s = new THREE.Sprite(mk(0xffffff, false)); s.position.set(sx * ENG_X, -1.0, this.nozzleZ + 2 + i * i * 2.4); this.g.add(s); arr.push(s); }
      return arr;
    });
    this.scorchMat = new THREE.MeshBasicMaterial({ color: 0x0a0908, transparent: true, opacity: 0.85, depthWrite: false });
    this.holeGeo = new THREE.CircleGeometry(1, 14);
    return fx;
  }

  flexAt(x) { const sx = clamp(Math.abs(x) / SPAN, 0, 1); const fl = Math.max(0, sx - 0.08); return this.flexU.uFlex.value * fl * fl; }

  update(G, dt, env) {
    const t = performance.now() / 1000;
    const ac = G.ac;
    // изгиб крыла: перегрузка и болтанка
    const g = ac.gloadF || 1;
    this.flexU.uFlex.value = lerp(this.flexU.uFlex.value, 0.35 + (g - 1) * 1.4, 1 - Math.exp(-dt * 3));
    this.flexU.uFlut.value = lerp(this.flexU.uFlut.value, ac.turb * 0.22 + (G.airframe.c.wingL.integrity < 0.6 || G.airframe.c.wingR.integrity < 0.6 ? 0.06 : 0), 1 - Math.exp(-dt * 2));
    this.flexU.uTime.value = t;
    // рули: элевоны — крен и тангаж, расщепляющиеся — курс
    const s = ac.surf;
    for (const r of this.surfs) {
      let a;
      if (r.split) a = (r.part === 'up' ? -1 : 1) * Math.max(0, r.sx * -s.rudder) * 0.5 + (r.part === 'up' ? -0.04 : 0.04);
      else a = (r.sx < 0 ? s.elevL : s.elevR) * (r.id === 'elevIn' ? 0.22 : r.id === 'elevMid' ? 0.3 : 0.36);
      r.pivot.quaternion.setFromAxisAngle(r.axis, a * (r.sx > 0 ? 1 : -1));
      r.pivot.position.y = r.y0 + this.flexAt(r.xm) + Math.sin(t * 6.3 + Math.abs(r.xm) / SPAN * 2.4) * this.flexU.uFlut.value * Math.pow(Math.abs(r.xm) / SPAN, 2.5);
    }
    // шасси
    const want = ac.gearDown || ac.phase === 'landed' ? 1 : 0;
    this.gearExt = clamp(this.gearExt + (want ? dt : -dt) / 7, 0, 1);
    for (const l of this.gear) {
      l.visible = this.gearExt > 0.01;
      l.rotation.x = -(1 - this.gearExt) * Math.PI / 2;
      l.userData.door.rotation.z = (l.position.x >= 0 ? -1 : 1) * this.gearExt * 1.4;
    }
    // огни: у линии и над противником выключены
    const night = 1 - env.day;
    const lightsOn = ac.phase !== 'lost' && (ac.y < borderY(ac.x) - 40 || ac.phase === 'approach' || ac.phase === 'landed');
    this.navL.material.opacity = this.navR.material.opacity = lightsOn ? 0.25 + night * 0.75 : 0;
    const strobe = Math.sin(t * 6.5) > 0.95 ? 1 : 0;
    for (const st of this.strobes) st.material.opacity = lightsOn ? strobe * (0.3 + night * 0.7) : 0;
    this.beacon.material.opacity = lightsOn ? Math.max(0, Math.sin(t * 4)) * (0.3 + night * 0.6) : 0;
    const tipY = camber(SPAN) + this.flexAt(SPAN);
    this.navL.position.y = this.navR.position.y = tipY;
    for (const st of this.strobes) st.position.y = tipY;
    // выхлоп
    G.sys.eng.forEach((e, i) => {
      const sp = this.exhaust[i];
      const k = e.run ? clamp((e.n1 - 55) / 40, 0, 1) : 0;
      const ab = ac.throttle > 1.02 && e.run ? 1 : 0;
      sp.material.opacity = 0.12 * k * (0.3 + night) + ab * (0.8 + Math.random() * 0.2);
      sp.scale.setScalar(0.5 + ab * 2.6 + k * 0.4);
      sp.material.color.setHex(ab ? 0xffc080 : 0xff8a50);
    });
    this.hot.emissive.setRGB(0.25 * clamp(ac.throttle - 0.5, 0, 1) * night, 0.08 * clamp(ac.throttle - 0.5, 0, 1) * night, 0);
    // повреждения
    const comps = G.airframe.c;
    let maxFire = 0, firePos = null;
    for (const [id, f] of Object.entries(this.fx)) {
      const c = comps[id];
      if (!c) continue;
      const eng = id === 'engL' ? G.sys.eng[0] : id === 'engR' ? G.sys.eng[1] : null;
      const fire = Math.max(c.fire, eng && eng.fire ? 1 : 0);
      const smoke = Math.max(c.smoke, fire * 0.9, eng && (eng.vib > 2 || (!eng.run && eng.health < 0.5)) ? 0.5 : 0);
      const tank = c.tank ? G.sys.fuel.t[c.tank] : null;
      const vapor = tank && tank.leak > 0.01 && tank.kg > 0 ? clamp(tank.leak * 4, 0.2, 0.8) : 0;
      const fy = id.startsWith('wing') ? this.flexAt(f.p.x) : 0;
      f.puffs.forEach((sp, i) => {
        const a = Math.max(smoke, vapor);
        const flick = 0.75 + 0.25 * Math.sin(t * 7 + i * 1.7);
        sp.material.opacity = a > 0.02 ? a * (1 - i / 10) * 0.75 * flick : 0;
        const dark = vapor > smoke ? 0.92 : clamp(0.18 + (1 - fire) * 0.12, 0, 1);
        sp.material.color.setRGB(dark, dark, dark);
        sp.scale.setScalar(0.9 + i * 1.1 + a * 1.8);
        sp.position.set(f.p.x, f.p.y + fy + i * 0.05, f.p.z + 0.6 + i * i * 1.0 + ((t * 30) % 2));
      });
      f.flame.material.opacity = fire > 0.02 ? clamp(fire * (0.7 + Math.random() * 0.3), 0, 1) : 0;
      f.flame.scale.setScalar(1.2 + fire * 3.4 + Math.random() * 0.6);
      f.flame.position.y = f.p.y + fy + 0.15;
      if (fire > maxFire) { maxFire = fire; firePos = f.p; }
      while (f.scorch.length < c.holes.length) {
        const h = c.holes[f.scorch.length];
        const m = new THREE.Mesh(this.holeGeo, this.scorchMat);
        const spread = id.startsWith('wing') ? 6 : 1.4;
        const x = f.p.x + (h.u - 0.5) * spread, z = f.p.z + (h.v - 0.5) * spread;
        m.position.set(x, surfY(x, z) + 0.03, z);
        m.rotation.x = -Math.PI / 2;
        m.scale.setScalar(0.25 + h.r * 1.4);
        this.g.add(m);
        f.scorch.push(m);
      }
    }
    this.fireLamp.intensity = maxFire > 0.02 ? maxFire * (5 + Math.random() * 3) : 0;
    if (firePos) this.fireLamp.position.copy(firePos);
    if (maxFire > 0.02) this.hot.emissive.setRGB(0.7 * maxFire, 0.22 * maxFire, 0.03 * maxFire);
    // инверсионные следы
    const con = G.weather.contrail(ac.altFt) ? 1 : 0;
    this.contrails.forEach((arr, side) => {
      const run = G.sys.eng[side].run ? 1 : 0;
      arr.forEach((sp, i) => {
        sp.material.opacity = con * run * (0.5 + 0.4 * env.day) * (1 - i / 13) * 0.8;
        sp.scale.setScalar(0.5 + i * 0.6);
        sp.material.color.setScalar(0.6 + env.day * 0.4);
      });
    });
    // тон обшивки следует за внешним светом (закат окрашивает крыло)
    this.skin.color.setRGB(0.42 + env.day * 0.08, 0.44 + env.day * 0.08, 0.48 + env.day * 0.08);
  }
}
