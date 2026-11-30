// Внешний мир: небо (день/закат/ночь/звёзды/луна), рельеф, огни городов,
// облачный слой, грозовые очаги с молниями, самолёты, ракеты, ловушки.
// Единицы: км. three: x = восток, -z = север, y = высота.
import * as THREE from 'three';
import { W, H, height, landType, isSea, borderY, coastX, FIELDS } from '../world/world.js';
import { DEG, clamp, fbm, lerp, FT2KM, makeRng } from '../core/util.js';

const EX = { x0: -200, x1: 840, y0: -200, y1: 680 }; // охват рельефа, км

function terrainTexture(world) {
  const w = 1024, h = Math.round(1024 * (EX.y1 - EX.y0) / (EX.x1 - EX.x0));
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(w, h);
  const kx = (EX.x1 - EX.x0) / w, ky = (EX.y1 - EX.y0) / h;
  const hs = new Float32Array(w * h);
  for (let j = 0; j < h; j++) {
    const y = EX.y1 - j * ky;
    for (let i = 0; i < w; i++) {
      const x = EX.x0 + i * kx;
      hs[j * w + i] = height(x, y);
    }
  }
  for (let j = 0; j < h; j++) {
    const y = EX.y1 - j * ky;
    for (let i = 0; i < w; i++) {
      const x = EX.x0 + i * kx;
      const k = j * w + i;
      const hh = hs[k];
      let r, g, b;
      if (isSea(x, y)) {
        const dpt = clamp((coastX(y) - x) / 60, 0, 1);
        r = lerp(28, 8, dpt); g = lerp(52, 22, dpt); b = lerp(70, 44, dpt);
      } else {
        const lt = hh > 2200 ? 'snow' : hh > 1300 ? 'rock' : fbm(x / 25, y / 25, 3, 7331 + 21) > 0.57 ? 'forest' : 'field';
        if (lt === 'snow') { r = 215; g = 218; b = 224; }
        else if (lt === 'rock') { r = 112; g = 104; b = 94; }
        else if (lt === 'forest') { r = 44; g = 62; b = 38; }
        else { const f = fbm(x / 9, y / 9, 2, 55); r = lerp(92, 128, f); g = lerp(98, 116, f); b = lerp(60, 72, f); }
        // светотень
        const hx = hs[k + 1 < hs.length ? k + 1 : k] - hh;
        const hy = hs[k + w < hs.length ? k + w : k] - hh;
        const shade = clamp(1 + (-hx * 0.9 + hy * 0.6) / 600, 0.55, 1.35);
        r *= shade; g *= shade; b *= shade;
        // поля и реки чуть разнообразнее
        const riv = Math.abs(fbm(x / 70, y / 70, 3, 404) - 0.5);
        if (riv < 0.012 && hh < 900) { r = 40; g = 60; b = 74; }
      }
      img.data[k * 4] = r; img.data[k * 4 + 1] = g; img.data[k * 4 + 2] = b; img.data[k * 4 + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // дороги между городами (тонкие линии) и города
  ctx.globalAlpha = 0.25;
  ctx.strokeStyle = '#c8b89a';
  ctx.lineWidth = 1;
  const px = (x) => (x - EX.x0) / kx, py = (y) => (EX.y1 - y) / ky;
  const cs = world.cities;
  for (let a = 0; a < cs.length; a++) {
    let best = null, bd = 1e9;
    for (let b = 0; b < cs.length; b++) { if (a === b) continue; const d = Math.hypot(cs[a].x - cs[b].x, cs[a].y - cs[b].y); if (d < bd) { bd = d; best = cs[b]; } }
    if (best) { ctx.beginPath(); ctx.moveTo(px(cs[a].x), py(cs[a].y)); ctx.lineTo(px(best.x), py(best.y)); ctx.stroke(); }
  }
  ctx.globalAlpha = 0.5;
  for (const c of cs) { ctx.fillStyle = '#8c8478'; ctx.beginPath(); ctx.arc(px(c.x), py(c.y), 2 + c.size * 5, 0, Math.PI * 2); ctx.fill(); }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return tex;
}

function puffTexture() {
  const s = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const ctx = cv.getContext('2d');
  const r = makeRng(3);
  for (let i = 0; i < 26; i++) {
    const x = s / 2 + r.gauss() * s * 0.13, y = s / 2 + r.gauss() * s * 0.11;
    const rad = s * (0.12 + r() * 0.2);
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, 'rgba(255,255,255,0.35)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function dotTexture(inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)') {
  const s = 64;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const ctx = cv.getContext('2d');
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, inner);
  g.addColorStop(0.25, 'rgba(255,255,255,0.45)');
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  return new THREE.CanvasTexture(cv);
}

const SKY_VS = `
varying vec3 vDir;
void main(){ vDir = normalize(position); vec4 p = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * p; gl_Position.z = gl_Position.w * 0.99999; }`;
const SKY_FS = `
precision highp float;
uniform vec3 sunDir; uniform vec3 moonDir; uniform float night; uniform float alt; uniform float flash; uniform float time; uniform float overcast; uniform float moonPhase; uniform float bright;
varying vec3 vDir;
float hash(vec3 p){ p = fract(p*0.3183099+.1); p *= 17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
void main(){
  vec3 d = normalize(vDir);
  float h = d.y;
  float sh = sunDir.y;
  float mu = dot(d, sunDir);
  float day = smoothstep(-0.10, 0.25, sh);
  float twi = (1.0 - smoothstep(0.0, 0.32, abs(sh + 0.02)));
  float hz = pow(1.0 - max(h, 0.0), 4.0);
  // день: тёмная синева в зените на большой высоте
  vec3 zen = mix(vec3(0.16,0.34,0.70), vec3(0.04,0.10,0.32), alt);
  vec3 hor = vec3(0.60,0.74,0.90);
  vec3 dayC = mix(zen, hor, hz);
  // сумерки: тёплый горизонт со стороны солнца
  float sunSide = pow(max(0.0, dot(normalize(vec3(d.x,0.0,d.z)+vec3(0.0001)), normalize(vec3(sunDir.x,0.0,sunDir.z)+vec3(0.0001)))*0.5+0.5), 2.5);
  vec3 twHor = mix(vec3(0.35,0.22,0.38), vec3(1.0,0.48,0.16), sunSide);
  vec3 twZen = vec3(0.07,0.09,0.22);
  vec3 twC = mix(twZen, twHor, pow(1.0 - max(h,0.0), 6.0));
  twC += vec3(1.0,0.55,0.25) * pow(max(mu,0.0), 6.0) * 0.5;
  // ночь
  vec3 nC = mix(vec3(0.008,0.012,0.032), vec3(0.03,0.042,0.09), hz);
  vec3 col = mix(nC, dayC, day);
  col = mix(col, twC, twi * (1.0 - day * 0.55));
  // солнце
  float sd = smoothstep(0.9993, 0.99975, mu);
  col += vec3(1.0,0.92,0.75) * sd * 6.0 * smoothstep(-0.05,0.02,sh);
  col += vec3(1.0,0.7,0.4) * pow(max(mu,0.0), 180.0) * 1.2 * smoothstep(-0.08,0.05,sh);
  col += vec3(1.0,0.8,0.6) * pow(max(mu,0.0), 12.0) * 0.12 * day;
  // звёзды и Млечный путь
  if (night > 0.02 && h > -0.02) {
    vec3 sp = d * 420.0;
    vec3 cell = floor(sp);
    float st = hash(cell);
    vec3 f = fract(sp) - 0.5;
    float tw = 0.75 + 0.25 * sin(time * 3.0 + st * 60.0);
    float star = smoothstep(0.985, 1.0, st) * (1.0 - smoothstep(0.0, 0.42, length(f))) * tw;
    float mwx = dot(d, normalize(vec3(0.3,0.5,-0.8))) * 5.0;
    float mw = exp(-mwx * mwx) * (0.5 + 0.5 * hash(floor(d*60.0)));
    col += night * (vec3(0.9,0.95,1.0) * star * 1.6 + vec3(0.10,0.11,0.16) * mw * 0.35) * (1.0 - overcast*0.5) * smoothstep(-0.02, 0.15, h);
    // луна
    float md = dot(d, moonDir);
    col += night * vec3(0.95,0.95,0.88) * smoothstep(0.99955, 0.99975, md) * moonPhase * 1.5;
    col += night * vec3(0.25,0.28,0.35) * pow(max(md,0.0), 60.0) * 0.4 * moonPhase;
  }
  // ниже горизонта — дымка
  col = mix(col, mix(nC, hor * 0.85, day) + twC * twi * 0.3, 1.0 - smoothstep(-0.12, 0.02, h));
  col += vec3(0.55,0.6,0.9) * flash;
  gl_FragColor = vec4(col * bright, 1.0);
}`;

const TERR_FS = `
precision highp float;
uniform sampler2D map; uniform vec3 sunDir; uniform float night; uniform vec3 fogA; uniform vec3 fogB; uniform vec3 camPos; uniform float fogK; uniform float flash; uniform vec3 sunCol; uniform float bright;
varying vec2 vUv; varying vec3 vW;
float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h2(i),h2(i+vec2(1,0)),f.x), mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x), f.y); }
void main(){
  vec3 c = texture2D(map, vUv).rgb;
  float det = n2(vW.xz*0.9)*0.5 + n2(vW.xz*3.7)*0.3 + n2(vW.xz*11.0)*0.2;
  c *= 0.82 + det*0.36;
  float lit = clamp(sunDir.y*1.6 + 0.08, 0.0, 1.0);
  vec3 amb = mix(vec3(0.055,0.065,0.1), vec3(0.42,0.45,0.52), clamp(sunDir.y*3.0+0.3,0.0,1.0));
  c = c * (amb + sunCol * lit * 1.15);
  c += vec3(0.4,0.42,0.6) * flash * 0.15;
  vec3 v = vW - camPos;
  float dist = length(v);
  vec3 vd = v / dist;
  float sside = pow(max(0.0, dot(normalize(vec3(vd.x,0.0,vd.z)+vec3(0.0001)), normalize(vec3(sunDir.x,0.0,sunDir.z)+vec3(0.0001)))*0.5+0.5), 3.0);
  vec3 fogC = mix(fogB, fogA, sside);
  float f = 1.0 - exp(-dist * fogK);
  gl_FragColor = vec4(mix(c, fogC, clamp(f,0.0,1.0)) * bright, 1.0);
}`;
const TERR_VS = `
varying vec2 vUv; varying vec3 vW;
void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;

const CLOUD_FS = `
precision highp float;
uniform float time; uniform float coverage; uniform vec3 sunDir; uniform vec3 sunCol; uniform vec3 fogA; uniform vec3 fogB; uniform vec3 camPos; uniform float fogK; uniform float night; uniform float flash; uniform float shadowSide; uniform float bright;
varying vec3 vW;
float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h2(i),h2(i+vec2(1,0)),f.x), mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x), f.y); }
float fbm(vec2 p){ float s=0.0, a=0.5; for(int i=0;i<5;i++){ s+=a*n2(p); p*=2.03; a*=0.5; } return s; }
void main(){
  vec2 p = vW.xz / 55.0 + vec2(time*0.0006, time*0.0002);
  float big = fbm(p*0.35);
  float d = fbm(p*2.2 + big*1.5);
  float dens = smoothstep(1.0 - coverage*0.9 - 0.05, 1.0 - coverage*0.9 + 0.35, d*0.62 + big*0.55);
  if (dens < 0.01) discard;
  float lit = clamp(sunDir.y*1.4 + 0.15, 0.0, 1.0);
  float edge = fbm(p*6.0);
  vec3 top = mix(vec3(0.13,0.15,0.22), vec3(0.78,0.79,0.83), clamp(sunDir.y*3.0+0.2,0.0,1.0));
  vec3 c = top * (0.6 + 0.4 * edge) * (0.48 + sunCol * lit * 0.95);
  c = mix(c, c * vec3(1.0,0.75,0.6), shadowSide);
  c += vec3(0.5,0.55,0.8) * flash * 0.5;
  vec3 v = vW - camPos; float dist = length(v); vec3 vd = v/dist;
  float sside = pow(max(0.0, dot(normalize(vec3(vd.x,0.0,vd.z)+vec3(0.0001)), normalize(vec3(sunDir.x,0.0,sunDir.z)+vec3(0.0001)))*0.5+0.5), 3.0);
  vec3 fogC = mix(fogB, fogA, sside);
  float f = 1.0 - exp(-dist * fogK * 0.9);
  gl_FragColor = vec4(mix(c, fogC, clamp(f,0.0,1.0)) * bright, dens * 0.88 * (1.0 - f*0.3));
}`;
const CLOUD_VS = `
varying vec3 vW;
void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;


// ---------- свои аэродромы: полоса с разметкой, рулёжка, перрон, ангары, огни ----------
function runwayTexture() {
  const w = 128, h = 2048;
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const c = cv.getContext('2d');
  c.fillStyle = '#2c2e30'; c.fillRect(0, 0, w, h);
  for (let i = 0; i < 2600; i++) { c.fillStyle = `rgba(${Math.random() < 0.5 ? '0,0,0' : '255,255,255'},${Math.random() * 0.06})`; c.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 6, 1 + Math.random() * 10); }
  // следы шин в зоне касания
  for (const y0 of [h * 0.08, h * 0.86]) for (let i = 0; i < 40; i++) { c.fillStyle = 'rgba(0,0,0,0.25)'; c.fillRect(w * 0.35 + Math.random() * w * 0.3, y0 + Math.random() * h * 0.06, 2, 20 + Math.random() * 40); }
  c.fillStyle = '#d8d8d0';
  c.fillRect(3, 0, 3, h); c.fillRect(w - 6, 0, 3, h); // кромки
  for (let y = 120; y < h - 120; y += 34) c.fillRect(w / 2 - 1.5, y, 3, 18); // осевая
  for (const end of [0, 1]) {
    const y0 = end ? h - 40 : 10;
    for (let i = 0; i < 8; i++) c.fillRect(10 + i * 14 + (i > 3 ? 6 : 0), y0, 8, 30); // «зебра» торца
    const y1 = end ? h - 200 : 150;
    c.fillRect(w * 0.25, y1, 12, 40); c.fillRect(w * 0.75 - 12, y1, 12, 40); // знаки зоны приземления
  }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
function grassTexture() {
  const s = 256;
  const cv = document.createElement('canvas'); cv.width = cv.height = s;
  const c = cv.getContext('2d');
  c.fillStyle = '#5c6638'; c.fillRect(0, 0, s, s);
  for (let i = 0; i < 3000; i++) { const g = 80 + Math.random() * 50; c.fillStyle = `rgba(${g * 0.75 | 0},${g | 0},${g * 0.45 | 0},${0.25 + Math.random() * 0.3})`; c.fillRect(Math.random() * s, Math.random() * s, 2 + Math.random() * 5, 2 + Math.random() * 5); }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(30, 30); t.anisotropy = 8;
  return t;
}
function edgeFade() {
  const s = 128;
  const cv = document.createElement('canvas'); cv.width = cv.height = s;
  const c = cv.getContext('2d');
  const g = c.createRadialGradient(s / 2, s / 2, s * 0.25, s / 2, s / 2, s / 2);
  g.addColorStop(0, '#fff'); g.addColorStop(1, '#000');
  c.fillStyle = g; c.fillRect(0, 0, s, s);
  return new THREE.CanvasTexture(cv);
}

export function buildAirfields(scene, fields) {
  const out = [];
  const rwyTex = runwayTexture(), grass = grassTexture(), fade = edgeFade();
  const grassM = new THREE.MeshBasicMaterial({ map: grass, alphaMap: fade, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const rwyM = new THREE.MeshBasicMaterial({ map: rwyTex, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const taxiM = new THREE.MeshBasicMaterial({ color: 0x3a3c3e, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  const bldM = new THREE.MeshBasicMaterial({ color: 0x55595c });
  const roofM = new THREE.MeshBasicMaterial({ color: 0x3d4245 });
  const mats = [grassM, rwyM, taxiM, bldM, roofM];
  for (const f of fields) {
    const g = new THREE.Group();
    g.position.set(f.x, 0, -f.y);
    g.rotation.y = -f.rwy * DEG;
    const flat = (w, l, m, y, x = 0, z = 0) => { const p = new THREE.Mesh(new THREE.PlaneGeometry(w, l), m); p.rotation.x = -Math.PI / 2; p.position.set(x, y, z); g.add(p); return p; };
    const patch = flat(7, 7, grassM, 0.0002); patch.renderOrder = 1;
    flat(0.06, 3.6, rwyM, 0.0006);
    flat(0.023, 3.4, taxiM, 0.0005, 0.22, 0);
    for (const z of [-1.5, 0, 1.5]) flat(0.2, 0.02, taxiM, 0.0005, 0.11, z);
    flat(0.35, 0.5, taxiM, 0.0005, 0.48, 0.3); // перрон
    // ангары-арки и вышка
    for (let i = 0; i < 4; i++) {
      const hg = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.05, 10, 1, false, 0, Math.PI), roofM);
      hg.rotation.set(Math.PI / 2, 0, Math.PI / 2); hg.position.set(0.72, 0, -0.1 + i * 0.12); g.add(hg);
    }
    const tower = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.03, 0.012), bldM); tower.position.set(0.5, 0.015, -0.25); g.add(tower);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.008, 0.018), roofM); cab.position.set(0.5, 0.034, -0.25); g.add(cab);
    // огни: кромки (белые), торцы (зелёные/красные), подход
    const pos = [], col = [];
    const L = (x, z, r, gg, b) => { pos.push(x, 0.001, z); col.push(r, gg, b); };
    for (let z = -1.8; z <= 1.8; z += 0.06) { L(-0.032, z, 1, 0.95, 0.8); L(0.032, z, 1, 0.95, 0.8); }
    for (let x = -0.03; x <= 0.03; x += 0.01) { L(x, 1.8, 0.2, 1, 0.4); L(x, -1.8, 1, 0.2, 0.15); }
    for (let z = 1.86; z < 2.7; z += 0.06) L(0, z, 1, 0.9, 0.7);
    for (let z = -1.7; z <= 1.7; z += 0.1) L(0.22, z, 0.3, 0.6, 1);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    lg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const lm = new THREE.PointsMaterial({ size: 3, sizeAttenuation: false, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 });
    g.add(new THREE.Points(lg, lm));
    scene.add(g);
    out.push({ f, g, lm });
  }
  return { list: out, mats };
}

export class World3D {
  constructor(renderer, world) {
    this.renderer = renderer;
    this.world = world;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, 1, 0.01, 2400);
    this.t = 0;
    this.u = {
      sunDir: { value: new THREE.Vector3(0, 1, 0) }, moonDir: { value: new THREE.Vector3(0, 1, 0) },
      night: { value: 0 }, alt: { value: 0.5 }, flash: { value: 0 }, time: { value: 0 }, overcast: { value: 0 }, moonPhase: { value: 1 },
      fogA: { value: new THREE.Color() }, fogB: { value: new THREE.Color() }, camPos: { value: new THREE.Vector3() }, fogK: { value: 0.004 },
      sunCol: { value: new THREE.Color(1, 1, 1) }, coverage: { value: 0.5 }, shadowSide: { value: 0 }, bright: { value: 1 },
    };
    // небо
    const sky = new THREE.Mesh(new THREE.SphereGeometry(2000, 48, 24), new THREE.ShaderMaterial({ vertexShader: SKY_VS, fragmentShader: SKY_FS, uniforms: this.u, side: THREE.BackSide, depthWrite: false }));
    sky.renderOrder = -10;
    sky.frustumCulled = false;
    this.sky = sky;
    this.scene.add(sky);
    // рельеф
    const tg = new THREE.PlaneGeometry(EX.x1 - EX.x0, EX.y1 - EX.y0, 1, 1);
    tg.rotateX(-Math.PI / 2);
    const tmat = new THREE.ShaderMaterial({ vertexShader: TERR_VS, fragmentShader: TERR_FS, uniforms: { ...this.u, map: { value: terrainTexture(world) } } });
    const terr = new THREE.Mesh(tg, tmat);
    terr.position.set((EX.x0 + EX.x1) / 2, 0, -(EX.y0 + EX.y1) / 2);
    this.scene.add(terr);
    this.terr = terr;
    // окрестное море/суша за пределами карты
    const far = new THREE.Mesh(new THREE.RingGeometry(700, 2200, 48, 1), new THREE.ShaderMaterial({
      vertexShader: TERR_VS, fragmentShader: TERR_FS.replace('vec3 c = texture2D(map, vUv).rgb;', 'vec3 c = vec3(0.09,0.12,0.13);'),
      uniforms: { ...this.u, map: { value: tmat.uniforms.map.value } },
    }));
    far.rotation.x = -Math.PI / 2;
    far.position.set(320, -0.05, -240);
    this.scene.add(far);
    this.far = far;
    // огни городов
    const lg = new THREE.BufferGeometry();
    const pos = new Float32Array(world.lights.length * 3), col = new Float32Array(world.lights.length * 3);
    world.lights.forEach((l, i) => {
      pos[i * 3] = l.x; pos[i * 3 + 1] = 0.03; pos[i * 3 + 2] = -l.y;
      const c = l.warm ? [1, 0.72, 0.38] : [0.75, 0.85, 1];
      col[i * 3] = c[0] * l.b; col[i * 3 + 1] = c[1] * l.b; col[i * 3 + 2] = c[2] * l.b;
    });
    lg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    lg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.lightsMat = new THREE.PointsMaterial({ size: 3.2, sizeAttenuation: false, vertexColors: true, map: dotTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 });
    this.lights = new THREE.Points(lg, this.lightsMat);
    this.scene.add(this.lights);
    // облачный слой
    const cg = new THREE.PlaneGeometry(2600, 2600, 1, 1);
    cg.rotateX(-Math.PI / 2);
    this.deck = new THREE.Mesh(cg, new THREE.ShaderMaterial({ vertexShader: CLOUD_VS, fragmentShader: CLOUD_FS, uniforms: this.u, transparent: true, depthWrite: false }));
    this.deck.frustumCulled = false;
    this.scene.add(this.deck);
    // грозы
    this.puff = puffTexture();
    this.stormGroups = [];
    // самолёты/ракеты
    this.dot = dotTexture();
    this.planes = new Map();
    this.trailMat = new THREE.LineBasicMaterial({ color: 0xdddddd, transparent: true, opacity: 0.5 });
    this.fx = new THREE.Group();
    this.scene.add(this.fx);
    this.flare = new THREE.Sprite(new THREE.SpriteMaterial({ map: dotTexture('rgba(255,240,210,1)'), color: 0xfff0d8, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }));
    this.flare.scale.set(220, 220, 1);
    this.scene.add(this.flare);
  }

  buildStorms(weather) {
    for (const g of this.stormGroups) this.scene.remove(g.group);
    this.stormGroups = [];
    const r = makeRng(9);
    for (const s of weather.storms) {
      const group = new THREE.Group();
      // каждый клуб — полупрозрачный спрайт поверх всего, что за ним: в безопасном режиме их меньше
      const n = this.lite ? 14 : 42;
      const mats = [];
      for (let i = 0; i < n; i++) {
        const m = new THREE.SpriteMaterial({ map: this.puff, color: 0xffffff, transparent: true, depthWrite: false, opacity: 0.95 });
        const sp = new THREE.Sprite(m);
        const hgt = Math.pow(r(), 0.7) * s.top;
        const rad = s.r * (0.25 + 0.75 * (1 - hgt / s.top) * r()) * (hgt > s.top * 0.8 ? 1.6 : 1);
        const a = r() * Math.PI * 2;
        sp.position.set(Math.cos(a) * rad, hgt, Math.sin(a) * rad);
        const sz = (6 + r() * 9) * (hgt > s.top * 0.8 ? 1.6 : 1) * (this.lite ? 1.45 : 1);
        sp.scale.set(sz, sz * 0.8, 1);
        sp.userData.h = hgt / s.top;
        group.add(sp);
        mats.push(m);
      }
      this.scene.add(group);
      this.stormGroups.push({ group, s, mats });
    }
  }

  // Режим совместимости: небо, земля и дымка — простыми материалами без своих шейдеров
  // (для телефонов, где они рисуются неправильно). Облачный слой скрыт.
  setCompat(on) {
    on = !!on;
    if (this.compat === on) return;
    this.compat = on;
    if (on) {
      this.orig = { sky: this.sky.material, terr: this.terr.material, far: this.far.material };
      const g = this.sky.geometry;
      if (!g.attributes.color) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3), 3));
      this.sky.material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, depthWrite: false });
      this.terr.material = new THREE.MeshBasicMaterial({ map: this.orig.terr.uniforms.map.value });
      this.far.material = new THREE.MeshBasicMaterial({ color: 0x0f1518 });
      this.deck.visible = false;
      this.skyT = 0;
    } else if (this.orig) {
      this.sky.material = this.orig.sky; this.terr.material = this.orig.terr; this.far.material = this.orig.far;
      this.deck.visible = true;
    }
  }
  compatUpdate(day, twi, dt) {
    this.skyT = (this.skyT || 0) - dt;
    if (this.skyT > 0) return;
    this.skyT = 1;
    const pos = this.sky.geometry.attributes.position, col = this.sky.geometry.attributes.color;
    const zen = [lerp(0.01, 0.12, day) + twi * 0.05, lerp(0.015, 0.26, day) + twi * 0.04, lerp(0.04, 0.6, day) + twi * 0.12];
    const hor = [lerp(0.03, 0.5, day) + twi * 0.6, lerp(0.04, 0.62, day) + twi * 0.25, lerp(0.09, 0.8, day) + twi * 0.05];
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) / 2000;
      const k = Math.pow(1 - Math.max(0, y), 4);
      col.setXYZ(i, lerp(zen[0], hor[0], k), lerp(zen[1], hor[1], k), lerp(zen[2], hor[2], k));
    }
    col.needsUpdate = true;
    const t = 0.25 + day * 0.75;
    this.terr.material.color.setRGB(t, t, t);
  }

  setAircraft(G) {
    if (!this.fields) this.fields = buildAirfields(this.scene, FIELDS);
    this.G = G;
    this.buildStorms(G.weather);
    for (const [, o] of this.planes) this.scene.remove(o.g);
    this.planes.clear();
  }

  planeObj(key, color, big = false) {
    let o = this.planes.get(key);
    if (o) return o;
    const g = new THREE.Group();
    // крошечный силуэт (виден вблизи), огни и трасса
    const body = new THREE.Mesh(new THREE.ConeGeometry(0.004 * (big ? 3 : 1.5), 0.02 * (big ? 2.5 : 1.3), 4), new THREE.MeshBasicMaterial({ color: 0x222831 }));
    body.rotation.x = -Math.PI / 2;
    g.add(body);
    const navL = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.dot, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    navL.scale.set(0.05, 0.05, 1);
    g.add(navL);
    const strobe = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.dot, color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    strobe.scale.set(0.08, 0.08, 1);
    g.add(strobe);
    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(60 * 3), 3));
    const trail = new THREE.Line(trailGeo, new THREE.LineBasicMaterial({ color: 0xf0f0f0, transparent: true, opacity: 0.0 }));
    trail.frustumCulled = false;
    this.scene.add(trail);
    this.scene.add(g);
    o = { g, navL, strobe, trail, pts: [], seen: 0, ph: Math.random() * 3 };
    this.planes.set(key, o);
    return o;
  }

  update(G, cam, dtReal) {
    this.t += dtReal;
    const w = G.weather, ac = G.ac;
    const sun = w.sun(), moon = w.moon();
    const toV = (el, az) => new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
    // азимут солнца: 0 — юг в формуле, переводим к нашей системе (0 — север)
    const sd = toV(sun.el, sun.az);
    const md = toV(moon.el, moon.az);
    this.u.sunDir.value.copy(sd);
    this.u.moonDir.value.copy(md);
    const night = w.night();
    this.u.night.value = night;
    this.u.moonPhase.value = w.moonPhase;
    this.u.time.value = this.t;
    this.u.alt.value = clamp((ac.altFt - 20000) / 50000, 0, 1);
    this.u.coverage.value = w.coverage;
    this.u.overcast.value = 0;
    // цвет солнца: белый днём, оранжевый на закате
    const e = sd.y;
    const sc = this.u.sunCol.value;
    sc.setRGB(1, clamp(0.55 + e * 1.6, 0.3, 1), clamp(0.3 + e * 2.2, 0.1, 1)).multiplyScalar(clamp(e * 4 + 0.15, 0, 1.2));
    // туман: со стороны солнца теплее
    const day = clamp(e * 3 + 0.3, 0, 1);
    const twi = 1 - clamp(Math.abs(e + 0.02) / 0.3, 0, 1);
    // дымка — голубая, а не белая, и прозрачнее: земля сохраняет цвет до горизонта
    this.u.fogA.value.setRGB(lerp(0.02, 0.4, day) + twi * 0.45, lerp(0.025, 0.5, day) + twi * 0.18, lerp(0.06, 0.68, day) + twi * 0.02);
    this.u.fogB.value.setRGB(lerp(0.015, 0.33, day) + twi * 0.1, lerp(0.02, 0.43, day) + twi * 0.08, lerp(0.05, 0.62, day) + twi * 0.14);
    this.u.fogK.value = 0.0011 + 0.0011 * (1 - this.u.alt.value);
    this.u.shadowSide.value = twi * 0.6;
    if (this.compat) this.compatUpdate(day, twi, dtReal);
    // вспышки молний
    let flash = 0;
    for (const l of w.lightning) {
      const d = Math.hypot(l.x - ac.x, l.y - ac.y);
      flash = Math.max(flash, (1 - l.t / 0.6) * clamp(1 - d / 160, 0, 1) * (Math.sin(l.t * 60) > -0.3 ? 1 : 0.3));
    }
    this.flash = flash;
    this.u.flash.value = flash * 0.35;
    // камера
    cam.getWorldPosition(this.u.camPos.value);
    this.sky.position.copy(this.u.camPos.value);
    this.deck.position.set(ac.x, w.deckAlt, -ac.y);
    // аэродромы: видны вблизи и низко; ночью — огни полосы
    if (this.fields) {
      const low = ac.altFt < 14000;
      const k = clamp(0.25 + day * 0.85, 0.2, 1);
      for (const m of this.fields.mats) m.color.setRGB(k, k, k);
      this.fields.mats[2].color.setRGB(0.23 * k, 0.235 * k, 0.24 * k);
      this.fields.mats[3].color.setRGB(0.33 * k, 0.35 * k, 0.36 * k);
      this.fields.mats[4].color.setRGB(0.24 * k, 0.26 * k, 0.27 * k);
      for (const a of this.fields.list) {
        const near = Math.hypot(a.f.x - ac.x, a.f.y - ac.y) < 45;
        a.g.visible = low && near;
        a.lm.opacity = clamp(1 - day * 1.3, 0, 1);
      }
    }
    // ближняя плоскость отсечения: у земли — метры, в полёте — десяток метров
    const near = ac.altFt < 3000 ? 0.0015 : 0.01;
    if (cam.near !== near) { cam.near = near; cam.updateProjectionMatrix(); }
    this.lightsMat.opacity = clamp(night * 1.2, 0, 1);
    this.lightsMat.size = 2.8 + 2.0 * (1 - clamp(ac.altFt / 70000, 0, 1));
    // солнечный блик
    const sunPos = sd.clone().multiplyScalar(1500).add(this.u.camPos.value);
    this.flare.position.copy(sunPos);
    const look = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    this.flare.material.opacity = clamp(Math.pow(Math.max(0, look.dot(sd)), 6) * 0.7 * clamp(e * 6 + 0.4, 0, 1), 0, 0.8);
    // грозы
    for (const sg of this.stormGroups) {
      const s = sg.s;
      sg.group.position.set(s.x, 0, -s.y);
      const base = night > 0.5 ? 0.06 : 0.25 + 0.6 * day;
      for (const m of sg.mats) {
        const fl = s.flash * (0.6 + Math.random() * 0.4);
        const c = clamp(base + fl * 1.2, 0, 1.6);
        m.color.setRGB(c * (0.85 + sc.r * 0.15), c * (0.85 + sc.g * 0.1), c * (0.9 + fl * 0.3));
      }
    }
    this.updateAir(G, dtReal);
  }

  updateAir(G, dt) {
    const ac = G.ac;
    const seen = new Set();
    const vis = (x, y, d) => d < 140;
    const add = (key, x, y, altFt, hdg, color, opts = {}) => {
      const d = Math.hypot(x - ac.x, y - ac.y);
      if (!vis(x, y, d)) return;
      seen.add(key);
      const o = this.planeObj(key, color, opts.big);
      o.g.position.set(x, altFt * FT2KM, -y);
      o.g.rotation.y = -hdg * DEG;
      const k = clamp(d / 6, 1, 25); // экранная заметность огней
      o.ph += dt;
      o.navL.scale.setScalar(0.04 * k);
      o.navL.material.opacity = clamp(G.weather.night() * 1.3 + 0.15, 0, 1) * (opts.lights === false ? 0 : 1);
      o.strobe.scale.setScalar(0.07 * k);
      o.strobe.material.opacity = opts.lights === false ? 0 : (Math.sin(o.ph * 6.3) > 0.93 ? 1 : 0) * clamp(G.weather.night() + 0.2, 0, 1);
      // инверсионный след
      if (!o.pts.length || Math.hypot(o.pts[o.pts.length - 1][0] - x, o.pts[o.pts.length - 1][2] + y) > 0.6) {
        o.pts.push([x, altFt * FT2KM, -y]);
        if (o.pts.length > 60) o.pts.shift();
      }
      const arr = o.trail.geometry.attributes.position.array;
      for (let i = 0; i < 60; i++) { const p = o.pts[Math.min(i, o.pts.length - 1)]; arr[i * 3] = p[0]; arr[i * 3 + 1] = p[1]; arr[i * 3 + 2] = p[2]; }
      o.trail.geometry.attributes.position.needsUpdate = true;
      o.trail.material.opacity = G.weather.contrail(altFt) ? 0.55 * G.weather.daylight() + 0.08 : 0;
    };
    for (const f of G.allies.flights) if (!f.lost && !f.gone) add('f' + f.key, f.x, f.y, f.altFt, f.hdg, f.role === 'stealth' ? 0x88ffcc : 0x7cff9c, { big: f.role === 'awacs' || f.role === 'tanker', lights: f.role !== 'stealth' });
    for (const a of G.enemy.air) if (!a.dead) add('e' + a.id, a.x, a.y, a.altFt, a.hdg, 0xff5544, { lights: a.type === 'transport' || a.type === 'helicopter' });
    for (const [k, o] of this.planes) if (!seen.has(k)) { this.scene.remove(o.g); this.scene.remove(o.trail); this.planes.delete(k); }
    // ракеты и вспышки
    while (this.fx.children.length) this.fx.remove(this.fx.children[0]);
    for (const m of G.combat.missiles) {
      const d = Math.hypot(m.x - ac.x, m.y - ac.y);
      if (d > 150) continue;
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.dot, color: 0xffd9a0, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: m.done ? 0 : 1 }));
      s.position.set(m.x, m.altFt * FT2KM, -m.y);
      s.scale.setScalar(clamp(d / 5, 0.6, 12) * 0.12);
      this.fx.add(s);
      if (m.trail.length > 1) {
        const g = new THREE.BufferGeometry().setFromPoints(m.trail.map((p) => new THREE.Vector3(p.x, p.alt * FT2KM, -p.y)));
        const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0xcfcfcf, transparent: true, opacity: 0.55 * (m.done ? clamp(m.fade / 3, 0, 1) : 1) }));
        this.fx.add(l);
      }
    }
    for (const f of G.combat.flashes) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.dot, color: 0xffc080, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: clamp(1 - f.t / 2.5, 0, 1) }));
      s.position.set(f.x, f.alt * FT2KM, -f.y);
      s.scale.setScalar(f.big ? 1.4 : 0.7);
      this.fx.add(s);
    }
    for (const c of G.combat.cmEvents) {
      for (let i = 0; i < 4; i++) {
        const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.dot, color: 0xffe0b0, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: clamp(1 - c.t / 4, 0, 1) }));
        const back = 0.05 + c.t * 0.12;
        s.position.set(c.x + (i - 1.5) * 0.03 * c.t - Math.sin(ac.hdg * DEG) * back, c.alt * FT2KM - c.t * 0.05, -(c.y - Math.cos(ac.hdg * DEG) * back));
        s.scale.setScalar(0.05);
        this.fx.add(s);
      }
    }
  }

  render(cam) {
    this.renderer.render(this.scene, cam);
  }
}
