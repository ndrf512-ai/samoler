// Внешний облик «Сирина», видимый из кабины: нос, фонарь, крылья с элевонами,
// двигатели с воздухозаборниками, кили, навигационные огни, а также
// внешние повреждения: дым, пламя, утечки, подпалины; инверсионные следы.
// Единицы — метры, система кабины: x вправо, y вверх, −z вперёд.
import * as THREE from 'three';
import { clamp, lerp } from '../core/util.js';
import { borderY } from '../world/world.js';

// перевод координат планера (bx, by, bz к носу) в систему кабины
export const toScene = (p) => new THREE.Vector3(p[0], p[1] - 0.6, -(p[2] - 3.2));

function panelTexture() {
  const s = 512;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#5d656c'; ctx.fillRect(0, 0, s, s);
  // лёгкая неоднородность покрытия
  for (let i = 0; i < 400; i++) { ctx.fillStyle = `rgba(${Math.random() < 0.5 ? '0,0,0' : '255,255,255'},${Math.random() * 0.04})`; ctx.fillRect(Math.random() * s, Math.random() * s, 20 + Math.random() * 60, 20 + Math.random() * 60); }
  ctx.strokeStyle = 'rgba(30,34,38,0.55)'; ctx.lineWidth = 2;
  for (let i = 0; i < 6; i++) { ctx.beginPath(); ctx.moveTo(0, i * 90 + 20); ctx.lineTo(s, i * 90 + 20 + 30); ctx.stroke(); }
  for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.moveTo(i * 110 + 30, 0); ctx.lineTo(i * 110 + 10, s); ctx.stroke(); }
  // зубчатые кромки радиопоглощающих панелей
  ctx.strokeStyle = 'rgba(25,28,32,0.6)';
  ctx.beginPath();
  for (let x = 0; x <= s; x += 32) { ctx.lineTo(x, 300 + (x / 32) % 2 * 18); }
  ctx.stroke();
  ctx.fillStyle = 'rgba(20,22,24,0.7)';
  for (let i = 0; i < 30; i++) ctx.fillRect(Math.random() * s, Math.random() * s, 3, 3);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function glowTex(inner = 'rgba(255,255,255,1)') {
  const s = 64;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const ctx = cv.getContext('2d');
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, inner); g.addColorStop(0.3, 'rgba(255,255,255,0.4)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, s, s);
  return new THREE.CanvasTexture(cv);
}
function smokeTex() {
  const s = 64;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const ctx = cv.getContext('2d');
  for (let i = 0; i < 14; i++) {
    const x = s / 2 + (Math.random() - 0.5) * 22, y = s / 2 + (Math.random() - 0.5) * 22, r = 10 + Math.random() * 14;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(255,255,255,0.35)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, s, s);
  }
  return new THREE.CanvasTexture(cv);
}

export class Exterior {
  constructor(scene) {
    this.scene = scene;
    this.g = new THREE.Group();
    scene.add(this.g);
    const tex = panelTexture();
    tex.repeat.set(3, 3);
    this.skin = new THREE.MeshStandardMaterial({ color: 0x5a6168, map: tex, roughness: 0.85, metalness: 0.18 });
    this.skinDark = new THREE.MeshStandardMaterial({ color: 0x4e555b, map: tex, roughness: 0.8, metalness: 0.2 });
    this.black = new THREE.MeshStandardMaterial({ color: 0x0b0c0d, roughness: 0.9 });
    this.dot = glowTex();
    this.smokeT = smokeTex();
    this.build();
    this.fx = this.buildFx();
  }

  wingGeometry(side) {
    const s = new THREE.Shape();
    const sx = side;
    s.moveTo(sx * 0.9, 1.1);
    s.lineTo(sx * 14.6, 9.7);
    s.lineTo(sx * 14.8, 10.5);
    s.lineTo(sx * 13.2, 11.0);
    s.lineTo(sx * 4.0, 11.6);
    s.lineTo(sx * 1.1, 12.6);
    s.lineTo(sx * 0.9, 1.1);
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.16, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.05, bevelSegments: 2 });
    g.rotateX(Math.PI / 2);
    return g;
  }

  build() {
    const G = this.g;
    // нос
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.78, 6.9, 28, 1, false), this.skin);
    nose.rotation.x = -Math.PI / 2;
    nose.scale.set(1, 1, 0.6);
    nose.position.set(0, -0.66, -4.7);
    G.add(nose);
    // фюзеляж (под фонарём и за ним)
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.75, 13.5, 28, 1, false), this.skin);
    body.rotation.x = Math.PI / 2;
    body.scale.set(1.05, 1, 0.58);
    body.position.set(0, -0.92, 5.4);
    G.add(body);
    // гаргрот за фонарём
    const spine = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.25, 7.5, 20, 1, false, 0, Math.PI), this.skin);
    spine.rotation.set(Math.PI / 2, 0, Math.PI / 2);
    spine.scale.set(1, 1, 0.8);
    spine.position.set(0, -0.32, 6.2);
    G.add(spine);
    // крылья
    for (const side of [-1, 1]) {
      const w = new THREE.Mesh(this.wingGeometry(side), this.skin);
      w.position.y = -0.9;
      G.add(w);
      // элевоны на шарнире
      const pivot = new THREE.Group();
      pivot.position.set(side * 8.5, -0.95, 11.05);
      const elev = new THREE.Mesh(new THREE.BoxGeometry(8.2, 0.08, 0.95), this.skinDark);
      elev.position.set(0, 0, 0.47);
      pivot.add(elev);
      pivot.rotation.y = side * -0.055;
      G.add(pivot);
      this[side < 0 ? 'elevL' : 'elevR'] = pivot;
      // двигатели (над крылом у фюзеляжа)
      const nac = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.5, 6.6, 24), this.skin);
      nac.rotation.x = Math.PI / 2;
      nac.scale.set(1, 1, 0.7);
      nac.position.set(side * 1.42, -0.32, 6.7);
      G.add(nac);
      const lip = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.07, 10, 28), this.skinDark);
      lip.scale.set(1, 0.7, 1);
      lip.position.set(side * 1.42, -0.32, 3.42);
      G.add(lip);
      const intake = new THREE.Mesh(new THREE.CircleGeometry(0.47, 24), this.black);
      intake.scale.set(1, 0.7, 1);
      intake.position.set(side * 1.42, -0.32, 3.44);
      G.add(intake);
      const noz = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.22, 0.5), this.black);
      noz.position.set(side * 1.42, -0.36, 10.1);
      G.add(noz);
      // кили
      const fs = new THREE.Shape();
      fs.moveTo(0, 0); fs.lineTo(2.9, 0); fs.lineTo(3.2, 2.3); fs.lineTo(2.1, 2.3); fs.lineTo(0, 0);
      const fin = new THREE.Mesh(new THREE.ExtrudeGeometry(fs, { depth: 0.08, bevelEnabled: false }), this.skin);
      fin.rotation.set(0, -Math.PI / 2, side * -0.55);
      fin.position.set(side * 1.9, -0.5, 10.1);
      G.add(fin);
      this[side < 0 ? 'finL' : 'finR'] = fin;
    }
    // огни
    const light = (color, pos, size) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.dot, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      s.position.copy(pos); s.scale.setScalar(size);
      G.add(s);
      return s;
    };
    this.navL = light(0xff3030, new THREE.Vector3(-14.7, -0.88, 10.2), 0.5);
    this.navR = light(0x30ff60, new THREE.Vector3(14.7, -0.88, 10.2), 0.5);
    this.strobes = [light(0xffffff, new THREE.Vector3(-14.8, -0.88, 10.6), 0.9), light(0xffffff, new THREE.Vector3(14.8, -0.88, 10.6), 0.9)];
    this.tailLight = light(0xffffff, new THREE.Vector3(0, 0.3, 12.6), 0.35);
    // выхлоп
    this.exhaust = [-1, 1].map((side) => light(0xffa060, new THREE.Vector3(side * 1.42, -0.36, 10.45), 0.1));
  }

  buildFx() {
    const mk = (color, add) => new THREE.SpriteMaterial({ map: add ? this.dot : this.smokeT, color, transparent: true, depthWrite: false, opacity: 0, blending: add ? THREE.AdditiveBlending : THREE.NormalBlending });
    const fx = {};
    // по одному «шлейфу» на отсек: дым/пар + пламя + подсветка
    const pos = {
      engL: new THREE.Vector3(-1.42, -0.36, 10.4), engR: new THREE.Vector3(1.42, -0.36, 10.4),
      wingL: new THREE.Vector3(-6.5, -0.95, 8.5), wingR: new THREE.Vector3(6.5, -0.95, 8.5),
      fuseAft: new THREE.Vector3(0, -0.5, 11), fuseCtr: new THREE.Vector3(0, -0.6, 6.5), tail: new THREE.Vector3(0, 0.6, 12),
      nose: new THREE.Vector3(0, -0.6, -3.5), avionics: new THREE.Vector3(0, -0.8, 4.2), sensorBay: new THREE.Vector3(0, -1.2, 2.2), cockpit: new THREE.Vector3(0.6, -0.6, 0.5),
    };
    for (const [id, p] of Object.entries(pos)) {
      const puffs = [];
      for (let i = 0; i < 9; i++) {
        const s = new THREE.Sprite(mk(0x2a2a2a, false));
        s.position.copy(p).add(new THREE.Vector3(0, 0, i * i * 0.9));
        this.g.add(s);
        puffs.push(s);
      }
      const flame = new THREE.Sprite(mk(0xff7a2a, true));
      flame.position.copy(p).add(new THREE.Vector3(0, 0.1, 0.6));
      this.g.add(flame);
      fx[id] = { p, puffs, flame, scorch: [] };
    }
    // один источник света от пожара — у самого сильного очага (экономим GPU)
    this.fireLamp = new THREE.PointLight(0xff6a20, 0, 20, 2);
    this.g.add(this.fireLamp);
    // инверсионные следы
    this.contrails = [-1, 1].map((side) => {
      const arr = [];
      for (let i = 0; i < 10; i++) {
        const s = new THREE.Sprite(mk(0xffffff, false));
        s.position.set(side * 1.42, -0.36, 12 + i * i * 2.2);
        this.g.add(s);
        arr.push(s);
      }
      return arr;
    });
    this.scorchMat = new THREE.MeshBasicMaterial({ color: 0x0a0908, transparent: true, opacity: 0.85, depthWrite: false });
    this.holeGeo = new THREE.CircleGeometry(1, 14);
    return fx;
  }

  update(G, dt, env) {
    const t = performance.now() / 1000;
    const ac = G.ac;
    // рули
    const surf = ac.surf;
    this.elevL.rotation.x = surf.elevL * 0.35;
    this.elevR.rotation.x = surf.elevR * 0.35;
    this.finL.rotation.y = -Math.PI / 2 + surf.rudder * 0.12;
    this.finR.rotation.y = -Math.PI / 2 + surf.rudder * 0.12;
    // огни: ночью хорошо видны, днём почти нет
    const night = 1 - env.day;
    const navOn = ac.phase !== 'lost';
    // у линии фронта и над чужой территорией огни выключены — включаются только глубоко над своими и на посадке
    const lightsOn = navOn && (ac.y < borderY(ac.x) - 40 || ac.phase === 'approach');
    this.navL.material.opacity = this.navR.material.opacity = lightsOn ? 0.25 + night * 0.75 : 0;
    const strobe = Math.sin(t * 6.5) > 0.95 ? 1 : 0;
    for (const s of this.strobes) s.material.opacity = lightsOn ? strobe * (0.3 + night * 0.7) : 0;
    this.tailLight.material.opacity = lightsOn ? night * 0.7 : 0;
    // выхлоп: форсаж и пожар
    G.sys.eng.forEach((e, i) => {
      const s = this.exhaust[i];
      const k = e.run ? clamp((e.n1 - 55) / 40, 0, 1) : 0;
      const ab = ac.throttle > 1.02 && e.run ? 1 : 0;
      s.material.opacity = 0.15 * k * (0.3 + night) + ab * (0.8 + Math.random() * 0.2);
      s.scale.setScalar(0.4 + ab * 2.2 + k * 0.3);
      s.material.color.setHex(ab ? 0xffc080 : 0xff8a50);
    });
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
      f.puffs.forEach((s, i) => {
        const a = Math.max(smoke, vapor);
        const flick = 0.75 + 0.25 * Math.sin(t * 7 + i * 1.7);
        s.material.opacity = a > 0.02 ? a * (1 - i / 10) * 0.75 * flick : 0;
        const dark = vapor > smoke ? 0.92 : clamp(0.18 + (1 - fire) * 0.12, 0, 1);
        s.material.color.setRGB(dark, dark, dark);
        s.scale.setScalar(0.8 + i * 0.9 + a * 1.5);
        s.position.z = f.p.z + 0.5 + i * i * 0.9 + ((t * 30) % 2);
      });
      f.flame.material.opacity = fire > 0.02 ? clamp(fire * (0.7 + Math.random() * 0.3), 0, 1) : 0;
      f.flame.scale.setScalar(1 + fire * 3 + Math.random() * 0.6);
      if (fire > maxFire) { maxFire = fire; firePos = f.p; }
      // подпалины и пробоины
      while (f.scorch.length < c.holes.length) {
        const h = c.holes[f.scorch.length];
        const m = new THREE.Mesh(this.holeGeo, this.scorchMat);
        const spread = id.startsWith('wing') ? 5 : 1.2;
        m.position.copy(f.p).add(new THREE.Vector3((h.u - 0.5) * spread * (id === 'wingL' ? 1 : 1), 0.14 + (id.startsWith('eng') ? 0.25 : 0), (h.v - 0.5) * spread));
        m.rotation.x = -Math.PI / 2;
        m.scale.setScalar(0.25 + h.r * 1.4);
        this.g.add(m);
        f.scorch.push(m);
      }
    }
    this.fireLamp.intensity = maxFire > 0.02 ? maxFire * (4 + Math.random() * 3) : 0;
    if (firePos) this.fireLamp.position.copy(firePos);
    // инверсионные следы
    const con = G.weather.contrail(ac.altFt) ? 1 : 0;
    this.contrails.forEach((arr, side) => {
      const run = G.sys.eng[side].run ? 1 : 0;
      arr.forEach((s, i) => {
        s.material.opacity = con * run * (0.5 + 0.4 * env.day) * (1 - i / 11) * 0.8;
        s.scale.setScalar(0.4 + i * 0.5);
        s.material.color.setScalar(0.6 + env.day * 0.4);
      });
    });
    // кинематографичный «подсвет» обшивки закатом — материал реагирует на внешнюю освещённость
    this.skin.color.setRGB(0.36 + env.day * 0.12, 0.38 + env.day * 0.12, 0.42 + env.day * 0.12);
  }
}
